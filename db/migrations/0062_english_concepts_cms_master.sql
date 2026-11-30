-- Q45 (Sambit, 30 Nov 2026: "CMS is master for English concepts: yes"). Schema cms only; changes no table and no data.
--
--  cms_import_grammar_concepts (0054) now only ADDS concepts. A concept already in the CMS is never written by a sheet
--  import (no field, no misconception item, no status), whatever the sheet says. Each one is reported:
--    unchanged   the sheet says the same as the CMS
--    differs     fields: the fields that differ (name, rule, examples, class, classes, frequency, is_exception,
--                secondary_topic_ids, notes …, aliases, regional_*, misconception_items, status)
--                sheet_changed: true = the sheet's row changed since it was last imported; false = edited in the CMS
--  New concepts are added as before (Approved, items M1…Mn, audited). The CMS screen (0058 cms_save_grammar_concept) is
--  where concepts are changed.

create or replace function cms.cms_import_grammar_concepts(p jsonb)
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
  cur cms.cms_concepts;
  diff text[];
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
    -- 0062 (Q45): the CMS is master for English concepts. A concept already in the CMS is never written by the sheet:
    -- it is 'unchanged' when the sheet says the same, else 'differs' with the fields that differ (sheet_changed = the
    -- sheet's row changed since it was last imported; otherwise the difference is an edit made in the CMS).
    if old is not null then
      select * into cur from cms.cms_concepts c where c.concept_id = cid;
      select coalesce(array_agg(k order by k), '{}') into diff from (
        select k from (values
          ('name', to_jsonb(cur.name), to_jsonb(btrim(x ->> 'name'))),
          ('rule', to_jsonb(cur.rule), to_jsonb(btrim(x ->> 'rule'))),
          ('examples', to_jsonb(cur.examples), to_jsonb(nullif(x ->> 'examples', ''))),
          ('class', to_jsonb(cur.class), to_jsonb((x ->> 'class')::int)),
          ('classes', to_jsonb(array(select u from unnest(cur.classes) u order by u)), to_jsonb(array(select e::int from jsonb_array_elements_text(coalesce(x -> 'classes', '[]')) e order by 1))),
          ('frequency', to_jsonb(cur.frequency), to_jsonb(x ->> 'frequency')),
          ('is_exception', to_jsonb(cur.is_exception), to_jsonb((x ->> 'is_exception')::boolean)),
          ('secondary_topic_ids', to_jsonb(array(select u from unnest(cur.secondary_topic_ids) u order by u)),
                                  to_jsonb(array(select e from jsonb_array_elements_text(coalesce(x -> 'secondary_topic_ids', '[]')) e order by 1))),
          ('source_note', to_jsonb(cur.source_note), to_jsonb(nullif(x ->> 'source_note', ''))),
          ('review_note', to_jsonb(cur.review_note), to_jsonb(nullif(x ->> 'review_note', ''))),
          ('check_notes', to_jsonb(cur.check_notes), to_jsonb(nullif(x ->> 'check_notes', ''))),
          ('notes', to_jsonb(cur.notes), to_jsonb(nullif(x ->> 'notes', ''))),
          ('aliases', to_jsonb(array(select u from unnest(cur.aliases) u order by u)), to_jsonb(array(select e from jsonb_array_elements_text(coalesce(x -> 'aliases', '[]')) e order by 1))),
          ('regional_flag', to_jsonb(cur.regional_flag), to_jsonb(coalesce((x ->> 'regional_flag')::boolean, false))),
          ('regional_note', to_jsonb(cur.regional_note), to_jsonb(nullif(x ->> 'regional_note', ''))),
          ('regional_item_rule', to_jsonb(cur.regional_item_rule), to_jsonb(nullif(x ->> 'regional_item_rule', ''))),
          ('regional_other_forms', to_jsonb(cur.regional_other_forms), to_jsonb(array(select jsonb_array_elements_text(coalesce(x -> 'regional_other_forms', '[]'))))),
          ('misconception_items', (select coalesce(jsonb_agg(m.description order by m.item_no), '[]') from cms.cms_misconceptions m where m.concept_id = cid and m.status = 'active'),
                                  (select coalesce(jsonb_agg(btrim(t.e) order by t.ord), '[]') from jsonb_array_elements_text(coalesce(x -> 'misconceptions', '[]')) with ordinality as t(e, ord))),
          ('status', to_jsonb(cur.status), to_jsonb('active'::text))
        ) as f(k, cms_v, sheet_v) where f.cms_v is distinct from f.sheet_v) d;
      res := res || case when cardinality(diff) = 0 then jsonb_build_object('concept_id', cid, 'result', 'unchanged')
                         else jsonb_build_object('concept_id', cid, 'result', 'differs', 'fields', to_jsonb(diff),
                                                 'sheet_changed', cur.content_hash is distinct from x ->> 'content_hash') end;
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
      values ('catalogue', 'cms_concepts', cid, 'grammar_concept', 'added from the Grammar sheet',
              jsonb_build_object('before', old, 'after', new), case when who = 'admin' then cms.cms_current_uid() end, lbl);
    res := res || jsonb_build_object('concept_id', cid, 'result', 'added');
  end loop;
  return jsonb_build_object('concepts', res);
end;
$$;
revoke execute on function cms.cms_import_grammar_concepts(jsonb) from public;
grant execute on function cms.cms_import_grammar_concepts(jsonb) to authenticated;
