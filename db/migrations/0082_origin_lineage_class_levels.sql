-- Build phase 1 (Sambit, 22 Dec 2026; docs/plan-2026-12-22-origin-lineage-phase1.md): question origin and lineage, the Math
-- same-shape key, and the Math micro-concept class levels. Schema cms only. Adds only: new columns on cms_questions (empty;
-- filled by `npm run origin:backfill`), two new tables, views and functions; the English-only twin-group CHECK and two
-- cms_reviews CHECKs are made wider. No existing row changes, apart from the new empty columns; the last statement fills the
-- two new tables / the new shape_key column of Math questions from the current data (the first recalculation).
-- MATH ONLY for data (Sambit, 22 Dec 2026): Science and English have no micro-concepts, so their origin / lineage is deferred.
-- The new columns are optional (null, or the constant defaults '[]' / false) and stay empty on Science and English rows: the
-- fill, the clone lineage and the origin correction refuse or skip any question that is not Math (db:verify checks it).
--
--  cms_questions   origin            ncert | dav | own | other | unknown (null only until the commit that creates the question)
--                  made_how          from_book | ai_clone | ai_generated | typed | unknown
--                  book_citations    every book citation, NCERT first: [{publisher, source_id, class, page_from, page_to, ref_id?}]
--                                    (citation-only shape, checked by db:verify)
--                  book_class, book_page  the headline citation (null = unknown: several classes / several pages)
--                  parent_question_id     the bank question this one was cloned from (Generate similar)
--                  parent_source_kind, parent_source_ref  book_item + ref_id now (an uploaded item later)
--                  origin_by_hand    set by cms_set_question_origin; the automatic fill never overwrites it
--                  shape_key         Math: md5(primary | high+medium secondaries | the 12 signature attributes), recalculated
--                  As twin_group_id / clone_batch_id: on the question, not the version, so a change is not a new version; changes
--                  are audited (action origin_set). twin_group_id may now be set on English and Math (is_extra stays English only).
--  Automatic fill  cms_origin_derived (view) holds the rules; a deferred trigger on a question's first version fills a new
--                  question at commit (imports, packs, manual add and upload need no change); an error there leaves 'unknown'
--                  and never blocks the import. The backfill (cms_origin_fill) uses the same view.
--  Lineage         cms_save_clone(payload, parent): Generate similar saves the draft through cms_apply_save (unchanged) and, in
--                  the same transaction, records parent, made_how ai_clone, the parent's origin / citations, and the twin group
--                  (the parent's, or TG-<parent> created for both). cms_set_question_origin(p): Sambit corrects origin / citations
--                  of a question; its clones follow (recursively; a clone corrected by hand is left alone).
--  Class levels    cms_micro_class_levels: one row per Math micro-concept (MCR not retired, or a pending discovery group of a
--                  live run not recorded equal to an MCR) and class 1–6: calculated core / noncore / none, the DAV and NCERT
--                  question counts behind core, the low-only count, a manual value that wins and survives recalculation,
--                  in_scope (a group accepted later goes out of scope; its manual values move to the MCR when that has none).
--                  cms_micro_class_levels_fresh is the rule; cms_levels_recalc() stores it (and refreshes shape keys).
--                  Statement triggers mark the transaction; ONE deferred trigger recalculates at commit (mapping load and
--                  decisions, hand mapping, discovery decisions, micro-concepts, a Math question's retire / origin / version /
--                  attributes, Math concept and topic classes). cms_set_class_level(key, class, value, note): the screen's
--                  one-click save (agreed exception to the explicit-Save rule), audited (target micro_class_level).

-- ---------------------------------------------------------------- columns on cms_questions
alter table cms.cms_questions
  add column origin text check (origin in ('ncert', 'dav', 'own', 'other', 'unknown')),
  add column made_how text check (made_how in ('from_book', 'ai_clone', 'ai_generated', 'typed', 'unknown')),
  add column book_citations jsonb not null default '[]' check (jsonb_typeof(book_citations) = 'array'),
  add column book_class integer check (book_class between 1 and 6),
  add column book_page integer check (book_page >= 0),
  add column parent_question_id text references cms.cms_questions (question_id),
  add column parent_source_kind text check (parent_source_kind in ('book_item', 'uploaded_item')),
  add column parent_source_ref text,
  add column origin_by_hand boolean not null default false,
  add column shape_key text;
alter table cms.cms_questions add constraint cms_questions_parent_source check ((parent_source_kind is null) = (parent_source_ref is null));
alter table cms.cms_questions add constraint cms_questions_parent_not_self check (parent_question_id is distinct from question_id);
create index cms_questions_parent on cms.cms_questions (parent_question_id) where parent_question_id is not null;
create index cms_questions_shape_key on cms.cms_questions (shape_key) where shape_key is not null;
-- a Math clone joins its parent's twin group; Science stays without twin groups; "extra" stays English only
alter table cms.cms_questions drop constraint cms_questions_twins_english;
alter table cms.cms_questions add constraint cms_questions_twins_english_math
  check ((twin_group_id is null and not is_extra) or subject = 'grammar' or (subject = 'math' and not is_extra));

-- ---------------------------------------------------------------- audit: actions and target
alter table cms.cms_reviews drop constraint cms_reviews_action_check;
alter table cms.cms_reviews add constraint cms_reviews_action_check check (action in (
  'submit', 'approve', 'reject', 'typo_fix', 'retire', 'restore', 'edit_catalogue', 'import_replace_draft',
  'edit_draft', 'new_version', 'withdraw', 'create', 'remove_book_material', 'override_near_copy', 'import_update',
  'decline_override', 'review_status', 'originality_check', 'reorder', 'science_row', 'science_review', 'science_rationalise',
  'derived_update', 'held_out', 'held_out_place', 'held_out_discard',
  'course_save', 'course_status', 'course_upload', 'course_clone', 'course_copy',
  'gen_run_open', 'gen_run_close', 'gen_rollback',
  'image_brief', 'image_set', 'image_check', 'image_undo', 'image_run',
  'lease_take', 'lease_takeover', 'lease_release',
  'keys_reserve', 'keys_close', 'keys_import',
  'grammar_concept', 'twin_group',
  'passage_recheck',
  'image_media', 'image_job', 'image_job_cancel', 'image_generated', 'image_job_failed', 'image_approve', 'image_reject',
  'image_restore',
  'mapping_load', 'mapping_resolve', 'mapping_active', 'mapping_review', 'mapping_edit', 'mapping_merge', 'mapping_flag',
  'origin_set', 'origin_backfill', 'class_level'));
alter table cms.cms_reviews drop constraint cms_reviews_target_check;
alter table cms.cms_reviews add constraint cms_reviews_target_check check (target in (
  'question_version', 'catalogue', 'course', 'lease', 'keys', 'passage', 'image', 'mapping', 'micro_class_level'));

-- ---------------------------------------------------------------- the origin rules (one place)
-- Book citations: the current version's book refs (modelled_on / same_idea → the source item: book, class, page) and, for Science,
-- the citations of its DIRECT content rows. Ordered NCERT, DAV, other, then source and page.
create view cms.cms_origin_derived with (security_invoker = true) as
select q.question_id, q.subject, q.bank, fv.created_from as first_created_from,
       coalesce(c.cites, '[]'::jsonb) as book_citations,
       case when c.n_classes = 1 then c.one_class end as book_class,
       case when c.n_cites = 1 then c.one_page end as book_page,
       ref.relation as book_relation,
       case when ref.ref_id is not null then 'book_item' end as parent_source_kind, ref.ref_id as parent_source_ref,
       case when q.bank = 'gold' or q.subject = 'grammar' then 'own'
            when q.subject = 'math' and ref.publisher is not null then case ref.publisher when 'NCERT' then 'ncert' when 'DAV' then 'dav' else 'other' end
            when q.subject = 'science' and sr.n_books = 1 then lower(sr.one_book)
            when q.subject = 'science' and sr.n_books > 1 then 'unknown'      -- rows from both books: "guessed" in the origin report
            when fv.created_from = 'generation' then 'own'                    -- CMS generation with no book behind it
            else 'unknown' end as origin,
       case when q.bank = 'gold' or fv.created_from = 'seed' then 'unknown'
            when fv.created_from = 'generation' then 'ai_generated'
            when fv.created_from in ('manual', 'upload') then 'typed'
            when fv.created_from = 'import' and q.subject = 'math' and ref.relation = 'modelled_on' then 'ai_clone'
            when fv.created_from = 'import' and q.subject = 'math' and ref.relation = 'same_idea' then 'ai_generated'
            else 'unknown' end as made_how
  from cms.cms_questions q
  left join lateral (select v.created_from from cms.cms_question_versions v where v.question_id = q.question_id order by v.version_no limit 1) fv on true
  left join cms.cms_question_versions cv on cv.question_id = q.question_id and cv.version_no = q.current_version
  left join lateral (
    select r.ref_id, r.relation, s.publisher
      from cms.cms_version_source_refs r join cms.cms_source_items si on si.ref_id = r.ref_id join cms.cms_sources s on s.source_id = si.source_id
     where r.version_id = cv.version_id and r.relation in ('modelled_on', 'same_idea')
     order by (s.publisher = 'NCERT') desc, (s.publisher = 'DAV') desc, (r.relation = 'modelled_on') desc, r.ref_id limit 1) ref on true
  left join lateral (
    select count(distinct split_part(cr.book, ' ', 1)) filter (where split_part(cr.book, ' ', 1) in ('NCERT', 'DAV'))::int as n_books,
           min(split_part(cr.book, ' ', 1)) filter (where split_part(cr.book, ' ', 1) in ('NCERT', 'DAV')) as one_book
      from cms.cms_question_content_rows qr join cms.cms_content_rows cr on cr.row_id = qr.row_id
     where qr.version_id = cv.version_id and qr.role = 'direct') sr on true
  left join lateral (
    select jsonb_agg(x.j order by x.pub_rank, x.source_id, x.page_from, x.ref_id) as cites,
           count(*)::int as n_cites, count(distinct x.cls)::int as n_classes, min(x.cls) as one_class, min(x.page_from) as one_page
      from (select distinct on (u.source_id, u.page_from, u.page_to, u.ref_id) u.*,
                   jsonb_strip_nulls(jsonb_build_object('publisher', u.publisher, 'source_id', u.source_id, 'class', u.cls,
                                                        'page_from', u.page_from, 'page_to', u.page_to, 'ref_id', u.ref_id)) as j,
                   case u.publisher when 'NCERT' then 1 when 'DAV' then 2 else 3 end as pub_rank
              from (select s.publisher, s.source_id, s.class as cls, si.page as page_from, si.page as page_to, r.ref_id
                      from cms.cms_version_source_refs r join cms.cms_source_items si on si.ref_id = r.ref_id join cms.cms_sources s on s.source_id = si.source_id
                     where r.version_id = cv.version_id and r.relation in ('modelled_on', 'same_idea')
                    union all
                    select s.publisher, s.source_id, s.class, ci.page_from, ci.page_to, null::text
                      from cms.cms_question_content_rows qr join cms.cms_citations ci on ci.row_id = qr.row_id join cms.cms_sources s on s.source_id = ci.source_id
                     where qr.version_id = cv.version_id and qr.role = 'direct') u
             order by u.source_id, u.page_from, u.page_to, u.ref_id) x) c on true;
grant select on cms.cms_origin_derived to authenticated;

-- Fill origin fields from the rules for the given questions. Only questions not set by hand and with no parent question
-- (a clone carries its parent's values). p_refresh = false: only questions whose origin is still null (new / not yet
-- back-filled); true: also re-derive filled ones and audit each change (action origin_set). Returns counts.
create function cms.cms_origin_fill(p_ids text[], p_refresh boolean default false, p_label text default 'origin:backfill')
  returns jsonb language plpgsql set search_path = ''
as $$
declare
  n_new int := 0; n_changed int := 0;
  r record;
begin
  for r in
    select q.question_id, q.origin is null as is_new,
           jsonb_build_object('origin', q.origin, 'made_how', q.made_how, 'book_citations', q.book_citations, 'book_class', q.book_class,
                              'book_page', q.book_page, 'parent_source_kind', q.parent_source_kind, 'parent_source_ref', q.parent_source_ref) as before,
           jsonb_build_object('origin', d.origin, 'made_how', d.made_how, 'book_citations', d.book_citations, 'book_class', d.book_class,
                              'book_page', d.book_page, 'parent_source_kind', d.parent_source_kind, 'parent_source_ref', d.parent_source_ref) as after
      from cms.cms_questions q join cms.cms_origin_derived d on d.question_id = q.question_id
     where q.question_id = any (p_ids) and q.subject = 'math' and not q.origin_by_hand and q.parent_question_id is null and (q.origin is null or p_refresh)
     for update of q
  loop
    continue when r.before = r.after;
    update cms.cms_questions set origin = r.after ->> 'origin', made_how = r.after ->> 'made_how', book_citations = r.after -> 'book_citations',
           book_class = (r.after ->> 'book_class')::int, book_page = (r.after ->> 'book_page')::int,
           parent_source_kind = r.after ->> 'parent_source_kind', parent_source_ref = r.after ->> 'parent_source_ref'
     where question_id = r.question_id;
    if r.is_new then n_new := n_new + 1;
    else
      n_changed := n_changed + 1;
      insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
        values ('question_version', 'cms_questions', r.question_id, 'origin_set', 're-derived from the book refs / content rows',
                jsonb_build_object('before', r.before, 'after', r.after), cms.cms_current_uid(), p_label);
    end if;
  end loop;
  return jsonb_build_object('filled', n_new, 'changed', n_changed);
end;
$$;
revoke execute on function cms.cms_origin_fill(text[], boolean, text) from public;

-- New question: fill at commit (refs and content rows are in place by then). Never blocks the import.
-- SECURITY DEFINER because a deferred trigger fires at COMMIT as the session's role (authenticated, from the browser), which
-- cannot write cms_questions; it is a trigger function, so nobody can call it directly.
create function cms.cms_origin_fill_trg() returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from cms.cms_questions where question_id = new.question_id and subject = 'math' and origin is null) then
    begin
      perform cms.cms_origin_fill(array[new.question_id], false, 'automatic');
    exception when others then
      update cms.cms_questions set origin = 'unknown', made_how = coalesce(made_how, 'unknown') where question_id = new.question_id and subject = 'math' and origin is null;
    end;
  end if;
  return null;
