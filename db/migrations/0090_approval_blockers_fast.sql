-- 0090: cms_approval_blockers filters to the requested questions first (Sambit, 30 Dec 2026). Schema cms only.
-- The view (last written in 0056) built every open production question in a CTE used twice, so Postgres materialised it,
-- and its "latest originality check" CTE was inlined into the per-question lateral, which then rescanned the whole CTE for
-- every question (48,640 x 48,640 rows on real; 114 s even for 50 questions, past the 8 s limit of the browser role).
-- Same columns, same rows, same reasons and details; only the shape changes:
--   * cur is a plain subquery, so a filter on question_id (REST ?question_id=in.(...), = any(...)) reaches cms_questions first;
--   * the latest originality check of a version is its row with the highest check_id (check_id is the primary key, so this
--     is the same row the old distinct on (version_id) ... order by check_id desc picked).
-- No other object depends on the view (checked: no view, no function). Readers: web/src/decisionsApi.ts (whole view, paged),
-- web/src/microApi.ts (the questions shown), scripts/import-english-gold.ts (its questions). Grant unchanged (create or replace).
-- Order: the picture branch holds 0089 (images); this file does not touch anything 0089 changes, so either may be applied first.

create or replace view cms.cms_approval_blockers with (security_invoker = true) as
select cur.question_id, cur.subject, cur.class, cur.chapter_id, cur.topic_id, cur.version_no, cur.status, r.reason, r.detail
  from (
  select q.question_id, q.subject, q.class, q.chapter_id, q.topic_id, v.version_id, v.version_no, v.status, v.originality_pending, v.attributes_pending,
         v.image_status, v.misconception_targeted, v.misconception_row_id, v.misconception_item_no, v.created_from
    from cms.cms_questions q
    join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version
   where q.bank = 'production' and q.retired_at is null and v.status in ('draft', 'in_review')
  ) cur
  cross join lateral (
    select 'originality_pending'::text as reason, null::text as detail where cur.originality_pending
    union all
    select 'near_copy_no_override', l.closest_ref
      from (select c.result, c.field, c.closest_ref from cms.cms_originality_checks c
             where c.version_id = cur.version_id order by c.check_id desc limit 1) l
     where l.result = 'near_copy'
       and not exists (select 1 from cms.cms_override_requests o where o.version_id = cur.version_id and o.status = 'approved' and (l.field is null or o.field = l.field))
    union all
    select 'picture_pending', null where cur.image_status = 'needs_image'
    union all
    select 'image_to_check', null where cur.image_status = 'to_check'
    union all
    select 'attributes_pending', null where cur.attributes_pending
    union all
    select 'science_solution1_empty', null where cur.subject = 'science'
       and not exists (select 1 from cms.cms_version_solutions s where s.version_id = cur.version_id and s.slot = 1 and btrim(s.text) <> '')
    union all
    select 'science_primary_not_confirmed',
           (select 'rejected: ' || string_agg(l.row_id, ', ' order by l.row_id) from cms.cms_question_content_rows l where l.version_id = cur.version_id and l.primary_rejected)
     where cur.subject = 'science'
       and (select count(*) from cms.cms_question_content_rows l where l.version_id = cur.version_id and l.rank = 'primary' and not l.rank_proposed) <> 1
       and not (cur.created_from = 'generation'
                and not exists (select 1 from cms.cms_question_content_rows l where l.version_id = cur.version_id and l.rank = 'primary' and not l.rank_proposed)
                and (select count(*) from cms.cms_question_content_rows l where l.version_id = cur.version_id and l.rank = 'primary' and l.rank_proposed) = 1)
    union all
    select 'science_free_text_misconception', null where cur.subject = 'science' and btrim(coalesce(cur.misconception_targeted, '')) <> ''
    union all
    select 'science_item_not_active', cur.misconception_row_id || ' #' || cur.misconception_item_no where cur.subject = 'science' and cur.misconception_row_id is not null
       and not exists (select 1 from cms.cms_row_misconceptions m join cms.cms_question_content_rows l on l.row_id = m.row_id and l.version_id = cur.version_id
                        where m.row_id = cur.misconception_row_id and m.item_no = cur.misconception_item_no and m.status = 'active')
    union all
    select 'science_wrong_option_item_not_active', null where cur.subject = 'science'
       and exists (select 1 from cms.cms_version_wrong_answers w where w.version_id = cur.version_id and w.tag = 'misconception'
                     and (w.mc_row_id is null or not exists (
                       select 1 from cms.cms_row_misconceptions m join cms.cms_question_content_rows l on l.row_id = m.row_id and l.version_id = cur.version_id
                        where m.row_id = w.mc_row_id and m.item_no = w.mc_item_no and m.status = 'active')))
    union all
    select 'science_type_missing', null where cur.subject = 'science'
       and (select v.science_question_type from cms.cms_question_versions v where v.version_id = cur.version_id) is null
    union all
    select 'science_concept_error_row_not_linked', null where cur.subject = 'science'
       and exists (select 1 from cms.cms_version_wrong_answers w where w.version_id = cur.version_id and w.tag = 'concept_error'
                     and (w.target_row_id is null or not exists (select 1 from cms.cms_question_content_rows l where l.version_id = cur.version_id and l.row_id = w.target_row_id)))
    union all
    -- 0056 (E3): English
    select b.code, b.detail from cms.cms_question_versions v cross join lateral cms.cms_english_blockers(v) b
     where cur.subject = 'grammar' and v.version_id = cur.version_id
  ) r;
