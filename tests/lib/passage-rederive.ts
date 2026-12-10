// Passage model PR 1 (0065): the four bodies 0065 re-creates, as their previous migration text plus ONLY these substitutions.
// tests/passage.db.test.ts re-derives each from the earlier migration and checks 0065 holds exactly that.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const MIGRATIONS = join(import.meta.dirname, '..', '..', 'db', 'migrations');

/** The body of `create [or replace] function|view cms.<name>` in one migration file: from the header to its end marker. */
export function objectText(file: string, name: string): string {
  const t = readFileSync(join(MIGRATIONS, file), 'utf8');
  // body quoted as $$ … $$ or $function$ … $function$ (bodies copied from pg_get_functiondef)
  const fn = new RegExp(`create (?:or replace )?function cms\\.${name}\\([^]*?\\bas \\$(function)?\\$[^]*?\\n\\$\\1\\$;`, 'i').exec(t);
  if (fn) return fn[0];
  const view = new RegExp(`create (?:or replace )?view cms\\.${name} [^]*?;\\n`, 'i').exec(t);
  if (view) return view[0];
  throw new Error(`${name} not found in ${file}`);
}

const BLOCKERS_ADD = `
    union all
    -- 0065 (passage model): a passage question needs its passage approved, current and not retired, and Reading ≥ the passage's
    select 11, 'english_passage_not_approved', 'its passage ' || p.passage_id || ' is not approved yet', p.passage_id
      from cms.cms_questions q join cms.cms_passages p on p.passage_id = q.passage_id
     where q.question_id = v.question_id and p.approved_version is null
    union all
    select 12, 'english_passage_retired', 'its passage ' || p.passage_id || ' is retired', p.passage_id
      from cms.cms_questions q join cms.cms_passages p on p.passage_id = q.passage_id
     where q.question_id = v.question_id and p.retired_at is not null
    union all
    select 13, 'english_passage_open_version', 'its passage ' || p.passage_id || ' has a newer version (v' || p.current_version || ') open; approve or withdraw it first', p.passage_id
      from cms.cms_questions q join cms.cms_passages p on p.passage_id = q.passage_id
      join cms.cms_passage_versions pv on pv.passage_id = p.passage_id and pv.version_no = p.current_version
     where q.question_id = v.question_id and p.approved_version is not null and p.current_version > p.approved_version and pv.status in ('draft', 'in_review')
    union all
    select 14, 'english_reading_below_passage', 'its Reading (' || coalesce(v.reading::text, 'not set') || ') is lower than its passage''s reading level (' || pv.reading_level || ')', p.passage_id
      from cms.cms_questions q join cms.cms_passages p on p.passage_id = q.passage_id
      join cms.cms_passage_versions pv on pv.passage_id = p.passage_id and pv.version_no = p.approved_version
     where q.question_id = v.question_id and pv.reading_level is not null and coalesce(v.reading, 0) < pv.reading_level`;

