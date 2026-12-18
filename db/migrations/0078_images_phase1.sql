-- Images phase 1 (Sambit, 18 Dec 2026; design ~/WitoScope/CMS-updates/2026-12-18-image-feature-design/design.md §2 and §11).
-- Gemini draws the pictures of micro-concept questions while they are still discovery groups (route B); a blind Gemini check
-- marks them auto-checked or failed; Sambit approves or rejects each picture. Schema cms only; adds only, except:
--   * the CHECK of cms_question_versions.image_status, cms_reviews.target / .action and cms_imports.kind are made WIDER
--     (every existing value kept);
--   * the unique index "one current image per version" of 0049 is replaced by "one current image per target and slot"
--     (a version's question picture is still one current row: slot defaults to 'question').
-- No existing row changes. No existing function, view, policy or trigger is replaced.
--
--  Statuses  per question version and per discovery group (image_status, null = no picture):
--              needs_image · generating (a job is queued or running) · to_check (generated, not checked; upload/manual)
--              · auto_checked · image_failed · has_image (= approved by Sambit)
--            per image (cms_version_images.check_state): generated · auto_checked · failed · approved · rejected
--  Media     cms_image_media: the editable description of each picture (question picture, or one option's picture) and
--            its child-facing alt text. A question version's or a discovery group's.
--  Images    cms_version_images (0049) gets: group_pk (a discovery group target), slot (question | option), the option
--            (option_key for a group; part_label + position for a version), description and style used, size, sha256,
--            check_state, attempt_no, job_id. version_id becomes nullable (exactly one of version_id / group_pk).
--  Checks    cms_image_checks: one row per blind check call (verdict, issues, the answer it picked, the key compared in
--            code AFTER the call, the reason line for Sambit's queue).
--  Jobs      cms_image_jobs: the queue. The CMS Regenerate button adds a job (admin); the Mac worker (npm run
--            images:worker, cms_owner) claims it with a lease, runs the shared module and records the result. Batch
--            results (batch_run.py --images on) are recorded as finished jobs of origin 'batch'.
--  Workers   cms_image_workers: the Mac worker's heartbeat (the screen says "Waiting for the Mac worker" without one).
--  Admin     (authenticated, admin only, audited)  cms_image_save_media · cms_image_queue · cms_image_cancel ·
--            cms_image_approve · cms_image_reject · cms_image_panel (read)
--  Scripts   (cms_owner session only, audited)      cms_image_worker_beat · cms_image_claim · cms_image_record ·
--            cms_image_job_fail
--  Blockers  a production question version can't be approved while its image_status is generating, auto_checked or
--            image_failed (new trigger; the existing needs_image / to_check blockers are unchanged).
--            A discovery group whose question needs a picture can't be accepted until its pictures are approved
--            (new trigger, step 2; groups already accepted are unchanged; Reject stays possible).
--  Left out (phase 1): the style table (the style block is a versioned JSON file in the repo; its sha is stored on every
--            image), the bank-question screens and option-picture export to the app.

-- ---------------------------------------------------------------- statuses
alter table cms.cms_question_versions drop constraint cms_question_versions_image_status_check;
alter table cms.cms_question_versions add constraint cms_question_versions_image_status_check
  check (image_status in ('needs_image', 'generating', 'to_check', 'auto_checked', 'image_failed', 'has_image'));
alter table cms.cms_question_versions add column image_alt text check (image_alt is null or length(btrim(image_alt)) between 1 and 400);

alter table cms.cms_discovery_groups add column image_status text
  check (image_status in ('needs_image', 'generating', 'to_check', 'auto_checked', 'image_failed', 'has_image'));

-- ---------------------------------------------------------------- media: what each picture should show
create table cms.cms_image_media (
  media_id     bigint generated always as identity primary key,
  version_id   bigint references cms.cms_question_versions (version_id),
  group_pk     bigint references cms.cms_discovery_groups (group_pk),
  slot         text not null check (slot in ('question', 'option')),
  option_key   text check (option_key ~ '^[A-F]$'),       -- a discovery group's option letter
  part_label   text,                                       -- a version's option (cms_version_options key)
  position     int check (position between 1 and 12),
  description  text not null check (length(btrim(description)) between 3 and 2000),
  alt_text     text check (alt_text is null or length(btrim(alt_text)) between 1 and 400),
  updated_at   timestamptz not null default now(),
  updated_by   text not null default 'Sambit',
  check ((version_id is null) <> (group_pk is null)),
  check ((slot = 'question' and option_key is null and part_label is null and position is null)
      or (slot = 'option' and group_pk is not null and option_key is not null and part_label is null and position is null)
      or (slot = 'option' and version_id is not null and option_key is null and position is not null))
);
create unique index cms_image_media_slot on cms.cms_image_media
  (coalesce(version_id, 0), coalesce(group_pk, 0), slot, coalesce(option_key, ''), coalesce(part_label, ''), coalesce(position, 0));

-- ---------------------------------------------------------------- images: history extended (0049)
alter table cms.cms_version_images alter column version_id drop not null;
alter table cms.cms_version_images
  add column group_pk      bigint references cms.cms_discovery_groups (group_pk),
  add column slot          text not null default 'question' check (slot in ('question', 'option')),
  add column option_key    text check (option_key ~ '^[A-F]$'),
  add column part_label    text,
  add column position      int check (position between 1 and 12),
  add column description   text,                              -- the exact description the model was given
  add column style_version text,
  add column style_sha     text check (style_sha ~ '^[0-9a-f]{64}$'),
  add column width         int check (width between 16 and 8192),
  add column height        int check (height between 16 and 8192),
  add column sha256        text check (sha256 ~ '^[0-9a-f]{64}$'),
  add column check_state   text check (check_state in ('generated', 'auto_checked', 'failed', 'approved', 'rejected')),
  add column attempt_no    int check (attempt_no between 1 and 9),
  add column job_id        bigint;
alter table cms.cms_version_images add constraint cms_version_images_target check ((version_id is null) <> (group_pk is null));
alter table cms.cms_version_images add constraint cms_version_images_slot_key check (
  (slot = 'question' and option_key is null and part_label is null and position is null)
  or (slot = 'option' and group_pk is not null and option_key is not null and part_label is null and position is null)
  or (slot = 'option' and version_id is not null and option_key is null and position is not null));
-- a generated picture of a group carries its provenance
alter table cms.cms_version_images add constraint cms_version_images_group_provenance check (
  group_pk is null or (source = 'generated' and image_path is not null and image_path ~ '^figures/gen/' and description is not null
                       and sha256 is not null and width is not null and height is not null and check_state is not null and attempt_no is not null));
drop index cms.cms_version_images_one_current;
create unique index cms_version_images_one_current on cms.cms_version_images
  (coalesce(version_id, 0), coalesce(group_pk, 0), slot, coalesce(option_key, ''), coalesce(part_label, ''), coalesce(position, 0))
  where state = 'current';
create index cms_version_images_group on cms.cms_version_images (group_pk, image_id) where group_pk is not null;

-- ---------------------------------------------------------------- jobs (the queue) and checks
create table cms.cms_image_jobs (
  job_id        bigint generated always as identity primary key,
  version_id    bigint references cms.cms_question_versions (version_id),
  group_pk      bigint references cms.cms_discovery_groups (group_pk),
  scope         text not null check (scope in ('all', 'question', 'options')),
  option_keys   text[],                         -- scope options: the chosen options (group letters)
  descriptions  jsonb not null,                 -- snapshot: {question: text|null, options: {A: text, …}}
  image_model   text,                           -- null = the module's default (cheaper tier)
  origin        text not null check (origin in ('button', 'batch')),
  run_id        text,                           -- the discovery run (batch) or null
  status        text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'cancelled')),
  attempts      int not null default 0 check (attempts between 0 and 9),
  result        text check (result in ('auto_checked', 'failed')),
  reason        text,
  lease_by      text,
  lease_until   timestamptz,
  estimate_usd  numeric(10, 4),
  cost_usd      numeric(10, 4) not null default 0 check (cost_usd >= 0),
  requested_by  uuid,
  requested_label text not null default 'Sambit',
  created_at    timestamptz not null default now(),
  started_at    timestamptz,
  finished_at   timestamptz,
  check ((version_id is null) <> (group_pk is null)),
  check (jsonb_typeof(descriptions) = 'object'),
  check (scope <> 'options' or coalesce(array_length(option_keys, 1), 0) > 0),
  check ((status in ('done', 'failed')) = (result is not null)),
  check (status <> 'running' or (lease_by is not null and lease_until is not null))
);
create unique index cms_image_jobs_one_open on cms.cms_image_jobs (coalesce(version_id, 0), coalesce(group_pk, 0)) where status in ('queued', 'running');
create index cms_image_jobs_queue on cms.cms_image_jobs (status, job_id);
alter table cms.cms_version_images add constraint cms_version_images_job foreign key (job_id) references cms.cms_image_jobs (job_id);

create table cms.cms_image_checks (
  check_id      bigint generated always as identity primary key,
  job_id        bigint not null references cms.cms_image_jobs (job_id),
  attempt_no    int not null check (attempt_no between 1 and 9),
  version_id    bigint references cms.cms_question_versions (version_id),
  group_pk      bigint references cms.cms_discovery_groups (group_pk),
  image_ids     bigint[] not null,
  model         text not null,
  prompt_sha    text not null,
  shown_order   text[] not null,                -- the options in the order shown to the checker (original keys)
  confusing     boolean not null,
  issues        jsonb not null check (jsonb_typeof(issues) = 'array'),
  picked        text,                           -- the original option key it chose, a typed value, or 'cannot_tell'
  key           text not null,                  -- the CMS key, compared by the script after the call (never sent)
  match         boolean not null,
  verdict       text not null check (verdict in ('pass', 'fail')),
  reason        text,
  cost_usd      numeric(10, 4) not null default 0,
  created_at    timestamptz not null default now(),
  check ((version_id is null) <> (group_pk is null)),
  check (verdict = 'fail' or (match and not confusing))
);
create index cms_image_checks_job on cms.cms_image_checks (job_id, attempt_no);

create table cms.cms_image_workers (
  worker_id     text primary key check (length(worker_id) between 3 and 120),
  host          text,
  pid           int,
  started_at    timestamptz not null default now(),
  heartbeat_at  timestamptz not null default now(),
  stopped_at    timestamptz
);

alter table cms.cms_image_media enable row level security;
alter table cms.cms_image_jobs enable row level security;
alter table cms.cms_image_checks enable row level security;
alter table cms.cms_image_workers enable row level security;
grant select on cms.cms_image_media, cms.cms_image_jobs, cms.cms_image_checks, cms.cms_image_workers to authenticated;
create policy cms_admin_only on cms.cms_image_media for all to authenticated
  using (cms.cms_is_admin((select cms.cms_current_uid()))) with check (cms.cms_is_admin((select cms.cms_current_uid())));
create policy cms_admin_only on cms.cms_image_jobs for all to authenticated
  using (cms.cms_is_admin((select cms.cms_current_uid()))) with check (cms.cms_is_admin((select cms.cms_current_uid())));
create policy cms_admin_only on cms.cms_image_checks for all to authenticated
  using (cms.cms_is_admin((select cms.cms_current_uid()))) with check (cms.cms_is_admin((select cms.cms_current_uid())));
create policy cms_admin_only on cms.cms_image_workers for all to authenticated
  using (cms.cms_is_admin((select cms.cms_current_uid()))) with check (cms.cms_is_admin((select cms.cms_current_uid())));

-- ---------------------------------------------------------------- audit and import values made wider
alter table cms.cms_reviews drop constraint cms_reviews_target_check;
alter table cms.cms_reviews add constraint cms_reviews_target_check check (target in ('question_version', 'catalogue', 'course', 'lease', 'keys', 'passage', 'image'));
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
  'passage_recheck',
  'image_media', 'image_job', 'image_job_cancel', 'image_generated', 'image_job_failed', 'image_approve', 'image_reject'));

