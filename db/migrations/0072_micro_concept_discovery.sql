-- Micro-concepts, build step 5 (Sambit, 16 Dec 2026): discovery runs (Gemini and Claude, blind), their merge, and the
-- Discovery review screen. Schema cms only; adds only. No existing row, function or view changes; the key-registry and
-- import-kind CHECKs are only made wider.
--
--  Tables   cms_discovery_runs    one row per discovery run loaded from the Mac (scope, models, prompt versions and hashes,
--                                 spend, per-concept review notes from the merge).
--           cms_discovery_items   the raw answers: one row per micro-concept or speed trap per model, exactly as the model
--                                 wrote it (payload jsonb, the sample question included), plus the script-check flags.
--           cms_discovery_groups  the merge groups: source (both / claude_only / gemini_only), the chosen text (copied from
--                                 one of the items), the item refs, possible matches, the existing-match suggestion (an
--                                 MCR of the same concept) or, for speed traps, the suggested micro-concept link; and
--                                 Sambit's decision (pending / accepted / accepted_existing / rejected) with edits and note.
--                                 Samples stay in the items' jsonb: NO question is imported in this phase.
--           cms_speed_traps       SPT-####: a situation where children use a long calculation although a quick method
--                                 exists. One concept; optional link to one micro-concept (mapped / partial), stored as
--                                 given and never reviewed. Outside gap scoring (no view counts them).
--  IDs      cms_mint_speed_trap: same shape as cms_mint_micro_concept (0068); registry kind 'speed_trap', prefix 'SPT'.
--  Actions  (admin only, security definer, empty search_path, EXECUTE to authenticated only; one audit row each)
--           cms_accept_discovery_group(group, edited)           mints a micro-concept (status proposed) from the chosen
--                                                                text with Sambit's edits; a second base skill is refused.
--           cms_accept_discovery_group_existing(group, micro, note)  links the group to an existing MCR; creates nothing.
--           cms_reject_discovery_group(group, note)              micro-concept or speed-trap group.
--           cms_accept_trap_group(group, edited)                 mints SPT-#### with the link as given.
--           Accepting an accepted group again is a no-op (no write, no audit row). A decided group is never re-decided
--           here (no undo in this step).
--  Loader   npm run discovery:load (cms_owner, add-only, idempotent): one cms_imports row (kind 'discovery') and audit rows.
--  View     cms_discovery_concepts: one row per run and concept, with counts by source and pending.

