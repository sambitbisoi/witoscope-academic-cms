-- English (Grammar) E2: the concept catalogue + Q39 regional fields (plan docs/plan-2026-11-28-english-grammar.md §3;
-- Sambit 28 Nov 2026: concepts AND their misconception items import Approved = active; 91 regional flags). Schema cms only; adds only.
--
--  Concepts       cms_concepts takes Grammar IDs GTxxxx-Cnn (topic ID + concept number) beside the Math form, and the
--                 Grammar sheet's columns: rule, examples, classes (first taught = class), frequency, exception,
--                 secondary topics, source labels (citations only), review / check notes, notes, aliases (old IDs such
--                 as NEW-01-C01, searchable), content_hash. Math rows: every new column null / false / empty.
--  Regional (Q39) regional_flag, regional_note, regional_item_rule (accept_both | never_test | teach_uk_never_us_wrong),
--                 regional_other_forms (the US forms read from the note, for the E3 review warning).
--  Misconceptions cms_misconceptions takes item IDs <concept_id>-M<n> with item_no; the concept's numbered items.
--  Import         cms_import_grammar_concepts(p): up to 25 concepts with their items, one call = one transaction (the
--                 caller's). Per concept: added / unchanged (same content_hash) / changed (updated, audited before → after).
--                 Items: added, updated in place by (concept, item_no), or retired when they disappear; never deleted.
--                 Admin or cms_owner only. One audit row (grammar_concept) per added or changed concept.

-- ---------------------------------------------------------------- concepts
alter table cms.cms_concepts drop constraint cms_concepts_concept_id_check;
alter table cms.cms_concepts add constraint cms_concepts_concept_id_check
  check (concept_id ~ '^G[1-6]-[A-Z]{2,4}-[CA][0-9]+$' or concept_id ~ '^GT[0-9]{4}-C[0-9]{2}$');
alter table cms.cms_concepts add constraint cms_concepts_grammar_id check ((concept_id ~ '^GT') = (subject = 'grammar'));
alter table cms.cms_concepts
  add column rule text,
  add column examples text,
  add column classes int[],
  add column frequency text check (frequency in ('Common', 'Less common')),
  add column is_exception boolean,
  add column secondary_topic_ids text[] not null default '{}',
  add column source_note text,
  add column review_note text,
  add column check_notes text,
  add column notes text,
  add column aliases text[] not null default '{}',
  add column content_hash text,
  add column regional_flag boolean not null default false,
  add column regional_note text,
  add column regional_item_rule text check (regional_item_rule in ('accept_both', 'never_test', 'teach_uk_never_us_wrong')),
  add column regional_other_forms text[] not null default '{}';
alter table cms.cms_concepts add constraint cms_concepts_classes_check check (classes is null or (classes <@ array[1, 2, 3, 4, 5, 6] and class = any (classes)));
alter table cms.cms_concepts add constraint cms_concepts_regional_rule check (regional_flag = (regional_item_rule is not null));
create index cms_concepts_aliases on cms.cms_concepts using gin (aliases);

-- ---------------------------------------------------------------- misconception items
alter table cms.cms_misconceptions drop constraint cms_misconceptions_misconception_id_check;
alter table cms.cms_misconceptions add constraint cms_misconceptions_misconception_id_check
  check (misconception_id ~ '^G[1-6]-M-[A-Z]{2,4}[0-9]+$' or misconception_id ~ '^GT[0-9]{4}-C[0-9]{2}-M[0-9]+$');
alter table cms.cms_misconceptions add column item_no int check (item_no >= 1);
alter table cms.cms_misconceptions add constraint cms_misconceptions_item check
  ((misconception_id ~ '^GT') = (item_no is not null) and (item_no is null or misconception_id = concept_id || '-M' || item_no));
create index cms_misconceptions_concept on cms.cms_misconceptions (concept_id);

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
  'grammar_concept'));

-- ---------------------------------------------------------------- the import
/** A Grammar concept with its items, as stored (for the audit and the change test). */
create function cms.cms_grammar_concept_json(cid text)
  returns jsonb
  language sql
  stable
  set search_path = ''
as $$
  select to_jsonb(c) - 'updated_at' - 'content_hash'
         || jsonb_build_object('misconceptions', coalesce((select jsonb_agg(jsonb_build_object('item_no', m.item_no, 'id', m.misconception_id, 'text', m.description, 'status', m.status)
                                                            order by m.item_no) from cms.cms_misconceptions m where m.concept_id = c.concept_id), '[]'))
    from cms.cms_concepts c where c.concept_id = cid;
$$;
revoke execute on function cms.cms_grammar_concept_json(text) from public;

-- p = { by_label?, concepts: [{ concept_id, topic_id, name, rule, examples, class, classes[], frequency, is_exception,
--       secondary_topic_ids[], source_note, review_note, check_notes, notes, aliases[], regional_flag, regional_note,
--       regional_item_rule, regional_other_forms[], content_hash, misconceptions: [text, …] }] }
create function cms.cms_import_grammar_concepts(p jsonb)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  who text := cms.cms_gen_caller();
  lbl text := coalesce(nullif(btrim(p ->> 'by_label'), ''), 'grammar:concepts');
  x jsonb;
  cid text;
  old jsonb;
  new jsonb;
  res jsonb := '[]';
  n int;
  i int;
  item text;
