-- Micro-concepts step 8 (Sambit, 17 Dec 2026): Edit on REJECTED discovery groups.
-- Schema cms only. Replaces cms_edit_discovery_group (0075) with the same signature; nothing else changes and no row changes.
--
--  cms_edit_discovery_group(group, edits, note)  now works on any status, rejected included.
--   rejected: the edits (name, type, statement, example, question; a trap: its fields and question) are saved in the
--        group's review_edits only. The micro-concept or speed trap that Reject retired is never touched. Accept after
--        all (cms_accept_discovery_group / cms_accept_trap_group, 0075) already starts from review_edits, so the saved
--        edits are what it restores or creates. One audit row per save, with the note, as before (status: rejected).
--   accepted / accepted_existing / pending: unchanged from 0075.
--  Nothing here creates a bank question or approves anything.

create or replace function cms.cms_edit_discovery_group(p_group bigint, p_edits jsonb, p_note text)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  g cms.cms_discovery_groups;
  e jsonb;
  t jsonb;
  d jsonb;
  v_note text := nullif(btrim(p_note), '');
  m cms.cms_micro_concepts;
  s cms.cms_speed_traps;
  base text;
  row_keys text[];
  written text;
begin
  if not cms.cms_is_admin(uid) then
    raise exception 'Only the CMS admin can review discovery groups.' using errcode = '42501';
  end if;
  select * into g from cms.cms_discovery_groups where group_pk = p_group for update;
  if not found then raise exception 'Discovery group % does not exist.', p_group; end if;
  e := cms.cms_discovery_apply_edits(g, p_edits);
  d := e -> 'diff';
  t := e -> 'text';
  if d = '{}' then
    return jsonb_build_object('group', p_group, 'changed', false, 'status', g.status);
  end if;
  row_keys := case when g.kind = 'micro_concept' then array['name', 'type', 'statement']
                   else array['scenario', 'clue', 'lengthy_way', 'quick_way', 'holds_when', 'example', 'rule'] end;
  if g.status = 'accepted_existing' and d ?| array['name', 'type', 'statement'] then
    raise exception 'This group was accepted as existing (%): edit that micro-concept''s name, type or statement in Micro-concepts.', g.result_micro_id;
  end if;
  if g.kind = 'micro_concept' then
    if t ->> 'name' is null or t ->> 'statement' is null then raise exception 'A micro-concept needs a name and a statement.'; end if;
    if (t ->> 'type') is null or (t ->> 'type') not in ('base_skill', 'misconception', 'hidden_rule', 'question_pattern', 'shortcut', 'slip') then
      raise exception 'Unknown micro-concept type "%".', t ->> 'type';
    end if;
  elsif t ->> 'scenario' is null or t ->> 'quick_way' is null or t ->> 'rule' is null then
    raise exception 'A speed trap needs a scenario, a quick way and a rule.';
  end if;

  -- an accepted group: the row it created follows the edit. A rejected group never reaches these branches: its edits stay
  -- on the group (a micro-concept or speed trap retired by Reject is not touched) and are used by Accept after all.
  if g.status = 'accepted' and g.kind = 'micro_concept' and d ?| row_keys then
    select * into m from cms.cms_micro_concepts where micro_id = g.result_micro_id for update;
    if m.status = 'retired' then raise exception '% is retired: it can''t be edited here.', m.micro_id; end if;
    if t ->> 'type' = 'base_skill' and m.type <> 'base_skill' then
      select micro_id into base from cms.cms_micro_concepts
       where concept_id = m.concept_id and type = 'base_skill' and status <> 'retired' and micro_id <> m.micro_id limit 1;
      if base is not null then raise exception 'Concept % already has a base skill (%).', m.concept_id, base using errcode = '23505'; end if;
    end if;
    update cms.cms_micro_concepts set name = t ->> 'name', type = t ->> 'type', statement = t ->> 'statement', updated_at = now()
     where micro_id = m.micro_id;
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('catalogue', 'cms_micro_concepts', m.micro_id, 'edit_catalogue', coalesce(v_note, 'edited from discovery group ' || g.group_id),
              (select coalesce(jsonb_object_agg(k, d -> k), '{}') from unnest(row_keys) k where d ? k)
                || jsonb_build_object('discovery', jsonb_build_object('run_id', g.run_id, 'group_pk', p_group, 'group_id', g.group_id)),
              uid, 'Sambit');
    written := m.micro_id;
  elsif g.status = 'accepted' and g.kind = 'speed_trap' and d ?| row_keys then
    select * into s from cms.cms_speed_traps where spt_id = g.result_spt_id for update;
    if s.status = 'retired' then raise exception '% is retired: it can''t be edited here.', s.spt_id; end if;
    update cms.cms_speed_traps
       set scenario = t ->> 'scenario', clue = t ->> 'clue', lengthy_way = t ->> 'lengthy_way', quick_way = t ->> 'quick_way',
           holds_when = t ->> 'holds_when', example = t ->> 'example', rule = t ->> 'rule', updated_at = now()
     where spt_id = s.spt_id;
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('catalogue', 'cms_speed_traps', s.spt_id, 'edit_catalogue', coalesce(v_note, 'edited from discovery group ' || g.group_id),
              (select coalesce(jsonb_object_agg(k, d -> k), '{}') from unnest(row_keys) k where d ? k)
                || jsonb_build_object('discovery', jsonb_build_object('run_id', g.run_id, 'group_pk', p_group, 'group_id', g.group_id)),
              uid, 'Sambit');
    written := s.spt_id;
  end if;

  update cms.cms_discovery_groups set review_edits = nullif(e -> 'review_edits', 'null'::jsonb) where group_pk = p_group;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
    values ('catalogue', 'cms_discovery_groups', g.run_id || ' · ' || g.concept_id || ' · ' || g.group_id, 'edit_catalogue', coalesce(v_note, 'edited'),
            jsonb_build_object('edits', d, 'status', g.status, 'kind', g.kind, 'group_pk', p_group, 'written_to', written), uid, 'Sambit');
  return jsonb_build_object('group', p_group, 'changed', true, 'status', g.status, 'edited', d, 'written_to', written);
end;
$$;
revoke execute on function cms.cms_edit_discovery_group(bigint, jsonb, text) from public;
grant execute on function cms.cms_edit_discovery_group(bigint, jsonb, text) to authenticated;
