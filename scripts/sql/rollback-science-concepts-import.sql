-- Roll back an import:science-concepts run (0085; docs/science-concept-import.md). Needs Sambit's go; run as cms_owner under the
-- work lease, never while another session holds it.
--   psql "<cms_owner url>" -v ON_ERROR_STOP=1 -v imports=1801 -v dry=1 -f scripts/sql/rollback-science-concepts-import.sql   (dry run)
--   psql "<cms_owner url>" -v ON_ERROR_STOP=1 -v imports=1801 -f scripts/sql/rollback-science-concepts-import.sql             (for real)
-- Works from the import's own record (cms_imports.counts -> 'created'). Retire, never delete (catalogue rule): IDs stay and are never
-- reused, so a later re-import needs new IDs.
--   * content rows the import made: RETIRED, unless a question links them, they got misconception items, or they were changed after
--     the import (any audit row other than the import's 'create'); those are KEPT and listed;
--   * proposed topic–class links it made and still proposed: retired;
--   * topics it made: RETIRED when none of their content rows is still active and nothing else uses them (questions, versions,
--     concepts, typical sets, patterns, source items, course items, prerequisites); else KEPT and listed. Their class links and
--     order rows stay as history;
--   * chapters it made: retired when all their topics are retired; else kept.
-- The ST reservation stays 'used'. One audit row per retired item (action retire / review_status). The import gets result
-- 'failed' and rolled_back_at in error_report. dry=1: everything runs and is reported, then ROLLBACK. One transaction.
\set ON_ERROR_STOP on
\if :{?dry}
\else
\set dry false
\endif
begin;
create temp table rb_imp on commit drop as
  select i.import_id, i.counts -> 'created' as created from cms.cms_imports i
   where i.import_id in (select x::bigint from unnest(string_to_array(:'imports', ',')) x where btrim(x) <> '');
do $$
declare bad text;
begin
  if not exists (select 1 from rb_imp) then raise exception 'Say which imports: -v imports=1801. Nothing changed.'; end if;
  select string_agg(i.import_id::text, ', ') into bad from rb_imp r join cms.cms_imports i using (import_id)
   where i.kind <> 'science_concepts' or r.created is null or jsonb_path_exists(coalesce(i.error_report, 'null'::jsonb), 'lax $.rolled_back_at');
  if bad is not null then raise exception 'Not a science_concepts import with a created list, or already rolled back: %. Nothing changed.', bad; end if;
end $$;
\set label '''runbook rollback-science-concepts-import.sql'''

-- rows
create temp table rb_rows on commit drop as
select r.row_id, r.topic_id, x.import_id,
       case when r.retired_at is not null then 'already retired'
            when exists (select 1 from cms.cms_question_content_rows l where l.row_id = r.row_id) then 'linked to a question'
            when exists (select 1 from cms.cms_row_misconceptions m where m.row_id = r.row_id) then 'has misconception items'
            when exists (select 1 from cms.cms_reviews v where v.target_table = 'cms_content_rows' and v.target_id = r.row_id
                          and not (v.action = 'create' and v.import_id = x.import_id)) then 'changed after the import' end as keep_why
  from rb_imp x cross join lateral jsonb_array_elements_text(x.created -> 'rows') e(row_id)
  join cms.cms_content_rows r on r.row_id = e.row_id and r.import_id = x.import_id;
update cms.cms_content_rows c set retired_at = now(), retired_reason = 'rollback of science_concepts import ' || b.import_id, updated_at = now()
  from rb_rows b where b.row_id = c.row_id and b.keep_why is null;
insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_label, import_id)
  select 'catalogue', 'cms_content_rows', row_id, 'retire', 'rollback of science_concepts import ' || import_id,
         jsonb_build_object('retired', jsonb_build_object('before', false, 'after', true)), :label, import_id from rb_rows where keep_why is null;

-- proposed links
create temp table rb_props on commit drop as
select p.topic_id, p.class, x.import_id from rb_imp x cross join lateral jsonb_array_elements_text(x.created -> 'proposals') e(k)
  join cms.cms_topic_class_proposals p on p.topic_id = split_part(e.k, '|', 1) and p.class = split_part(e.k, '|', 2)::int and p.import_id = x.import_id and p.status = 'proposed';
update cms.cms_topic_class_proposals p set status = 'retired', decided_at = now() from rb_props b where b.topic_id = p.topic_id and b.class = p.class;
insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_label, import_id)
  select 'catalogue', 'cms_topic_class_proposals', topic_id || ' · class ' || class, 'review_status', 'rollback of science_concepts import ' || import_id,
         jsonb_build_object('status', jsonb_build_object('before', 'proposed', 'after', 'retired')), :label, import_id from rb_props;

