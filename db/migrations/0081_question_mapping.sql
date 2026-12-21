-- School question → micro-concept mapping (Sambit, 20 Dec 2026; Part A + Part B: the Mapping tab). Schema cms only; adds only. No existing row,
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
--           cms_mapping_review_flags       (Sambit 21 Dec 2026) a review flag keyed by QUESTION (so it shows on both runs): reason
--                                          'xgroup_primary_changed' ("cross-group re-map: primary changed"), who changed it (claude /
--                                          gemini / both), each model's primary before (R1) and after (R2) the re-map, "look first"
--                                          (R2 primary in the listed other-group concept and no or only low own-concept secondary, per
--                                          model), open / resolved (how, by, when, note). Created by the loader (--review-flags),
--                                          resolved and audited when Sambit decides the question on the Mapping tab (accept, edit or
--                                          "Looks fine, keep"). A flag never blocks anything and never changes a mapping.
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
--           resolved (resolved_micro_id = the MCR, resolved_via 'direct'); otherwise state 'review' with the reason. A group
--           ACCEPTED AS EXISTING resolves its links to the MCR chosen with resolved_via 'existing' (Sambit 20 Dec: a lighter
--           review list on the Mapping tab). A group accepted with an edited statement or rejected sends its links to review.
--           A retired MCR sends the links resolved to it to review (no auto-relink). One audit row per event.
--           An accepted proposal group's MCR gets origin "created during mapping to school questions (<model>)".
--  Functions
--           cms_mapping_load_batch(p)         loader (cms_owner only; npm run mapping:load). Add-only and idempotent: a
--                                             question already mapped in the run is left alone.
--           cms_mapping_set_active(run, questions, note)  screen action (authenticated, admin only, audited): make a
--                                             run's mappings the active ones for the given questions (null = all of the
--                                             run, and the run becomes the active run). Switching back is the undo.
--           cms_mapping_decide(items, note)   Part B screen action (authenticated, admin only, one audit row per question):
--                                             accept a run's mapping (it becomes active, status accepted) or mark it needs
--                                             another look; one or many questions (the bulk bar).
--           cms_mapping_edit(question, run, links, note)  Part B screen action (authenticated, admin only, audited links
--                                             before → after): change the primary, add / remove secondaries, set each
--                                             rating. Removed links are marked removed, never deleted. Status changed.
--           cms_mapping_flag_keep(questions, note)  screen action (authenticated, admin only, audited): "Looks fine, keep" resolves
--                                             the questions' open review flags without changing any mapping.
--           internal: cms_mapping_flags_resolve (called by decide / edit / keep), cms_mapping_link_state, cms_mapping_group_decided, cms_mapping_micro_retired, cms_mapping_primary_check,
--                     cms_mapping_merge_duplicates (not executable by any login role).
--  Same MCR twice in one mapping (Sambit 20 Dec 2026): when a resolution (a group accepted, or accepted as an existing MCR)
--           or a load leaves two live links of a mapping on the same MCR, they are merged: the primary is kept, of two
--           secondaries the higher association; the other is marked removed, one audit row (mapping_merge) each. Edit refuses
--           a micro-concept already linked to the question.
--  Model id (Sambit 20 Dec 2026): cms_mapping_runs.model_name with model_name_source 'run_files' (read from runs/*/meta.json
--           and the driver files) or 'by_hand' (npm run mapping:load -- --model-name ...).
--  Views (Part B, security_invoker, read by the Mapping tab and the Tree):
--           cms_question_micro_links          the question links: the Fractions hand links (source 'hand') + the ACTIVE
--                                             run's resolved links (source 'mapping', with the run label).
--           cms_micro_concept_link_counts     per MCR: questions linked as primary / secondary, all and by source.
--           cms_micro_concept_tree_stats      the Tree's per-MCR row: question and band counts from the question links (hand +
--                                             active run), the split, and the staged links waiting on a pending group equal to it.
--           cms_micro_concept_tree_concepts   the Tree's concept row: "N questions" from the question links, the split, and the
--                                             questions waiting on the concept's pending discovery groups.
--           cms_mapping_link_rows             live links with their target's name, type, concept and an identity (an MCR,
--                                             or the MCR a group was accepted as / recorded equal to, else the group).
--           cms_mapping_overview              one row per mapped question: Claude vs Gemini, the primary match, the
--                                             secondaries in common, the active mapping and the review lists.
--  Grants   every new function: no PUBLIC, anon, cms_reader; authenticated only for the four screen actions
--           (cms_mapping_set_active, cms_mapping_decide, cms_mapping_edit, cms_mapping_flag_keep).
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
  model_name_source text check (model_name_source in ('run_files', 'by_hand')),
  prompt_version    text not null check (prompt_version ~ '^v[0-9]+'),
  library_snapshot  jsonb not null check (jsonb_typeof(library_snapshot) = 'object' and library_snapshot ? 'sha256'),
  question_snapshot jsonb not null check (jsonb_typeof(question_snapshot) = 'object' and question_snapshot ? 'sha256'),
  is_active         boolean not null default false,
  note              text,
  import_id         bigint references cms.cms_imports (import_id),
  created_at        timestamptz not null default now(),
  created_by        text not null default 'cms',
  check ((model_name is null) = (model_name_source is null))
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
  resolved_via       text check (resolved_via in ('direct', 'existing')),
  state              text not null check (state in ('staged', 'resolved', 'review')),
  state_reason       text,
  state_at           timestamptz not null default now(),
  source             text not null default 'model' check (source in ('model', 'reviewer')),
  removed_at         timestamptz,
  removed_by         uuid,
  created_at         timestamptz not null default now(),
  check ((role = 'primary') = (position = 0)),
  check ((state = 'resolved') = (resolved_micro_id is not null)),
  check ((state = 'resolved') = (resolved_via is not null)),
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

-- review flags (Sambit 21 Dec 2026): one per question and reason; never blocks anything, never changes a mapping
create table cms.cms_mapping_review_flags (
  flag_id           bigint generated always as identity primary key,
  question_id       text not null references cms.cms_questions (question_id),
  reason            text not null check (reason in ('xgroup_primary_changed')),
  reason_text       text not null check (btrim(reason_text) <> ''),
  changed_by        text not null check (changed_by in ('claude', 'gemini', 'both')),
  look_first        boolean not null default false,
  look_first_models text[] not null default '{}' check (look_first_models <@ array['claude', 'gemini']::text[]),
  detail            jsonb not null check (jsonb_typeof(detail) = 'object'),
  status            text not null default 'open' check (status in ('open', 'resolved')),
  resolved_how      text check (resolved_how in ('accept_claude', 'accept_gemini', 'edit', 'keep')),
  resolved_run      text,
  resolved_by       uuid,
  resolved_at       timestamptz,
  resolved_note     text,
  source            jsonb check (source is null or jsonb_typeof(source) = 'object'),
  import_id         bigint references cms.cms_imports (import_id),
  created_at        timestamptz not null default now(),
  created_by        text not null default 'mapping:load',
  unique (question_id, reason),
  check (look_first = (cardinality(look_first_models) > 0)),
  check ((status = 'resolved') = (resolved_how is not null and resolved_at is not null))
);
create index cms_mapping_review_flags_open on cms.cms_mapping_review_flags (question_id) where status = 'open';

alter table cms.cms_mapping_runs enable row level security;
alter table cms.cms_mapping_proposals enable row level security;
alter table cms.cms_question_mappings enable row level security;
alter table cms.cms_question_mapping_links enable row level security;
alter table cms.cms_misconception_micro_matches enable row level security;
alter table cms.cms_mapping_review_flags enable row level security;
grant select on cms.cms_mapping_runs, cms.cms_mapping_proposals, cms.cms_question_mappings, cms.cms_question_mapping_links,
  cms.cms_misconception_micro_matches, cms.cms_mapping_review_flags to authenticated;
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
create policy cms_admin_only on cms.cms_mapping_review_flags for all to authenticated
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
  'mapping_load', 'mapping_resolve', 'mapping_active', 'mapping_review', 'mapping_edit', 'mapping_merge', 'mapping_flag'));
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
       false as run_superseded, m.type, m.micro_id as equiv_micro_id
  from cms.cms_micro_concepts m
union all
select 'discovery_group', g.concept_id || '/' || g.group_id, g.group_pk, g.run_id, g.concept_id, g.status, g.result_micro_id, t.name,
       left(encode(sha256(convert_to(coalesce(t.name, '') || E'\n' || coalesce(t.statement, ''), 'UTF8')), 'hex'), 16),
       r.status = 'superseded',
       case when coalesce(g.review_edits, '{}') ? 'type' then g.review_edits ->> 'type' else g.chosen ->> 'type' end,
       coalesce(g.result_micro_id, g.existing_match_micro_id)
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
-- (state, reason, resolved micro, via) from the question (retired? still at the mapped version?) and the target's status and
-- current text hash. via: 'direct' (the MCR's text is what was mapped) or 'existing' (the group was accepted as an existing
-- MCR: resolved to it and flagged for a lighter review; Sambit 20 Dec 2026). The loader's dry run (scripts/lib/mapping.ts
-- linkState) applies the same rules.
create function cms.cms_mapping_link_state(p_target_kind text, p_micro_id text, p_group_pk bigint, p_key text, p_key_hash text,
                                           p_proposal_pk bigint, p_question_id text, p_question_version int)
  returns table (state text, reason text, resolved_micro_id text, via text)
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
  if q.retired_at is not null then return query select 'review'::text, 'question retired'::text, null::text, null::text; return; end if;
  if q.current_version is distinct from p_question_version then
    return query select 'review'::text, format('question version changed (mapped v%s, now v%s)', p_question_version, q.current_version), null::text, null::text; return;
  end if;
  if p_target_kind = 'micro' then
    select * into m from cms.cms_mapping_targets t where t.target_kind = 'micro' and t.key = p_micro_id;
    if not found then return query select 'review'::text, 'micro-concept not found'::text, null::text, null::text; return; end if;
    if m.status = 'retired' then return query select 'review'::text, format('%s is retired', p_micro_id), null::text, null::text; return; end if;
    if m.text_hash <> p_key_hash then return query select 'review'::text, format('%s text changed since mapping', p_micro_id), null::text, null::text; return; end if;
    return query select 'resolved'::text, null::text, p_micro_id, 'direct'::text; return;
  end if;
  if p_target_kind = 'proposal' then
    if v_group is null then
      select pr.group_pk into v_group from cms.cms_mapping_proposals pr where pr.proposal_pk = p_proposal_pk;
      if v_group is null then return query select 'staged'::text, null::text, null::text, null::text; return; end if;   -- not in Discovery (inactive run)
    end if;
  end if;
  select * into g from cms.cms_mapping_targets t where t.target_kind = 'discovery_group' and t.group_pk = v_group;
  if not found then return query select 'review'::text, format('discovery group %s not found', v_group), null::text, null::text; return; end if;
  if p_target_kind = 'discovery_group' and g.key <> p_key then
    return query select 'review'::text, format('key %s does not match group %s (%s)', p_key, v_group, g.key), null::text, null::text; return;
  end if;
  if g.status = 'rejected' then return query select 'review'::text, 'discovery group rejected'::text, null::text, null::text; return; end if;
  if g.status = 'pending' then
    if g.run_superseded then return query select 'review'::text, 'discovery run superseded'::text, null::text, null::text; return; end if;
    if p_key_hash is not null and g.text_hash <> p_key_hash then
      return query select 'review'::text, 'discovery group text changed since mapping'::text, null::text, null::text; return;
    end if;
    return query select 'staged'::text, null::text, null::text, null::text; return;
  end if;
  -- accepted or accepted as existing
  select * into m from cms.cms_mapping_targets t where t.target_kind = 'micro' and t.key = g.micro_id;
  if not found or m.status = 'retired' then
    return query select 'review'::text, format('group accepted, but %s is missing or retired', coalesce(g.micro_id, '?')), null::text, null::text; return;
  end if;
  if g.status = 'accepted_existing' then
    return query select 'resolved'::text, null::text, g.micro_id, 'existing'::text; return;   -- Sambit chose the MCR: resolve, flag "via existing"
  end if;
  if p_key_hash is null or m.text_hash <> p_key_hash then
    return query select 'review'::text, format('group accepted as %s with a changed text', g.micro_id), null::text, null::text; return;
  end if;
  return query select 'resolved'::text, null::text, g.micro_id, 'direct'::text;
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

-- ---------------------------------------------------------------- internal: the same MCR twice in one mapping → merged (Sambit 20 Dec 2026)
-- Two live resolved links of one mapping that resolve to the same MCR (e.g. a group accepted as an existing MCR the
-- mapping already names): the primary is kept; of two secondaries the higher association (then the earlier position).
-- The other is marked removed (never deleted), with one audit row per dropped link (its target, role and association, and
-- the link kept). Called by the resolution trigger and the loader. Returns the number of links dropped.
create function cms.cms_mapping_merge_duplicates(p_mappings bigint[], p_why text, p_by text default null)
  returns int
  language plpgsql
  set search_path = ''
as $$
declare
  d record;
  n int := 0;
  v_uid uuid := cms.cms_current_uid();
  v_by uuid := coalesce(cms.cms_current_uid(), (select (value #>> '{}')::uuid from cms.cms_config where key = 'admin_user_id'),
                        '00000000-0000-0000-0000-000000000000'::uuid);
begin
  if p_mappings is null or cardinality(p_mappings) = 0 then return 0; end if;
  for d in
    with live as (
      select k.link_id, k.mapping_id, k.role, k.association, k.position, k.resolved_micro_id, k.resolved_via,
             coalesce(k.micro_id, k.discovery_key, 'proposal ' || k.proposal_pk) as target
        from cms.cms_question_mapping_links k
       where k.mapping_id = any (p_mappings) and k.removed_at is null and k.state = 'resolved'),
    ranked as (
      select l.*, row_number() over w as rn, first_value(l.link_id) over w as keep_id, first_value(l.role) over w as keep_role,
             first_value(l.association) over w as keep_association, first_value(l.target) over w as keep_target
        from live l
      window w as (partition by l.mapping_id, l.resolved_micro_id
                   order by (l.role = 'primary') desc, case l.association when 'high' then 0 when 'medium' then 1 else 2 end, l.position))
    select r.*, m.question_id, ru.run_label
      from ranked r join cms.cms_question_mappings m on m.mapping_id = r.mapping_id join cms.cms_mapping_runs ru on ru.run_id = m.run_id
     where r.rn > 1 order by r.mapping_id, r.position
  loop
    update cms.cms_question_mapping_links set removed_at = now(), removed_by = v_by where link_id = d.link_id;
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('mapping', 'cms_question_mapping_links', d.run_label || ' · ' || d.question_id, 'mapping_merge',
              format('%s linked twice (%s): the %s %s link is dropped, the %s %s link is kept', d.resolved_micro_id, p_why, d.association, d.role,
                     d.keep_association, d.keep_role),
              jsonb_build_object('mapping_id', d.mapping_id, 'micro_id', d.resolved_micro_id,
                                 'dropped', jsonb_build_object('link_id', d.link_id, 'role', d.role, 'association', d.association, 'target', d.target, 'via', d.resolved_via),
                                 'kept', jsonb_build_object('link_id', d.keep_id, 'role', d.keep_role, 'association', d.keep_association, 'target', d.keep_target)),
              v_uid, coalesce(p_by, case when v_uid is null then 'cms' else 'Sambit' end));
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke execute on function cms.cms_mapping_merge_duplicates(bigint[], text, text) from public, anon, authenticated, cms_reader;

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
  maps bigint[] := '{}';
  n_merged int := 0;
begin
  for l in select k.link_id, k.mapping_id, k.target_kind, k.micro_id, k.group_pk, k.discovery_key, k.key_hash, k.proposal_pk, k.state, k.resolved_micro_id,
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
      update cms.cms_question_mapping_links set state = s.state, state_reason = s.reason, resolved_micro_id = s.resolved_micro_id, resolved_via = s.via, state_at = now()
       where link_id = l.link_id;
      if s.state = 'resolved' then resolved := resolved || jsonb_build_object('link_id', l.link_id, 'question_id', l.question_id, 'via', s.via); maps := maps || l.mapping_id;
      else review := review || jsonb_build_object('link_id', l.link_id, 'question_id', l.question_id, 'state', s.state, 'reason', s.reason); end if;
    end if;
  end loop;

  -- the same MCR twice in one mapping (e.g. accepted as an MCR the mapping already names): merged, audited
  n_merged := cms.cms_mapping_merge_duplicates(maps, format('discovery group %s/%s %s', new.concept_id, new.group_id, new.status));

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
                                 'micro_id', new.result_micro_id, 'resolved', resolved, 'review', review, 'merged', n_merged),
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
    update cms.cms_question_mapping_links set state = 'review', state_reason = new.micro_id || ' was retired', resolved_micro_id = null, resolved_via = null, state_at = now()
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
                                  'merged', 0, 'flags_new', 0, 'flags_existing', 0, 'review_reasons', '{}'::jsonb);
  fj jsonb;
  v_fid bigint;
  inc text[];
  n_merged int;
  v_mname text := nullif(btrim(r ->> 'model_name'), '');
  v_msrc text := case when nullif(btrim(r ->> 'model_name'), '') is null then null else coalesce(r ->> 'model_name_source', 'run_files') end;
begin
  -- the run (created once; the same label with other settings is refused)
  select * into run from cms.cms_mapping_runs where run_label = r ->> 'label' for update;
  if not found then
    if coalesce((r ->> 'active')::boolean, false) then
      update cms.cms_mapping_runs set is_active = false where subject = 'math' and is_active;
    end if;
    insert into cms.cms_mapping_runs (run_label, model, model_name, model_name_source, prompt_version, library_snapshot, question_snapshot, is_active, note, import_id, created_by)
      values (r ->> 'label', r ->> 'model', v_mname, v_msrc, r ->> 'prompt_version', r -> 'library_snapshot', r -> 'question_snapshot',
              coalesce((r ->> 'active')::boolean, false), r ->> 'note', v_import, v_by)
      returning * into run;
    out := out || jsonb_build_object('run_created', true);
  elsif run.model <> r ->> 'model' or run.prompt_version <> r ->> 'prompt_version'
        or run.library_snapshot ->> 'sha256' <> r -> 'library_snapshot' ->> 'sha256'
        or run.question_snapshot ->> 'sha256' <> r -> 'question_snapshot' ->> 'sha256' then
    raise exception 'Mapping run % exists with another model, prompt or snapshot: give the new run its own label.', run.run_label;
  elsif v_mname is not null and run.model_name is distinct from v_mname then
    -- the model id: filled in once when the run has none (audited); a different one is refused
    if run.model_name is not null then
      raise exception 'Mapping run % has model id % (%); the load gives %.', run.run_label, run.model_name, run.model_name_source, v_mname;
    end if;
    update cms.cms_mapping_runs set model_name = v_mname, model_name_source = v_msrc where run_id = run.run_id returning * into run;
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label, import_id)
      values ('mapping', 'cms_mapping_runs', run.run_label, 'mapping_load', 'model id set (' || replace(v_msrc, '_', ' ') || ')',
              jsonb_build_object('model_name', jsonb_build_object('before', null, 'after', v_mname), 'model_name_source', v_msrc), null, v_by, v_import);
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
          values (v_drun, 'math', jsonb_build_object('chapters', '[]'::jsonb, 'concepts', '[]'::jsonb, 'origin', 'mapping', 'mapping_run', run.run_label,
                                                     'note', 'created during mapping to school questions'),
                  jsonb_build_object(run.model, coalesce(run.model_name, run.model)), jsonb_build_object('mapping', jsonb_build_object('version', run.prompt_version)),
                  'loaded', v_import, v_by, 'mapping');
      end if;
      update cms.cms_discovery_runs set scope = jsonb_set(scope, '{concepts}', coalesce(scope -> 'concepts', '[]') || to_jsonb(pj ->> 'home_concept_id'))
       where run_id = v_drun and not coalesce(scope -> 'concepts', '[]') ? (pj ->> 'home_concept_id');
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
                                                  proposal_pk, target_batch_group, resolved_micro_id, resolved_via, state, state_reason)
        values (v_mapping, lj ->> 'role', lj ->> 'association', (lj ->> 'position')::smallint, lj ->> 'target_kind', lj ->> 'micro_id',
                case when lj ->> 'target_kind' = 'discovery_group' then lj ->> 'key' end, lj ->> 'key_hash', (lj ->> 'group_pk')::bigint,
                v_ppk, (lj ->> 'target_batch_group')::smallint, s.resolved_micro_id, s.via, s.state, s.reason);
      inc := inc || array['links_new', s.state];
      if s.state = 'review' then
        out := jsonb_set(out, array['review_reasons', regexp_replace(s.reason, '(MCR-[0-9]+|v[0-9]+|[0-9]+)', '#', 'g')],
                         to_jsonb(coalesce((out -> 'review_reasons' ->> regexp_replace(s.reason, '(MCR-[0-9]+|v[0-9]+|[0-9]+)', '#', 'g'))::int, 0) + 1));
        v_flags := v_flags || jsonb_build_array(case when s.reason like 'question version changed%' then 'stale_version'
                                                     when s.reason like '%text changed%' or s.reason like '%text differs%' then 'text_changed'
                                                     else 'link_review' end);
      end if;
    end loop;
    -- the same MCR twice (a group already accepted as an MCR the mapping also names): merged, audited
    n_merged := cms.cms_mapping_merge_duplicates(array[v_mapping], 'at load', v_by);
    if n_merged > 0 then inc := inc || array_fill('merged'::text, array[n_merged]); v_flags := v_flags || '["duplicate_mcr_merged"]'::jsonb; end if;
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

  -- review flags (Sambit 21 Dec 2026): keyed by question, add-only (an existing flag, open or resolved, is left alone); audited
  for fj in select * from jsonb_array_elements(coalesce(p -> 'review_flags', '[]')) loop
    insert into cms.cms_mapping_review_flags (question_id, reason, reason_text, changed_by, look_first, look_first_models, detail, source, import_id, created_by)
      values (fj ->> 'question_id', fj ->> 'reason', fj ->> 'reason_text', fj ->> 'changed_by', coalesce((fj ->> 'look_first')::boolean, false),
              array(select jsonb_array_elements_text(coalesce(fj -> 'look_first_models', '[]'))), fj -> 'detail', p -> 'review_flags_source', v_import, v_by)
      on conflict (question_id, reason) do nothing
      returning flag_id into v_fid;
    if v_fid is null then
      out := jsonb_set(out, '{flags_existing}', to_jsonb((out ->> 'flags_existing')::int + 1));
      continue;
    end if;
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label, import_id)
      values ('mapping', 'cms_mapping_review_flags', fj ->> 'question_id', 'mapping_flag', 'review flag: ' || (fj ->> 'reason_text'),
              jsonb_build_object('flag_id', v_fid, 'reason', fj ->> 'reason', 'changed_by', fj ->> 'changed_by', 'look_first', coalesce((fj ->> 'look_first')::boolean, false),
                                 'status', jsonb_build_object('before', null, 'after', 'open')), null, v_by, v_import);
    out := jsonb_set(out, '{flags_new}', to_jsonb((out ->> 'flags_new')::int + 1));
    v_fid := null;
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

-- ================================================================ Part B (Sambit, 20 Dec 2026): the Mapping tab
-- ---------------------------------------------------------------- the question links: Fractions hand links + the ACTIVE run's resolved links
create view cms.cms_question_micro_links with (security_invoker = true) as
select h.question_id, h.micro_id, h.role, h.confidence as association, 'hand'::text as source, null::text as run_label, null::bigint as link_id, null::text as resolved_via
  from cms.cms_question_micro_concepts h
union all
select m.question_id, l.resolved_micro_id, l.role, l.association, 'mapping', r.run_label, l.link_id, l.resolved_via
  from cms.cms_question_mapping_links l
  join cms.cms_question_mappings m on m.mapping_id = l.mapping_id and m.is_active
  join cms.cms_mapping_runs r on r.run_id = m.run_id
 where l.removed_at is null and l.state = 'resolved';
grant select on cms.cms_question_micro_links to authenticated;

-- per micro-concept: questions linked (primary / secondary), all and by source (Tree counts)
create view cms.cms_micro_concept_link_counts with (security_invoker = true) as
select micro_id,
       count(distinct question_id) filter (where role = 'primary')::int as n_primary,
       count(distinct question_id) filter (where role = 'secondary')::int as n_secondary,
       count(distinct question_id) filter (where role = 'primary' and source = 'hand')::int as n_primary_hand,
       count(distinct question_id) filter (where role = 'secondary' and source = 'hand')::int as n_secondary_hand,
       count(distinct question_id) filter (where role = 'primary' and source = 'mapping')::int as n_primary_mapping,
       count(distinct question_id) filter (where role = 'secondary' and source = 'mapping')::int as n_secondary_mapping
  from cms.cms_question_micro_links
 group by micro_id;
grant select on cms.cms_micro_concept_link_counts to authenticated;

-- ---------------------------------------------------------------- the Tree's combined counts (Sambit 20 Dec 2026)
-- cms_micro_concept_tree_stats: cms_micro_concept_stats (0071, unchanged) with the question counts and the band counts taken
-- from the question links (hand + the ACTIVE run's resolved links; a question counted once per MCR, as primary if any of its
-- links is), the hand / mapping split, and the STAGED links "waiting on a group": active-run links to a pending discovery
-- group recorded as equal to this MCR. Flags, cross-concept and approved counts stay those of the hand links (0071).
-- Same band rule as 0071: Simple, Medium, Complex count primary questions only; Achiever counts primary and secondary.
create view cms.cms_micro_concept_tree_stats with (security_invoker = true) as
with waiting as (
  select g.existing_match_micro_id as micro_id,
         count(distinct m.question_id) filter (where l.role = 'primary')::int as n_primary_waiting,
         count(distinct m.question_id) filter (where l.role = 'secondary')::int as n_secondary_waiting
    from cms.cms_question_mapping_links l
    join cms.cms_question_mappings m on m.mapping_id = l.mapping_id and m.is_active
    left join cms.cms_mapping_proposals p on p.proposal_pk = l.proposal_pk
    join cms.cms_discovery_groups g on g.group_pk = coalesce(l.group_pk, p.group_pk)
   where l.removed_at is null and l.state = 'staged' and g.status = 'pending' and g.existing_match_micro_id is not null
   group by g.existing_match_micro_id)
select s.micro_id, s.concept_id, s.name, s.statement, s.type, s.status, s.failure_description, s.origin, s.notes, s.local_ref,
       s.ceiling_complexity, s.approved_at, s.created_at, s.updated_at, s.concept_name, s.concept_class, s.subject,
       coalesce(k.n_primary, 0) as n_primary, coalesce(k.n_secondary, 0) as n_secondary,
       coalesce(k.n_simple, 0) as n_simple, coalesce(k.n_medium, 0) as n_medium, coalesce(k.n_complex, 0) as n_complex,
       coalesce(k.n_achiever, 0) as n_achiever,
       coalesce(k.n_simple, 0) + coalesce(k.n_medium, 0) + coalesce(k.n_complex, 0) + coalesce(k.n_achiever, 0) as n_band_total,
       s.n_flagged, s.n_cross, s.n_primary_approved, s.n_misconceptions,
       coalesce(k.n_primary_hand, 0) as n_primary_hand, coalesce(k.n_secondary_hand, 0) as n_secondary_hand,
       coalesce(k.n_primary_mapping, 0) as n_primary_mapping, coalesce(k.n_secondary_mapping, 0) as n_secondary_mapping,
       coalesce(w.n_primary_waiting, 0) as n_primary_waiting, coalesce(w.n_secondary_waiting, 0) as n_secondary_waiting
  from cms.cms_micro_concept_stats s
  left join lateral (
    select count(*) filter (where x.prim)::int as n_primary,
           count(*) filter (where not x.prim)::int as n_secondary,
           count(*) filter (where x.prim and b.band = 'Simple')::int as n_simple,
           count(*) filter (where x.prim and b.band = 'Medium')::int as n_medium,
           count(*) filter (where x.prim and b.band = 'Complex')::int as n_complex,
           count(*) filter (where b.band = 'Achiever')::int as n_achiever,
           count(*) filter (where x.ph)::int as n_primary_hand, count(*) filter (where x.sh)::int as n_secondary_hand,
           count(*) filter (where x.pm)::int as n_primary_mapping, count(*) filter (where x.sm)::int as n_secondary_mapping
      from (select l.question_id, bool_or(l.role = 'primary') as prim,
                   bool_or(l.source = 'hand' and l.role = 'primary') as ph, bool_or(l.source = 'hand' and l.role = 'secondary') as sh,
                   bool_or(l.source = 'mapping' and l.role = 'primary') as pm, bool_or(l.source = 'mapping' and l.role = 'secondary') as sm
              from cms.cms_question_micro_links l where l.micro_id = s.micro_id group by l.question_id) x
      join cms.cms_questions q on q.question_id = x.question_id and q.retired_at is null
      join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version
      cross join lateral (select case when v.tier in ('Achiever', 'Super Achiever') then 'Achiever' else v.math_difficulty end as band) b
  ) k on true
  left join waiting w on w.micro_id = s.micro_id;
grant select on cms.cms_micro_concept_tree_stats to authenticated;

-- cms_micro_concept_tree_concepts: cms_micro_concept_concepts (0071, unchanged) with "N questions" from the question links
-- (hand + the active run's resolved links), the split, and the questions WAITING on a pending discovery group of the concept
-- (active-run staged links, proposals included).
create view cms.cms_micro_concept_tree_concepts with (security_invoker = true) as
with ql as (
  select l.question_id, l.role, l.source, x.concept_id
    from cms.cms_question_micro_links l join cms.cms_micro_concepts x on x.micro_id = l.micro_id),
a as (
  select concept_id, count(distinct question_id)::int as n_questions,
         count(distinct question_id) filter (where role = 'primary')::int as n_primary_questions,
         count(distinct question_id) filter (where source = 'hand')::int as n_questions_hand,
         count(distinct question_id) filter (where source = 'mapping')::int as n_questions_mapping
    from ql group by concept_id),
w as (
  select g.concept_id, count(distinct m.question_id)::int as n_waiting,
         count(distinct m.question_id) filter (where l.role = 'primary')::int as n_waiting_primary
    from cms.cms_question_mapping_links l
    join cms.cms_question_mappings m on m.mapping_id = l.mapping_id and m.is_active
    left join cms.cms_mapping_proposals p on p.proposal_pk = l.proposal_pk
    join cms.cms_discovery_groups g on g.group_pk = coalesce(l.group_pk, p.group_pk)
   where l.removed_at is null and l.state = 'staged' and g.status = 'pending'
   group by g.concept_id)
select c.concept_id, c.name, c.class, c.subject, c.n_micro, c.n_micro_active, c.n_micro_retired,
       coalesce(a.n_questions, 0) as n_questions, coalesce(a.n_primary_questions, 0) as n_primary_questions,
       coalesce(a.n_questions_hand, 0) as n_questions_hand, coalesce(a.n_questions_mapping, 0) as n_questions_mapping,
       coalesce(w.n_waiting, 0) as n_waiting, coalesce(w.n_waiting_primary, 0) as n_waiting_primary
  from cms.cms_micro_concept_concepts c
  left join a on a.concept_id = c.concept_id
  left join w on w.concept_id = c.concept_id;
grant select on cms.cms_micro_concept_tree_concepts to authenticated;

-- ---------------------------------------------------------------- live links with their target's name, type, concept and an identity for comparing runs
-- ident: the MCR (resolved, named, or the one a group was accepted as / recorded equal to), else the group, else the proposal.
create view cms.cms_mapping_link_rows with (security_invoker = true) as
select l.link_id, l.mapping_id, m.question_id, m.run_id, r.run_label, r.model, m.is_active, l.role, l.association, l.position, l.target_kind,
       l.micro_id, l.discovery_key, l.group_pk, l.proposal_pk, p.proposal_id, coalesce(l.group_pk, p.group_pk) as discovery_group_pk, g.run_id as discovery_run_id,
       l.target_batch_group, l.resolved_micro_id, l.resolved_via, l.state, l.state_reason, l.source,
       coalesce(l.resolved_micro_id, l.micro_id, g.result_micro_id, g.existing_match_micro_id,
                case when l.group_pk is not null then 'g' || l.group_pk end, 'p' || l.proposal_pk) as ident,
       coalesce(rm.name, tm.name,
                case when coalesce(g.review_edits, '{}') ? 'name' then g.review_edits ->> 'name'
                     when nullif(btrim(g.final ->> 'name'), '') is not null then g.final ->> 'name' else g.chosen ->> 'name' end, p.title) as target_name,
       coalesce(rm.type, tm.type, case when coalesce(g.review_edits, '{}') ? 'type' then g.review_edits ->> 'type' else g.chosen ->> 'type' end, p.type) as target_type,
       coalesce(rm.concept_id, tm.concept_id, g.concept_id, p.home_concept_id) as target_concept_id,
       tc.name as target_concept_name,
       coalesce(rm.status, tm.status, g.status, 'proposal') as target_status
  from cms.cms_question_mapping_links l
  join cms.cms_question_mappings m on m.mapping_id = l.mapping_id
  join cms.cms_mapping_runs r on r.run_id = m.run_id
  left join cms.cms_mapping_proposals p on p.proposal_pk = l.proposal_pk
  left join cms.cms_discovery_groups g on g.group_pk = coalesce(l.group_pk, p.group_pk)
  left join cms.cms_micro_concepts tm on tm.micro_id = l.micro_id
  left join cms.cms_micro_concepts rm on rm.micro_id = l.resolved_micro_id
  left join cms.cms_concepts tc on tc.concept_id = coalesce(rm.concept_id, tm.concept_id, g.concept_id, p.home_concept_id)
 where l.removed_at is null;
grant select on cms.cms_mapping_link_rows to authenticated;

-- ---------------------------------------------------------------- one row per mapped question: Claude vs Gemini, the active mapping, review lists
create view cms.cms_mapping_overview with (security_invoker = true) as
with agg as (
  select lr.mapping_id,
         max(lr.ident) filter (where lr.role = 'primary') as p_ident,
         max(lr.target_name) filter (where lr.role = 'primary') as p_name,
         max(lr.target_type) filter (where lr.role = 'primary') as p_type,
         max(lr.target_concept_id) filter (where lr.role = 'primary') as p_concept,
         max(lr.association) filter (where lr.role = 'primary') as p_assoc,
         max(lr.target_kind) filter (where lr.role = 'primary') as p_kind,
         coalesce(array_agg(distinct lr.ident) filter (where lr.role = 'secondary'), '{}') as sec,
         count(*) filter (where lr.role = 'secondary')::int as n_sec,
         count(*) filter (where lr.association = 'high')::int as n_high,
         count(*) filter (where lr.state = 'review')::int as n_review,
         count(*) filter (where lr.state = 'staged')::int as n_staged,
         count(*) filter (where lr.state = 'resolved')::int as n_resolved,
         coalesce(bool_or(lr.resolved_via = 'existing'), false) as via_existing,
         coalesce(array_agg(distinct lr.target_batch_group) filter (where lr.target_batch_group is not null), '{}') as groups
    from cms.cms_mapping_link_rows lr group by lr.mapping_id),
mm as (
  select distinct on (m.question_id, r.model) m.mapping_id, m.question_id, m.batch_group, m.original_concept_id, m.decision, m.move_kind, m.via_dedupe,
         m.new_concept_id, m.confidence, m.reason, m.is_active, m.review_status, m.flags, m.reviewed_at, r.model, r.run_label,
         a.p_ident, a.p_name, a.p_type, a.p_concept, a.p_assoc, a.p_kind, coalesce(a.sec, '{}') as sec, coalesce(a.n_sec, 0) as n_sec, coalesce(a.n_high, 0) as n_high,
         coalesce(a.n_review, 0) as n_review, coalesce(a.n_staged, 0) as n_staged, coalesce(a.n_resolved, 0) as n_resolved, coalesce(a.via_existing, false) as via_existing,
         coalesce(a.groups, '{}') as groups
    from cms.cms_question_mappings m join cms.cms_mapping_runs r on r.run_id = m.run_id left join agg a on a.mapping_id = m.mapping_id
   order by m.question_id, r.model, r.run_id desc),
qq as (select distinct question_id from cms.cms_question_mappings),
fl as (select distinct on (question_id) question_id, reason, reason_text, changed_by, look_first, look_first_models, detail, status, resolved_how, resolved_at
         from cms.cms_mapping_review_flags order by question_id, (status = 'open') desc, flag_id)
select q.question_id, q.class, cv.image_status, cv.image_status is not null as has_picture, left(cv.text, 240) as stem, bk.book,
       coalesce(c.batch_group, g.batch_group) as batch_group, coalesce(c.original_concept_id, g.original_concept_id) as concept_id, oc.name as concept_name,
       c.mapping_id as c_mapping_id, c.run_label as c_run, c.decision as c_decision, c.move_kind as c_move_kind, c.confidence as c_confidence, c.reason as c_reason,
       c.p_ident as c_primary, c.p_name as c_primary_name, c.p_type as c_primary_type, c.p_concept as c_primary_concept, c.p_assoc as c_primary_assoc, c.n_sec as c_n_secondary,
       g.mapping_id as g_mapping_id, g.run_label as g_run, g.decision as g_decision, g.move_kind as g_move_kind, g.confidence as g_confidence, g.reason as g_reason,
       g.p_ident as g_primary, g.p_name as g_primary_name, g.p_type as g_primary_type, g.p_concept as g_primary_concept, g.p_assoc as g_primary_assoc, g.n_sec as g_n_secondary,
       case when c.p_ident is null or g.p_ident is null then 'none' when c.p_ident = g.p_ident then 'same_micro'
            when c.p_concept = g.p_concept then 'same_concept' else 'different_concept' end as match_primary,
       (select count(*) from unnest(coalesce(c.sec, '{}')) x where x = any (coalesce(g.sec, '{}')))::int as sec_common,
       (select count(distinct x) from unnest(coalesce(c.sec, '{}') || coalesce(g.sec, '{}')) x)::int as sec_total,
       exists (select 1 from unnest(coalesce(c.groups, '{}') || coalesce(g.groups, '{}')) x where x is distinct from coalesce(c.batch_group, g.batch_group)) as other_group,
       a.model as active_model, a.run_label as active_run, a.mapping_id as active_mapping_id, a.decision, a.move_kind, a.confidence,
       coalesce(a.review_status, 'to_review') as review_status, a.reviewed_at, coalesce(a.flags, '[]') as flags,
       a.p_type as active_primary_type, coalesce(a.n_sec, 0) as n_secondary, coalesce(a.n_high, 0) >= 2 as multi_skill,
       coalesce(a.n_review, 0) as n_review_links, coalesce(a.n_staged, 0) as n_staged_links, coalesce(a.n_resolved, 0) as n_resolved_links,
       coalesce(a.via_existing, false) as via_existing,
       fl.reason as flag_reason, fl.reason_text as flag_reason_text, fl.status as flag_status, fl.changed_by as flag_changed_by,
       coalesce(fl.look_first, false) as flag_look_first, coalesce(fl.look_first_models, '{}') as flag_look_first_models, fl.detail as flag_detail,
       fl.resolved_how as flag_resolved_how, fl.resolved_at as flag_resolved_at
  from qq
  join cms.cms_questions q on q.question_id = qq.question_id
  left join cms.cms_question_versions cv on cv.question_id = q.question_id and cv.version_no = q.current_version
  left join mm c on c.question_id = q.question_id and c.model = 'claude'
  left join mm g on g.question_id = q.question_id and g.model = 'gemini'
  left join mm a on a.question_id = q.question_id and a.is_active
  left join cms.cms_concepts oc on oc.concept_id = coalesce(c.original_concept_id, g.original_concept_id)
  left join fl on fl.question_id = q.question_id
  left join lateral (select string_agg(distinct s.publisher, ' + ' order by s.publisher) as book
                       from cms.cms_version_source_refs sr join cms.cms_source_items i on i.ref_id = sr.ref_id join cms.cms_sources s on s.source_id = i.source_id
                      where sr.version_id = cv.version_id) bk on true;
grant select on cms.cms_mapping_overview to authenticated;

-- ---------------------------------------------------------------- screen action: accept a run's mapping / needs another look (one or many questions)
-- p_items = [{question_id, action: 'accept' | 'look', run: <run label> (accept: required; look: default the active mapping)}]
-- Accept: that run's mapping becomes the question's active one and is marked accepted. Never touches the question.
create function cms.cms_mapping_decide(p_items jsonb, p_note text)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  it jsonb;
  mp record;
  prev text;
  v_note text := nullif(btrim(p_note), '');
  n_acc int := 0;
  n_look int := 0;
  n_same int := 0;
begin
  if not cms.cms_is_admin(uid) then
    raise exception 'Only the CMS admin can review mappings.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Say which questions to decide.'; end if;
  for it in select * from jsonb_array_elements(p_items) loop
    if it ->> 'action' not in ('accept', 'look') then raise exception 'Unknown mapping decision "%".', it ->> 'action'; end if;
    if it ->> 'action' = 'accept' or nullif(it ->> 'run', '') is not null then
      select m.*, r.run_label into mp from cms.cms_question_mappings m join cms.cms_mapping_runs r on r.run_id = m.run_id
       where m.question_id = it ->> 'question_id' and r.run_label = it ->> 'run' for update of m;
      if not found then raise exception '% is not mapped in run %.', it ->> 'question_id', coalesce(it ->> 'run', '?'); end if;
    else
      select m.*, r.run_label into mp from cms.cms_question_mappings m join cms.cms_mapping_runs r on r.run_id = m.run_id
       where m.question_id = it ->> 'question_id' and m.is_active for update of m;
      if not found then raise exception '% has no active mapping.', it ->> 'question_id'; end if;
    end if;
    select r.run_label into prev from cms.cms_question_mappings m join cms.cms_mapping_runs r on r.run_id = m.run_id
     where m.question_id = mp.question_id and m.is_active;
    if it ->> 'action' = 'accept' then
      if not exists (select 1 from cms.cms_question_mapping_links l where l.mapping_id = mp.mapping_id and l.removed_at is null and l.role = 'primary') then
        raise exception '% has no primary micro-concept in run % (low confidence): edit it to choose one.', mp.question_id, mp.run_label;
      end if;
      perform cms.cms_mapping_flags_resolve(mp.question_id, 'accept_' || (select r.model from cms.cms_mapping_runs r where r.run_id = mp.run_id), mp.run_label, v_note, uid);
      if mp.is_active and mp.review_status = 'accepted' then n_same := n_same + 1; continue; end if;
      update cms.cms_question_mappings set is_active = false where question_id = mp.question_id and is_active and mapping_id <> mp.mapping_id;
      update cms.cms_question_mappings set is_active = true, review_status = 'accepted', reviewed_by = uid, reviewed_at = now(), review_note = coalesce(v_note, review_note)
       where mapping_id = mp.mapping_id;
      n_acc := n_acc + 1;
    else
      if mp.review_status = 'needs_another_look' and v_note is null then n_same := n_same + 1; continue; end if;
      update cms.cms_question_mappings set review_status = 'needs_another_look', reviewed_by = uid, reviewed_at = now(), review_note = coalesce(v_note, review_note)
       where mapping_id = mp.mapping_id;
      n_look := n_look + 1;
    end if;
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('mapping', 'cms_question_mappings', mp.run_label || ' · ' || mp.question_id, 'mapping_review',
              coalesce(v_note, case when it ->> 'action' = 'accept' then 'accepted ' || mp.run_label else 'needs another look' end),
              jsonb_build_object('mapping_id', mp.mapping_id, 'decision', it ->> 'action',
                                 'review_status', jsonb_build_object('before', mp.review_status, 'after', case when it ->> 'action' = 'accept' then 'accepted' else 'needs_another_look' end),
                                 'active', jsonb_build_object('before', prev, 'after', case when it ->> 'action' = 'accept' then mp.run_label else prev end)),
              uid, 'Sambit');
  end loop;
  return jsonb_build_object('accepted', n_acc, 'needs_another_look', n_look, 'unchanged', n_same);
end;
$$;
revoke execute on function cms.cms_mapping_decide(jsonb, text) from public, anon, cms_reader;
grant execute on function cms.cms_mapping_decide(jsonb, text) to authenticated;

-- ---------------------------------------------------------------- screen action: edit a mapping's links (primary, secondaries, ratings)
-- p_links = [{role: 'primary'|'secondary', association, target: {kind: 'micro', micro_id} | {kind: 'discovery_group', group_pk} | {kind: 'proposal', proposal_pk}}]
-- in order (secondaries keep the given order). Exactly one primary. The mapping (p_run_label, default the active one) becomes the
-- question's active mapping, review status "changed". Links no longer wanted are marked removed (never deleted); a link kept
-- with another rating is updated; new links are "reviewer" links, staged / resolved / review by the same rule as the loader.
-- If the question has a newer version, the mapping moves to it (the reviewer saw the current question) and every link is re-checked.
-- Never touches the question. One audit row with the links before → after.
create function cms.cms_mapping_edit(p_question_id text, p_run_label text, p_links jsonb, p_note text)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  mp record;
  cur int;
  bumped boolean := false;
  before jsonb;
  after jsonb;
  d jsonb;
  i int := 0;
  n_sec int := 0;
  v_kind text;
  v_micro text;
  v_group bigint;
  v_prop bigint;
  v_key text;
  v_hash text;
  v_bg smallint;
  ex record;
  s record;
  l record;
  t cms.cms_mapping_targets;
  pr cms.cms_mapping_proposals;
  v_ident text;
  v_label text;
  seen jsonb := '{}';
begin
  if not cms.cms_is_admin(uid) then
    raise exception 'Only the CMS admin can edit mappings.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_links) <> 'array' then raise exception 'The links must be a list.'; end if;
  if (select count(*) from jsonb_array_elements(p_links) x where x ->> 'role' = 'primary') <> 1 then
    raise exception 'A mapping needs exactly one primary micro-concept.';
  end if;
  if (select count(distinct (x -> 'target' ->> 'kind') || ':' || coalesce(x -> 'target' ->> 'micro_id', x -> 'target' ->> 'group_pk', x -> 'target' ->> 'proposal_pk'))
        from jsonb_array_elements(p_links) x) <> jsonb_array_length(p_links) then
    raise exception 'A micro-concept can be listed only once in a mapping.';
  end if;
  if nullif(btrim(p_run_label), '') is not null then
    select m.*, r.run_label into mp from cms.cms_question_mappings m join cms.cms_mapping_runs r on r.run_id = m.run_id
     where m.question_id = p_question_id and r.run_label = p_run_label for update of m;
  else
    select m.*, r.run_label into mp from cms.cms_question_mappings m join cms.cms_mapping_runs r on r.run_id = m.run_id
     where m.question_id = p_question_id and m.is_active for update of m;
  end if;
  if not found then raise exception '% has no mapping to edit%.', p_question_id, coalesce(' in run ' || p_run_label, ''); end if;
  select current_version into cur from cms.cms_questions where question_id = p_question_id;
  if cur is distinct from mp.question_version then
    update cms.cms_question_mappings set question_version = cur where mapping_id = mp.mapping_id;
    bumped := true;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('role', role, 'association', association, 'target', coalesce(micro_id, discovery_key, 'proposal ' || proposal_pk)) order by position), '[]')
    into before from cms.cms_question_mapping_links where mapping_id = mp.mapping_id and removed_at is null;
  -- the old primary goes first when the primary changes (one live primary, always at position 0)
  update cms.cms_question_mapping_links k set removed_at = now(), removed_by = uid
   from (select x -> 'target' as tg from jsonb_array_elements(p_links) x where x ->> 'role' = 'primary') np
   where k.mapping_id = mp.mapping_id and k.removed_at is null and k.role = 'primary'
     and not (k.target_kind = np.tg ->> 'kind'
              and k.micro_id is not distinct from np.tg ->> 'micro_id'
              and k.group_pk is not distinct from (np.tg ->> 'group_pk')::bigint
              and k.proposal_pk is not distinct from (np.tg ->> 'proposal_pk')::bigint);
  -- secondaries out of the way of the position index while reordering
  update cms.cms_question_mapping_links set position = position + 1000 where mapping_id = mp.mapping_id and removed_at is null and role = 'secondary';
  for d in select x from jsonb_array_elements(p_links) with ordinality e(x, ord) order by (x ->> 'role') <> 'primary', ord loop
    v_kind := d -> 'target' ->> 'kind'; v_micro := null; v_group := null; v_prop := null; v_key := null; v_hash := null;
    if d ->> 'association' not in ('high', 'medium', 'low') or d ->> 'association' is null then raise exception 'Each link needs a rating: high, medium or low.'; end if;
    if d ->> 'role' not in ('primary', 'secondary') then raise exception 'Unknown role "%".', d ->> 'role'; end if;
    if v_kind = 'micro' then
      v_micro := d -> 'target' ->> 'micro_id';
      select * into t from cms.cms_mapping_targets x where x.target_kind = 'micro' and x.key = v_micro;
      if not found then raise exception 'Micro-concept % does not exist.', v_micro; end if;
      if t.status = 'retired' then raise exception '% is retired.', v_micro; end if;
      v_hash := t.text_hash;
    elsif v_kind = 'discovery_group' then
      v_group := (d -> 'target' ->> 'group_pk')::bigint;
      select * into t from cms.cms_mapping_targets x where x.target_kind = 'discovery_group' and x.group_pk = v_group;
      if not found then raise exception 'Discovery group % does not exist.', v_group; end if;
      if t.status = 'rejected' then raise exception 'Discovery group % is rejected.', t.key; end if;
      v_key := t.key; v_hash := t.text_hash;
    elsif v_kind = 'proposal' then
      v_prop := (d -> 'target' ->> 'proposal_pk')::bigint;
      select * into pr from cms.cms_mapping_proposals x where x.proposal_pk = v_prop;
      if not found then raise exception 'Proposal % does not exist.', v_prop; end if;
      v_hash := left(encode(sha256(convert_to(pr.title || E'\n' || pr.statement, 'UTF8')), 'hex'), 16);
    else
      raise exception 'Unknown target kind "%".', v_kind;
    end if;
    -- the same micro-concept only once (Sambit 20 Dec 2026): an MCR, or a group / proposal already accepted as that MCR
    v_ident := case v_kind when 'micro' then v_micro
                 when 'discovery_group' then case when t.status in ('accepted', 'accepted_existing') and t.micro_id is not null then t.micro_id else 'g' || v_group end
                 else coalesce((select g.result_micro_id from cms.cms_discovery_groups g where g.group_pk = pr.group_pk and g.status in ('accepted', 'accepted_existing')), 'p' || v_prop) end;
    if seen ? v_ident then
      v_label := case when v_ident like 'MCR-%' then v_ident when v_kind = 'proposal' then 'proposal ' || pr.proposal_id else t.key end;
      raise exception '% is already linked to this question as the %. A micro-concept can be linked only once.', v_label, seen ->> v_ident;
    end if;
    seen := seen || jsonb_build_object(v_ident, d ->> 'role');
    i := case when d ->> 'role' = 'primary' then 0 else n_sec + 1 end;
    if d ->> 'role' = 'secondary' then n_sec := n_sec + 1; end if;
    select * into ex from cms.cms_question_mapping_links k
     where k.mapping_id = mp.mapping_id and k.removed_at is null and k.role = d ->> 'role' and k.target_kind = v_kind
       and k.micro_id is not distinct from v_micro and k.group_pk is not distinct from v_group and k.proposal_pk is not distinct from v_prop
       and (k.position >= 1000 or k.role = 'primary');
    if found then
      update cms.cms_question_mapping_links set association = d ->> 'association', position = i where link_id = ex.link_id;
    else
      -- the same target in another role (or listed twice): the old one goes first
      update cms.cms_question_mapping_links k set removed_at = now(), removed_by = uid
       where k.mapping_id = mp.mapping_id and k.removed_at is null and k.target_kind = v_kind
         and k.micro_id is not distinct from v_micro and k.group_pk is not distinct from v_group and k.proposal_pk is not distinct from v_prop;
      select k.target_batch_group into v_bg from cms.cms_question_mapping_links k
       where k.target_batch_group is not null and (k.micro_id = v_micro or k.group_pk = v_group) limit 1;
      select * into s from cms.cms_mapping_link_state(v_kind, v_micro, v_group, v_key, v_hash, v_prop, p_question_id, cur);
      insert into cms.cms_question_mapping_links (mapping_id, role, association, position, target_kind, micro_id, discovery_key, key_hash, group_pk, proposal_pk,
                                                  target_batch_group, resolved_micro_id, resolved_via, state, state_reason, source)
        values (mp.mapping_id, d ->> 'role', d ->> 'association', i, v_kind, v_micro, v_key, v_hash, v_group, v_prop, v_bg,
                s.resolved_micro_id, s.via, s.state, s.reason, 'reviewer');
    end if;
  end loop;
  -- links not in the list: removed
  update cms.cms_question_mapping_links set removed_at = now(), removed_by = uid where mapping_id = mp.mapping_id and removed_at is null and position >= 1000;
  -- a newer question version: every kept link is checked again
  if bumped then
    for l in select * from cms.cms_question_mapping_links where mapping_id = mp.mapping_id and removed_at is null loop
      select * into s from cms.cms_mapping_link_state(l.target_kind, l.micro_id, l.group_pk, l.discovery_key, l.key_hash, l.proposal_pk, p_question_id, cur);
      update cms.cms_question_mapping_links set state = s.state, state_reason = s.reason, resolved_micro_id = s.resolved_micro_id, resolved_via = s.via, state_at = now()
       where link_id = l.link_id and (state, resolved_micro_id) is distinct from (s.state, s.resolved_micro_id);
    end loop;
  end if;
  update cms.cms_question_mappings set is_active = false where question_id = p_question_id and is_active and mapping_id <> mp.mapping_id;
  update cms.cms_question_mappings set is_active = true, review_status = 'changed', reviewed_by = uid, reviewed_at = now(),
         review_note = coalesce(nullif(btrim(p_note), ''), review_note)
   where mapping_id = mp.mapping_id;
  select coalesce(jsonb_agg(jsonb_build_object('role', role, 'association', association, 'target', coalesce(micro_id, discovery_key, 'proposal ' || proposal_pk), 'state', state)
                            order by position), '[]')
    into after from cms.cms_question_mapping_links where mapping_id = mp.mapping_id and removed_at is null;
  perform cms.cms_mapping_flags_resolve(p_question_id, 'edit', mp.run_label, nullif(btrim(p_note), ''), uid);
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
    values ('mapping', 'cms_question_mappings', mp.run_label || ' · ' || p_question_id, 'mapping_edit', coalesce(nullif(btrim(p_note), ''), 'links edited'),
            jsonb_build_object('mapping_id', mp.mapping_id, 'links', jsonb_build_object('before', before, 'after', after),
                               'review_status', jsonb_build_object('before', mp.review_status, 'after', 'changed'),
                               'question_version', case when bumped then jsonb_build_object('before', mp.question_version, 'after', cur) end),
            uid, 'Sambit');
  return jsonb_build_object('mapping_id', mp.mapping_id, 'run', mp.run_label, 'links', after, 'version_moved', bumped);
end;
$$;
revoke execute on function cms.cms_mapping_edit(text, text, jsonb, text) from public, anon, cms_reader;
grant execute on function cms.cms_mapping_edit(text, text, jsonb, text) to authenticated;

-- ================================================================ review flags (Sambit 21 Dec 2026): cross-group re-map, primary changed
-- internal: resolve a question's open flags (how: accept_claude / accept_gemini / edit / keep), one audit row per flag. Never touches a mapping.
create function cms.cms_mapping_flags_resolve(p_question_id text, p_how text, p_run_label text, p_note text, p_uid uuid)
  returns int
  language plpgsql
  volatile
  set search_path = ''
as $$
declare
  f record;
  n int := 0;
begin
  for f in update cms.cms_mapping_review_flags set status = 'resolved', resolved_how = p_how, resolved_run = p_run_label, resolved_by = p_uid,
                  resolved_at = now(), resolved_note = p_note
            where question_id = p_question_id and status = 'open'
            returning flag_id, reason, reason_text loop
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('mapping', 'cms_mapping_review_flags', p_question_id, 'mapping_flag', coalesce(p_note, 'review flag resolved: ' || replace(p_how, '_', ' ')),
              jsonb_build_object('flag_id', f.flag_id, 'reason', f.reason, 'how', p_how, 'run', p_run_label,
                                 'status', jsonb_build_object('before', 'open', 'after', 'resolved')), p_uid, 'Sambit');
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke execute on function cms.cms_mapping_flags_resolve(text, text, text, text, uuid) from public, anon, authenticated, cms_reader;

-- screen action: "Looks fine, keep": resolve the questions' open review flags; the mappings stay as they are
create function cms.cms_mapping_flag_keep(p_questions text[], p_note text)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  q text;
  n int := 0;
  n_none int := 0;
  k int;
begin
  if not cms.cms_is_admin(uid) then
    raise exception 'Only the CMS admin can resolve review flags.' using errcode = '42501';
  end if;
  if p_questions is null or cardinality(p_questions) = 0 then raise exception 'Say which questions to keep.'; end if;
  foreach q in array p_questions loop
    k := cms.cms_mapping_flags_resolve(q, 'keep', (select r.run_label from cms.cms_question_mappings m join cms.cms_mapping_runs r on r.run_id = m.run_id
                                                     where m.question_id = q and m.is_active), coalesce(nullif(btrim(p_note), ''), 'looks fine, keep'), uid);
    if k = 0 then n_none := n_none + 1; else n := n + k; end if;
  end loop;
  return jsonb_build_object('resolved', n, 'no_open_flag', n_none);
end;
$$;
revoke execute on function cms.cms_mapping_flag_keep(text[], text) from public, anon, cms_reader;
grant execute on function cms.cms_mapping_flag_keep(text[], text) to authenticated;
