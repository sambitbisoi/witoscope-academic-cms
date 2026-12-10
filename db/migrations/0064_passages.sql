-- Passage model PR 1 (plan docs/plan-2026-12-10-q47-passage-model.md §1, approved by Sambit 10 Dec 2026). Reading passages:
-- our own writing, versioned like questions. Schema cms only; adds only (CHECKs only made wider). No existing row changes.
--
--  Tables     cms_passages (identity: PSG-0001, class, locale, variant_of, current / approved version, retired_at) and
--             cms_passage_versions (status, type, title, text with its line breaks, data blocks, word count, reading level,
--             setting + topic note, familiarity, source 'own' only, originality pending, picture status / brief).
--             One open (draft / Needs review) version per passage. RLS: the admin only, like every cms table.
--  IDs        PSG-0001…: the next number after every stored passage and every 'passage' registry row
--             (cms_key_reservations kind 'passage', prefix PSG; one row per minted passage, status used). Passages and
--             registry rows are never deleted, so a number is never reused. A dry run (cms.dry_run on) takes the number it
--             would get, writes no registry row, and can never commit (the 0052 guard, also on cms_passages).
--  Words      cms_word_count(text): same rule as shared/passage.ts wordCount (a DB test compares them).
--  Settings   cms_config passage_word_limits ({locale: {default | poem: {class: [min, max]}}}), passage_question_counts
--             ({locale: {class: [min, max]}}) and passage_mix_topics ({vocabulary: [topic], main_idea: [topic]}: the topics whose
--             questions count as "vocabulary" and "main idea or title" in the P6 mix warning), changed with cms_save_passage_settings (admin, audited), no migration.
--  Functions  cms_save_passage (create / edit; an approved or rejected passage gets a new version, Needs review),
--             cms_set_passage_status (submit / withdraw / approve / reject), cms_save_passage_settings. All audited, target
--             'passage' (settings: 'catalogue', as other config edits). Retire, the question link and re-check: 0065.
--  Approval   (trigger) originality recorded, picture not pending, reading level and familiarity set, word count inside the
--             class's limits or a typed length reason. Changing the limits never changes an approved passage.

-- ---------------------------------------------------------------- word count (same rule as shared/passage.ts)
-- A word = a run of non-space characters with a letter or digit in it. Contractions and hyphenated words count once.
-- Not counted: gap markers (___ and a numbered gap like (1)), the markup **…** and "# " at a line start.
create function cms.cms_word_count(t text)
  returns int
  language sql
  immutable
  set search_path = ''
as $$
  select count(*)::int
    from regexp_split_to_table(
           regexp_replace(regexp_replace(regexp_replace(regexp_replace(coalesce(t, ''), '(^|\n)#[ \t]+', '\1', 'g'), '\*\*', '', 'g'),
                                         '_{2,}', ' ', 'g'), '\(\d{1,2}\)', ' ', 'g'),
           '\s+') w
   where w ~ '[[:alnum:]]';
$$;
revoke execute on function cms.cms_word_count(text) from public;
grant execute on function cms.cms_word_count(text) to authenticated;

-- ---------------------------------------------------------------- settings (app settings, not a migration, to change)
insert into cms.cms_config (key, value, note) values
  ('passage_word_limits',
   '{"IN": {"default": {"1": [40, 60], "2": [60, 100], "3": [100, 150], "4": [150, 200], "5": [200, 250], "6": [200, 300]},
            "poem":    {"1": [20, 60], "2": [30, 100], "3": [40, 150], "4": [60, 200], "5": [60, 250], "6": [80, 350]}}}',
   'Reading passage length in words by locale, passage type (default / poem) and class; outside the range = warning, approval needs a reason (Sambit 10 Dec 2026; poem row Claude''s guess)'),
  ('passage_question_counts',
   '{"IN": {"1": [2, 3], "2": [2, 3], "3": [3, 5], "4": [3, 5], "5": [3, 5], "6": [3, 5]}}',
   'Questions per Reading passage by locale and class [min, max]; a set needs at least the minimum (Sambit 10 Dec 2026)'),
  ('passage_mix_topics',
   '{"vocabulary": ["GT0217", "GT0219"], "main_idea": ["GT0198", "GT0199", "GT0200"]}',
   'P6 question mix (a warning): topics whose questions count as vocabulary (word meaning, figurative language) and as main idea or title (Sambit 10 Dec 2026; GT0218 pronoun reference is not vocabulary)');

