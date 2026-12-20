-- School question → micro-concept mapping (Sambit, 20 Dec 2026; Part A). Schema cms only; adds only. No existing row,
-- function or view changes; two columns are added to existing tables and three CHECKs are only made wider.
--
-- Each Math school question (DAV / NCERT) gets ONE primary micro-concept and a few secondary ones per mapping run. Every
-- link carries an association (high / medium / low). The question mapping carries a confidence and a one-line reason.
-- Two runs are stored for the same questions: Claude (active) and Gemini (a second opinion, inactive). Most targets are
-- still PENDING discovery groups (no MCR yet): those links are STAGED and resolve when the group is accepted.
--
--  Tables   cms_mapping_runs               one row per model run (label MAP-2026-12-20-claude), model, prompt version,
--                                          the two snapshot refs (file + sha256), run-level active flag (one per subject).
--           cms_question_mappings          one row per run and question: the question version at mapping time, the
--                                          question's own concept, decision (own_concept / moved / new_skill /
--                                          low_confidence), move kind, new concept, confidence, reason, the model's
--                                          tentative links when low confidence (no links are made), the per-question
--                                          ACTIVE flag (at most one active mapping per question: switching it is the
--                                          undo), review status, loader flags. multi_skill is derived (2+ high links).
--           cms_question_mapping_links     primary | secondary, association (indexed column), target: an MCR, a
--                                          discovery group (key "<concept>/<group id>" + its text hash + group_pk), or a
--                                          proposal; resolved_micro_id (null until resolved) and state staged / resolved /
--                                          review with the reason. Exactly ONE live primary per mapping (unique index +
--                                          deferred check; a low-confidence mapping may have none). No cap on secondaries
--                                          in the database (cms_config.mapping_max_secondary only flags).
--           cms_mapping_proposals          a new micro-concept drafted during mapping: title, statement, type, home
--                                          concept, the questions behind it, the closest existing micro-concept, origin
--                                          "created during mapping to school questions". For the ACTIVE run each
--                                          proposal is also a discovery group of its own discovery run (origin 'mapping',
--                                          run id <label>-proposals), so it shows in the Discovery tab and is accepted,
--                                          rejected or edited through the existing discovery actions, unchanged.
--           cms_misconception_micro_matches  staging for catalogue misconception → micro-concept matches (Part C loads
--                                          it); cms_misconceptions.replaced_by_micro_id is the redirect (nothing deleted).
--  Columns  cms_discovery_runs.origin ('discovery' | 'mapping'), cms_misconceptions.replaced_by_micro_id.
--  View     cms_mapping_targets            every MCR and every micro-concept discovery group with its CURRENT text hash:
--                                          left(sha256(name || E'\n' || statement), 16 hex), the same as the run's
--                                          library snapshot. Group text = Sambit's edit, else the record (final), else the
--                                          merge (chosen), as cms_discovery_current (0077); MCR statement falls back to
--                                          failure_description. Read by the loader's dry run (cms_reader), the loader and
--                                          the resolution.
--  Resolution (triggers, never silent):
--           a discovery group moves to accepted / accepted_existing → each live link to it is checked: the question is
--           not retired and still at the mapped version, the MCR is live and its text hash equals the link's key hash →
--           resolved (resolved_micro_id = the MCR); otherwise state 'review' with the reason. A group that is rejected
--           sends its links to review. A retired MCR sends the links resolved to it to review. One audit row per event.
--           An accepted proposal group's MCR gets origin "created during mapping to school questions (<model>)".
--  Functions
--           cms_mapping_load_batch(p)         loader (cms_owner only; npm run mapping:load). Add-only and idempotent: a
--                                             question already mapped in the run is left alone.
--           cms_mapping_set_active(run, questions, note)  screen action (authenticated, admin only, audited): make a
--                                             run's mappings the active ones for the given questions (null = all of the
--                                             run, and the run becomes the active run). Switching back is the undo.
--           internal: cms_mapping_link_state, cms_mapping_group_decided, cms_mapping_micro_retired,
--                     cms_mapping_primary_check (not executable by any login role).
--  Grants   every new function: no PUBLIC, anon, cms_reader; authenticated only for cms_mapping_set_active.
--  Nothing here changes a question, its text or a version, and nothing creates or approves a bank question.

-- ---------------------------------------------------------------- columns on existing tables (additive)
alter table cms.cms_discovery_runs add column origin text not null default 'discovery' check (origin in ('discovery', 'mapping'));
alter table cms.cms_misconceptions add column replaced_by_micro_id text references cms.cms_micro_concepts (micro_id);

-- ---------------------------------------------------------------- tables
create table cms.cms_mapping_runs (
  run_id            bigint generated always as identity primary key,
  run_label         text not null unique check (run_label ~ '^MAP-[0-9]{4}-[0-9]{2}-[0-9]{2}-[a-z0-9][a-z0-9-]{1,40}$'),
  subject           text not null default 'math' check (subject = 'math'),
  model             text not null check (model in ('claude', 'gemini')),
  model_name        text,
  prompt_version    text not null check (prompt_version ~ '^v[0-9]+'),
  library_snapshot  jsonb not null check (jsonb_typeof(library_snapshot) = 'object' and library_snapshot ? 'sha256'),
  question_snapshot jsonb not null check (jsonb_typeof(question_snapshot) = 'object' and question_snapshot ? 'sha256'),
  is_active         boolean not null default false,
  note              text,
  import_id         bigint references cms.cms_imports (import_id),
  created_at        timestamptz not null default now(),
  created_by        text not null default 'cms'
);
create unique index cms_mapping_runs_one_active on cms.cms_mapping_runs (subject) where is_active;

