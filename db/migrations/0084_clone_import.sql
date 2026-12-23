-- NCERT clone import (Sambit, 22 Dec 2026): a chapter file question may say clone_of: <MQ id>. Math only. Schema cms only.
-- Adds two columns and five functions, and replaces one view and one trigger function. No existing row changes; the last statement
-- recalculates the class levels once (expected: no change on real, which has no clones yet).
--
--  cms_clone_import(child, parent, by, import_id)   owner only; called by `npm run chapter -- import` for every question with
--          clone_of, after the question is written, in the same transaction:
--          1. cms_lineage_clone (0082, unchanged): parent, made_how ai_clone, the parent's origin and book citations, and the
--             twin group (the parent's, or TG-<parent> created for both); audited (origin_set, twin_group).
--          2. every mapping the parent has (one per run: the active one and the second opinion) is copied for the clone, in the
--             same run, with the same decision, confidence, reason and review status; the clone's copy is active where the
--             parent's is. flags get "copied_from_parent"; copied_from names the parent's mapping.
--          3. every live link of those mappings is copied (role, rating, position, target: an MCR, a discovery group, pending
--             ones included, or a mapping proposal). The link's state is worked out again for the clone by
--             cms_mapping_link_state (0081): a link to a pending group stays STAGED and resolves with the parent's links when
--             the group is accepted (the 0081 resolution trigger covers every live link to the group).
--          4. the parent's hand links (cms_question_micro_concepts) are copied too.
--          One audit row (mapping_load, "copied from parent …"). A clone that already has a mapping in a run keeps it.
--  cms_question_mappings.copied_from   the parent mapping a clone's mapping was copied from (null for model / reviewer mappings).
--  cms_question_mappings.copied_active the clone mapping's active flag as the import / re-sync last set it: a clone whose active
--          flags differ from it had its active mapping chosen on the clone, so a re-sync leaves the clone's active mapping alone.
--
--  Re-sync (Sambit, 22 Dec 2026: copy once, plus a command to re-sync, which must not overwrite decisions made on a clone):
--  cms_clone_sync_plan(clones | null)   read-only (owner and cms_reader): one row per change a re-sync would make, and one 'kept'
--          row per difference it leaves alone because it was decided on the clone. Compares every live clone with its parent:
--            add_mapping    the parent has a mapping in a run the clone has none in
--            mapping_fields decision / concept / confidence / reason / review status / flags differ from the parent's mapping
--            links          the live links (role, rating, order, target) differ
--            active         the parent's active run differs from the clone's
--            hand_add / hand_update   a parent hand link missing on the clone / a copied, unreviewed hand link that differs
--          Decided on the clone (never overwritten, listed as 'kept'):
--            - a mapping reviewed or edited on the clone (audit mapping_review / mapping_edit on "<run> · <clone>")
--            - the active mapping, when any mapping of the clone was reviewed or edited, the clone has a mapping of its own
--              (not copied) that is active, or a copied mapping's active flag differs from copied_active
--            - the whole clone, when a review flag was decided on it (audit mapping_flag on the clone)
--            - a hand link reviewed on the clone, or not copied from the parent
--          A clone's own mapping in a run (not copied) is never compared. Nothing is ever removed except a copied mapping's
--          live links when they are replaced by the parent's (marked removed, never deleted).
--  cms_clone_resync(clones | null, by)  owner only: applies exactly the plan's change rows; one audit row per clone changed
--          (mapping_load, "synced from parent …") listing the changes and the ids of the links it replaced (removed_links).
--  Audit (db:verify 0081): a copied mapping carries its parent's review status; it is accounted for by the clone's import /
--          re-sync row (mapping_load), not by a mapping_review row, which would say it was decided on the clone.
--  Class levels (0082/0083): a clone is NOT counted (cms_micro_level_links leaves out questions with a parent): the levels say
--          where the BOOKS teach a micro-concept, and a clone carries its parent's book citation without adding book evidence.
--          Clones still get a same-shape key. The 0083 question trigger also marks a change of parent.

alter table cms.cms_question_mappings add column copied_from bigint references cms.cms_question_mappings (mapping_id);
alter table cms.cms_question_mappings add column copied_active boolean;

-- ---------------------------------------------------------------- internal: copy one parent mapping (and its live links) to a clone
create function cms.cms_clone_copy_mapping(p_child text, p_from bigint, p_active boolean, p_note text)
  returns jsonb language plpgsql set search_path = ''
as $$
declare
  m record; l record; s record; v int; nm bigint;
  n_links int := 0; n_staged int := 0; n_resolved int := 0; n_review int := 0; n_merged int;
begin
  select qm.*, r.run_label into m from cms.cms_question_mappings qm join cms.cms_mapping_runs r on r.run_id = qm.run_id where qm.mapping_id = p_from;
  select current_version into v from cms.cms_questions where question_id = p_child;
  insert into cms.cms_question_mappings (run_id, question_id, question_version, batch_group, original_concept_id, decision, move_kind, via_dedupe,
                                         new_concept_id, confidence, reason, tentative, is_active, review_status, reviewed_by, reviewed_at, review_note,
                                         flags, copied_from, copied_active)
    values (m.run_id, p_child, v, m.batch_group, m.original_concept_id, m.decision, m.move_kind, m.via_dedupe, m.new_concept_id, m.confidence,
            m.reason, m.tentative, p_active, m.review_status, m.reviewed_by, m.reviewed_at,
            p_note || case when m.review_status <> 'to_review' then ' (its review: ' || m.review_status || ')' else '' end
              || coalesce(' · ' || nullif(btrim(m.review_note), ''), ''),
            (select coalesce(jsonb_agg(distinct x), '[]') from jsonb_array_elements(m.flags || '["copied_from_parent"]'::jsonb) x), m.mapping_id, p_active)
    returning mapping_id into nm;
  for l in select * from cms.cms_question_mapping_links where mapping_id = m.mapping_id and removed_at is null order by position loop
    select * into s from cms.cms_mapping_link_state(l.target_kind, l.micro_id, l.group_pk, l.discovery_key, l.key_hash, l.proposal_pk, p_child, v);
    insert into cms.cms_question_mapping_links (mapping_id, role, association, position, target_kind, micro_id, discovery_key, key_hash, group_pk,
                                                proposal_pk, target_batch_group, resolved_micro_id, resolved_via, state, state_reason, source)
      values (nm, l.role, l.association, l.position, l.target_kind, l.micro_id, l.discovery_key, l.key_hash, l.group_pk,
              l.proposal_pk, l.target_batch_group, s.resolved_micro_id, s.via, s.state, s.reason, l.source);
    n_links := n_links + 1;
    if s.state = 'staged' then n_staged := n_staged + 1; elsif s.state = 'resolved' then n_resolved := n_resolved + 1; else n_review := n_review + 1; end if;
  end loop;
  n_merged := cms.cms_mapping_merge_duplicates(array[nm], p_note, 'clone copy');
  return jsonb_build_object('mapping_id', nm, 'run', m.run_label, 'links', n_links, 'staged', n_staged, 'resolved', n_resolved, 'review', n_review, 'merged', n_merged);
end;
$$;
revoke execute on function cms.cms_clone_copy_mapping(text, bigint, boolean, text) from public, anon, authenticated, cms_reader, cms_gen_writer;

-- ---------------------------------------------------------------- import: lineage + copy every parent mapping and hand link
create function cms.cms_clone_import(p_child text, p_parent text, p_by text, p_import bigint default null)
  returns jsonb language plpgsql set search_path = ''
as $$
declare
  lin jsonb; m record; r jsonb; act boolean;
  n_map int := 0; n_links int := 0; n_staged int := 0; n_resolved int := 0; n_review int := 0; n_hand int := 0; n_merged int := 0;
  runs text[] := '{}';
begin
  lin := cms.cms_lineage_clone(p_child, p_parent, coalesce(p_by, 'clone import'));   -- refuses a non-Math parent or child
  for m in select qm.mapping_id, qm.run_id, qm.is_active from cms.cms_question_mappings qm
            where qm.question_id = p_parent order by qm.is_active desc, qm.run_id loop
    continue when exists (select 1 from cms.cms_question_mappings x where x.run_id = m.run_id and x.question_id = p_child);
    act := m.is_active and not exists (select 1 from cms.cms_question_mappings x where x.question_id = p_child and x.is_active);
    r := cms.cms_clone_copy_mapping(p_child, m.mapping_id, act, 'copied from parent ' || p_parent);
    n_map := n_map + 1; runs := runs || (r ->> 'run');
    n_links := n_links + (r ->> 'links')::int; n_staged := n_staged + (r ->> 'staged')::int; n_resolved := n_resolved + (r ->> 'resolved')::int;
    n_review := n_review + (r ->> 'review')::int; n_merged := n_merged + (r ->> 'merged')::int;
  end loop;
  with h as (
    insert into cms.cms_question_micro_concepts (question_id, micro_id, role, confidence, source, note)
    select p_child, h.micro_id, h.role, h.confidence, h.source, 'copied from parent ' || p_parent
      from cms.cms_question_micro_concepts h where h.question_id = p_parent
    on conflict do nothing returning 1)
  select count(*) into n_hand from h;
  if n_map + n_hand > 0 then
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label, import_id)
      values ('mapping', 'cms_question_mappings', p_child, 'mapping_load', 'copied from parent ' || p_parent || ' (clone import)',
              jsonb_build_object('parent', p_parent, 'runs', to_jsonb(runs), 'mappings', n_map, 'links', n_links, 'staged', n_staged, 'resolved', n_resolved,
                                 'review', n_review, 'merged', n_merged, 'hand_links', n_hand),
              cms.cms_current_uid(), coalesce(p_by, 'clone import'), p_import);
  end if;
  return lin || jsonb_build_object('mappings', n_map, 'links', n_links, 'staged', n_staged, 'resolved', n_resolved, 'review', n_review,
                                   'merged', n_merged, 'hand_links', n_hand);
