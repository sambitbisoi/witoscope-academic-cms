-- NCERT clone import (Sambit, 22 Dec 2026): a chapter file question may say clone_of: <MQ id>. Math only. Schema cms only.
-- Adds one column, one function, and replaces one view and one trigger function. No existing row changes; the last statement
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
--  Class levels (0082/0083): a clone is NOT counted (cms_micro_level_links leaves out questions with a parent): the levels say
--          where the BOOKS teach a micro-concept, and a clone carries its parent's book citation without adding book evidence.
--          Clones still get a same-shape key. The 0083 question trigger also marks a change of parent.

alter table cms.cms_question_mappings add column copied_from bigint references cms.cms_question_mappings (mapping_id);

create function cms.cms_clone_import(p_child text, p_parent text, p_by text, p_import bigint default null)
  returns jsonb language plpgsql set search_path = ''
as $$
declare
  lin jsonb; v int; m record; l record; s record; nm bigint; act boolean;
  n_map int := 0; n_links int := 0; n_staged int := 0; n_resolved int := 0; n_review int := 0; n_hand int := 0; n_merged int := 0;
  runs text[] := '{}';
begin
  lin := cms.cms_lineage_clone(p_child, p_parent, coalesce(p_by, 'clone import'));   -- refuses a non-Math parent or child
  select current_version into v from cms.cms_questions where question_id = p_child;
  for m in select qm.*, r.run_label from cms.cms_question_mappings qm join cms.cms_mapping_runs r on r.run_id = qm.run_id
            where qm.question_id = p_parent order by qm.is_active desc, qm.run_id loop
    continue when exists (select 1 from cms.cms_question_mappings x where x.run_id = m.run_id and x.question_id = p_child);
    act := m.is_active and not exists (select 1 from cms.cms_question_mappings x where x.question_id = p_child and x.is_active);
    insert into cms.cms_question_mappings (run_id, question_id, question_version, batch_group, original_concept_id, decision, move_kind, via_dedupe,
                                           new_concept_id, confidence, reason, tentative, is_active, review_status, reviewed_by, reviewed_at, review_note,
                                           flags, copied_from)
      values (m.run_id, p_child, v, m.batch_group, m.original_concept_id, m.decision, m.move_kind, m.via_dedupe, m.new_concept_id, m.confidence,
              m.reason, m.tentative, act, m.review_status, m.reviewed_by, m.reviewed_at,
              'copied from parent ' || p_parent || case when m.review_status <> 'to_review' then ' (its review: ' || m.review_status || ')' else '' end
                || coalesce(' · ' || nullif(btrim(m.review_note), ''), ''),
              (select coalesce(jsonb_agg(distinct x), '[]') from jsonb_array_elements(m.flags || '["copied_from_parent"]'::jsonb) x), m.mapping_id)
      returning mapping_id into nm;
    n_map := n_map + 1; runs := runs || m.run_label;
    for l in select * from cms.cms_question_mapping_links where mapping_id = m.mapping_id and removed_at is null order by position loop
      select * into s from cms.cms_mapping_link_state(l.target_kind, l.micro_id, l.group_pk, l.discovery_key, l.key_hash, l.proposal_pk, p_child, v);
      insert into cms.cms_question_mapping_links (mapping_id, role, association, position, target_kind, micro_id, discovery_key, key_hash, group_pk,
                                                  proposal_pk, target_batch_group, resolved_micro_id, resolved_via, state, state_reason, source)
        values (nm, l.role, l.association, l.position, l.target_kind, l.micro_id, l.discovery_key, l.key_hash, l.group_pk,
                l.proposal_pk, l.target_batch_group, s.resolved_micro_id, s.via, s.state, s.reason, l.source);
      n_links := n_links + 1;
      if s.state = 'staged' then n_staged := n_staged + 1; elsif s.state = 'resolved' then n_resolved := n_resolved + 1; else n_review := n_review + 1; end if;
    end loop;
    n_merged := n_merged + cms.cms_mapping_merge_duplicates(array[nm], 'copied from parent ' || p_parent, coalesce(p_by, 'clone import'));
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
