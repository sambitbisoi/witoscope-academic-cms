-- Passage model PR 2 (plan docs/plan-2026-12-10-q47-passage-model.md §4, §5; Sambit 10 Dec 2026): Reading passages and their
-- questions in the generation-pack import, passage originality, rollback with passages. Schema cms only; adds only.
--
--  Import     cms_gen_import_passage(p): ONE passage set per call and per transaction: the passage (new, or an existing
--             PSG-… for top-ups) and all its questions, or nothing. Questions go through the existing English writer
--             (cms_gen_write_item_english, unchanged), then get the passage link and comprehension level. No Held-out for
--             passage sets: a CMS error (topic, concept, misconception item, setting …) fails the whole set, recorded as
--             failed, and a re-run tries it again. A new passage needs at least its class minimum of questions
--             (passage_question_counts). Callers: the CMS admin, cms_owner, cms_gen_writer (as the other import functions).
--  Ledger     cms_generation_passages, one row per passage set of a run: imported / failed / dropped / rolled_back.
--             Re-runs: same content = unchanged, different content = changed and never touched (as questions).
--  Originality  cms_passage_originality: result (clear · flagged · near_copy · sources_missing), share of 5-word runs,
--             longest identical run, identical poem lines, closest citation, sources read and missing (citations), tool,
--             thresholds, date. Numbers and citations only, never book text. cms_record_passage_originality writes one
--             (the Mac check, cms_owner; the import). Approval (new trigger) needs a latest result clear or flagged:
--             a near-copy or "sources missing" is never approved. Thresholds: cms_config passage_originality (guesses, to
--             calibrate in the pilot), changed with cms_save_passage_settings.
--  Rollback   cms_gen_rollback (re-created): also by one pass (import_id), and passages: a passage the run (or pass) created
--             is retired only when no live question uses it and it was never approved or edited; others are kept and
--             listed. A pass rolled back marks its ledger rows rolled_back; they stay rolled back in that run (a re-run
--             reports them "rolled_back"; cms_gen_import_batch re-created for that), so a retired question never loses its
--             ledger row. To import them again: roll back the whole run, or a new run label.
--  Settings   cms_gen_config (re-created) also returns the passage settings, for cms_gen_writer (no table rights).
--
-- Re-created bodies = previous migration text + only the substitutions in tests/lib/passage-rederive.ts (REDERIVED_0066).
-- CHECKs are only made wider. Nothing is dropped or renamed.

-- ---------------------------------------------------------------- settings: originality thresholds
insert into cms.cms_config (key, value, note) values
  ('passage_originality',
   '{"prose": {"shingle": 5, "near_copy_run": 15, "near_copy_share": 0.25, "flag_run": 8, "flag_share": 0.10},
     "poem": {"near_copy_lines": 2, "flag_line_words": 5}}',
   'Passage originality thresholds (Sambit 10 Dec 2026; guesses, to calibrate in the pilot): prose near-copy = a run of near_copy_run identical words or near_copy_share of the passage''s shingle-word runs in one source; flagged = flag_run / flag_share. Poem near-copy = near_copy_lines identical lines in a row; flagged = one identical line of flag_line_words or more.');

-- ---------------------------------------------------------------- the generation item ledger: a pass can be rolled back
alter table cms.cms_generation_items drop constraint cms_generation_items_status_check;
alter table cms.cms_generation_items add constraint cms_generation_items_status_check
  check (status in ('imported', 'held', 'failed', 'dropped_near_copy', 'dropped_review', 'dropped_checks', 'rolled_back'));
-- was: (status = 'imported') = (question and version set); a rolled-back item keeps its question for the record
alter table cms.cms_generation_items drop constraint cms_generation_items_check;
alter table cms.cms_generation_items add constraint cms_generation_items_check
  check (status = 'rolled_back' or (status = 'imported') = (question_id is not null and version_id is not null));