alter table cms.cms_imports drop constraint cms_imports_kind_check;
alter table cms.cms_imports add constraint cms_imports_kind_check check (kind in (
  'chapter', 'topics', 'seed', 'sources', 'book', 'originality', 'proposals', 'figures', 'updates', 'upload', 'science', 'science_rationalise',
  'tier_recompute', 'held_out', 'held_out_place', 'concept_class', 'book_chapters', 'course_upload', 'generation_pack', 'micro_concepts', 'discovery',
  'images'));

-- ---------------------------------------------------------------- helpers (internal; no login role may execute them)
/** The audit target id of an image target. */
create function cms.cms_image_target_label(p_version bigint, p_group bigint)
  returns text
  language sql
  stable
  set search_path = ''
as $$
  select case when p_group is not null then (select g.run_id || ' · ' || g.concept_id || ' · ' || g.group_id from cms.cms_discovery_groups g where g.group_pk = p_group)
              else (select v.question_id || ' v' || v.version_no from cms.cms_question_versions v where v.version_id = p_version) end
$$;
revoke execute on function cms.cms_image_target_label(bigint, bigint) from public;

/** A target may get pictures: a discovery group that has a question and is not rejected, or an open production version. */
create function cms.cms_image_target_problem(p_version bigint, p_group bigint)
  returns text
  language plpgsql
  stable
  set search_path = ''
