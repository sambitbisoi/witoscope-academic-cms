-- Micro-concepts step 8 (Sambit, 17 Dec 2026): the merged record + question per discovery group, and re-deciding groups.
-- Schema cms only. Adds two columns, four helpers, one action; replaces the four discovery actions of 0072 with the same
-- signatures (Accept now also works on a REJECTED group; Reject now also works on an ACCEPTED group) and widens the view
-- (every column kept, four added at the end). No existing row changes.
--
--  cms_discovery_groups.final         The merged record written by the record step (record-prompt.md /
--                                     trap-record-prompt.md v1, on the Mac), as the model wrote it. Micro-concept group:
--                                     {statement, example, note, problem, flags, model, prompt_version, prompt_sha256,
--                                     written_at}. Speed-trap group: {scenario, clue, lengthy_way, quick_way, holds_when,
--                                     example, rule, note, problem, flags, …}. Loaded by npm run discovery:load-records
--                                     (cms_owner) only where it is NULL, so a re-run writes nothing. Never edited after.
--                                     The merge output (chosen) and the items stay as they are.
--  cms_discovery_groups.question      (0074, unchanged) now also filled for pending groups and speed-trap groups (trap
--                                     questions carry quick_check). Loaded only where NULL; never edited after.
--  cms_discovery_groups.review_edits  Sambit's edits on the screen, over final/question/chosen: {name, type, statement,
--                                     example, question} or, for a trap, {scenario, clue, lengthy_way, quick_way,
--                                     holds_when, example, rule, question}. What the screen shows = review_edits, else
--                                     final, else chosen (name and type: review_edits, else chosen).
--
--  Actions (admin only, security definer, empty search_path, one audit row each)
--   cms_accept_discovery_group(group, edited)   pending OR rejected → accepted. Statement default = final's (merged)
--        statement. Edits may also carry example and question (kept on the group only). A rejected group whose own
--        micro-concept was retired by Reject gets that SAME micro-concept back (retired → proposed, with the current
--        text); otherwise a new MCR is minted as before.
--   cms_accept_discovery_group_existing(group, micro, note, statement)   pending OR rejected → accepted_existing.
--        statement NULL = keep the existing micro-concept's text; otherwise its statement is replaced (audited
--        before → after). The 3-argument form stays and means "keep".
--   cms_accept_trap_group(group, edited)        as Accept, for speed traps (a retired SPT of its own comes back).
--   cms_reject_discovery_group(group, note)     pending OR accepted OR accepted_existing → rejected.
--        accepted (micro-concept): its MCR is retired through cms_set_micro_concept_status (questions linked to it are
--        not changed). accepted_existing: the existing MCR is NOT touched (a statement replaced at accept stays);
--        the link is cleared. accepted (speed trap): its SPT is retired.
--   cms_edit_discovery_group(group, edits, note)  NEW. Any status but rejected. Saves into review_edits. On an
--        accepted group, name / type / statement (trap: its fields) are also written to the MCR / SPT it created
--        (refused if that row is retired). On an accepted-as-existing group only example and question can be edited
--        here (the existing MCR is edited on the Micro-concepts screen).
--  Nothing here creates a bank question or approves anything.

-- ---------------------------------------------------------------- columns
alter table cms.cms_discovery_groups add column final jsonb;
alter table cms.cms_discovery_groups add constraint cms_discovery_groups_final_object check (final is null or jsonb_typeof(final) = 'object');
alter table cms.cms_discovery_groups add column review_edits jsonb;
alter table cms.cms_discovery_groups add constraint cms_discovery_groups_review_edits_object
  check (review_edits is null or jsonb_typeof(review_edits) = 'object');

-- ---------------------------------------------------------------- helpers (internal, not executable by any login role)
create function cms.cms_discovery_keys(p_kind text)
  returns text[]
  language sql
  immutable
  set search_path = ''