create table cms.cms_mapping_proposals (
  proposal_pk      bigint generated always as identity primary key,
  run_id           bigint not null references cms.cms_mapping_runs (run_id),
  proposal_id      text not null check (proposal_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,40}$'),
  title            text not null check (btrim(title) <> ''),
  statement        text not null check (btrim(statement) <> ''),
  type             text not null check (type in ('base_skill', 'misconception', 'hidden_rule', 'question_pattern', 'shortcut', 'slip')),
  home_concept_id  text not null references cms.cms_concepts (concept_id),
  question_ids     text[] not null check (cardinality(question_ids) > 0),
  closest_existing jsonb check (closest_existing is null or jsonb_typeof(closest_existing) = 'object'),
  origin           text not null default 'created during mapping to school questions' check (origin = 'created during mapping to school questions'),
  group_pk         bigint unique references cms.cms_discovery_groups (group_pk),
  created_at       timestamptz not null default now(),
  unique (run_id, proposal_id)
);

create table cms.cms_question_mappings (
  mapping_id          bigint generated always as identity primary key,
  run_id              bigint not null references cms.cms_mapping_runs (run_id),
  question_id         text not null references cms.cms_questions (question_id),
  question_version    int not null check (question_version > 0),
  batch_group         smallint check (batch_group between 1 and 99),
  original_concept_id text references cms.cms_concepts (concept_id),
  decision            text not null check (decision in ('own_concept', 'moved', 'new_skill', 'low_confidence')),
  move_kind           text check (move_kind in ('existing_secondary_concept', 'within_group', 'another_group')),
  via_dedupe          boolean not null default false,
  new_concept_id      text references cms.cms_concepts (concept_id),
  confidence          text not null check (confidence in ('high', 'medium', 'low')),
  reason              text,
  tentative           jsonb check (tentative is null or jsonb_typeof(tentative) = 'object'),
  is_active           boolean not null default false,
  review_status       text not null default 'to_review' check (review_status in ('to_review', 'accepted', 'changed', 'needs_another_look')),
  reviewed_by         uuid,
  reviewed_at         timestamptz,
  review_note         text,
  flags               jsonb not null default '[]' check (jsonb_typeof(flags) = 'array'),
  created_at          timestamptz not null default now(),
  unique (run_id, question_id),
  check ((decision = 'moved') = (move_kind is not null)),
  check (decision <> 'low_confidence' or tentative is not null),
  check (review_status not in ('accepted', 'changed') or reviewed_at is not null)
);
create unique index cms_question_mappings_one_active on cms.cms_question_mappings (question_id) where is_active;
create index cms_question_mappings_question on cms.cms_question_mappings (question_id);
create index cms_question_mappings_review on cms.cms_question_mappings (run_id, review_status);

create table cms.cms_question_mapping_links (
  link_id            bigint generated always as identity primary key,
  mapping_id         bigint not null references cms.cms_question_mappings (mapping_id),
  role               text not null check (role in ('primary', 'secondary')),
  association        text not null check (association in ('high', 'medium', 'low')),
  position           smallint not null check (position >= 0),
  target_kind        text not null check (target_kind in ('micro', 'discovery_group', 'proposal')),
  micro_id           text references cms.cms_micro_concepts (micro_id),         -- target_kind micro: the MCR named
  discovery_key      text check (discovery_key ~ '^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$'),
  key_hash           text check (key_hash ~ '^[0-9a-f]{16}$'),
  group_pk           bigint references cms.cms_discovery_groups (group_pk),
  proposal_pk        bigint references cms.cms_mapping_proposals (proposal_pk),
  target_batch_group smallint check (target_batch_group between 1 and 99),
  resolved_micro_id  text references cms.cms_micro_concepts (micro_id),
  state              text not null check (state in ('staged', 'resolved', 'review')),
  state_reason       text,
  state_at           timestamptz not null default now(),
  source             text not null default 'model' check (source in ('model', 'reviewer')),
  removed_at         timestamptz,
  removed_by         uuid,
  created_at         timestamptz not null default now(),
  check ((role = 'primary') = (position = 0)),
  check ((state = 'resolved') = (resolved_micro_id is not null)),
  check ((state = 'review') = (state_reason is not null)),
  check (target_kind <> 'micro' or (micro_id is not null and group_pk is null and proposal_pk is null and key_hash is not null)),
  check (target_kind <> 'discovery_group' or (group_pk is not null and discovery_key is not null and key_hash is not null and micro_id is null and proposal_pk is null)),
  check (target_kind <> 'proposal' or (proposal_pk is not null and micro_id is null and discovery_key is null)),
  check ((removed_at is null) = (removed_by is null))
);
create unique index cms_question_mapping_links_one_primary on cms.cms_question_mapping_links (mapping_id) where role = 'primary' and removed_at is null;
create unique index cms_question_mapping_links_position on cms.cms_question_mapping_links (mapping_id, position) where removed_at is null;
create unique index cms_question_mapping_links_target on cms.cms_question_mapping_links
  (mapping_id, coalesce(micro_id, 'g' || group_pk::text, 'p' || proposal_pk::text)) where removed_at is null;
