-- English (Grammar) Q43 (Sambit, 29 Nov 2026; docs/design/cms-clean-reading-view.md §5): add and edit English concepts in
-- the CMS. Schema cms only; adds one function, changes no table and no data.
--
--  cms_save_grammar_concept(p)   admin only (the CMS screen), one call = one concept, one audit row before → after
--    action 'create'   a new concept of an active Grammar topic. Its ID comes from the key registry's numbering for kind
--                      grammar_concept (prefix = the topic ID): the number after every stored concept of the topic AND
--                      every reservation of that prefix (open or closed), as cms_reserve_keys numbers them, under the same
--                      lock. So a number is never reused and never collides with a pipeline's reserved block. C01–C99.
--    action 'edit'     name, rule, examples, first taught class, classes, frequency, exception, regional flag / rule / note
--                      / other forms, secondary topics, source note, notes, check notes, aliases, misconception items.
--    'retire' / 'restore'  Retire hides it (nothing is deleted; the ID and history stay). Refused while an open (draft,
--                      Needs review) or approved question tests it as central (1.0) on its current or approved version.
--    Items             [{ item_no?, text, status: active | retired }]: an item with item_no is edited in place (text,
--                      active ↔ retired); an item without one is added as max(item_no) + 1 over every item of the concept,
--                      retired ones included, so an item number is never reused. Items not listed are left as they are.
--                      Never deleted. A concept that is not retired keeps at least one active item.
--    Status            Approved on save: create and edit leave the concept active (a retired one stays retired).
--    Audit             cms_reviews: 'create' | 'edit_catalogue' | 'retire' | 'restore', field_diff { before, after } with
--                      the concept and its items (cms_grammar_concept_json, 0054), by_label 'Sambit'.
--  The Grammar sheet import (cms_import_grammar_concepts, 0054) is unchanged: it skips a concept whose sheet hash is
--  unchanged, so an edit made here stays until the sheet's own row for that concept changes.

create function cms.cms_save_grammar_concept(p jsonb)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  act text := coalesce(p ->> 'action', '');
  cid text := upper(btrim(coalesce(p ->> 'concept_id', '')));
  tid text := upper(btrim(coalesce(p ->> 'topic_id', '')));
  c cms.cms_concepts;
  before jsonb;
  after jsonb;
  n int;
  cls int;
  v_classes int[];
  rule_r text;
  it jsonb;
  v_no int;
  txt text;
  st text;
  central int;
  ali text[];