as $$
declare
  g cms.cms_discovery_groups;
  v record;
begin
  if (p_version is null) = (p_group is null) then return 'give exactly one of a question version or a discovery group'; end if;
  if p_group is not null then
    select * into g from cms.cms_discovery_groups where group_pk = p_group;
    if not found then return 'discovery group ' || p_group || ' does not exist'; end if;
    if g.question is null then return 'discovery group ' || g.group_id || ' of ' || g.concept_id || ' has no question yet'; end if;
    if g.status = 'rejected' then return 'discovery group ' || g.group_id || ' of ' || g.concept_id || ' is rejected'; end if;
    return null;
  end if;
  select qv.status, q.bank, q.question_id into v from cms.cms_question_versions qv join cms.cms_questions q on q.question_id = qv.question_id where qv.version_id = p_version;
  if not found then return 'question version ' || p_version || ' does not exist'; end if;
  if v.bank = 'gold' then return v.question_id || ' is a gold question: its pictures are never generated'; end if;
  if v.status not in ('draft', 'in_review') then return v.question_id || ' is ' || v.status || '; Edit makes a new version first'; end if;
  return null;
end;
$$;
revoke execute on function cms.cms_image_target_problem(bigint, bigint) from public;

/** The question-level image status, from the media, the current images and the jobs. Returns null when the target has no
 *  media rows (a version whose picture is handled the 0049 way keeps its own status). */
create function cms.cms_image_status_of(p_version bigint, p_group bigint)
  returns text
  language plpgsql
  stable
  set search_path = ''
as $$
declare
  n_media int;
  n_missing int;
  states text[];
  last_job cms.cms_image_jobs;
begin
  select count(*) into n_media from cms.cms_image_media m
   where m.version_id is not distinct from p_version and m.group_pk is not distinct from p_group;
  if n_media = 0 then return null; end if;
  if exists (select 1 from cms.cms_image_jobs j where j.version_id is not distinct from p_version and j.group_pk is not distinct from p_group
              and j.status in ('queued', 'running')) then
    return 'generating';
  end if;
  select count(*) filter (where i.image_id is null), array_agg(i.check_state) filter (where i.image_id is not null)
    into n_missing, states
    from cms.cms_image_media m
    left join cms.cms_version_images i on i.state = 'current'
         and i.version_id is not distinct from m.version_id and i.group_pk is not distinct from m.group_pk and i.slot = m.slot
         and i.option_key is not distinct from m.option_key and i.part_label is not distinct from m.part_label and i.position is not distinct from m.position
   where m.version_id is not distinct from p_version and m.group_pk is not distinct from p_group;
  if n_missing > 0 then
    select * into last_job from cms.cms_image_jobs j
     where j.version_id is not distinct from p_version and j.group_pk is not distinct from p_group and j.status <> 'cancelled'
     order by j.job_id desc limit 1;
    return case when found and last_job.status = 'failed' then 'image_failed' else 'needs_image' end;
  end if;
  if 'failed' = any(states) then return 'image_failed'; end if;
  if 'generated' = any(states) then return 'to_check'; end if;
  if states <@ array['approved'] then return 'has_image'; end if;
  return 'auto_checked';
end;
$$;
revoke execute on function cms.cms_image_status_of(bigint, bigint) from public;

/** Write the status where it is derived (media rows exist). */
create function cms.cms_image_refresh(p_version bigint, p_group bigint)
  returns text
  language plpgsql
  set search_path = ''
as $$
declare
  s text := cms.cms_image_status_of(p_version, p_group);
begin
  if p_group is not null then
    update cms.cms_discovery_groups set image_status = s where group_pk = p_group and image_status is distinct from s;
  elsif s is not null then
    update cms.cms_question_versions set image_status = s, edited_at = now() where version_id = p_version and image_status is distinct from s;
  end if;
  return s;
end;
$$;
revoke execute on function cms.cms_image_refresh(bigint, bigint) from public;

/** Upsert the media rows of a target from {question: {description, alt_text} | null, options: [{key, description, alt_text}],
 *  remove: [keys]}. Returns the field diff (empty object = nothing changed). Internal: callers check the caller. */
create function cms.cms_image_media_apply(p_version bigint, p_group bigint, p jsonb, p_by text)
  returns jsonb
  language plpgsql
  set search_path = ''
as $$
declare
  diff jsonb := '{}';
  o jsonb;
  k text;
  cur cms.cms_image_media;
  d text;
  a text;
  opt_keys text[];
