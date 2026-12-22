-- Take migration 0083 (class levels recalculated only for what changed) back off a database, back to 0082 exactly
-- (runbook docs/runbook-levels-clones-0083-0084.md). Needs Sambit's go; run as cms_owner under the work lease, and only with
-- the branch not merged or reverted (the merged db:verify expects 0083). Run scripts/sql/rollback-0084.sql first.
--   psql "<cms_owner url>" -v ON_ERROR_STOP=1 -f scripts/sql/rollback-0083.sql
-- STOPS (changes nothing) while 0084 is applied. 0083 holds no data of its own: cms_levels_contrib and cms_levels_dirty are
-- built from the links, so nothing is lost. Restores the 0082 functions and statement triggers (text generated from
-- 0082_origin_lineage_class_levels.sql), drops what 0083 added, removes the 0083 row from cms_schema_migrations and
-- recalculates the class levels once with the 0082 function (expected: no change). One transaction: all or nothing.
\set ON_ERROR_STOP on
begin;
do $$
begin
  if exists (select 1 from cms.cms_schema_migrations where file_name = '0084_clone_import.sql') then
    raise exception '0084 is still applied: run scripts/sql/rollback-0084.sql first. Nothing changed.';
  end if;
  if not exists (select 1 from cms.cms_schema_migrations where file_name = '0083_levels_incremental.sql') then
    raise exception '0083 is not applied here. Nothing changed.';
  end if;
end $$;
-- 0083 triggers
drop trigger cms_levels_touch_ins on cms.cms_question_mapping_links;
drop trigger cms_levels_touch_upd on cms.cms_question_mapping_links;
drop trigger cms_levels_touch_del on cms.cms_question_mapping_links;
drop trigger cms_levels_touch_ins on cms.cms_question_mappings;
drop trigger cms_levels_touch_upd on cms.cms_question_mappings;
drop trigger cms_levels_touch_del on cms.cms_question_mappings;
drop trigger cms_levels_touch_ins on cms.cms_question_micro_concepts;
drop trigger cms_levels_touch_upd on cms.cms_question_micro_concepts;
drop trigger cms_levels_touch_del on cms.cms_question_micro_concepts;
drop trigger cms_levels_touch_ins on cms.cms_discovery_groups;
drop trigger cms_levels_touch_upd on cms.cms_discovery_groups;
drop trigger cms_levels_touch_del on cms.cms_discovery_groups;
drop trigger cms_levels_touch_ins on cms.cms_micro_concepts;
drop trigger cms_levels_touch_upd on cms.cms_micro_concepts;
drop trigger cms_levels_touch_del on cms.cms_micro_concepts;
drop trigger cms_levels_touch_upd on cms.cms_topics;
drop trigger cms_levels_touch_ins on cms.cms_topic_classes;
drop trigger cms_levels_touch_upd on cms.cms_topic_classes;
drop trigger cms_levels_touch_del on cms.cms_topic_classes;
drop trigger cms_levels_touch_upd on cms.cms_concepts;
-- 0082 function bodies (0083 replaced them)
create or replace function cms.cms_levels_recalc()
  returns jsonb language plpgsql set search_path = ''
as $$
declare
  n_ins int; n_upd int; n_out int; n_carried int := 0; n_shape int; r record; tgt text;