/** [migration the body comes from, name, substitutions [from, to] applied in order; each must match exactly once] */
export const REDERIVED: [string, string, [string, string][]][] = [
  ['0056_english_questions.sql', 'cms_english_blockers', [
    ['\n  ) x order by x.ord;', `${BLOCKERS_ADD}\n  ) x order by x.ord;`],
  ]],
  ['0056_english_questions.sql', 'cms_english_state', [
    ["    'author_notes', v.author_notes,\n", "    'author_notes', v.author_notes, 'comprehension_level', v.comprehension_level,\n"],
  ]],
  ['0056_english_questions.sql', 'cms_save_english_question', [
    ["    raise exception 'Item type % is not an active item type.', p ->> 'item_type_id';\n  end if;\n",
     "    raise exception 'Item type % is not an active item type.', p ->> 'item_type_id';\n  end if;\n"
     + "  -- 0065 (passage model): comprehension level of a passage question; absent = kept (a new version copies it)\n"
     + "  if nullif(p ->> 'comprehension_level', '') is not null and p ->> 'comprehension_level' not in ('literal', 'inferential', 'evaluative') then\n"
     + "    raise exception 'Comprehension level is literal, inferential or evaluative.';\n  end if;\n"],
    ['    -- the trigger clears it once every driver is set (and keeps it pending otherwise)\n',
     "    comprehension_level = case when p ? 'comprehension_level' then nullif(p ->> 'comprehension_level', '')\n"
     + "                               when act = 'new_version' then cur.comprehension_level else comprehension_level end,\n"
     + '    -- the trigger clears it once every driver is set (and keeps it pending otherwise)\n'],
  ]],
  ['0061_english_twins.sql', 'cms_english_derived', [
    ["            else cc.ids || '|L' || v.question_level || '|' || v.item_type_id end as clone_key,",
     "            -- 0065 (passage model): a passage question adds its passage, e.g. GT0198-C01|L2|IT12|PSG-0007\n"
     + "            else cc.ids || '|L' || v.question_level || '|' || v.item_type_id || coalesce('|' || q.passage_id, '') end as clone_key,"],
  ]],
];

/** The previous text with the substitutions applied (throws when one does not match exactly once). */
export function rederive(file: string, name: string, subs: [string, string][]): string {
  let s = objectText(file, name);
  for (const [a, b] of subs) {
    const n = s.split(a).length - 1;
    if (n !== 1) throw new Error(`${name}: substitution matches ${n} times: ${a.slice(0, 60)}`);
    s = s.replace(a, () => b);
  }
  // a re-created function or view replaces the old one
  return s.replace(/^create function/i, 'create or replace function');
}

// ---------------------------------------------------------------- 0066 (passage model PR 2)
const ROLLBACK_PASSAGES = `  end if;
  -- 0066 (passage model): passages the run (or this pass) made are retired when no live question uses them and they were
  -- never approved or edited; others are kept and listed. Questions added to an existing passage never retire it.
  for pv in select g.passage_id, ps.approved_version, ps.current_version, ps.retired_at, v.edited_at
              from cms.cms_generation_passages g join cms.cms_passages ps on ps.passage_id = g.passage_id
              join cms.cms_passage_versions v on v.passage_id = ps.passage_id and v.version_no = ps.current_version
             where g.run_id = run.run_id and g.status = 'imported' and g.created and (imp is null or g.import_id = imp) order by g.passage_id loop
    if pv.retired_at is not null then continue; end if;
    if exists (select 1 from cms.cms_questions q where q.passage_id = pv.passage_id and q.retired_at is null) then
      pas_kept := pas_kept || jsonb_build_object('passage_id', pv.passage_id, 'why', 'live questions use it'); continue;
    end if;
    if pv.approved_version is not null or pv.current_version <> 1 or pv.edited_at is not null then
      pas_kept := pas_kept || jsonb_build_object('passage_id', pv.passage_id, 'why', case when pv.approved_version is not null then 'approved' else 'edited' end); continue;
    end if;
    update cms.cms_passages set retired_at = now() where passage_id = pv.passage_id;
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('passage', 'cms_passages', pv.passage_id, 'gen_rollback', 'rollback of ' || run.run_code || coalesce(' (import #' || imp || ')', '') || ': ' || why,
              jsonb_build_object('retired', jsonb_build_object('before', false, 'after', true)), uid, 'gen:' || run.run_code);
    pas_retired := pas_retired || pv.passage_id;
  end loop;
  if imp is not null then
    -- one pass: its ledger rows of what was retired or discarded are rolled back (a re-run imports them again); the run stays
    update cms.cms_generation_items set status = 'rolled_back', updated_at = now()
     where run_id = run.run_id and import_id = imp and (question_id = any (retired) or (status = 'held' and held_id in (select h.held_id from cms.cms_held_out h where h.run_id = run.run_id and h.status = 'discarded')));
    update cms.cms_generation_passages set status = 'rolled_back', updated_at = now() where run_id = run.run_id and passage_id = any (pas_retired);
  else
`;