end;
$$;
revoke execute on function cms.cms_origin_fill_trg() from public;
create constraint trigger cms_origin_fill after insert on cms.cms_question_versions
  deferrable initially deferred for each row when (new.version_no = 1) execute function cms.cms_origin_fill_trg();

-- ---------------------------------------------------------------- lineage: a clone of a bank question
-- Internal (called by cms_save_clone). Copies origin / citations / book from the parent, made_how ai_clone, parent id; joins the
-- parent's twin group, creating TG-<parent> for both when the parent has none. Audited.
create function cms.cms_lineage_clone(p_child text, p_parent text, p_label text)
  returns jsonb language plpgsql set search_path = ''
as $$
declare
  c cms.cms_questions; p cms.cms_questions; tg text;
begin
  select * into p from cms.cms_questions where question_id = p_parent for update;
  select * into c from cms.cms_questions where question_id = p_child for update;
  if p.question_id is null then raise exception 'Parent question % is not in the CMS.', p_parent; end if;
  if c.question_id is null then raise exception 'Question % is not in the CMS.', p_child; end if;
  if p.question_id = c.question_id then raise exception 'A question cannot be its own parent.'; end if;
  if p.subject <> 'math' then raise exception 'Lineage is recorded for Math questions only (% is %).', p.question_id, p.subject; end if;
  if p.subject <> c.subject then raise exception 'Parent % is a % question; % is %.', p.question_id, p.subject, c.question_id, c.subject; end if;
  tg := coalesce(p.twin_group_id, 'TG-' || p.question_id);
  if p.twin_group_id is null then
    update cms.cms_questions set twin_group_id = tg where question_id = p.question_id;
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('question_version', 'cms_questions', p.question_id, 'twin_group', 'twin group created for its clone ' || c.question_id,
              jsonb_build_object('twin_group_id', jsonb_build_object('before', null, 'after', tg)), cms.cms_current_uid(), p_label);
  end if;
  update cms.cms_questions
     set parent_question_id = p.question_id, made_how = 'ai_clone', origin = coalesce(p.origin, 'unknown'), book_citations = p.book_citations,
         book_class = p.book_class, book_page = p.book_page, parent_source_kind = p.parent_source_kind, parent_source_ref = p.parent_source_ref,
         twin_group_id = tg
   where question_id = c.question_id;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
    values ('question_version', 'cms_questions', c.question_id, 'origin_set', 'clone of ' || p.question_id,
            jsonb_build_object('parent_question_id', p.question_id, 'made_how', 'ai_clone', 'origin', p.origin, 'book_class', p.book_class,
                               'book_page', p.book_page, 'twin_group_id', jsonb_build_object('before', c.twin_group_id, 'after', tg)),
            cms.cms_current_uid(), p_label);
  return jsonb_build_object('parent_question_id', p.question_id, 'twin_group_id', tg, 'origin', p.origin);