begin
  if p_group is not null then
    select array_agg(x) into opt_keys from jsonb_object_keys(coalesce((select g.question -> 'options' from cms.cms_discovery_groups g where g.group_pk = p_group), '{}')) x;
  end if;
  if p ? 'question' and jsonb_typeof(p -> 'question') = 'object' then
    d := nullif(btrim(p -> 'question' ->> 'description'), '');
    a := nullif(btrim(p -> 'question' ->> 'alt_text'), '');
    if d is null then raise exception 'The question picture needs a description.'; end if;
    select * into cur from cms.cms_image_media m where m.version_id is not distinct from p_version and m.group_pk is not distinct from p_group and m.slot = 'question';
    if not found then
      insert into cms.cms_image_media (version_id, group_pk, slot, description, alt_text, updated_by) values (p_version, p_group, 'question', d, a, p_by);
      diff := diff || jsonb_build_object('question', jsonb_build_object('before', null, 'after', jsonb_build_object('description', d, 'alt_text', a)));
    elsif cur.description is distinct from d or cur.alt_text is distinct from a then
      update cms.cms_image_media set description = d, alt_text = a, updated_at = now(), updated_by = p_by where media_id = cur.media_id;
      diff := diff || jsonb_build_object('question', jsonb_build_object('before', jsonb_build_object('description', cur.description, 'alt_text', cur.alt_text),
                                                                        'after', jsonb_build_object('description', d, 'alt_text', a)));
    end if;
  end if;
  for o in select * from jsonb_array_elements(coalesce(p -> 'options', '[]')) loop
    if p_group is null then raise exception 'Option pictures of bank questions are not in this build.'; end if;
    k := upper(btrim(o ->> 'key'));
    if k is null or k !~ '^[A-F]$' or not (k = any(coalesce(opt_keys, '{}'))) then raise exception 'Option % is not an option of this question.', coalesce(k, 'null'); end if;
    d := nullif(btrim(o ->> 'description'), '');
    a := nullif(btrim(o ->> 'alt_text'), '');
    if d is null then raise exception 'The picture of option % needs a description.', k; end if;
    select * into cur from cms.cms_image_media m where m.group_pk = p_group and m.slot = 'option' and m.option_key = k;
    if not found then
      insert into cms.cms_image_media (group_pk, slot, option_key, description, alt_text, updated_by) values (p_group, 'option', k, d, a, p_by);
      diff := diff || jsonb_build_object('option ' || k, jsonb_build_object('before', null, 'after', jsonb_build_object('description', d, 'alt_text', a)));
    elsif cur.description is distinct from d or cur.alt_text is distinct from a then
      update cms.cms_image_media set description = d, alt_text = a, updated_at = now(), updated_by = p_by where media_id = cur.media_id;
      diff := diff || jsonb_build_object('option ' || k, jsonb_build_object('before', jsonb_build_object('description', cur.description, 'alt_text', cur.alt_text),
                                                                           'after', jsonb_build_object('description', d, 'alt_text', a)));
    end if;
  end loop;
  -- removing an option picture's description: only while it has no current picture (a picture is rejected first)
  for k in select upper(btrim(x)) from jsonb_array_elements_text(coalesce(p -> 'remove', '[]')) x loop
    select * into cur from cms.cms_image_media m where m.group_pk = p_group and m.slot = 'option' and m.option_key = k;
    if found then
      if exists (select 1 from cms.cms_version_images i where i.group_pk = p_group and i.slot = 'option' and i.option_key = k and i.state = 'current') then
        raise exception 'Option % has a picture; reject it before removing its description.', k;
      end if;
      delete from cms.cms_image_media where media_id = cur.media_id;
      diff := diff || jsonb_build_object('option ' || k, jsonb_build_object('before', jsonb_build_object('description', cur.description, 'alt_text', cur.alt_text), 'after', null));
    end if;
  end loop;
  return diff;
end;
$$;
revoke execute on function cms.cms_image_media_apply(bigint, bigint, jsonb, text) from public;

-- ---------------------------------------------------------------- admin: save descriptions (explicit Save)
-- p: {group_pk | version_id, question?: {description, alt_text}, options?: [{key, description, alt_text}], remove?: [keys], note?}
create function cms.cms_image_save_media(p jsonb)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  vid bigint := (p ->> 'version_id')::bigint;
  gpk bigint := (p ->> 'group_pk')::bigint;
  prob text;
  diff jsonb;
begin
  if not cms.cms_is_admin(uid) then raise exception 'Only the CMS admin can edit picture descriptions.' using errcode = '42501'; end if;
  prob := cms.cms_image_target_problem(vid, gpk);
  if prob is not null then raise exception 'No pictures here: %.', prob; end if;
  if vid is not null then raise exception 'Pictures of bank questions are not in this build (discovery groups only).'; end if;
  perform 1 from cms.cms_discovery_groups where group_pk = gpk for update;
  diff := cms.cms_image_media_apply(vid, gpk, p, 'Sambit');
  if diff = '{}' then return jsonb_build_object('changed', false, 'image_status', cms.cms_image_status_of(vid, gpk)); end if;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
    values ('image', 'cms_image_media', cms.cms_image_target_label(vid, gpk), 'image_media', nullif(btrim(p ->> 'note'), ''),
            diff || jsonb_build_object('group_pk', gpk), uid, 'Sambit');
  return jsonb_build_object('changed', true, 'image_status', cms.cms_image_refresh(vid, gpk));
end;
$$;
revoke execute on function cms.cms_image_save_media(jsonb) from public;
grant execute on function cms.cms_image_save_media(jsonb) to authenticated;

-- ---------------------------------------------------------------- admin: queue a (re)generation
-- p: {group_pk, scope: all|question|options, option_keys?: [..], question?/options?: descriptions to save first (as
--     cms_image_save_media), image_model?, estimate_usd?, note?}
create function cms.cms_image_queue(p jsonb)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  vid bigint := (p ->> 'version_id')::bigint;
  gpk bigint := (p ->> 'group_pk')::bigint;
  sc text := coalesce(p ->> 'scope', 'all');
  keys text[];
  prob text;
  diff jsonb;
  snap jsonb;
  jid bigint;
  model text := nullif(btrim(p ->> 'image_model'), '');