begin
  if who is null or who = 'cms_gen_writer' then raise exception 'Only the CMS admin or cms_owner can import Grammar concepts.' using errcode = '42501'; end if;
  if jsonb_array_length(coalesce(p -> 'concepts', '[]')) > 25 then raise exception 'At most 25 concepts per call.'; end if;
  for x in select * from jsonb_array_elements(coalesce(p -> 'concepts', '[]')) loop
    cid := x ->> 'concept_id';
    if cid !~ '^GT[0-9]{4}-C[0-9]{2}$' then raise exception 'Concept ID % is not GTxxxx-Cnn.', coalesce(cid, 'null'); end if;
    if substr(cid, 1, 6) <> x ->> 'topic_id' then raise exception '%: the ID does not start with its topic %.', cid, x ->> 'topic_id'; end if;
    if not exists (select 1 from cms.cms_topics t join cms.cms_chapters c on c.chapter_id = t.chapter_id
                    where t.topic_id = x ->> 'topic_id' and c.subject = 'grammar' and t.status = 'active') then
      raise exception '%: topic % is not an active Grammar topic.', cid, x ->> 'topic_id';
    end if;
    if coalesce(btrim(x ->> 'name'), '') = '' or coalesce(btrim(x ->> 'rule'), '') = '' then raise exception '%: a concept needs a name and a rule.', cid; end if;
    if exists (select 1 from jsonb_array_elements_text(coalesce(x -> 'secondary_topic_ids', '[]')) s where not exists (select 1 from cms.cms_topics t where t.topic_id = s)) then
      raise exception '%: a secondary topic is not a topic ID.', cid;
    end if;
    if jsonb_array_length(coalesce(x -> 'misconceptions', '[]')) = 0 then raise exception '%: a Grammar concept needs at least one misconception item.', cid; end if;
    old := cms.cms_grammar_concept_json(cid);
    if old is not null and (select c.content_hash from cms.cms_concepts c where c.concept_id = cid) = x ->> 'content_hash' then
      res := res || jsonb_build_object('concept_id', cid, 'result', 'unchanged');
      continue;
    end if;
    insert into cms.cms_concepts (concept_id, subject, class, topic_id, name, type, status, class_basis, rule, examples, classes, frequency, is_exception,
                                  secondary_topic_ids, source_note, review_note, check_notes, notes, aliases, content_hash,
                                  regional_flag, regional_note, regional_item_rule, regional_other_forms)
      values (cid, 'grammar', (x ->> 'class')::int, x ->> 'topic_id', btrim(x ->> 'name'), 'core', 'active', 'catalogue', btrim(x ->> 'rule'),
              nullif(x ->> 'examples', ''), array(select jsonb_array_elements_text(x -> 'classes')::int), x ->> 'frequency', (x ->> 'is_exception')::boolean,
              array(select jsonb_array_elements_text(coalesce(x -> 'secondary_topic_ids', '[]'))), nullif(x ->> 'source_note', ''), nullif(x ->> 'review_note', ''),
              nullif(x ->> 'check_notes', ''), nullif(x ->> 'notes', ''), array(select jsonb_array_elements_text(coalesce(x -> 'aliases', '[]'))), x ->> 'content_hash',
              coalesce((x ->> 'regional_flag')::boolean, false), nullif(x ->> 'regional_note', ''), nullif(x ->> 'regional_item_rule', ''),
              array(select jsonb_array_elements_text(coalesce(x -> 'regional_other_forms', '[]'))))
      on conflict (concept_id) do update set
        class = excluded.class, topic_id = excluded.topic_id, name = excluded.name, rule = excluded.rule, examples = excluded.examples, classes = excluded.classes,
        frequency = excluded.frequency, is_exception = excluded.is_exception, secondary_topic_ids = excluded.secondary_topic_ids, source_note = excluded.source_note,
        review_note = excluded.review_note, check_notes = excluded.check_notes, notes = excluded.notes, aliases = excluded.aliases, content_hash = excluded.content_hash,
        regional_flag = excluded.regional_flag, regional_note = excluded.regional_note, regional_item_rule = excluded.regional_item_rule,
        regional_other_forms = excluded.regional_other_forms, updated_at = now();
    n := jsonb_array_length(x -> 'misconceptions');
    for i in 1 .. n loop
      item := btrim(x -> 'misconceptions' ->> (i - 1));
      if item = '' then raise exception '%: misconception item % is empty.', cid, i; end if;
      insert into cms.cms_misconceptions (misconception_id, concept_id, description, status, item_no)
        values (cid || '-M' || i, cid, item, 'active', i)
        on conflict (misconception_id) do update set description = excluded.description, status = 'active', updated_at = now()
        where cms.cms_misconceptions.description is distinct from excluded.description or cms.cms_misconceptions.status <> 'active';
    end loop;
    update cms.cms_misconceptions m set status = 'retired', updated_at = now() where m.concept_id = cid and m.item_no > n and m.status <> 'retired';
    new := cms.cms_grammar_concept_json(cid);
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('catalogue', 'cms_concepts', cid, 'grammar_concept', case when old is null then 'added from the Grammar sheet' else 'changed in the Grammar sheet' end,
              jsonb_build_object('before', old, 'after', new), case when who = 'admin' then cms.cms_current_uid() end, lbl);
    res := res || jsonb_build_object('concept_id', cid, 'result', case when old is null then 'added' else 'changed' end);
  end loop;
  return jsonb_build_object('concepts', res);
end;
$$;
revoke execute on function cms.cms_import_grammar_concepts(jsonb) from public;
grant execute on function cms.cms_import_grammar_concepts(jsonb) to authenticated;