/** 0066 re-creates these three. */
export const REDERIVED_0066: [string, string, [string, string][]][] = [
  ['0051_roles_lease.sql', 'cms_gen_config', [
    ["    'steady_state', coalesce((select value from cms.cms_config where key = 'gen_steady_state'), '{}'::jsonb));",
     "    'steady_state', coalesce((select value from cms.cms_config where key = 'gen_steady_state'), '{}'::jsonb),\n"
     + "    -- 0066 (passage model): the passage settings gen:import needs\n"
     + "    'passage_word_limits', (select value from cms.cms_config where key = 'passage_word_limits'),\n"
     + "    'passage_question_counts', (select value from cms.cms_config where key = 'passage_question_counts'),\n"
     + "    'passage_mix_topics', (select value from cms.cms_config where key = 'passage_mix_topics'),\n"
     + "    'passage_originality', (select value from cms.cms_config where key = 'passage_originality'));"],
  ]],
  ['0064_passages.sql', 'cms_save_passage_settings', [
    ["  if k is null or k not in ('passage_word_limits', 'passage_question_counts', 'passage_mix_topics') then",
     "  if k is null or k not in ('passage_word_limits', 'passage_question_counts', 'passage_mix_topics', 'passage_originality') then"],
    ["  else\n    if v is null or jsonb_typeof(v) <> 'object' or not exists (select 1 from jsonb_object_keys(v)) then",
     "  elsif k = 'passage_originality' then\n"
     + "    -- 0066: {prose: {shingle, near_copy_run, near_copy_share, flag_run, flag_share}, poem: {near_copy_lines, flag_line_words}}\n"
     + "    if v is null or jsonb_typeof(v -> 'prose') <> 'object' or jsonb_typeof(v -> 'poem') <> 'object'\n"
     + "       or (select array_agg(x order by x) from jsonb_object_keys(v) x) is distinct from array['poem', 'prose']\n"
     + "       or (select array_agg(x order by x) from jsonb_object_keys(v -> 'prose') x) is distinct from array['flag_run', 'flag_share', 'near_copy_run', 'near_copy_share', 'shingle']\n"
     + "       or (select array_agg(x order by x) from jsonb_object_keys(v -> 'poem') x) is distinct from array['flag_line_words', 'near_copy_lines']\n"
     + "       or exists (select 1 from jsonb_each(v -> 'prose') e where jsonb_typeof(e.value) <> 'number')\n"
     + "       or exists (select 1 from jsonb_each(v -> 'poem') e where jsonb_typeof(e.value) <> 'number') then\n"
     + "      raise exception 'Originality thresholds are {\"prose\": {shingle, near_copy_run, near_copy_share, flag_run, flag_share}, \"poem\": {near_copy_lines, flag_line_words}}, all numbers.';\n"
     + "    end if;\n"
     + "    if (v #>> '{prose,shingle}')::numeric not between 3 and 10 or (v #>> '{prose,flag_run}')::numeric < 1\n"
     + "       or (v #>> '{prose,flag_run}')::numeric > (v #>> '{prose,near_copy_run}')::numeric\n"
     + "       or (v #>> '{prose,flag_share}')::numeric <= 0 or (v #>> '{prose,flag_share}')::numeric > (v #>> '{prose,near_copy_share}')::numeric\n"
     + "       or (v #>> '{prose,near_copy_share}')::numeric > 1 or (v #>> '{poem,near_copy_lines}')::numeric < 1 or (v #>> '{poem,flag_line_words}')::numeric < 1 then\n"
     + "      raise exception 'Originality thresholds: shingle 3–10; 1 ≤ flag_run ≤ near_copy_run; 0 < flag_share ≤ near_copy_share ≤ 1; poem values ≥ 1.';\n"
     + "    end if;\n"
     + "  else\n    if v is null or jsonb_typeof(v) <> 'object' or not exists (select 1 from jsonb_object_keys(v)) then"],
  ]],
  // a pass rolled back stays rolled back in its run: a re-run reports its items "rolled_back" and does not import them again
  // (the ledger keeps one row per item; importing again would orphan the retired question). Import again = a new run.
  ['0057_english_packs.sql', 'cms_gen_import_batch', [
    ["    if found and gi.status in ('imported', 'held') then\n", "    if found and gi.status in ('imported', 'held', 'rolled_back') then   -- 0066: + rolled_back\n"],
    ["'status', case when gi.content_hash = hash then 'unchanged' else 'changed' end,",
     "'status', case when gi.status = 'rolled_back' then 'rolled_back' when gi.content_hash = hash then 'unchanged' else 'changed' end,"],
  ]],
  ['0047_generation_packs.sql', 'cms_gen_rollback', [
    ['  unshared int := 0;\n', "  unshared int := 0;\n  imp bigint := nullif(p ->> 'import_id', '')::bigint;   -- 0066: one pass only\n  pas_retired text[] := '{}';\n  pas_kept jsonb := '[]';\n  pv record;\n"],
    ["  if run.status = 'rolled_back' then raise exception 'Run % is already rolled back.', run.run_code; end if;\n",
     "  if run.status = 'rolled_back' then raise exception 'Run % is already rolled back.', run.run_code; end if;\n"
     + "  if imp is not null and not exists (select 1 from cms.cms_imports i where i.import_id = imp and i.kind = 'generation_pack' and i.options ->> 'run_code' = run.run_code) then\n"
     + "    raise exception 'Import % is not a pass of run %.', imp, run.run_code;\n  end if;\n"],
    ["where i.run_id = run.run_id and i.status = 'imported' order by q.question_id loop", "where i.run_id = run.run_id and i.status = 'imported' and (imp is null or i.import_id = imp) order by q.question_id loop"],
    ["where h.run_id = run.run_id and h.status = 'held' loop", "where h.run_id = run.run_id and h.status = 'held' and (imp is null or h.import_id = imp) loop"],
    ["i.options ->> 'run_code' = run.run_code)\n", "i.options ->> 'run_code' = run.run_code)\n              and (imp is null or s.import_id = imp)\n"],
    ["where pr.status = 'proposed' and pr.source = 'generation ' || run.run_code loop", "where pr.status = 'proposed' and pr.source = 'generation ' || run.run_code and (imp is null or pr.import_id = imp) loop"],
    ["  for x in select e.key as setting_id, e.value as prev from jsonb_each_text", "  if imp is null then   -- 0066: shared settings are given back only when the whole run is rolled back\n  for x in select e.key as setting_id, e.value as prev from jsonb_each_text"],
    ["  update cms.cms_generation_runs set status = 'rolled_back', rolled_back_at = now(),",
     ROLLBACK_PASSAGES + "  update cms.cms_generation_runs set status = 'rolled_back', rolled_back_at = now(),"],
    [" || why where run_id = run.run_id;\n", " || why where run_id = run.run_id;\n  end if;\n"],
    ["jsonb_build_object('status', jsonb_build_object('before', run.status, 'after', 'rolled_back'), 'retired', to_jsonb(retired), 'kept', kept,",
     "jsonb_build_object('status', jsonb_build_object('before', run.status, 'after', case when imp is null then 'rolled_back' else run.status end), 'retired', to_jsonb(retired), 'kept', kept,"],
    ["'links_retired', links, 'settings_unshared', unshared), uid, 'gen:' || run.run_code);",
     "'links_retired', links, 'settings_unshared', unshared,\n                               'import_id', imp, 'passages_retired', to_jsonb(pas_retired), 'passages_kept', pas_kept), uid, 'gen:' || run.run_code);"],
    ["'links_retired', links, 'settings_unshared', unshared);",
     "'links_retired', links, 'settings_unshared', unshared,\n                            'import_id', imp, 'passages_retired', to_jsonb(pas_retired), 'passages_kept', pas_kept);"],
  ]],
];