begin
  if not cms.cms_is_admin(uid) then raise exception 'Only the CMS admin can queue pictures.' using errcode = '42501'; end if;
  prob := cms.cms_image_target_problem(vid, gpk);
  if prob is not null then raise exception 'No pictures here: %.', prob; end if;
  if vid is not null then raise exception 'Pictures of bank questions are not in this build (discovery groups only).'; end if;
  if sc not in ('all', 'question', 'options') then raise exception 'Scope % is not all, question or options.', sc; end if;
  if model is not null and model !~ '^gemini-[a-z0-9.-]+$' then raise exception 'Image model % is not a Gemini model id.', model; end if;
  perform 1 from cms.cms_discovery_groups where group_pk = gpk for update;
  if exists (select 1 from cms.cms_image_jobs j where j.group_pk = gpk and j.status in ('queued', 'running')) then
    raise exception 'A picture job for this group is already queued or running.';
  end if;
  diff := cms.cms_image_media_apply(vid, gpk, p, 'Sambit');
  select array_agg(upper(btrim(x)) order by 1) into keys from jsonb_array_elements_text(coalesce(p -> 'option_keys', '[]')) x;
  if sc = 'question' and not exists (select 1 from cms.cms_image_media m where m.group_pk = gpk and m.slot = 'question') then
    raise exception 'The question picture has no description yet.';
  end if;
  if sc = 'options' then
    if coalesce(array_length(keys, 1), 0) = 0 then raise exception 'Choose the options to regenerate.'; end if;
    if exists (select 1 from unnest(keys) k where not exists (select 1 from cms.cms_image_media m where m.group_pk = gpk and m.slot = 'option' and m.option_key = k)) then
      raise exception 'Every chosen option needs a picture description first.';
    end if;
  end if;
  if not exists (select 1 from cms.cms_image_media m where m.group_pk = gpk) then raise exception 'Nothing to draw: add a description first.'; end if;
  snap := jsonb_build_object(
    'question', (select m.description from cms.cms_image_media m where m.group_pk = gpk and m.slot = 'question'),
    'options', coalesce((select jsonb_object_agg(m.option_key, m.description) from cms.cms_image_media m where m.group_pk = gpk and m.slot = 'option'), '{}'));
  insert into cms.cms_image_jobs (group_pk, scope, option_keys, descriptions, image_model, origin, estimate_usd, requested_by, requested_label)
    values (gpk, sc, case when sc = 'options' then keys end, snap, model, 'button', (p ->> 'estimate_usd')::numeric, uid, 'Sambit')
    returning job_id into jid;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
    values ('image', 'cms_image_jobs', cms.cms_image_target_label(vid, gpk), 'image_job', nullif(btrim(p ->> 'note'), ''),
            jsonb_build_object('job_id', jid, 'group_pk', gpk, 'scope', sc, 'option_keys', keys, 'image_model', model, 'estimate_usd', p -> 'estimate_usd')
              || case when diff = '{}' then '{}'::jsonb else jsonb_build_object('descriptions', diff) end,
            uid, 'Sambit');
  return jsonb_build_object('job_id', jid, 'image_status', cms.cms_image_refresh(vid, gpk));
end;
$$;
revoke execute on function cms.cms_image_queue(jsonb) from public;
grant execute on function cms.cms_image_queue(jsonb) to authenticated;

-- ---------------------------------------------------------------- admin: cancel a queued job
create function cms.cms_image_cancel(p_job bigint, p_note text default null)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  j cms.cms_image_jobs;
begin
  if not cms.cms_is_admin(uid) then raise exception 'Only the CMS admin can cancel picture jobs.' using errcode = '42501'; end if;
  select * into j from cms.cms_image_jobs where job_id = p_job for update;
  if not found then raise exception 'Picture job % does not exist.', p_job; end if;
  if j.status = 'cancelled' then return jsonb_build_object('changed', false, 'status', j.status); end if;
  if j.status <> 'queued' then raise exception 'Job % is %; only a queued job can be cancelled.', p_job, j.status; end if;
  update cms.cms_image_jobs set status = 'cancelled', finished_at = now(), reason = coalesce(nullif(btrim(p_note), ''), 'cancelled by Sambit') where job_id = p_job;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
    values ('image', 'cms_image_jobs', cms.cms_image_target_label(j.version_id, j.group_pk), 'image_job_cancel', nullif(btrim(p_note), ''),
            jsonb_build_object('job_id', p_job, 'status', jsonb_build_object('before', j.status, 'after', 'cancelled')), uid, 'Sambit');
  return jsonb_build_object('changed', true, 'status', 'cancelled', 'image_status', cms.cms_image_refresh(j.version_id, j.group_pk));
end;
$$;
revoke execute on function cms.cms_image_cancel(bigint, text) from public;
grant execute on function cms.cms_image_cancel(bigint, text) to authenticated;

-- ---------------------------------------------------------------- admin: approve / reject one picture
create function cms.cms_image_decide(p_image bigint, p_decision text, p_note text)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  i cms.cms_version_images;
  nxt text := case p_decision when 'approve' then 'approved' when 'reject' then 'rejected' end;
begin
  if not cms.cms_is_admin(uid) then raise exception 'Only the CMS admin can approve or reject pictures.' using errcode = '42501'; end if;
  if nxt is null then raise exception 'Decision % is not approve or reject.', p_decision; end if;
  select * into i from cms.cms_version_images where image_id = p_image for update;
  if not found then raise exception 'Picture % does not exist.', p_image; end if;
  if i.check_state is null then raise exception 'Picture % was not made by the image generator; use the image panel.', p_image; end if;
  if i.state <> 'current' then raise exception 'Picture % is an earlier picture; only the current one can be decided.', p_image; end if;
  if i.check_state = nxt then return jsonb_build_object('changed', false, 'check_state', nxt); end if;
  if i.check_state = 'rejected' then raise exception 'Picture % is rejected; regenerate it.', p_image; end if;
  if nxt = 'rejected' and nullif(btrim(p_note), '') is null then raise exception 'Say why the picture is rejected (it is shown in the queue).'; end if;
  if exists (select 1 from cms.cms_image_jobs j where j.version_id is not distinct from i.version_id and j.group_pk is not distinct from i.group_pk and j.status in ('queued', 'running')) then
    raise exception 'A picture job for this question is queued or running; wait for it or cancel it.';
  end if;
  update cms.cms_version_images set check_state = nxt, state = case when nxt = 'rejected' then 'previous' else state end,
         note = concat_ws(' · ', note, nullif(btrim(p_note), '')) where image_id = p_image;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
    values ('image', 'cms_version_images', cms.cms_image_target_label(i.version_id, i.group_pk),
            case when nxt = 'approved' then 'image_approve' else 'image_reject' end, nullif(btrim(p_note), ''),
            jsonb_build_object('image_id', p_image, 'slot', i.slot, 'option_key', i.option_key, 'image_path', i.image_path,
                               'check_state', jsonb_build_object('before', i.check_state, 'after', nxt)), uid, 'Sambit');
  return jsonb_build_object('changed', true, 'check_state', nxt, 'image_status', cms.cms_image_refresh(i.version_id, i.group_pk));
