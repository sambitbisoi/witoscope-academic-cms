-- Passage model PR 3 (plan docs/plan-2026-12-10-q47-passage-model.md §7): two read-only views for the Passages review screens,
-- so the list can be filtered (run, type, class, status) and paged in the database. Schema cms only; adds only: two new views,
-- no table, column, function or existing view changes. security_invoker: RLS applies as for the tables (admin only).
--
--  cms_passage_list            one row per passage: its current version (status, type, title, word count, reading level,
--                              familiarity, picture status), the class's word range from the settings, the latest originality
--                              result of that version, the run that made the passage, and its questions: live, approved, to re-check.
--  cms_passage_question_list   one row per passage question (current version): comprehension level, item type, stem, status,
--                              approved version, pending flags, and whether its approved version needs a re-check.

create view cms.cms_passage_list with (security_invoker = true) as
select p.passage_id, p.class, p.locale, p.current_version, p.approved_version, p.retired_at, p.created_at,
       v.version_id, v.status, v.passage_type, v.title, v.word_count, v.reading_level, v.familiarity, v.setting_id, v.topic_note,
       v.image_status, v.originality_pending, v.created_from, v.length_override_reason,
       cms.cms_passage_word_range(p.locale, v.passage_type, p.class) as word_range,
       o.result as originality_result, o.similarity as originality_similarity, o.longest_run as originality_longest_run, o.closest_ref as originality_closest_ref,
       g.run_code,
       coalesce(qc.live, 0) as questions_live, coalesce(qc.approved, 0) as questions_approved, coalesce(qc.recheck, 0) as questions_recheck
  from cms.cms_passages p
  join cms.cms_passage_versions v on v.passage_id = p.passage_id and v.version_no = p.current_version
  left join lateral (select x.result, x.similarity, x.longest_run, x.closest_ref from cms.cms_passage_originality x
                      where x.version_id = v.version_id order by x.check_id desc limit 1) o on true
  left join lateral (select r.run_code from cms.cms_passage_versions v1 join cms.cms_generation_runs r on r.run_id = v1.run_id
                      where v1.passage_id = p.passage_id and v1.version_no = 1) g on true
  left join lateral (select count(*) filter (where q.retired_at is null)::int as live,
                            count(*) filter (where q.retired_at is null and q.approved_version is not null)::int as approved,
                            (select count(*)::int from cms.cms_passage_questions_to_recheck r where r.passage_id = p.passage_id) as recheck
                       from cms.cms_questions q where q.passage_id = p.passage_id) qc on true;
grant select on cms.cms_passage_list to authenticated;

create view cms.cms_passage_question_list with (security_invoker = true) as
select q.question_id, q.passage_id, q.topic_id, q.class, q.level, q.current_version, q.approved_version, q.retired_at,
       v.version_id, v.status, v.text, v.format, v.correct, v.item_type_id, v.comprehension_level, v.question_level,
       v.attributes_pending, v.originality_pending, v.image_status,
       exists (select 1 from cms.cms_passage_questions_to_recheck r where r.question_id = q.question_id) as needs_recheck
  from cms.cms_questions q
  join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version
 where q.passage_id is not null;
grant select on cms.cms_passage_question_list to authenticated;
