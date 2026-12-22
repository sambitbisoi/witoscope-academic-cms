-- Class levels: recalculate only what changed (Sambit, 22 Dec 2026; CMS-updates/2026-12-22-origin-phase1/perf/findings.md fixes 1–3;
-- fix 4 is in the bulk scripts). Schema cms only. Adds two internal tables and functions; replaces the 0082 statement triggers
-- and recalculation functions. The rule (cms_micro_class_levels_fresh, cms_shape_key_fresh) is unchanged and stays the reference.
-- No question, version, mapping or catalogue row changes; the last statement recalculates once (expected: no level changes).
--
--  Why     0082 recalculated EVERY class level and every Math shape key at the commit of any Math change, so a Math import
--          commit, a mapping decision or a retire paid the full cost (about 1 s on real today, about 3–4 s at 26,000 Math
--          questions), and with stale statistics the planner chose nested loops (27–99 s per back-fill unit on 22 Dec).
--  Fix 1   Skip: a question change marks the question only if it can change a level or a shape key: it has a mapping (any run),
--          a hand link, a stored contribution or a shape key. A new, unmapped question (imports, packs, Generate similar)
--          marks nothing: no recalculation at its commit.
--  Fix 2   Incremental: cms_levels_contrib stores each counted book question's contribution (question × micro-concept × class:
--          origin, strong, weak), i.e. cms_micro_level_links collapsed per question. At commit: the dirty questions'
--          contributions are rebuilt; the micro-concepts they had or now have, plus any micro-concept changed itself (a
--          discovery group decided, an MCR added or retired), are recalculated from the contributions (cms_levels_calc, same
--          rule as cms_micro_class_levels_fresh); only the dirty questions' shape keys are refreshed. Rare, wide changes (a
--          discovery run's status, more than 2,000 questions or 500 micro-concepts) and cms_levels_recalc() itself do the full
--          recalculation, which also rebuilds every contribution. A topic or concept class change recalculates only the
--          micro-concepts of that topic / concept. A mapping run's own active flag feeds no class level (the views read each
--          question's active mapping), so it no longer asks for a recalculation.
--  Fix 3   Nested loops are switched off only while contributions are built from the links view (the statement whose plan
--          went bad with stale statistics: 48.5 s → 0.15 s). The shape-key update keeps the default plan (it went 0.10 s → 18 s
--          with nested loops off).
--  Check   db:verify compares the stored levels, contributions and shape keys with a fresh full calculation from the views.
--
--  Tables  cms_levels_contrib (question_id, key, class, origin, strong, weak)   internal; rebuilt by the full recalculation.
--          cms_levels_dirty (kind, id)                                         rows live only inside the transaction that wrote
--                                                                              them (the commit-time recalculation deletes them).
--                   kind 'q' a question; 'k' a micro-concept that changed itself (its linked questions are rebuilt too);
--                   'c' a micro-concept whose concept / topic classes changed (only its own six rows: no question work).
--  Functions (internal, no PUBLIC): cms_levels_calc(keys), cms_levels_apply(keys), cms_levels_contrib_all(),
--          cms_levels_contrib_for(questions), cms_levels_shape(questions), cms_levels_recalc_part(questions, keys),
--          cms_levels_request(), cms_levels_mark_questions(ids), cms_levels_mark_keys(keys), and the touch triggers.
--          cms_levels_recalc() and cms_levels_mark() keep their names (full recalculation / "recalculate everything").

-- ---------------------------------------------------------------- tables
create table cms.cms_levels_contrib (
  question_id text not null,
  key         text not null,
  class       integer not null check (class between 1 and 6),
  origin      text not null check (origin in ('ncert', 'dav')),
  strong      boolean not null,
  weak        boolean not null,
  primary key (question_id, key, class)
);
create index cms_levels_contrib_key on cms.cms_levels_contrib (key);
alter table cms.cms_levels_contrib enable row level security;
create policy cms_admin_only on cms.cms_levels_contrib to authenticated
  using (cms.cms_is_admin((select cms.cms_current_uid()))) with check (cms.cms_is_admin((select cms.cms_current_uid())));