end;
$$;
revoke execute on function cms.cms_clone_import(text, text, text, bigint) from public, anon, authenticated, cms_reader, cms_gen_writer;

-- ---------------------------------------------------------------- re-sync: the plan (read-only)
create function cms.cms_clone_links_sig(p_mapping bigint) returns text language sql stable set search_path = ''
as $$
  select coalesce(string_agg(l.role || ' ' || coalesce(l.micro_id, l.discovery_key, 'proposal ' || l.proposal_pk) || ' ' || l.association, ', ' order by l.position), '(none)')
    from cms.cms_question_mapping_links l where l.mapping_id = p_mapping and l.removed_at is null
$$;
revoke execute on function cms.cms_clone_links_sig(bigint) from public, anon, authenticated, cms_gen_writer;
grant execute on function cms.cms_clone_links_sig(bigint) to cms_reader;

create function cms.cms_clone_sync_plan(p_clones text[] default null)
  returns table (clone_id text, parent_id text, run_label text, change text, detail text)
  language plpgsql stable set search_path = ''
as $$
declare
  c record; pm record; cm record; h record;
  decided text[]; touched boolean; want text; have text; diffs text[];
begin
  for c in select q.question_id, q.parent_question_id from cms.cms_questions q
            where q.parent_question_id is not null and q.subject = 'math' and q.retired_at is null
              and (p_clones is null or q.question_id = any (p_clones)) order by q.question_id loop
    clone_id := c.question_id; parent_id := c.parent_question_id;
    if exists (select 1 from cms.cms_reviews r where r.target_id = c.question_id and r.action = 'mapping_flag') then
      run_label := null; change := 'kept'; detail := 'review flag decided for this clone: left as it is'; return next;
      continue;
    end if;
    decided := array(select x.run_label from cms.cms_question_mappings x2 join cms.cms_mapping_runs x on x.run_id = x2.run_id
                      where x2.question_id = c.question_id
                        and exists (select 1 from cms.cms_reviews r where r.target_id = x.run_label || ' · ' || c.question_id
                                                                     and r.action in ('mapping_review', 'mapping_edit')));
    for pm in select qm.*, r.run_label as run from cms.cms_question_mappings qm join cms.cms_mapping_runs r on r.run_id = qm.run_id
               where qm.question_id = c.parent_question_id order by qm.run_id loop
      run_label := pm.run;
      select * into cm from cms.cms_question_mappings x where x.question_id = c.question_id and x.run_id = pm.run_id;
      if not found then
        change := 'add_mapping'; detail := cms.cms_clone_links_sig(pm.mapping_id); return next; continue;
      end if;
      continue when cm.copied_from is null;                                     -- the clone's own mapping in this run
      diffs := array_remove(array[
        case when (cm.decision, cm.move_kind, cm.via_dedupe, cm.original_concept_id, cm.new_concept_id, cm.batch_group)
                  is distinct from (pm.decision, pm.move_kind, pm.via_dedupe, pm.original_concept_id, pm.new_concept_id, pm.batch_group)
             then 'decision ' || cm.decision || coalesce(' ' || cm.new_concept_id, '') || ' → ' || pm.decision || coalesce(' ' || pm.new_concept_id, '') end,
        case when (cm.confidence, cm.reason, cm.tentative) is distinct from (pm.confidence, pm.reason, pm.tentative)
             then 'confidence / reason ' || cm.confidence || ' → ' || pm.confidence end,
        case when (cm.review_status, cm.reviewed_by, cm.reviewed_at) is distinct from (pm.review_status, pm.reviewed_by, pm.reviewed_at)
             then 'review ' || cm.review_status || ' → ' || pm.review_status end,
        case when (select coalesce(array_agg(distinct x order by x), '{}') from jsonb_array_elements_text(cm.flags) x where x <> 'copied_from_parent')
                  is distinct from (select coalesce(array_agg(distinct x order by x), '{}') from jsonb_array_elements_text(pm.flags) x where x <> 'copied_from_parent')
             then 'flags ' || cm.flags::text || ' → ' || pm.flags::text end], null);
      if pm.run = any (decided) then
        if cardinality(diffs) > 0 or cms.cms_clone_links_sig(cm.mapping_id) <> cms.cms_clone_links_sig(pm.mapping_id) then
          change := 'kept'; detail := 'reviewed or edited for this clone; differs from its parent'; return next;
        end if;
        continue;
      end if;
      if cardinality(diffs) > 0 then change := 'mapping_fields'; detail := array_to_string(diffs, '; '); return next; end if;
      if cms.cms_clone_links_sig(cm.mapping_id) <> cms.cms_clone_links_sig(pm.mapping_id) then
        change := 'links'; detail := cms.cms_clone_links_sig(cm.mapping_id) || ' → ' || cms.cms_clone_links_sig(pm.mapping_id); return next;
      end if;
    end loop;
    -- the active mapping
    select r.run_label into want from cms.cms_question_mappings x join cms.cms_mapping_runs r on r.run_id = x.run_id where x.question_id = c.parent_question_id and x.is_active;
    if not found then want := null; end if;
    select r.run_label into have from cms.cms_question_mappings x join cms.cms_mapping_runs r on r.run_id = x.run_id where x.question_id = c.question_id and x.is_active;
    if not found then have := null; end if;
    if want is distinct from have then
      run_label := want;
      touched := cardinality(decided) > 0
                 or exists (select 1 from cms.cms_question_mappings x where x.question_id = c.question_id
                             and ((x.copied_from is null and x.is_active) or (x.copied_from is not null and x.is_active is distinct from coalesce(x.copied_active, false))))
                 or exists (select 1 from cms.cms_question_mappings x join cms.cms_mapping_runs r on r.run_id = x.run_id
                             where x.question_id = c.question_id and r.run_label = want and x.copied_from is null);
      change := case when touched then 'kept' else 'active' end;
      detail := case when touched then 'active mapping chosen for this clone (' || coalesce(have, 'none') || '); the parent''s is ' || coalesce(want, 'none')
                     else coalesce(have, 'none') || ' → ' || coalesce(want, 'none') end;
      return next;
    end if;
    -- hand links
    for h in select p.micro_id, p.role, p.confidence, p.source, ch.question_id as has, ch.role as c_role, ch.confidence as c_conf, ch.reviewed, ch.note
               from cms.cms_question_micro_concepts p
               left join cms.cms_question_micro_concepts ch on ch.question_id = c.question_id and ch.micro_id = p.micro_id
              where p.question_id = c.parent_question_id order by p.micro_id loop
      run_label := null;
      if h.has is null then change := 'hand_add'; detail := h.micro_id || ' ' || h.role; return next;
      elsif (h.c_role, h.c_conf) is distinct from (h.role, h.confidence) then
        if not h.reviewed and coalesce(h.note, '') like 'copied from parent %' then
          change := 'hand_update'; detail := h.micro_id || ' ' || h.c_role || ' → ' || h.role;
        else
          change := 'kept'; detail := 'hand link ' || h.micro_id || ' reviewed or set for this clone';
        end if;
        return next;
      end if;
    end loop;
  end loop;
