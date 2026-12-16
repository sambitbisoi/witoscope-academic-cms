-- Micro-concepts, build step 6 (Sambit, 16 Dec 2026): the cross-concept duplicate check and superseded discovery runs.
-- Schema cms only; adds only. No existing row changes; one CHECK is only made wider; the view keeps every column and adds
-- two at the end.
--
--  cms_discovery_groups.dup_of    The duplicate check's flags for this group (dupcheck.py on the Mac, loaded by
--                                 npm run discovery:load): a list of {group_pk, group_id, concept_id, reason,
--                                 suggested_owner}, one per group under a DIFFERENT concept of the same run that may test
--                                 the same point. NULL = the run had no duplicate check; [] = checked, no flag. It only
--                                 flags: it never merges, drops or decides a group. Accept and Reject work as before.
--  cms_discovery_runs.status      + 'superseded': a later run replaces this one. Set by the loader when the later run is
--                                 loaded (run.json "supersedes"). No group or item of the earlier run is changed or
--                                 deleted; its groups stay visible under it.
--  cms_discovery_runs.superseded_by / superseded_at   which run replaced it, and when.
--  cms_discovery_concepts         + n_dup (micro-concept groups with a flag), n_traps_dup (speed-trap groups with a flag).

alter table cms.cms_discovery_groups add column dup_of jsonb;
alter table cms.cms_discovery_groups add constraint cms_discovery_groups_dup_of_array check (dup_of is null or jsonb_typeof(dup_of) = 'array');

alter table cms.cms_discovery_runs add column superseded_by text references cms.cms_discovery_runs (run_id);
alter table cms.cms_discovery_runs add column superseded_at timestamptz;
alter table cms.cms_discovery_runs drop constraint cms_discovery_runs_status_check;
alter table cms.cms_discovery_runs add constraint cms_discovery_runs_status_check check (status in ('loaded', 'closed', 'superseded'));
alter table cms.cms_discovery_runs add constraint cms_discovery_runs_superseded check (
  (status = 'superseded') = (superseded_by is not null) and (superseded_by is null) = (superseded_at is null) and superseded_by is distinct from run_id);

create or replace view cms.cms_discovery_concepts with (security_invoker = true) as
select r.run_id, r.created_at as run_created_at, g.concept_id, c.name as concept_name, c.class as concept_class,
       count(*) filter (where g.kind = 'micro_concept')::int as n_groups,
       count(*) filter (where g.kind = 'micro_concept' and g.source = 'both')::int as n_both,
       count(*) filter (where g.kind = 'micro_concept' and g.source = 'claude_only')::int as n_claude_only,
       count(*) filter (where g.kind = 'micro_concept' and g.source = 'gemini_only')::int as n_gemini_only,
       count(*) filter (where g.kind = 'micro_concept' and g.status = 'pending')::int as n_pending,
       count(*) filter (where g.kind = 'micro_concept' and g.existing_match_micro_id is not null)::int as n_existing_match,
       count(*) filter (where g.kind = 'micro_concept' and jsonb_array_length(g.possible_match) > 0)::int as n_possible_match,
       count(*) filter (where g.kind = 'speed_trap')::int as n_traps,
       count(*) filter (where g.kind = 'speed_trap' and g.status = 'pending')::int as n_traps_pending,
       (select count(*)::int from cms.cms_micro_concepts m where m.concept_id = g.concept_id and m.status <> 'retired') as n_micro_in_cms,
       coalesce(r.review_notes -> g.concept_id, '[]') as review_notes,
       count(*) filter (where g.kind = 'micro_concept' and jsonb_array_length(coalesce(g.dup_of, '[]')) > 0)::int as n_dup,
       count(*) filter (where g.kind = 'speed_trap' and jsonb_array_length(coalesce(g.dup_of, '[]')) > 0)::int as n_traps_dup
  from cms.cms_discovery_groups g
  join cms.cms_discovery_runs r on r.run_id = g.run_id
  join cms.cms_concepts c on c.concept_id = g.concept_id
 group by r.run_id, r.created_at, r.review_notes, g.concept_id, c.name, c.class;