create table cms.cms_levels_dirty (
  kind text not null check (kind in ('q', 'k', 'c')),
  id   text not null,
  primary key (kind, id)
);
alter table cms.cms_levels_dirty enable row level security;
create policy cms_admin_only on cms.cms_levels_dirty to authenticated
  using (cms.cms_is_admin((select cms.cms_current_uid()))) with check (cms.cms_is_admin((select cms.cms_current_uid())));
-- read-only for the admin, like every cms table (0082 cms_micro_class_levels, cms_levels_state); written only by the owner's functions
grant select on cms.cms_levels_contrib, cms.cms_levels_dirty to authenticated;

-- ---------------------------------------------------------------- the rule, from the stored contributions (keys null = all)
-- Same rule as cms_micro_class_levels_fresh (0082): core when a strong link of a DAV / NCERT book question exists for the class;
-- noncore when only low links, or the micro-concept's concept / topic is taught in the class; else none.
create function cms.cms_levels_calc(p_keys text[])
  returns table (key text, class integer, kind text, micro_id text, group_pk bigint, calc_value text, n_dav integer, n_ncert integer, n_low integer, via_concept boolean)
  language sql stable set search_path = ''
as $$
  with u as (select u.key, u.kind, u.micro_id, u.group_pk, u.concept_id from cms.cms_micro_level_universe u where p_keys is null or u.key = any (p_keys)),
  st as (
    select c.key, c.class,
           count(*) filter (where c.strong and c.origin = 'dav')::int as n_dav,
           count(*) filter (where c.strong and c.origin = 'ncert')::int as n_ncert,
           bool_or(c.strong) as any_strong,
           count(*) filter (where c.weak)::int as n_low_links
      from cms.cms_levels_contrib c where p_keys is null or c.key = any (p_keys) group by c.key, c.class),
  cc as (
    select distinct u.key, x.cls
      from u join cms.cms_concepts c on c.concept_id = u.concept_id
      cross join lateral (select c.class as cls union select t.class from cms.cms_topics t where t.topic_id = c.topic_id
                          union select tc.class from cms.cms_topic_classes tc where tc.topic_id = c.topic_id) x
     where x.cls between 1 and 6)
  select u.key, k.class, u.kind, u.micro_id, u.group_pk,
         case when coalesce(st.any_strong, false) then 'core'
              when st.key is not null or cc.key is not null then 'noncore' else 'none' end,
         coalesce(st.n_dav, 0), coalesce(st.n_ncert, 0),
         case when coalesce(st.any_strong, false) then 0 else coalesce(st.n_low_links, 0) end,
         cc.key is not null
    from u
    cross join generate_series(1, 6) k(class)
    left join st on st.key = u.key and st.class = k.class
    left join cc on cc.key = u.key and cc.cls = k.class;
$$;
revoke execute on function cms.cms_levels_calc(text[]) from public;

-- ---------------------------------------------------------------- store the levels of some keys (null = all), manual values kept
create function cms.cms_levels_apply(p_keys text[])
  returns jsonb language plpgsql set search_path = ''
as $$
declare
  n_ins int := 0; n_upd int := 0; n_out int := 0; n_carried int := 0; r record; tgt text;
begin
  if p_keys is null or cardinality(p_keys) > 0 then
    with m as (
      merge into cms.cms_micro_class_levels s
      using (select * from cms.cms_levels_calc(p_keys)) t
         on s.key = t.key and s.class = t.class
      when matched and (s.calc_value, s.n_dav, s.n_ncert, s.n_low, s.via_concept, s.in_scope) is distinct from (t.calc_value, t.n_dav, t.n_ncert, t.n_low, t.via_concept, true) then
        update set calc_value = t.calc_value, n_dav = t.n_dav, n_ncert = t.n_ncert, n_low = t.n_low, via_concept = t.via_concept, in_scope = true, calc_at = now()
      when not matched by target then
        insert (key, class, kind, micro_id, group_pk, calc_value, n_dav, n_ncert, n_low, via_concept, in_scope, calc_at)
        values (t.key, t.class, t.kind, t.micro_id, t.group_pk, t.calc_value, t.n_dav, t.n_ncert, t.n_low, t.via_concept, true, now())
      when not matched by source and s.in_scope and (p_keys is null or s.key = any (p_keys)) then
        update set in_scope = false, calc_at = now()
      returning merge_action() as act, s.in_scope as scope)
    select count(*) filter (where act = 'INSERT'), count(*) filter (where act = 'UPDATE' and scope), count(*) filter (where act = 'UPDATE' and not scope)
      into n_ins, n_upd, n_out from m;
  end if;
  -- a group that became an MCR: its manual values move to the MCR (unchanged from 0082; out-of-scope group rows with a manual
  -- value are few, so this runs every time)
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
  return jsonb_build_object('inserted', n_ins, 'updated', n_upd, 'out_of_scope', n_out, 'manual_carried', n_carried);
