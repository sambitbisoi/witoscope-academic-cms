-- Roll back ONE mapping run's load (0081; runbook docs/runbook-mapping-0081.md). Needs Sambit's go; run as cms_owner under the
-- work lease, never while a Science import holds it.
--   psql "<cms_owner url>" -v run=MAP-2026-12-20-gemini -f scripts/sql/rollback-mapping-run.sql
-- Removes the run, its question mappings and links, its proposals and (active run only) their PENDING discovery groups and the
-- run's "<label>-proposals" discovery run. Keeps every audit row (cms_reviews) and the cms_imports rows (marked failed, with the
-- rollback in error_report), and writes one audit row for the rollback itself. One transaction: all or nothing.
-- STOPS (changes nothing) when a proposal group of the run was already decided in Discovery, or a mapping of the run was already
-- reviewed (accepted / changed / needs another look): those are Sambit's decisions and are undone by hand only.
-- Review flags (Sambit 21 Dec 2026) are keyed by question, not by run: a flag is removed only when its question has no mapping
-- left in any run after this rollback (so rolling back Gemini keeps the flags; rolling back Claude afterwards removes them).
-- Also STOPS when a flag was resolved through this run, or a resolved flag would lose its last mapping.
\set ON_ERROR_STOP on
begin;
create temp table rb on commit drop as select run_id, run_label, is_active from cms.cms_mapping_runs where run_label = :'run';
do $$
declare
  r record;
  n int;
begin
  select * into r from rb;
  if not found then raise exception 'There is no mapping run with that label: nothing changed.'; end if;
  select count(*) into n from cms.cms_mapping_proposals p join cms.cms_discovery_groups g on g.group_pk = p.group_pk
   where p.run_id = r.run_id and g.status <> 'pending';
  if n > 0 then raise exception '% proposal group(s) of % were already decided in Discovery: stop, nothing changed.', n, r.run_label; end if;
  select count(*) into n from cms.cms_question_mappings where run_id = r.run_id and review_status <> 'to_review';
  if n > 0 then raise exception '% mapping(s) of % were already reviewed: stop, nothing changed.', n, r.run_label; end if;
  select count(*) into n from cms.cms_mapping_review_flags f
   where f.status = 'resolved' and (f.resolved_run = r.run_label
         or not exists (select 1 from cms.cms_question_mappings m where m.question_id = f.question_id and m.run_id <> r.run_id));
  if n > 0 then raise exception '% review flag(s) were already resolved (through % or on a question it alone maps): stop, nothing changed.', n, r.run_label; end if;
end $$;
create temp table rb_counts on commit drop as
select (select count(*) from cms.cms_question_mappings where run_id = (select run_id from rb))::int as mappings,
       (select count(*) from cms.cms_question_mapping_links l join cms.cms_question_mappings m using (mapping_id) where m.run_id = (select run_id from rb))::int as links,
       (select count(*) from cms.cms_mapping_proposals where run_id = (select run_id from rb))::int as proposals,
       (select count(*) from cms.cms_mapping_proposals where run_id = (select run_id from rb) and group_pk is not null)::int as discovery_groups,
       (select count(*) from cms.cms_mapping_review_flags f where not exists (select 1 from cms.cms_question_mappings m
          where m.question_id = f.question_id and m.run_id <> (select run_id from rb)))::int as review_flags;
create temp table rb_groups on commit drop as select group_pk from cms.cms_mapping_proposals where run_id = (select run_id from rb) and group_pk is not null;
delete from cms.cms_question_mapping_links where mapping_id in (select mapping_id from cms.cms_question_mappings where run_id = (select run_id from rb));
delete from cms.cms_question_mappings where run_id = (select run_id from rb);
delete from cms.cms_mapping_review_flags f where not exists (select 1 from cms.cms_question_mappings m where m.question_id = f.question_id);
delete from cms.cms_mapping_proposals where run_id = (select run_id from rb);
delete from cms.cms_discovery_groups where group_pk in (select group_pk from rb_groups);
delete from cms.cms_discovery_runs where run_id = (select run_label || '-proposals' from rb) and origin = 'mapping';
delete from cms.cms_mapping_runs where run_id = (select run_id from rb);
update cms.cms_imports set result = 'failed', finished_at = coalesce(finished_at, now()),
       error_report = coalesce(error_report, '{}'::jsonb) || jsonb_build_object('rolled_back_at', now(), 'by', 'runbook rollback-mapping-run.sql')
 where kind = 'mapping' and options ->> 'run' = (select run_label from rb);
insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
select 'mapping', 'cms_mapping_runs', rb.run_label, 'mapping_load', 'load rolled back (runbook)',
       jsonb_build_object('rolled_back', to_jsonb(c), 'run_was_active', rb.is_active), null, 'runbook rollback'
  from rb, rb_counts c;
select 'rolled back ' || rb.run_label || ': ' || c.mappings || ' mappings, ' || c.links || ' links, ' || c.proposals || ' proposals, '
       || c.discovery_groups || ' discovery groups, ' || c.review_flags || ' review flags' as result from rb, rb_counts c;
commit;
