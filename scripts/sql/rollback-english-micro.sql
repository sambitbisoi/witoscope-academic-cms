-- Roll back the English micro-concepts load's micro-concept steps (0086; runbook docs/runbook-english-micro-0086.md). Needs Sambit's go;
-- run as cms_owner under the work lease (CMS_LEASE_HOLDER), never while a Science import holds it.
--   psql "<cms_owner url>" -v what=links -f scripts/sql/rollback-english-micro.sql     step 5: remove the English question ↔ micro-concept links
--   psql "<cms_owner url>" -v what=all   -f scripts/sql/rollback-english-micro.sql     steps 5 + 3: the links, then retire the English micro-concepts
-- English links exist only from this load (none before 0086), so "English" = a link whose micro-concept belongs to an English concept.
-- Links are relationships and are removed; micro-concepts are catalogue rows and are RETIRED, never deleted (their MCR IDs and
-- local refs stay taken: a re-import after a rollback skips them; restore them by hand if they are wanted back).
-- The imports are found by their --what label: "English micro-concepts load: micro-concepts" and "English micro-concepts load: links NN".
-- Keeps every audit row (cms_reviews) and the cms_imports rows (marked failed, with the rollback in error_report), and writes one
-- audit row for the rollback itself. One transaction: all or nothing.
-- STOPS (changes nothing) when an English link was already reviewed or flagged by Sambit, or (what=all) an English micro-concept is no
-- longer Proposed or has a misconception link: those are his decisions and are undone by hand only.
\set ON_ERROR_STOP on
begin;
create temp table rb_what on commit drop as select :'what'::text as what;
do $$
declare n int; w text := (select what from rb_what);
begin
  if w not in ('links', 'all') then raise exception 'what is links or all, not "%": nothing changed.', w; end if;
  if not exists (select 1 from cms.cms_schema_migrations where file_name = '0086_english_micro_concepts.sql') then raise exception '0086 is not applied here: nothing changed.'; end if;
  select count(*) into n from cms.cms_question_micro_concepts l join cms.cms_micro_concepts m on m.micro_id = l.micro_id join cms.cms_concepts c on c.concept_id = m.concept_id
   where c.subject = 'grammar' and (l.reviewed or l.flagged);
  if n > 0 then raise exception '% English link(s) were already reviewed or flagged: stop, nothing changed.', n; end if;
  if w = 'all' then
    select count(*) into n from cms.cms_micro_concepts m join cms.cms_concepts c on c.concept_id = m.concept_id where c.subject = 'grammar' and m.status not in ('proposed', 'retired');
    if n > 0 then raise exception '% English micro-concept(s) are no longer Proposed (decided by Sambit): stop, nothing changed.', n; end if;
    select count(*) into n from cms.cms_micro_concept_misconceptions x join cms.cms_micro_concepts m on m.micro_id = x.micro_id join cms.cms_concepts c on c.concept_id = m.concept_id where c.subject = 'grammar';
    if n > 0 then raise exception '% English micro-concept ↔ misconception link(s) exist: stop, nothing changed.', n; end if;
  end if;
end $$;
create temp table rb_counts on commit drop as
select (select count(*) from cms.cms_question_micro_concepts l join cms.cms_micro_concepts m on m.micro_id = l.micro_id join cms.cms_concepts c on c.concept_id = m.concept_id where c.subject = 'grammar') as links,
       (select count(*) from cms.cms_micro_concepts m join cms.cms_concepts c on c.concept_id = m.concept_id where c.subject = 'grammar' and m.status <> 'retired' and (select what from rb_what) = 'all') as micro;
delete from cms.cms_question_micro_concepts l using cms.cms_micro_concepts m, cms.cms_concepts c
 where m.micro_id = l.micro_id and c.concept_id = m.concept_id and c.subject = 'grammar';
update cms.cms_micro_concepts m set status = 'retired', updated_at = now()
  from cms.cms_concepts c where c.concept_id = m.concept_id and c.subject = 'grammar' and m.status <> 'retired' and (select what from rb_what) = 'all';
update cms.cms_imports set result = 'failed', finished_at = coalesce(finished_at, now()),
       error_report = coalesce(error_report, '{}'::jsonb) || jsonb_build_object('rolled_back_at', now(), 'by', 'runbook rollback-english-micro.sql', 'what', (select what from rb_what))
 where kind = 'micro_concepts' and options ->> 'what' like 'English micro-concepts load%' and coalesce(result, '') <> 'failed'
   and ((select what from rb_what) = 'all' or options ->> 'what' like '%links%');
insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
select 'catalogue', 'cms_micro_concepts', 'english-micro-load', 'retire', 'English micro-concepts load rolled back (runbook, ' || (select what from rb_what) || ')',
       jsonb_build_object('rolled_back', to_jsonb(c)), null, 'runbook rollback' from rb_counts c;
select 'rolled back (' || (select what from rb_what) || '): ' || links || ' English links removed, ' || micro || ' English micro-concepts retired' as result from rb_counts;
commit;
