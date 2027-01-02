// npm run db:verify — run against the real project BEFORE exposing schema cms
// (docs/phase2-plan.md §3, step 3). Read-only; connects as cms_owner.
// Every check must pass; any failure exits non-zero and says what is wrong.
import { tierChanges } from './lib/tier.ts';
import { conceptClassChanges } from './lib/concept-class.ts';
import { scienceClassMismatches } from './lib/science-class.ts';
import { assertCmsOwner, connect } from './lib/db.ts';
import { unexpectedGrants } from './lib/grants.ts';
import { wordCount } from '../shared/passage.ts';

const sql = connect();
const results: { check: string; ok: boolean; detail?: string }[] = [];
const check = (name: string, ok: boolean, detail?: string) => results.push({ check: name, ok, detail });
const EXPECTED_POLICY = 'cms.cms_is_admin(( SELECT cms.cms_current_uid() AS cms_current_uid))';

try {
  await assertCmsOwner(sql);

  const tables = (await sql`select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
                            where n.nspname = 'cms' and c.relkind = 'r' order by 1`) as unknown as { relname: string; relrowsecurity: boolean }[];
  check('every cms table has RLS enabled', tables.every((t) => t.relrowsecurity), tables.filter((t) => !t.relrowsecurity).map((t) => t.relname).join(', '));
  check('no table outside the cms_ naming rule', tables.every((t) => t.relname.startsWith('cms_')), tables.filter((t) => !t.relname.startsWith('cms_')).map((t) => t.relname).join(', '));

  const views = await sql`select c.relname, coalesce(c.reloptions, '{}') as opts from pg_class c join pg_namespace n on n.oid = c.relnamespace
                          where n.nspname = 'cms' and c.relkind in ('v', 'm')`;
  const unsafeViews = views.filter((v) => !(v.opts as string[]).includes('security_invoker=true'));
  check('every cms view is security_invoker (RLS applies through it)', unsafeViews.length === 0, unsafeViews.map((v) => v.relname).join(', '));

  const policies = await sql`select tablename, roles::text[] as roles, qual, with_check from pg_policies where schemaname = 'cms'`;
  const want = tables.map((t) => t.relname).filter((t) => t !== 'cms_schema_migrations');
  const bad = want.filter((t) => {
    const p = policies.filter((x) => x.tablename === t);
    return p.length !== 1 || p[0]!.qual !== EXPECTED_POLICY || p[0]!.with_check !== EXPECTED_POLICY || p[0]!.roles.join() !== 'authenticated';
  });
  check('every table (but migration history) has exactly the admin policy, for authenticated', bad.length === 0, bad.join(', '));
  check('migration history has no policy (owner only)', !policies.some((p) => p.tablename === 'cms_schema_migrations'));

  const grants = await sql`select grantee, privilege_type, table_name from information_schema.role_table_grants
                           where table_schema = 'cms' and grantee not in ('cms_owner', 'postgres')`;
  // Q38 PR 2 (0051): cms_reader may hold SELECT (only); cms_gen_writer holds no table right at all
  const others = grants.filter((g) => g.grantee !== 'authenticated' && !(g.grantee === 'cms_reader' && g.privilege_type === 'SELECT'));
  check('table grants: nobody but authenticated (and SELECT for cms_reader)', others.length === 0, others.map((g) => `${g.grantee} ${g.privilege_type} ${g.table_name}`).join(', '));
  const roles = await sql<{ rolname: string; rolbypassrls: boolean; rolsuper: boolean; rolcreaterole: boolean; rolcreatedb: boolean }[]>`
    select rolname, rolbypassrls, rolsuper, rolcreaterole, rolcreatedb from pg_roles where rolname in ('cms_reader', 'cms_gen_writer') order by rolname`;
  check('roles cms_reader (BYPASSRLS, read-only) and cms_gen_writer (no table rights) exist, with no special rights',
    roles.length === 2 && roles.every((r) => !r.rolsuper && !r.rolcreaterole && !r.rolcreatedb && r.rolbypassrls === (r.rolname === 'cms_reader')),
    roles.map((r) => r.rolname).join(', ') || 'missing: run db/bootstrap/02-cms-roles.sql');
  const [lease] = await sql<{ n: number }[]>`select count(*)::int as n from cms.cms_work_lease`;
  check('work lease: exactly one row', lease!.n === 1);
  const extra = unexpectedGrants(grants.filter((g) => g.grantee === 'authenticated') as never);
  check('authenticated: SELECT, plus only the listed writes (no DELETE anywhere)', extra.length === 0, extra.join(', '));

  const [s] = await sql`select has_schema_privilege('anon', 'cms', 'usage') as anon_usage,
                               has_schema_privilege('authenticated', 'cms', 'usage') as auth_usage,
                               has_schema_privilege('service_role', 'cms', 'usage') as service_usage,
                               has_schema_privilege('cms_owner', 'auth', 'usage') as owner_auth,
                               has_schema_privilege('cms_owner', 'public', 'create') as owner_public_create`;
  check('anon has no USAGE on cms', s!.anon_usage === false);
  check('authenticated has USAGE on cms', s!.auth_usage === true);
  check('service_role has no USAGE on cms', s!.service_usage === false);
  check('cms_owner has no USAGE on auth', s!.owner_auth === false);
  check('cms_owner cannot create in public', s!.owner_public_create === false);

  const fns = await sql`select p.proname, p.prosecdef, p.provolatile, p.proconfig,
                               has_function_privilege('anon', p.oid, 'execute') as anon_exec,
                               has_function_privilege('authenticated', p.oid, 'execute') as auth_exec
                        from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'cms'`;
  const fn = (name: string) => fns.find((f) => f.proname === name);
  const uid = fn('cms_current_uid');
  const adm = fn('cms_is_admin');
  check('cms_current_uid: security invoker, stable, empty search_path, authenticated only',
    !!uid && !uid.prosecdef && uid.provolatile === 's' && uid.proconfig?.[0] === 'search_path=""' && uid.auth_exec && !uid.anon_exec);
  check('cms_is_admin: security definer, stable, empty search_path, authenticated only',
    !!adm && adm.prosecdef && adm.provolatile === 's' && adm.proconfig?.[0] === 'search_path=""' && adm.auth_exec && !adm.anon_exec);

  const DEFINER_ALLOWED = ['cms_is_admin', 'cms_apply_save', 'cms_set_status', 'cms_retire', 'cms_record_run', 'cms_save_job', 'cms_set_catalogue_status', 'cms_save_curriculum', 'cms_decide_override', 'cms_set_topic_review', 'cms_add_questions', 'cms_save_order', 'cms_decide_topic_class', 'cms_save_science_review', 'cms_save_content_links', 'cms_set_row_misconception_status', 'cms_save_content_row', 'cms_place_held_out', 'cms_discard_held_out', 'cms_decide_overrides',
    'cms_save_course_board', 'cms_save_course', 'cms_set_course_status', 'cms_copy_course',
    'cms_gen_open_run', 'cms_gen_import_batch', 'cms_gen_close_run', 'cms_gen_rollback', 'cms_gen_place_held',
    'cms_approve_questions', 'cms_decide_primary',
    'cms_set_image_brief', 'cms_set_image', 'cms_check_image', 'cms_undo_image', 'cms_image_run_open', 'cms_image_run_claim', 'cms_image_run_item', 'cms_image_run_close', 'cms_gen_set_briefs',
    'cms_gen_config', 'cms_take_lease', 'cms_heartbeat_lease', 'cms_release_lease', 'cms_lease_state',
    'cms_reserve_keys', 'cms_close_keys', 'cms_import_key_blocks', 'cms_import_grammar_concepts', 'cms_create_strand',
    'cms_save_item_type', 'cms_save_english_question',  // 0056 (English E3)
    'cms_save_grammar_concept',  // 0058 (Q43: English concepts added and edited in the CMS)
    'cms_set_twins',  // 0061 (Q47: English twin groups and extras)
    'cms_originality_not_applicable',  // 0063 (English Grammar: originality not applicable)
    'cms_save_passage', 'cms_set_passage_status', 'cms_save_passage_settings',  // 0064 (passage model)
    'cms_passage_recheck', 'cms_retire_passage',  // 0065 (passage questions)
    'cms_gen_import_passage',  // 0066 (passage import)
    'cms_set_micro_concept_status', 'cms_flag_question_micro_concept',  // 0071 (micro-concept tree)
    'cms_accept_discovery_group', 'cms_accept_discovery_group_existing', 'cms_reject_discovery_group', 'cms_accept_trap_group',  // 0072 (micro-concept discovery)
    'cms_edit_discovery_group',  // 0075 (discovery records)
    'cms_image_save_media', 'cms_image_queue', 'cms_image_cancel', 'cms_image_decide', 'cms_image_approve', 'cms_image_reject', 'cms_image_panel', 'cms_image_restore',
    'cms_image_worker_beat', 'cms_image_claim', 'cms_image_record', 'cms_image_job_fail',  // 0078 (images phase 1)
    'cms_image_seed',  // 0080 (geometric pictures by script)
    'cms_mapping_set_active', 'cms_mapping_decide', 'cms_mapping_edit', 'cms_mapping_flag_keep',  // 0081 (question → micro-concept mapping; decide/edit/flag_keep: the Mapping tab)
    'cms_save_clone', 'cms_set_question_origin', 'cms_set_class_level',  // 0082 (origin and lineage; class levels screen)
    'cms_origin_fill_trg', 'cms_levels_recalc_trg',  // 0082 deferred triggers (see below)
    'cms_review_chapters', 'cms_review_chapter', 'cms_review_chapter_advanced', 'cms_review_unplaced', 'cms_review_item_questions', 'cms_review_question_info', 'cms_review_item_info', 'cms_review_search',  // 0092 Review screen reads (browsing only): owner rights for speed (per-row RLS was ~20x slower); each starts with an explicit admin check
    'cms_display_map_check', 'cms_display_map_export', 'cms_display_map_save'];  // 0092 display mapping (admin check; save audited)
  // 0082 deferred triggers: they fire at commit as the session's role, so they run as owner (not callable)
  const badFns = fns.filter((f) => f.proconfig?.[0] !== 'search_path=""' || f.anon_exec || (f.prosecdef && !DEFINER_ALLOWED.includes(f.proname)));
  check('every cms function: empty search_path, no anon access; only the listed functions run as owner', badFns.length === 0, badFns.map((f) => f.proname).join(', '));

  // Book material stays on the Mac (Sambit, 10 Nov 2026): the cloud holds citations only.
  const cols = await sql`select table_name, column_name from information_schema.columns where table_schema = 'cms'
                         and table_name in ('cms_source_items', 'cms_sources')`;
  const itemCols = cols.filter((c) => c.table_name === 'cms_source_items').map((c) => c.column_name as string).sort();
  const CITATION = ['item_label', 'page', 'pattern_id', 'ref_id', 'section', 'source_id', 'topic_id'];
  check('book items are citations only (no item text or numbers)', itemCols.join() === CITATION.join(), itemCols.join(', '));
  check('sources hold no file key (book files stay on the Mac)', !cols.some((c) => c.table_name === 'cms_sources' && c.column_name === 'storage_path'));
  check('no screenshot table', !tables.some((t) => t.relname === 'cms_source_assets'));
  const [badUrl] = await sql`select count(*)::int as n from cms.cms_sources where publisher = 'NCERT' and url !~ '^https://ncert\\.nic\\.in/'`;
  check('NCERT sources link only to ncert.nic.in', badUrl!.n === 0, `${badUrl!.n} other links`);

  const [mapCols] = await sql`select count(*)::int as n from cms.cms_source_map m, jsonb_array_elements(m.cells) c where c ->> 0 ~* '(evidence|^notes?\y|source scan)'`;
  check('source-mapping rows hold no evidence, notes or scan paths (book text stays on the Mac)', mapCols!.n === 0, `${mapCols!.n} such cells`);

  // Science (13 Nov 2026): citations are a source + printed pages + the cell's own short citation, nothing else
  const citCols = (await sql`select column_name from information_schema.columns where table_schema = 'cms' and table_name = 'cms_citations' order by 1`).map((c) => c.column_name as string);
  check('Science citations are citations only (source, pages, short label)', citCols.join() === ['citation_id', 'for_row_id', 'page_from', 'page_to', 'raw', 'row_id', 'source_id', 'version_id'].join(), citCols.join(', '));
  const [badCit] = await sql`select count(*)::int as n from cms.cms_citations
    where raw !~ '^(NCERT p\\.|DAV |Claude-added \\(extends NCERT p|[A-Za-z][A-Za-z0-9]* (pp?\\.)?[0-9])' or char_length(raw) > 80`;
  check('every Science citation label looks like "NCERT p.N" / "<book> p.N"', badCit!.n === 0, `${badCit!.n} other labels`);

  // Science class = class of the primary content row (Sambit, 29 Dec 2026; 0091 keeps it so)
  {
    const sc = await scienceClassMismatches(sql);
    check('every Science question\'s class is its primary content row\'s class', sc.mismatches.length === 0,
      `${sc.mismatches.length} of ${sc.total}${sc.mismatches.length ? `, e.g. ${sc.mismatches.slice(0, 3).map((m) => `${m.question_id} ${m.class}≠${m.row_class}`).join(', ')}` : ''}`);
  }

  // Science misconception items and primary rows (0035, 16 Nov 2026)
  const hasItems = (await sql`select to_regclass('cms.cms_row_misconceptions') as t`)[0]!.t !== null;
  if (hasItems) {
    const [x] = await sql`select
      (select count(*)::int from cms.cms_question_versions v where v.misconception_row_id is not null
         and not exists (select 1 from cms.cms_question_content_rows l where l.version_id = v.version_id and l.row_id = v.misconception_row_id)) as off_row,
      (select count(*)::int from cms.cms_version_wrong_answers w where w.mc_row_id is not null
         and not exists (select 1 from cms.cms_question_content_rows l where l.version_id = w.version_id and l.row_id = w.mc_row_id)) as wrong_off_row,
      (select count(*)::int from (select version_id from cms.cms_question_content_rows where rank = 'primary' group by 1 having count(*) > 1) t) as two_primary,
      (select count(*)::int from cms.cms_question_content_rows where (role = 'supporting') <> (rank = 'context')) as bad_rank,
      (select count(*)::int from (select row_id from cms.cms_row_misconceptions group by 1 having max(item_no) <> count(*)) t) as gaps,
      exists (select 1 from cms.cms_imports where kind = 'science_rationalise' and finished_at is not null) as rationalised,
      (select count(*)::int from cms.cms_question_versions v join cms.cms_questions q on q.question_id = v.question_id
         where q.subject = 'science' and btrim(coalesce(v.misconception_targeted, '')) <> '') as free_text,
      (select count(*)::int from cms.cms_content_rows r where btrim(coalesce(r.misconceptions, '')) <> ''
         and not exists (select 1 from cms.cms_row_misconceptions m where m.row_id = r.row_id and m.source = 'row split')) as unsplit`;
    check('Science misconception references point at items of the question\'s own content rows', x!.off_row === 0 && x!.wrong_off_row === 0, `${x!.off_row} targeted, ${x!.wrong_off_row} wrong options off their rows`);
    check('at most one primary content row per version; supporting rows are context', x!.two_primary === 0 && x!.bad_rank === 0, `${x!.two_primary} with two primaries, ${x!.bad_rank} rank/role mismatches`);
    check('misconception items are numbered 1…n per row, no gaps', x!.gaps === 0, `${x!.gaps} rows with gaps`);
    check('after science:rationalise: no free-text Science misconception, every row\'s misconceptions split into items',
      !x!.rationalised || (x!.free_text === 0 && x!.unsplit === 0), x!.rationalised ? `${x!.free_text} free text, ${x!.unsplit} rows not split` : 'not rationalised yet');
  }

  // Q14 (17 Nov 2026): content rows made or edited in the CMS
  const hasCmsRows = (await sql`select 1 from information_schema.columns where table_schema = 'cms' and table_name = 'cms_content_rows' and column_name = 'cms_edited_at'`).length > 0;
  if (hasCmsRows) {
    const [c] = await sql`select
      (select count(*)::int from cms.cms_content_rows where source = 'CMS' and (originality_result is not null or originality_ref is not null)) as cms_checked,
      (select count(*)::int from cms.cms_content_rows r where r.cms_edited_at is not null
         and exists (select 1 from cms.cms_row_misconceptions m0 where m0.row_id = r.row_id)
         and r.misconceptions is distinct from (select rtrim(string_agg(case when m.text ~ '[.!?]$' then m.text else m.text || ';' end, ' ' order by m.item_no), ';') from cms.cms_row_misconceptions m where m.row_id = r.row_id and m.status = 'active')) as text_off,
      (select count(*)::int from cms.cms_content_rows r where r.source = 'CMS' and r.row_id !~ ('^C' || r.row_class || '-') and not exists (
         select 1 from cms.cms_reviews v where v.target_table = 'cms_content_rows' and v.target_id = r.row_id and v.action = 'science_row' and v.field_diff ? 'row_class')) as bad_id,
      (select count(*)::int from cms.cms_content_rows r where r.cms_edited_at is not null and not exists (
         select 1 from cms.cms_reviews v where v.target_table = 'cms_content_rows' and v.target_id = r.row_id)) as unaudited`;
    check('CMS content rows: no originality fields (own writing), IDs follow C<class>-<code>-<n>, every change audited',
      c!.cms_checked === 0 && c!.bad_id === 0 && c!.unaudited === 0, `${c!.cms_checked} with originality, ${c!.bad_id} odd IDs, ${c!.unaudited} unaudited`);
    check('rows edited in the CMS: the misconceptions text equals their active items', c!.text_off === 0, `${c!.text_off} rows differ`);
  }

  // 0085 (Sambit 24 Dec 2026): rows and topics from import:science-concepts: Claude-added, a 'create' audit row tied to the import, topic in its chapter, a home-class link
  if (hasCmsRows) {
    const [s] = await sql`select
      (select count(*)::int from cms.cms_content_rows r join cms.cms_imports i on i.import_id = r.import_id and i.kind = 'science_concepts') as n,
      (select count(*)::int from cms.cms_content_rows r join cms.cms_imports i on i.import_id = r.import_id and i.kind = 'science_concepts'
        where r.source <> 'Claude-added' or r.chapter_id <> (select t.chapter_id from cms.cms_topics t where t.topic_id = r.topic_id)
           or not exists (select 1 from cms.cms_reviews v where v.target_table = 'cms_content_rows' and v.target_id = r.row_id and v.action = 'create' and v.import_id = r.import_id)) as bad_rows,
      (select count(*)::int from cms.cms_topics t where exists (select 1 from cms.cms_reviews v where v.target_table = 'cms_topics' and v.target_id = t.topic_id
           and v.action = 'create' and v.by_label = 'import:science-concepts')
        and not exists (select 1 from cms.cms_topic_classes c where c.topic_id = t.topic_id and c.class = t.class)) as bad_topics`;
    check('rows and topics from import:science-concepts: Claude-added, audited per row with the import, in their topic\'s chapter; topics linked to their home class',
      s!.bad_rows === 0 && s!.bad_topics === 0, `${s!.n} rows; ${s!.bad_rows} bad rows, ${s!.bad_topics} topics without a home-class link`);
  }

  // Q21 (17 Nov 2026): the Held-out area holds our own content and citations only; never a near-copy
  if ((await sql`select to_regclass('cms.cms_held_out') as t`)[0]!.t !== null) {
    const [h] = await sql`select
      (select count(*)::int from cms.cms_held_out where originality ->> 'result' = 'near_copy') as near,
      (select count(*)::int from cms.cms_held_out where originality is not null and exists (select 1 from jsonb_object_keys(originality) k
         where k not in ('checked_at', 'result', 'similarity', 'same_numbers', 'closest_ref', 'field', 'checked', 'missing', 'threshold', 'near_copy_threshold', 'tool'))) as odd_orig,
      (select count(*)::int from cms.cms_held_out where question ?| array['book_text', 'item_text', 'source_text', 'page_text']) as book_text,
      (select count(*)::int from cms.cms_held_out h where h.status = 'placed' and not exists (select 1 from cms.cms_questions q where q.question_id = h.placed_question_id
         and (q.file_key = h.file_key or (h.run_id is not null and exists (select 1 from cms.cms_question_versions v where v.question_id = q.question_id and v.run_id = h.run_id))))) as bad_place`;
    check('held-out items: no near-copy, citation-only originality, no book text, placed ones exist with their key',
      h!.near === 0 && h!.odd_orig === 0 && h!.book_text === 0 && h!.bad_place === 0, `${h!.near} near-copy, ${h!.odd_orig} odd originality, ${h!.book_text} book text, ${h!.bad_place} bad placements`);
  }

  // Q38 (23 Nov 2026): generated questions come from a run, are production, never a near-copy, keep their run's ledger
  if ((await sql`select to_regclass('cms.cms_generation_items') as t`)[0]!.t !== null) {
    const [g] = await sql`select
      (select count(*)::int from cms.cms_generation_items i where i.status = 'imported' and not exists (
         select 1 from cms.cms_question_versions v join cms.cms_questions q using (question_id)
          where v.version_id = i.version_id and q.question_id = i.question_id and v.run_id = i.run_id and v.created_from = 'generation' and q.bank = 'production')) as bad_item,
      -- "no item with this version, nor one for this question in this run": two NOT EXISTS (same meaning as one NOT EXISTS over an OR),
      -- so the planner can hash anti-join; the OR form was a nested loop that ran past real's 2-minute limit (27 Dec 2026)
      (select count(*)::int from cms.cms_question_versions v join cms.cms_generation_runs r using (run_id) where r.kind = 'pack' and v.version_no = 1
         and not exists (select 1 from cms.cms_generation_items i where i.version_id = v.version_id)
         and not exists (select 1 from cms.cms_generation_items i where i.question_id = v.question_id and i.run_id = r.run_id)) as no_item,
      (select count(*)::int from cms.cms_originality_checks o join cms.cms_question_versions v using (version_id) join cms.cms_generation_runs r on r.run_id = v.run_id
         where r.kind = 'pack' and o.import_id in (select i.import_id from cms.cms_imports i where i.kind = 'generation_pack') and o.result = 'near_copy') as near,
      (select count(*)::int from cms.cms_generation_items where checks ?| array['book_text', 'item_text', 'source_text', 'page_text']) as book_text`;
    check('generated questions: each imported item is a production version of its run, no near-copy, no book text in the ledger',
      g!.bad_item === 0 && g!.no_item === 0 && g!.near === 0 && g!.book_text === 0, `${g!.bad_item} bad items, ${g!.no_item} versions without an item, ${g!.near} near-copy, ${g!.book_text} book text`);
  }

  // Q20 (17 Nov 2026): every stored tier follows "Tier uses Level" (enforced once tier:recompute has run)
  const tierOff = await tierChanges(sql);
  const [tr] = await sql`select exists (select 1 from cms.cms_imports where kind = 'tier_recompute' and finished_at is not null) as done`
    .catch(() => [{ done: false }]);
  check('stored tiers follow "Tier uses Level" (Q20)', !tr!.done || tierOff.length === 0,
    `${tierOff.length} version(s) differ${tr!.done ? '' : ' (tier:recompute not run yet)'}`);

  // Q24 (17 Nov 2026): concept class = "first taught in", lower only; the catalogued class is never lost
  const [hasQ24] = await sql`select exists (select 1 from information_schema.columns where table_schema = 'cms' and table_name = 'cms_concepts' and column_name = 'class_legacy') as yes`;
  if (hasQ24!.yes) {
    const [cc] = await sql`select count(*) filter (where class_basis = 'first_taught' and (class_legacy is null or class >= class_legacy))::int as bad,
                                  count(*) filter (where class_basis = 'first_taught')::int as lowered from cms.cms_concepts`;
    const [aud] = await sql`select count(*)::int as n from cms.cms_concepts c where c.class_basis = 'first_taught'
                             and not exists (select 1 from cms.cms_reviews r where r.target = 'catalogue' and r.target_id = c.concept_id and r.action = 'derived_update')`;
    check('concept classes "first taught in" (Q24): lowered only, catalogued class kept, every change audited', cc!.bad === 0 && aud!.n === 0,
      `${cc!.lowered} lowered, ${cc!.bad} wrong, ${aud!.n} without an audit row`);
    // Drift (new imports since the last run) is information only, never a failure: re-run concept:first-taught (checklist D11)
    const drift = await conceptClassChanges(sql);
    check('info: concept classes in step with "first taught in" (re-run concept:first-taught after Math imports)', true,
      drift.length ? `${drift.length} concept(s) would change: ${drift.slice(0, 5).map((d) => `${d.concept_id} ${d.before}→${d.after}`).join(', ')}` : 'in step');
  }

  // 0041 (Round 2, 17 Nov 2026): Science question attributes (Q26), the retired authored tier (Q27), settings by subject (Q28),
  // Science wrong-option tags (Q32)
  const [has41] = await sql`select exists (select 1 from information_schema.columns where table_schema = 'cms' and table_name = 'cms_question_versions' and column_name = 'science_question_type') as yes`;
  if (has41!.yes) {
    const [s1] = await sql`
      select (select count(*) from cms.cms_question_versions v join cms.cms_questions q on q.question_id = v.question_id
               where q.subject <> 'science' and (v.science_question_type is not null or v.has_experiment is not null or v.science_tier_legacy is not null
                     -- 0056 (English E3): setting familiarity and hidden idea are shared with English
                     or (q.subject <> 'grammar' and (v.setting_familiarity is not null or v.has_hidden_idea is not null))))::int as on_math,
             (select count(*) from cms.cms_question_versions v where v.level_tier is not null and v.science_tier_legacy is distinct from v.level_tier)::int as legacy_lost,
             (select count(*) from cms.cms_questions q join cms.cms_settings s on s.setting_id = q.setting_id
               where s.subject not in (q.subject, 'both') and q.subject <> 'grammar')::int as setting_subject,   -- 0056: English may use a setting of any subject
             (select count(*) from cms.cms_question_versions v join cms.cms_questions q on q.question_id = v.question_id
               join cms.cms_version_wrong_answers w on w.version_id = v.version_id
               where q.subject = 'science' and v.status = 'approved' and w.tag = 'concept_error'
                 and not exists (select 1 from cms.cms_question_content_rows l where l.version_id = v.version_id and l.row_id = w.target_row_id))::int as ce_unlinked,
             (select count(*) from cms.cms_question_versions v join cms.cms_questions q on q.question_id = v.question_id
               where q.subject = 'science' and q.bank = 'production' and v.status = 'approved' and v.science_question_type is null)::int as approved_untyped`;
    check('Science attributes (0041): Science-only fields, legacy tier kept, settings match the subject, concept errors on own rows, approved Science typed',
      s1!.on_math === 0 && s1!.legacy_lost === 0 && s1!.setting_subject === 0 && s1!.ce_unlinked === 0 && s1!.approved_untyped === 0,
      `${s1!.on_math} non-Science with Science fields, ${s1!.legacy_lost} legacy tiers not kept, ${s1!.setting_subject} settings of another subject, ${s1!.ce_unlinked} concept errors off its rows, ${s1!.approved_untyped} approved untyped`);
  }

  // 0056 (English E3): an English version's tier follows its question level (1–3 School · 4 Achiever · 5 Super Achiever; none without a level)
  const [has56] = await sql`select exists (select 1 from information_schema.columns where table_schema = 'cms' and table_name = 'cms_question_versions' and column_name = 'question_level') as yes`;
  if (has56!.yes) {
    const [e] = await sql`
      select count(*)::int as off, (select count(*)::int from cms.cms_question_versions v join cms.cms_questions q using (question_id) where q.subject = 'grammar') as n
        from cms.cms_question_versions v join cms.cms_questions q using (question_id)
       where q.subject = 'grammar' and v.tier is distinct from case when v.question_level between 1 and 3 then 'School' when v.question_level = 4 then 'Achiever'
                                                                  when v.question_level = 5 then 'Super Achiever' end`;
    check('English tiers follow the question level (0056)', e!.off === 0, `${e!.off} of ${e!.n} English version(s) differ`);
  }

  // 0064–0065 (passage model, plan docs/plan-2026-12-10-q47-passage-model.md §10.5): passages and passage questions
  if ((await sql`select to_regclass('cms.cms_passages') as t`)[0]!.t !== null) {
    const [pq] = await sql`
      select (select count(*)::int from cms.cms_questions q join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version
               where q.subject = 'grammar' and ((v.item_type_id = 'IT12') is distinct from (q.passage_id is not null)
                     or (q.passage_id is not null and v.comprehension_level is null) or (q.passage_id is null and v.comprehension_level is not null))) as link_off,
             (select count(*)::int from cms.cms_questions q left join cms.cms_question_versions v using (question_id)
               where q.subject <> 'grammar' and (q.passage_id is not null or v.comprehension_level is not null or v.passage_version_checked is not null)) as not_english,
             (select count(*)::int from cms.cms_questions q join cms.cms_passages p using (passage_id)
               where q.approved_version is not null and q.retired_at is null and p.approved_version is null) as approved_no_passage,
             (select count(*)::int from cms.cms_passage_ready_questions r
                join cms.cms_passages p on p.passage_id = r.passage_id
                join cms.cms_question_versions av on av.version_id = r.version_id
                join cms.cms_passage_versions pv on pv.version_id = r.passage_version_id
               where p.retired_at is not null or p.approved_version is null or pv.version_no <> p.approved_version or pv.status <> 'approved'
                  or av.status <> 'approved' or av.passage_version_checked is distinct from p.approved_version) as ready_off,
             (select count(*)::int from cms.cms_passages p join cms.cms_questions q using (passage_id)
               where p.retired_at is not null and q.retired_at is null and q.approved_version is not null) as retired_live`;
    check('passage questions (0065): IT12 ⇔ a passage, a comprehension level with a passage only; passage fields on English only',
      pq!.link_off === 0 && pq!.not_english === 0, `${pq!.link_off} English question(s) off the rule, ${pq!.not_english} non-English with passage fields`);
    check('passage questions (0065): none approved on a never-approved passage; the ready list holds only approved, re-checked questions on an approved passage',
      pq!.approved_no_passage === 0 && pq!.ready_off === 0, `${pq!.approved_no_passage} approved on a never-approved passage, ${pq!.ready_off} ready rows off`);
    check('passages (0065): no retired passage with a live approved question', pq!.retired_live === 0, `${pq!.retired_live} question(s)`);
    // stored word counts = a recount, in SQL and with the shared TypeScript rule
    const pvs = await sql<{ version_id: number; text: string; word_count: number; sql_count: number }[]>`
      select version_id, text, word_count, cms.cms_word_count(text) as sql_count from cms.cms_passage_versions`;
    const off = pvs.filter((v) => v.word_count !== v.sql_count || v.word_count !== wordCount(v.text));
    check('passages (0064): every stored word count equals a recount (SQL and shared/passage.ts)', off.length === 0,
      off.length ? `${off.length} of ${pvs.length} differ (version ${off.slice(0, 5).map((v) => v.version_id).join(', ')})` : `${pvs.length} passage version(s)`);
  }

  // 0066 (passage model PR 2, §10.5 items 5 and 6): IDs in the registry, own writing only, no near-copy, citations and numbers only
  if ((await sql`select to_regclass('cms.cms_passage_originality') as t`)[0]!.t !== null) {
    const [px] = await sql`
      select (select count(*)::int from cms.cms_passages p where not exists (select 1 from cms.cms_key_reservations r
                where r.kind = 'passage' and r.prefix = 'PSG' and substring(p.passage_id from 5)::int between r.first_no and r.last_no)) as unregistered,
             (select count(*)::int from cms.cms_passage_versions where source <> 'own') as not_own,
             (select count(*)::int from cms.cms_passage_versions v where v.created_from = 'generation' and exists (
                select 1 from cms.cms_passage_originality o where o.version_id = v.version_id and o.import_id = v.import_id and o.result = 'near_copy')) as near_imported,
             (select count(*)::int from cms.cms_passage_versions v where v.status = 'approved' and coalesce((select o.result from cms.cms_passage_originality o
                where o.version_id = v.version_id order by o.check_id desc limit 1), 'none') not in ('clear', 'flagged')) as approved_unchecked,
             (select count(*)::int from cms.cms_passage_originality o where char_length(coalesce(o.closest_ref, '')) > 120 or coalesce(o.closest_ref, '') ~ '[\n\r]'
                or exists (select 1 from jsonb_array_elements(o.checked || o.missing) x where jsonb_typeof(x) <> 'string' or char_length(x #>> '{}') > 120 or (x #>> '{}') ~ '[\n\r]')) as long_cites,
             (select count(*)::int from cms.cms_generation_passages where warnings::text ~* '"(book_text|item_text|source_text|page_text)"' or coalesce(review, '{}') ?| array['book_text', 'item_text', 'source_text', 'page_text']) as ledger_book`;
    const origCols = (await sql`select column_name from information_schema.columns where table_schema = 'cms' and table_name = 'cms_passage_originality' order by 1`).map((c) => c.column_name as string);
    check('passages (0066): every passage ID is in the key registry (kind passage); every version is our own writing',
      px!.unregistered === 0 && px!.not_own === 0, `${px!.unregistered} without a registry row, ${px!.not_own} not own`);
    check('passages (0066): no near-copy passage imported; every approved version has a clear or flagged latest originality result',
      px!.near_imported === 0 && px!.approved_unchecked === 0, `${px!.near_imported} near-copy imported, ${px!.approved_unchecked} approved without a clear / flagged result`);
    check('passage originality (0066): numbers and citations only (fixed columns; short one-line citations); no book-text keys in the passage ledger',
      origCols.join() === ['check_id', 'checked', 'checked_at', 'closest_ref', 'identical_lines', 'import_id', 'longest_run', 'missing', 'result', 'similarity', 'thresholds', 'tool', 'version_id'].join()
        && px!.long_cites === 0 && px!.ledger_book === 0, `${origCols.join(', ')} · ${px!.long_cites} long citations · ${px!.ledger_book} ledger rows with book-text keys`);
  }

  // 0042 (Q29): a Science tier follows its Science question type (1–3 School · 4 Achiever · 5 Super Achiever; untyped none)
  const [has42] = await sql`select exists (select 1 from information_schema.views where table_schema = 'cms' and table_name = 'cms_science_derived') as yes`;
  if (has42!.yes) {
    const [st] = await sql`select count(*)::int as n from cms.cms_question_versions v join cms.cms_questions q on q.question_id = v.question_id
      where q.subject = 'science' and v.tier is distinct from case when v.science_question_type between 1 and 3 then 'School'
        when v.science_question_type = 4 then 'Achiever' when v.science_question_type = 5 then 'Super Achiever' end`;
    check('Science tiers follow the Science question type (Q29)', st!.n === 0, `${st!.n} version(s) differ`);
  }

  // 0045 (Q13, 18 Nov 2026): Course builder. Courses only arrange CMS topics; the book chapter reference holds bare citations.
  const [has45] = await sql`select exists (select 1 from information_schema.tables where table_schema = 'cms' and table_name = 'cms_courses') as yes`;
  if (has45!.yes) {
    const refCols = (await sql`select column_name from information_schema.columns where table_schema = 'cms' and table_name = 'cms_ref_book_chapters' order by 1`).map((r) => r.column_name as string);
    check('book chapter reference holds only book, class, subject, chapter number and title (bare citations)',
      refCols.join() === ['book', 'book_title', 'ch_name', 'ch_no', 'class', 'import_id', 'ref_id', 'subject', 'updated_at'].join(), refCols.join(', '));
    const [cx] = await sql`
      select (select count(*) from cms.cms_course_topic_items i join cms.cms_courses c on c.course_id = i.course_id
               join cms.cms_topics t on t.topic_id = i.topic_id join cms.cms_chapters ch on ch.chapter_id = t.chapter_id
               where i.removed_at is null and (t.topic_kind <> 'normal' or ch.subject <> c.subject))::int as bad_topic,
             (select count(*) from cms.cms_course_achievers a join cms.cms_courses c on c.course_id = a.course_id
               join cms.cms_chapters ch on ch.chapter_id = a.chapter_id where a.removed_at is null and (c.subject <> 'math' or ch.subject <> c.subject))::int as bad_ach,
             (select count(*) from cms.cms_course_topic_items i join cms.cms_course_topics t on t.course_topic_id = i.course_topic_id
               where i.removed_at is null and t.status <> 'active')::int as on_retired,
             (select count(*) from cms.cms_courses c where not exists (select 1 from cms.cms_reviews r where r.target = 'course'
               and r.target_table = 'cms_courses' and r.target_id = c.course_id and r.action = 'create'))::int as unaudited`;
    check('courses (0045): CMS topics of the course subject, Achievers only on Math, no links on retired display topics, every course audited',
      cx!.bad_topic === 0 && cx!.bad_ach === 0 && cx!.on_retired === 0 && cx!.unaudited === 0,
      `${cx!.bad_topic} wrong topics, ${cx!.bad_ach} wrong Achievers links, ${cx!.on_retired} links on retired topics, ${cx!.unaudited} courses without a create row`);
    const pub = await sql`select c.course_id, count(e.kind)::int as n from cms.cms_courses c cross join lateral cms.cms_course_errors(c.course_id) e
                           where c.status = 'published' group by c.course_id`;
    check('info: published courses with an open ✗ check (e.g. a CMS topic retired since)', true, pub.length ? pub.map((p) => `${p.course_id} ${p.n}`).join(', ') : 'none');
    const [rb] = await sql`select count(*)::int as n from cms.cms_ref_book_chapters`;
    check('info: book chapter reference loaded (npm run import:book-chapters)', true, `${rb!.n} chapters`);
    const [has73] = await sql`select count(*)::int as n from information_schema.columns where table_schema = 'cms' and table_name = 'cms_discovery_groups' and column_name = 'dup_of'`;
    if (has73!.n) {
      const [dx] = await sql`select
          (select count(*)::int from cms.cms_discovery_groups g cross join lateral jsonb_array_elements(coalesce(g.dup_of, '[]')) e
            where not exists (select 1 from cms.cms_discovery_groups o where o.group_pk = (e ->> 'group_pk')::bigint and o.run_id = g.run_id
                                and o.kind = g.kind and o.concept_id = e ->> 'concept_id' and o.group_id = e ->> 'group_id' and o.concept_id <> g.concept_id)
               or e ->> 'suggested_owner' not in (g.concept_id, e ->> 'concept_id')) as bad_flags,
          (select count(*)::int from cms.cms_discovery_runs r where r.status = 'superseded'
             and not exists (select 1 from cms.cms_discovery_runs n where n.run_id = r.superseded_by and n.status <> 'superseded')) as bad_superseded,
          (select count(*)::int from cms.cms_discovery_groups where jsonb_array_length(coalesce(dup_of, '[]')) > 0) as flagged`;
      check('discovery duplicate flags (0073): each points to a group of the same run and kind under another concept; the owner is one of the two; superseded runs name a live run',
        dx!.bad_flags === 0 && dx!.bad_superseded === 0, `${dx!.flagged} flagged groups, ${dx!.bad_flags} bad flags, ${dx!.bad_superseded} bad superseded runs`);
    }
    const [has74] = await sql`select count(*)::int as n from information_schema.columns where table_schema = 'cms' and table_name = 'cms_discovery_groups' and column_name = 'question'`;
    if (has74!.n) {
      // step 8 (0075): questions may now sit on any group (pending, accepted, trap); a trap question needs a quick_check
      const [qx] = await sql`select count(*) filter (where question is not null)::int as n,
          count(*) filter (where question is not null and kind = 'speed_trap' and coalesce(btrim(question ->> 'quick_check'), '') = '')::int as no_quick_check,
          count(*) filter (where question is not null and not (
              jsonb_typeof(question) = 'object' and coalesce(btrim(question ->> 'stem'), '') <> ''
              and jsonb_typeof(question -> 'options') = 'object'
              and (select array_agg(k order by k) from jsonb_object_keys(question -> 'options') k) = array['A', 'B', 'C', 'D']
              and (select bool_and(coalesce(btrim(v), '') <> '') from jsonb_each_text(question -> 'options') x(k, v))
              and question ->> 'correct' in ('A', 'B', 'C', 'D')
              and jsonb_typeof(question -> 'wrong_tags') = 'object'
              and (select bool_and(coalesce(btrim(question -> 'wrong_tags' ->> l), '') <> '') from unnest(array['A', 'B', 'C', 'D']) l where l <> question ->> 'correct')
          ))::int as bad_shape
        from cms.cms_discovery_groups`;
      check('discovery questions (0074, relaxed by 0075): each has a stem, options A to D, a correct letter and a tag on every wrong option; a trap question has a quick_check',
        qx!.no_quick_check === 0 && qx!.bad_shape === 0, `${qx!.n} questions, ${qx!.bad_shape} with a bad shape, ${qx!.no_quick_check} trap questions without a quick_check`);
      const [has75] = await sql`select count(*)::int as n from information_schema.columns where table_schema = 'cms' and table_name = 'cms_discovery_groups' and column_name = 'final'`;
      if (has75!.n) {
        const [fx] = await sql`select count(*) filter (where final is not null)::int as n,
            count(*) filter (where final is not null and kind = 'micro_concept' and (coalesce(btrim(final ->> 'statement'), '') = ''
                             or (substring(final ->> 'prompt_version' from '^v([0-9]+)')::int >= 2 and coalesce(btrim(final ->> 'name'), '') = '')))::int as bad_micro,
            count(*) filter (where final is not null and kind = 'speed_trap'
                             and (coalesce(btrim(final ->> 'scenario'), '') = '' or coalesce(btrim(final ->> 'quick_way'), '') = '' or coalesce(btrim(final ->> 'rule'), '') = ''))::int as bad_trap,
            count(*) filter (where final is not null and (coalesce(final ->> 'prompt_sha256', '') = '' or coalesce(final ->> 'model', '') = ''))::int as no_source,
            count(*) filter (where review_edits is not null and exists (select 1 from jsonb_object_keys(review_edits) k where not k = any (
                case kind when 'micro_concept' then array['name', 'type', 'statement', 'example', 'question']
                          else array['scenario', 'clue', 'lengthy_way', 'quick_way', 'holds_when', 'example', 'rule', 'question'] end)))::int as bad_edit_key,
            count(*) filter (where review_edits ? 'question' and not cms.cms_discovery_question_ok(review_edits -> 'question'))::int as bad_edit_q,
            count(*) filter (where status in ('accepted', 'accepted_existing') and kind = 'micro_concept'
                             and not exists (select 1 from cms.cms_micro_concepts m where m.micro_id = result_micro_id and m.status <> 'retired'))::int as accepted_retired,
            count(*) filter (where status = 'accepted' and kind = 'speed_trap'
                             and not exists (select 1 from cms.cms_speed_traps s where s.spt_id = result_spt_id and s.status <> 'retired'))::int as trap_retired
          from cms.cms_discovery_groups`;
        check('discovery records (0075; record v2 since 0077 also a title): each merged record has its text and its source (model, prompt); Sambit\'s edits use allowed fields and valid questions; an accepted group points to a live MCR / SPT',
          fx!.bad_micro + fx!.bad_trap + fx!.no_source + fx!.bad_edit_key + fx!.bad_edit_q + fx!.accepted_retired + fx!.trap_retired === 0,
          `${fx!.n} records; bad: ${fx!.bad_micro} micro, ${fx!.bad_trap} trap, ${fx!.no_source} no source, ${fx!.bad_edit_key} edit keys, ${fx!.bad_edit_q} edited questions; `
          + `${fx!.accepted_retired} accepted on a retired MCR, ${fx!.trap_retired} on a retired SPT`);
      }
    }
  }

  // Images phase 1 (0078, Sambit 18 Dec 2026): generated pictures of discovery groups, their checks and jobs
  const [has78] = await sql`select count(*)::int as n from information_schema.tables where table_schema = 'cms' and table_name = 'cms_image_jobs'`;
  if (has78!.n) {
    const [im] = await sql`
      select (select count(*)::int from cms.cms_version_images where group_pk is not null) as n_images,
        (select count(*)::int from cms.cms_version_images i where i.group_pk is not null and i.state = 'current'
          and not exists (select 1 from cms.cms_image_media m where m.group_pk = i.group_pk and m.slot = i.slot and m.option_key is not distinct from i.option_key)) as no_media,
        (select count(*)::int from cms.cms_version_images i where i.group_pk is not null and i.state = 'current' and i.check_state = 'rejected') as current_rejected,
        (select count(*)::int from cms.cms_discovery_groups g where (g.image_status is not null or exists (select 1 from cms.cms_image_media m where m.group_pk = g.group_pk))
          and g.image_status is distinct from cms.cms_image_status_of(null, g.group_pk)) as status_drift,
        (select count(*)::int from cms.cms_image_checks c where exists (select 1 from unnest(c.image_ids) x where not exists (
          select 1 from cms.cms_version_images i where i.image_id = x and i.group_pk is not distinct from c.group_pk and i.version_id is not distinct from c.version_id
          and (i.job_id = c.job_id or exists (select 1 from cms.cms_image_jobs kj where kj.job_id = c.job_id and coalesce(to_jsonb(kj) -> 'kept_image_ids', '[]') @> to_jsonb(x)))))) as check_foreign_image,
        (select count(*)::int from cms.cms_image_jobs j where j.status = 'done' and not exists (select 1 from cms.cms_version_images i where i.job_id = j.job_id)
          and coalesce(jsonb_array_length(to_jsonb(j) -> 'kept_image_ids'), 0) = 0) as done_without_image,
        (select count(*)::int from cms.cms_image_jobs j where j.status = 'done' and exists (select 1 from cms.cms_version_images i where i.job_id = j.job_id and i.state = 'current' and i.check_state = 'failed')) as done_with_failed,
        (select count(*)::int from cms.cms_image_jobs j where j.status = 'running' and j.lease_until < now() - interval '1 hour') as stale_running,
        (select count(*)::int from cms.cms_image_media m join cms.cms_discovery_groups g on g.group_pk = m.group_pk where m.slot = 'option'
          and not coalesce(g.question -> 'options', '{}') ? m.option_key) as media_bad_option`;
    check('images (0078): every current group picture has its description; none current is rejected; group image_status matches its pictures and jobs; checks name only their own job\'s pictures (or one it kept, 0080); a done job has pictures (or kept one) and none failed; option pictures belong to real options',
      im!.no_media + im!.current_rejected + im!.status_drift + im!.check_foreign_image + im!.done_without_image + im!.done_with_failed + im!.media_bad_option === 0,
      `${im!.n_images} group pictures; ${im!.no_media} without description, ${im!.current_rejected} current rejected, ${im!.status_drift} status drift, `
      + `${im!.check_foreign_image} checks with a foreign picture, ${im!.done_without_image} done jobs without pictures, ${im!.done_with_failed} done with a failed picture, ${im!.media_bad_option} bad option keys`);
    check('info: picture jobs running with a lease that ran out over an hour ago (the worker re-queues them)', true, `${im!.stale_running}`);
    // 0080 (Sambit 18 Dec 2026): geometric pictures drawn by code from a spec; representative ones by Gemini
    const [has80] = await sql`select count(*)::int as n from information_schema.columns where table_schema = 'cms' and table_name = 'cms_version_images' and column_name = 'spec_sha'`;
    if (has80!.n) {
      const [gx] = await sql`
        select count(*) filter (where group_pk is not null and method = 'code')::int as code,
               count(*) filter (where group_pk is not null and method = 'gemini')::int as gemini,
               count(*) filter (where group_pk is not null and method is null)::int as before_0080,
               count(*) filter (where group_pk is not null and method = 'code' and (spec ->> 'template') is null)::int as code_no_template,
               count(*) filter (where group_pk is not null and method is not null and method <> 'code' and spec is not null)::int as spec_on_gemini,
               count(*) filter (where group_pk is not null and classification is not null and method is null)::int as class_without_method
          from cms.cms_version_images`;
      check('images (0080): a code-drawn group picture carries its spec (with a template) and is source svg_render; a Gemini one has no spec',
        gx!.code_no_template + gx!.spec_on_gemini + gx!.class_without_method === 0,
        `${gx!.code} by code, ${gx!.gemini} by Gemini, ${gx!.before_0080} before 0080; bad: ${gx!.code_no_template} code without template, ${gx!.spec_on_gemini} Gemini with a spec, ${gx!.class_without_method} classified without a method`);
    }
  }

  // English micro-concepts (0086): English links keep 1 primary and at most 1 secondary; English types stay on English concepts;
  // English micro-concepts never get a class level; passage positions sit on passage questions of the passage's classes
  if ((await sql`select to_regprocedure('cms.cms_class_set(smallint[])') as f`)[0]!.f !== null) {
    const [e86] = await sql`select
        (select count(*)::int from (select l.question_id from cms.cms_question_micro_concepts l join cms.cms_questions q on q.question_id = l.question_id
           where q.subject = 'grammar' group by l.question_id
           having count(*) filter (where l.role = 'primary') <> 1 or count(*) filter (where l.role = 'secondary') > 1) x) as bad_links,
        (select count(*)::int from cms.cms_question_micro_concepts l join cms.cms_micro_concepts m on m.micro_id = l.micro_id join cms.cms_concepts c on c.concept_id = m.concept_id
           join cms.cms_questions q on q.question_id = l.question_id where c.subject <> q.subject) as cross_subject,
        (select count(*)::int from cms.cms_micro_concepts m join cms.cms_concepts c on c.concept_id = m.concept_id
           where (m.type in ('rule', 'exception', 'usage') and c.subject <> 'grammar') or (c.subject = 'grammar' and m.type not in ('base_skill', 'rule', 'exception', 'usage', 'misconception'))) as bad_types,
        (select count(*)::int from cms.cms_micro_class_levels l join cms.cms_micro_concepts m on m.micro_id = l.micro_id join cms.cms_concepts c on c.concept_id = m.concept_id
           where c.subject <> 'math') as english_levels,
        (select count(*)::int from cms.cms_questions q left join cms.cms_passages p on p.passage_id = q.passage_id
           where q.passage_position is not null and (p.passage_id is null or not (q.level = p.class or q.level = any (p.extra_classes)))) as bad_positions`;
    check('English micro-concepts (0086): English questions keep 1 primary and at most 1 secondary link; links stay within a subject; English types only on English concepts; no English class levels; passage positions in the passage\'s classes',
      e86!.bad_links === 0 && e86!.cross_subject === 0 && e86!.bad_types === 0 && e86!.english_levels === 0 && e86!.bad_positions === 0,
      `${e86!.bad_links} English questions off the link rule, ${e86!.cross_subject} cross-subject links, ${e86!.bad_types} wrong types, ${e86!.english_levels} non-Math class levels, ${e86!.bad_positions} positions off`);
  }

  // English originality (0063, Sambit 30 Nov 2026): no source text, so gen:import records "not applicable" for every English question it
  // imports. A question of a finished English run that still waits for the check could never be approved. Hand-added ones do wait (not here).
  if ((await sql`select to_regprocedure('cms.cms_originality_not_applicable(jsonb)') as f`)[0]!.f !== null) {
    const [na] = await sql`select count(distinct q.question_id)::int as n, count(distinct q.question_id) filter (where v.originality_pending)::int as pending
        from cms.cms_generation_items gi join cms.cms_generation_runs g on g.run_id = gi.run_id
        join cms.cms_questions q on q.question_id = gi.question_id
        join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version
       where g.subject = 'grammar' and g.status = 'imported' and gi.status = 'imported' and q.subject = 'grammar' and q.retired_at is null`;
    check('English originality (0063): no question of a finished English run waits for an originality check (it would block approval)',
      na!.pending === 0, `${na!.pending} of ${na!.n} pending${na!.pending ? ' (npm run originality:na)' : ''}`);
  }

  // Question → micro-concept mapping (0081, Sambit 20 Dec 2026)
  const [has81] = await sql`select count(*)::int as n from information_schema.tables where table_schema = 'cms' and table_name = 'cms_question_mapping_links'`;
  if (has81!.n) {
    const mfns = await sql`select p.proname, has_function_privilege('authenticated', p.oid, 'execute') as auth, has_function_privilege('cms_reader', p.oid, 'execute') as reader,
                                  has_function_privilege('cms_gen_writer', p.oid, 'execute') as genw,
                                  exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE') as public_exec
                             from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'cms' and p.proname like 'cms\\_mapping\\_%'`;
    const badM = mfns.filter((f) => f.public_exec || f.reader || f.genw || f.auth !== ['cms_mapping_set_active', 'cms_mapping_decide', 'cms_mapping_edit', 'cms_mapping_flag_keep'].includes(f.proname));
    check('mapping functions (0081): none for PUBLIC, cms_reader or cms_gen_writer; only the screen actions (set_active, decide, edit, flag_keep) for authenticated (loader and internals: cms_owner)',
      mfns.length >= 11 && badM.length === 0, badM.map((f) => f.proname).join(', ') || `${mfns.length} functions`);
    // 0084: a clone's copied mapping carries its parent's review; it is audited by the clone's import / re-sync row (mapping_load),
    // and links a re-sync replaced are listed in that row (removed_links)
    const copies84 = (await sql`select count(*)::int as n from information_schema.columns where table_schema = 'cms' and table_name = 'cms_question_mappings' and column_name = 'copied_from'`)[0]!.n === 1;
    const [mx] = await sql`select
        (select count(*)::int from cms.cms_question_mappings m where not (
           (select count(*) from cms.cms_question_mapping_links l where l.mapping_id = m.mapping_id and l.removed_at is null and l.role = 'primary') = 1
           or (m.decision = 'low_confidence' and not exists (select 1 from cms.cms_question_mapping_links l where l.mapping_id = m.mapping_id and l.removed_at is null)))) as bad_primary,
        (select count(*)::int from cms.cms_question_mapping_links l where l.removed_at is null and l.state = 'resolved'
           and not exists (select 1 from cms.cms_micro_concepts mc where mc.micro_id = l.resolved_micro_id and mc.status <> 'retired')) as resolved_dead,
        (select count(*)::int from cms.cms_question_mapping_links l left join cms.cms_mapping_proposals p on p.proposal_pk = l.proposal_pk
           join cms.cms_discovery_groups g on g.group_pk = coalesce(l.group_pk, p.group_pk)
           where l.removed_at is null and l.state = 'staged' and g.status <> 'pending') as staged_decided,
        (select count(*)::int from cms.cms_question_mapping_links l join cms.cms_discovery_groups g on g.group_pk = l.group_pk
           where l.discovery_key <> g.concept_id || '/' || g.group_id) as key_mismatch,
        (select count(*)::int from cms.cms_mapping_proposals p join cms.cms_discovery_groups g on g.group_pk = p.group_pk join cms.cms_discovery_runs r on r.run_id = g.run_id
           where r.origin <> 'mapping' or g.concept_id <> p.home_concept_id) as proposal_bad_group,
        (select count(*)::int from cms.cms_question_mappings) as mappings,
        (select count(*)::int from cms.cms_question_mapping_links where removed_at is null) as links,
        (select count(*)::int from cms.cms_question_mapping_links where removed_at is null and state = 'staged') as staged,
        (select count(*)::int from cms.cms_question_mapping_links where removed_at is null and state = 'resolved') as resolved,
        (select count(*)::int from cms.cms_question_mapping_links where removed_at is null and state = 'review') as review,
        (select count(*)::int from cms.cms_question_mappings where flags <> '[]') as flagged,
        (select count(*)::int from cms.cms_question_mapping_links where removed_at is null and resolved_via = 'existing') as via_existing,
        (select count(*)::int from cms.cms_question_mappings m join cms.cms_mapping_runs r on r.run_id = m.run_id where m.review_status <> 'to_review'
           and not exists (select 1 from cms.cms_reviews v where v.target = 'mapping' and v.action in ('mapping_review', 'mapping_edit') and v.target_id = r.run_label || ' · ' || m.question_id)
           ${copies84 ? sql`and not (m.copied_from is not null and exists (select 1 from cms.cms_reviews v where v.target = 'mapping' and v.action = 'mapping_load' and v.target_id = m.question_id
                                    and (v.reason like 'copied from parent %' or v.reason like 'synced from parent %')))` : sql``}) as unaudited,
        (select count(*)::int from (select mapping_id, resolved_micro_id from cms.cms_question_mapping_links where removed_at is null and state = 'resolved'
           group by mapping_id, resolved_micro_id having count(*) > 1) d) as dup_mcr,
        (select count(*)::int from cms.cms_question_mapping_links l join cms.cms_question_mappings m on m.mapping_id = l.mapping_id join cms.cms_mapping_runs r on r.run_id = m.run_id
          where l.removed_at is not null
            and not exists (select 1 from cms.cms_reviews v where v.target = 'mapping' and v.target_id = r.run_label || ' · ' || m.question_id
                              and (v.action = 'mapping_edit' or (v.action = 'mapping_merge' and v.field_diff -> 'dropped' ->> 'link_id' = l.link_id::text)))
            ${copies84 ? sql`and not exists (select 1 from cms.cms_reviews v where v.target = 'mapping' and v.action = 'mapping_load' and v.target_id = m.question_id
                                              and v.field_diff -> 'removed_links' @> to_jsonb(l.link_id))` : sql``}) as removed_unaudited,
        (select count(*)::int from cms.cms_reviews where action = 'mapping_merge') as merged,
        (select count(*)::int from cms.cms_mapping_runs where model_name is null) as runs_no_model,
        (select string_agg(run_label || ' ' || coalesce(model_name, '—') || coalesce(' (' || model_name_source || ')', ''), ', ' order by run_id) from cms.cms_mapping_runs) as run_models,
        (select count(*)::int from cms.cms_mapping_review_flags) as flags,
        (select count(*)::int from cms.cms_mapping_review_flags where status = 'open') as flags_open,
        (select count(*)::int from cms.cms_mapping_review_flags where status = 'open' and look_first) as flags_look_first,
        (select count(*)::int from cms.cms_mapping_review_flags f where not exists (select 1 from cms.cms_question_mappings m where m.question_id = f.question_id)) as flags_unmapped,
        (select count(*)::int from cms.cms_mapping_review_flags f where not exists (select 1 from cms.cms_reviews v where v.action = 'mapping_flag'
           and v.target_table = 'cms_mapping_review_flags' and v.target_id = f.question_id and (v.field_diff ->> 'flag_id')::bigint = f.flag_id
           and v.field_diff -> 'status' ->> 'after' = f.status)) as flags_unaudited`;
    check('question mappings (0081): every review decision audited; exactly one live primary (a low-confidence mapping may have no links); resolved links point to a live MCR; staged links only to pending groups; keys match their group; proposals sit in a mapping discovery run under their home concept; no MCR twice in one mapping; every removed link audited (edit or merge); every review flag on a mapped question, its state audited',
      mx!.bad_primary + mx!.resolved_dead + mx!.staged_decided + mx!.key_mismatch + mx!.proposal_bad_group + mx!.unaudited + mx!.dup_mcr + mx!.removed_unaudited + mx!.flags_unmapped + mx!.flags_unaudited === 0,
      `${mx!.mappings} mappings, ${mx!.links} links (${mx!.staged} staged, ${mx!.resolved} resolved [${mx!.via_existing} via existing], ${mx!.review} review), ${mx!.flagged} flagged; bad: ${mx!.bad_primary} primary, ${mx!.unaudited} reviewed without an audit row, `
      + `${mx!.resolved_dead} resolved to a retired MCR, ${mx!.staged_decided} staged on a decided group, ${mx!.key_mismatch} key mismatches, ${mx!.proposal_bad_group} proposal groups, `
      + `${mx!.dup_mcr} MCR twice, ${mx!.removed_unaudited} removed without an audit row; ${mx!.merged} merged so far; model ids: ${mx!.run_models ?? 'no runs'}; `
      + `review flags ${mx!.flags} (${mx!.flags_open} open, ${mx!.flags_look_first} look first; ${mx!.flags_unmapped} on an unmapped question, ${mx!.flags_unaudited} not audited)`);
  }

  // Question origin and lineage, same-shape key, micro-concept class levels (0082, Sambit 22 Dec 2026)
  const [has82] = await sql`select count(*)::int as n from information_schema.tables where table_schema = 'cms' and table_name = 'cms_micro_class_levels'`;
  if (has82!.n) {
    const [has83pre] = await sql`select count(*)::int as n from information_schema.tables where table_schema = 'cms' and table_name = 'cms_levels_contrib'`;
    const SCREEN82 = ['cms_save_clone', 'cms_set_question_origin', 'cms_set_class_level'];
    const INTERNAL82 = ['cms_origin_fill', 'cms_origin_fill_trg', 'cms_lineage_clone', 'cms_levels_recalc', 'cms_levels_mark', 'cms_levels_recalc_trg',
      'cms_levels_touch', 'cms_levels_touch_questions', 'cms_levels_touch_versions', ...(has83pre!.n ? [] : ['cms_levels_touch_concepts'])];   // 0083 replaces touch_concepts
    const f82 = await sql`select p.proname, has_function_privilege('authenticated', p.oid, 'execute') as auth, has_function_privilege('cms_reader', p.oid, 'execute') as reader,
                                 has_function_privilege('anon', p.oid, 'execute') as anon,
                                 has_function_privilege('cms_gen_writer', p.oid, 'execute') as genw,
                                 exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE') as public_exec
                            from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'cms' and p.proname = any (${[...SCREEN82, ...INTERNAL82]})`;
    const bad82 = f82.filter((f) => f.public_exec || f.anon || f.reader || f.genw || f.auth !== SCREEN82.includes(f.proname));
    check('origin and class-level functions (0082): none for PUBLIC, anon, cms_reader or cms_gen_writer; only the screen actions (save_clone, set_question_origin, set_class_level) for authenticated',
      f82.length === SCREEN82.length + INTERNAL82.length && bad82.length === 0, bad82.map((f) => f.proname).join(', ') || `${f82.length} functions`);
    const [bf] = await sql`select value from cms.cms_config where key = 'origin_backfill'`;
    const [o] = await sql`select
        (select count(*)::int from cms.cms_questions where subject = 'math' and (origin is null or made_how is null)) as empty,
        (select count(*)::int from cms.cms_questions where subject <> 'math' and (origin is not null or made_how is not null or book_citations <> '[]' or book_class is not null
            or book_page is not null or parent_question_id is not null or parent_source_ref is not null or origin_by_hand or shape_key is not null)) as non_math_set,
        (select count(*)::int from cms.cms_questions q, jsonb_array_elements(q.book_citations) c
          where jsonb_typeof(c) <> 'object' or exists (select 1 from jsonb_object_keys(c) k where k not in ('publisher', 'source_id', 'class', 'page_from', 'page_to', 'ref_id'))
             or not exists (select 1 from cms.cms_sources s where s.source_id = c ->> 'source_id' and s.publisher = c ->> 'publisher' and s.class is not distinct from (c ->> 'class')::int)
             or (c ? 'ref_id' and not exists (select 1 from cms.cms_source_items i where i.ref_id = c ->> 'ref_id' and i.source_id = c ->> 'source_id'))) as bad_cite,
        (select count(*)::int from cms.cms_questions q where exists (
           select 1 from jsonb_array_elements(q.book_citations) with ordinality a(c, i) join jsonb_array_elements(q.book_citations) with ordinality b(c, j) on b.j = a.i + 1
            where (case a.c ->> 'publisher' when 'NCERT' then 1 when 'DAV' then 2 else 3 end) > (case b.c ->> 'publisher' when 'NCERT' then 1 when 'DAV' then 2 else 3 end))) as not_ncert_first,
        (select count(*)::int from cms.cms_questions q where q.book_class is not null and exists (select 1 from jsonb_array_elements(q.book_citations) c where (c ->> 'class')::int <> q.book_class)) as bad_class,
        (select count(*)::int from cms.cms_questions q where q.book_page is not null and jsonb_array_length(q.book_citations) <> 1) as bad_page,
        (select count(*)::int from cms.cms_questions q where q.parent_source_kind = 'book_item' and not exists (select 1 from cms.cms_source_items i where i.ref_id = q.parent_source_ref)) as bad_item,
        (select count(*)::int from cms.cms_questions c join cms.cms_questions p on p.question_id = c.parent_question_id
          where c.subject <> p.subject or (c.made_how = 'ai_clone' and not c.origin_by_hand and (c.origin, c.book_citations, c.book_class, c.book_page) is distinct from (p.origin, p.book_citations, p.book_class, p.book_page))) as clone_off,
        (select count(*)::int from cms.cms_questions c where c.parent_question_id is not null and c.made_how = 'ai_clone'
            and c.twin_group_id is distinct from (select p.twin_group_id from cms.cms_questions p where p.question_id = c.parent_question_id)) as clone_no_group,
        (select count(*)::int from (select twin_group_id from cms.cms_questions where twin_group_id is not null and subject <> 'grammar' and retired_at is null group by 1 having count(*) < 2) z) as single_nonenglish,
        (select count(*)::int from cms.cms_questions q where q.origin_by_hand and not exists (select 1 from cms.cms_reviews v where v.action = 'origin_set' and v.target_id = q.question_id)) as hand_unaudited,
        (select count(*)::int from cms.cms_questions where parent_question_id is not null) as clones,
        (select string_agg(x, ', ') from (select subject || ' ' || origin || '/' || made_how || ' ' || count(*) as x from cms.cms_questions
           where retired_at is null and bank = 'production' and subject = 'math' group by subject, origin, made_how order by subject, count(*) desc) z) as mix`;
    const ok82 = o!.bad_cite + o!.not_ncert_first + o!.bad_class + o!.bad_page + o!.bad_item + o!.clone_off + o!.clone_no_group + o!.single_nonenglish + o!.hand_unaudited + o!.non_math_set === 0 && (!bf || o!.empty === 0);
    check('question origin (0082): book citations are citations only (publisher, source, class, pages, book item) and NCERT first; headline class / page agree with them; book items exist; a clone carries its parent\'s origin and twin group; no one-member Math / Science twin group; every hand correction audited; Math only: no origin field on a Science / English question; after the back-fill no Math question without origin',
      ok82, `${bf ? `back-filled ${String((bf.value as { at: string }).at).slice(0, 10)}` : 'back-fill not run yet'}; ${o!.empty} Math without origin, ${o!.non_math_set} Science / English with origin fields, ${o!.bad_cite} bad citations, ${o!.not_ncert_first} not NCERT first, `
      + `${o!.bad_class} class / ${o!.bad_page} page off, ${o!.bad_item} missing book items, ${o!.clone_off} clones off their parent, ${o!.clone_no_group} clones outside the parent's group, `
      + `${o!.single_nonenglish} one-member groups, ${o!.hand_unaudited} unaudited; ${o!.clones} clones. Live: ${o!.mix ?? '—'}`);
    const [lv] = await sql`with f as (select * from cms.cms_micro_class_levels_fresh), s as (select * from cms.cms_micro_class_levels where in_scope)
      select (select count(*)::int from f left join s using (key, class) where s.key is null) as missing,
             (select count(*)::int from s left join f using (key, class) where f.key is null) as extra,
             (select count(*)::int from f join s using (key, class) where (f.calc_value, f.n_dav, f.n_ncert, f.n_low, f.via_concept) is distinct from (s.calc_value, s.n_dav, s.n_ncert, s.n_low, s.via_concept)) as differ,
             (select count(*)::int from cms.cms_micro_class_levels l where l.manual_value is not null and coalesce((select v.field_diff -> 'manual_value' ->> 'after' from cms.cms_reviews v
                 where v.action = 'class_level' and v.target_id = l.key || ' · C' || l.class order by v.review_id desc limit 1), '') <> l.manual_value) as manual_unaudited,
             (select count(*)::int from cms.cms_questions q left join cms.cms_shape_key_fresh f using (question_id)
               where q.shape_key is distinct from f.shape_key) as shape_off,
             (select count(*)::int from cms.cms_questions where shape_key is not null) as shape_n, (select count(distinct shape_key)::int from cms.cms_questions) as shape_distinct,
             (select string_agg(n::text, '/' order by class) from (select class, count(*) filter (where coalesce(manual_value, calc_value) = 'core') as n from s group by class) z) as core,
             (select count(*)::int from (select key from s group by key having bool_and(coalesce(manual_value, calc_value) <> 'core')) z) as core_none,
             (select count(distinct key)::int from s) as micros,
             (select count(*)::int from s where manual_value is not null) as manual,
             (select count(*)::int from s where manual_value is not null and manual_value <> calc_value) as differs_manual,
             (select count(*)::int from cms.cms_micro_level_universe where possible_duplicate) as dups`;
    check('class levels (0082): the stored values equal a fresh calculation (every Math micro-concept × class 1–6, counts included); every hand value audited; the stored same-shape keys equal a fresh calculation',
      lv!.missing + lv!.extra + lv!.differ + lv!.manual_unaudited + lv!.shape_off === 0,
      `${lv!.micros} micro-concepts; ${lv!.missing} missing, ${lv!.extra} extra, ${lv!.differ} differ, ${lv!.manual_unaudited} hand values unaudited, ${lv!.shape_off} shape keys off; `
      + `Core by class ${lv!.core}, ${lv!.core_none} Core in no class; ${lv!.manual} set by hand (${lv!.differs_manual} differ); ${lv!.dups} possible duplicates; shape keys ${lv!.shape_n} (${lv!.shape_distinct} distinct)`);

    // 0083 (Sambit 22 Dec 2026): incremental recalculation. Its stored contributions must equal a fresh build from the links view.
    const [has83] = await sql`select count(*)::int as n from information_schema.tables where table_schema = 'cms' and table_name = 'cms_levels_contrib'`;
    if (has83!.n) {
      const INTERNAL83 = ['cms_levels_calc', 'cms_levels_apply', 'cms_levels_contrib_all', 'cms_levels_contrib_for', 'cms_levels_shape', 'cms_levels_recalc_part',
        'cms_levels_request', 'cms_levels_mark_questions', 'cms_levels_mark_keys', 'cms_levels_touch_links', 'cms_levels_touch_groups', 'cms_levels_touch_micro', 'cms_levels_touch_classes', 'cms_levels_concept_keys'];
      const f83 = await sql`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                             where n.nspname = 'cms' and p.proname = any (${INTERNAL83})
                               and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('cms_reader', p.oid, 'execute')
                                    or has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('cms_gen_writer', p.oid, 'execute') or p.prosecdef
                                    or exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE'))`;
      const [nf] = await sql`select count(*)::int as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'cms' and p.proname = any (${INTERNAL83})`;
      const [ct] = await sql`with f as (select question_id, key, class, min(origin) as origin, bool_or(strong) as strong, bool_or(not strong) as weak
                                         from cms.cms_micro_level_links group by 1, 2, 3)
        select (select count(*)::int from f full join cms.cms_levels_contrib c using (question_id, key, class)
                 where c.question_id is null or f.question_id is null or (f.origin, f.strong, f.weak) is distinct from (c.origin, c.strong, c.weak)) as off,
               (select count(*)::int from cms.cms_levels_contrib) as n,
               (select count(*)::int from cms.cms_levels_dirty) as dirty,
               (select last_result ->> 'mode' from cms.cms_levels_state) as last_mode`;
      check('class levels (0083): internal functions run as the caller and are not executable by PUBLIC, anon, authenticated, cms_reader or cms_gen_writer; the stored contributions equal a fresh build from the links; nothing left in the dirty list',
        nf!.n === INTERNAL83.length && f83.length === 0 && ct!.off === 0 && ct!.dirty === 0,
        `${nf!.n}/${INTERNAL83.length} functions${f83.length ? `, open: ${f83.map((f) => f.proname).join(', ')}` : ''}; ${ct!.n} contributions, ${ct!.off} off; ${ct!.dirty} dirty; last recalculation ${ct!.last_mode ?? '—'}`);
    }

    // 0084 (Sambit 22 Dec 2026): clone import. Owner only; copied mappings belong to clones of the same parent; clones never count in class levels.
    const [has84] = await sql`select count(*)::int as n from information_schema.columns where table_schema = 'cms' and table_name = 'cms_question_mappings' and column_name = 'copied_from'`;
    if (has84!.n) {
      const [c84] = await sql`select
          (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'cms' and p.proname in ('cms_clone_import', 'cms_clone_copy_mapping', 'cms_clone_resync', 'cms_clone_sync_plan', 'cms_clone_links_sig')
              and not p.prosecdef and not has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')
              and has_function_privilege('cms_reader', p.oid, 'execute') = (p.proname in ('cms_clone_sync_plan', 'cms_clone_links_sig'))
              and not has_function_privilege('cms_gen_writer', p.oid, 'execute')
              and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE')) as fn_ok,
          (select count(*)::int from cms.cms_question_mappings c join cms.cms_question_mappings s on s.mapping_id = c.copied_from
             join cms.cms_questions q on q.question_id = c.question_id
            where c.run_id <> s.run_id or q.parent_question_id is distinct from s.question_id) as copy_off,
          (select count(*)::int from cms.cms_question_mappings where copied_from is not null) as copied,
          (select count(distinct question_id)::int from cms.cms_question_mappings where copied_from is not null) as clone_q,
          (select count(*)::int from cms.cms_levels_contrib c join cms.cms_questions q using (question_id) where q.parent_question_id is not null) as clone_counted`;
      check('clone import (0084): the clone functions run as the caller, owner only (the re-sync plan also for cms_reader); a copied mapping is in its parent mapping\'s run and belongs to a clone of that parent; clones are not counted in class levels',
        c84!.fn_ok === 5 && c84!.copy_off === 0 && c84!.clone_counted === 0,
        `${c84!.fn_ok}/5 functions; ${c84!.copied} copied mappings on ${c84!.clone_q} clones; ${c84!.copy_off} off; ${c84!.clone_counted} clone contributions`);
    }
  }

  // 0092 (Review screen, 2 Jan 2027): the 10 screen functions refuse anyone but the admin and are callable by authenticated only;
  // the two inner helpers are owner only; at most one current display mapping per subject, and its rows belong to it.
  const [has92] = await sql`select count(*)::int as n from information_schema.tables where table_schema = 'cms' and table_name = 'cms_display_map_uploads'`;
  if (has92!.n) {
    const [c92] = await sql`select
        (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'cms' and p.proname in ('cms_review_chapters', 'cms_review_chapter', 'cms_review_chapter_advanced', 'cms_review_unplaced', 'cms_review_item_questions', 'cms_review_question_info',
                                                    'cms_review_item_info', 'cms_review_search', 'cms_display_map_check', 'cms_display_map_export', 'cms_display_map_save')
            and p.prosecdef and position('cms_is_admin' in p.prosrc) > 0
            and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')
            and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE')) as screen_ok,
        (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'cms' and p.proname in ('cms_review_item_ids', 'cms_review_cards')
            and not p.prosecdef and not has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')
            and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE')) as helper_ok,
        (select count(*)::int from (select subject from cms.cms_display_map_uploads where is_current group by subject having count(*) > 1) z) as two_current,
        (select coalesce(string_agg(subject || ' ' || n_rows, ', ' order by subject), 'none') from cms.cms_display_map_uploads where is_current) as current_maps,
        (select count(*)::int from cms.cms_display_map_uploads u where u.n_rows <> (select count(*) from cms.cms_display_map_rows r where r.upload_id = u.upload_id)) as rows_off`;
    check('Review screen (0092): 11 screen functions admin-checked and callable by authenticated only; 2 helpers owner only; one current display mapping per subject, row counts match',
      c92!.screen_ok === 11 && c92!.helper_ok === 2 && c92!.two_current === 0 && c92!.rows_off === 0,
      `${c92!.screen_ok}/11 screen, ${c92!.helper_ok}/2 helpers; current mappings: ${c92!.current_maps}; ${c92!.two_current} subjects with two current; ${c92!.rows_off} uploads with a row count off`);
  }

  const [admin] = await sql`select value #>> '{}' as id from cms.cms_config where key = 'admin_user_id'`;
  check('cms_config.admin_user_id is set to a UUID', /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(admin?.id ?? ''), admin?.id ?? 'not set');

  const cfg = await sql`select key from cms.cms_config where key in ('multistep_bands', 'difficulty_points', 'load_thresholds')`;
  check('derived-field config loaded (import:seed)', cfg.length === 3, `${cfg.length}/3 keys`);
  const [counts] = await sql`select (select count(*) from cms.cms_topics)::int as topics, (select count(*) from cms.cms_questions where bank = 'gold')::int as gold`;
  check('topic lists imported', counts!.topics > 0, `${counts!.topics} topics`);
  check('gold set seeded', counts!.gold > 0, `${counts!.gold} gold questions`);
} finally {
  await sql.end();
}

for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.check}${r.detail ? `  (${r.detail})` : ''}`);
const failed = results.filter((r) => !r.ok).length;
console.log(failed ? `\ndb:verify: ${failed} check(s) FAILED — do not expose schema cms.` : '\ndb:verify: all checks passed.');
process.exit(failed ? 1 : 0);