-- topics
create temp table rb_topics on commit drop as
select t.topic_id, x.import_id,
       case when t.status = 'retired' then 'already retired'
            when exists (select 1 from cms.cms_content_rows r where r.topic_id = t.topic_id and r.retired_at is null) then 'has active content rows'
            when exists (select 1 from cms.cms_questions q where q.topic_id = t.topic_id) or exists (select 1 from cms.cms_question_versions v where v.topic_id = t.topic_id) then 'has questions'
            when exists (select 1 from cms.cms_concepts c where c.topic_id = t.topic_id) or exists (select 1 from cms.cms_typical_sets s where s.topic_id = t.topic_id)
              or exists (select 1 from cms.cms_patterns p where p.topic_id = t.topic_id) or exists (select 1 from cms.cms_source_items s where s.topic_id = t.topic_id)
              or exists (select 1 from cms.cms_concept_prereq_topics c where c.topic_id = t.topic_id) or exists (select 1 from cms.cms_course_topic_items c where c.topic_id = t.topic_id)
              or exists (select 1 from cms.cms_topic_prereqs p where p.topic_id = t.topic_id or p.prereq_topic_id = t.topic_id) then 'used elsewhere (concepts, sets, patterns, sources, courses or prerequisites)' end as keep_why
  from rb_imp x cross join lateral jsonb_array_elements_text(x.created -> 'topics') e(topic_id) join cms.cms_topics t on t.topic_id = e.topic_id;
update cms.cms_topics t set status = 'retired' from rb_topics b where b.topic_id = t.topic_id and b.keep_why is null;
insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_label, import_id)
  select 'catalogue', 'cms_topics', topic_id, 'retire', 'rollback of science_concepts import ' || import_id,
         jsonb_build_object('status', jsonb_build_object('before', 'active', 'after', 'retired')), :label, import_id from rb_topics where keep_why is null;

-- chapters
create temp table rb_chapters on commit drop as
select c.chapter_id, x.import_id,
       case when c.status = 'retired' then 'already retired'
            when exists (select 1 from cms.cms_topics t where t.chapter_id = c.chapter_id and t.status = 'active') then 'has active topics' end as keep_why
  from rb_imp x cross join lateral jsonb_array_elements_text(x.created -> 'chapters') e(chapter_id) join cms.cms_chapters c on c.chapter_id = e.chapter_id;
update cms.cms_chapters c set status = 'retired' from rb_chapters b where b.chapter_id = c.chapter_id and b.keep_why is null;
insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_label, import_id)
  select 'catalogue', 'cms_chapters', chapter_id, 'retire', 'rollback of science_concepts import ' || import_id,
         jsonb_build_object('status', jsonb_build_object('before', 'active', 'after', 'retired')), :label, import_id from rb_chapters where keep_why is null;

update cms.cms_imports i set result = 'failed',
       error_report = coalesce(error_report, '{}'::jsonb) || jsonb_build_object('rolled_back_at', now(), 'by', 'runbook rollback-science-concepts-import.sql',
         'retired', jsonb_build_object('rows', (select count(*) from rb_rows b where b.import_id = i.import_id and b.keep_why is null),
                                       'topics', (select count(*) from rb_topics b where b.import_id = i.import_id and b.keep_why is null),
                                       'chapters', (select count(*) from rb_chapters b where b.import_id = i.import_id and b.keep_why is null),
                                       'proposals', (select count(*) from rb_props b where b.import_id = i.import_id)),
         'kept', (select count(*) from rb_rows b where b.import_id = i.import_id and b.keep_why is not null and b.keep_why <> 'already retired')
               + (select count(*) from rb_topics b where b.import_id = i.import_id and b.keep_why is not null and b.keep_why <> 'already retired'))
 where import_id in (select import_id from rb_imp);
select 'kept row ' || row_id || ': ' || keep_why as kept from rb_rows where keep_why is not null and keep_why <> 'already retired'
union all select 'kept topic ' || topic_id || ': ' || keep_why from rb_topics where keep_why is not null and keep_why <> 'already retired'
union all select 'kept chapter ' || chapter_id || ': ' || keep_why from rb_chapters where keep_why is not null and keep_why <> 'already retired';
select (case when :'dry'::boolean then 'DRY RUN (rolled back): would retire ' else 'retired ' end)
       || (select count(*) from rb_rows where keep_why is null) || ' rows, ' || (select count(*) from rb_topics where keep_why is null) || ' topics, '
       || (select count(*) from rb_chapters where keep_why is null) || ' chapters, ' || (select count(*) from rb_props) || ' proposed links' as result;
\if :dry
rollback;
\echo dry run: nothing changed
\else
commit;
\echo science_concepts import rolled back
\endif