end;
$$;
revoke execute on function cms.cms_lineage_clone(text, text, text) from public;

-- Generate similar: save the draft exactly as cms_apply_save does, then record its lineage, in one transaction.
create function cms.cms_save_clone(payload jsonb, p_parent text)
  returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  res jsonb; lin jsonb;
begin
  if not cms.cms_is_admin(cms.cms_current_uid()) then raise exception 'Only the CMS admin can save questions.' using errcode = '42501'; end if;
  if coalesce(payload ->> 'mode', '') <> 'create' then raise exception 'cms_save_clone creates a new question (mode create).'; end if;
  if not exists (select 1 from cms.cms_questions where question_id = p_parent) then raise exception 'Parent question % is not in the CMS.', p_parent; end if;
  if not exists (select 1 from cms.cms_questions where question_id = p_parent and subject = 'math') then
    raise exception 'cms_save_clone records lineage for Math only; save a % clone with cms_apply_save.', (select subject from cms.cms_questions where question_id = p_parent);
  end if;
  res := cms.cms_apply_save(payload);
  lin := cms.cms_lineage_clone(res ->> 'question_id', p_parent, 'Generate similar');
  return res || lin;
end;
$$;
revoke execute on function cms.cms_save_clone(jsonb, text) from public;
grant execute on function cms.cms_save_clone(jsonb, text) to authenticated;