create index cms_question_mapping_links_mapping on cms.cms_question_mapping_links (mapping_id);
create index cms_question_mapping_links_association on cms.cms_question_mapping_links (association);
create index cms_question_mapping_links_group on cms.cms_question_mapping_links (group_pk) where group_pk is not null;
create index cms_question_mapping_links_resolved on cms.cms_question_mapping_links (resolved_micro_id) where resolved_micro_id is not null;
create index cms_question_mapping_links_proposal on cms.cms_question_mapping_links (proposal_pk) where proposal_pk is not null;
create index cms_question_mapping_links_state on cms.cms_question_mapping_links (state) where state <> 'resolved';

create table cms.cms_misconception_micro_matches (
  match_id          bigint generated always as identity primary key,
  run_label         text not null check (run_label ~ '^[A-Za-z0-9][A-Za-z0-9._-]{2,80}$'),
  model             text not null check (model in ('claude', 'gemini')),
  misconception_id  text not null references cms.cms_misconceptions (misconception_id),
  strength          text not null check (strength in ('same', 'partly', 'none')),
  found_at          text check (found_at in ('own_concept', 'same_group', 'other_group')),
  target_kind       text check (target_kind in ('micro', 'discovery_group', 'proposal')),
  micro_id          text references cms.cms_micro_concepts (micro_id),
  discovery_key     text check (discovery_key ~ '^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$'),
  key_hash          text check (key_hash ~ '^[0-9a-f]{16}$'),
  group_pk          bigint references cms.cms_discovery_groups (group_pk),
  proposal          jsonb check (proposal is null or jsonb_typeof(proposal) = 'object'),
  confidence        text check (confidence in ('high', 'medium', 'low')),
  reason            text,
  resolved_micro_id text references cms.cms_micro_concepts (micro_id),
  state             text not null default 'staged' check (state in ('staged', 'resolved', 'review', 'applied', 'not_used')),
  state_reason      text,
  is_active         boolean not null default false,
  review_status     text not null default 'to_review' check (review_status in ('to_review', 'accepted', 'changed', 'needs_another_look')),
  reviewed_by       uuid,
  reviewed_at       timestamptz,
  import_id         bigint references cms.cms_imports (import_id),
  created_at        timestamptz not null default now(),
  unique (run_label, misconception_id),
  check ((state in ('resolved', 'applied')) = (resolved_micro_id is not null)),
  check (strength = 'same' or target_kind is null or target_kind = 'proposal')
);
create unique index cms_misconception_micro_matches_one_active on cms.cms_misconception_micro_matches (misconception_id) where is_active;
create index cms_misconception_micro_matches_group on cms.cms_misconception_micro_matches (group_pk) where group_pk is not null;

alter table cms.cms_mapping_runs enable row level security;
alter table cms.cms_mapping_proposals enable row level security;
alter table cms.cms_question_mappings enable row level security;
alter table cms.cms_question_mapping_links enable row level security;
alter table cms.cms_misconception_micro_matches enable row level security;
grant select on cms.cms_mapping_runs, cms.cms_mapping_proposals, cms.cms_question_mappings, cms.cms_question_mapping_links,
  cms.cms_misconception_micro_matches to authenticated;
create policy cms_admin_only on cms.cms_mapping_runs for all to authenticated
  using (cms.cms_is_admin((select cms.cms_current_uid()))) with check (cms.cms_is_admin((select cms.cms_current_uid())));
create policy cms_admin_only on cms.cms_mapping_proposals for all to authenticated
  using (cms.cms_is_admin((select cms.cms_current_uid()))) with check (cms.cms_is_admin((select cms.cms_current_uid())));
create policy cms_admin_only on cms.cms_question_mappings for all to authenticated
  using (cms.cms_is_admin((select cms.cms_current_uid()))) with check (cms.cms_is_admin((select cms.cms_current_uid())));
create policy cms_admin_only on cms.cms_question_mapping_links for all to authenticated
  using (cms.cms_is_admin((select cms.cms_current_uid()))) with check (cms.cms_is_admin((select cms.cms_current_uid())));
create policy cms_admin_only on cms.cms_misconception_micro_matches for all to authenticated
  using (cms.cms_is_admin((select cms.cms_current_uid()))) with check (cms.cms_is_admin((select cms.cms_current_uid())));

-- ---------------------------------------------------------------- setting: secondaries above this are FLAGGED (never refused)
insert into cms.cms_config (key, value, note)
values ('mapping_max_secondary', '4'::jsonb, 'Question mapping (0081): a mapping with more secondary micro-concepts than this is flagged by the loader and the screen; nothing is refused.')
on conflict (key) do nothing;

-- ---------------------------------------------------------------- audit and import values made wider (every existing value kept)
alter table cms.cms_reviews drop constraint cms_reviews_target_check;
alter table cms.cms_reviews add constraint cms_reviews_target_check check (target in ('question_version', 'catalogue', 'course', 'lease', 'keys', 'passage', 'image', 'mapping'));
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
  'image_media', 'image_job', 'image_job_cancel', 'image_generated', 'image_job_failed', 'image_approve', 'image_reject',
  'image_restore',
  'mapping_load', 'mapping_resolve', 'mapping_active', 'mapping_review', 'mapping_edit'));