/** The [min, max] word range of a passage (null when the settings have none). Type poem uses the poem row when it has the class. */
create function cms.cms_passage_word_range(p_locale text, p_type text, p_class int)
  returns int[]
  language sql
  stable
  set search_path = ''
as $$
  select array[(r ->> 0)::int, (r ->> 1)::int]
    from (select coalesce(case when p_type = 'poem' then c.value -> p_locale -> 'poem' -> p_class::text end,
                          c.value -> p_locale -> 'default' -> p_class::text) as r
            from cms.cms_config c where c.key = 'passage_word_limits') x
   where jsonb_typeof(r) = 'array';
$$;
revoke execute on function cms.cms_passage_word_range(text, text, int) from public;
grant execute on function cms.cms_passage_word_range(text, text, int) to authenticated;

-- ---------------------------------------------------------------- tables
create table cms.cms_passages (
  passage_id       text primary key check (passage_id ~ '^PSG-[0-9]{4}$'),
  class            smallint not null check (class between 1 and 6),
  locale           text not null default 'IN' check (locale in ('IN', 'US')),
  variant_of       text references cms.cms_passages (passage_id) check (variant_of is distinct from passage_id),
  current_version  int not null default 1 check (current_version >= 1),
  approved_version int check (approved_version >= 1),
  retired_at       timestamptz,
  created_at       timestamptz not null default now()
);

create table cms.cms_passage_versions (
  version_id     bigint generated always as identity primary key,
  passage_id     text not null references cms.cms_passages (passage_id),
  version_no     int not null check (version_no >= 1),
  status         text not null default 'in_review' check (status in ('draft', 'in_review', 'approved', 'rejected')),
  passage_type   text not null check (passage_type in ('story', 'poem', 'informational', 'technical', 'letter_notice_diary_dialogue', 'case_based')),
  title          text not null check (length(btrim(title)) between 1 and 200),
  text           text not null check (length(btrim(text)) > 0),
  data_blocks    jsonb not null default '[]' check (jsonb_typeof(data_blocks) = 'array'),
  word_count     int not null default 0,
  length_override_reason text,
  reading_level  smallint check (reading_level between 1 and 5),
  setting_id     text references cms.cms_settings (setting_id),
  topic_note     text check (length(topic_note) <= 200),
  familiarity    text check (familiarity in ('Everyday', 'Less familiar', 'Rare')),
  source         text not null default 'own' check (source = 'own'),
  originality_pending boolean not null default true,
  image_status   text check (image_status in ('needs_image', 'to_check', 'has_image')),
  image_brief    jsonb,
  image_path     text check (image_path ~ '^figures/'),
  run_id         bigint references cms.cms_generation_runs (run_id),
  import_id      bigint references cms.cms_imports (import_id),
  content_hash   text,
  created_from   text not null default 'manual' check (created_from in ('manual', 'generation', 'edit')),
  created_at     timestamptz not null default now(),
  edited_at      timestamptz,
  unique (passage_id, version_no)
);
create unique index cms_passage_versions_one_open on cms.cms_passage_versions (passage_id) where status in ('draft', 'in_review');
create index cms_passage_versions_run on cms.cms_passage_versions (run_id) where run_id is not null;

alter table cms.cms_passages enable row level security;
alter table cms.cms_passage_versions enable row level security;
grant select on cms.cms_passages, cms.cms_passage_versions to authenticated;
create policy cms_admin_only on cms.cms_passages for all to authenticated
  using (cms.cms_is_admin((select cms.cms_current_uid()))) with check (cms.cms_is_admin((select cms.cms_current_uid())));