as $$
  select case p_kind when 'micro_concept' then array['name', 'type', 'statement', 'example', 'question']
                     else array['scenario', 'clue', 'lengthy_way', 'quick_way', 'holds_when', 'example', 'rule', 'question'] end
$$;
revoke execute on function cms.cms_discovery_keys(text) from public;

-- a question: stem, options exactly A..D (non-empty, all different), a correct letter, a non-empty tag on each wrong option
create function cms.cms_discovery_question_ok(q jsonb)
  returns boolean
  language sql
  immutable
  set search_path = ''
as $$
  select q is not null and jsonb_typeof(q) = 'object' and coalesce(btrim(q ->> 'stem'), '') <> ''
     and jsonb_typeof(q -> 'options') = 'object'
     and (select array_agg(k order by k) from jsonb_object_keys(q -> 'options') k) = array['A', 'B', 'C', 'D']
     and (select bool_and(coalesce(btrim(v), '') <> '') and count(distinct btrim(v)) = 4 from jsonb_each_text(q -> 'options') x(k, v))
     and coalesce(q ->> 'correct', '') in ('A', 'B', 'C', 'D')
     and jsonb_typeof(q -> 'wrong_tags') = 'object'
     and (select bool_and(coalesce(btrim(q -> 'wrong_tags' ->> l), '') <> '') from unnest(array['A', 'B', 'C', 'D']) l where l <> q ->> 'correct')
$$;
revoke execute on function cms.cms_discovery_question_ok(jsonb) from public;

-- what the screen shows for one field: review_edits, else final, else chosen (name/type are never in final)
create function cms.cms_discovery_current(g cms.cms_discovery_groups, k text)
  returns jsonb
  language sql
  immutable
  set search_path = ''
as $$
  select case
    when coalesce(g.review_edits, '{}') ? k then g.review_edits -> k
    when k = 'question' then g.question
    when k not in ('name', 'type') and coalesce(g.final, '{}') ? k and nullif(btrim(g.final ->> k), '') is not null then g.final -> k
    else g.chosen -> k end
$$;
revoke execute on function cms.cms_discovery_current(cms.cms_discovery_groups, text) from public;

-- apply edits to a group: checks the keys and the question shape; returns {review_edits, diff, text}
--   review_edits: the group's new review_edits; diff: {k: {before, after}} for the fields that really change;
--   text: the current value of every key after the edits (strings trimmed; question as an object)
create function cms.cms_discovery_apply_edits(g cms.cms_discovery_groups, p_edits jsonb)
  returns jsonb
  language plpgsql
  immutable
  set search_path = ''
as $$
declare
  keys text[] := cms.cms_discovery_keys(g.kind);
  ed jsonb := coalesce(p_edits, '{}');
  re jsonb := coalesce(g.review_edits, '{}');
  diff jsonb := '{}';
  txt jsonb := '{}';
  k text;
  before jsonb;
  after jsonb;