-- Sambit corrects a question's origin / book citations. Its clones follow (recursively), except those corrected by hand.
-- p: {question_id, origin?, made_how?, book_citations?, book_class?, book_page?, reason?}. One audit row per question changed.
create function cms.cms_set_question_origin(p jsonb)
  returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  q cms.cms_questions; r record;
  v_origin text; v_how text; v_cites jsonb; v_class int; v_page int;
  reason text := nullif(btrim(coalesce(p ->> 'reason', '')), '');
  n_clones int := 0; cite jsonb;
begin
  if not cms.cms_is_admin(uid) then raise exception 'Only the CMS admin can change a question''s origin.' using errcode = '42501'; end if;
  select * into q from cms.cms_questions where question_id = p ->> 'question_id' for update;
  if q.question_id is null then raise exception 'Question % is not in the CMS.', p ->> 'question_id'; end if;
  if q.subject <> 'math' then raise exception 'Origin is recorded for Math questions only (% is %).', q.question_id, q.subject; end if;
  v_origin := case when p ? 'origin' then p ->> 'origin' else q.origin end;
  v_how := case when p ? 'made_how' then p ->> 'made_how' else q.made_how end;
  v_cites := case when p ? 'book_citations' then coalesce(p -> 'book_citations', '[]') else q.book_citations end;
  v_class := case when p ? 'book_class' then (p ->> 'book_class')::int else q.book_class end;
  v_page := case when p ? 'book_page' then (p ->> 'book_page')::int else q.book_page end;
  if jsonb_typeof(v_cites) <> 'array' then raise exception 'book_citations must be a list.'; end if;
  for cite in select * from jsonb_array_elements(v_cites) loop
    if jsonb_typeof(cite) <> 'object' or exists (select 1 from jsonb_object_keys(cite) k where k not in ('publisher', 'source_id', 'class', 'page_from', 'page_to', 'ref_id'))
       or not (cite ? 'source_id') or not exists (select 1 from cms.cms_sources s where s.source_id = cite ->> 'source_id') then
      raise exception 'Each citation is {publisher, source_id, class, page_from, page_to, ref_id} with a known source (citations only).';
    end if;
  end loop;
  update cms.cms_questions set origin = v_origin, made_how = v_how, book_citations = v_cites, book_class = v_class, book_page = v_page, origin_by_hand = true
   where question_id = q.question_id;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
    values ('question_version', 'cms_questions', q.question_id, 'origin_set', reason,
            jsonb_build_object('before', jsonb_build_object('origin', q.origin, 'made_how', q.made_how, 'book_citations', q.book_citations, 'book_class', q.book_class, 'book_page', q.book_page, 'by_hand', q.origin_by_hand),
                               'after', jsonb_build_object('origin', v_origin, 'made_how', v_how, 'book_citations', v_cites, 'book_class', v_class, 'book_page', v_page, 'by_hand', true)),
            uid, 'Sambit');
  -- the clones follow
  for r in
    with recursive d as (
      select c.question_id, 1 as depth from cms.cms_questions c where c.parent_question_id = q.question_id and c.made_how = 'ai_clone' and not c.origin_by_hand
      union
      select c.question_id, d.depth + 1 from cms.cms_questions c join d on c.parent_question_id = d.question_id
       where c.made_how = 'ai_clone' and not c.origin_by_hand and d.depth < 20)
    select c.* from cms.cms_questions c where c.question_id in (select question_id from d) for update
  loop
    continue when r.origin is not distinct from v_origin and r.book_citations = v_cites and r.book_class is not distinct from v_class and r.book_page is not distinct from v_page;
    update cms.cms_questions set origin = v_origin, book_citations = v_cites, book_class = v_class, book_page = v_page where question_id = r.question_id;
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('question_version', 'cms_questions', r.question_id, 'origin_set', 'follows its parent ' || q.question_id,
              jsonb_build_object('before', jsonb_build_object('origin', r.origin, 'book_citations', r.book_citations, 'book_class', r.book_class, 'book_page', r.book_page),
                                 'after', jsonb_build_object('origin', v_origin, 'book_citations', v_cites, 'book_class', v_class, 'book_page', v_page)),
              uid, 'Sambit');
    n_clones := n_clones + 1;
  end loop;
  return jsonb_build_object('question_id', q.question_id, 'clones_updated', n_clones);
end;
$$;
revoke execute on function cms.cms_set_question_origin(jsonb) from public;
grant execute on function cms.cms_set_question_origin(jsonb) to authenticated;