create policy cms_admin_only on cms.cms_passage_versions for all to authenticated
  using (cms.cms_is_admin((select cms.cms_current_uid()))) with check (cms.cms_is_admin((select cms.cms_current_uid())));

-- a dry run's minted passage can never commit (as questions and runs, 0052)
create constraint trigger cms_dry_run_guard after insert on cms.cms_passages
  deferrable initially deferred for each row execute function cms.cms_refuse_dry_commit();

-- ---------------------------------------------------------------- registry kind 'passage' (CHECKs only made wider)
alter table cms.cms_key_reservations drop constraint cms_key_reservations_kind_check;
alter table cms.cms_key_reservations add constraint cms_key_reservations_kind_check check (kind in ('file_key', 'block', 'topic', 'grammar_concept', 'passage'));
alter table cms.cms_key_reservations drop constraint cms_key_reservations_prefix_check;
alter table cms.cms_key_reservations add constraint cms_key_reservations_prefix_check check (
  (kind = 'file_key' and prefix ~ '^(MC|SC|GC)[0-9]{2}$') or (kind = 'topic' and prefix in ('GT', 'MT', 'ST'))
  or (kind = 'grammar_concept' and prefix ~ '^GT[0-9]{4}$') or (kind = 'block' and prefix is null) or (kind = 'passage' and prefix = 'PSG'));
alter table cms.cms_key_reservations add constraint cms_key_reservations_passage_range check (kind <> 'passage' or (first_no >= 1 and last_no <= 9999));

-- ---------------------------------------------------------------- audit target 'passage', action 'passage_recheck' (0065)
alter table cms.cms_reviews drop constraint cms_reviews_target_check;
alter table cms.cms_reviews add constraint cms_reviews_target_check check (target in ('question_version', 'catalogue', 'course', 'lease', 'keys', 'passage'));
alter table cms.cms_reviews drop constraint cms_reviews_action_check;
alter table cms.cms_reviews add constraint cms_reviews_action_check check (action in (
  'submit', 'approve', 'reject', 'typo_fix', 'retire', 'restore', 'edit_catalogue', 'import_replace_draft',
  'edit_draft', 'new_version', 'withdraw', 'create', 'remove_book_material', 'override_near_copy', 'import_update',
  'decline_override', 'review_status', 'originality_check', 'reorder', 'science_row', 'science_review', 'science_rationalise',
  'derived_update', 'held_out', 'held_out_place', 'held_out_discard',
  'course_save', 'course_status', 'course_upload', 'course_clone', 'course_copy',
  'gen_run_open', 'gen_run_close', 'gen_rollback',
  'image_brief', 'image_set', 'image_check', 'image_undo', 'image_run',
  'lease_take', 'lease_takeover', 'lease_release',
  'keys_reserve', 'keys_close', 'keys_import',
  'grammar_concept', 'twin_group',
  'passage_recheck'));

-- ---------------------------------------------------------------- mint a passage ID
create function cms.cms_mint_passage(p_purpose text, p_by text)
  returns text
  language plpgsql
  volatile
  set search_path = ''
as $$
declare
  n int;
  id text;
begin
  perform pg_advisory_xact_lock(hashtext('cms_keys:passage'));
  n := greatest(coalesce((select max(substring(passage_id from 5)::int) from cms.cms_passages), 0),
                coalesce((select max(r.last_no) from cms.cms_key_reservations r where r.kind = 'passage'), 0)) + 1;
  if n > 9999 then raise exception 'No passage number is left (PSG-9999 is the last).'; end if;
  id := 'PSG-' || lpad(n::text, 4, '0');
  if coalesce(current_setting('cms.dry_run', true), '') = 'on' then
    perform set_config('cms.dry_minted', 'on', true);   -- the number it would get; nothing recorded
  else
    insert into cms.cms_key_reservations (kind, prefix, first_no, last_no, purpose, status, reserved_by, closed_at, note)
      values ('passage', 'PSG', n, n, left(coalesce(nullif(btrim(p_purpose), ''), 'passage ' || id), 300), 'used', coalesce(nullif(btrim(p_by), ''), 'cms'), now(), id);
  end if;
  return id;
