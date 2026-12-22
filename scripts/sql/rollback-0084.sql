-- Take migration 0084 (NCERT clone import and re-sync) back off a database, back to 0083 exactly
-- (runbook docs/runbook-levels-clones-0083-0084.md). Needs Sambit's go; run as cms_owner under the work lease, and only with
-- the branch not merged or reverted (the merged importer and db:verify expect 0084).
--   psql "<cms_owner url>" -v ON_ERROR_STOP=1 -f scripts/sql/rollback-0084.sql
-- STOPS (changes nothing) while any copied clone mapping exists (copied_from set): roll back the clone imports first
-- (scripts/sql/rollback-clone-import.sql; a clone kept by that script because it was decided on, edited or approved must be
-- handled by hand, with Sambit's go). Lineage (0082) is not touched. Drops the five clone functions and the two
-- cms_question_mappings columns, restores the 0082 view cms_micro_level_links (clones counted again, as in 0083) and the
-- 0083 question trigger function, removes the 0084 row from cms_schema_migrations and recalculates the class levels once.
-- One transaction: all or nothing.
\set ON_ERROR_STOP on
begin;
do $$
declare n int;
begin
  if not exists (select 1 from cms.cms_schema_migrations where file_name = '0084_clone_import.sql') then
    raise exception '0084 is not applied here. Nothing changed.';
  end if;
  select count(*) into n from cms.cms_question_mappings where copied_from is not null;
  if n > 0 then raise exception '% copied clone mapping(s) exist: roll back the clone imports first. Nothing changed.', n; end if;
end $$;
drop function cms.cms_clone_resync(text[], text);
drop function cms.cms_clone_sync_plan(text[]);
drop function cms.cms_clone_links_sig(bigint);
drop function cms.cms_clone_import(text, text, text, bigint);
drop function cms.cms_clone_copy_mapping(text, bigint, boolean, text);
-- the 0082 view (0084 left out clones)
create or replace view cms.cms_micro_level_links with (security_invoker = true) as
select u.key, b.cls as class, i.question_id, q.origin, i.role, i.association, i.source,
       (i.role = 'primary' or i.association in ('high', 'medium')) as strong
  from cms.cms_question_micro_idents i
  join cms.cms_micro_level_universe u on u.key = i.key
  join cms.cms_questions q on q.question_id = i.question_id and q.subject = 'math' and q.bank = 'production' and q.retired_at is null
                           and q.origin in ('ncert', 'dav')
  cross join lateral (select distinct (c ->> 'class')::int as cls from jsonb_array_elements(q.book_citations) c
                       where c ->> 'publisher' in ('NCERT', 'DAV') and c ? 'class') b;

-- the 0083 question trigger function (0084 also watched parent_question_id)
create or replace function cms.cms_levels_touch_questions() returns trigger language plpgsql set search_path = ''
as $$
declare ids text[];
begin
  ids := array(select n.question_id from new_rows n join old_rows o on o.question_id = n.question_id
                where (n.subject = 'math' or o.subject = 'math')
                  and (n.retired_at, n.bank, n.current_version, n.origin, n.book_citations) is distinct from (o.retired_at, o.bank, o.current_version, o.origin, o.book_citations));
  if cardinality(ids) > 0 then perform cms.cms_levels_mark_questions(ids); end if;
  return null;
end;
$$;

alter table cms.cms_question_mappings drop column copied_active, drop column copied_from;
delete from cms.cms_schema_migrations where file_name = '0084_clone_import.sql';
update cms.cms_levels_state set recalc_at = now(), last_result = cms.cms_levels_recalc() where id = 1;
select 'class levels recalculated: ' || last_result::text as result from cms.cms_levels_state;
commit;
\echo 0084 rolled back