end;
$$;
revoke execute on function cms.cms_levels_apply(text[]) from public;

-- ---------------------------------------------------------------- contributions (fix 3: nested loops off for these statements only)
create function cms.cms_levels_contrib_all()
  returns integer language plpgsql set search_path = ''
  set enable_nestloop = off
as $$
declare n int;
begin
  delete from cms.cms_levels_contrib;
  insert into cms.cms_levels_contrib (question_id, key, class, origin, strong, weak)
  select l.question_id, l.key, l.class, min(l.origin), bool_or(l.strong), bool_or(not l.strong)
    from cms.cms_micro_level_links l group by l.question_id, l.key, l.class;
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke execute on function cms.cms_levels_contrib_all() from public;

-- rebuild the given questions' contributions; returns every key they had before or have now
create function cms.cms_levels_contrib_for(p_questions text[])
  returns text[] language plpgsql set search_path = ''
  set enable_nestloop = off
as $$
declare k_old text[]; k_new text[];
begin
  with d as (delete from cms.cms_levels_contrib where question_id = any (p_questions) returning key)
  select coalesce(array_agg(distinct key), '{}') into k_old from d;
  with i as (
    insert into cms.cms_levels_contrib (question_id, key, class, origin, strong, weak)
    select l.question_id, l.key, l.class, min(l.origin), bool_or(l.strong), bool_or(not l.strong)
      from cms.cms_micro_level_links l where l.question_id = any (p_questions) group by l.question_id, l.key, l.class
    returning key)
  select coalesce(array_agg(distinct key), '{}') into k_new from i;
  return array(select distinct x from unnest(k_old || k_new) x);
end;
$$;
revoke execute on function cms.cms_levels_contrib_for(text[]) from public;

-- ---------------------------------------------------------------- shape keys of some questions (null = all); default plan
create function cms.cms_levels_shape(p_questions text[])
  returns integer language plpgsql set search_path = ''
as $$
declare n int; n2 int;
begin
  if p_questions is null then
    update cms.cms_questions q set shape_key = f.shape_key from cms.cms_shape_key_fresh f
     where f.question_id = q.question_id and q.shape_key is distinct from f.shape_key;
    get diagnostics n = row_count;
    update cms.cms_questions set shape_key = null
     where shape_key is not null and not (subject = 'math' and bank = 'production' and retired_at is null);
  else
    update cms.cms_questions q set shape_key = f.shape_key from cms.cms_shape_key_fresh f
     where f.question_id = any (p_questions) and f.question_id = q.question_id and q.shape_key is distinct from f.shape_key;
    get diagnostics n = row_count;
    update cms.cms_questions set shape_key = null
     where question_id = any (p_questions) and shape_key is not null and not (subject = 'math' and bank = 'production' and retired_at is null);
  end if;
  get diagnostics n2 = row_count;
  return n + n2;
end;
$$;
revoke execute on function cms.cms_levels_shape(text[]) from public;

-- ---------------------------------------------------------------- full recalculation (same name as 0082)
create or replace function cms.cms_levels_recalc()
  returns jsonb language plpgsql set search_path = ''
as $$
declare n_contrib int; res jsonb;
begin
  n_contrib := cms.cms_levels_contrib_all();
  res := cms.cms_levels_apply(null);
  return res || jsonb_build_object('mode', 'full', 'contributions', n_contrib, 'shape_keys', cms.cms_levels_shape(null));
