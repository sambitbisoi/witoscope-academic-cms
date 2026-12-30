-- Math micro-concept clean-up (Sambit, 30 Dec 2026; decisions in CMS-reports/2026-12-26-thickness/micro-cleanup/cleanup-actions.json).
-- Schema cms only; adds two functions. No table, view, CHECK, existing function or row changes.
--
-- The existing actions cover the rest of the clean-up unchanged: retire a group (cms_reject_discovery_group) or an MCR
-- (cms_set_micro_concept_status 'retired'), reword a group (cms_edit_discovery_group), set a class level (cms_set_class_level),
-- set a question's level (npm run import:updates, question_levels.csv). Two things had no action, so they are added here:
--
--  cms_micro_merge(from, into, note, by)   Move every live question link of micro-concept `from` to `into` (a key as in
--           cms_micro_level_universe: an MCR id or G<group_pk>). Both must be Math; `into` must be live (in the universe).
--           * Mapping links, in EVERY run (active and inactive): a live link whose identity (as cms_question_micro_idents
--             resolves it: the resolved MCR, the MCR named, the MCR a group became or is recorded equal to, else the group)
--             is `from` is marked removed (never deleted) and a link to `into` takes its place: same role, rating and position,
--             source 'reviewer', state from cms_mapping_link_state (unchanged rules). When the mapping already links `into`,
--             the stronger of the two stays (primary over secondary, then the higher rating) with the higher rating of the two;
--             the other is marked removed. One audit row per mapping changed (action mapping_edit, links before → after), as
--             the Mapping tab's Edit writes, so db:verify's "every removed link audited" holds. The mapping's review status
--             is not changed (this is not a review).
--           * Hand links (cms_question_micro_concepts, MCR → MCR only): the row is re-pointed to `into` (same role and
--             rating), one audit row each. When the question already has a hand link to `into`, the row is left as it is
--             (nothing is deleted) and listed in the result as kept.
--           * Catalogue misconception links of an MCR: `into` gets the same links (add-only; the old rows stay).
--           Retiring `from` is a separate call to the existing action, after this one, in the same transaction.
--           Idempotent: with nothing left on `from` it changes nothing. Owner only (the clean-up script, as cms_owner).
--  cms_micro_rename(micro_id, name, note, by)   New title of an MCR that no accepted discovery group owns (an MCR an accepted
--           group created is renamed through cms_edit_discovery_group, which keeps both in step). Audited before → after.
--           Owner only.

create function cms.cms_micro_merge(p_from text, p_into text, p_note text, p_by text default null)
  returns jsonb
  language plpgsql
  set search_path = ''