-- ---------------------------------------------------------------- micro-concept identities and links (Math)
-- The Math micro-concepts that get class levels: MCRs not retired, and pending micro-concept discovery groups of a live (not
-- superseded) run that are not recorded equal to an MCR. key = the MCR id or G<group_pk>. possible_duplicate: a pending
-- group whose discovery record names a duplicate (dup_of).
create view cms.cms_micro_level_universe with (security_invoker = true) as
select m.micro_id as key, 'micro'::text as kind, m.micro_id, null::bigint as group_pk, m.concept_id, m.name, m.type, m.status,
       false as possible_duplicate, '[]'::jsonb as dup_of
  from cms.cms_micro_concepts m join cms.cms_concepts c on c.concept_id = m.concept_id
 where c.subject = 'math' and m.status <> 'retired'
union all
select 'G' || g.group_pk, 'group', null, g.group_pk, g.concept_id,
       case when coalesce(g.review_edits, '{}') ? 'name' then g.review_edits ->> 'name'
            when nullif(btrim(g.final ->> 'name'), '') is not null then g.final ->> 'name' else g.chosen ->> 'name' end,
       case when coalesce(g.review_edits, '{}') ? 'type' then g.review_edits ->> 'type' else g.chosen ->> 'type' end,
       g.status, jsonb_array_length(coalesce(g.dup_of, '[]')) > 0, coalesce(g.dup_of, '[]')
  from cms.cms_discovery_groups g join cms.cms_discovery_runs r on r.run_id = g.run_id join cms.cms_concepts c on c.concept_id = g.concept_id
 where g.kind = 'micro_concept' and g.status = 'pending' and r.status <> 'superseded' and g.existing_match_micro_id is null and c.subject = 'math';
grant select on cms.cms_micro_level_universe to authenticated;

-- Every live link of a question to a micro-concept: the ACTIVE mapping (any live state; a link to a group follows the group to
-- its MCR when accepted or recorded equal to one; to a proposal through its group) and the hand mapping (a rating left empty
-- counts as medium). key may point outside the universe (a rejected group, a retired MCR): callers join the universe.
create view cms.cms_question_micro_idents with (security_invoker = true) as
select m.question_id, l.role, l.association, 'mapping'::text as source, l.link_id,
       coalesce(l.resolved_micro_id, l.micro_id,
                case when g.status in ('accepted', 'accepted_existing') then g.result_micro_id end,
                case when g.status = 'pending' then g.existing_match_micro_id end,
                case when g.group_pk is not null then 'G' || g.group_pk end,
                'P' || l.proposal_pk) as key
  from cms.cms_question_mapping_links l
  join cms.cms_question_mappings m on m.mapping_id = l.mapping_id and m.is_active
  left join cms.cms_mapping_proposals p on p.proposal_pk = l.proposal_pk
  left join cms.cms_discovery_groups g on g.group_pk = coalesce(l.group_pk, p.group_pk)
 where l.removed_at is null
union all
select h.question_id, h.role, coalesce(h.confidence, 'medium'), 'hand', null, h.micro_id
  from cms.cms_question_micro_concepts h;
grant select on cms.cms_question_micro_idents to authenticated;

-- Book questions behind the class levels: live Math production questions with origin NCERT or DAV, one row per book class.
create view cms.cms_micro_level_links with (security_invoker = true) as
select u.key, b.cls as class, i.question_id, q.origin, i.role, i.association, i.source,
       (i.role = 'primary' or i.association in ('high', 'medium')) as strong
  from cms.cms_question_micro_idents i
  join cms.cms_micro_level_universe u on u.key = i.key
  join cms.cms_questions q on q.question_id = i.question_id and q.subject = 'math' and q.bank = 'production' and q.retired_at is null
                           and q.origin in ('ncert', 'dav')
  cross join lateral (select distinct (c ->> 'class')::int as cls from jsonb_array_elements(q.book_citations) c
                       where c ->> 'publisher' in ('NCERT', 'DAV') and c ? 'class') b;
grant select on cms.cms_micro_level_links to authenticated;

-- The rule, fresh: one row per micro-concept and class 1–6.
create view cms.cms_micro_class_levels_fresh with (security_invoker = true) as
with st as (
  select key, class,
         count(distinct question_id) filter (where strong and origin = 'dav')::int as n_dav,
         count(distinct question_id) filter (where strong and origin = 'ncert')::int as n_ncert,
         bool_or(strong) as any_strong,
         count(distinct question_id) filter (where not strong)::int as n_low_links
    from cms.cms_micro_level_links group by key, class),
cc as (
  select distinct u.key, x.cls
    from cms.cms_micro_level_universe u join cms.cms_concepts c on c.concept_id = u.concept_id
    cross join lateral (select c.class as cls union select t.class from cms.cms_topics t where t.topic_id = c.topic_id
                        union select tc.class from cms.cms_topic_classes tc where tc.topic_id = c.topic_id) x
   where x.cls between 1 and 6)
select u.key, k.class,
       case when coalesce(st.any_strong, false) then 'core'
            when st.key is not null or cc.key is not null then 'noncore' else 'none' end as calc_value,
       coalesce(st.n_dav, 0) as n_dav, coalesce(st.n_ncert, 0) as n_ncert,
       case when coalesce(st.any_strong, false) then 0 else coalesce(st.n_low_links, 0) end as n_low,
       cc.key is not null as via_concept
  from cms.cms_micro_level_universe u
  cross join generate_series(1, 6) k(class)
  left join st on st.key = u.key and st.class = k.class
  left join cc on cc.key = u.key and cc.cls = k.class;
grant select on cms.cms_micro_class_levels_fresh to authenticated;