end;
$$;
revoke execute on function cms.cms_mint_passage(text, text) from public;

-- ---------------------------------------------------------------- data blocks (tables and charts drawn by the CMS / app, §8)
/** Null when the data blocks are well formed, else why not. [{kind: table | bar_chart | pictogram, title?, columns: [text], rows: [[cell]], unit?, caption?}] */
create function cms.cms_passage_blocks_problem(b jsonb)
  returns text
  language sql
  immutable
  set search_path = ''
as $$
  select case
    when b is null or jsonb_typeof(b) <> 'array' then 'data blocks must be a list'
    else (select string_agg(format('block %s: %s', x.n, x.why), '; ' order by x.n) from (
            select e.n, case
              when jsonb_typeof(e.v) <> 'object' then 'not an object'
              when coalesce(e.v ->> 'kind', '') not in ('table', 'bar_chart', 'pictogram') then 'kind must be table, bar_chart or pictogram'
              when jsonb_typeof(e.v -> 'columns') <> 'array' or jsonb_array_length(e.v -> 'columns') = 0 then 'needs its columns'
              when jsonb_typeof(e.v -> 'rows') <> 'array' or jsonb_array_length(e.v -> 'rows') = 0 then 'needs its rows'
              when exists (select 1 from jsonb_array_elements(e.v -> 'rows') r where jsonb_typeof(r) <> 'array' or jsonb_array_length(r) <> jsonb_array_length(e.v -> 'columns'))
                then 'every row needs one cell per column'
              when exists (select 1 from jsonb_object_keys(e.v) k where k not in ('kind', 'title', 'columns', 'rows', 'unit', 'caption')) then 'unknown field'
            end as why
            from jsonb_array_elements(b) with ordinality as e(v, n)) x where x.why is not null)
  end;
$$;
revoke execute on function cms.cms_passage_blocks_problem(jsonb) from public;
grant execute on function cms.cms_passage_blocks_problem(jsonb) to authenticated;

-- ---------------------------------------------------------------- the version trigger: word count, approval rules
create function cms.cms_passage_version_flags()
  returns trigger
  language plpgsql
  set search_path = ''
as $$
declare
  p cms.cms_passages;
  rng int[];
  why text;
begin
  new.word_count := cms.cms_word_count(new.text);   -- always the database's count, never the caller's
  why := cms.cms_passage_blocks_problem(new.data_blocks);
  if why is not null then raise exception '% v%: %.', new.passage_id, new.version_no, why; end if;
  if new.status = 'approved' and (tg_op = 'INSERT' or old.status is distinct from 'approved') then
    select * into p from cms.cms_passages where passage_id = new.passage_id;
    if p.retired_at is not null then raise exception '% is retired; restore it before approving.', new.passage_id; end if;
    if new.originality_pending then
      raise exception '% v% can''t be approved yet: its originality check is pending (run the passage check from the Mac).', new.passage_id, new.version_no;
    end if;
    if new.image_status = 'needs_image' then raise exception '% v% can''t be approved yet: its picture is pending.', new.passage_id, new.version_no; end if;
    if new.image_status = 'to_check' then raise exception '% v% can''t be approved yet: its picture is to check.', new.passage_id, new.version_no; end if;
    if new.reading_level is null then raise exception '% v% can''t be approved yet: its reading level (1–5) is not set.', new.passage_id, new.version_no; end if;
    if new.familiarity is null then raise exception '% v% can''t be approved yet: its familiarity (Everyday · Less familiar · Rare) is not set.', new.passage_id, new.version_no; end if;
    rng := cms.cms_passage_word_range(p.locale, new.passage_type, p.class);
    if rng is not null and (new.word_count < rng[1] or new.word_count > rng[2]) and btrim(coalesce(new.length_override_reason, '')) = '' then
      raise exception '% v% can''t be approved yet: % words, outside % words for Class %; give a reason to approve it anyway.',
        new.passage_id, new.version_no, new.word_count, rng[1] || '–' || rng[2], p.class;
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function cms.cms_passage_version_flags() from public;
create trigger cms_passage_version_flags before insert or update on cms.cms_passage_versions
  for each row execute function cms.cms_passage_version_flags();