as $$
declare
  v_by text := coalesce(nullif(btrim(p_by), ''), 'micro clean-up');
  v_note text := coalesce(nullif(btrim(p_note), ''), format('merged %s into %s', p_from, p_into));
  v_uid uuid := cms.cms_current_uid();
  v_rm uuid := coalesce(cms.cms_current_uid(), (select (value #>> '{}')::uuid from cms.cms_config where key = 'admin_user_id'),
                        '00000000-0000-0000-0000-000000000000'::uuid);
  f_subject text;
  i_univ cms.cms_micro_level_universe;
  t cms.cms_mapping_targets;
  v_kind text; v_micro text; v_group bigint; v_key text; v_hash text; v_bg smallint;
  mp record; lnk record; exl record; s record;
  before jsonb; after jsonb;
  keep_from boolean; v_assoc text;
  n_maps int := 0; n_moved int := 0; n_dropped int := 0; n_into_dropped int := 0; n_review int := 0;
  n_hand int := 0; hand_kept jsonb := '[]'; n_mis int := 0; n_left int;
  h record;
begin
  if p_from is null or p_into is null or p_from = p_into then raise exception 'Give two different micro-concepts (from %, into %).', p_from, p_into; end if;
  -- from: an MCR or a micro-concept discovery group, Math (any status: a re-run finds it already retired)
  if p_from ~ '^MCR-[0-9]+$' then
    select c.subject into f_subject from cms.cms_micro_concepts m join cms.cms_concepts c on c.concept_id = m.concept_id where m.micro_id = p_from;
  elsif p_from ~ '^G[0-9]+$' then
    select c.subject into f_subject from cms.cms_discovery_groups g join cms.cms_concepts c on c.concept_id = g.concept_id
     where g.group_pk = substr(p_from, 2)::bigint and g.kind = 'micro_concept';
  end if;
  if f_subject is null then raise exception 'Micro-concept % does not exist.', p_from; end if;
  if f_subject <> 'math' then raise exception '% is not Math.', p_from; end if;
  -- into: live (a Math MCR not retired, or a pending group of a live run not recorded equal to an MCR)
  select * into i_univ from cms.cms_micro_level_universe u where u.key = p_into;
  if not found then raise exception '% is not a live Math micro-concept (retired, decided, or recorded equal to an MCR).', p_into; end if;
  if i_univ.kind = 'micro' then
    select * into t from cms.cms_mapping_targets x where x.target_kind = 'micro' and x.key = p_into;
    v_kind := 'micro'; v_micro := p_into; v_group := null; v_key := null; v_hash := t.text_hash;
  else
    select * into t from cms.cms_mapping_targets x where x.target_kind = 'discovery_group' and x.group_pk = i_univ.group_pk;
    v_kind := 'discovery_group'; v_micro := null; v_group := i_univ.group_pk; v_key := t.key; v_hash := t.text_hash;
  end if;
  select k.target_batch_group into v_bg from cms.cms_question_mapping_links k
   where k.target_batch_group is not null and (k.micro_id = v_micro or k.group_pk = v_group) limit 1;

  -- ---------------------------------------------------------------- mapping links, every run
  for mp in
    with lk as (
      select l.link_id, l.mapping_id,
             coalesce(l.resolved_micro_id, l.micro_id, case when g.status in ('accepted', 'accepted_existing') then g.result_micro_id end,
                      case when g.status = 'pending' then g.existing_match_micro_id end, case when g.group_pk is not null then 'G' || g.group_pk end,
                      'P' || l.proposal_pk) as k
        from cms.cms_question_mapping_links l
        left join cms.cms_mapping_proposals pr on pr.proposal_pk = l.proposal_pk
        left join cms.cms_discovery_groups g on g.group_pk = coalesce(l.group_pk, pr.group_pk)
       where l.removed_at is null)
    select m.mapping_id, m.question_id, m.question_version, r.run_label
      from cms.cms_question_mappings m join cms.cms_mapping_runs r on r.run_id = m.run_id
     where m.mapping_id in (select lk.mapping_id from lk where lk.k = p_from)
     order by m.mapping_id
     for update of m
  loop
    select coalesce(jsonb_agg(jsonb_build_object('role', role, 'association', association, 'target', coalesce(micro_id, discovery_key, 'proposal ' || proposal_pk)) order by position), '[]')
      into before from cms.cms_question_mapping_links where mapping_id = mp.mapping_id and removed_at is null;
    -- the links of this mapping that are `from`, strongest first
    for lnk in
      select x.* from (
        select k.*, coalesce(k.resolved_micro_id, k.micro_id, case when g.status in ('accepted', 'accepted_existing') then g.result_micro_id end,
                             case when g.status = 'pending' then g.existing_match_micro_id end, case when g.group_pk is not null then 'G' || g.group_pk end,
                             'P' || k.proposal_pk) as ident
          from cms.cms_question_mapping_links k
          left join cms.cms_mapping_proposals pr on pr.proposal_pk = k.proposal_pk
          left join cms.cms_discovery_groups g on g.group_pk = coalesce(k.group_pk, pr.group_pk)
         where k.mapping_id = mp.mapping_id and k.removed_at is null) x
       where x.ident = p_from
       order by (x.role = 'primary') desc, case x.association when 'high' then 0 when 'medium' then 1 else 2 end, x.position
    loop
      -- a live link of the same mapping that already is `into`
      select y.* into exl from (
        select k.*, coalesce(k.resolved_micro_id, k.micro_id, case when g.status in ('accepted', 'accepted_existing') then g.result_micro_id end,
                             case when g.status = 'pending' then g.existing_match_micro_id end, case when g.group_pk is not null then 'G' || g.group_pk end,
                             'P' || k.proposal_pk) as ident
          from cms.cms_question_mapping_links k
          left join cms.cms_mapping_proposals pr on pr.proposal_pk = k.proposal_pk
          left join cms.cms_discovery_groups g on g.group_pk = coalesce(k.group_pk, pr.group_pk)
         where k.mapping_id = mp.mapping_id and k.removed_at is null) y
       where y.ident = p_into
       order by (y.role = 'primary') desc limit 1;
      if found then
        keep_from := (lnk.role = 'primary' and exl.role = 'secondary')
                     or (lnk.role = exl.role and case lnk.association when 'high' then 0 when 'medium' then 1 else 2 end
                                            < case exl.association when 'high' then 0 when 'medium' then 1 else 2 end);
        if not keep_from then
          update cms.cms_question_mapping_links set removed_at = now(), removed_by = v_rm where link_id = lnk.link_id;
          n_dropped := n_dropped + 1;
          continue;
        end if;
        update cms.cms_question_mapping_links set removed_at = now(), removed_by = v_rm where link_id = exl.link_id;
        n_into_dropped := n_into_dropped + 1;
        v_assoc := case when 'high' in (lnk.association, exl.association) then 'high' when 'medium' in (lnk.association, exl.association) then 'medium' else 'low' end;
      else
        v_assoc := lnk.association;
      end if;
      update cms.cms_question_mapping_links set removed_at = now(), removed_by = v_rm where link_id = lnk.link_id;
      select * into s from cms.cms_mapping_link_state(v_kind, v_micro, v_group, v_key, v_hash, null, mp.question_id, mp.question_version);
      insert into cms.cms_question_mapping_links (mapping_id, role, association, position, target_kind, micro_id, discovery_key, key_hash, group_pk, proposal_pk,
                                                  target_batch_group, resolved_micro_id, resolved_via, state, state_reason, source)
        values (mp.mapping_id, lnk.role, v_assoc, lnk.position, v_kind, v_micro, v_key, v_hash, v_group, null, v_bg,
                s.resolved_micro_id, s.via, s.state, s.reason, 'reviewer');
      n_moved := n_moved + 1;
      if s.state = 'review' then n_review := n_review + 1; end if;
    end loop;
    select coalesce(jsonb_agg(jsonb_build_object('role', role, 'association', association, 'target', coalesce(micro_id, discovery_key, 'proposal ' || proposal_pk), 'state', state)
                              order by position), '[]')
      into after from cms.cms_question_mapping_links where mapping_id = mp.mapping_id and removed_at is null;
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('mapping', 'cms_question_mapping_links', mp.run_label || ' · ' || mp.question_id, 'mapping_edit', v_note,
              jsonb_build_object('mapping_id', mp.mapping_id, 'merge', jsonb_build_object('from', p_from, 'into', p_into),
                                 'links', jsonb_build_object('before', before, 'after', after)),
              v_uid, v_by);
    n_maps := n_maps + 1;
  end loop;

  -- ---------------------------------------------------------------- hand links (MCR → MCR)
  for h in select * from cms.cms_question_micro_concepts where micro_id = p_from order by question_id for update loop
    if v_kind <> 'micro' then raise exception '% has hand links; they can only move to an MCR, not to %.', p_from, p_into; end if;
    if exists (select 1 from cms.cms_question_micro_concepts x where x.question_id = h.question_id and x.micro_id = p_into) then
      hand_kept := hand_kept || jsonb_build_object('question_id', h.question_id, 'role', h.role,
                                                   'into_role', (select x.role from cms.cms_question_micro_concepts x where x.question_id = h.question_id and x.micro_id = p_into));
      continue;
    end if;
    update cms.cms_question_micro_concepts set micro_id = p_into, updated_at = now() where question_id = h.question_id and micro_id = p_from;
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('catalogue', 'cms_question_micro_concepts', h.question_id, 'edit_catalogue', v_note,
              jsonb_build_object('micro_id', jsonb_build_object('before', p_from, 'after', p_into), 'role', h.role, 'confidence', h.confidence,
                                 'merge', jsonb_build_object('from', p_from, 'into', p_into)),
              v_uid, v_by);
    n_hand := n_hand + 1;
  end loop;

  -- ---------------------------------------------------------------- catalogue misconception links (add-only)
  if p_from like 'MCR-%' and v_kind = 'micro' then
    with ins as (
      insert into cms.cms_micro_concept_misconceptions (micro_id, misconception_id)
      select p_into, x.misconception_id from cms.cms_micro_concept_misconceptions x where x.micro_id = p_from
      on conflict do nothing
      returning misconception_id)
    select count(*) into n_mis from ins;
    if n_mis > 0 then
      insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
        values ('catalogue', 'cms_micro_concept_misconceptions', p_into, 'edit_catalogue', v_note,
                jsonb_build_object('added_from', p_from, 'misconceptions',
                                   (select jsonb_agg(x.misconception_id order by x.misconception_id) from cms.cms_micro_concept_misconceptions x where x.micro_id = p_from)),
                v_uid, v_by);
    end if;
  end if;

  -- nothing live may be left on `from`
  select count(*) into n_left from cms.cms_question_micro_idents i
   where i.key = p_from and (i.source = 'mapping' or not exists (select 1 from cms.cms_question_micro_concepts x where x.question_id = i.question_id and x.micro_id = p_into));
  if n_left > 0 then raise exception '% still has % live link(s) after the merge into %.', p_from, n_left, p_into; end if;

  if n_maps + n_hand + n_mis > 0 then
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('catalogue', case when p_from like 'MCR-%' then 'cms_micro_concepts' else 'cms_discovery_groups' end, p_from, 'edit_catalogue', v_note,
              jsonb_build_object('merge', jsonb_build_object('from', p_from, 'into', p_into), 'mappings', n_maps, 'links_moved', n_moved,
                                 'links_dropped_as_duplicate', n_dropped, 'into_links_replaced', n_into_dropped, 'hand_links_moved', n_hand,
                                 'hand_links_kept', hand_kept, 'misconception_links_added', n_mis),
              v_uid, v_by);
  end if;
  return jsonb_build_object('from', p_from, 'into', p_into, 'changed', n_maps + n_hand + n_mis > 0, 'mappings', n_maps, 'links_moved', n_moved,
                            'links_dropped_as_duplicate', n_dropped, 'into_links_replaced', n_into_dropped, 'new_links_in_review', n_review,
                            'hand_links_moved', n_hand, 'hand_links_kept', hand_kept, 'misconception_links_added', n_mis);
end;
$$;
revoke execute on function cms.cms_micro_merge(text, text, text, text) from public, anon, authenticated, cms_reader, cms_gen_writer;

create function cms.cms_micro_rename(p_micro_id text, p_name text, p_note text, p_by text default null)
  returns jsonb
  language plpgsql
  set search_path = ''
as $$
declare
  m cms.cms_micro_concepts;
  v_name text := nullif(btrim(p_name), '');
  g text;
begin
  if v_name is null then raise exception 'A micro-concept needs a name.'; end if;
  select * into m from cms.cms_micro_concepts where micro_id = p_micro_id for update;
  if not found then raise exception 'Micro-concept % does not exist.', p_micro_id; end if;
  if m.status = 'retired' then raise exception '% is retired.', p_micro_id; end if;
  select 'G' || group_pk into g from cms.cms_discovery_groups where result_micro_id = p_micro_id and status = 'accepted' limit 1;
  if g is not null then raise exception '% was created by discovery group %: rename it there (cms_edit_discovery_group).', p_micro_id, g; end if;
  if m.name = v_name then return jsonb_build_object('micro_id', p_micro_id, 'changed', false); end if;
  update cms.cms_micro_concepts set name = v_name, updated_at = now() where micro_id = p_micro_id;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
    values ('catalogue', 'cms_micro_concepts', p_micro_id, 'edit_catalogue', coalesce(nullif(btrim(p_note), ''), 'renamed'),
            jsonb_build_object('name', jsonb_build_object('before', m.name, 'after', v_name)),
            cms.cms_current_uid(), coalesce(nullif(btrim(p_by), ''), 'micro clean-up'));
  return jsonb_build_object('micro_id', p_micro_id, 'changed', true, 'before', m.name, 'after', v_name);
end;
$$;
revoke execute on function cms.cms_micro_rename(text, text, text, text) from public, anon, authenticated, cms_reader, cms_gen_writer;