-- ---------------------------------------------------------------- the stored class levels
create table cms.cms_micro_class_levels (
  key          text not null,
  class        integer not null check (class between 1 and 6),
  kind         text not null check (kind in ('micro', 'group')),
  micro_id     text,
  group_pk     bigint,
  calc_value   text not null check (calc_value in ('core', 'noncore', 'none')),
  n_dav        integer not null default 0,
  n_ncert      integer not null default 0,
  n_low        integer not null default 0,
  via_concept  boolean not null default false,
  manual_value text check (manual_value in ('core', 'noncore', 'none')),
  manual_by    uuid,
  manual_at    timestamp with time zone,
  manual_note  text,
  in_scope     boolean not null default true,
  calc_at      timestamp with time zone not null default now(),
  primary key (key, class),
  check ((kind = 'micro') = (micro_id is not null) and (kind = 'group') = (group_pk is not null)),
  check ((manual_value is null) = (manual_at is null))
);
alter table cms.cms_micro_class_levels enable row level security;
create policy cms_admin_only on cms.cms_micro_class_levels to authenticated
  using (cms.cms_is_admin((select cms.cms_current_uid()))) with check (cms.cms_is_admin((select cms.cms_current_uid())));
grant select on cms.cms_micro_class_levels to authenticated;

-- one row: the transaction that last asked for a recalculation, and the last result
create table cms.cms_levels_state (
  id          integer primary key check (id = 1),
  dirty_txid  bigint,
  recalc_at   timestamp with time zone,
  last_result jsonb
);
alter table cms.cms_levels_state enable row level security;
create policy cms_admin_only on cms.cms_levels_state to authenticated
  using (cms.cms_is_admin((select cms.cms_current_uid()))) with check (cms.cms_is_admin((select cms.cms_current_uid())));
grant select on cms.cms_levels_state to authenticated;
insert into cms.cms_levels_state (id) values (1);

-- Same-shape key, fresh (Math, live production): primary | sorted high+medium secondaries (not the primary) | the 12 signature
-- attributes of the current version (no format). Null without a primary or with attributes pending.
create view cms.cms_shape_key_fresh with (security_invoker = true) as
select q.question_id,
       case when p.key is null or v.attributes_pending then null::text
            else md5(concat_ws('|', p.key, coalesce(s.keys, ''),
                     concat_ws(',', v.math_difficulty, v.is_pure_fact, v.reading, v.has_irrelevant_info, v.steps, v.working_memory,
                               v.inhibition, v.visual, v.strategy, v.strategy_type, v.strategy_type_2, v.insight_id))) end as shape_key
  from cms.cms_questions q
  join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version
  left join lateral (select min(i.key) as key from cms.cms_question_micro_idents i where i.question_id = q.question_id and i.role = 'primary') p on true
  left join lateral (select string_agg(distinct i.key, ',' order by i.key) as keys from cms.cms_question_micro_idents i
                      where i.question_id = q.question_id and i.role = 'secondary' and i.association in ('high', 'medium') and i.key is distinct from p.key) s on true
 where q.subject = 'math' and q.bank = 'production' and q.retired_at is null;
grant select on cms.cms_shape_key_fresh to authenticated;

-- Recalculate: store the fresh class levels (manual values kept), take groups out of scope, carry their manual values to the
-- MCR they became, refresh the shape keys. Internal (owner); runs at commit through cms_levels_state.
create function cms.cms_levels_recalc()
  returns jsonb language plpgsql set search_path = ''
as $$
declare
  n_ins int; n_upd int; n_out int; n_carried int := 0; n_shape int; r record; tgt text;
begin
  -- one pass: new rows, changed rows, rows no longer in scope (kept, with their history and manual value)
  with m as (
    merge into cms.cms_micro_class_levels s
    using (select f.key, f.class, u.kind, u.micro_id, u.group_pk, f.calc_value, f.n_dav, f.n_ncert, f.n_low, f.via_concept
             from cms.cms_micro_class_levels_fresh f join cms.cms_micro_level_universe u on u.key = f.key) t
       on s.key = t.key and s.class = t.class
    when matched and (s.calc_value, s.n_dav, s.n_ncert, s.n_low, s.via_concept, s.in_scope) is distinct from (t.calc_value, t.n_dav, t.n_ncert, t.n_low, t.via_concept, true) then
      update set calc_value = t.calc_value, n_dav = t.n_dav, n_ncert = t.n_ncert, n_low = t.n_low, via_concept = t.via_concept, in_scope = true, calc_at = now()
    when not matched by target then
      insert (key, class, kind, micro_id, group_pk, calc_value, n_dav, n_ncert, n_low, via_concept, in_scope, calc_at)
      values (t.key, t.class, t.kind, t.micro_id, t.group_pk, t.calc_value, t.n_dav, t.n_ncert, t.n_low, t.via_concept, true, now())
    when not matched by source and s.in_scope then
      update set in_scope = false, calc_at = now()
    returning merge_action() as act, s.in_scope as scope)
  select count(*) filter (where act = 'INSERT'), count(*) filter (where act = 'UPDATE' and scope), count(*) filter (where act = 'UPDATE' and not scope)
    into n_ins, n_upd, n_out from m;
  -- a group that became an MCR (accepted, accepted as existing, recorded equal to one): its manual values move to the MCR
  for r in
    select s.*, coalesce(g.result_micro_id, g.existing_match_micro_id) as to_micro
      from cms.cms_micro_class_levels s join cms.cms_discovery_groups g on g.group_pk = s.group_pk
     where s.kind = 'group' and not s.in_scope and s.manual_value is not null and coalesce(g.result_micro_id, g.existing_match_micro_id) is not null
  loop
    tgt := r.to_micro;
    update cms.cms_micro_class_levels m set manual_value = r.manual_value, manual_by = r.manual_by, manual_at = r.manual_at,
           manual_note = coalesce(r.manual_note || ' · ', '') || 'carried from group G' || r.group_pk
     where m.key = tgt and m.class = r.class and m.in_scope and m.manual_value is null;
    if found then
      n_carried := n_carried + 1;
      insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
        values ('micro_class_level', 'cms_micro_class_levels', tgt || ' · C' || r.class, 'class_level', 'carried from group G' || r.group_pk || ' (now ' || tgt || ')',
                jsonb_build_object('manual_value', jsonb_build_object('before', null, 'after', r.manual_value), 'from_key', r.key), r.manual_by, 'recalculation');
    end if;
    update cms.cms_micro_class_levels set manual_value = null, manual_by = null, manual_at = null,
           manual_note = coalesce(manual_note || ' · ', '') || 'moved to ' || tgt || ' (' || r.manual_value || ')'
     where key = r.key and class = r.class;
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('micro_class_level', 'cms_micro_class_levels', r.key || ' · C' || r.class, 'class_level', 'group became ' || tgt,
              jsonb_build_object('manual_value', jsonb_build_object('before', r.manual_value, 'after', null), 'to_key', tgt), r.manual_by, 'recalculation');
  end loop;
  -- shape keys
  update cms.cms_questions q set shape_key = f.shape_key from cms.cms_shape_key_fresh f
   where f.question_id = q.question_id and q.shape_key is distinct from f.shape_key;
  get diagnostics n_shape = row_count;
  update cms.cms_questions set shape_key = null
   where shape_key is not null and not (subject = 'math' and bank = 'production' and retired_at is null);
  return jsonb_build_object('inserted', n_ins, 'updated', n_upd, 'out_of_scope', n_out, 'manual_carried', n_carried, 'shape_keys', n_shape);