end;
$$;

-- ---------------------------------------------------------------- incremental recalculation
create function cms.cms_levels_recalc_part(p_questions text[], p_keys text[], p_class_keys text[] default '{}')
  returns jsonb language plpgsql set search_path = ''
as $$
declare q text[]; k text[]; res jsonb;
begin
  q := coalesce(p_questions, '{}');
  k := coalesce(p_keys, '{}');
  -- a micro-concept changed itself: the questions linked to it may now count elsewhere (a group became an MCR) or not at all
  if cardinality(k) > 0 then
    q := array(select distinct x from unnest(q || array(select c.question_id from cms.cms_levels_contrib c where c.key = any (k))
                                                 || array(select i.question_id from cms.cms_question_micro_idents i where i.key = any (k))) x);
  end if;
  if cardinality(q) > 2000 or cardinality(k) > 500 then
    return cms.cms_levels_recalc() || jsonb_build_object('why_full', format('%s questions, %s micro-concepts changed', cardinality(q), cardinality(k)));
  end if;
  if cardinality(q) > 0 then
    k := array(select distinct x from unnest(k || cms.cms_levels_contrib_for(q)) x);
  end if;
  -- concept / topic classes changed: those micro-concepts' own rows only
  k := array(select distinct x from unnest(k || coalesce(p_class_keys, '{}')) x);
  res := cms.cms_levels_apply(k);
  return res || jsonb_build_object('mode', 'part', 'questions', cardinality(q), 'keys', cardinality(k),
                                   'shape_keys', case when cardinality(q) > 0 then cms.cms_levels_shape(q) else 0 end);
end;
$$;
revoke execute on function cms.cms_levels_recalc_part(text[], text[], text[]) from public;

-- ---------------------------------------------------------------- asking for a recalculation at commit
-- request: once per transaction, touch cms_levels_state (its deferred trigger recalculates at commit)
create function cms.cms_levels_request() returns void language plpgsql set search_path = ''
as $$
begin
  if current_setting('cms.levels_marked', true) is distinct from txid_current()::text then
    perform set_config('cms.levels_marked', txid_current()::text, true);
    update cms.cms_levels_state set dirty_txid = txid_current() where id = 1;
  end if;
end;
$$;
revoke execute on function cms.cms_levels_request() from public;

-- everything (same name as 0082): a discovery run's status
create or replace function cms.cms_levels_mark() returns void language plpgsql set search_path = ''
as $$
begin
  perform set_config('cms.levels_all', 'on', true);
  perform cms.cms_levels_request();
end;
$$;

-- fix 1: only questions that can change a level or a shape key
create function cms.cms_levels_mark_questions(p_ids text[]) returns void language plpgsql set search_path = ''
as $$
declare n int;
begin
  insert into cms.cms_levels_dirty (kind, id)
  select distinct 'q', x from unnest(p_ids) x
   where x is not null
     and (exists (select 1 from cms.cms_question_mappings m where m.question_id = x)
          or exists (select 1 from cms.cms_question_micro_concepts h where h.question_id = x)
          or exists (select 1 from cms.cms_levels_contrib c where c.question_id = x)
          or exists (select 1 from cms.cms_questions q where q.question_id = x and q.shape_key is not null))
  on conflict do nothing;
  get diagnostics n = row_count;
  if n > 0 then perform cms.cms_levels_request(); end if;
end;
$$;
revoke execute on function cms.cms_levels_mark_questions(text[]) from public;

create function cms.cms_levels_mark_keys(p_keys text[], p_kind text default 'k') returns void language plpgsql set search_path = ''
as $$
declare n int;
begin
  insert into cms.cms_levels_dirty (kind, id) select distinct p_kind, x from unnest(p_keys) x where x is not null on conflict do nothing;
  get diagnostics n = row_count;
  if n > 0 then perform cms.cms_levels_request(); end if;
end;
$$;
revoke execute on function cms.cms_levels_mark_keys(text[], text) from public;