-- ---------------------------------------------------------------- passage ledger
create table cms.cms_generation_passages (
  run_id        bigint not null references cms.cms_generation_runs (run_id),
  local_id      text   not null check (local_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$'),
  status        text   not null check (status in ('imported', 'failed', 'dropped', 'rolled_back')),
  content_hash  text   not null check (content_hash ~ '^[0-9a-f]{64}$'),
  passage_id    text   references cms.cms_passages (passage_id),
  created       boolean not null default false,          -- the set made the passage (false: questions added to an existing one)
  question_ids  text[] not null default '{}',
  batch_no      int,
  warnings      jsonb  not null default '[]',
  review        jsonb,
  error         text,
  import_id     bigint references cms.cms_imports (import_id),
  updated_at    timestamptz not null default now(),
  primary key (run_id, local_id),
  check (status not in ('imported', 'rolled_back') or passage_id is not null)
);
create index cms_generation_passages_passage on cms.cms_generation_passages (passage_id) where passage_id is not null;
alter table cms.cms_generation_passages enable row level security;
grant select on cms.cms_generation_passages to authenticated;
create policy cms_admin_only on cms.cms_generation_passages for all to authenticated
  using (cms.cms_is_admin((select cms.cms_current_uid()))) with check (cms.cms_is_admin((select cms.cms_current_uid())));

-- ---------------------------------------------------------------- passage originality (numbers and citations only)
create table cms.cms_passage_originality (
  check_id        bigint generated always as identity primary key,
  version_id      bigint not null references cms.cms_passage_versions (version_id),
  checked_at      timestamptz not null default now(),
  result          text not null check (result in ('clear', 'flagged', 'near_copy', 'sources_missing')),
  similarity      numeric(5, 4) check (similarity between 0 and 1),    -- share of the passage's word runs found in the closest source
  longest_run     int check (longest_run >= 0),                        -- longest run of identical words
  identical_lines int check (identical_lines >= 0),                    -- poems: identical lines found
  closest_ref     text check (char_length(closest_ref) <= 120 and closest_ref !~ '[\n\r]'),
  checked         jsonb not null default '[]' check (jsonb_typeof(checked) = 'array'),   -- citations of the sources read
  missing         jsonb not null default '[]' check (jsonb_typeof(missing) = 'array'),   -- sources that could not be read
  tool            text not null check (char_length(tool) <= 80),
  thresholds      jsonb not null default '{}' check (jsonb_typeof(thresholds) = 'object'),
  import_id       bigint references cms.cms_imports (import_id)
);
create index cms_passage_originality_version on cms.cms_passage_originality (version_id, check_id desc);
alter table cms.cms_passage_originality enable row level security;
grant select on cms.cms_passage_originality to authenticated;
create policy cms_admin_only on cms.cms_passage_originality for all to authenticated
  using (cms.cms_is_admin((select cms.cms_current_uid()))) with check (cms.cms_is_admin((select cms.cms_current_uid())));

/** Record one passage originality result (the Mac check, cms_owner; and the import). Citations and numbers only: every
 *  listed source and the closest citation are short one-line labels. A near-copy or "sources missing" can never be approved
 *  (cms_passage_originality_gate); "sources missing" keeps the passage originality pending.
 *  p = { version_id, result, similarity?, longest_run?, identical_lines?, closest_ref?, checked?: [label], missing?: [label],
 *        tool, thresholds?, checked_at?, import_id?, by_label? } */
create function cms.cms_record_passage_originality(p jsonb)
  returns bigint
  language plpgsql
  set search_path = ''
as $$
declare
  v cms.cms_passage_versions;
  chk bigint;
begin
  if cms.cms_gen_caller() is null then raise exception 'Only the CMS admin or a Mac session can record passage originality.' using errcode = '42501'; end if;
  select * into v from cms.cms_passage_versions where version_id = (p ->> 'version_id')::bigint for update;
  if not found then raise exception 'Passage version % does not exist.', p ->> 'version_id'; end if;
  if coalesce(p ->> 'result', '') not in ('clear', 'flagged', 'near_copy', 'sources_missing') then
    raise exception 'Passage originality is clear, flagged, near_copy or sources_missing, not %.', coalesce(p ->> 'result', 'null');
  end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p -> 'checked', '[]') || coalesce(p -> 'missing', '[]')) x
              where jsonb_typeof(x) <> 'string' or char_length(x #>> '{}') > 120 or (x #>> '{}') ~ '[\n\r]') then
    raise exception 'Sources read and missing are short one-line citations (120 characters at most), never text.';
  end if;
  if exists (select 1 from jsonb_each(coalesce(p -> 'thresholds', '{}')) t where jsonb_typeof(t.value) not in ('number', 'object')) then
    raise exception 'Thresholds are numbers.';
  end if;
  insert into cms.cms_passage_originality (version_id, checked_at, result, similarity, longest_run, identical_lines, closest_ref, checked, missing, tool, thresholds, import_id)
    values (v.version_id, coalesce((p ->> 'checked_at')::timestamptz, now()), p ->> 'result', (p ->> 'similarity')::numeric, (p ->> 'longest_run')::int,
            (p ->> 'identical_lines')::int, nullif(btrim(coalesce(p ->> 'closest_ref', '')), ''), coalesce(p -> 'checked', '[]'), coalesce(p -> 'missing', '[]'),
            coalesce(nullif(btrim(p ->> 'tool'), ''), 'unknown'), coalesce(p -> 'thresholds', '{}'), (p ->> 'import_id')::bigint)
    returning check_id into chk;
  update cms.cms_passage_versions set originality_pending = (p ->> 'result' = 'sources_missing') where version_id = v.version_id;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label, import_id)
    values ('passage', 'cms_passage_versions', v.passage_id || ' v' || v.version_no, 'originality_check', 'passage originality: ' || (p ->> 'result'),
            jsonb_build_object('originality_pending', jsonb_build_object('before', v.originality_pending, 'after', p ->> 'result' = 'sources_missing'),
                               'check_id', chk, 'result', p ->> 'result', 'closest_ref', nullif(btrim(coalesce(p ->> 'closest_ref', '')), '')),
            cms.cms_current_uid(), coalesce(nullif(btrim(p ->> 'by_label'), ''), 'check:originality'), (p ->> 'import_id')::bigint);
  return chk;
end;
$$;
revoke execute on function cms.cms_record_passage_originality(jsonb) from public;

-- ---------------------------------------------------------------- approval: a recorded result, not a near-copy, sources read
create function cms.cms_passage_originality_gate()
  returns trigger
  language plpgsql
  set search_path = ''
as $$
declare
  r text;
begin
  if new.status = 'approved' and (tg_op = 'INSERT' or old.status is distinct from 'approved') then
    select o.result into r from cms.cms_passage_originality o where o.version_id = new.version_id order by o.check_id desc limit 1;
    if r is null then raise exception '% v% can''t be approved yet: it has no originality result (run the passage check from the Mac).', new.passage_id, new.version_no; end if;
    if r = 'near_copy' then raise exception '% v% can''t be approved: its originality check found a near-copy.', new.passage_id, new.version_no; end if;
    if r = 'sources_missing' then raise exception '% v% can''t be approved yet: its originality check could not read all its sources.', new.passage_id, new.version_no; end if;
  end if;
  return new;
end;
$$;
revoke execute on function cms.cms_passage_originality_gate() from public;
create trigger cms_passage_originality_gate before insert or update on cms.cms_passage_versions
  for each row execute function cms.cms_passage_originality_gate();

-- ---------------------------------------------------------------- re-created bodies
create or replace function cms.cms_gen_config()
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
as $$
begin
  if cms.cms_gen_caller() is null then raise exception 'Only the CMS admin or a Mac import session can read the generation settings.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'batch_size', coalesce((select value::text::int from cms.cms_config where key = 'gen_batch_size'), 10),
    'steady_state', coalesce((select value from cms.cms_config where key = 'gen_steady_state'), '{}'::jsonb),
    -- 0066 (passage model): the passage settings gen:import needs
    'passage_word_limits', (select value from cms.cms_config where key = 'passage_word_limits'),
    'passage_question_counts', (select value from cms.cms_config where key = 'passage_question_counts'),
    'passage_mix_topics', (select value from cms.cms_config where key = 'passage_mix_topics'),
    'passage_originality', (select value from cms.cms_config where key = 'passage_originality'));