-- ---------------------------------------------------------------- a passage version as one JSON (audit before → after)
create function cms.cms_passage_state(p_version_id bigint)
  returns jsonb
  language sql
  stable
  set search_path = ''
as $$
  select jsonb_build_object('class', p.class, 'locale', p.locale, 'passage_type', v.passage_type, 'title', v.title, 'text', v.text,
           'data_blocks', v.data_blocks, 'word_count', v.word_count, 'reading_level', v.reading_level, 'setting_id', v.setting_id,
           'topic_note', v.topic_note, 'familiarity', v.familiarity, 'length_override_reason', v.length_override_reason,
           'image_status', v.image_status, 'image_brief', v.image_brief, 'status', v.status)
    from cms.cms_passage_versions v join cms.cms_passages p on p.passage_id = v.passage_id
   where v.version_id = p_version_id;
$$;
revoke execute on function cms.cms_passage_state(bigint) from public;
grant execute on function cms.cms_passage_state(bigint) to authenticated;

-- ---------------------------------------------------------------- save (create / edit), admin only, audited
-- p = { mode: create | edit, passage_id?, base_version_no?, class (create), locale? (create, IN), variant_of? (create),
--       passage_type, title, text, data_blocks?, reading_level?, setting_id?, topic_note?, familiarity?, length_override_reason?,
--       picture_needed?, image_brief?, reason? }
-- edit: an open (draft / Needs review) version is changed in place (originality pending again when the title, text or data
-- change); an approved or rejected one gets a new version, Needs review, originality pending. The class never changes.
create function cms.cms_save_passage(p jsonb)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  mode text := p ->> 'mode';
  ps cms.cms_passages;
  cur cms.cms_passage_versions;
  pid text;
  vid bigint;
  vno int;
  act text;
  before jsonb;
  after jsonb;
  pic boolean := coalesce((p ->> 'picture_needed')::boolean, false);
  wording_changed boolean;