end;
$$;
revoke execute on function cms.cms_image_decide(bigint, text, text) from public;

create function cms.cms_image_approve(p_image bigint, p_note text default null)
  returns jsonb
  language sql
  security definer
  set search_path = ''
as $$
  select cms.cms_image_decide(p_image, 'approve', p_note)
$$;
create function cms.cms_image_reject(p_image bigint, p_note text)
  returns jsonb
  language sql
  security definer
  set search_path = ''
as $$
  select cms.cms_image_decide(p_image, 'reject', p_note)
$$;
revoke execute on function cms.cms_image_approve(bigint, text) from public;
revoke execute on function cms.cms_image_reject(bigint, text) from public;
grant execute on function cms.cms_image_approve(bigint, text) to authenticated;
grant execute on function cms.cms_image_reject(bigint, text) to authenticated;

-- ---------------------------------------------------------------- admin: everything the screen shows for one group
create function cms.cms_image_panel(p_group bigint)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
as $$
begin
  if not cms.cms_is_admin(cms.cms_current_uid()) then raise exception 'Only the CMS admin can see pictures.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'group_pk', p_group,
    'image_status', (select g.image_status from cms.cms_discovery_groups g where g.group_pk = p_group),
    'media', coalesce((select jsonb_agg(jsonb_build_object('slot', m.slot, 'option_key', m.option_key, 'description', m.description, 'alt_text', m.alt_text,
                                                           'updated_at', m.updated_at) order by m.slot desc, m.option_key)
                         from cms.cms_image_media m where m.group_pk = p_group), '[]'),
    'images', coalesce((select jsonb_agg(jsonb_build_object('image_id', i.image_id, 'slot', i.slot, 'option_key', i.option_key, 'state', i.state,
                                                            'check_state', i.check_state, 'image_path', i.image_path, 'width', i.width, 'height', i.height,
                                                            'model', i.model, 'description', i.description, 'style_version', i.style_version,
                                                            'attempt_no', i.attempt_no, 'job_id', i.job_id, 'cost_usd', i.cost_usd, 'note', i.note,
                                                            'created_at', i.created_at) order by i.image_id desc)
                          from cms.cms_version_images i where i.group_pk = p_group), '[]'),
    'checks', coalesce((select jsonb_agg(jsonb_build_object('check_id', c.check_id, 'job_id', c.job_id, 'attempt_no', c.attempt_no, 'verdict', c.verdict,
                                                            'confusing', c.confusing, 'issues', c.issues, 'picked', c.picked, 'key', c.key, 'match', c.match,
                                                            'reason', c.reason, 'model', c.model, 'image_ids', c.image_ids, 'created_at', c.created_at) order by c.check_id desc)
                          from cms.cms_image_checks c where c.group_pk = p_group), '[]'),
    'jobs', coalesce((select jsonb_agg(jsonb_build_object('job_id', j.job_id, 'scope', j.scope, 'option_keys', j.option_keys, 'status', j.status,
                                                          'result', j.result, 'reason', j.reason, 'origin', j.origin, 'image_model', j.image_model,
                                                          'attempts', j.attempts, 'estimate_usd', j.estimate_usd, 'cost_usd', j.cost_usd,
                                                          'created_at', j.created_at, 'started_at', j.started_at, 'finished_at', j.finished_at,
                                                          'lease_by', j.lease_by) order by j.job_id desc)
                        from (select * from cms.cms_image_jobs x where x.group_pk = p_group order by x.job_id desc limit 10) j), '[]'),
    'worker', (select jsonb_build_object('worker_id', w.worker_id, 'heartbeat_at', w.heartbeat_at, 'alive', w.stopped_at is null and w.heartbeat_at > now() - interval '90 seconds')
                 from cms.cms_image_workers w order by w.heartbeat_at desc limit 1));
end;
$$;
revoke execute on function cms.cms_image_panel(bigint) from public;
grant execute on function cms.cms_image_panel(bigint) to authenticated;

-- ---------------------------------------------------------------- scripts (cms_owner session only)
create function cms.cms_image_assert_script()
  returns void
  language plpgsql
  stable
  set search_path = ''
as $$
begin
  if session_user::text <> 'cms_owner' then raise exception 'Only a Mac script session (cms_owner) can do this.' using errcode = '42501'; end if;
end;
$$;
revoke execute on function cms.cms_image_assert_script() from public;

/** The Mac worker's heartbeat; p_stop marks it stopped. */
create function cms.cms_image_worker_beat(p_worker text, p_host text, p_pid int, p_stop boolean default false)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
begin
  perform cms.cms_image_assert_script();
  insert into cms.cms_image_workers (worker_id, host, pid, heartbeat_at, stopped_at) values (p_worker, p_host, p_pid, now(), case when p_stop then now() end)
  on conflict (worker_id) do update set host = excluded.host, pid = excluded.pid, heartbeat_at = now(),
     stopped_at = case when p_stop then now() else null end,
     started_at = case when cms.cms_image_workers.stopped_at is not null then now() else cms.cms_image_workers.started_at end;
  return jsonb_build_object('worker_id', p_worker, 'stopped', p_stop);
end;
$$;
revoke execute on function cms.cms_image_worker_beat(text, text, int, boolean) from public;

/** Claim the oldest queued job (a running job whose lease ran out is queued again first). Returns the job and its target's
 *  question, or null when the queue is empty. */
create function cms.cms_image_claim(p_worker text, p_minutes int default 15)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  j cms.cms_image_jobs;
  g cms.cms_discovery_groups;