begin
  -- one pass: new rows, changed rows, rows no longer in scope (kept, with their history and manual value)
  with m as (
    merge into cms.cms_micro_class_levels s
    using (select f.key, f.class, u.kind, u.micro_id, u.group_pk, f.calc_value, f.n_dav, f.n_ncert, f.n_low, f.via_concept
             from cms.cms_micro_class_levels_fresh f join cms.cms_micro_level_universe u on u.key = f.key) t
       on s.key = t.key and s.class = t.class
    when matched and (s.calc_value, s.n_dav, s.n_ncert, s.n_low, s.via_concept, s.in_scope) is distinct from (t.calc_value, t.n_dav, t.n_ncert, t.n_low, t.via_concept, true) then
      update set calc_value = t.calc_value, n_dav = t.n_dav, n_ncert = t.n_ncert, n_low = t.n_low, via_concept = t.via_concept, in_scope = true, calc_at = now()
    when not matched by target then
      insert (key, class, kind, micro_id, group_pk, calc_value, n_dav, n_ncert, n_low, via_concept, in_scope, calc_at)
      values (t.key, t.class, t.kind, t.micro_id, t.group_pk, t.calc_value, t.n_dav, t.n_ncert, t.n_low, t.via_concept, true, now())
    when not matched by source and s.in_scope then
      update set in_scope = false, calc_at = now()
    returning merge_action() as act, s.in_scope as scope)
  select count(*) filter (where act = 'INSERT'), count(*) filter (where act = 'UPDATE' and scope), count(*) filter (where act = 'UPDATE' and not scope)
    into n_ins, n_upd, n_out from m;
  -- a group that became an MCR (accepted, accepted as existing, recorded equal to one): its manual values move to the MCR
  for r in
    select s.*, coalesce(g.result_micro_id, g.existing_match_micro_id) as to_micro
      from cms.cms_micro_class_levels s join cms.cms_discovery_groups g on g.group_pk = s.group_pk
     where s.kind = 'group' and not s.in_scope and s.manual_value is not null and coalesce(g.result_micro_id, g.existing_match_micro_id) is not null
  loop
    tgt := r.to_micro;
    update cms.cms_micro_class_levels m set manual_value = r.manual_value, manual_by = r.manual_by, manual_at = r.manual_at,
           manual_note = coalesce(r.manual_note || ' · ', '') || 'carried from group G' || r.group_pk
     where m.key = tgt and m.class = r.class and m.in_scope and m.manual_value is null;
    if found then
      n_carried := n_carried + 1;
      insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
        values ('micro_class_level', 'cms_micro_class_levels', tgt || ' · C' || r.class, 'class_level', 'carried from group G' || r.group_pk || ' (now ' || tgt || ')',
                jsonb_build_object('manual_value', jsonb_build_object('before', null, 'after', r.manual_value), 'from_key', r.key), r.manual_by, 'recalculation');
    end if;
    update cms.cms_micro_class_levels set manual_value = null, manual_by = null, manual_at = null,
           manual_note = coalesce(manual_note || ' · ', '') || 'moved to ' || tgt || ' (' || r.manual_value || ')'
     where key = r.key and class = r.class;
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('micro_class_level', 'cms_micro_class_levels', r.key || ' · C' || r.class, 'class_level', 'group became ' || tgt,
              jsonb_build_object('manual_value', jsonb_build_object('before', r.manual_value, 'after', null), 'to_key', tgt), r.manual_by, 'recalculation');
  end loop;
  -- shape keys
  update cms.cms_questions q set shape_key = f.shape_key from cms.cms_shape_key_fresh f
   where f.question_id = q.question_id and q.shape_key is distinct from f.shape_key;
  get diagnostics n_shape = row_count;
  update cms.cms_questions set shape_key = null
   where shape_key is not null and not (subject = 'math' and bank = 'production' and retired_at is null);
  return jsonb_build_object('inserted', n_ins, 'updated', n_upd, 'out_of_scope', n_out, 'manual_carried', n_carried, 'shape_keys', n_shape);
end;
$$;

create or replace function cms.cms_levels_mark() returns void language plpgsql set search_path = ''
as $$
begin
  if current_setting('cms.levels_marked', true) is distinct from txid_current()::text then
    perform set_config('cms.levels_marked', txid_current()::text, true);
    update cms.cms_levels_state set dirty_txid = txid_current() where id = 1;
  end if;
end;
$$;

create or replace function cms.cms_levels_recalc_trg() returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  update cms.cms_levels_state set recalc_at = now(), last_result = cms.cms_levels_recalc() where id = 1;
  -- a later change in the same commit (e.g. the origin fill of a new Math question, also deferred) asks for another recalculation
  perform set_config('cms.levels_marked', '', true);
  return null;
end;
$$;

create or replace function cms.cms_levels_touch_questions() returns trigger language plpgsql set search_path = ''
as $$
begin
  if exists (select 1 from new_rows n join old_rows o on o.question_id = n.question_id
              where (n.subject = 'math' or o.subject = 'math')
                and (n.retired_at, n.bank, n.current_version, n.origin, n.book_citations) is distinct from (o.retired_at, o.bank, o.current_version, o.origin, o.book_citations)) then
    perform cms.cms_levels_mark();
  end if;
  return null;