begin
  if not cms.cms_is_admin(uid) then raise exception 'Only the CMS admin can add or edit English concepts.' using errcode = '42501'; end if;
  if act not in ('create', 'edit', 'retire', 'restore') then raise exception 'Unknown concept action "%".', act; end if;

  if act = 'create' then
    if tid !~ '^GT[0-9]{4}$' then raise exception 'A new English concept needs its Grammar topic (GTxxxx), not "%".', tid; end if;
    if not exists (select 1 from cms.cms_topics t join cms.cms_chapters ch on ch.chapter_id = t.chapter_id
                    where t.topic_id = tid and ch.subject = 'grammar' and t.status = 'active') then
      raise exception 'Topic % is not an active English (Grammar) topic.', tid;
    end if;
    -- the registry's numbering (0053 cms_reserve_keys, kind grammar_concept), under its lock
    perform pg_advisory_xact_lock(hashtext('cms_keys:grammar_concept:' || tid));
    n := greatest(
      coalesce((select max(substring(x.concept_id from '-C([0-9]{2})$')::int) from cms.cms_concepts x where x.concept_id like tid || '-C%'), 0),
      coalesce((select max(r.last_no) from cms.cms_key_reservations r where r.kind = 'grammar_concept' and r.prefix = tid), 0)) + 1;
    if n > 99 then raise exception 'Topic % has no concept numbers left (C01–C99 are used or reserved).', tid; end if;
    cid := tid || '-C' || lpad(n::text, 2, '0');
    before := null;
  else
    select * into c from cms.cms_concepts where concept_id = cid for update;
    if not found or c.subject <> 'grammar' then raise exception 'English concept % does not exist.', cid; end if;
    before := cms.cms_grammar_concept_json(cid);
  end if;

  if act in ('create', 'edit') then
    if coalesce(btrim(p ->> 'name'), '') = '' or coalesce(btrim(p ->> 'rule'), '') = '' then raise exception 'A concept needs a name and a rule.'; end if;
    cls := (p ->> 'class')::int;
    if cls is null or cls not between 1 and 6 then raise exception 'First taught must be a class 1–6.'; end if;
    v_classes := array(select distinct x::int from jsonb_array_elements_text(coalesce(p -> 'classes', '[]')) x order by 1);
    if cardinality(v_classes) = 0 then v_classes := array[cls]; end if;
    if not (cls = any (v_classes)) then raise exception 'The classes must include the first taught class %.', cls; end if;
    if exists (select 1 from unnest(v_classes) k where k not between 1 and 6) then raise exception 'Classes are 1–6.'; end if;
    if nullif(p ->> 'frequency', '') is not null and p ->> 'frequency' not in ('Common', 'Less common') then raise exception 'Frequency is Common or Less common.'; end if;
    rule_r := nullif(p ->> 'regional_item_rule', '');
    if coalesce((p ->> 'regional_flag')::boolean, false) <> (rule_r is not null) then
      raise exception 'A regional flag needs its item rule (accept both, never test, or teach UK / India), and only a flagged concept has one.';
    end if;
    if exists (select 1 from jsonb_array_elements_text(coalesce(p -> 'secondary_topic_ids', '[]')) s where not exists (select 1 from cms.cms_topics t where t.topic_id = s)) then
      raise exception 'A secondary topic is not a topic ID.';
    end if;
    ali := array(select distinct btrim(a) from jsonb_array_elements_text(coalesce(p -> 'aliases', '[]')) a where btrim(a) <> '');
    if act = 'create' then
      insert into cms.cms_concepts (concept_id, subject, class, topic_id, name, type, status, class_basis, rule, examples, classes, frequency, is_exception,
                                    secondary_topic_ids, source_note, check_notes, notes, aliases, regional_flag, regional_note, regional_item_rule, regional_other_forms)
        values (cid, 'grammar', cls, tid, btrim(p ->> 'name'), 'core', 'active', 'catalogue', btrim(p ->> 'rule'), nullif(btrim(coalesce(p ->> 'examples', '')), ''),
                v_classes, nullif(p ->> 'frequency', ''), (p ->> 'is_exception')::boolean,
                array(select jsonb_array_elements_text(coalesce(p -> 'secondary_topic_ids', '[]'))), nullif(btrim(coalesce(p ->> 'source_note', '')), ''),
                nullif(btrim(coalesce(p ->> 'check_notes', '')), ''), nullif(btrim(coalesce(p ->> 'notes', '')), ''), ali,
                rule_r is not null, nullif(btrim(coalesce(p ->> 'regional_note', '')), ''), rule_r,
                array(select btrim(f) from jsonb_array_elements_text(coalesce(p -> 'regional_other_forms', '[]')) f where btrim(f) <> ''));
    else
      update cms.cms_concepts set name = btrim(p ->> 'name'), rule = btrim(p ->> 'rule'), examples = nullif(btrim(coalesce(p ->> 'examples', '')), ''),
             class = cls, classes = v_classes, frequency = nullif(p ->> 'frequency', ''), is_exception = (p ->> 'is_exception')::boolean,
             secondary_topic_ids = array(select jsonb_array_elements_text(coalesce(p -> 'secondary_topic_ids', '[]'))),
             source_note = nullif(btrim(coalesce(p ->> 'source_note', '')), ''), check_notes = nullif(btrim(coalesce(p ->> 'check_notes', '')), ''),
             notes = nullif(btrim(coalesce(p ->> 'notes', '')), ''), aliases = ali,
             regional_flag = rule_r is not null, regional_note = nullif(btrim(coalesce(p ->> 'regional_note', '')), ''), regional_item_rule = rule_r,
             regional_other_forms = array(select btrim(f) from jsonb_array_elements_text(coalesce(p -> 'regional_other_forms', '[]')) f where btrim(f) <> ''),
             status = case when status = 'retired' then 'retired' else 'active' end, updated_at = now()
       where concept_id = cid;
    end if;
    -- misconception items: edit in place, add with the next number, never delete
    for it in select * from jsonb_array_elements(coalesce(p -> 'items', '[]')) loop
      txt := btrim(coalesce(it ->> 'text', ''));
      st := coalesce(nullif(it ->> 'status', ''), 'active');
      if st not in ('active', 'retired') then raise exception 'A misconception item is active or retired, not %.', st; end if;
      if txt = '' then raise exception 'A misconception item needs its text.'; end if;
      v_no := (it ->> 'item_no')::int;
      if v_no is null then
        select coalesce(max(m.item_no), 0) + 1 into v_no from cms.cms_misconceptions m where m.concept_id = cid;
        insert into cms.cms_misconceptions (misconception_id, concept_id, description, status, item_no) values (cid || '-M' || v_no, cid, txt, st, v_no);
      else
        update cms.cms_misconceptions m set description = txt, status = st, updated_at = now()
         where m.concept_id = cid and m.item_no = v_no and (m.description is distinct from txt or m.status <> st);
        if not exists (select 1 from cms.cms_misconceptions m where m.concept_id = cid and m.item_no = v_no) then
          raise exception 'Misconception item %-M% does not exist.', cid, v_no;
        end if;
      end if;
    end loop;
    if (select status from cms.cms_concepts where concept_id = cid) <> 'retired'
       and not exists (select 1 from cms.cms_misconceptions m where m.concept_id = cid and m.status = 'active') then
      raise exception 'An English concept keeps at least one active misconception item.';
    end if;
  elsif act = 'retire' then
    select count(distinct q.question_id) into central
      from cms.cms_version_concepts vc
      join cms.cms_question_versions v on v.version_id = vc.version_id
      join cms.cms_questions q on q.question_id = v.question_id
     where vc.concept_id = cid and vc.involvement = 1 and q.retired_at is null
       and v.status in ('draft', 'in_review', 'approved') and (v.version_no = q.current_version or v.version_no = q.approved_version);
    if central > 0 then
      raise exception 'Concept % is the central (1.0) concept of % open or approved question(s): move or retire those first.', cid, central;
    end if;
    update cms.cms_concepts set status = 'retired', updated_at = now() where concept_id = cid;
  else
    update cms.cms_concepts set status = 'active', updated_at = now() where concept_id = cid;
  end if;

  after := cms.cms_grammar_concept_json(cid);
  if before is not null and before = after then return jsonb_build_object('concept_id', cid, 'result', 'unchanged'); end if;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
    values ('catalogue', 'cms_concepts', cid, case act when 'create' then 'create' when 'edit' then 'edit_catalogue' else act end,
            nullif(btrim(coalesce(p ->> 'reason', '')), ''), jsonb_build_object('before', before, 'after', after), uid, 'Sambit');
  return jsonb_build_object('concept_id', cid, 'result', case act when 'create' then 'added' when 'edit' then 'changed' else act || 'd' end);
end;
$$;
revoke execute on function cms.cms_save_grammar_concept(jsonb) from public;
grant execute on function cms.cms_save_grammar_concept(jsonb) to authenticated;