begin
  if not cms.cms_is_admin(uid) then raise exception 'Only the CMS admin can save passages.' using errcode = '42501'; end if;
  if mode is null or mode not in ('create', 'edit') then raise exception 'Unknown passage save mode "%".', coalesce(mode, 'null'); end if;
  if coalesce(p ->> 'passage_type', '') not in ('story', 'poem', 'informational', 'technical', 'letter_notice_diary_dialogue', 'case_based') then
    raise exception 'Passage type "%" is not one of: story, poem, informational, technical, letter_notice_diary_dialogue, case_based.', coalesce(p ->> 'passage_type', 'none');
  end if;
  if coalesce(btrim(p ->> 'title'), '') = '' then raise exception 'A passage needs a title.'; end if;
  if coalesce(btrim(p ->> 'text'), '') = '' then raise exception 'The passage text is empty.'; end if;
  if (p ->> 'reading_level') is not null and (p ->> 'reading_level')::int not between 1 and 5 then raise exception 'Reading level is 1–5.'; end if;
  if (p ->> 'familiarity') is not null and p ->> 'familiarity' not in ('Everyday', 'Less familiar', 'Rare') then
    raise exception 'Familiarity is Everyday, Less familiar or Rare.';
  end if;
  if nullif(p ->> 'setting_id', '') is not null and not exists (select 1 from cms.cms_settings s where s.setting_id = p ->> 'setting_id' and s.status <> 'retired') then
    raise exception 'Setting % is not in the CMS (or it is retired).', p ->> 'setting_id';
  end if;
  if pic and (p -> 'image_brief') is null then raise exception 'A picture is needed, so the image brief is required.'; end if;

  if mode = 'create' then
    if coalesce((p ->> 'class')::int, 0) not between 1 and 6 then raise exception 'A passage needs its class (1–6).'; end if;
    if coalesce(p ->> 'locale', 'IN') not in ('IN', 'US') then raise exception 'Locale is IN or US.'; end if;
    if nullif(p ->> 'variant_of', '') is not null and not exists (select 1 from cms.cms_passages x where x.passage_id = p ->> 'variant_of') then
      raise exception 'Passage % (variant_of) does not exist.', p ->> 'variant_of';
    end if;
    pid := cms.cms_mint_passage('passage (CMS save)', 'Sambit');
    insert into cms.cms_passages (passage_id, class, locale, variant_of, current_version)
      values (pid, (p ->> 'class')::int, coalesce(p ->> 'locale', 'IN'), nullif(p ->> 'variant_of', ''), 1);
    vno := 1; act := 'create'; before := null;
    insert into cms.cms_passage_versions (passage_id, version_no, status, passage_type, title, text, created_from)
      values (pid, 1, 'in_review', p ->> 'passage_type', btrim(p ->> 'title'), p ->> 'text', 'manual') returning version_id into vid;
    wording_changed := true;
  else
    select * into ps from cms.cms_passages where passage_id = p ->> 'passage_id' for update;
    if not found then raise exception 'Passage % does not exist.', p ->> 'passage_id'; end if;
    if ps.retired_at is not null then raise exception 'Passage % is retired; restore it before editing.', ps.passage_id; end if;
    if (p ->> 'base_version_no')::int is distinct from ps.current_version then
      raise exception 'Passage % changed since you opened it (it is now at v%). Reload and edit again.', ps.passage_id, ps.current_version;
    end if;
    if (p ->> 'class') is not null and (p ->> 'class')::int <> ps.class then raise exception 'A passage''s class never changes (% is Class %).', ps.passage_id, ps.class; end if;
    pid := ps.passage_id;
    select * into cur from cms.cms_passage_versions where passage_id = pid and version_no = ps.current_version for update;
    before := cms.cms_passage_state(cur.version_id);
    wording_changed := cur.title is distinct from btrim(p ->> 'title') or cur.text is distinct from p ->> 'text'
                       or cur.data_blocks is distinct from coalesce(p -> 'data_blocks', '[]');
    if cur.status in ('draft', 'in_review') then
      vid := cur.version_id; vno := cur.version_no; act := 'edit_draft';
    else
      vno := ps.current_version + 1; act := 'new_version';
      insert into cms.cms_passage_versions (passage_id, version_no, status, passage_type, title, text, created_from, image_status, image_brief, image_path)
        values (pid, vno, 'in_review', p ->> 'passage_type', btrim(p ->> 'title'), p ->> 'text', 'edit', cur.image_status, cur.image_brief, cur.image_path)
        returning version_id into vid;
      update cms.cms_passages set current_version = vno where passage_id = pid;
      wording_changed := true;   -- a new version is checked again
    end if;
  end if;
  update cms.cms_passage_versions set
    passage_type = p ->> 'passage_type', title = btrim(p ->> 'title'), text = p ->> 'text', data_blocks = coalesce(p -> 'data_blocks', '[]'),
    reading_level = (p ->> 'reading_level')::smallint, setting_id = nullif(p ->> 'setting_id', ''),
    topic_note = nullif(btrim(coalesce(p ->> 'topic_note', '')), ''), familiarity = nullif(p ->> 'familiarity', ''),
    length_override_reason = nullif(btrim(coalesce(p ->> 'length_override_reason', '')), ''),
    image_brief = coalesce(p -> 'image_brief', image_brief),
    image_status = case when pic and image_status is null then 'needs_image' when not pic and image_status = 'needs_image' then null else image_status end,
    originality_pending = case when wording_changed then true else originality_pending end,
    edited_at = case when act = 'create' then null else now() end
   where version_id = vid;
  after := cms.cms_passage_state(vid);
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
    values ('passage', 'cms_passage_versions', pid || ' v' || vno, act,
            coalesce(nullif(btrim(coalesce(p ->> 'reason', '')), ''), case act when 'create' then 'added in the CMS' end),
            case when act = 'create' then jsonb_build_object('status', jsonb_build_object('before', null, 'after', 'in_review'), 'flags', jsonb_build_array('originality_pending'))
                 else (select jsonb_object_agg(k, jsonb_build_object('before', before -> k, 'after', after -> k)) from jsonb_object_keys(after) k where before -> k is distinct from after -> k) end,
            uid, 'Sambit');
  return jsonb_build_object('passage_id', pid, 'version_no', vno, 'mode', act, 'word_count', after -> 'word_count',
                            'originality_pending', (select v.originality_pending from cms.cms_passage_versions v where v.version_id = vid));