end;
$$;
revoke execute on function cms.cms_clone_sync_plan(text[]) from public, anon, authenticated, cms_gen_writer;
grant execute on function cms.cms_clone_sync_plan(text[]) to cms_reader;

-- ---------------------------------------------------------------- re-sync: apply the plan (owner only)
create function cms.cms_clone_resync(p_clones text[] default null, p_by text default 'clone resync')
  returns jsonb language plpgsql set search_path = ''
as $$
declare
  plan jsonb; c record; ch jsonb; pm record; cm record; r jsonb; v int; gone bigint[];
  v_by uuid := coalesce(cms.cms_current_uid(), (select (value #>> '{}')::uuid from cms.cms_config where key = 'admin_user_id'),
                        '00000000-0000-0000-0000-000000000000'::uuid);
  n_clones int := 0; n_add int := 0; n_fields int := 0; n_links int := 0; n_active int := 0; n_hand int := 0; n_kept int := 0;
begin
  select coalesce(jsonb_agg(to_jsonb(p)), '[]') into plan from cms.cms_clone_sync_plan(p_clones) p;
  select count(*) into n_kept from jsonb_array_elements(plan) x where x ->> 'change' = 'kept';
  for c in select distinct x ->> 'clone_id' as clone_id, x ->> 'parent_id' as parent_id from jsonb_array_elements(plan) x
            where x ->> 'change' <> 'kept' order by 1 loop
    n_clones := n_clones + 1;
    select current_version into v from cms.cms_questions where question_id = c.clone_id;
    gone := '{}';
    for ch in select x from jsonb_array_elements(plan) x where x ->> 'clone_id' = c.clone_id and x ->> 'change' <> 'kept'
               order by array_position(array['add_mapping', 'mapping_fields', 'links', 'hand_add', 'hand_update', 'active'], x ->> 'change') loop
      if ch ->> 'change' in ('add_mapping', 'mapping_fields', 'links') then
        select qm.* into pm from cms.cms_question_mappings qm join cms.cms_mapping_runs rr on rr.run_id = qm.run_id
         where qm.question_id = c.parent_id and rr.run_label = ch ->> 'run_label';
        select qm.* into cm from cms.cms_question_mappings qm where qm.question_id = c.clone_id and qm.run_id = pm.run_id;
      end if;
      case ch ->> 'change'
        when 'add_mapping' then
          r := cms.cms_clone_copy_mapping(c.clone_id, pm.mapping_id, false, 'synced from parent ' || c.parent_id);
          n_add := n_add + 1;
        when 'mapping_fields' then
          update cms.cms_question_mappings
             set decision = pm.decision, move_kind = pm.move_kind, via_dedupe = pm.via_dedupe, original_concept_id = pm.original_concept_id,
                 new_concept_id = pm.new_concept_id, batch_group = pm.batch_group, confidence = pm.confidence, reason = pm.reason, tentative = pm.tentative,
                 review_status = pm.review_status, reviewed_by = pm.reviewed_by, reviewed_at = pm.reviewed_at,
                 review_note = 'synced from parent ' || c.parent_id || case when pm.review_status <> 'to_review' then ' (its review: ' || pm.review_status || ')' else '' end
                               || coalesce(' · ' || nullif(btrim(pm.review_note), ''), ''),
                 flags = (select coalesce(jsonb_agg(distinct x), '[]') from jsonb_array_elements(pm.flags || '["copied_from_parent"]'::jsonb) x),
                 copied_from = pm.mapping_id
           where mapping_id = cm.mapping_id;
          n_fields := n_fields + 1;
        when 'links' then
          with x as (update cms.cms_question_mapping_links set removed_at = now(), removed_by = v_by where mapping_id = cm.mapping_id and removed_at is null returning link_id)
          select gone || coalesce(array_agg(link_id), '{}') into gone from x;
          insert into cms.cms_question_mapping_links (mapping_id, role, association, position, target_kind, micro_id, discovery_key, key_hash, group_pk,
                                                      proposal_pk, target_batch_group, resolved_micro_id, resolved_via, state, state_reason, source)
            select cm.mapping_id, l.role, l.association, l.position, l.target_kind, l.micro_id, l.discovery_key, l.key_hash, l.group_pk,
                   l.proposal_pk, l.target_batch_group, s.resolved_micro_id, s.via, s.state, s.reason, l.source
              from cms.cms_question_mapping_links l
              cross join lateral cms.cms_mapping_link_state(l.target_kind, l.micro_id, l.group_pk, l.discovery_key, l.key_hash, l.proposal_pk, c.clone_id, v) s
             where l.mapping_id = pm.mapping_id and l.removed_at is null order by l.position;
          perform cms.cms_mapping_merge_duplicates(array[cm.mapping_id], 'synced from parent ' || c.parent_id, coalesce(p_by, 'clone resync'));
          n_links := n_links + 1;
        when 'hand_add' then
          insert into cms.cms_question_micro_concepts (question_id, micro_id, role, confidence, source, note)
          select c.clone_id, h.micro_id, h.role, h.confidence, h.source, 'copied from parent ' || c.parent_id
            from cms.cms_question_micro_concepts h where h.question_id = c.parent_id and h.micro_id = split_part(ch ->> 'detail', ' ', 1)
          on conflict do nothing;
          n_hand := n_hand + 1;
        when 'hand_update' then
          update cms.cms_question_micro_concepts k set role = h.role, confidence = h.confidence, updated_at = now()
            from cms.cms_question_micro_concepts h
           where h.question_id = c.parent_id and h.micro_id = split_part(ch ->> 'detail', ' ', 1) and k.question_id = c.clone_id and k.micro_id = h.micro_id;
          n_hand := n_hand + 1;
        when 'active' then
          update cms.cms_question_mappings set is_active = false where question_id = c.clone_id and is_active;
          update cms.cms_question_mappings x set is_active = true from cms.cms_mapping_runs rr
           where rr.run_id = x.run_id and x.question_id = c.clone_id and rr.run_label = ch ->> 'run_label';
          update cms.cms_question_mappings set copied_active = is_active where question_id = c.clone_id and copied_from is not null;
          n_active := n_active + 1;
      end case;
    end loop;
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('mapping', 'cms_question_mappings', c.clone_id, 'mapping_load', 'synced from parent ' || c.parent_id || ' (clone resync)',
              jsonb_build_object('parent', c.parent_id, 'removed_links', to_jsonb(gone),
                                 'changes', (select jsonb_agg(jsonb_build_object('change', x ->> 'change', 'run', x ->> 'run_label', 'detail', x ->> 'detail'))
                                               from jsonb_array_elements(plan) x where x ->> 'clone_id' = c.clone_id)),
              cms.cms_current_uid(), coalesce(p_by, 'clone resync'));
  end loop;
  return jsonb_build_object('clones_changed', n_clones, 'mappings_added', n_add, 'mappings_updated', n_fields, 'links_replaced', n_links,
                            'active_switched', n_active, 'hand_links', n_hand, 'kept', n_kept);
end;
$$;
revoke execute on function cms.cms_clone_resync(text[], text) from public, anon, authenticated, cms_reader, cms_gen_writer;

-- ---------------------------------------------------------------- class levels: clones are not book evidence
create or replace view cms.cms_micro_level_links with (security_invoker = true) as
select u.key, b.cls as class, i.question_id, q.origin, i.role, i.association, i.source,
       (i.role = 'primary' or i.association in ('high', 'medium')) as strong
  from cms.cms_question_micro_idents i
  join cms.cms_micro_level_universe u on u.key = i.key
  join cms.cms_questions q on q.question_id = i.question_id and q.subject = 'math' and q.bank = 'production' and q.retired_at is null
                           and q.origin in ('ncert', 'dav') and q.parent_question_id is null
  cross join lateral (select distinct (c ->> 'class')::int as cls from jsonb_array_elements(q.book_citations) c
                       where c ->> 'publisher' in ('NCERT', 'DAV') and c ? 'class') b;

create or replace function cms.cms_levels_touch_questions() returns trigger language plpgsql set search_path = ''
as $$
declare ids text[];
begin
  ids := array(select n.question_id from new_rows n join old_rows o on o.question_id = n.question_id
                where (n.subject = 'math' or o.subject = 'math')
                  and (n.retired_at, n.bank, n.current_version, n.origin, n.book_citations, n.parent_question_id)
                      is distinct from (o.retired_at, o.bank, o.current_version, o.origin, o.book_citations, o.parent_question_id));
  if cardinality(ids) > 0 then perform cms.cms_levels_mark_questions(ids); end if;
  return null;
end;
$$;

-- ---------------------------------------------------------------- recalculate once (no clones on real yet: expected no change)
update cms.cms_levels_state set recalc_at = now(), last_result = cms.cms_levels_recalc() where id = 1;