-- at commit (SECURITY DEFINER: fires as the session's role, as in 0082)
create or replace function cms.cms_levels_recalc_trg() returns trigger language plpgsql security definer set search_path = ''
as $$
declare res jsonb; t0 timestamptz := clock_timestamp();
begin
  if current_setting('cms.levels_all', true) = 'on' then
    res := cms.cms_levels_recalc();
  else
    res := cms.cms_levels_recalc_part(array(select id from cms.cms_levels_dirty where kind = 'q'), array(select id from cms.cms_levels_dirty where kind = 'k'),
                                      array(select id from cms.cms_levels_dirty where kind = 'c'));
  end if;
  delete from cms.cms_levels_dirty;   -- only this transaction's rows are visible
  update cms.cms_levels_state set recalc_at = now(),
         last_result = res || jsonb_build_object('ms', round(extract(epoch from clock_timestamp() - t0) * 1000)) where id = 1;
  -- a later change in the same commit (e.g. the origin fill of a new Math question, also deferred) asks again
  perform set_config('cms.levels_marked', '', true);
  perform set_config('cms.levels_all', '', true);
  return null;
end;
$$;

-- ---------------------------------------------------------------- touch triggers (replace 0082's)
-- question-level: mapping links, mappings, hand links (one function; the question comes from the row or its mapping)
create function cms.cms_levels_touch_links() returns trigger language plpgsql set search_path = ''
as $$
declare ids text[];
begin
  if tg_table_name = 'cms_question_mapping_links' then
    if tg_op = 'INSERT' then ids := array(select m.question_id from new_rows n join cms.cms_question_mappings m on m.mapping_id = n.mapping_id);
    elsif tg_op = 'DELETE' then ids := array(select m.question_id from old_rows o join cms.cms_question_mappings m on m.mapping_id = o.mapping_id);
    else ids := array(select m.question_id from new_rows n join cms.cms_question_mappings m on m.mapping_id = n.mapping_id
                      union select m.question_id from old_rows o join cms.cms_question_mappings m on m.mapping_id = o.mapping_id);
    end if;
  elsif tg_op = 'INSERT' then ids := array(select n.question_id from new_rows n);
  elsif tg_op = 'DELETE' then ids := array(select o.question_id from old_rows o);
  else ids := array(select n.question_id from new_rows n union select o.question_id from old_rows o);
  end if;
  perform cms.cms_levels_mark_questions(ids);
  return null;
end;
$$;
revoke execute on function cms.cms_levels_touch_links() from public;

drop trigger cms_levels_touch on cms.cms_question_mapping_links;
drop trigger cms_levels_touch on cms.cms_question_mappings;
drop trigger cms_levels_touch on cms.cms_question_micro_concepts;
create trigger cms_levels_touch_ins after insert on cms.cms_question_mapping_links referencing new table as new_rows for each statement execute function cms.cms_levels_touch_links();
create trigger cms_levels_touch_upd after update on cms.cms_question_mapping_links referencing old table as old_rows new table as new_rows for each statement execute function cms.cms_levels_touch_links();
create trigger cms_levels_touch_del after delete on cms.cms_question_mapping_links referencing old table as old_rows for each statement execute function cms.cms_levels_touch_links();
create trigger cms_levels_touch_ins after insert on cms.cms_question_mappings referencing new table as new_rows for each statement execute function cms.cms_levels_touch_links();
create trigger cms_levels_touch_upd after update on cms.cms_question_mappings referencing old table as old_rows new table as new_rows for each statement execute function cms.cms_levels_touch_links();
create trigger cms_levels_touch_del after delete on cms.cms_question_mappings referencing old table as old_rows for each statement execute function cms.cms_levels_touch_links();
create trigger cms_levels_touch_ins after insert on cms.cms_question_micro_concepts referencing new table as new_rows for each statement execute function cms.cms_levels_touch_links();
create trigger cms_levels_touch_upd after update on cms.cms_question_micro_concepts referencing old table as old_rows new table as new_rows for each statement execute function cms.cms_levels_touch_links();
create trigger cms_levels_touch_del after delete on cms.cms_question_micro_concepts referencing old table as old_rows for each statement execute function cms.cms_levels_touch_links();

-- questions (same condition as 0082), now marking only the questions concerned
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

create or replace function cms.cms_levels_touch_versions() returns trigger language plpgsql set search_path = ''
as $$
declare ids text[];
begin
  ids := array(select distinct n.question_id from new_rows n join old_rows o on o.version_id = n.version_id
                 join cms.cms_questions q on q.question_id = n.question_id and q.subject = 'math' and q.current_version = n.version_no
                where (n.math_difficulty, n.is_pure_fact, n.reading, n.has_irrelevant_info, n.steps, n.working_memory, n.inhibition, n.visual,
                       n.strategy, n.strategy_type, n.strategy_type_2, n.insight_id, n.attributes_pending)
                      is distinct from
                      (o.math_difficulty, o.is_pure_fact, o.reading, o.has_irrelevant_info, o.steps, o.working_memory, o.inhibition, o.visual,
                       o.strategy, o.strategy_type, o.strategy_type_2, o.insight_id, o.attributes_pending));
  if cardinality(ids) > 0 then perform cms.cms_levels_mark_questions(ids); end if;
  return null;
end;
$$;

-- key-level: discovery groups (status, the MCR it became or equals, kind, concept, run) and MCRs (status, concept)
create function cms.cms_levels_touch_groups() returns trigger language plpgsql set search_path = ''
as $$
declare ks text[];
begin
  if tg_op = 'INSERT' then
    ks := array(select 'G' || n.group_pk from new_rows n where n.kind = 'micro_concept');
  elsif tg_op = 'DELETE' then
    ks := array(select x from old_rows o cross join lateral (values ('G' || o.group_pk), (o.result_micro_id), (o.existing_match_micro_id)) v(x) where x is not null);
  else
    ks := array(select x from new_rows n join old_rows o on o.group_pk = n.group_pk
                 cross join lateral (values ('G' || n.group_pk), (n.result_micro_id), (n.existing_match_micro_id), (o.result_micro_id), (o.existing_match_micro_id)) v(x)
                where x is not null
                  and (n.status, n.result_micro_id, n.existing_match_micro_id, n.kind, n.concept_id, n.run_id)
                      is distinct from (o.status, o.result_micro_id, o.existing_match_micro_id, o.kind, o.concept_id, o.run_id));
  end if;
  if cardinality(ks) > 0 then perform cms.cms_levels_mark_keys(ks); end if;
  return null;
end;
$$;
revoke execute on function cms.cms_levels_touch_groups() from public;

create function cms.cms_levels_touch_micro() returns trigger language plpgsql set search_path = ''
as $$
declare ks text[];
begin
  if tg_op = 'INSERT' then ks := array(select n.micro_id from new_rows n);
  elsif tg_op = 'DELETE' then ks := array(select o.micro_id from old_rows o);
  else ks := array(select n.micro_id from new_rows n join old_rows o on o.micro_id = n.micro_id
                    where (n.status, n.concept_id, n.micro_id) is distinct from (o.status, o.concept_id, o.micro_id));
  end if;
  if cardinality(ks) > 0 then perform cms.cms_levels_mark_keys(ks); end if;
  return null;
end;
$$;
revoke execute on function cms.cms_levels_touch_micro() from public;

drop trigger cms_levels_touch on cms.cms_discovery_groups;
drop trigger cms_levels_touch on cms.cms_micro_concepts;
create trigger cms_levels_touch_ins after insert on cms.cms_discovery_groups referencing new table as new_rows for each statement execute function cms.cms_levels_touch_groups();
create trigger cms_levels_touch_upd after update on cms.cms_discovery_groups referencing old table as old_rows new table as new_rows for each statement execute function cms.cms_levels_touch_groups();
create trigger cms_levels_touch_del after delete on cms.cms_discovery_groups referencing old table as old_rows for each statement execute function cms.cms_levels_touch_groups();
create trigger cms_levels_touch_ins after insert on cms.cms_micro_concepts referencing new table as new_rows for each statement execute function cms.cms_levels_touch_micro();
create trigger cms_levels_touch_upd after update on cms.cms_micro_concepts referencing old table as old_rows new table as new_rows for each statement execute function cms.cms_levels_touch_micro();
create trigger cms_levels_touch_del after delete on cms.cms_micro_concepts referencing old table as old_rows for each statement execute function cms.cms_levels_touch_micro();

-- concept / topic classes: the micro-concepts (MCRs and micro-concept groups) of the concepts concerned, their own rows only ('c')
create function cms.cms_levels_concept_keys(p_concepts text[]) returns text[] language sql stable set search_path = ''
as $$
  select array(select m.micro_id from cms.cms_micro_concepts m where m.concept_id = any (p_concepts)
               union select 'G' || g.group_pk from cms.cms_discovery_groups g where g.kind = 'micro_concept' and g.concept_id = any (p_concepts));
$$;
revoke execute on function cms.cms_levels_concept_keys(text[]) from public;

create function cms.cms_levels_touch_classes() returns trigger language plpgsql set search_path = ''
as $$
declare topics text[]; concepts text[]; ks text[];
begin
  if tg_table_name = 'cms_concepts' then
    -- a subject change moves the concept's micro-concepts in or out of the Math universe: their questions are rebuilt too ('k')
    ks := cms.cms_levels_concept_keys(array(select n.concept_id from new_rows n join old_rows o on o.concept_id = n.concept_id
                                            where (n.subject = 'math' or o.subject = 'math') and n.subject is distinct from o.subject));
    if cardinality(ks) > 0 then perform cms.cms_levels_mark_keys(ks, 'k'); end if;
    concepts := array(select n.concept_id from new_rows n join old_rows o on o.concept_id = n.concept_id
                       where (n.subject = 'math' or o.subject = 'math') and (n.class, n.topic_id) is distinct from (o.class, o.topic_id));
  else
    if tg_table_name = 'cms_topics' then
      topics := array(select n.topic_id from new_rows n join old_rows o on o.topic_id = n.topic_id where n.class is distinct from o.class);
    elsif tg_op = 'INSERT' then topics := array(select n.topic_id from new_rows n);
    elsif tg_op = 'DELETE' then topics := array(select o.topic_id from old_rows o);
    else topics := array(select n.topic_id from new_rows n union select o.topic_id from old_rows o);
    end if;
    if cardinality(topics) = 0 then return null; end if;
    concepts := array(select c.concept_id from cms.cms_concepts c where c.subject = 'math' and c.topic_id = any (topics));
  end if;
  ks := cms.cms_levels_concept_keys(concepts);
  if cardinality(ks) > 0 then perform cms.cms_levels_mark_keys(ks, 'c'); end if;
  return null;
end;
$$;
revoke execute on function cms.cms_levels_touch_classes() from public;

-- a new concept has no micro-concepts yet: inserts need nothing
drop trigger cms_levels_touch on cms.cms_topics;
drop trigger cms_levels_touch on cms.cms_topic_classes;
drop trigger cms_levels_touch_ins on cms.cms_concepts;
drop trigger cms_levels_touch_upd on cms.cms_concepts;
drop function cms.cms_levels_touch_concepts();
create trigger cms_levels_touch_upd after update on cms.cms_topics referencing old table as old_rows new table as new_rows for each statement execute function cms.cms_levels_touch_classes();
create trigger cms_levels_touch_ins after insert on cms.cms_topic_classes referencing new table as new_rows for each statement execute function cms.cms_levels_touch_classes();
create trigger cms_levels_touch_upd after update on cms.cms_topic_classes referencing old table as old_rows new table as new_rows for each statement execute function cms.cms_levels_touch_classes();
create trigger cms_levels_touch_del after delete on cms.cms_topic_classes referencing old table as old_rows for each statement execute function cms.cms_levels_touch_classes();
create trigger cms_levels_touch_upd after update on cms.cms_concepts referencing old table as old_rows new table as new_rows for each statement execute function cms.cms_levels_touch_classes();
-- a mapping run's active flag feeds no class level (the views read each question's active mapping): no recalculation
drop trigger cms_levels_touch on cms.cms_mapping_runs;
-- kept from 0082 (full recalculation): cms_discovery_runs update (a run superseded takes all its groups out of scope).

-- ---------------------------------------------------------------- first recalculation: builds the contributions; levels expected unchanged
update cms.cms_levels_state set recalc_at = now(), last_result = cms.cms_levels_recalc() where id = 1;