-- ---------------------------------------------------------------- tables
create table cms.cms_discovery_runs (
  run_id          text primary key check (run_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{2,80}$'),
  subject         text not null check (subject in ('math', 'science', 'english')),
  scope           jsonb not null,               -- {chapters: [...], concepts: [...]}
  models          jsonb not null,               -- {claude: 'claude-sonnet-5-5', gemini: 'gemini-3.8-flash', merge: '…'}
  prompt_versions jsonb not null,               -- {discovery: {version, sha256}, merge: {version, sha256}}
  status          text not null default 'loaded' check (status in ('loaded', 'closed')),
  spend_usd       numeric(10, 4),
  spend           jsonb,                        -- per model / step
  review_notes    jsonb not null default '{}',  -- {concept_id: ["…"]} from the merge
  import_id       bigint references cms.cms_imports (import_id),
  created_at      timestamptz not null default now(),
  created_by      text not null default 'cms'
);

create table cms.cms_discovery_items (
  item_id     bigint generated always as identity primary key,
  run_id      text not null references cms.cms_discovery_runs (run_id),
  concept_id  text not null references cms.cms_concepts (concept_id),
  model       text not null check (model in ('claude', 'gemini')),
  kind        text not null check (kind in ('micro_concept', 'speed_trap')),
  idx         int not null check (idx >= 0),    -- position in the model's list (the merge refers to it)
  payload     jsonb not null,
  flags       jsonb not null default '[]',
  created_at  timestamptz not null default now(),
  unique (run_id, concept_id, model, kind, idx)
);
create index cms_discovery_items_concept on cms.cms_discovery_items (run_id, concept_id);

create table cms.cms_discovery_groups (
  group_pk                bigint generated always as identity primary key,
  run_id                  text not null references cms.cms_discovery_runs (run_id),
  concept_id              text not null references cms.cms_concepts (concept_id),
  kind                    text not null check (kind in ('micro_concept', 'speed_trap')),
  group_id                text not null,         -- G1 / T1 (the merge's own id)
  source                  text not null check (source in ('both', 'claude_only', 'gemini_only')),
  chosen                  jsonb not null,
  items                   jsonb not null,        -- [{list: 'A'|'B', model, index, item_id}]
  item_ids                bigint[] not null,
  possible_match          jsonb not null default '[]',
  existing_match_micro_id text references cms.cms_micro_concepts (micro_id),
  existing_match          jsonb,                 -- {confidence, reason}
  related_micro_id        text references cms.cms_micro_concepts (micro_id),
  link_strength           text check (link_strength in ('mapped', 'partial')),
  reason                  text,
  status                  text not null default 'pending' check (status in ('pending', 'accepted', 'accepted_existing', 'rejected')),
  edited                  jsonb,
  decided_by              uuid,
  decided_at              timestamptz,
  note                    text,
  result_micro_id         text references cms.cms_micro_concepts (micro_id),
  result_spt_id           text,                  -- FK added below (cms_speed_traps is created after)
  created_at              timestamptz not null default now(),
  unique (run_id, concept_id, kind, group_id),
  check (kind = 'micro_concept' or (existing_match_micro_id is null and status <> 'accepted_existing')),
  check (kind = 'speed_trap' or (related_micro_id is null and link_strength is null)),
  check (link_strength is null or related_micro_id is not null),
  check ((status = 'pending') = (decided_at is null)),
  check (status <> 'accepted' or (kind = 'micro_concept' and result_micro_id is not null) or (kind = 'speed_trap' and result_spt_id is not null)),
  check (status <> 'accepted_existing' or result_micro_id is not null)
);
create index cms_discovery_groups_concept on cms.cms_discovery_groups (run_id, concept_id, kind);

create table cms.cms_speed_traps (
  spt_id            text primary key check (spt_id ~ '^SPT-[0-9]{4,}$'),
  concept_id        text not null references cms.cms_concepts (concept_id),
  scenario          text not null,
  clue              text,
  lengthy_way       text,
  quick_way         text not null,
  holds_when        text,
  example           text,
  rule              text not null,
  status            text not null default 'proposed' check (status in ('proposed', 'draft', 'active', 'retired')),
  origin            text,
  source            text check (source in ('both', 'claude_only', 'gemini_only', 'manual')),
  micro_id          text references cms.cms_micro_concepts (micro_id),
  link_strength     text check (link_strength in ('mapped', 'partial')),
  discovery_run_id  text references cms.cms_discovery_runs (run_id),
  discovery_group   text,
  notes             text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  check (link_strength is null or micro_id is not null)
);
create index cms_speed_traps_concept on cms.cms_speed_traps (concept_id);
alter table cms.cms_discovery_groups add constraint cms_discovery_groups_result_spt
  foreign key (result_spt_id) references cms.cms_speed_traps (spt_id);

alter table cms.cms_discovery_runs enable row level security;
alter table cms.cms_discovery_items enable row level security;
alter table cms.cms_discovery_groups enable row level security;
alter table cms.cms_speed_traps enable row level security;
grant select on cms.cms_discovery_runs, cms.cms_discovery_items, cms.cms_discovery_groups, cms.cms_speed_traps to authenticated;
create policy cms_admin_only on cms.cms_discovery_runs for all to authenticated
  using (cms.cms_is_admin((select cms.cms_current_uid()))) with check (cms.cms_is_admin((select cms.cms_current_uid())));
create policy cms_admin_only on cms.cms_discovery_items for all to authenticated
  using (cms.cms_is_admin((select cms.cms_current_uid()))) with check (cms.cms_is_admin((select cms.cms_current_uid())));
create policy cms_admin_only on cms.cms_discovery_groups for all to authenticated
  using (cms.cms_is_admin((select cms.cms_current_uid()))) with check (cms.cms_is_admin((select cms.cms_current_uid())));
create policy cms_admin_only on cms.cms_speed_traps for all to authenticated
  using (cms.cms_is_admin((select cms.cms_current_uid()))) with check (cms.cms_is_admin((select cms.cms_current_uid())));

-- a dry run's minted speed trap can never commit (as micro-concepts, 0068)
create constraint trigger cms_dry_run_guard after insert on cms.cms_speed_traps
  deferrable initially deferred for each row execute function cms.cms_refuse_dry_commit();

-- ---------------------------------------------------------------- CHECKs made wider (every existing value kept)
alter table cms.cms_key_reservations drop constraint cms_key_reservations_kind_check;
alter table cms.cms_key_reservations add constraint cms_key_reservations_kind_check check (kind in ('file_key', 'block', 'topic', 'grammar_concept', 'passage', 'micro_concept', 'speed_trap'));
alter table cms.cms_key_reservations drop constraint cms_key_reservations_prefix_check;
alter table cms.cms_key_reservations add constraint cms_key_reservations_prefix_check check (
  (kind = 'file_key' and prefix ~ '^(MC|SC|GC)[0-9]{2}$') or (kind = 'topic' and prefix in ('GT', 'MT', 'ST'))
  or (kind = 'grammar_concept' and prefix ~ '^GT[0-9]{4}$') or (kind = 'block' and prefix is null) or (kind = 'passage' and prefix = 'PSG')
  or (kind = 'micro_concept' and prefix = 'MCR') or (kind = 'speed_trap' and prefix = 'SPT'));

alter table cms.cms_imports drop constraint cms_imports_kind_check;
alter table cms.cms_imports add constraint cms_imports_kind_check check (kind in (
  'chapter', 'topics', 'seed', 'sources', 'book', 'originality', 'proposals', 'figures', 'updates', 'upload', 'science', 'science_rationalise',
  'tier_recompute', 'held_out', 'held_out_place', 'concept_class', 'book_chapters', 'course_upload', 'generation_pack', 'micro_concepts', 'discovery'));

-- ---------------------------------------------------------------- mint a speed-trap ID
create function cms.cms_mint_speed_trap(p_purpose text, p_by text)
  returns text
  language plpgsql
  volatile
  set search_path = ''
as $$
declare
  n int;
  id text;
begin
  perform pg_advisory_xact_lock(hashtext('cms_keys:speed_trap'));
  n := greatest(coalesce((select max(substring(spt_id from 5)::int) from cms.cms_speed_traps), 0),
                coalesce((select max(r.last_no) from cms.cms_key_reservations r where r.kind = 'speed_trap'), 0)) + 1;
  id := 'SPT-' || case when n < 10000 then lpad(n::text, 4, '0') else n::text end;
  if coalesce(current_setting('cms.dry_run', true), '') = 'on' then
    perform set_config('cms.dry_minted', 'on', true);
  else
    insert into cms.cms_key_reservations (kind, prefix, first_no, last_no, purpose, status, reserved_by, closed_at, note)
      values ('speed_trap', 'SPT', n, n, left(coalesce(nullif(btrim(p_purpose), ''), 'speed trap ' || id), 300), 'used', coalesce(nullif(btrim(p_by), ''), 'cms'), now(), id);
  end if;
  return id;
end;
$$;
revoke execute on function cms.cms_mint_speed_trap(text, text) from public;

-- ---------------------------------------------------------------- view: one row per run and concept
create view cms.cms_discovery_concepts with (security_invoker = true) as
select r.run_id, r.created_at as run_created_at, g.concept_id, c.name as concept_name, c.class as concept_class,
       count(*) filter (where g.kind = 'micro_concept')::int as n_groups,
       count(*) filter (where g.kind = 'micro_concept' and g.source = 'both')::int as n_both,
       count(*) filter (where g.kind = 'micro_concept' and g.source = 'claude_only')::int as n_claude_only,
       count(*) filter (where g.kind = 'micro_concept' and g.source = 'gemini_only')::int as n_gemini_only,
       count(*) filter (where g.kind = 'micro_concept' and g.status = 'pending')::int as n_pending,
       count(*) filter (where g.kind = 'micro_concept' and g.existing_match_micro_id is not null)::int as n_existing_match,
       count(*) filter (where g.kind = 'micro_concept' and jsonb_array_length(g.possible_match) > 0)::int as n_possible_match,
       count(*) filter (where g.kind = 'speed_trap')::int as n_traps,
       count(*) filter (where g.kind = 'speed_trap' and g.status = 'pending')::int as n_traps_pending,
       (select count(*)::int from cms.cms_micro_concepts m where m.concept_id = g.concept_id and m.status <> 'retired') as n_micro_in_cms,
       coalesce(r.review_notes -> g.concept_id, '[]') as review_notes
  from cms.cms_discovery_groups g
  join cms.cms_discovery_runs r on r.run_id = g.run_id
  join cms.cms_concepts c on c.concept_id = g.concept_id
 group by r.run_id, r.created_at, r.review_notes, g.concept_id, c.name, c.class;
grant select on cms.cms_discovery_concepts to authenticated;

-- ---------------------------------------------------------------- shared: the text of a group with Sambit's edits
-- (internal helper, not executable by any login role)
create function cms.cms_discovery_text(p_chosen jsonb, p_edited jsonb, p_keys text[])
  returns jsonb
  language plpgsql
  immutable
  set search_path = ''
as $$
declare
  k text;
  out jsonb := '{}';
  ed jsonb := coalesce(p_edited, '{}');
begin
  if jsonb_typeof(ed) <> 'object' then raise exception 'The edits must be an object.'; end if;
  for k in select jsonb_object_keys(ed) loop
    if not (k = any (p_keys)) then raise exception 'Field "%" can''t be edited here.', k; end if;
  end loop;
  foreach k in array p_keys loop
    out := out || jsonb_build_object(k, case when ed ? k then nullif(btrim(ed ->> k), '') else nullif(btrim(p_chosen ->> k), '') end);
  end loop;
  return out;
end;
$$;
revoke execute on function cms.cms_discovery_text(jsonb, jsonb, text[]) from public;

-- ---------------------------------------------------------------- accept a micro-concept group (mint MCR)
create function cms.cms_accept_discovery_group(p_group bigint, p_edited jsonb)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  g cms.cms_discovery_groups;
  t jsonb;
  edits jsonb := '{}';
  k text;
  base text;
  id text;
  v_origin text;
begin
  if not cms.cms_is_admin(uid) then
    raise exception 'Only the CMS admin can review discovery groups.' using errcode = '42501';
  end if;
  select * into g from cms.cms_discovery_groups where group_pk = p_group for update;
  if not found then raise exception 'Discovery group % does not exist.', p_group; end if;
  if g.kind <> 'micro_concept' then raise exception 'Group % is a speed-trap group: accept it from the Speed traps tab.', g.group_id; end if;
  if g.status = 'accepted' then
    return jsonb_build_object('group', p_group, 'changed', false, 'micro_id', g.result_micro_id, 'status', g.status);
  end if;
  if g.status <> 'pending' then raise exception 'Group % of % is already decided (%).', g.group_id, g.concept_id, replace(g.status, '_', ' '); end if;

  t := cms.cms_discovery_text(g.chosen, p_edited, array['name', 'statement', 'type']);
  for k in select jsonb_object_keys(coalesce(p_edited, '{}')) loop
    if (t ->> k) is distinct from nullif(btrim(g.chosen ->> k), '') then
      edits := edits || jsonb_build_object(k, jsonb_build_object('before', g.chosen -> k, 'after', t -> k));
    end if;
  end loop;
  if t ->> 'name' is null then raise exception 'A micro-concept needs a name.'; end if;
  if t ->> 'statement' is null then raise exception 'A micro-concept needs a statement.'; end if;
  if (t ->> 'type') is null or (t ->> 'type') not in ('base_skill', 'misconception', 'hidden_rule', 'question_pattern', 'shortcut', 'slip') then
    raise exception 'Unknown micro-concept type "%".', t ->> 'type';
  end if;
  if t ->> 'type' = 'base_skill' then
    select micro_id into base from cms.cms_micro_concepts where concept_id = g.concept_id and type = 'base_skill' and status <> 'retired' limit 1;
    if base is not null then
      raise exception 'Concept % already has a base skill (%). Accept this group as existing (%), or change its type before accepting.', g.concept_id, base, base
        using errcode = '23505';
    end if;
  end if;

  v_origin := 'discovery ' || case g.source when 'both' then 'both' when 'claude_only' then 'claude' else 'gemini' end;
  id := cms.cms_mint_micro_concept(left(g.concept_id || ' ' || (t ->> 'name'), 300), 'Sambit (discovery ' || g.run_id || ')');
  insert into cms.cms_micro_concepts (micro_id, concept_id, name, statement, type, failure_description, origin, status, ceiling_complexity, ceiling_reason, notes)
    values (id, g.concept_id, t ->> 'name', t ->> 'statement', t ->> 'type', nullif(btrim(g.chosen ->> 'failure'), ''), v_origin, 'proposed',
            case when g.chosen ->> 'ceiling' in ('Simple', 'Medium', 'Complex', 'Achiever') then g.chosen ->> 'ceiling' end,
            nullif(btrim(g.chosen ->> 'ceiling_reason'), ''),
            left('Discovery run ' || g.run_id || ', group ' || g.group_id
                 || case when jsonb_array_length(coalesce(g.chosen -> 'combines', '[]')) > 0
                         then '. Combines: ' || (select string_agg(x, '; ') from jsonb_array_elements_text(g.chosen -> 'combines') x) else '' end, 1000));
  update cms.cms_discovery_groups
     set status = 'accepted', edited = case when edits = '{}' then null else edits end, decided_by = uid, decided_at = now(), result_micro_id = id
   where group_pk = p_group;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
    values ('catalogue', 'cms_micro_concepts', id, 'create', 'accepted from discovery run ' || g.run_id,
            jsonb_build_object('after', jsonb_build_object('concept_id', g.concept_id, 'name', t ->> 'name', 'statement', t ->> 'statement', 'type', t ->> 'type',
                                                           'status', 'proposed', 'origin', v_origin),
                               'discovery', jsonb_build_object('run_id', g.run_id, 'group_pk', p_group, 'group_id', g.group_id, 'source', g.source,
                                                               'decision', 'accept', 'edited', edits)),
            uid, 'Sambit');
  return jsonb_build_object('group', p_group, 'changed', true, 'micro_id', id, 'status', 'accepted', 'edited', edits);
end;
$$;
revoke execute on function cms.cms_accept_discovery_group(bigint, jsonb) from public;
grant execute on function cms.cms_accept_discovery_group(bigint, jsonb) to authenticated;

-- ---------------------------------------------------------------- accept as an existing micro-concept (creates nothing)
create function cms.cms_accept_discovery_group_existing(p_group bigint, p_micro_id text, p_note text)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  g cms.cms_discovery_groups;
  m cms.cms_micro_concepts;
  v_micro text;
  v_note text := nullif(btrim(p_note), '');
begin
  if not cms.cms_is_admin(uid) then
    raise exception 'Only the CMS admin can review discovery groups.' using errcode = '42501';
  end if;
  select * into g from cms.cms_discovery_groups where group_pk = p_group for update;
  if not found then raise exception 'Discovery group % does not exist.', p_group; end if;
  if g.kind <> 'micro_concept' then raise exception 'Only micro-concept groups can be accepted as existing.'; end if;
  v_micro := coalesce(nullif(btrim(p_micro_id), ''), g.existing_match_micro_id);
  if v_micro is null then raise exception 'Say which existing micro-concept this group is.'; end if;
  if g.status = 'accepted_existing' and g.result_micro_id = v_micro then
    return jsonb_build_object('group', p_group, 'changed', false, 'micro_id', v_micro, 'status', g.status);
  end if;
  if g.status <> 'pending' then raise exception 'Group % of % is already decided (%).', g.group_id, g.concept_id, replace(g.status, '_', ' '); end if;
  select * into m from cms.cms_micro_concepts where micro_id = v_micro;
  if not found then raise exception 'Micro-concept % does not exist.', v_micro; end if;
  if m.concept_id <> g.concept_id then raise exception '% belongs to concept %, not %.', v_micro, m.concept_id, g.concept_id; end if;
  if m.status = 'retired' then raise exception '% is retired.', v_micro; end if;
  update cms.cms_discovery_groups
     set status = 'accepted_existing', decided_by = uid, decided_at = now(), result_micro_id = v_micro, note = v_note
   where group_pk = p_group;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
    values ('catalogue', 'cms_discovery_groups', g.run_id || ' · ' || g.concept_id || ' · ' || g.group_id, 'edit_catalogue',
            coalesce(v_note, 'accepted as existing ' || v_micro),
            jsonb_build_object('status', jsonb_build_object('before', g.status, 'after', 'accepted_existing'), 'decision', 'accept_existing',
                               'micro_id', v_micro, 'suggested', g.existing_match_micro_id, 'group_pk', p_group),
            uid, 'Sambit');
  return jsonb_build_object('group', p_group, 'changed', true, 'micro_id', v_micro, 'status', 'accepted_existing');
end;
$$;
revoke execute on function cms.cms_accept_discovery_group_existing(bigint, text, text) from public;
grant execute on function cms.cms_accept_discovery_group_existing(bigint, text, text) to authenticated;

-- ---------------------------------------------------------------- reject a group (micro-concept or speed trap)
create function cms.cms_reject_discovery_group(p_group bigint, p_note text)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  g cms.cms_discovery_groups;
  v_note text := nullif(btrim(p_note), '');
begin
  if not cms.cms_is_admin(uid) then
    raise exception 'Only the CMS admin can review discovery groups.' using errcode = '42501';
  end if;
  select * into g from cms.cms_discovery_groups where group_pk = p_group for update;
  if not found then raise exception 'Discovery group % does not exist.', p_group; end if;
  if g.status = 'rejected' then
    return jsonb_build_object('group', p_group, 'changed', false, 'status', g.status);
  end if;
  if g.status <> 'pending' then raise exception 'Group % of % is already decided (%).', g.group_id, g.concept_id, replace(g.status, '_', ' '); end if;
  update cms.cms_discovery_groups set status = 'rejected', decided_by = uid, decided_at = now(), note = v_note where group_pk = p_group;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
    values ('catalogue', 'cms_discovery_groups', g.run_id || ' · ' || g.concept_id || ' · ' || g.group_id, 'edit_catalogue', coalesce(v_note, 'rejected'),
            jsonb_build_object('status', jsonb_build_object('before', g.status, 'after', 'rejected'), 'decision', 'reject', 'kind', g.kind, 'group_pk', p_group),
            uid, 'Sambit');
  return jsonb_build_object('group', p_group, 'changed', true, 'status', 'rejected');
end;
$$;
revoke execute on function cms.cms_reject_discovery_group(bigint, text) from public;
grant execute on function cms.cms_reject_discovery_group(bigint, text) to authenticated;

-- ---------------------------------------------------------------- accept a speed-trap group (mint SPT)
create function cms.cms_accept_trap_group(p_group bigint, p_edited jsonb)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  g cms.cms_discovery_groups;
  t jsonb;
  edits jsonb := '{}';
  k text;
  id text;
  link text;
begin
  if not cms.cms_is_admin(uid) then
    raise exception 'Only the CMS admin can review discovery groups.' using errcode = '42501';
  end if;
  select * into g from cms.cms_discovery_groups where group_pk = p_group for update;
  if not found then raise exception 'Discovery group % does not exist.', p_group; end if;
  if g.kind <> 'speed_trap' then raise exception 'Group % is a micro-concept group.', g.group_id; end if;
  if g.status = 'accepted' then
    return jsonb_build_object('group', p_group, 'changed', false, 'spt_id', g.result_spt_id, 'status', g.status);
  end if;
  if g.status <> 'pending' then raise exception 'Group % of % is already decided (%).', g.group_id, g.concept_id, replace(g.status, '_', ' '); end if;
  t := cms.cms_discovery_text(g.chosen, p_edited, array['scenario', 'clue', 'lengthy_way', 'quick_way', 'holds_when', 'example', 'rule']);
  for k in select jsonb_object_keys(coalesce(p_edited, '{}')) loop
    if (t ->> k) is distinct from nullif(btrim(g.chosen ->> k), '') then
      edits := edits || jsonb_build_object(k, jsonb_build_object('before', g.chosen -> k, 'after', t -> k));
    end if;
  end loop;
  if t ->> 'scenario' is null or t ->> 'quick_way' is null or t ->> 'rule' is null then
    raise exception 'A speed trap needs a scenario, a quick way and a rule.';
  end if;
  -- the link is stored as given (never reviewed); a link to a retired micro-concept is dropped
  select micro_id into link from cms.cms_micro_concepts where micro_id = g.related_micro_id and status <> 'retired';
  id := cms.cms_mint_speed_trap(left(g.concept_id || ' ' || (t ->> 'scenario'), 300), 'Sambit (discovery ' || g.run_id || ')');
  insert into cms.cms_speed_traps (spt_id, concept_id, scenario, clue, lengthy_way, quick_way, holds_when, example, rule, status, origin, source,
                                   micro_id, link_strength, discovery_run_id, discovery_group)
    values (id, g.concept_id, t ->> 'scenario', t ->> 'clue', t ->> 'lengthy_way', t ->> 'quick_way', t ->> 'holds_when', t ->> 'example', t ->> 'rule',
            'proposed', 'discovery ' || case g.source when 'both' then 'both' when 'claude_only' then 'claude' else 'gemini' end, g.source,
            link, case when link is not null then g.link_strength end, g.run_id, g.group_id);
  update cms.cms_discovery_groups
     set status = 'accepted', edited = case when edits = '{}' then null else edits end, decided_by = uid, decided_at = now(), result_spt_id = id
   where group_pk = p_group;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
    values ('catalogue', 'cms_speed_traps', id, 'create', 'accepted from discovery run ' || g.run_id,
            jsonb_build_object('after', t || jsonb_build_object('concept_id', g.concept_id, 'status', 'proposed', 'micro_id', link,
                                                                 'link_strength', case when link is not null then g.link_strength end),
                               'discovery', jsonb_build_object('run_id', g.run_id, 'group_pk', p_group, 'group_id', g.group_id, 'source', g.source,
                                                               'decision', 'accept', 'edited', edits)),
            uid, 'Sambit');
  return jsonb_build_object('group', p_group, 'changed', true, 'spt_id', id, 'status', 'accepted', 'edited', edits);
end;
$$;
revoke execute on function cms.cms_accept_trap_group(bigint, jsonb) from public;
grant execute on function cms.cms_accept_trap_group(bigint, jsonb) to authenticated;