alter table cms.cms_imports drop constraint cms_imports_kind_check;
alter table cms.cms_imports add constraint cms_imports_kind_check check (kind in (
  'chapter', 'topics', 'seed', 'sources', 'book', 'originality', 'proposals', 'figures', 'updates', 'upload', 'science', 'science_rationalise',
  'tier_recompute', 'held_out', 'held_out_place', 'concept_class', 'book_chapters', 'course_upload', 'generation_pack', 'micro_concepts', 'discovery',
  'images', 'mapping'));

-- ---------------------------------------------------------------- view: targets with their current text hash
create view cms.cms_mapping_targets with (security_invoker = true) as
select 'micro'::text as target_kind, m.micro_id as key, null::bigint as group_pk, null::text as discovery_run_id, m.concept_id,
       m.status, m.micro_id as micro_id, m.name,
       left(encode(sha256(convert_to(m.name || E'\n' || coalesce(nullif(m.statement, ''), nullif(m.failure_description, ''), ''), 'UTF8')), 'hex'), 16) as text_hash,
       false as run_superseded
  from cms.cms_micro_concepts m
union all
select 'discovery_group', g.concept_id || '/' || g.group_id, g.group_pk, g.run_id, g.concept_id, g.status, g.result_micro_id, t.name,
       left(encode(sha256(convert_to(coalesce(t.name, '') || E'\n' || coalesce(t.statement, ''), 'UTF8')), 'hex'), 16),
       r.status = 'superseded'
  from cms.cms_discovery_groups g
  join cms.cms_discovery_runs r on r.run_id = g.run_id
  cross join lateral (select
       case when coalesce(g.review_edits, '{}') ? 'name' then g.review_edits ->> 'name'
            when nullif(btrim(g.final ->> 'name'), '') is not null then g.final ->> 'name'
            else g.chosen ->> 'name' end as name,
       case when coalesce(g.review_edits, '{}') ? 'statement' then g.review_edits ->> 'statement'
            when nullif(btrim(g.final ->> 'statement'), '') is not null then g.final ->> 'statement'
            else g.chosen ->> 'statement' end as statement) t
 where g.kind = 'micro_concept';
grant select on cms.cms_mapping_targets to authenticated;

-- ---------------------------------------------------------------- internal: the state of one link
-- (state, reason, resolved micro) from the question (retired? still at the mapped version?) and the target's status and
-- current text hash. The loader's dry run (scripts/lib/mapping.ts linkState) applies the same rules.
create function cms.cms_mapping_link_state(p_target_kind text, p_micro_id text, p_group_pk bigint, p_key text, p_key_hash text,
                                           p_proposal_pk bigint, p_question_id text, p_question_version int)
  returns table (state text, reason text, resolved_micro_id text)
  language plpgsql
  stable
  set search_path = ''
as $$
declare
  q record;
  g cms.cms_mapping_targets;
  m cms.cms_mapping_targets;
  v_group bigint := p_group_pk;
begin
  select qq.current_version, qq.retired_at into q from cms.cms_questions qq where qq.question_id = p_question_id;
  if q.retired_at is not null then return query select 'review'::text, 'question retired'::text, null::text; return; end if;
  if q.current_version is distinct from p_question_version then
    return query select 'review'::text, format('question version changed (mapped v%s, now v%s)', p_question_version, q.current_version), null::text; return;
  end if;
  if p_target_kind = 'micro' then
    select * into m from cms.cms_mapping_targets t where t.target_kind = 'micro' and t.key = p_micro_id;
    if not found then return query select 'review'::text, 'micro-concept not found'::text, null::text; return; end if;
    if m.status = 'retired' then return query select 'review'::text, format('%s is retired', p_micro_id), null::text; return; end if;
    if m.text_hash <> p_key_hash then return query select 'review'::text, format('%s text changed since mapping', p_micro_id), null::text; return; end if;
    return query select 'resolved'::text, null::text, p_micro_id; return;
  end if;
  if p_target_kind = 'proposal' then
    if v_group is null then
      select pr.group_pk into v_group from cms.cms_mapping_proposals pr where pr.proposal_pk = p_proposal_pk;
      if v_group is null then return query select 'staged'::text, null::text, null::text; return; end if;   -- not in Discovery (inactive run)
    end if;
  end if;
  select * into g from cms.cms_mapping_targets t where t.target_kind = 'discovery_group' and t.group_pk = v_group;
  if not found then return query select 'review'::text, format('discovery group %s not found', v_group), null::text; return; end if;
  if p_target_kind = 'discovery_group' and g.key <> p_key then
    return query select 'review'::text, format('key %s does not match group %s (%s)', p_key, v_group, g.key), null::text; return;
  end if;
  if g.status = 'rejected' then return query select 'review'::text, 'discovery group rejected'::text, null::text; return; end if;
  if g.status = 'pending' then
    if g.run_superseded then return query select 'review'::text, 'discovery run superseded'::text, null::text; return; end if;
    if p_key_hash is not null and g.text_hash <> p_key_hash then
      return query select 'review'::text, 'discovery group text changed since mapping'::text, null::text; return;
    end if;
    return query select 'staged'::text, null::text, null::text; return;
  end if;
  -- accepted or accepted as existing: re-check against the micro-concept's text
  select * into m from cms.cms_mapping_targets t where t.target_kind = 'micro' and t.key = g.micro_id;
  if not found or m.status = 'retired' then
    return query select 'review'::text, format('group accepted, but %s is missing or retired', coalesce(g.micro_id, '?')), null::text; return;
  end if;
  if p_key_hash is null or m.text_hash <> p_key_hash then
    return query select 'review'::text,
      case when g.status = 'accepted_existing' then format('group accepted as existing %s (text differs from what was mapped)', g.micro_id)
           else format('group accepted as %s with a changed text', g.micro_id) end, null::text; return;
  end if;
  return query select 'resolved'::text, null::text, g.micro_id;
