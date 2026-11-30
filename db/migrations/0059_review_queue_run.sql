-- Review page fix (Sambit, 30 Nov 2026): /#/review?run=GR0143 showed "Run: all" and "Nothing with this filter" because
-- the page read only the oldest 1000 rows of cms_review_queue (5,098 on real) and filtered by run in the browser.
-- Now the page filters by status, subject, run and flag in the database, before any page limit.
-- Schema cms only; changes no table and no data.
--
--  cms_review_queue           two columns appended (create or replace keeps the existing ones as they are):
--    level                    the question's Level (effective_level: level, else class); the page groups by it
--    run_code                 the generation run that imported the question (GR####), else null; the newest run
--                             if a question was imported by more than one (the Map in runOfQuestions kept one too)
--  cms_review_queue_counts()  the queue's sizes by status, subject, run and flag, for the pills and the Run / Subject /
--                             Flags selects (security invoker: RLS applies as for the view)

create or replace view cms.cms_review_queue with (security_invoker = true) as
select l.question_id, l.bank, l.subject, l.file_key, l.chapter_id, l.topic_id, l.class, l.typical_set_id, l.pattern_id,
       l.current_version, l.approved_version, l.version_id, l.status, l.text, l.math_difficulty, l.version_created_at,
       n.action as note_action, n.reason as note, n.at as noted_at,
       l.created_from, l.attributes_pending, l.originality_pending, l.image_pending, l.upload_file, l.uploaded_at,
       l.effective_level as level, gr.run_code
from cms.cms_question_list l
left join lateral (
  select r.action, r.reason, r.at from cms.cms_reviews r
   where r.target_id = l.question_id || ' v' || l.current_version and r.action in ('submit', 'reject')
   order by r.review_id desc limit 1) n on true
left join lateral (
  select g.run_code from cms.cms_generation_items gi join cms.cms_generation_runs g on g.run_id = gi.run_id
   where gi.question_id = l.question_id and gi.status = 'imported'
   order by gi.run_id desc limit 1) gr on true
where l.status in ('in_review', 'rejected') and l.retired_at is null;

create function cms.cms_review_queue_counts()
  returns table (status text, subject text, run_code text, created_from text, attributes_pending boolean,
                 originality_pending boolean, image_pending boolean, n bigint)
  language sql
  stable
  security invoker
  set search_path = ''
as $$
  select q.status, q.subject, q.run_code, q.created_from, coalesce(q.attributes_pending, false), coalesce(q.originality_pending, false),
         coalesce(q.image_pending, false), count(*)
    from cms.cms_review_queue q
   group by 1, 2, 3, 4, 5, 6, 7
$$;
revoke execute on function cms.cms_review_queue_counts() from public;
grant execute on function cms.cms_review_queue_counts() to authenticated;