end;
$$;

create or replace function cms.cms_levels_touch_versions() returns trigger language plpgsql set search_path = ''
as $$
begin
  if exists (select 1 from new_rows n join old_rows o on o.version_id = n.version_id
               join cms.cms_questions q on q.question_id = n.question_id and q.subject = 'math' and q.current_version = n.version_no
              where (n.math_difficulty, n.is_pure_fact, n.reading, n.has_irrelevant_info, n.steps, n.working_memory, n.inhibition, n.visual,
                     n.strategy, n.strategy_type, n.strategy_type_2, n.insight_id, n.attributes_pending)
                    is distinct from
                    (o.math_difficulty, o.is_pure_fact, o.reading, o.has_irrelevant_info, o.steps, o.working_memory, o.inhibition, o.visual,
                     o.strategy, o.strategy_type, o.strategy_type_2, o.insight_id, o.attributes_pending)) then
    perform cms.cms_levels_mark();
  end if;
  return null;
end;
$$;

-- 0082 statement triggers (0083 replaced them)
create trigger cms_levels_touch after insert or update or delete on cms.cms_question_mapping_links for each statement execute function cms.cms_levels_touch();
create trigger cms_levels_touch after insert or update or delete on cms.cms_question_mappings for each statement execute function cms.cms_levels_touch();
create trigger cms_levels_touch after update on cms.cms_mapping_runs for each statement execute function cms.cms_levels_touch();
create trigger cms_levels_touch after insert or update or delete on cms.cms_question_micro_concepts for each statement execute function cms.cms_levels_touch();
create trigger cms_levels_touch after insert or update or delete on cms.cms_micro_concepts for each statement execute function cms.cms_levels_touch();
create trigger cms_levels_touch after insert or update or delete on cms.cms_discovery_groups for each statement execute function cms.cms_levels_touch();
create trigger cms_levels_touch after insert or update or delete on cms.cms_topic_classes for each statement execute function cms.cms_levels_touch();
create trigger cms_levels_touch after update on cms.cms_topics for each statement execute function cms.cms_levels_touch();
create function cms.cms_levels_touch_concepts() returns trigger language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if exists (select 1 from new_rows n where n.subject = 'math') then perform cms.cms_levels_mark(); end if;
  elsif exists (select 1 from new_rows n join old_rows o on o.concept_id = n.concept_id
                 where (n.subject = 'math' or o.subject = 'math') and (n.class, n.topic_id, n.subject) is distinct from (o.class, o.topic_id, o.subject)) then
    perform cms.cms_levels_mark();
  end if;
  return null;
end;
$$;
revoke execute on function cms.cms_levels_touch_concepts() from public;
create trigger cms_levels_touch_ins after insert on cms.cms_concepts referencing new table as new_rows
  for each statement execute function cms.cms_levels_touch_concepts();
create trigger cms_levels_touch_upd after update on cms.cms_concepts referencing old table as old_rows new table as new_rows
  for each statement execute function cms.cms_levels_touch_concepts();
-- what 0083 added
drop function cms.cms_levels_touch_classes();
drop function cms.cms_levels_concept_keys(text[]);
drop function cms.cms_levels_touch_micro();
drop function cms.cms_levels_touch_groups();
drop function cms.cms_levels_touch_links();
drop function cms.cms_levels_mark_keys(text[], text);
drop function cms.cms_levels_mark_questions(text[]);
drop function cms.cms_levels_request();
drop function cms.cms_levels_recalc_part(text[], text[], text[]);
drop function cms.cms_levels_shape(text[]);
drop function cms.cms_levels_contrib_for(text[]);
drop function cms.cms_levels_contrib_all();
drop function cms.cms_levels_apply(text[]);
drop function cms.cms_levels_calc(text[]);
drop table cms.cms_levels_dirty;
drop table cms.cms_levels_contrib;
delete from cms.cms_schema_migrations where file_name = '0083_levels_incremental.sql';
update cms.cms_levels_state set recalc_at = now(), last_result = cms.cms_levels_recalc() where id = 1;
select 'class levels recalculated with the 0082 function: ' || last_result::text as result from cms.cms_levels_state;
commit;
\echo 0083 rolled back