end;
$$;
revoke execute on function cms.cms_mapping_link_state(text, text, bigint, text, text, bigint, text, int) from public, anon, authenticated, cms_reader;

-- ---------------------------------------------------------------- internal: exactly one live primary per mapping
create function cms.cms_mapping_primary_check()
  returns trigger
  language plpgsql
  set search_path = ''
as $$
declare
  v_mapping bigint := case when tg_table_name = 'cms_question_mappings' then new.mapping_id else coalesce(new.mapping_id, old.mapping_id) end;
  d text;
  n_live int;
  n_primary int;
begin
  select decision into d from cms.cms_question_mappings where mapping_id = v_mapping;
  if d is null then return null; end if;
  select count(*), count(*) filter (where role = 'primary') into n_live, n_primary
    from cms.cms_question_mapping_links where mapping_id = v_mapping and removed_at is null;
  if not (n_primary = 1 or (n_live = 0 and d = 'low_confidence')) then
    raise exception 'Question mapping % must have exactly one primary micro-concept (has %).', v_mapping, n_primary using errcode = '23514';
  end if;
  return null;
end;
$$;
revoke execute on function cms.cms_mapping_primary_check() from public, anon, authenticated, cms_reader;
create constraint trigger cms_mapping_primary_check after insert or update or delete on cms.cms_question_mapping_links
  deferrable initially deferred for each row execute function cms.cms_mapping_primary_check();
create constraint trigger cms_mapping_primary_check after insert or update of decision on cms.cms_question_mappings
  deferrable initially deferred for each row execute function cms.cms_mapping_primary_check();

-- ---------------------------------------------------------------- resolution when a discovery group is decided
create function cms.cms_mapping_group_decided()
  returns trigger
  language plpgsql
  set search_path = ''
as $$
declare
  l record;
  s record;
  resolved jsonb := '[]';
  review jsonb := '[]';
  v_origin text;
  pr record;
begin
  for l in select k.link_id, k.target_kind, k.micro_id, k.group_pk, k.discovery_key, k.key_hash, k.proposal_pk, k.state, k.resolved_micro_id,
                  qm.question_id, qm.question_version
             from cms.cms_question_mapping_links k
             join cms.cms_question_mappings qm on qm.mapping_id = k.mapping_id
            where k.removed_at is null
              and (k.group_pk = new.group_pk or k.proposal_pk in (select p.proposal_pk from cms.cms_mapping_proposals p where p.group_pk = new.group_pk))
            for update of k
  loop
    select * into s from cms.cms_mapping_link_state(l.target_kind, l.micro_id, coalesce(l.group_pk, new.group_pk), l.discovery_key, l.key_hash,
                                                     l.proposal_pk, l.question_id, l.question_version);
    if s.state is distinct from l.state or s.resolved_micro_id is distinct from l.resolved_micro_id then
      update cms.cms_question_mapping_links set state = s.state, state_reason = s.reason, resolved_micro_id = s.resolved_micro_id, state_at = now()
       where link_id = l.link_id;
      if s.state = 'resolved' then resolved := resolved || to_jsonb(l.link_id);
      else review := review || jsonb_build_object('link_id', l.link_id, 'question_id', l.question_id, 'state', s.state, 'reason', s.reason); end if;
    end if;
  end loop;

  -- an accepted proposal: the MCR it created carries the mapping origin
  if new.status = 'accepted' and old.status is distinct from 'accepted' and new.result_micro_id is not null then
    select p.proposal_id, r.model into pr from cms.cms_mapping_proposals p join cms.cms_mapping_runs r on r.run_id = p.run_id where p.group_pk = new.group_pk;
    if found then
      v_origin := 'created during mapping to school questions (' || pr.model || ')';
      update cms.cms_micro_concepts set origin = v_origin where micro_id = new.result_micro_id and origin is distinct from v_origin;
      if found then
        insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
          values ('catalogue', 'cms_micro_concepts', new.result_micro_id, 'edit_catalogue', 'accepted mapping proposal ' || pr.proposal_id,
                  jsonb_build_object('origin', jsonb_build_object('after', v_origin), 'group_pk', new.group_pk), cms.cms_current_uid(), 'Sambit');
      end if;
    end if;
  end if;

  if jsonb_array_length(resolved) + jsonb_array_length(review) > 0 then
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('mapping', 'cms_question_mapping_links', 'group ' || new.group_pk, 'mapping_resolve',
              format('discovery group %s/%s %s → %s', new.concept_id, new.group_id, old.status, new.status),
              jsonb_build_object('group_pk', new.group_pk, 'status', jsonb_build_object('before', old.status, 'after', new.status),
                                 'micro_id', new.result_micro_id, 'resolved', resolved, 'review', review),
              cms.cms_current_uid(), case when cms.cms_current_uid() is null then 'cms' else 'Sambit' end);
  end if;
  return null;