begin
  perform cms.cms_image_assert_script();
  if p_minutes < 1 or p_minutes > 120 then raise exception 'A job lease lasts 1 to 120 minutes.'; end if;
  update cms.cms_image_jobs set status = 'queued', lease_by = null, lease_until = null, reason = 'lease of ' || lease_by || ' ran out; queued again'
   where status = 'running' and lease_until < now() and origin = 'button';
  select * into j from cms.cms_image_jobs where status = 'queued' order by job_id limit 1 for update skip locked;
  if not found then return null; end if;
  update cms.cms_image_jobs set status = 'running', lease_by = p_worker, lease_until = now() + make_interval(mins => p_minutes),
         started_at = coalesce(started_at, now()), attempts = attempts
   where job_id = j.job_id returning * into j;
  select * into g from cms.cms_discovery_groups where group_pk = j.group_pk;
  return jsonb_build_object('job', to_jsonb(j), 'group', jsonb_build_object('group_pk', g.group_pk, 'run_id', g.run_id, 'concept_id', g.concept_id,
                            'group_id', g.group_id, 'kind', g.kind, 'question', g.question, 'status', g.status));
end;
$$;
revoke execute on function cms.cms_image_claim(text, int) from public;

/** Record the result of the shared module for one question (button job or batch). Idempotent: a result whose first image
 *  path is already stored changes nothing.
 *  p: {job_id? (button) | origin: 'batch', run_id, group_pk, scope, descriptions, image_model},
 *     result: auto_checked|failed, reason, attempts, cost_usd, by_label, import_id?,
 *     images: [{attempt_no, slot, option_key, image_path, width, height, sha256, model, prompt_sha, description, style_version,
 *               style_sha, cost_usd, final: bool, check_state}],
 *     checks: [{attempt_no, image_paths: [...], model, prompt_sha, shown_order, confusing, issues, picked, key, match, verdict, reason, cost_usd}]} */
create function cms.cms_image_record(p jsonb)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  jid bigint := (p ->> 'job_id')::bigint;
  j cms.cms_image_jobs;
  gpk bigint;
  prob text;
  im jsonb;
  ck jsonb;
  new_id bigint;
  paths text[];
  ids bigint[];
  n_img int := 0;
  n_chk int := 0;
  res text := p ->> 'result';
  v_by text := coalesce(nullif(btrim(p ->> 'by_label'), ''), 'images');
  first_path text := p -> 'images' -> 0 ->> 'image_path';
  media_diff jsonb := '{}';
begin
  perform cms.cms_image_assert_script();
  if res not in ('auto_checked', 'failed') then raise exception 'Result % is not auto_checked or failed.', coalesce(res, 'null'); end if;
  if first_path is not null and exists (select 1 from cms.cms_version_images i where i.image_path = first_path) then
    return jsonb_build_object('changed', false, 'reason', 'already recorded');
  end if;
  if jid is not null then
    select * into j from cms.cms_image_jobs where job_id = jid for update;
    if not found then raise exception 'Picture job % does not exist.', jid; end if;
    if j.status <> 'running' then raise exception 'Job % is % (not running); its result is not recorded.', jid, j.status; end if;
    gpk := j.group_pk;
  else
    if p ->> 'origin' is distinct from 'batch' then raise exception 'A result without a job must have origin batch.'; end if;
    gpk := (p ->> 'group_pk')::bigint;
    prob := cms.cms_image_target_problem(null, gpk);
    if prob is not null then raise exception 'No pictures here: %.', prob; end if;
    if exists (select 1 from cms.cms_image_jobs x where x.group_pk = gpk and x.status in ('queued', 'running')) then
      raise exception 'Group % has a queued or running picture job; the batch result is not recorded.', gpk;
    end if;
    -- the batch's descriptions become the group's media (only where none exists: Sambit's saved text wins)
    if not exists (select 1 from cms.cms_image_media m where m.group_pk = gpk and m.slot = 'question') and nullif(btrim(p -> 'descriptions' ->> 'question'), '') is not null then
      media_diff := cms.cms_image_media_apply(null, gpk, jsonb_build_object('question', jsonb_build_object('description', p -> 'descriptions' ->> 'question')), v_by);
    end if;
    insert into cms.cms_image_jobs (group_pk, scope, option_keys, descriptions, image_model, origin, run_id, status, started_at, lease_by, lease_until, requested_label)
      values (gpk, coalesce(p ->> 'scope', 'question'), null, coalesce(p -> 'descriptions', '{}'), nullif(p ->> 'image_model', ''), 'batch', p ->> 'run_id',
              'running', now(), v_by, now() + interval '5 minutes', v_by)
      returning * into j;
    jid := j.job_id;
  end if;
  -- images: attempt by attempt; a slot's new picture makes the earlier current one 'previous'
  for im in select * from jsonb_array_elements(coalesce(p -> 'images', '[]')) order by ((value ->> 'attempt_no')::int) loop
    update cms.cms_version_images set state = 'previous'
     where group_pk = gpk and state = 'current' and slot = im ->> 'slot' and option_key is not distinct from nullif(im ->> 'option_key', '');
    insert into cms.cms_version_images (group_pk, slot, option_key, image_path, source, state, provider, model, prompt_sha, cost_usd, description,
                                        style_version, style_sha, width, height, sha256, check_state, attempt_no, job_id, by_label, note)
      values (gpk, im ->> 'slot', nullif(im ->> 'option_key', ''), im ->> 'image_path', 'generated', 'current', 'vertex', im ->> 'model', im ->> 'prompt_sha',
              coalesce((im ->> 'cost_usd')::numeric, 0), im ->> 'description', im ->> 'style_version', im ->> 'style_sha',
              (im ->> 'width')::int, (im ->> 'height')::int, im ->> 'sha256', coalesce(im ->> 'check_state', case when res = 'auto_checked' then 'auto_checked' else 'failed' end),
              (im ->> 'attempt_no')::int, jid, v_by, nullif(im ->> 'note', ''))
      returning image_id into new_id;
    n_img := n_img + 1;
  end loop;
  -- earlier attempts' pictures of a slot that the later attempt replaced are 'previous' with check_state failed
  update cms.cms_version_images i set check_state = 'failed'
   where i.job_id = jid and i.state = 'previous' and i.check_state <> 'failed';
  for ck in select * from jsonb_array_elements(coalesce(p -> 'checks', '[]')) loop
    select array_agg(x) into paths from jsonb_array_elements_text(coalesce(ck -> 'image_paths', '[]')) x;
    select array_agg(i.image_id order by i.image_id) into ids from cms.cms_version_images i where i.image_path = any(coalesce(paths, '{}'));
    if coalesce(array_length(ids, 1), 0) <> coalesce(array_length(paths, 1), 0) then raise exception 'A check names a picture that is not in this result.'; end if;
    insert into cms.cms_image_checks (job_id, attempt_no, group_pk, image_ids, model, prompt_sha, shown_order, confusing, issues, picked, key, match, verdict, reason, cost_usd)
      values (jid, (ck ->> 'attempt_no')::int, gpk, coalesce(ids, '{}'), ck ->> 'model', ck ->> 'prompt_sha',
              coalesce((select array_agg(x) from jsonb_array_elements_text(coalesce(ck -> 'shown_order', '[]')) x), '{}'),
              (ck ->> 'confusing')::boolean, coalesce(ck -> 'issues', '[]'), ck ->> 'picked', ck ->> 'key', (ck ->> 'match')::boolean, ck ->> 'verdict',
              ck ->> 'reason', coalesce((ck ->> 'cost_usd')::numeric, 0));
    n_chk := n_chk + 1;
  end loop;
  update cms.cms_image_jobs set status = case when res = 'auto_checked' then 'done' else 'failed' end, result = res, reason = nullif(btrim(p ->> 'reason'), ''),
         attempts = coalesce((p ->> 'attempts')::int, attempts), cost_usd = coalesce((p ->> 'cost_usd')::numeric, cost_usd), finished_at = now(),
         lease_until = null, lease_by = case when status = 'running' then lease_by end
   where job_id = jid;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_label, import_id)
    values ('image', 'cms_image_jobs', cms.cms_image_target_label(null, gpk), 'image_generated', nullif(btrim(p ->> 'reason'), ''),
            jsonb_build_object('job_id', jid, 'group_pk', gpk, 'result', res, 'images', n_img, 'checks', n_chk, 'cost_usd', p -> 'cost_usd', 'origin', j.origin)
              || case when media_diff = '{}' then '{}'::jsonb else jsonb_build_object('descriptions', media_diff) end,
            v_by, (p ->> 'import_id')::bigint);
  return jsonb_build_object('changed', true, 'job_id', jid, 'images', n_img, 'checks', n_chk, 'image_status', cms.cms_image_refresh(null, gpk));