end;
$$;
revoke execute on function cms.cms_levels_recalc() from public;

-- mark the transaction (once); the deferred trigger on cms_levels_state recalculates at commit
create function cms.cms_levels_mark() returns void language plpgsql set search_path = ''
as $$
begin
  if current_setting('cms.levels_marked', true) is distinct from txid_current()::text then
    perform set_config('cms.levels_marked', txid_current()::text, true);
    update cms.cms_levels_state set dirty_txid = txid_current() where id = 1;
  end if;
end;
$$;
revoke execute on function cms.cms_levels_mark() from public;

-- SECURITY DEFINER: fires at COMMIT as the session's role (authenticated from the browser), which cannot write these tables.
create function cms.cms_levels_recalc_trg() returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  update cms.cms_levels_state set recalc_at = now(), last_result = cms.cms_levels_recalc() where id = 1;
  -- a later change in the same commit (e.g. the origin fill of a new Math question, also deferred) asks for another recalculation
  perform set_config('cms.levels_marked', '', true);
  return null;
end;
$$;
revoke execute on function cms.cms_levels_recalc_trg() from public;
create constraint trigger cms_levels_recalc after update of dirty_txid on cms.cms_levels_state
  deferrable initially deferred for each row execute function cms.cms_levels_recalc_trg();

-- statement triggers: always (the table is Math-only or small)
create function cms.cms_levels_touch() returns trigger language plpgsql set search_path = ''
as $$
begin
  perform cms.cms_levels_mark();
  return null;
end;
$$;
revoke execute on function cms.cms_levels_touch() from public;
create trigger cms_levels_touch after insert or update or delete on cms.cms_question_mapping_links for each statement execute function cms.cms_levels_touch();
create trigger cms_levels_touch after insert or update or delete on cms.cms_question_mappings for each statement execute function cms.cms_levels_touch();
create trigger cms_levels_touch after update on cms.cms_mapping_runs for each statement execute function cms.cms_levels_touch();
create trigger cms_levels_touch after insert or update or delete on cms.cms_question_micro_concepts for each statement execute function cms.cms_levels_touch();
create trigger cms_levels_touch after insert or update or delete on cms.cms_micro_concepts for each statement execute function cms.cms_levels_touch();
create trigger cms_levels_touch after insert or update or delete on cms.cms_discovery_groups for each statement execute function cms.cms_levels_touch();
create trigger cms_levels_touch after update on cms.cms_discovery_runs for each statement execute function cms.cms_levels_touch();
create trigger cms_levels_touch after insert or update or delete on cms.cms_topic_classes for each statement execute function cms.cms_levels_touch();
create trigger cms_levels_touch after update on cms.cms_topics for each statement execute function cms.cms_levels_touch();

-- statement triggers that look at the rows first (busy tables shared with Science and English imports)
create function cms.cms_levels_touch_questions() returns trigger language plpgsql set search_path = ''
as $$
begin
  if exists (select 1 from new_rows n join old_rows o on o.question_id = n.question_id
              where (n.subject = 'math' or o.subject = 'math')
                and (n.retired_at, n.bank, n.current_version, n.origin, n.book_citations) is distinct from (o.retired_at, o.bank, o.current_version, o.origin, o.book_citations)) then
    perform cms.cms_levels_mark();
  end if;
  return null;
end;
$$;
revoke execute on function cms.cms_levels_touch_questions() from public;
create trigger cms_levels_touch after update on cms.cms_questions referencing old table as old_rows new table as new_rows
  for each statement execute function cms.cms_levels_touch_questions();

create function cms.cms_levels_touch_versions() returns trigger language plpgsql set search_path = ''
as $$
begin
  if exists (select 1 from new_rows n join old_rows o on o.version_id = n.version_id
               join cms.cms_questions q on q.question_id = n.question_id and q.subject = 'math' and q.current_version = n.version_no
              where (n.math_difficulty, n.is_pure_fact, n.reading, n.has_irrelevant_info, n.steps, n.working_memory, n.inhibition, n.visual,
                     n.strategy, n.strategy_type, n.strategy_type_2, n.insight_id, n.attributes_pending)
                    is distinct from
                    (o.math_difficulty, o.is_pure_fact, o.reading, o.has_irrelevant_info, o.steps, o.working_memory, o.inhibition, o.visual,
                     o.strategy, o.strategy_type, o.strategy_type_2, o.insight_id, o.attributes_pending)) then
    perform cms.cms_levels_mark();
  end if;
  return null;
end;
$$;
revoke execute on function cms.cms_levels_touch_versions() from public;
create trigger cms_levels_touch after update on cms.cms_question_versions referencing old table as old_rows new table as new_rows
  for each statement execute function cms.cms_levels_touch_versions();

