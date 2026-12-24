-- Take migration 0085 (Science concept import) back off a database, back to 0084 exactly (docs/science-concept-import.md).
-- Needs Sambit's go; run as cms_owner, and only with the branch not merged or reverted (the merged importer and db:verify expect 0085).
--   psql "<cms_owner url>" -v ON_ERROR_STOP=1 -f scripts/sql/rollback-0085.sql
-- STOPS (changes nothing) once any science_concepts import exists or any row has a core tag: from then on 0085 stays and an import
-- is undone with scripts/sql/rollback-science-concepts-import.sql. Drops core / core_status, restores the 0081 import kinds and
-- removes the 0085 row from cms_schema_migrations. One transaction: all or nothing.
\set ON_ERROR_STOP on
begin;
do $$
declare n int;
begin
  if not exists (select 1 from cms.cms_schema_migrations where file_name = '0085_science_concept_import.sql') then
    raise exception '0085 is not applied here. Nothing changed.';
  end if;
  select count(*) into n from cms.cms_imports where kind = 'science_concepts';
  if n > 0 then raise exception '% science_concepts import(s) exist: 0085 stays (roll the import back with rollback-science-concepts-import.sql). Nothing changed.', n; end if;
  select count(*) into n from cms.cms_content_rows where core is not null;
  if n > 0 then raise exception '% content row(s) have a core tag. Nothing changed.', n; end if;
end $$;
alter table cms.cms_content_rows drop constraint cms_content_rows_core_status;
alter table cms.cms_content_rows drop column core_status, drop column core;
alter table cms.cms_imports drop constraint cms_imports_kind_check;
alter table cms.cms_imports add constraint cms_imports_kind_check check (kind in (
  'chapter', 'topics', 'seed', 'sources', 'book', 'originality', 'proposals', 'figures', 'updates', 'upload', 'science', 'science_rationalise',
  'tier_recompute', 'held_out', 'held_out_place', 'concept_class', 'book_chapters', 'course_upload', 'generation_pack', 'micro_concepts', 'discovery',
  'images', 'mapping'));
delete from cms.cms_schema_migrations where file_name = '0085_science_concept_import.sql';
commit;
\echo 0085 rolled back
