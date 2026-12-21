-- Take migration 0081 (question → micro-concept mapping) back off a database (runbook docs/runbook-mapping-0081.md). Needs
-- Sambit's go; run as cms_owner under the work lease, never while a Science import holds it, and only with the branch NOT
-- merged (the merged screens read these views).
--   psql "<cms_owner url>" -f scripts/sql/rollback-0081.sql
-- STOPS (changes nothing) while any mapping run or misconception match is stored: roll the loads back first
-- (scripts/sql/rollback-mapping-run.sql, one run at a time), or restore the pre-migration backup instead.
-- Drops what 0081 added: its triggers, functions, views, six tables (the review flags of 21 Dec 2026 included), the two added columns and the cms_config key, and removes
-- the 0081 row from cms_schema_migrations so the migration can be applied again later. KEEPS the widened CHECKs on cms_reviews
-- (target 'mapping', the mapping_* actions) and cms_imports (kind 'mapping'): every value of before is still allowed, and the
-- audit rows written while 0081 was on (loads, resolutions, the rollback) stay readable. One transaction: all or nothing.
\set ON_ERROR_STOP on
begin;
do $$
declare
  n int;
begin
  select count(*) into n from cms.cms_mapping_runs;
  if n > 0 then raise exception '% mapping run(s) still stored: roll the loads back first. Nothing changed.', n; end if;
  select count(*) into n from cms.cms_misconception_micro_matches;
  if n > 0 then raise exception '% misconception match(es) still stored. Nothing changed.', n; end if;
  select count(*) into n from cms.cms_misconceptions where replaced_by_micro_id is not null;
  if n > 0 then raise exception '% misconception(s) redirected to a micro-concept. Nothing changed.', n; end if;
  select count(*) into n from cms.cms_mapping_review_flags;
  if n > 0 then raise exception '% review flag(s) still stored. Nothing changed.', n; end if;
  select count(*) into n from cms.cms_discovery_runs where origin = 'mapping';
  if n > 0 then raise exception '% discovery run(s) created by mapping still stored. Nothing changed.', n; end if;
end $$;
drop trigger cms_mapping_group_decided on cms.cms_discovery_groups;
drop trigger cms_mapping_micro_retired on cms.cms_micro_concepts;
drop view cms.cms_mapping_overview;
drop view cms.cms_mapping_link_rows;
drop view cms.cms_micro_concept_tree_concepts;
drop view cms.cms_micro_concept_tree_stats;
drop view cms.cms_micro_concept_link_counts;
drop view cms.cms_question_micro_links;
drop function cms.cms_mapping_decide(jsonb, text);
drop function cms.cms_mapping_edit(text, text, jsonb, text);
drop function cms.cms_mapping_set_active(text, text[], text);
drop function cms.cms_mapping_flag_keep(text[], text);
drop function cms.cms_mapping_flags_resolve(text, text, text, text, uuid);
drop function cms.cms_mapping_load_batch(jsonb);
drop table cms.cms_question_mapping_links;           -- its constraint trigger goes with it
drop table cms.cms_question_mappings;
drop table cms.cms_mapping_proposals;
drop table cms.cms_mapping_runs;
drop table cms.cms_misconception_micro_matches;
drop table cms.cms_mapping_review_flags;
drop function cms.cms_mapping_primary_check();
drop function cms.cms_mapping_merge_duplicates(bigint[], text, text);
drop function cms.cms_mapping_group_decided();
drop function cms.cms_mapping_micro_retired();
drop function cms.cms_mapping_link_state(text, text, bigint, text, text, bigint, text, int);
drop view cms.cms_mapping_targets;
alter table cms.cms_misconceptions drop column replaced_by_micro_id;
alter table cms.cms_discovery_runs drop column origin;
delete from cms.cms_config where key = 'mapping_max_secondary';
delete from cms.cms_schema_migrations where file_name = '0081_question_mapping.sql';
insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
values ('mapping', 'cms_schema_migrations', '0081_question_mapping.sql', 'mapping_load', 'migration 0081 taken back off (runbook)', '{}'::jsonb, null, 'runbook rollback');
select 'migration 0081 rolled back' as result;
commit;
