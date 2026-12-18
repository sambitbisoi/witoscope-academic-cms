-- Micro-concepts step 10 (Sambit, 18 Dec 2026): the record v2 TITLE (cms_discovery_groups.final.name, written by
-- record-prompt.md v2 on the Mac) is used as the micro-concept's name.
-- Schema cms only. Replaces one internal helper (same signature) and Accept-as-existing's 4-argument form (now a wrapper);
-- adds a 5-argument Accept-as-existing. No table, column, check or row changes.
--
--  cms_discovery_current(g, k)   name may now come from final (else chosen, as before); type still never does. So:
--     the screen, cms_discovery_apply_edits, cms_accept_discovery_group (the name of the micro-concept it creates or
--     restores) and cms_edit_discovery_group all use: Sambit's edited title, else final.name, else the merge's name.
--  cms_accept_discovery_group_existing(group, micro, note, statement, name)   NEW. As the 4-argument form of 0075, and
--     p_name not null and different replaces the existing micro-concept's name too; one audit row on the micro-concept
--     with name and/or statement before → after; the group's audit row and the result carry name_replaced.
--  cms_accept_discovery_group_existing(group, micro, note, statement)   now = the 5-argument form with p_name null (keep
--     the name). The 3-argument form (0072) calls it as before.
--  Nothing here creates a bank question or approves anything.

-- what the screen shows for one field: review_edits, else final, else chosen. CHANGED: name may come from final (record v2
-- writes a title); type never comes from final. A v1 record has no name, so v1 groups show what they showed before.
create or replace function cms.cms_discovery_current(g cms.cms_discovery_groups, k text)
  returns jsonb
  language sql
  immutable
  set search_path = ''
as $$
  select case
    when coalesce(g.review_edits, '{}') ? k then g.review_edits -> k
    when k = 'question' then g.question
    when k <> 'type' and coalesce(g.final, '{}') ? k and nullif(btrim(g.final ->> k), '') is not null then g.final -> k
    else g.chosen -> k end
$$;
revoke execute on function cms.cms_discovery_current(cms.cms_discovery_groups, text) from public;

-- ---------------------------------------------------------------- accept as existing, with the title
create function cms.cms_accept_discovery_group_existing(p_group bigint, p_micro_id text, p_note text, p_statement text, p_name text)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  g cms.cms_discovery_groups;
  m cms.cms_micro_concepts;
  v_micro text;
  v_note text := nullif(btrim(p_note), '');
  v_stmt text := nullif(btrim(p_statement), '');
  v_name text := nullif(btrim(p_name), '');
  replaced boolean := false;
  name_replaced boolean := false;
  diff jsonb := '{}';
begin
  if not cms.cms_is_admin(uid) then
    raise exception 'Only the CMS admin can review discovery groups.' using errcode = '42501';
  end if;
  select * into g from cms.cms_discovery_groups where group_pk = p_group for update;
  if not found then raise exception 'Discovery group % does not exist.', p_group; end if;
  if g.kind <> 'micro_concept' then raise exception 'Only micro-concept groups can be accepted as existing.'; end if;
  v_micro := coalesce(nullif(btrim(p_micro_id), ''), g.existing_match_micro_id);
  if v_micro is null then raise exception 'Say which existing micro-concept this group is.'; end if;
  if g.status = 'accepted_existing' and g.result_micro_id = v_micro and v_stmt is null and v_name is null then
    return jsonb_build_object('group', p_group, 'changed', false, 'micro_id', v_micro, 'status', g.status);
  end if;
  if g.status not in ('pending', 'rejected') then
    raise exception 'Group % of % is already decided (%). Reject it first.', g.group_id, g.concept_id, replace(g.status, '_', ' ');
  end if;
  select * into m from cms.cms_micro_concepts where micro_id = v_micro for update;
  if not found then raise exception 'Micro-concept % does not exist.', v_micro; end if;
  if m.concept_id <> g.concept_id then raise exception '% belongs to concept %, not %.', v_micro, m.concept_id, g.concept_id; end if;
  if m.status = 'retired' then raise exception '% is retired.', v_micro; end if;
  replaced := v_stmt is not null and v_stmt is distinct from m.statement;
  name_replaced := v_name is not null and v_name is distinct from m.name;
  if replaced then diff := diff || jsonb_build_object('statement', jsonb_build_object('before', m.statement, 'after', v_stmt)); end if;
  if name_replaced then diff := diff || jsonb_build_object('name', jsonb_build_object('before', m.name, 'after', v_name)); end if;
  if replaced or name_replaced then
    update cms.cms_micro_concepts
       set statement = case when replaced then v_stmt else statement end, name = case when name_replaced then v_name else name end, updated_at = now()
     where micro_id = v_micro;
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('catalogue', 'cms_micro_concepts', v_micro, 'edit_catalogue',
              coalesce(v_note, case when name_replaced and replaced then 'title and statement' when name_replaced then 'title' else 'statement' end
                               || ' replaced by the merged one of discovery group ' || g.group_id),
              diff || jsonb_build_object('discovery', jsonb_build_object('run_id', g.run_id, 'group_pk', p_group, 'group_id', g.group_id, 'decision', 'accept_existing_replace')),
              uid, 'Sambit');
  end if;
  update cms.cms_discovery_groups
     set status = 'accepted_existing', decided_by = uid, decided_at = now(), result_micro_id = v_micro, note = coalesce(v_note, note)
   where group_pk = p_group;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
    values ('catalogue', 'cms_discovery_groups', g.run_id || ' · ' || g.concept_id || ' · ' || g.group_id, 'edit_catalogue',
            coalesce(v_note, 'accepted as existing ' || v_micro),
            jsonb_build_object('status', jsonb_build_object('before', g.status, 'after', 'accepted_existing'), 'decision', 'accept_existing',
                               'micro_id', v_micro, 'suggested', g.existing_match_micro_id, 'group_pk', p_group, 'statement_replaced', replaced, 'name_replaced', name_replaced),
            uid, 'Sambit');
  return jsonb_build_object('group', p_group, 'changed', true, 'micro_id', v_micro, 'status', 'accepted_existing', 'statement_replaced', replaced, 'name_replaced', name_replaced);
end;
$$;
revoke execute on function cms.cms_accept_discovery_group_existing(bigint, text, text, text, text) from public;
grant execute on function cms.cms_accept_discovery_group_existing(bigint, text, text, text, text) to authenticated;

-- the 4-argument form (0075) = keep the name
create or replace function cms.cms_accept_discovery_group_existing(p_group bigint, p_micro_id text, p_note text, p_statement text)
  returns jsonb
  language sql
  security definer
  set search_path = ''
as $$
  select cms.cms_accept_discovery_group_existing(p_group, p_micro_id, p_note, p_statement, null::text)
$$;