end;
$$;

create or replace function cms.cms_save_passage_settings(p jsonb)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  k text := p ->> 'key';
  v jsonb := p -> 'value';
  prev jsonb;
  bad text;
begin
  if not cms.cms_is_admin(uid) then raise exception 'Only the CMS admin can change passage settings.' using errcode = '42501'; end if;
  if k is null or k not in ('passage_word_limits', 'passage_question_counts', 'passage_mix_topics', 'passage_originality') then raise exception 'Setting % is not a passage setting.', coalesce(k, 'null'); end if;
  if k = 'passage_mix_topics' then
    -- exactly {vocabulary: [...], main_idea: [...]}: active topic IDs, none in both lists
    if v is null or jsonb_typeof(v) <> 'object' or (select array_agg(x order by x) from jsonb_object_keys(v) x) is distinct from array['main_idea', 'vocabulary']
       or jsonb_typeof(v -> 'vocabulary') <> 'array' or jsonb_typeof(v -> 'main_idea') <> 'array' then
      raise exception 'The mix topics are {"vocabulary": [topic IDs], "main_idea": [topic IDs]}.';
    end if;
    select string_agg(t, ', ') into bad from (select jsonb_array_elements_text(v -> 'vocabulary') t union all select jsonb_array_elements_text(v -> 'main_idea')) x
     where not exists (select 1 from cms.cms_topics tp where tp.topic_id = x.t and tp.status = 'active');
    if bad is not null then raise exception 'Not an active topic: %.', bad; end if;
    if exists (select 1 from jsonb_array_elements_text(v -> 'vocabulary') as va(t) join jsonb_array_elements_text(v -> 'main_idea') as mi(t) using (t)) then
      raise exception 'A topic can''t be in both the vocabulary and the main idea list.';
    end if;
  elsif k = 'passage_originality' then
    -- 0066: {prose: {shingle, near_copy_run, near_copy_share, flag_run, flag_share}, poem: {near_copy_lines, flag_line_words}}
    if v is null or jsonb_typeof(v -> 'prose') <> 'object' or jsonb_typeof(v -> 'poem') <> 'object'
       or (select array_agg(x order by x) from jsonb_object_keys(v) x) is distinct from array['poem', 'prose']
       or (select array_agg(x order by x) from jsonb_object_keys(v -> 'prose') x) is distinct from array['flag_run', 'flag_share', 'near_copy_run', 'near_copy_share', 'shingle']
       or (select array_agg(x order by x) from jsonb_object_keys(v -> 'poem') x) is distinct from array['flag_line_words', 'near_copy_lines']
       or exists (select 1 from jsonb_each(v -> 'prose') e where jsonb_typeof(e.value) <> 'number')
       or exists (select 1 from jsonb_each(v -> 'poem') e where jsonb_typeof(e.value) <> 'number') then
      raise exception 'Originality thresholds are {"prose": {shingle, near_copy_run, near_copy_share, flag_run, flag_share}, "poem": {near_copy_lines, flag_line_words}}, all numbers.';
    end if;
    if (v #>> '{prose,shingle}')::numeric not between 3 and 10 or (v #>> '{prose,flag_run}')::numeric < 1
       or (v #>> '{prose,flag_run}')::numeric > (v #>> '{prose,near_copy_run}')::numeric
       or (v #>> '{prose,flag_share}')::numeric <= 0 or (v #>> '{prose,flag_share}')::numeric > (v #>> '{prose,near_copy_share}')::numeric
       or (v #>> '{prose,near_copy_share}')::numeric > 1 or (v #>> '{poem,near_copy_lines}')::numeric < 1 or (v #>> '{poem,flag_line_words}')::numeric < 1 then
      raise exception 'Originality thresholds: shingle 3–10; 1 ≤ flag_run ≤ near_copy_run; 0 < flag_share ≤ near_copy_share ≤ 1; poem values ≥ 1.';
    end if;
  else
    if v is null or jsonb_typeof(v) <> 'object' or not exists (select 1 from jsonb_object_keys(v)) then raise exception 'The setting must be an object by locale (IN, US).'; end if;
    -- every range: {class "1"–"6": [min, max]} with 0 < min ≤ max (word limits: one level more, by passage type default / poem)
    select string_agg(x.path, ', ') into bad from (
      select l.key || '.' || coalesce(t.key || '.', '') || c.key as path, c.value as r
        from jsonb_each(v) l
        left join lateral jsonb_each(case when k = 'passage_word_limits' and jsonb_typeof(l.value) = 'object' then l.value end) t on true
        cross join lateral jsonb_each(case when jsonb_typeof(coalesce(t.value, l.value)) = 'object' then coalesce(t.value, l.value) else '{"?": null}' end) c
       where (k = 'passage_question_counts' or t.key is not null)
    ) x where not (x.path ~ '^(IN|US)\.((default|poem)\.)?[1-6]$' and jsonb_typeof(x.r) = 'array' and jsonb_array_length(x.r) = 2
                   and jsonb_typeof(x.r -> 0) = 'number' and jsonb_typeof(x.r -> 1) = 'number'
                   and (x.r ->> 0)::numeric = floor((x.r ->> 0)::numeric) and (x.r ->> 1)::numeric = floor((x.r ->> 1)::numeric)
                   and (x.r ->> 0)::int > 0 and (x.r ->> 0)::int <= (x.r ->> 1)::int);
    if bad is not null then raise exception 'Bad range at %: each is [min, max], whole numbers, 0 < min ≤ max.', bad; end if;
    if k = 'passage_word_limits' and exists (select 1 from jsonb_each(v) l where jsonb_typeof(l.value) <> 'object' or not (l.value ? 'default')
                                               or exists (select 1 from jsonb_object_keys(l.value) t where t not in ('default', 'poem'))) then
      raise exception 'Word limits per locale need a "default" row (and optionally "poem").';
    end if;
    if k = 'passage_word_limits' and exists (select 1 from jsonb_each(v) l, generate_series(1, 6) c where not (l.value -> 'default' ? c::text)) then
      raise exception 'The default word limits need every class 1–6.';
    end if;
    if k = 'passage_question_counts' and exists (select 1 from jsonb_each(v) l, generate_series(1, 6) c where not (l.value ? c::text)) then
      raise exception 'The question counts need every class 1–6.';
    end if;
  end if;
  select value into prev from cms.cms_config where key = k for update;
  if prev is not distinct from v then return jsonb_build_object('key', k, 'changed', false); end if;
  update cms.cms_config set value = v, updated_at = now() where key = k;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
    values ('catalogue', 'cms_config', k, 'edit_catalogue', nullif(btrim(coalesce(p ->> 'reason', '')), ''),
            jsonb_build_object('value', jsonb_build_object('before', prev, 'after', v)), uid, 'Sambit');
  return jsonb_build_object('key', k, 'changed', true);
end;
$$;

create or replace function cms.cms_gen_rollback(p jsonb)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  who text := cms.cms_gen_caller();
  uid uuid := cms.cms_current_uid();
  run cms.cms_generation_runs;
  why text := nullif(btrim(coalesce(p ->> 'reason', '')), '');
  x record;
  retired text[] := '{}';
  kept jsonb := '[]';
  discarded int := 0;
  sets text[] := '{}';
  links int := 0;
  unshared int := 0;
  imp bigint := nullif(p ->> 'import_id', '')::bigint;   -- 0066: one pass only
  pas_retired text[] := '{}';
  pas_kept jsonb := '[]';
  pv record;
begin
  if who is null then raise exception 'Only the CMS admin or the generation import can roll back a generation run.' using errcode = '42501'; end if;
  if why is null then raise exception 'A rollback needs a reason.'; end if;
  select * into run from cms.cms_generation_runs where run_code = p ->> 'run_code' and kind = 'pack' for update;
  if not found then raise exception 'Generation run % does not exist.', p ->> 'run_code'; end if;
  if run.status = 'rolled_back' then raise exception 'Run % is already rolled back.', run.run_code; end if;
  if imp is not null and not exists (select 1 from cms.cms_imports i where i.import_id = imp and i.kind = 'generation_pack' and i.options ->> 'run_code' = run.run_code) then
    raise exception 'Import % is not a pass of run %.', imp, run.run_code;
  end if;
  for x in select q.question_id, q.approved_version, q.current_version, q.retired_at, v.edited_at, v.created_from, v.run_id
             from cms.cms_generation_items i join cms.cms_questions q on q.question_id = i.question_id
             join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version
            where i.run_id = run.run_id and i.status = 'imported' and (imp is null or i.import_id = imp) order by q.question_id loop
    if x.retired_at is not null then continue; end if;
    if x.approved_version is not null or x.current_version <> 1 or x.edited_at is not null or x.run_id is distinct from run.run_id then
      kept := kept || jsonb_build_object('question_id', x.question_id, 'why', case when x.approved_version is not null then 'approved' else 'edited' end);
      continue;
    end if;
    update cms.cms_questions set retired_at = now() where question_id = x.question_id;
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('question_version', 'cms_questions', x.question_id, 'gen_rollback', 'rollback of ' || run.run_code || ': ' || why,
              jsonb_build_object('retired', jsonb_build_object('before', false, 'after', true)), uid, 'gen:' || run.run_code);
    retired := retired || x.question_id;
  end loop;
  for x in select h.held_id, h.file_key from cms.cms_held_out h where h.run_id = run.run_id and h.status = 'held' and (imp is null or h.import_id = imp) loop
    update cms.cms_held_out set status = 'discarded', decided_at = now(), decided_by = uid, note = 'rollback of ' || run.run_code || ': ' || why where held_id = x.held_id;
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('question_version', 'cms_held_out', 'held #' || x.held_id || ' ' || x.file_key, 'held_out_discard', 'rollback of ' || run.run_code || ': ' || why,
              jsonb_build_object('status', jsonb_build_object('before', 'held', 'after', 'discarded')), uid, 'gen:' || run.run_code);
    discarded := discarded + 1;
  end loop;
  -- settings this run created (import_id of one of its passes) that no live question uses
  for x in select s.setting_id from cms.cms_settings s
            where s.status = 'proposed' and s.setting_id in (select m.value from jsonb_each_text(coalesce(run.catalogue_map -> 'settings', '{}')) as m)
              and s.import_id in (select i.import_id from cms.cms_imports i where i.kind = 'generation_pack' and i.options ->> 'run_code' = run.run_code)
              and (imp is null or s.import_id = imp)
              and not exists (select 1 from cms.cms_questions q where q.setting_id = s.setting_id and q.retired_at is null) loop
    update cms.cms_settings set status = 'retired', updated_at = now() where setting_id = x.setting_id;
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('catalogue', 'cms_settings', x.setting_id, 'gen_rollback', 'rollback of ' || run.run_code || ': ' || why,
              jsonb_build_object('status', jsonb_build_object('before', 'proposed', 'after', 'retired')), uid, 'gen:' || run.run_code);
    sets := sets || x.setting_id;
  end loop;
  for x in select pr.topic_id, pr.class from cms.cms_topic_class_proposals pr
            where pr.status = 'proposed' and pr.source = 'generation ' || run.run_code and (imp is null or pr.import_id = imp) loop
    update cms.cms_topic_class_proposals set status = 'retired', decided_at = now() where topic_id = x.topic_id and class = x.class;
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('catalogue', 'cms_topic_class_proposals', x.topic_id || ' · class ' || x.class, 'gen_rollback', 'rollback of ' || run.run_code || ': ' || why,
              jsonb_build_object('status', jsonb_build_object('before', 'proposed', 'after', 'retired')), uid, 'gen:' || run.run_code);
    links := links + 1;
  end loop;
  if imp is null then   -- 0066: shared settings are given back only when the whole run is rolled back
  for x in select e.key as setting_id, e.value as prev from jsonb_each_text(coalesce(run.catalogue_map -> 'shared', '{}')) e loop
    -- given back only when no question of this subject uses it at all (retired ones keep their setting too)
    if exists (select 1 from cms.cms_questions q where q.setting_id = x.setting_id and q.subject = run.subject) then continue; end if;
    update cms.cms_settings set subject = x.prev, updated_at = now() where setting_id = x.setting_id and subject = 'both';
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('catalogue', 'cms_settings', x.setting_id, 'gen_rollback', 'rollback of ' || run.run_code || ': no ' || run.subject || ' question uses it any more',
              jsonb_build_object('subject', jsonb_build_object('before', 'both', 'after', x.prev)), uid, 'gen:' || run.run_code);
    unshared := unshared + 1;
  end loop;
  end if;
  -- 0066 (passage model): passages the run (or this pass) made are retired when no live question uses them and they were
  -- never approved or edited; others are kept and listed. Questions added to an existing passage never retire it.
  for pv in select g.passage_id, ps.approved_version, ps.current_version, ps.retired_at, v.edited_at
              from cms.cms_generation_passages g join cms.cms_passages ps on ps.passage_id = g.passage_id
              join cms.cms_passage_versions v on v.passage_id = ps.passage_id and v.version_no = ps.current_version
             where g.run_id = run.run_id and g.status = 'imported' and g.created and (imp is null or g.import_id = imp) order by g.passage_id loop
    if pv.retired_at is not null then continue; end if;
    if exists (select 1 from cms.cms_questions q where q.passage_id = pv.passage_id and q.retired_at is null) then
      pas_kept := pas_kept || jsonb_build_object('passage_id', pv.passage_id, 'why', 'live questions use it'); continue;
    end if;
    if pv.approved_version is not null or pv.current_version <> 1 or pv.edited_at is not null then
      pas_kept := pas_kept || jsonb_build_object('passage_id', pv.passage_id, 'why', case when pv.approved_version is not null then 'approved' else 'edited' end); continue;
    end if;
    update cms.cms_passages set retired_at = now() where passage_id = pv.passage_id;
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('passage', 'cms_passages', pv.passage_id, 'gen_rollback', 'rollback of ' || run.run_code || coalesce(' (import #' || imp || ')', '') || ': ' || why,
              jsonb_build_object('retired', jsonb_build_object('before', false, 'after', true)), uid, 'gen:' || run.run_code);
    pas_retired := pas_retired || pv.passage_id;
  end loop;
  if imp is not null then
    -- one pass: its ledger rows of what was retired or discarded are rolled back (a re-run imports them again); the run stays
    update cms.cms_generation_items set status = 'rolled_back', updated_at = now()
     where run_id = run.run_id and import_id = imp and (question_id = any (retired) or (status = 'held' and held_id in (select h.held_id from cms.cms_held_out h where h.run_id = run.run_id and h.status = 'discarded')));
    update cms.cms_generation_passages set status = 'rolled_back', updated_at = now() where run_id = run.run_id and passage_id = any (pas_retired);
  else
  update cms.cms_generation_runs set status = 'rolled_back', rolled_back_at = now(), note = coalesce(note || ' · ', '') || 'rolled back: ' || why where run_id = run.run_id;
  end if;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
    values ('catalogue', 'cms_generation_runs', run.run_code, 'gen_rollback', why,
            jsonb_build_object('status', jsonb_build_object('before', run.status, 'after', case when imp is null then 'rolled_back' else run.status end), 'retired', to_jsonb(retired), 'kept', kept,
                               'held_discarded', discarded, 'settings_retired', to_jsonb(sets), 'links_retired', links, 'settings_unshared', unshared,
                               'import_id', imp, 'passages_retired', to_jsonb(pas_retired), 'passages_kept', pas_kept), uid, 'gen:' || run.run_code);
  return jsonb_build_object('run_code', run.run_code, 'retired', to_jsonb(retired), 'kept', kept, 'held_discarded', discarded, 'settings_retired', to_jsonb(sets),
                            'links_retired', links, 'settings_unshared', unshared,
                            'import_id', imp, 'passages_retired', to_jsonb(pas_retired), 'passages_kept', pas_kept);
end;
$$;

create or replace function cms.cms_gen_import_batch(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  who text := cms.cms_gen_caller();
  run cms.cms_generation_runs;
  imp bigint := (p ->> 'import_id')::bigint;
  batch int := (p ->> 'batch_no')::int;
  e jsonb;
  lid text;
  hash text;
  gi cms.cms_generation_items;
  r jsonb;
  res jsonb := '[]';
begin
  if who is null then raise exception 'Only the CMS admin or the generation import can import generated questions.' using errcode = '42501'; end if;
  select * into run from cms.cms_generation_runs where run_code = p ->> 'run_code' and kind = 'pack' for update;
  if not found then raise exception 'Generation run % does not exist.', p ->> 'run_code'; end if;
  if run.status not in ('importing', 'partial', 'imported') then raise exception 'Run % is %; it takes no more questions.', run.run_code, run.status; end if;
  if imp is null or not exists (select 1 from cms.cms_imports i where i.import_id = imp and i.kind = 'generation_pack') then raise exception 'The batch needs this pass''s import_id.'; end if;
  for e in select * from jsonb_array_elements(coalesce(p -> 'items', '[]')) loop
    lid := e ->> 'local_id'; hash := e ->> 'content_hash';
    if lid is null or coalesce(hash, '') !~ '^[0-9a-f]{64}$' then raise exception 'A batch item needs local_id and a sha256 content_hash.'; end if;
    select * into gi from cms.cms_generation_items where run_id = run.run_id and local_id = lid for update;
    if found and gi.status in ('imported', 'held', 'rolled_back') then   -- 0066: + rolled_back
      res := res || jsonb_build_object('local_id', lid, 'status', case when gi.status = 'rolled_back' then 'rolled_back' when gi.content_hash = hash then 'unchanged' else 'changed' end,
                                       'question_id', gi.question_id, 'held_id', gi.held_id, 'was', gi.status);
      continue;
    end if;
    if e -> 'drop' is not null then
      if coalesce(e -> 'drop' ->> 'status', '') not in ('dropped_near_copy', 'dropped_review', 'dropped_checks') then raise exception 'Item %: unknown drop status.', lid; end if;
      insert into cms.cms_generation_items (run_id, local_id, status, content_hash, batch_no, warnings, warning_reason, checks, review, error, import_id)
        values (run.run_id, lid, e -> 'drop' ->> 'status', hash, batch, coalesce(e -> 'item' -> 'warnings', '[]'), e -> 'item' ->> 'warning_reason',
                coalesce(e -> 'item' -> 'checks', '{}'), e -> 'item' -> 'review', e -> 'drop' ->> 'reason', imp)
        on conflict (run_id, local_id) do update set status = excluded.status, content_hash = excluded.content_hash, batch_no = excluded.batch_no,
          warnings = excluded.warnings, warning_reason = excluded.warning_reason, checks = excluded.checks, review = excluded.review,
          error = excluded.error, import_id = excluded.import_id, updated_at = now();
      res := res || jsonb_build_object('local_id', lid, 'status', e -> 'drop' ->> 'status');
      continue;
    end if;
    begin
      r := case when run.subject = 'grammar' then cms.cms_gen_write_item_english(run, imp, batch, lid, hash, e -> 'item', null, false)
                else cms.cms_gen_write_item(run, imp, batch, lid, hash, e -> 'item', null, false) end;   -- 0057: English writer; Science unchanged
      res := res || (r || jsonb_build_object('local_id', lid));
    exception when others then
      insert into cms.cms_generation_items (run_id, local_id, status, content_hash, batch_no, warnings, warning_reason, checks, review, error, import_id)
        values (run.run_id, lid, 'failed', hash, batch, coalesce(e -> 'item' -> 'warnings', '[]'), e -> 'item' ->> 'warning_reason',
                coalesce(e -> 'item' -> 'checks', '{}'), e -> 'item' -> 'review', sqlerrm, imp)
        on conflict (run_id, local_id) do update set status = 'failed', content_hash = excluded.content_hash, batch_no = excluded.batch_no,
          error = excluded.error, import_id = excluded.import_id, updated_at = now();
      res := res || jsonb_build_object('local_id', lid, 'status', 'failed', 'error', sqlerrm);
    end;
  end loop;
  return jsonb_build_object('run_code', run.run_code, 'batch_no', batch, 'items', res);
end;
$function$;

-- ---------------------------------------------------------------- import ONE passage set (one transaction)
-- p = { run_code, import_id, batch_no, set: {
--   local_id, content_hash (the passage's), passage_id? (an existing PSG-… : add questions to it) | passage: { class, locale?,
--   passage_type, title, text, data_blocks?, reading_level, setting: {setting_id} | {new} | null, topic_note?, familiarity,
--   picture_needed?, figure_brief?, originality: 'not_checked' | {result, similarity, longest_run, identical_lines, closest_ref,
--   checked[], missing[], tool, thresholds, checked_at} },
--   min_questions (new passage: the class minimum), warnings?, review?, drop?: {reason} (the whole set dropped),
--   questions: [{ local_id, content_hash, comprehension_level, item (as cms_gen_import_batch) }],
--   dropped: [{ local_id, content_hash, drop: {status, reason}, item: {warnings, warning_reason, checks, review} }] } }
-- Returns { local_id, status: imported | unchanged | changed | failed | dropped, passage_id, error?, questions: [{local_id, status, question_id?, …}] }
create function cms.cms_gen_import_passage(p jsonb)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  who text := cms.cms_gen_caller();
  uid uuid := cms.cms_current_uid();
  run cms.cms_generation_runs;
  imp bigint := (p ->> 'import_id')::bigint;
  batch int := (p ->> 'batch_no')::int;
  s jsonb := p -> 'set';
  lid text := s ->> 'local_id';
  hash text := s ->> 'content_hash';
  pg jsonb := s -> 'passage';
  led cms.cms_generation_passages;
  existing boolean := false;
  made boolean := false;
  pid text;
  ps cms.cms_passages;
  vid bigint;
  sid text;
  q jsonb;
  gi cms.cms_generation_items;
  r jsonb;
  res jsonb := '[]';
  n_new int := 0;
  qids text[] := '{}';
  orig jsonb;
  err text;
begin
  if who is null then raise exception 'Only the CMS admin or the generation import can import passages.' using errcode = '42501'; end if;
  select * into run from cms.cms_generation_runs where run_code = p ->> 'run_code' and kind = 'pack' for update;
  if not found then raise exception 'Generation run % does not exist.', p ->> 'run_code'; end if;
  if run.subject <> 'grammar' then raise exception 'Run % is not an English run; passages are English only.', run.run_code; end if;
  if run.status not in ('importing', 'partial', 'imported') then raise exception 'Run % is %; it takes no more passages.', run.run_code, run.status; end if;
  if imp is null or not exists (select 1 from cms.cms_imports i where i.import_id = imp and i.kind = 'generation_pack') then raise exception 'The passage set needs this pass''s import_id.'; end if;
  if lid is null or coalesce(hash, '') !~ '^[0-9a-f]{64}$' then raise exception 'A passage set needs local_id and a sha256 content_hash.'; end if;
  if (pg is null) = (nullif(s ->> 'passage_id', '') is null) then raise exception 'Passage set %: give either a new passage or an existing passage_id.', lid; end if;

  select * into led from cms.cms_generation_passages where run_id = run.run_id and local_id = lid for update;
  if found and led.status = 'rolled_back' then
    -- a pass rolled back stays rolled back in this run (import it again with a new run)
    return jsonb_build_object('local_id', lid, 'status', 'rolled_back', 'passage_id', led.passage_id, 'questions', '[]'::jsonb);
  end if;
  if found and led.status = 'imported' then
    if led.content_hash <> hash then
      return jsonb_build_object('local_id', lid, 'status', 'changed', 'passage_id', led.passage_id);   -- never touched
    end if;
    existing := true; pid := led.passage_id;
  end if;

  -- the whole set dropped (engine checks, the Mac review, too few questions left, a near-copy): ledger rows only
  if not existing and s -> 'drop' is not null then
    insert into cms.cms_generation_passages (run_id, local_id, status, content_hash, batch_no, warnings, review, error, import_id)
      values (run.run_id, lid, 'dropped', hash, batch, coalesce(s -> 'warnings', '[]'), s -> 'review', s -> 'drop' ->> 'reason', imp)
      on conflict (run_id, local_id) do update set status = 'dropped', content_hash = excluded.content_hash, batch_no = excluded.batch_no, warnings = excluded.warnings,
        review = excluded.review, error = excluded.error, import_id = excluded.import_id, passage_id = null, question_ids = '{}', updated_at = now();
  end if;
  for q in select * from jsonb_array_elements(coalesce(s -> 'dropped', '[]')) loop
    select * into gi from cms.cms_generation_items where run_id = run.run_id and local_id = q ->> 'local_id';
    if found and gi.status in ('imported', 'held', 'rolled_back') then continue; end if;
    if coalesce(q -> 'drop' ->> 'status', '') not in ('dropped_near_copy', 'dropped_review', 'dropped_checks') then raise exception 'Item %: unknown drop status.', q ->> 'local_id'; end if;
    insert into cms.cms_generation_items (run_id, local_id, status, content_hash, batch_no, warnings, warning_reason, checks, review, error, import_id)
      values (run.run_id, q ->> 'local_id', q -> 'drop' ->> 'status', q ->> 'content_hash', batch, coalesce(q -> 'item' -> 'warnings', '[]'), q -> 'item' ->> 'warning_reason',
              coalesce(q -> 'item' -> 'checks', '{}'), q -> 'item' -> 'review', q -> 'drop' ->> 'reason', imp)
      on conflict (run_id, local_id) do update set status = excluded.status, content_hash = excluded.content_hash, batch_no = excluded.batch_no, warnings = excluded.warnings,
        warning_reason = excluded.warning_reason, checks = excluded.checks, review = excluded.review, error = excluded.error, import_id = excluded.import_id,
        question_id = null, version_id = null, updated_at = now();
    res := res || jsonb_build_object('local_id', q ->> 'local_id', 'status', q -> 'drop' ->> 'status');
  end loop;
  if not existing and s -> 'drop' is not null then
    return jsonb_build_object('local_id', lid, 'status', 'dropped', 'reason', s -> 'drop' ->> 'reason', 'questions', res);
  end if;

  begin   -- ---------------------------------------- the set: all or nothing
    if not existing then
      if pg is null then
        -- questions added to an existing passage
        select * into ps from cms.cms_passages where passage_id = s ->> 'passage_id';
        if not found then raise exception 'passage % is not in the CMS', s ->> 'passage_id'; end if;
        if ps.retired_at is not null then raise exception 'passage % is retired', ps.passage_id; end if;
        pid := ps.passage_id;
      else
        if coalesce((pg ->> 'class')::int, 0) not between 1 and 6 then raise exception 'the passage needs its class (1–6)'; end if;
        if coalesce(pg ->> 'passage_type', '') not in ('story', 'poem', 'informational', 'technical', 'letter_notice_diary_dialogue', 'case_based') then
          raise exception 'passage type "%" is not a passage type', coalesce(pg ->> 'passage_type', 'none');
        end if;
        orig := pg -> 'originality';
        if jsonb_typeof(orig) = 'object' and orig ->> 'result' = 'near_copy' then raise exception 'the passage is a near-copy; it is never stored'; end if;
        if jsonb_typeof(pg -> 'setting') = 'object' then
          sid := coalesce(pg -> 'setting' ->> 'setting_id', run.catalogue_map -> 'settings' ->> (pg -> 'setting' ->> 'new'));
          if sid is null or not exists (select 1 from cms.cms_settings st where st.setting_id = sid and st.status <> 'retired') then
            raise exception 'setting % is not in the CMS (or it is retired)', coalesce(pg -> 'setting' ->> 'setting_id', 'new ' || (pg -> 'setting' ->> 'new'));
          end if;
        end if;
        pid := cms.cms_mint_passage('passage of generation run ' || run.run_code || ' (' || lid || ')', 'gen:' || run.run_code);
        insert into cms.cms_passages (passage_id, class, locale, current_version) values (pid, (pg ->> 'class')::int, coalesce(pg ->> 'locale', 'IN'), 1);
        insert into cms.cms_passage_versions (passage_id, version_no, status, passage_type, title, text, data_blocks, reading_level, setting_id, topic_note,
                                              familiarity, image_status, image_brief, run_id, import_id, content_hash, created_from)
          values (pid, 1, 'in_review', pg ->> 'passage_type', btrim(pg ->> 'title'), pg ->> 'text', coalesce(pg -> 'data_blocks', '[]'),
                  (pg ->> 'reading_level')::smallint, sid, nullif(btrim(coalesce(pg ->> 'topic_note', '')), ''), pg ->> 'familiarity',
                  case when coalesce((pg ->> 'picture_needed')::boolean, false) then 'needs_image' end, pg -> 'figure_brief', run.run_id, imp, hash, 'generation')
          returning version_id into vid;
        insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label, import_id)
          values ('passage', 'cms_passage_versions', pid || ' v1', 'create', 'generated (' || run.run_code || ', ' || lid || ')',
                  jsonb_build_object('status', jsonb_build_object('before', null, 'after', 'in_review'), 'origin', 'generation', 'run', run.run_code,
                                     'originality', case when jsonb_typeof(orig) = 'object' then orig ->> 'result' else 'not_checked' end), uid, 'gen:' || run.run_code, imp);
        if jsonb_typeof(orig) = 'object' then
          perform cms.cms_record_passage_originality(orig || jsonb_build_object('version_id', vid, 'import_id', imp, 'by_label', 'gen:' || run.run_code));
        end if;
        made := true;
      end if;
    end if;
    select * into ps from cms.cms_passages where passage_id = pid;

    for q in select * from jsonb_array_elements(coalesce(s -> 'questions', '[]')) loop
      select * into gi from cms.cms_generation_items where run_id = run.run_id and local_id = q ->> 'local_id';
      if found and gi.status in ('imported', 'held', 'rolled_back') then
        res := res || jsonb_build_object('local_id', q ->> 'local_id', 'status', case when gi.status = 'rolled_back' then 'rolled_back' when gi.content_hash = q ->> 'content_hash' then 'unchanged' else 'changed' end,
                                         'question_id', gi.question_id, 'was', gi.status);
        continue;
      end if;
      if coalesce(q ->> 'comprehension_level', '') not in ('literal', 'inferential', 'evaluative') then
        raise exception 'question %: comprehension level is literal, inferential or evaluative', q ->> 'local_id';
      end if;
      r := cms.cms_gen_write_item_english(run, imp, batch, q ->> 'local_id', q ->> 'content_hash', q -> 'item', null, false);
      if r ->> 'status' <> 'imported' then raise exception 'question %: %', q ->> 'local_id', coalesce(r ->> 'reason', r ->> 'status'); end if;
      if (r ->> 'level')::int <> ps.class then raise exception 'question % is for Class %, its passage % for Class %', q ->> 'local_id', r ->> 'level', pid, ps.class; end if;
      update cms.cms_questions set passage_id = pid where question_id = r ->> 'question_id';
      update cms.cms_question_versions set comprehension_level = q ->> 'comprehension_level' where version_id = (r ->> 'version_id')::bigint;
      res := res || (r || jsonb_build_object('local_id', q ->> 'local_id'));
      qids := qids || (r ->> 'question_id');
      n_new := n_new + 1;
    end loop;
    if made and n_new < coalesce((s ->> 'min_questions')::int, 1) then
      raise exception 'the set has % question(s); Class % needs at least %', n_new, ps.class, coalesce((s ->> 'min_questions')::int, 1);
    end if;
    -- the link rule now, so a bad set fails here (not at commit)
    set constraints cms.cms_passage_link_check immediate;
    set constraints cms.cms_passage_link_check deferred;
    insert into cms.cms_generation_passages (run_id, local_id, status, content_hash, passage_id, created, question_ids, batch_no, warnings, review, error, import_id)
      values (run.run_id, lid, 'imported', hash, pid, made, qids, batch, coalesce(s -> 'warnings', '[]'), s -> 'review', null, imp)
      on conflict (run_id, local_id) do update set status = 'imported', content_hash = excluded.content_hash, passage_id = excluded.passage_id,
        created = cms_generation_passages.created or excluded.created, question_ids = cms_generation_passages.question_ids || excluded.question_ids,
        batch_no = coalesce(cms_generation_passages.batch_no, excluded.batch_no), warnings = excluded.warnings, review = excluded.review, error = null,
        import_id = case when excluded.question_ids = '{}' then cms_generation_passages.import_id else excluded.import_id end, updated_at = now();
  exception when others then
    err := sqlerrm;
    res := '[]';
    insert into cms.cms_generation_passages (run_id, local_id, status, content_hash, batch_no, warnings, review, error, import_id)
      values (run.run_id, lid, 'failed', hash, batch, coalesce(s -> 'warnings', '[]'), s -> 'review', err, imp)
      on conflict (run_id, local_id) do update set status = case when cms_generation_passages.status = 'imported' then 'imported' else 'failed' end,
        error = excluded.error, updated_at = now();
    for q in select * from jsonb_array_elements(coalesce(s -> 'questions', '[]')) loop
      select * into gi from cms.cms_generation_items where run_id = run.run_id and local_id = q ->> 'local_id';
      if found and gi.status in ('imported', 'held', 'rolled_back') then continue; end if;
      insert into cms.cms_generation_items (run_id, local_id, status, content_hash, batch_no, warnings, warning_reason, checks, review, error, import_id)
        values (run.run_id, q ->> 'local_id', 'failed', q ->> 'content_hash', batch, coalesce(q -> 'item' -> 'warnings', '[]'), q -> 'item' ->> 'warning_reason',
                coalesce(q -> 'item' -> 'checks', '{}'), q -> 'item' -> 'review', 'passage set ' || lid || ' failed: ' || err, imp)
        on conflict (run_id, local_id) do update set status = 'failed', content_hash = excluded.content_hash, batch_no = excluded.batch_no,
          error = excluded.error, import_id = excluded.import_id, question_id = null, version_id = null, updated_at = now();
      res := res || jsonb_build_object('local_id', q ->> 'local_id', 'status', 'failed', 'error', 'passage set failed');
    end loop;
    return jsonb_build_object('local_id', lid, 'status', 'failed', 'error', err, 'questions', res);
  end;
  return jsonb_build_object('local_id', lid, 'status', case when existing and n_new = 0 then 'unchanged' when existing then 'imported' else 'imported' end,
                            'passage_id', pid, 'created', made, 'questions', res);
end;
$$;
revoke execute on function cms.cms_gen_import_passage(jsonb) from public;
grant execute on function cms.cms_gen_import_passage(jsonb) to authenticated, cms_gen_writer;
