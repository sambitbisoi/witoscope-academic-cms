-- Roll back NCERT clone imports (0084; runbook docs/runbook-levels-clones-0083-0084.md). Needs Sambit's go; run as cms_owner
-- under the work lease, never while another session holds it.
--   psql "<cms_owner url>" -v ON_ERROR_STOP=1 -v imports=1763,1764 -v dry=1 -f scripts/sql/rollback-clone-import.sql   (dry run)
--   psql "<cms_owner url>" -v ON_ERROR_STOP=1 -v imports=1763,1764 -f scripts/sql/rollback-clone-import.sql             (for real)
-- The clones are the questions with a parent whose version 1 came from one of the given chapter imports.
-- Retire, never delete (as cms_gen_rollback, 0047): a clone still as imported is RETIRED (its ID, file key and versions stay;
-- the key is never reused), and what the import copied for it is removed: its copied mappings and their links, and its copied,
-- unreviewed hand links. Lineage (parent, origin, citations) stays as history. One audit row per clone (retire).
-- KEPT and listed (handled by hand, with Sambit's go): a clone that was approved, edited (a later version or an edited draft),
-- had a mapping reviewed / edited / flagged on it, has a mapping of its own (not copied), a hand link set or reviewed on it, or
-- has clones of its own.
-- Twin groups: a Math twin group left with fewer than two live questions is cleared on every member (db:verify allows no
-- one-member Math group, and a clone's group must equal its parent's), audited (twin_group).
-- The imports get rolled_back_at in error_report and result 'failed' (as rollback-mapping-run.sql). Audit rows are kept.
-- dry=1: everything runs and is reported, then ROLLBACK. One transaction: all or nothing.
\set ON_ERROR_STOP on
\if :{?dry}
\else
\set dry false
\endif
begin;
create temp table rb_imp on commit drop as
  select distinct x::bigint as import_id from unnest(string_to_array(:'imports', ',')) x where btrim(x) <> '';
do $$
declare n int; bad text;
begin
  if not exists (select 1 from rb_imp) then raise exception 'Say which imports: -v imports=1763,1764. Nothing changed.'; end if;
  select string_agg(i.import_id::text, ', ') into bad from rb_imp i left join cms.cms_imports m on m.import_id = i.import_id and m.kind = 'chapter' where m.import_id is null;
  if bad is not null then raise exception 'Not a chapter import: %. Nothing changed.', bad; end if;
end $$;
create temp table rb_q on commit drop as
select q.question_id, q.parent_question_id, q.twin_group_id,
       case when q.approved_version is not null then 'approved'
            when q.current_version <> 1 or cv.edited_at is not null then 'edited'
            when exists (select 1 from cms.cms_question_mappings m join cms.cms_mapping_runs r on r.run_id = m.run_id
                          join cms.cms_reviews v on v.target_id = r.run_label || ' · ' || q.question_id and v.action in ('mapping_review', 'mapping_edit')
                         where m.question_id = q.question_id)
              or exists (select 1 from cms.cms_reviews v where v.target_id = q.question_id and v.action = 'mapping_flag') then 'mapping decided for this clone'
            when exists (select 1 from cms.cms_question_mappings m where m.question_id = q.question_id and m.copied_from is null) then 'has a mapping of its own'
            when exists (select 1 from cms.cms_question_micro_concepts h where h.question_id = q.question_id
                          and (h.reviewed or coalesce(h.note, '') not like 'copied from parent %')) then 'hand link set or reviewed for this clone'
            when exists (select 1 from cms.cms_questions k where k.parent_question_id = q.question_id) then 'has clones of its own'
       end as keep_why
  from cms.cms_questions q
  join cms.cms_question_versions v1 on v1.question_id = q.question_id and v1.version_no = 1 and v1.import_id in (select import_id from rb_imp)
  join cms.cms_question_versions cv on cv.question_id = q.question_id and cv.version_no = q.current_version
 where q.parent_question_id is not null and q.retired_at is null;
create temp table rb_counts on commit drop as
select (select count(*) from rb_q where keep_why is null)::int as retire,
       (select count(*) from rb_q where keep_why is not null)::int as kept,
       (select count(*) from cms.cms_question_mappings m join rb_q using (question_id) where rb_q.keep_why is null and m.copied_from is not null)::int as mappings,
       (select count(*) from cms.cms_question_mapping_links l join cms.cms_question_mappings m using (mapping_id) join rb_q using (question_id)
         where rb_q.keep_why is null and m.copied_from is not null)::int as links,
       (select count(*) from cms.cms_question_micro_concepts h join rb_q using (question_id) where rb_q.keep_why is null)::int as hand_links;
delete from cms.cms_question_mapping_links where mapping_id in
  (select m.mapping_id from cms.cms_question_mappings m join rb_q using (question_id) where rb_q.keep_why is null and m.copied_from is not null);
delete from cms.cms_question_mappings where mapping_id in
  (select m.mapping_id from cms.cms_question_mappings m join rb_q using (question_id) where rb_q.keep_why is null and m.copied_from is not null);
delete from cms.cms_question_micro_concepts where question_id in (select question_id from rb_q where keep_why is null);
update cms.cms_questions set retired_at = now() where question_id in (select question_id from rb_q where keep_why is null);
insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
select 'question_version', 'cms_questions', question_id, 'retire', 'clone import rolled back (imports ' || (select string_agg(import_id::text, ', ' order by import_id) from rb_imp) || ')',
       jsonb_build_object('retired', jsonb_build_object('before', false, 'after', true), 'parent', parent_question_id), null, 'runbook rollback-clone-import'
  from rb_q where keep_why is null;
-- twin groups left with fewer than two live questions: cleared on every member
create temp table rb_tg on commit drop as
select g.twin_group_id from (select distinct twin_group_id from rb_q where keep_why is null and twin_group_id is not null) g
 where (select count(*) from cms.cms_questions q where q.twin_group_id = g.twin_group_id and q.retired_at is null) < 2;
insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
select 'question_version', 'cms_questions', q.question_id, 'twin_group', 'clone import rolled back: twin group ' || q.twin_group_id || ' has fewer than two live questions',
       jsonb_build_object('twin_group_id', jsonb_build_object('before', q.twin_group_id, 'after', null)), null, 'runbook rollback-clone-import'
  from cms.cms_questions q where q.twin_group_id in (select twin_group_id from rb_tg);
update cms.cms_questions set twin_group_id = null where twin_group_id in (select twin_group_id from rb_tg);
update cms.cms_imports set result = 'failed', finished_at = coalesce(finished_at, now()),
       error_report = coalesce(error_report, '{}'::jsonb) || jsonb_build_object('rolled_back_at', now(), 'by', 'runbook rollback-clone-import.sql',
                        'retired', (select count(*) from rb_q q join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = 1
                                     where q.keep_why is null and v.import_id = cms_imports.import_id),
                        'kept', (select count(*) from rb_q q join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = 1
                                  where q.keep_why is not null and v.import_id = cms_imports.import_id))
 where import_id in (select import_id from rb_imp);
select 'kept ' || question_id || ' (clone of ' || parent_question_id || '): ' || keep_why as kept from rb_q where keep_why is not null order by question_id;
select (case when :'dry'::boolean then 'DRY RUN (rolled back): would retire ' else 'retired ' end) || c.retire || ' clones, kept ' || c.kept
       || '; removed ' || c.mappings || ' copied mappings, ' || c.links || ' links, ' || c.hand_links || ' hand links; '
       || (select count(*) from rb_tg) || ' twin groups cleared' as result from rb_counts c;
\if :dry
rollback;
\echo dry run: nothing changed
\else
commit;
\echo clone import rolled back
\endif