end;
$$;
revoke execute on function cms.cms_mapping_group_decided() from public, anon, authenticated, cms_reader;
create trigger cms_mapping_group_decided after update of status, result_micro_id on cms.cms_discovery_groups
  for each row when (old.status is distinct from new.status or old.result_micro_id is distinct from new.result_micro_id)
  execute function cms.cms_mapping_group_decided();

-- ---------------------------------------------------------------- a retired MCR sends the links resolved to it to review
create function cms.cms_mapping_micro_retired()
  returns trigger
  language plpgsql
  set search_path = ''
as $$
declare
  ids jsonb;
begin
  with u as (
    update cms.cms_question_mapping_links set state = 'review', state_reason = new.micro_id || ' was retired', resolved_micro_id = null, state_at = now()
     where resolved_micro_id = new.micro_id and removed_at is null
    returning link_id)
  select coalesce(jsonb_agg(link_id), '[]') into ids from u;
  if jsonb_array_length(ids) > 0 then
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('mapping', 'cms_question_mapping_links', new.micro_id, 'mapping_resolve', new.micro_id || ' retired: its question links go to review',
              jsonb_build_object('micro_id', new.micro_id, 'review', ids), cms.cms_current_uid(), case when cms.cms_current_uid() is null then 'cms' else 'Sambit' end);
  end if;
  return null;
end;
$$;
revoke execute on function cms.cms_mapping_micro_retired() from public, anon, authenticated, cms_reader;
create trigger cms_mapping_micro_retired after update of status on cms.cms_micro_concepts
  for each row when (new.status = 'retired' and old.status is distinct from 'retired')
  execute function cms.cms_mapping_micro_retired();

-- ---------------------------------------------------------------- loader (cms_owner only): one unit of questions
-- p = {run: {label, model, model_name, prompt_version, library_snapshot, question_snapshot, active, note},
--      import_id, by, max_secondary, proposals: [{proposal_id, title, statement, type, home_concept_id, questions, closest_existing}],
--      questions: [{question_id, question_version, batch_group, original_concept_id, decision, move_kind, via_dedupe, new_concept_id,
--                   confidence, reason, tentative, flags, links: [{role, association, position, target_kind, micro_id, key, key_hash,
--                   group_pk, proposal_id, target_batch_group}]}]}
-- Add-only: the run, a proposal or a question mapping that exists is left alone (a run with other settings is refused).
create function cms.cms_mapping_load_batch(p jsonb)
  returns jsonb
  language plpgsql
  volatile
  set search_path = ''