end;
$$;
revoke execute on function cms.cms_save_passage(jsonb) from public;
grant execute on function cms.cms_save_passage(jsonb) to authenticated;

-- ---------------------------------------------------------------- status: submit / withdraw / approve / reject (admin, audited)
-- p = { passage_id, version_no, action, reason?, length_override_reason? (approve: a passage outside its word range) }
create function cms.cms_set_passage_status(p jsonb)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  act text := p ->> 'action';
  ps cms.cms_passages;
  cur cms.cms_passage_versions;
  next_status text;
  why text := nullif(btrim(coalesce(p ->> 'reason', '')), '');
begin
  if not cms.cms_is_admin(uid) then raise exception 'Only the CMS admin can review passages.' using errcode = '42501'; end if;
  select * into ps from cms.cms_passages where passage_id = p ->> 'passage_id' for update;
  if not found then raise exception 'Passage % does not exist.', p ->> 'passage_id'; end if;
  if ps.retired_at is not null then raise exception 'Passage % is retired.', ps.passage_id; end if;
  if (p ->> 'version_no')::int is distinct from ps.current_version then raise exception 'Only the current version (v%) can be reviewed.', ps.current_version; end if;
  select * into cur from cms.cms_passage_versions where passage_id = ps.passage_id and version_no = ps.current_version for update;
  next_status := case
    when act = 'submit' and cur.status = 'draft' then 'in_review'
    when act = 'withdraw' and cur.status = 'in_review' then 'draft'
    when act = 'approve' and cur.status in ('draft', 'in_review') then 'approved'
    when act = 'reject' and cur.status in ('draft', 'in_review') then 'rejected' end;
  if next_status is null then raise exception 'Can''t %: v% is %.', coalesce(act, 'null'), cur.version_no, cur.status; end if;
  if act = 'reject' and why is null then raise exception 'A rejection needs a reason.'; end if;
  if act = 'approve' and nullif(btrim(coalesce(p ->> 'length_override_reason', '')), '') is not null then
    update cms.cms_passage_versions set length_override_reason = btrim(p ->> 'length_override_reason') where version_id = cur.version_id;
  end if;
  update cms.cms_passage_versions set status = next_status where version_id = cur.version_id;   -- the trigger applies the approval rules
  if next_status = 'approved' then update cms.cms_passages set approved_version = cur.version_no where passage_id = ps.passage_id; end if;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
    values ('passage', 'cms_passage_versions', ps.passage_id || ' v' || cur.version_no, act, why,
            jsonb_build_object('status', jsonb_build_object('before', cur.status, 'after', next_status))
              || case when act = 'approve' and nullif(btrim(coalesce(p ->> 'length_override_reason', '')), '') is not null
                      then jsonb_build_object('length_override_reason', btrim(p ->> 'length_override_reason')) else '{}' end,
            uid, 'Sambit');
  return jsonb_build_object('passage_id', ps.passage_id, 'version_no', cur.version_no, 'status', next_status);
end;
$$;
revoke execute on function cms.cms_set_passage_status(jsonb) from public;
grant execute on function cms.cms_set_passage_status(jsonb) to authenticated;

-- ---------------------------------------------------------------- the two settings (admin, audited before → after)
-- p = { key: passage_word_limits | passage_question_counts | passage_mix_topics, value, reason? }
create function cms.cms_save_passage_settings(p jsonb)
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
  if k is null or k not in ('passage_word_limits', 'passage_question_counts', 'passage_mix_topics') then raise exception 'Setting % is not a passage setting.', coalesce(k, 'null'); end if;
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
revoke execute on function cms.cms_save_passage_settings(jsonb) from public;
grant execute on function cms.cms_save_passage_settings(jsonb) to authenticated;