end;
$$;
revoke execute on function cms.cms_image_record(jsonb) from public;

/** A job that could not finish (model error after its retry, a cap, a stop): failed with the reason; no picture written. */
create function cms.cms_image_job_fail(p_job bigint, p_reason text, p_cost numeric default 0, p_by text default 'images-worker')
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  j cms.cms_image_jobs;
begin
  perform cms.cms_image_assert_script();
  select * into j from cms.cms_image_jobs where job_id = p_job for update;
  if not found then raise exception 'Picture job % does not exist.', p_job; end if;
  if j.status <> 'running' then return jsonb_build_object('changed', false, 'status', j.status); end if;
  update cms.cms_image_jobs set status = 'failed', result = 'failed', reason = left(coalesce(nullif(btrim(p_reason), ''), 'failed'), 1000),
         cost_usd = cost_usd + coalesce(p_cost, 0), finished_at = now(), lease_until = null
   where job_id = p_job;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_label)
    values ('image', 'cms_image_jobs', cms.cms_image_target_label(j.version_id, j.group_pk), 'image_job_failed', left(p_reason, 1000),
            jsonb_build_object('job_id', p_job, 'cost_usd', p_cost), coalesce(nullif(btrim(p_by), ''), 'images-worker'));
  return jsonb_build_object('changed', true, 'status', 'failed', 'image_status', cms.cms_image_refresh(j.version_id, j.group_pk));
end;
$$;
revoke execute on function cms.cms_image_job_fail(bigint, text, numeric, text) from public;

-- ---------------------------------------------------------------- approval blocker for bank versions (new statuses)
create function cms.cms_version_image_gen_block()
  returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  if new.status = 'approved' and (tg_op = 'INSERT' or old.status is distinct from 'approved')
     and new.image_status in ('generating', 'auto_checked', 'image_failed')
     and exists (select 1 from cms.cms_questions q where q.question_id = new.question_id and q.bank = 'production') then
    raise exception 'v% of % can''t be approved yet: its picture is %.', new.version_no, new.question_id,
      case new.image_status when 'generating' then 'being generated' when 'auto_checked' then 'auto-checked but not approved by Sambit' else 'failed its check' end;
  end if;
  return new;
end;
$$;
revoke execute on function cms.cms_version_image_gen_block() from public;
create trigger cms_version_image_gen_block before insert or update of status on cms.cms_question_versions
  for each row execute function cms.cms_version_image_gen_block();

-- ---------------------------------------------------------------- Accept blocker for discovery groups (Sambit, 18 Dec 2026, step 2)
-- A group whose question needs a picture (the question the screen shows: review_edits.question, else question; needs_picture
-- true) can't be ACCEPTED (accepted or accepted_existing) until all its pictures are approved (image_status has_image).
-- Fires only on a move into an accepted status, so groups already accepted are unchanged; Reject and Edit stay possible.
create function cms.cms_discovery_image_accept_block()
  returns trigger
  language plpgsql
  set search_path = ''
as $$
declare
  q jsonb := case when coalesce(new.review_edits, '{}') ? 'question' then new.review_edits -> 'question' else new.question end;
begin
  if new.status in ('accepted', 'accepted_existing') and old.status not in ('accepted', 'accepted_existing')
     and jsonb_typeof(q) = 'object' and q -> 'needs_picture' = 'true'::jsonb
     and new.image_status is distinct from 'has_image' then
    raise exception 'group % of % can''t be accepted yet: its question needs a picture and %.', new.group_id, new.concept_id,
      case coalesce(new.image_status, 'needs_image')
        when 'needs_image' then 'it has no picture yet'
        when 'generating' then 'its pictures are being generated'
        when 'to_check' then 'its pictures are not checked yet'
        when 'auto_checked' then 'its pictures are auto-checked but not approved by Sambit'
        else 'its pictures failed their check' end;
  end if;
  return new;
end;
$$;
revoke execute on function cms.cms_discovery_image_accept_block() from public;
create trigger cms_discovery_image_accept_block before update of status on cms.cms_discovery_groups
  for each row execute function cms.cms_discovery_image_accept_block();