as $$
declare
  r jsonb := p -> 'run';
  run cms.cms_mapping_runs;
  v_by text := coalesce(nullif(btrim(p ->> 'by'), ''), 'mapping:load');
  v_import bigint := (p ->> 'import_id')::bigint;
  v_max int := coalesce((p ->> 'max_secondary')::int, (select (value #>> '{}')::int from cms.cms_config where key = 'mapping_max_secondary'), 4);
  pj jsonb;
  qj jsonb;
  lj jsonb;
  v_prop bigint;
  v_group bigint;
  v_drun text;
  v_mapping bigint;
  v_active boolean;
  v_flags jsonb;
  v_nsec int;
  s record;
  v_ppk bigint;
  out jsonb := jsonb_build_object('run_created', false, 'proposals_new', 0, 'proposals_existing', 0, 'discovery_groups_new', 0,
                                  'mappings_new', 0, 'mappings_existing', 0, 'links_new', 0, 'staged', 0, 'resolved', 0, 'review', 0,
                                  'activated', 0, 'left_inactive', 0, 'low_confidence', 0, 'flag_version', 0, 'flag_text', 0, 'flag_over_secondary', 0,
                                  'review_reasons', '{}'::jsonb);
  inc text[];
begin
  -- the run (created once; the same label with other settings is refused)
  select * into run from cms.cms_mapping_runs where run_label = r ->> 'label' for update;
  if not found then
    if coalesce((r ->> 'active')::boolean, false) then
      update cms.cms_mapping_runs set is_active = false where subject = 'math' and is_active;
    end if;
    insert into cms.cms_mapping_runs (run_label, model, model_name, prompt_version, library_snapshot, question_snapshot, is_active, note, import_id, created_by)
      values (r ->> 'label', r ->> 'model', r ->> 'model_name', r ->> 'prompt_version', r -> 'library_snapshot', r -> 'question_snapshot',
              coalesce((r ->> 'active')::boolean, false), r ->> 'note', v_import, v_by)
      returning * into run;
    out := out || jsonb_build_object('run_created', true);
  elsif run.model <> r ->> 'model' or run.prompt_version <> r ->> 'prompt_version'
        or run.library_snapshot ->> 'sha256' <> r -> 'library_snapshot' ->> 'sha256'
        or run.question_snapshot ->> 'sha256' <> r -> 'question_snapshot' ->> 'sha256' then
    raise exception 'Mapping run % exists with another model, prompt or snapshot: give the new run its own label.', run.run_label;
  end if;
  out := out || jsonb_build_object('run_id', run.run_id, 'run_active', run.is_active);

  -- proposals (and, for the active run, their discovery group in the run's own discovery run)
  for pj in select * from jsonb_array_elements(coalesce(p -> 'proposals', '[]')) loop
    select proposal_pk into v_prop from cms.cms_mapping_proposals where run_id = run.run_id and proposal_id = pj ->> 'proposal_id';
    if found then out := jsonb_set(out, '{proposals_existing}', to_jsonb((out ->> 'proposals_existing')::int + 1)); continue; end if;
    v_group := null;
    if run.is_active then
      v_drun := run.run_label || '-proposals';
      if not exists (select 1 from cms.cms_discovery_runs where run_id = v_drun) then
        insert into cms.cms_discovery_runs (run_id, subject, scope, models, prompt_versions, status, import_id, created_by, origin)
          values (v_drun, 'math', jsonb_build_object('origin', 'mapping', 'mapping_run', run.run_label, 'note', 'created during mapping to school questions'),
                  jsonb_build_object(run.model, coalesce(run.model_name, run.model)), jsonb_build_object('mapping', jsonb_build_object('version', run.prompt_version)),
                  'loaded', v_import, v_by, 'mapping');
      end if;
      insert into cms.cms_discovery_groups (run_id, concept_id, kind, group_id, source, chosen, items, item_ids)
        values (v_drun, pj ->> 'home_concept_id', 'micro_concept', pj ->> 'proposal_id', case run.model when 'claude' then 'claude_only' else 'gemini_only' end,
                jsonb_build_object('name', pj ->> 'title', 'statement', pj ->> 'statement', 'type', pj ->> 'type',
                                   'origin', 'created during mapping to school questions', 'mapping_run', run.run_label, 'proposal_id', pj ->> 'proposal_id',
                                   'questions', coalesce(pj -> 'questions', '[]'), 'closest_existing', pj -> 'closest_existing'),
                '[]', '{}')
        returning group_pk into v_group;
      out := jsonb_set(out, '{discovery_groups_new}', to_jsonb((out ->> 'discovery_groups_new')::int + 1));
    end if;
    insert into cms.cms_mapping_proposals (run_id, proposal_id, title, statement, type, home_concept_id, question_ids, closest_existing, group_pk)
      values (run.run_id, pj ->> 'proposal_id', pj ->> 'title', pj ->> 'statement', pj ->> 'type', pj ->> 'home_concept_id',
              array(select jsonb_array_elements_text(pj -> 'questions')), nullif(pj -> 'closest_existing', '{}'::jsonb), v_group);
    out := jsonb_set(out, '{proposals_new}', to_jsonb((out ->> 'proposals_new')::int + 1));
  end loop;

  -- question mappings and their links
  for qj in select * from jsonb_array_elements(coalesce(p -> 'questions', '[]')) loop
    if exists (select 1 from cms.cms_question_mappings where run_id = run.run_id and question_id = qj ->> 'question_id') then
      out := jsonb_set(out, '{mappings_existing}', to_jsonb((out ->> 'mappings_existing')::int + 1)); continue;
    end if;
    v_active := run.is_active and not exists (select 1 from cms.cms_question_mappings where question_id = qj ->> 'question_id' and is_active);
    v_flags := coalesce(qj -> 'flags', '[]');
    v_nsec := (select count(*) from jsonb_array_elements(coalesce(qj -> 'links', '[]')) x where x ->> 'role' = 'secondary');
    if v_nsec > v_max then v_flags := v_flags || jsonb_build_array(format('over_secondary: %s secondaries (setting %s)', v_nsec, v_max)); end if;
    insert into cms.cms_question_mappings (run_id, question_id, question_version, batch_group, original_concept_id, decision, move_kind, via_dedupe,
                                           new_concept_id, confidence, reason, tentative, is_active, flags)
      values (run.run_id, qj ->> 'question_id', (qj ->> 'question_version')::int, (qj ->> 'batch_group')::smallint, qj ->> 'original_concept_id',
              qj ->> 'decision', qj ->> 'move_kind', coalesce((qj ->> 'via_dedupe')::boolean, false), qj ->> 'new_concept_id', qj ->> 'confidence',
              qj ->> 'reason', nullif(qj -> 'tentative', 'null'::jsonb), v_active, '[]')
      returning mapping_id into v_mapping;
    inc := array['mappings_new'] || case when v_active then array['activated'] else array['left_inactive'] end
           || case when qj ->> 'decision' = 'low_confidence' then array['low_confidence'] else '{}'::text[] end
           || case when v_nsec > v_max then array['flag_over_secondary'] else '{}'::text[] end;
    for lj in select * from jsonb_array_elements(coalesce(qj -> 'links', '[]')) loop
      v_ppk := null;
      if lj ->> 'target_kind' = 'proposal' then
        select proposal_pk into v_ppk from cms.cms_mapping_proposals where run_id = run.run_id and proposal_id = lj ->> 'proposal_id';
        if v_ppk is null then raise exception 'Question % links to proposal % that is not in run %.', qj ->> 'question_id', lj ->> 'proposal_id', run.run_label; end if;
      end if;
      select * into s from cms.cms_mapping_link_state(lj ->> 'target_kind', lj ->> 'micro_id', (lj ->> 'group_pk')::bigint, lj ->> 'key', lj ->> 'key_hash',
                                                       v_ppk, qj ->> 'question_id', (qj ->> 'question_version')::int);
      insert into cms.cms_question_mapping_links (mapping_id, role, association, position, target_kind, micro_id, discovery_key, key_hash, group_pk,
                                                  proposal_pk, target_batch_group, resolved_micro_id, state, state_reason)
        values (v_mapping, lj ->> 'role', lj ->> 'association', (lj ->> 'position')::smallint, lj ->> 'target_kind', lj ->> 'micro_id',
                case when lj ->> 'target_kind' = 'discovery_group' then lj ->> 'key' end, lj ->> 'key_hash', (lj ->> 'group_pk')::bigint,
                v_ppk, (lj ->> 'target_batch_group')::smallint, s.resolved_micro_id, s.state, s.reason);
      inc := inc || array['links_new', s.state];
      if s.state = 'review' then
        out := jsonb_set(out, array['review_reasons', regexp_replace(s.reason, '(MCR-[0-9]+|v[0-9]+|[0-9]+)', '#', 'g')],
                         to_jsonb(coalesce((out -> 'review_reasons' ->> regexp_replace(s.reason, '(MCR-[0-9]+|v[0-9]+|[0-9]+)', '#', 'g'))::int, 0) + 1));
        v_flags := v_flags || jsonb_build_array(case when s.reason like 'question version changed%' then 'stale_version'
                                                     when s.reason like '%text changed%' or s.reason like '%text differs%' then 'text_changed'
                                                     else 'link_review' end);
      end if;
    end loop;
    select coalesce(jsonb_agg(distinct x), '[]') into v_flags from jsonb_array_elements(v_flags) x;
    if v_flags <> '[]' then
      update cms.cms_question_mappings set flags = v_flags where mapping_id = v_mapping;
      if v_flags @> '["stale_version"]' then inc := inc || array['flag_version']; end if;
      if v_flags @> '["text_changed"]' then inc := inc || array['flag_text']; end if;
    end if;
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label, import_id)
      values ('mapping', 'cms_question_mappings', run.run_label || ' · ' || (qj ->> 'question_id'), 'mapping_load', 'loaded from mapping run ' || run.run_label,
              jsonb_build_object('mapping_id', v_mapping, 'decision', qj ->> 'decision', 'confidence', qj ->> 'confidence', 'active', v_active,
                                 'links', (select count(*) from cms.cms_question_mapping_links where mapping_id = v_mapping), 'flags', v_flags),
              null, v_by, v_import);
    -- counters (one jsonb_set per name)
    select out || coalesce(jsonb_object_agg(k, (out ->> k)::int + n), '{}') into out from (select k, count(*)::int n from unnest(inc) k group by k) c;
  end loop;
  return out;
end;
$$;
revoke execute on function cms.cms_mapping_load_batch(jsonb) from public, anon, authenticated, cms_reader;

-- ---------------------------------------------------------------- screen action: make a run's mappings the active ones
-- p_questions null = every question of the run, and the run becomes the subject's active run. Switching back is the undo.
create function cms.cms_mapping_set_active(p_run_label text, p_questions text[], p_note text)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  run cms.cms_mapping_runs;
  prev jsonb;
  n_on int;
  n_missing int := 0;
begin
  if not cms.cms_is_admin(uid) then
    raise exception 'Only the CMS admin can change the active mapping.' using errcode = '42501';
  end if;
  select * into run from cms.cms_mapping_runs where run_label = p_run_label for update;
  if not found then raise exception 'Mapping run % does not exist.', p_run_label; end if;
  if p_questions is not null then
    select count(*) into n_missing from unnest(p_questions) x
     where not exists (select 1 from cms.cms_question_mappings m where m.run_id = run.run_id and m.question_id = x);
    if n_missing > 0 then raise exception '% of the questions are not mapped in run %.', n_missing, p_run_label; end if;
  end if;
  -- what was active before, per question (kept in the audit row: switching back restores it)
  select coalesce(jsonb_object_agg(m.question_id, r.run_label), '{}') into prev
    from cms.cms_question_mappings m join cms.cms_mapping_runs r on r.run_id = m.run_id
   where m.is_active and m.run_id <> run.run_id
     and m.question_id in (select question_id from cms.cms_question_mappings where run_id = run.run_id)
     and (p_questions is null or m.question_id = any (p_questions));
  update cms.cms_question_mappings m set is_active = false
   where m.is_active and m.run_id <> run.run_id
     and m.question_id in (select question_id from cms.cms_question_mappings where run_id = run.run_id)
     and (p_questions is null or m.question_id = any (p_questions));
  with u as (update cms.cms_question_mappings set is_active = true
              where run_id = run.run_id and not is_active and (p_questions is null or question_id = any (p_questions)) returning 1)
  select count(*) into n_on from u;
  if p_questions is null and not run.is_active then
    update cms.cms_mapping_runs set is_active = false where subject = run.subject and is_active;
    update cms.cms_mapping_runs set is_active = true where run_id = run.run_id;
  end if;
  if n_on > 0 or (p_questions is null and not run.is_active) then
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('mapping', 'cms_mapping_runs', run.run_label, 'mapping_active', coalesce(nullif(btrim(p_note), ''), 'active mapping set to ' || run.run_label),
              jsonb_build_object('run', run.run_label, 'scope', case when p_questions is null then 'run' else 'questions' end,
                                 'questions_switched', n_on, 'previous_active', prev, 'run_active', jsonb_build_object('before', run.is_active, 'after', run.is_active or p_questions is null)),
              uid, 'Sambit');
  end if;
  return jsonb_build_object('run', run.run_label, 'switched', n_on, 'previous_active', prev, 'run_active', run.is_active or p_questions is null);
end;
$$;
revoke execute on function cms.cms_mapping_set_active(text, text[], text) from public, anon, cms_reader;
grant execute on function cms.cms_mapping_set_active(text, text[], text) to authenticated;
