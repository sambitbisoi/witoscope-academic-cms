-- Take migration 0092 (Review screen + display mapping) back off a database (runbook: CMS-updates/2027-01-02-review-screen/runbook.md).
-- Needs Sambit's go; run as cms_owner, and only with the branch not merged or reverted (the merged app calls the 0092 functions).
--   psql "<cms_owner url>" -v ON_ERROR_STOP=1 -f scripts/sql/rollback-0092.sql
-- 0092 changes no existing object: it only adds 2 tables, 2 views and 12 functions, so dropping them returns the schema to 0091.
-- STOPS (changes nothing) while a display mapping has been uploaded, because the uploaded rows would be lost. Download each
-- subject's mapping first (Display mapping › Download current), then run again with  -v drop_uploads=1 .
-- Approvals and rejects made through the Review screen are ordinary audited approvals (cms_approve_questions,
-- cms_set_micro_concept_status); this script does not undo them. One transaction: all or nothing.
\set ON_ERROR_STOP on
begin;
\if :{?drop_uploads}
select set_config('cms.rollback_0092_drop_uploads', 'yes', true);
\endif
do $$
begin
  if not exists (select 1 from cms.cms_schema_migrations where file_name = '0092_review_screen.sql') then
    raise exception '0092 is not applied here. Nothing changed.';
  end if;
  if exists (select 1 from cms.cms_display_map_uploads)
     and coalesce(current_setting('cms.rollback_0092_drop_uploads', true), '') <> 'yes' then
    raise exception '% display mapping upload(s) exist. Download them first, then re-run with -v drop_uploads=1. Nothing changed.',
      (select count(*) from cms.cms_display_map_uploads);
  end if;
end $$;
-- screen functions
drop function cms.cms_review_reject_item(text, text, text);
drop function cms.cms_review_approve_item(text, text, int, boolean, text[], text);
drop function cms.cms_display_map_save(text, text, jsonb, text);
drop function cms.cms_display_map_export(text);
drop function cms.cms_display_map_check(text, jsonb);
drop function cms.cms_review_search(text);
drop function cms.cms_review_item_info(text, text);
drop function cms.cms_review_question_info(text);
drop function cms.cms_review_item_questions(text, text, int, boolean, int, int);
drop function cms.cms_review_tree(text, int);
-- owner-only helpers
drop function cms.cms_review_cards(text[]);
drop function cms.cms_review_item_ids(text, text, int, boolean);
-- views
drop view cms.cms_review_primary;
drop view cms.cms_review_items;
-- tables (policies and indexes go with them)
drop table cms.cms_display_map_rows;
drop table cms.cms_display_map_uploads;
delete from cms.cms_schema_migrations where file_name = '0092_review_screen.sql';
do $$
begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'cms' and (p.proname like 'cms_review\_%' or p.proname like 'cms_display_map\_%')
                and p.proname <> 'cms_review_queue_counts') then
    raise exception 'a 0092 function is still there (signature changed?). Rolled back, nothing changed.';
  end if;
  raise notice '0092 removed.';
end $$;
commit;
