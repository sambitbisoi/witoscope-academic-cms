-- Undo one twins:backfill run (English twin groups) from its own audit rows (runbook docs/runbook-origin-0082.md). Needs
-- Sambit's go; run as cms_owner under the work lease. Every question the back-fill changed since :since gets its "before"
-- twin group / extra back through cms_set_twins (one audit row each, reason "undo twins:backfill"). A question changed again
-- after the back-fill by anyone else is left alone and listed.
--   psql "<cms_owner url>" -v since="'2026-12-22 06:00+00'" -f scripts/sql/rollback-twins-backfill.sql
\set ON_ERROR_STOP on
begin;
create temp table undo_twins on commit drop as
select distinct on (r.target_id) r.target_id as question_id, r.review_id,
       r.field_diff -> 'twin_group_id' ->> 'before' as tg_before, (r.field_diff -> 'is_extra' ->> 'before')::boolean as ex_before,
       r.field_diff -> 'twin_group_id' ->> 'after' as tg_after
  from cms.cms_reviews r
 where r.action = 'twin_group' and r.by_label = 'twins:backfill' and r.at >= :since
 order by r.target_id, r.review_id desc;
select count(*) as changed_by_the_backfill from undo_twins;
select u.question_id as changed_again_left_alone from undo_twins u
 where exists (select 1 from cms.cms_reviews r where r.action = 'twin_group' and r.target_id = u.question_id and r.review_id > u.review_id)
    or (select q.twin_group_id from cms.cms_questions q where q.question_id = u.question_id) is distinct from u.tg_after;
select cms.cms_set_twins(jsonb_build_object('by_label', 'twins:backfill undo', 'reason', 'undo twins:backfill',
         'items', coalesce(jsonb_agg(jsonb_build_object('question_id', u.question_id, 'twin_group_id', u.tg_before, 'is_extra', coalesce(u.ex_before, false))), '[]'))) as result
  from undo_twins u
 where not exists (select 1 from cms.cms_reviews r where r.action = 'twin_group' and r.target_id = u.question_id and r.review_id > u.review_id)
   and (select q.twin_group_id from cms.cms_questions q where q.question_id = u.question_id) is not distinct from u.tg_after;
commit;
