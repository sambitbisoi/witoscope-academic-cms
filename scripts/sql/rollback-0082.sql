-- Take migration 0082 (question origin and lineage, same-shape key, Math class levels) back off a database
-- (runbook docs/runbook-origin-0082.md). Needs Sambit's go; run as cms_owner under the work lease, never while a Science import
-- holds it, and only with the branch NOT merged (the merged screens and Generate similar call these objects).
--   psql "<cms_owner url>" -f scripts/sql/rollback-0082.sql
-- STOPS (changes nothing) while anything exists that only 0082 can hold and that was not made by the back-fills:
--   a class level set by hand, a question whose origin was corrected by hand, a clone with a parent question,
--   or a twin group on a non-English question.
-- The English twin groups filled by twins:backfill are NOT undone here (they existed before 0082; see the runbook for that step).
-- Drops what 0082 added: triggers, functions, views, the two tables, the ten cms_questions columns (origin data is lost: re-run
-- origin:backfill after re-applying), restores the English-only twin CHECK, and removes the 0082 row from
-- cms_schema_migrations. KEEPS the widened CHECKs on cms_reviews (origin_set, origin_backfill, class_level; target
-- micro_class_level): every value of before is still allowed and the audit rows stay. KEEPS cms_config.origin_backfill out:
-- it is deleted, so db:verify does not expect origins. One transaction: all or nothing.
\set ON_ERROR_STOP on
begin;
do $$
declare
  n int;
begin
  select count(*) into n from cms.cms_micro_class_levels where manual_value is not null;
  if n > 0 then raise exception '% class level(s) set by hand. Nothing changed.', n; end if;
  select count(*) into n from cms.cms_questions where origin_by_hand;
  if n > 0 then raise exception '% question(s) with an origin corrected by hand. Nothing changed.', n; end if;
  select count(*) into n from cms.cms_questions where parent_question_id is not null;
  if n > 0 then raise exception '% clone(s) with a parent question (Generate similar since 0082). Nothing changed.', n; end if;
  select count(*) into n from cms.cms_questions where twin_group_id is not null and subject <> 'grammar';
  if n > 0 then raise exception '% non-English question(s) in a twin group. Nothing changed.', n; end if;
end $$;
drop trigger cms_levels_touch on cms.cms_question_mapping_links;
drop trigger cms_levels_touch on cms.cms_question_mappings;
drop trigger cms_levels_touch on cms.cms_mapping_runs;
drop trigger cms_levels_touch on cms.cms_question_micro_concepts;
drop trigger cms_levels_touch on cms.cms_micro_concepts;
drop trigger cms_levels_touch on cms.cms_discovery_groups;
drop trigger cms_levels_touch on cms.cms_discovery_runs;
drop trigger cms_levels_touch on cms.cms_topic_classes;
drop trigger cms_levels_touch on cms.cms_topics;
drop trigger cms_levels_touch on cms.cms_questions;
drop trigger cms_levels_touch on cms.cms_question_versions;
drop trigger cms_levels_touch_ins on cms.cms_concepts;
drop trigger cms_levels_touch_upd on cms.cms_concepts;
drop trigger cms_levels_recalc on cms.cms_levels_state;
drop trigger cms_origin_fill on cms.cms_question_versions;
drop view cms.cms_micro_class_level_rows;
drop view cms.cms_shape_key_fresh;
drop view cms.cms_micro_class_levels_fresh;
drop view cms.cms_micro_level_links;
drop view cms.cms_question_micro_idents;
drop view cms.cms_micro_level_universe;
drop view cms.cms_origin_derived;
drop function cms.cms_set_class_level(text, integer, text, text);
drop function cms.cms_set_question_origin(jsonb);
drop function cms.cms_save_clone(jsonb, text);
drop function cms.cms_lineage_clone(text, text, text);
drop function cms.cms_origin_fill_trg();
drop function cms.cms_origin_fill(text[], boolean, text);
drop function cms.cms_levels_touch_concepts();
drop function cms.cms_levels_touch_versions();
drop function cms.cms_levels_touch_questions();
drop function cms.cms_levels_touch();
drop function cms.cms_levels_recalc_trg();
drop function cms.cms_levels_mark();
drop function cms.cms_levels_recalc();
drop table cms.cms_levels_state;
drop table cms.cms_micro_class_levels;
alter table cms.cms_questions drop constraint cms_questions_twins_english_math;
alter table cms.cms_questions add constraint cms_questions_twins_english check ((twin_group_id is null and not is_extra) or subject = 'grammar');
alter table cms.cms_questions drop constraint cms_questions_parent_source, drop constraint cms_questions_parent_not_self;
drop index cms.cms_questions_parent;
drop index cms.cms_questions_shape_key;
alter table cms.cms_questions
  drop column origin, drop column made_how, drop column book_citations, drop column book_class, drop column book_page,
  drop column parent_question_id, drop column parent_source_kind, drop column parent_source_ref, drop column origin_by_hand, drop column shape_key;
delete from cms.cms_config where key = 'origin_backfill';
delete from cms.cms_schema_migrations where file_name = '0082_origin_lineage_class_levels.sql';
commit;
\echo 0082 rolled back