create function cms.cms_levels_touch_concepts() returns trigger language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if exists (select 1 from new_rows n where n.subject = 'math') then perform cms.cms_levels_mark(); end if;
  elsif exists (select 1 from new_rows n join old_rows o on o.concept_id = n.concept_id
                 where (n.subject = 'math' or o.subject = 'math') and (n.class, n.topic_id, n.subject) is distinct from (o.class, o.topic_id, o.subject)) then
    perform cms.cms_levels_mark();
  end if;
  return null;
end;
$$;
revoke execute on function cms.cms_levels_touch_concepts() from public;
create trigger cms_levels_touch_ins after insert on cms.cms_concepts referencing new table as new_rows
  for each statement execute function cms.cms_levels_touch_concepts();
create trigger cms_levels_touch_upd after update on cms.cms_concepts referencing old table as old_rows new table as new_rows
  for each statement execute function cms.cms_levels_touch_concepts();

-- ---------------------------------------------------------------- the screen
-- One row per Math micro-concept in scope: six effective values (manual wins), the calculated ones, hand marks, counts.
create view cms.cms_micro_class_level_rows with (security_invoker = true) as
select u.key, u.kind, u.micro_id, u.group_pk, u.name, u.type, u.status, u.possible_duplicate, u.dup_of,
       u.concept_id, c.name as concept_name, c.topic_id, t.name as topic_name, t.chapter_id, ch.name as chapter_name, ch.strand_id, s.name as strand_name,
       max(coalesce(l.manual_value, l.calc_value)) filter (where l.class = 1) as v1, max(coalesce(l.manual_value, l.calc_value)) filter (where l.class = 2) as v2,
       max(coalesce(l.manual_value, l.calc_value)) filter (where l.class = 3) as v3, max(coalesce(l.manual_value, l.calc_value)) filter (where l.class = 4) as v4,
       max(coalesce(l.manual_value, l.calc_value)) filter (where l.class = 5) as v5, max(coalesce(l.manual_value, l.calc_value)) filter (where l.class = 6) as v6,
       max(l.calc_value) filter (where l.class = 1) as c1, max(l.calc_value) filter (where l.class = 2) as c2, max(l.calc_value) filter (where l.class = 3) as c3,
       max(l.calc_value) filter (where l.class = 4) as c4, max(l.calc_value) filter (where l.class = 5) as c5, max(l.calc_value) filter (where l.class = 6) as c6,
       coalesce(array_agg(l.class order by l.class) filter (where l.manual_value is not null), '{}') as manual_classes,
       coalesce(array_agg(l.class order by l.class) filter (where l.manual_value is not null and l.manual_value <> l.calc_value), '{}') as differs_classes,
       bool_or(l.manual_value is not null) as has_manual,
       coalesce(bool_or(l.manual_value is not null and l.manual_value <> l.calc_value), false) as differs,
       coalesce(sum(l.n_dav), 0)::int as n_dav, coalesce(sum(l.n_ncert), 0)::int as n_ncert,
       jsonb_object_agg(l.class, jsonb_build_object('dav', l.n_dav, 'ncert', l.n_ncert, 'low', l.n_low)) filter (where l.class is not null) as counts,
       coalesce(bool_or(coalesce(l.manual_value, l.calc_value) = 'core'), false) as core_any
  from cms.cms_micro_level_universe u
  left join cms.cms_micro_class_levels l on l.key = u.key and l.in_scope
  left join cms.cms_concepts c on c.concept_id = u.concept_id
  left join cms.cms_topics t on t.topic_id = c.topic_id
  left join cms.cms_chapters ch on ch.chapter_id = t.chapter_id
  left join cms.cms_strands s on s.strand_id = ch.strand_id
 group by u.key, u.kind, u.micro_id, u.group_pk, u.name, u.type, u.status, u.possible_duplicate, u.dup_of, u.concept_id, c.name, c.topic_id, t.name,
          t.chapter_id, ch.name, ch.strand_id, s.name;
grant select on cms.cms_micro_class_level_rows to authenticated;

-- Sambit sets one cell: core / noncore / none, or null ("Auto") to go back to the calculated value. Saves at once, audited.
create function cms.cms_set_class_level(p_key text, p_class integer, p_value text, p_note text default null)
  returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  s cms.cms_micro_class_levels;
  before text;
  v text := nullif(nullif(btrim(coalesce(p_value, '')), ''), 'auto');
begin
  if not cms.cms_is_admin(uid) then raise exception 'Only the CMS admin can set class levels.' using errcode = '42501'; end if;
  if v is not null and v not in ('core', 'noncore', 'none') then raise exception 'A class level is core, noncore, none or auto.'; end if;
  select * into s from cms.cms_micro_class_levels where key = p_key and class = p_class for update;
  if s.key is null or not s.in_scope then raise exception '% has no class level for class % (not a Math micro-concept in scope).', p_key, p_class; end if;
  if s.manual_value is not distinct from v then return to_jsonb(s); end if;
  before := s.manual_value;
  update cms.cms_micro_class_levels set manual_value = v, manual_by = case when v is null then null else uid end,
         manual_at = case when v is null then null else now() end, manual_note = case when v is null then null else nullif(btrim(coalesce(p_note, '')), '') end
   where key = p_key and class = p_class returning * into s;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
    values ('micro_class_level', 'cms_micro_class_levels', p_key || ' · C' || p_class, 'class_level', nullif(btrim(coalesce(p_note, '')), ''),
            jsonb_build_object('manual_value', jsonb_build_object('before', before, 'after', v),
                               'calc_value', s.calc_value), uid, 'Sambit');
  return to_jsonb(s);
end;
$$;
revoke execute on function cms.cms_set_class_level(text, integer, text, text) from public;
grant execute on function cms.cms_set_class_level(text, integer, text, text) to authenticated;

-- ---------------------------------------------------------------- first recalculation (new tables and the new shape_key column only)
update cms.cms_levels_state set recalc_at = now(), last_result = cms.cms_levels_recalc() where id = 1;