begin
  if jsonb_typeof(ed) <> 'object' then raise exception 'The edits must be an object.'; end if;
  for k in select jsonb_object_keys(ed) loop
    if not (k = any (keys)) then raise exception 'Field "%" can''t be edited here.', k; end if;
  end loop;
  foreach k in array keys loop
    before := cms.cms_discovery_current(g, k);
    if ed ? k then
      if k = 'question' then
        after := ed -> k;
        if not cms.cms_discovery_question_ok(after) then
          raise exception 'A question needs a stem, four different options A to D, a correct letter and a tag for each wrong option.';
        end if;
      else
        after := to_jsonb(nullif(btrim(ed ->> k), ''));
      end if;
      if after is distinct from before then
        diff := diff || jsonb_build_object(k, jsonb_build_object('before', before, 'after', after));
        re := re || jsonb_build_object(k, after);
      end if;
    else
      after := before;
    end if;
    txt := txt || jsonb_build_object(k, case when k = 'question' then after else to_jsonb(nullif(btrim(after #>> '{}'), '')) end);
  end loop;
  return jsonb_build_object('review_edits', case when re = '{}' then null else re end, 'diff', diff, 'text', txt);
end;
$$;
revoke execute on function cms.cms_discovery_apply_edits(cms.cms_discovery_groups, jsonb) from public;

-- ---------------------------------------------------------------- accept a micro-concept group (pending or rejected)
create or replace function cms.cms_accept_discovery_group(p_group bigint, p_edited jsonb)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  g cms.cms_discovery_groups;
  e jsonb;
  t jsonb;
  base text;
  id text;
  v_origin text;
  restored boolean := false;
  own cms.cms_micro_concepts;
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
  if g.status not in ('pending', 'rejected') then
    raise exception 'Group % of % is already accepted as existing (%). Reject it first.', g.group_id, g.concept_id, g.result_micro_id;
  end if;

  e := cms.cms_discovery_apply_edits(g, p_edited);
  t := e -> 'text';
  if t ->> 'name' is null then raise exception 'A micro-concept needs a name.'; end if;
  if t ->> 'statement' is null then raise exception 'A micro-concept needs a statement.'; end if;
  if (t ->> 'type') is null or (t ->> 'type') not in ('base_skill', 'misconception', 'hidden_rule', 'question_pattern', 'shortcut', 'slip') then
    raise exception 'Unknown micro-concept type "%".', t ->> 'type';
  end if;
  -- a rejected group whose own micro-concept was retired by Reject gets it back
  if g.status = 'rejected' and g.result_micro_id is not null then
    select * into own from cms.cms_micro_concepts where micro_id = g.result_micro_id for update;
    restored := found and own.status = 'retired';
  end if;
  if t ->> 'type' = 'base_skill' then
    select micro_id into base from cms.cms_micro_concepts
     where concept_id = g.concept_id and type = 'base_skill' and status <> 'retired' and micro_id is distinct from g.result_micro_id limit 1;
    if base is not null then
      raise exception 'Concept % already has a base skill (%). Accept this group as existing (%), or change its type before accepting.', g.concept_id, base, base
        using errcode = '23505';
    end if;
  end if;

  v_origin := 'discovery ' || case g.source when 'both' then 'both' when 'claude_only' then 'claude' else 'gemini' end;
  if restored then
    id := own.micro_id;
    update cms.cms_micro_concepts set name = t ->> 'name', statement = t ->> 'statement', type = t ->> 'type', status = 'proposed', updated_at = now()
     where micro_id = id;
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('catalogue', 'cms_micro_concepts', id, 'restore', 'accepted again from discovery run ' || g.run_id,
              jsonb_build_object('status', jsonb_build_object('before', 'retired', 'after', 'proposed'),
                                 'before', jsonb_build_object('name', own.name, 'statement', own.statement, 'type', own.type),
                                 'after', jsonb_build_object('name', t ->> 'name', 'statement', t ->> 'statement', 'type', t ->> 'type'),
                                 'discovery', jsonb_build_object('run_id', g.run_id, 'group_pk', p_group, 'group_id', g.group_id, 'decision', 'accept_again',
                                                                 'edited', e -> 'diff')),
              uid, 'Sambit');
  else
    id := cms.cms_mint_micro_concept(left(g.concept_id || ' ' || (t ->> 'name'), 300), 'Sambit (discovery ' || g.run_id || ')');
    insert into cms.cms_micro_concepts (micro_id, concept_id, name, statement, type, failure_description, origin, status, ceiling_complexity, ceiling_reason, notes)
      values (id, g.concept_id, t ->> 'name', t ->> 'statement', t ->> 'type', nullif(btrim(g.chosen ->> 'failure'), ''), v_origin, 'proposed',
              case when g.chosen ->> 'ceiling' in ('Simple', 'Medium', 'Complex', 'Achiever') then g.chosen ->> 'ceiling' end,
              nullif(btrim(g.chosen ->> 'ceiling_reason'), ''),
              left('Discovery run ' || g.run_id || ', group ' || g.group_id
                   || case when jsonb_array_length(coalesce(g.chosen -> 'combines', '[]')) > 0
                           then '. Combines: ' || (select string_agg(x, '; ') from jsonb_array_elements_text(g.chosen -> 'combines') x) else '' end, 1000));
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('catalogue', 'cms_micro_concepts', id, 'create', 'accepted from discovery run ' || g.run_id,
              jsonb_build_object('after', jsonb_build_object('concept_id', g.concept_id, 'name', t ->> 'name', 'statement', t ->> 'statement', 'type', t ->> 'type',
                                                             'status', 'proposed', 'origin', v_origin),
                                 'discovery', jsonb_build_object('run_id', g.run_id, 'group_pk', p_group, 'group_id', g.group_id, 'source', g.source,
                                                                 'decision', case when g.status = 'rejected' then 'accept_after_reject' else 'accept' end,
                                                                 'edited', e -> 'diff')),
              uid, 'Sambit');
  end if;
  update cms.cms_discovery_groups
     set status = 'accepted', edited = case when e -> 'diff' = '{}' then edited else e -> 'diff' end, review_edits = nullif(e -> 'review_edits', 'null'::jsonb),
         decided_by = uid, decided_at = now(), result_micro_id = id
   where group_pk = p_group;
  return jsonb_build_object('group', p_group, 'changed', true, 'micro_id', id, 'status', 'accepted', 'restored', restored, 'edited', e -> 'diff');
end;
$$;

-- ---------------------------------------------------------------- accept as an existing micro-concept (pending or rejected)
create function cms.cms_accept_discovery_group_existing(p_group bigint, p_micro_id text, p_note text, p_statement text)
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
  v_stmt text := nullif(btrim(p_statement), '');
  replaced boolean := false;
begin
  if not cms.cms_is_admin(uid) then
    raise exception 'Only the CMS admin can review discovery groups.' using errcode = '42501';
  end if;
  select * into g from cms.cms_discovery_groups where group_pk = p_group for update;
  if not found then raise exception 'Discovery group % does not exist.', p_group; end if;
  if g.kind <> 'micro_concept' then raise exception 'Only micro-concept groups can be accepted as existing.'; end if;
  v_micro := coalesce(nullif(btrim(p_micro_id), ''), g.existing_match_micro_id);
  if v_micro is null then raise exception 'Say which existing micro-concept this group is.'; end if;
  if g.status = 'accepted_existing' and g.result_micro_id = v_micro and v_stmt is null then
    return jsonb_build_object('group', p_group, 'changed', false, 'micro_id', v_micro, 'status', g.status);
  end if;
  if g.status not in ('pending', 'rejected') then
    raise exception 'Group % of % is already decided (%). Reject it first.', g.group_id, g.concept_id, replace(g.status, '_', ' ');
  end if;
  select * into m from cms.cms_micro_concepts where micro_id = v_micro for update;
  if not found then raise exception 'Micro-concept % does not exist.', v_micro; end if;
  if m.concept_id <> g.concept_id then raise exception '% belongs to concept %, not %.', v_micro, m.concept_id, g.concept_id; end if;
  if m.status = 'retired' then raise exception '% is retired.', v_micro; end if;
  if v_stmt is not null and v_stmt is distinct from m.statement then
    update cms.cms_micro_concepts set statement = v_stmt, updated_at = now() where micro_id = v_micro;
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('catalogue', 'cms_micro_concepts', v_micro, 'edit_catalogue', coalesce(v_note, 'statement replaced by the merged one of discovery group ' || g.group_id),
              jsonb_build_object('statement', jsonb_build_object('before', m.statement, 'after', v_stmt),
                                 'discovery', jsonb_build_object('run_id', g.run_id, 'group_pk', p_group, 'group_id', g.group_id, 'decision', 'accept_existing_replace')),
              uid, 'Sambit');
    replaced := true;
  end if;
  update cms.cms_discovery_groups
     set status = 'accepted_existing', decided_by = uid, decided_at = now(), result_micro_id = v_micro, note = coalesce(v_note, note)
   where group_pk = p_group;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
    values ('catalogue', 'cms_discovery_groups', g.run_id || ' · ' || g.concept_id || ' · ' || g.group_id, 'edit_catalogue',
            coalesce(v_note, 'accepted as existing ' || v_micro),
            jsonb_build_object('status', jsonb_build_object('before', g.status, 'after', 'accepted_existing'), 'decision', 'accept_existing',
                               'micro_id', v_micro, 'suggested', g.existing_match_micro_id, 'group_pk', p_group, 'statement_replaced', replaced),
            uid, 'Sambit');
  return jsonb_build_object('group', p_group, 'changed', true, 'micro_id', v_micro, 'status', 'accepted_existing', 'statement_replaced', replaced);
end;
$$;
revoke execute on function cms.cms_accept_discovery_group_existing(bigint, text, text, text) from public;
grant execute on function cms.cms_accept_discovery_group_existing(bigint, text, text, text) to authenticated;

-- the 3-argument form (0072) = keep the existing text
create or replace function cms.cms_accept_discovery_group_existing(p_group bigint, p_micro_id text, p_note text)
  returns jsonb
  language sql
  security definer
  set search_path = ''
as $$
  select cms.cms_accept_discovery_group_existing(p_group, p_micro_id, p_note, null::text)
$$;

-- ---------------------------------------------------------------- reject (pending, accepted or accepted as existing)
create or replace function cms.cms_reject_discovery_group(p_group bigint, p_note text)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  g cms.cms_discovery_groups;
  v_note text := nullif(btrim(p_note), '');
  v_status text;
  retired text;
  s cms.cms_speed_traps;
begin
  if not cms.cms_is_admin(uid) then
    raise exception 'Only the CMS admin can review discovery groups.' using errcode = '42501';
  end if;
  select * into g from cms.cms_discovery_groups where group_pk = p_group for update;
  if not found then raise exception 'Discovery group % does not exist.', p_group; end if;
  if g.status = 'rejected' then
    return jsonb_build_object('group', p_group, 'changed', false, 'status', g.status);
  end if;
  if g.status = 'accepted' and g.kind = 'micro_concept' then
    select status into v_status from cms.cms_micro_concepts where micro_id = g.result_micro_id;
    if v_status is distinct from 'retired' then
      perform cms.cms_set_micro_concept_status(g.result_micro_id, 'retired',
                                               coalesce(v_note, 'discovery group ' || g.group_id || ' rejected after it was accepted'));
      retired := g.result_micro_id;
    end if;
  elsif g.status = 'accepted' and g.kind = 'speed_trap' then
    select * into s from cms.cms_speed_traps where spt_id = g.result_spt_id for update;
    if found and s.status <> 'retired' then
      update cms.cms_speed_traps set status = 'retired', updated_at = now() where spt_id = s.spt_id;
      insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
        values ('catalogue', 'cms_speed_traps', s.spt_id, 'retire', coalesce(v_note, 'discovery group ' || g.group_id || ' rejected after it was accepted'),
                jsonb_build_object('status', jsonb_build_object('before', s.status, 'after', 'retired'), 'group_pk', p_group), uid, 'Sambit');
      retired := s.spt_id;
    end if;
  end if;
  update cms.cms_discovery_groups
     set status = 'rejected', decided_by = uid, decided_at = now(), note = v_note,
         result_micro_id = case when g.status = 'accepted_existing' then null else result_micro_id end
   where group_pk = p_group;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
    values ('catalogue', 'cms_discovery_groups', g.run_id || ' · ' || g.concept_id || ' · ' || g.group_id, 'edit_catalogue', coalesce(v_note, 'rejected'),
            jsonb_build_object('status', jsonb_build_object('before', g.status, 'after', 'rejected'), 'decision', 'reject', 'kind', g.kind, 'group_pk', p_group,
                               'retired', retired, 'unlinked', case when g.status = 'accepted_existing' then g.result_micro_id end),
            uid, 'Sambit');
  return jsonb_build_object('group', p_group, 'changed', true, 'status', 'rejected', 'retired', retired);
end;
$$;

-- ---------------------------------------------------------------- accept a speed-trap group (pending or rejected)
create or replace function cms.cms_accept_trap_group(p_group bigint, p_edited jsonb)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  g cms.cms_discovery_groups;
  e jsonb;
  t jsonb;
  id text;
  link text;
  s cms.cms_speed_traps;
  restored boolean := false;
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
  if g.status not in ('pending', 'rejected') then raise exception 'Group % of % is already decided (%).', g.group_id, g.concept_id, replace(g.status, '_', ' '); end if;
  e := cms.cms_discovery_apply_edits(g, p_edited);
  t := e -> 'text';
  if t ->> 'scenario' is null or t ->> 'quick_way' is null or t ->> 'rule' is null then
    raise exception 'A speed trap needs a scenario, a quick way and a rule.';
  end if;
  if g.status = 'rejected' and g.result_spt_id is not null then
    select * into s from cms.cms_speed_traps where spt_id = g.result_spt_id for update;
    restored := found and s.status = 'retired';
  end if;
  if restored then
    id := s.spt_id;
    update cms.cms_speed_traps
       set scenario = t ->> 'scenario', clue = t ->> 'clue', lengthy_way = t ->> 'lengthy_way', quick_way = t ->> 'quick_way', holds_when = t ->> 'holds_when',
           example = t ->> 'example', rule = t ->> 'rule', status = 'proposed', updated_at = now()
     where spt_id = id;
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('catalogue', 'cms_speed_traps', id, 'restore', 'accepted again from discovery run ' || g.run_id,
              jsonb_build_object('status', jsonb_build_object('before', 'retired', 'after', 'proposed'), 'after', t - 'question',
                                 'discovery', jsonb_build_object('run_id', g.run_id, 'group_pk', p_group, 'group_id', g.group_id, 'decision', 'accept_again',
                                                                 'edited', e -> 'diff')),
              uid, 'Sambit');
  else
    -- the link is stored as given (never reviewed); a link to a retired micro-concept is dropped
    select micro_id into link from cms.cms_micro_concepts where micro_id = g.related_micro_id and status <> 'retired';
    id := cms.cms_mint_speed_trap(left(g.concept_id || ' ' || (t ->> 'scenario'), 300), 'Sambit (discovery ' || g.run_id || ')');
    insert into cms.cms_speed_traps (spt_id, concept_id, scenario, clue, lengthy_way, quick_way, holds_when, example, rule, status, origin, source,
                                     micro_id, link_strength, discovery_run_id, discovery_group)
      values (id, g.concept_id, t ->> 'scenario', t ->> 'clue', t ->> 'lengthy_way', t ->> 'quick_way', t ->> 'holds_when', t ->> 'example', t ->> 'rule',
              'proposed', 'discovery ' || case g.source when 'both' then 'both' when 'claude_only' then 'claude' else 'gemini' end, g.source,
              link, case when link is not null then g.link_strength end, g.run_id, g.group_id);
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('catalogue', 'cms_speed_traps', id, 'create', 'accepted from discovery run ' || g.run_id,
              jsonb_build_object('after', (t - 'question') || jsonb_build_object('concept_id', g.concept_id, 'status', 'proposed', 'micro_id', link,
                                                                   'link_strength', case when link is not null then g.link_strength end),
                                 'discovery', jsonb_build_object('run_id', g.run_id, 'group_pk', p_group, 'group_id', g.group_id, 'source', g.source,
                                                                 'decision', case when g.status = 'rejected' then 'accept_after_reject' else 'accept' end,
                                                                 'edited', e -> 'diff')),
              uid, 'Sambit');
  end if;
  update cms.cms_discovery_groups
     set status = 'accepted', edited = case when e -> 'diff' = '{}' then edited else e -> 'diff' end, review_edits = nullif(e -> 'review_edits', 'null'::jsonb),
         decided_by = uid, decided_at = now(), result_spt_id = id
   where group_pk = p_group;
  return jsonb_build_object('group', p_group, 'changed', true, 'spt_id', id, 'status', 'accepted', 'restored', restored, 'edited', e -> 'diff');
end;
$$;

-- ---------------------------------------------------------------- edit a group's record and question (NEW)
create function cms.cms_edit_discovery_group(p_group bigint, p_edits jsonb, p_note text)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  g cms.cms_discovery_groups;
  e jsonb;
  t jsonb;
  d jsonb;
  v_note text := nullif(btrim(p_note), '');
  m cms.cms_micro_concepts;
  s cms.cms_speed_traps;
  base text;
  row_keys text[];
  written text;
begin
  if not cms.cms_is_admin(uid) then
    raise exception 'Only the CMS admin can review discovery groups.' using errcode = '42501';
  end if;
  select * into g from cms.cms_discovery_groups where group_pk = p_group for update;
  if not found then raise exception 'Discovery group % does not exist.', p_group; end if;
  if g.status = 'rejected' then raise exception 'Group % of % is rejected: accept it first, then edit.', g.group_id, g.concept_id; end if;
  e := cms.cms_discovery_apply_edits(g, p_edits);
  d := e -> 'diff';
  t := e -> 'text';
  if d = '{}' then
    return jsonb_build_object('group', p_group, 'changed', false, 'status', g.status);
  end if;
  row_keys := case when g.kind = 'micro_concept' then array['name', 'type', 'statement']
                   else array['scenario', 'clue', 'lengthy_way', 'quick_way', 'holds_when', 'example', 'rule'] end;
  if g.status = 'accepted_existing' and d ?| array['name', 'type', 'statement'] then
    raise exception 'This group was accepted as existing (%): edit that micro-concept''s name, type or statement in Micro-concepts.', g.result_micro_id;
  end if;
  if g.kind = 'micro_concept' then
    if t ->> 'name' is null or t ->> 'statement' is null then raise exception 'A micro-concept needs a name and a statement.'; end if;
    if (t ->> 'type') is null or (t ->> 'type') not in ('base_skill', 'misconception', 'hidden_rule', 'question_pattern', 'shortcut', 'slip') then
      raise exception 'Unknown micro-concept type "%".', t ->> 'type';
    end if;
  elsif t ->> 'scenario' is null or t ->> 'quick_way' is null or t ->> 'rule' is null then
    raise exception 'A speed trap needs a scenario, a quick way and a rule.';
  end if;

  -- an accepted group: the row it created follows the edit
  if g.status = 'accepted' and g.kind = 'micro_concept' and d ?| row_keys then
    select * into m from cms.cms_micro_concepts where micro_id = g.result_micro_id for update;
    if m.status = 'retired' then raise exception '% is retired: it can''t be edited here.', m.micro_id; end if;
    if t ->> 'type' = 'base_skill' and m.type <> 'base_skill' then
      select micro_id into base from cms.cms_micro_concepts
       where concept_id = m.concept_id and type = 'base_skill' and status <> 'retired' and micro_id <> m.micro_id limit 1;
      if base is not null then raise exception 'Concept % already has a base skill (%).', m.concept_id, base using errcode = '23505'; end if;
    end if;
    update cms.cms_micro_concepts set name = t ->> 'name', type = t ->> 'type', statement = t ->> 'statement', updated_at = now()
     where micro_id = m.micro_id;
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('catalogue', 'cms_micro_concepts', m.micro_id, 'edit_catalogue', coalesce(v_note, 'edited from discovery group ' || g.group_id),
              (select coalesce(jsonb_object_agg(k, d -> k), '{}') from unnest(row_keys) k where d ? k)
                || jsonb_build_object('discovery', jsonb_build_object('run_id', g.run_id, 'group_pk', p_group, 'group_id', g.group_id)),
              uid, 'Sambit');
    written := m.micro_id;
  elsif g.status = 'accepted' and g.kind = 'speed_trap' and d ?| row_keys then
    select * into s from cms.cms_speed_traps where spt_id = g.result_spt_id for update;
    if s.status = 'retired' then raise exception '% is retired: it can''t be edited here.', s.spt_id; end if;
    update cms.cms_speed_traps
       set scenario = t ->> 'scenario', clue = t ->> 'clue', lengthy_way = t ->> 'lengthy_way', quick_way = t ->> 'quick_way',
           holds_when = t ->> 'holds_when', example = t ->> 'example', rule = t ->> 'rule', updated_at = now()
     where spt_id = s.spt_id;
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('catalogue', 'cms_speed_traps', s.spt_id, 'edit_catalogue', coalesce(v_note, 'edited from discovery group ' || g.group_id),
              (select coalesce(jsonb_object_agg(k, d -> k), '{}') from unnest(row_keys) k where d ? k)
                || jsonb_build_object('discovery', jsonb_build_object('run_id', g.run_id, 'group_pk', p_group, 'group_id', g.group_id)),
              uid, 'Sambit');
    written := s.spt_id;
  end if;

  update cms.cms_discovery_groups set review_edits = nullif(e -> 'review_edits', 'null'::jsonb) where group_pk = p_group;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
    values ('catalogue', 'cms_discovery_groups', g.run_id || ' · ' || g.concept_id || ' · ' || g.group_id, 'edit_catalogue', coalesce(v_note, 'edited'),
            jsonb_build_object('edits', d, 'status', g.status, 'kind', g.kind, 'group_pk', p_group, 'written_to', written), uid, 'Sambit');
  return jsonb_build_object('group', p_group, 'changed', true, 'status', g.status, 'edited', d, 'written_to', written);
end;
$$;
revoke execute on function cms.cms_edit_discovery_group(bigint, jsonb, text) from public;
grant execute on function cms.cms_edit_discovery_group(bigint, jsonb, text) to authenticated;

-- ---------------------------------------------------------------- view: every column kept, four added at the end
create or replace view cms.cms_discovery_concepts with (security_invoker = true) as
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
       coalesce(r.review_notes -> g.concept_id, '[]') as review_notes,
       count(*) filter (where g.kind = 'micro_concept' and jsonb_array_length(coalesce(g.dup_of, '[]')) > 0)::int as n_dup,
       count(*) filter (where g.kind = 'speed_trap' and jsonb_array_length(coalesce(g.dup_of, '[]')) > 0)::int as n_traps_dup,
       count(*) filter (where g.status in ('accepted', 'accepted_existing'))::int as n_accepted,
       count(*) filter (where g.status = 'rejected')::int as n_rejected,
       count(*) filter (where g.status <> 'rejected' and g.final is null)::int as n_no_record,
       count(*) filter (where g.status <> 'rejected' and (coalesce(btrim(g.final ->> 'note'), '') <> '' or coalesce(btrim(g.final ->> 'problem'), '') <> ''
                                                     or coalesce(btrim(g.question ->> 'problem'), '') <> ''))::int as n_problem
  from cms.cms_discovery_groups g
  join cms.cms_discovery_runs r on r.run_id = g.run_id
  join cms.cms_concepts c on c.concept_id = g.concept_id
 group by r.run_id, r.created_at, r.review_notes, g.concept_id, c.name, c.class;
