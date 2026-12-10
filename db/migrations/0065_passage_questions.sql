-- Passage model PR 1 (plan docs/plan-2026-12-10-q47-passage-model.md §2–§3, §6; approved by Sambit 10 Dec 2026): English
-- questions linked to a Reading passage. Schema cms only; adds only. No existing row changes (no question has a passage yet).
--
--  Columns    cms_questions.passage_id (English only; set when the question is made, never moved); on the version:
--             comprehension_level (literal · inferential · evaluative, P8) and passage_version_checked (the passage version
--             the question was last approved or re-checked against).
--  Link rule  (deferred to commit, so an import may link right after it writes) IT12 ⇔ a passage; a passage question has a
--             comprehension level, any other question none.
--  Approval   cms_english_blockers (re-created, 4 reasons appended): the passage is approved, not retired, has no newer
--             version open, and the question's Reading is not below the passage's reading level. Approving a passage
--             question records the passage version it was approved against.
--  Re-check   a new passage version approved → its approved questions leave cms_passage_ready_questions until "Still right"
--             (cms_passage_recheck, one or all, audited) or edited. View cms_passage_questions_to_recheck lists them.
--  Retire     cms_retire_passage: refused while an approved question uses the passage; its unapproved questions are retired
--             with it after a confirm. Guards (triggers): a passage with approved questions can't be retired by any path; a
--             question can't be restored while its passage is retired; a question's passage never changes.
--  Clone key  English: + '|' || passage ID for a passage question (cms_english_derived re-created; other rows unchanged).
--  Save       cms_save_english_question (re-created): takes comprehension_level; absent = kept; a new version copies it.
--             cms_english_state (re-created) adds comprehension_level (audit diff; a typo fix can't change it).
--  Ready      cms_passage_ready_questions: the only list of passage questions that may be shown or exported: approved,
--             production, live, passage approved and not retired, re-checked against the passage's approved version.
--
-- The four re-created bodies are their previous migration text with only the substitutions in tests/lib/passage-rederive.ts
-- (tests/passage.db.test.ts re-derives them).

-- ---------------------------------------------------------------- columns
alter table cms.cms_questions add column passage_id text references cms.cms_passages (passage_id);
alter table cms.cms_questions add constraint cms_questions_passage_english check (passage_id is null or subject = 'grammar');
create index cms_questions_passage on cms.cms_questions (passage_id) where passage_id is not null;
alter table cms.cms_question_versions
  add column comprehension_level text check (comprehension_level in ('literal', 'inferential', 'evaluative')),
  add column passage_version_checked int check (passage_version_checked >= 1);

-- ---------------------------------------------------------------- version trigger: English only; record the passage version on approval
create function cms.cms_version_passage()
  returns trigger
  language plpgsql
  set search_path = ''
as $$
declare
  subj text;
  pid text;
begin
  select q.subject, q.passage_id into subj, pid from cms.cms_questions q where q.question_id = new.question_id;
  if subj is distinct from 'grammar' and (new.comprehension_level is not null or new.passage_version_checked is not null) then
    raise exception 'v% of %: comprehension level and the checked passage version are English-only fields.', new.version_no, new.question_id;
  end if;
  if pid is not null and new.status = 'approved' and (tg_op = 'INSERT' or old.status is distinct from 'approved') then
    new.passage_version_checked := (select p.approved_version from cms.cms_passages p where p.passage_id = pid);
  end if;
  return new;
end;
$$;
revoke execute on function cms.cms_version_passage() from public;
create trigger cms_version_passage before insert or update on cms.cms_question_versions
  for each row execute function cms.cms_version_passage();

-- ---------------------------------------------------------------- the link rule, checked at commit
create function cms.cms_passage_link_check()
  returns trigger
  language plpgsql
  set search_path = ''
as $$
declare
  r record;
begin
  select q.question_id, q.subject, q.passage_id, v.item_type_id, v.comprehension_level into r
    from cms.cms_questions q join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version
   where q.question_id = new.question_id;
  if not found or r.subject <> 'grammar' then return null; end if;
  if r.item_type_id = 'IT12' and r.passage_id is null then
    raise exception 'Question %: an IT12 (passage-based) question needs its passage.', r.question_id;
  end if;
  if r.passage_id is not null and r.item_type_id is distinct from 'IT12' then
    raise exception 'Question % belongs to passage %, so its item type must be IT12 (passage-based).', r.question_id, r.passage_id;
  end if;
  if r.passage_id is not null and r.comprehension_level is null then
    raise exception 'Question % belongs to passage %: it needs its comprehension level (literal, inferential or evaluative).', r.question_id, r.passage_id;
  end if;
  if r.passage_id is null and r.comprehension_level is not null then
    raise exception 'Question % has no passage, so it has no comprehension level.', r.question_id;
  end if;
  return null;
end;
$$;
revoke execute on function cms.cms_passage_link_check() from public;
-- versions: only English rows with an item type or a comprehension level (Math and Science never fire it)
create constraint trigger cms_passage_link_check after insert or update on cms.cms_question_versions deferrable initially deferred
  for each row when (new.item_type_id is not null or new.comprehension_level is not null) execute function cms.cms_passage_link_check();
create constraint trigger cms_passage_link_check after insert or update of passage_id on cms.cms_questions deferrable initially deferred
  for each row when (new.passage_id is not null) execute function cms.cms_passage_link_check();

-- ---------------------------------------------------------------- guards on questions: the passage never moves; no restore onto a retired passage
create function cms.cms_question_passage_guard()
  returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  if new.passage_id is distinct from old.passage_id then
    if old.passage_id is not null then
      raise exception 'Question % belongs to passage %; a question''s passage never changes.', old.question_id, old.passage_id;
    end if;
    if old.approved_version is not null then
      raise exception 'Question % was approved without a passage; it can''t be given one (make a new question).', old.question_id;
    end if;
  end if;
  if old.retired_at is not null and new.retired_at is null and new.passage_id is not null
     and exists (select 1 from cms.cms_passages p where p.passage_id = new.passage_id and p.retired_at is not null) then
    raise exception 'Question % can''t be restored: its passage % is retired (restore the passage first).', new.question_id, new.passage_id;
  end if;
  return new;
end;
$$;
revoke execute on function cms.cms_question_passage_guard() from public;
create trigger cms_question_passage_guard before update of passage_id, retired_at on cms.cms_questions
  for each row execute function cms.cms_question_passage_guard();

-- ---------------------------------------------------------------- guard on passages: never retired under an approved question
create function cms.cms_passage_retire_guard()
  returns trigger
  language plpgsql
  set search_path = ''
as $$
declare
  ids text;
begin
  if old.retired_at is null and new.retired_at is not null then
    select string_agg(q.question_id, ', ' order by q.question_id) into ids from cms.cms_questions q
     where q.passage_id = new.passage_id and q.retired_at is null and q.approved_version is not null;
    if ids is not null then
      raise exception 'Passage % can''t be retired: approved questions use it (%). Retire those first.', new.passage_id, ids;
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function cms.cms_passage_retire_guard() from public;
create trigger cms_passage_retire_guard before update of retired_at on cms.cms_passages
  for each row execute function cms.cms_passage_retire_guard();

-- ---------------------------------------------------------------- re-created bodies (previous text + tests/lib/passage-rederive.ts)
create or replace function cms.cms_english_blockers(v cms.cms_question_versions)
  returns table (code text, message text, detail text)
  language sql
  stable
  set search_path = ''
as $$
  select x.code, x.message, x.detail from (
    select 1 as ord, 'english_level_missing' as code, 'its question level is not set (1 Simple · 2 Medium · 3 Complex · 4 Achiever · 5 Super Achiever)' as message, null::text as detail
     where v.question_level is null
    union all
    select 2, 'english_item_type_missing', 'its item type is not set', null where v.item_type_id is null
    union all
    select 3, 'english_item_type_retired', 'its item type ' || v.item_type_id || ' is retired', v.item_type_id
     where exists (select 1 from cms.cms_item_types t where t.item_type_id = v.item_type_id and t.status = 'retired')
    union all
    select 4, 'english_no_central_concept', 'it needs at least one concept tested at involvement 1.0 (central)', null
     where not exists (select 1 from cms.cms_version_concepts c where c.version_id = v.version_id and c.involvement = 1.0)
    union all
    select 5, 'english_solution1_empty', 'Solution 1 is empty (the rule + why the key wrong options are wrong)', null
     where not exists (select 1 from cms.cms_version_solutions s where s.version_id = v.version_id and s.slot = 1 and btrim(s.text) <> '')
    union all
    select 6, 'english_free_text_misconception', 'its misconception is free text; pick an item of a tested concept', null
     where btrim(coalesce(v.misconception_targeted, '')) <> ''
    union all
    select 7, 'english_misconception_not_tested', 'its misconception ' || v.misconception_id || ' is not an active item of a tested concept', v.misconception_id
     where v.misconception_id is not null and not exists (
       select 1 from cms.cms_misconceptions m join cms.cms_version_concepts c on c.concept_id = m.concept_id and c.version_id = v.version_id
        where m.misconception_id = v.misconception_id and m.status = 'active')
    union all
    select 8, 'english_wrong_option_item', 'a wrong option''s misconception is not an active item of a tested concept',
           (select string_agg(coalesce(w.misconception_id, '(none)'), ', ') from cms.cms_version_wrong_answers w where w.version_id = v.version_id and w.tag = 'misconception')
     where exists (select 1 from cms.cms_version_wrong_answers w where w.version_id = v.version_id and w.tag = 'misconception'
                     and (w.misconception_id is null or not exists (
                       select 1 from cms.cms_misconceptions m join cms.cms_version_concepts c on c.concept_id = m.concept_id and c.version_id = v.version_id
                        where m.misconception_id = w.misconception_id and m.status = 'active')))
    union all
    select 9, 'english_concept_error_not_tested', 'a wrong option tagged concept error must name one of its tested concepts', null
     where exists (select 1 from cms.cms_version_wrong_answers w where w.version_id = v.version_id and w.tag = 'concept_error'
                     and (w.target_concept_id is null or not exists (select 1 from cms.cms_version_concepts c where c.version_id = v.version_id and c.concept_id = w.target_concept_id)))
    union all
    select 10, 'english_words_missing', case v.format when 'Reorder-words' then 'a Reorder-words question needs its word tiles (2 or more)'
                                               else 'a Spot-the-error question needs the sentence''s words, the wrong word among them, and the correction' end, v.format
     where (v.format = 'Reorder-words' and coalesce(cardinality(v.word_tiles), 0) < 2)
        or (v.format = 'Spot-the-error' and (coalesce(cardinality(v.word_tiles), 0) < 2 or not (v.correct = any (v.word_tiles)) or btrim(coalesce(v.correction, '')) = ''))
    union all
    -- 0065 (passage model): a passage question needs its passage approved, current and not retired, and Reading ≥ the passage's
    select 11, 'english_passage_not_approved', 'its passage ' || p.passage_id || ' is not approved yet', p.passage_id
      from cms.cms_questions q join cms.cms_passages p on p.passage_id = q.passage_id
     where q.question_id = v.question_id and p.approved_version is null
    union all
    select 12, 'english_passage_retired', 'its passage ' || p.passage_id || ' is retired', p.passage_id
      from cms.cms_questions q join cms.cms_passages p on p.passage_id = q.passage_id
     where q.question_id = v.question_id and p.retired_at is not null
    union all
    select 13, 'english_passage_open_version', 'its passage ' || p.passage_id || ' has a newer version (v' || p.current_version || ') open; approve or withdraw it first', p.passage_id
      from cms.cms_questions q join cms.cms_passages p on p.passage_id = q.passage_id
      join cms.cms_passage_versions pv on pv.passage_id = p.passage_id and pv.version_no = p.current_version
     where q.question_id = v.question_id and p.approved_version is not null and p.current_version > p.approved_version and pv.status in ('draft', 'in_review')
    union all
    select 14, 'english_reading_below_passage', 'its Reading (' || coalesce(v.reading::text, 'not set') || ') is lower than its passage''s reading level (' || pv.reading_level || ')', p.passage_id
      from cms.cms_questions q join cms.cms_passages p on p.passage_id = q.passage_id
      join cms.cms_passage_versions pv on pv.passage_id = p.passage_id and pv.version_no = p.approved_version
     where q.question_id = v.question_id and pv.reading_level is not null and coalesce(v.reading, 0) < pv.reading_level
  ) x order by x.ord;
$$;

create or replace function cms.cms_english_state(p_version_id bigint)
  returns jsonb
  language sql
  stable
  set search_path = ''
as $$
  select jsonb_build_object(
    'topic_id', v.topic_id, 'level', q.level, 'setting_id', q.setting_id, 'text', v.text, 'format', v.format, 'correct', v.correct,
    'accepted', to_jsonb(v.accepted), 'word_tiles', to_jsonb(v.word_tiles), 'correction', v.correction,
    'question_level', v.question_level, 'item_type_id', v.item_type_id, 'reading', v.reading, 'steps', v.steps, 'inhibition', v.inhibition,
    'visual', v.visual, 'irrelevant_info', v.has_irrelevant_info, 'is_pure_fact', v.is_pure_fact, 'hidden_idea', v.has_hidden_idea,
    'setting_familiarity', v.setting_familiarity, 'word_set_id', v.word_set_id, 'regional_item_rule', v.regional_item_rule,
    'misconception_id', v.misconception_id, 'duration_s', v.duration_s, 'figure_description', v.figure_description, 'image_status', v.image_status,
    'author_notes', v.author_notes, 'comprehension_level', v.comprehension_level,
    'options', coalesce((select jsonb_agg(jsonb_build_object('position', o.position, 'text', o.text, 'correct', o.is_correct) order by o.position)
                           from cms.cms_version_options o where o.version_id = v.version_id and o.part_label = ''), '[]'),
    'concepts', coalesce((select jsonb_agg(jsonb_build_object('concept_id', c.concept_id, 'involvement', c.involvement) order by c.involvement desc, c.concept_id)
                            from cms.cms_version_concepts c where c.version_id = v.version_id), '[]'),
    'wrong', coalesce((select jsonb_agg(jsonb_build_object('position', w.option_position, 'value', w.value, 'tag', w.tag, 'misconception_id', w.misconception_id,
                                                           'target_concept_id', w.target_concept_id, 'why', w.why) order by w.option_position nulls last, w.value)
                         from cms.cms_version_wrong_answers w where w.version_id = v.version_id), '[]'),
    'hints', coalesce((select jsonb_agg(h.text order by h.level) from cms.cms_version_hints h where h.version_id = v.version_id), '[]'),
    'solution_1', (select s.text from cms.cms_version_solutions s where s.version_id = v.version_id and s.slot = 1))
    from cms.cms_question_versions v join cms.cms_questions q on q.question_id = v.question_id
   where v.version_id = p_version_id;
$$;

create or replace function cms.cms_save_english_question(p jsonb)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  mode text := p ->> 'mode';
  t cms.cms_topics;
  q cms.cms_questions;
  cur cms.cms_question_versions;
  qid text;
  vid bigint;
  vno int;
  keyno int;
  act text;
  fmt text := p ->> 'format';
  opts jsonb := coalesce(p -> 'options', '[]');
  nopt int;
  v_correct text;
  lvl int := (p ->> 'level')::int;
  central text;
  rule text;
  before jsonb;
  after jsonb;
  w jsonb;
  pos int;
  pic boolean := coalesce((p ->> 'picture_needed')::boolean, false);
begin
  if not cms.cms_is_admin(uid) then raise exception 'Only the CMS admin can save questions.' using errcode = '42501'; end if;
  -- a list sent as JSON null (e.g. no word tiles on an MCQ) is the same as an empty list
  p := p - coalesce((select array_agg(e.k) from jsonb_each(p) as e(k, v)
                      where jsonb_typeof(e.v) = 'null' and e.k in ('options', 'accepted', 'word_tiles', 'concepts', 'wrong', 'hints')), '{}');
  opts := coalesce(p -> 'options', '[]');
  if mode not in ('create', 'edit', 'typo_fix') then raise exception 'Unknown save mode "%".', coalesce(mode, 'null'); end if;

  if mode <> 'create' then
    select * into q from cms.cms_questions where question_id = p ->> 'question_id' for update;
    if not found then raise exception 'Question % does not exist.', p ->> 'question_id'; end if;
    if q.subject <> 'grammar' then raise exception 'Question % is not an English question.', q.question_id; end if;
    if q.retired_at is not null then raise exception 'Question % is retired; restore it before editing.', q.question_id; end if;
    if (p ->> 'base_version_no')::int is distinct from q.current_version then
      raise exception 'Question % changed since you opened it (it is now at v%). Reload and edit again.', q.question_id, q.current_version;
    end if;
    select * into cur from cms.cms_question_versions where question_id = q.question_id and version_no = q.current_version for update;
    before := cms.cms_english_state(cur.version_id);
  end if;

  -- ------------------------------------------------ typo fix: wording only, same version (logged)
  if mode = 'typo_fix' then
    if coalesce(btrim(p ->> 'text'), '') = '' then raise exception 'The question text is empty.'; end if;
    update cms.cms_question_versions set text = btrim(p ->> 'text'), edited_at = now() where version_id = cur.version_id;
    if p ? 'solution_1' and coalesce(btrim(p ->> 'solution_1'), '') <> '' then
      update cms.cms_version_solutions set text = btrim(p ->> 'solution_1') where version_id = cur.version_id and slot = 1;
    end if;
    update cms.cms_version_hints h set text = btrim(x.v)
      from jsonb_array_elements_text(coalesce(p -> 'hints', '[]')) with ordinality as x(v, n)
     where h.version_id = cur.version_id and h.level = x.n and btrim(x.v) <> '';
    update cms.cms_version_wrong_answers wa set why = nullif(btrim(x ->> 'why'), '')
      from jsonb_array_elements(coalesce(p -> 'wrong', '[]')) x
     where wa.version_id = cur.version_id and wa.option_position is not distinct from (x ->> 'position')::int and (x ->> 'position') is not null;
    after := cms.cms_english_state(cur.version_id);
    if cms.cms_english_structure_hash(after) is distinct from cms.cms_english_structure_hash(before) then
      raise exception 'A typo fix cannot change options, answers, format, concepts, tags, attributes, placement or image. Save it as an edit.';
    end if;
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('question_version', 'cms_question_versions', q.question_id || ' v' || cur.version_no, 'typo_fix', nullif(btrim(coalesce(p ->> 'reason', '')), ''),
              (select jsonb_object_agg(k, jsonb_build_object('before', before -> k, 'after', after -> k)) from jsonb_object_keys(after) k where before -> k is distinct from after -> k),
              uid, 'Sambit');
    return jsonb_build_object('question_id', q.question_id, 'version_no', cur.version_no, 'mode', 'typo_fix');
  end if;

  -- ------------------------------------------------ values (refused with a plain message)
  select * into t from cms.cms_topics where topic_id = coalesce(p ->> 'topic_id', q.topic_id);
  if not found then raise exception 'Topic % does not exist.', p ->> 'topic_id'; end if;
  if left(t.topic_id, 2) <> 'GT' then raise exception 'Topic % is not an English topic.', t.topic_id; end if;
  if t.status <> 'active' then raise exception 'Topic % is retired.', t.topic_id; end if;
  if lvl is null or lvl not between 1 and 6 then raise exception 'The level (the class the question is written for) must be 1–6.'; end if;
  if coalesce(btrim(p ->> 'text'), '') = '' then raise exception 'The question text is empty.'; end if;
  if fmt is null or fmt not in ('MCQ-4', 'MCQ-3', 'True/False', 'Typed-text', 'Typed-word', 'Typed-sentence', 'Reorder-words', 'Spot-the-error') then
    raise exception 'Format "%" is not an English format (MCQ-4, MCQ-3, True/False, Typed-text, Typed-word, Typed-sentence, Reorder-words, Spot-the-error).', coalesce(fmt, 'none');
  end if;
  nopt := jsonb_array_length(opts);
  if fmt in ('MCQ-4', 'MCQ-3', 'True/False') then
    if nopt <> (case fmt when 'MCQ-4' then 4 when 'MCQ-3' then 3 else 2 end) then
      raise exception '% needs % options, it has %.', fmt, case fmt when 'MCQ-4' then 4 when 'MCQ-3' then 3 else 2 end, nopt;
    end if;
    if exists (select 1 from jsonb_array_elements(opts) o where coalesce(btrim(o ->> 'text'), '') = '') then raise exception 'An option is empty.'; end if;
    if (select count(distinct lower(btrim(o ->> 'text'))) from jsonb_array_elements(opts) o) <> nopt then raise exception 'Two options are the same.'; end if;
    if (select count(*) from jsonb_array_elements(opts) o where coalesce((o ->> 'correct')::boolean, false)) <> 1 then raise exception 'Exactly one option must be correct.'; end if;
    v_correct := (select btrim(o ->> 'text') from jsonb_array_elements(opts) o where (o ->> 'correct')::boolean);
  else
    if nopt > 0 then raise exception 'A % question has no options.', fmt; end if;
    v_correct := nullif(btrim(coalesce(p ->> 'correct', '')), '');
    if v_correct is null then raise exception 'The correct answer is missing.'; end if;
  end if;
  if fmt = 'Reorder-words' and jsonb_array_length(coalesce(p -> 'word_tiles', '[]')) < 2 then raise exception 'A Reorder-words question needs 2 or more word tiles.'; end if;
  if fmt = 'Spot-the-error' then
    if jsonb_array_length(coalesce(p -> 'word_tiles', '[]')) < 2 then raise exception 'A Spot-the-error question needs the sentence''s words.'; end if;
    if not exists (select 1 from jsonb_array_elements_text(p -> 'word_tiles') x where x = v_correct) then raise exception 'The wrong word "%" must be one of the sentence''s words.', v_correct; end if;
    if coalesce(btrim(p ->> 'correction'), '') = '' then raise exception 'A Spot-the-error question needs the correction.'; end if;
  end if;
  if fmt not in ('Reorder-words', 'Spot-the-error') and jsonb_array_length(coalesce(p -> 'word_tiles', '[]')) > 0 then raise exception 'Word tiles are only for Reorder-words and Spot-the-error.'; end if;
  if (p ->> 'item_type_id') is not null and not exists (select 1 from cms.cms_item_types it where it.item_type_id = p ->> 'item_type_id' and it.status = 'active') then
    raise exception 'Item type % is not an active item type.', p ->> 'item_type_id';
  end if;
  -- 0065 (passage model): comprehension level of a passage question; absent = kept (a new version copies it)
  if nullif(p ->> 'comprehension_level', '') is not null and p ->> 'comprehension_level' not in ('literal', 'inferential', 'evaluative') then
    raise exception 'Comprehension level is literal, inferential or evaluative.';
  end if;
  if (p ->> 'setting_id') is not null and not exists (select 1 from cms.cms_settings s where s.setting_id = p ->> 'setting_id' and s.status <> 'retired') then
    raise exception 'Setting % is not in the CMS (or it is retired).', p ->> 'setting_id';
  end if;
  -- concepts: Grammar concepts, not retired, each once, involvement 1.0 / 0.5 / 0.2, at least one 1.0
  if exists (select 1 from jsonb_array_elements(coalesce(p -> 'concepts', '[]')) c
              where not exists (select 1 from cms.cms_concepts k where k.concept_id = c ->> 'concept_id' and k.subject = 'grammar' and k.status <> 'retired')) then
    raise exception 'A concept tested is not a Grammar concept in the CMS (or it is retired): %.',
      (select string_agg(c ->> 'concept_id', ', ') from jsonb_array_elements(p -> 'concepts') c
        where not exists (select 1 from cms.cms_concepts k where k.concept_id = c ->> 'concept_id' and k.subject = 'grammar' and k.status <> 'retired'));
  end if;
  if (select count(distinct c ->> 'concept_id') from jsonb_array_elements(coalesce(p -> 'concepts', '[]')) c) <> jsonb_array_length(coalesce(p -> 'concepts', '[]')) then
    raise exception 'A concept is tested twice.';
  end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p -> 'concepts', '[]')) c where (c ->> 'involvement')::numeric not in (1.0, 0.5, 0.2)) then
    raise exception 'Involvement is 1.0 (central), 0.5 or 0.2.';
  end if;
  if jsonb_array_length(coalesce(p -> 'concepts', '[]')) > 0 and not exists (select 1 from jsonb_array_elements(p -> 'concepts') c where (c ->> 'involvement')::numeric = 1.0) then
    raise exception 'At least one concept must be tested at involvement 1.0 (central).';
  end if;
  select c ->> 'concept_id' into central from jsonb_array_elements(coalesce(p -> 'concepts', '[]')) c where (c ->> 'involvement')::numeric = 1.0 order by c ->> 'concept_id' limit 1;
  -- the misconception targeted and the wrong options' items: items of a tested concept (never free text)
  if (p ->> 'misconception_id') is not null and not exists (
       select 1 from cms.cms_misconceptions m join jsonb_array_elements(coalesce(p -> 'concepts', '[]')) c on (c ->> 'concept_id' = m.concept_id)
        where m.misconception_id = p ->> 'misconception_id' and m.status <> 'retired') then
    raise exception 'The misconception % must be an item of a tested concept.', p ->> 'misconception_id';
  end if;
  for w in select * from jsonb_array_elements(coalesce(p -> 'wrong', '[]')) loop
    if coalesce(w ->> 'tag', '') not in ('misconception', 'concept_error', 'shortcut', 'partial', 'lost_step', 'used_irrelevant', 'misread', 'unit_slip', 'implausible', 'l1_interference') then
      raise exception 'Wrong-option tag "%" is not one of the 10 tags.', coalesce(w ->> 'tag', 'none');
    end if;
    pos := (w ->> 'position')::int;
    if pos is not null and (pos < 1 or pos > nopt) then raise exception 'Option % does not exist.', pos; end if;
    if pos is not null and coalesce(((opts -> (pos - 1)) ->> 'correct')::boolean, false) then raise exception 'Option % is the correct answer; only wrong options are tagged.', pos; end if;
    if pos is null and coalesce(btrim(w ->> 'value'), '') = '' then raise exception 'A tagged wrong answer needs an option position or a value.'; end if;
    if w ->> 'tag' = 'misconception' and not exists (
         select 1 from cms.cms_misconceptions m join jsonb_array_elements(coalesce(p -> 'concepts', '[]')) c on (c ->> 'concept_id' = m.concept_id)
          where m.misconception_id = w ->> 'misconception_id' and m.status <> 'retired') then
      raise exception 'A wrong option''s misconception (%) must be an item of a tested concept.', coalesce(w ->> 'misconception_id', 'none');
    end if;
    if w ->> 'tag' = 'concept_error' and coalesce(w ->> 'target_concept_id', central) is not null
       and not exists (select 1 from jsonb_array_elements(coalesce(p -> 'concepts', '[]')) c where c ->> 'concept_id' = coalesce(w ->> 'target_concept_id', central)) then
      raise exception 'A concept error must name one of the tested concepts (%).', w ->> 'target_concept_id';
    end if;
  end loop;
  if jsonb_array_length(coalesce(p -> 'hints', '[]')) > 3 then raise exception 'At most 3 hints.'; end if;
  if pic and coalesce(btrim(p ->> 'figure_description'), '') = '' then raise exception 'A picture is needed, so the figure description is required.'; end if;
  -- the regional item rule: as given; absent = copied from a flagged central concept (editable afterwards)
  rule := case when p ? 'regional_item_rule' then nullif(p ->> 'regional_item_rule', '')
               else (select k.regional_item_rule from cms.cms_concepts k join jsonb_array_elements(coalesce(p -> 'concepts', '[]')) c on (c ->> 'concept_id' = k.concept_id)
                      where (c ->> 'involvement')::numeric = 1.0 and k.regional_flag order by k.concept_id limit 1) end;

  -- ------------------------------------------------ write
  if mode = 'create' then
    perform pg_advisory_xact_lock(hashtext('cms_file_key:' || t.chapter_id));
    select coalesce(max(substring(file_key from '-([0-9]+)$')::int), 5000) + 1 into keyno
      from cms.cms_questions where chapter_id = t.chapter_id and substring(file_key from '-([0-9]+)$')::int between 5001 and 9999;
    if keyno > 9999 then raise exception 'Chapter % has used all CMS question keys.', t.chapter_id; end if;
    qid := cms.cms_mint('GQ');
    insert into cms.cms_questions (question_id, bank, subject, file_key, chapter_id, topic_id, class, level, setting_id, locale, current_version)
      values (qid, 'production', 'grammar', t.chapter_id || '-' || keyno, t.chapter_id, t.topic_id, t.class, lvl, nullif(p ->> 'setting_id', ''), 'IN', 1);
    vno := 1; act := 'create';
    insert into cms.cms_question_versions (question_id, version_no, status, topic_id, text, format, correct, accepted, created_from, attributes_pending, originality_pending, content_hash)
      values (qid, 1, 'in_review', t.topic_id, btrim(p ->> 'text'), fmt, v_correct, '{}', 'manual', true, true, repeat('0', 64))
      returning version_id into vid;
  else
    qid := q.question_id;
    if cur.status in ('draft', 'in_review') then
      vid := cur.version_id; vno := cur.version_no; act := 'edit_draft';
      delete from cms.cms_version_options where version_id = vid;
      delete from cms.cms_version_wrong_answers where version_id = vid;
      delete from cms.cms_version_concepts where version_id = vid;
      delete from cms.cms_version_solutions where version_id = vid;
      delete from cms.cms_version_hints where version_id = vid;
    else
      if exists (select 1 from cms.cms_question_versions where question_id = qid and status in ('draft', 'in_review')) then
        raise exception 'Question % already has an open version. Finish, withdraw or reject it first.', qid;
      end if;
      vno := q.current_version + 1; act := 'new_version';
      insert into cms.cms_question_versions (question_id, version_no, status, topic_id, text, format, correct, accepted, created_from, attributes_pending, content_hash)
        values (qid, vno, 'draft', t.topic_id, btrim(p ->> 'text'), fmt, v_correct, '{}', 'edit', true, repeat('0', 64))
        returning version_id into vid;
    end if;
    update cms.cms_questions set topic_id = t.topic_id, level = lvl, setting_id = nullif(p ->> 'setting_id', ''), current_version = vno where question_id = qid;
  end if;
  update cms.cms_question_versions set
    topic_id = t.topic_id, text = btrim(p ->> 'text'), format = fmt, correct = v_correct,
    accepted = array(select btrim(a) from jsonb_array_elements_text(coalesce(p -> 'accepted', '[]')) a where btrim(a) <> ''),
    word_tiles = case when fmt in ('Reorder-words', 'Spot-the-error') then array(select x from jsonb_array_elements_text(p -> 'word_tiles') x) end,
    correction = case when fmt = 'Spot-the-error' then btrim(p ->> 'correction') end,
    question_level = (p ->> 'question_level')::smallint, item_type_id = nullif(p ->> 'item_type_id', ''),
    reading = (p ->> 'reading')::int, steps = (p ->> 'steps')::int, inhibition = (p ->> 'inhibition')::int, visual = (p ->> 'visual')::int,
    has_irrelevant_info = (p ->> 'irrelevant_info')::boolean, is_pure_fact = (p ->> 'is_pure_fact')::boolean, has_hidden_idea = (p ->> 'hidden_idea')::boolean,
    setting_familiarity = nullif(p ->> 'setting_familiarity', ''), word_set_id = nullif(btrim(coalesce(p ->> 'word_set_id', '')), ''),
    regional_item_rule = rule, misconception_id = nullif(p ->> 'misconception_id', ''), misconception_targeted = null,
    duration_s = (p ->> 'duration_s')::int, figure_description = nullif(btrim(coalesce(p ->> 'figure_description', '')), ''),
    image_status = case when pic and image_status is null then 'needs_image' when not pic and image_status = 'needs_image' then null else image_status end,
    author_notes = nullif(btrim(coalesce(p ->> 'author_notes', '')), ''),
    comprehension_level = case when p ? 'comprehension_level' then nullif(p ->> 'comprehension_level', '')
                               when act = 'new_version' then cur.comprehension_level else comprehension_level end,
    -- the trigger clears it once every driver is set (and keeps it pending otherwise)
    attributes_pending = true, edited_at = case when act = 'create' then null else now() end
   where version_id = vid;
  insert into cms.cms_version_options (version_id, part_label, position, text, is_correct)
    select vid, '', o.n, btrim(o.v ->> 'text'), coalesce((o.v ->> 'correct')::boolean, false) from jsonb_array_elements(opts) with ordinality as o(v, n);
  insert into cms.cms_version_concepts (version_id, part_label, concept_id, involvement)
    select vid, '', c ->> 'concept_id', (c ->> 'involvement')::numeric from jsonb_array_elements(coalesce(p -> 'concepts', '[]')) c;
  insert into cms.cms_version_wrong_answers (version_id, part_label, value, option_position, tag, misconception_id, target_concept_id, why)
    select vid, '', coalesce(btrim((opts -> ((x ->> 'position')::int - 1)) ->> 'text'), btrim(x ->> 'value')), (x ->> 'position')::int, x ->> 'tag',
           case when x ->> 'tag' = 'misconception' then x ->> 'misconception_id' end,
           case when x ->> 'tag' = 'concept_error' then coalesce(x ->> 'target_concept_id', central) end, nullif(btrim(coalesce(x ->> 'why', '')), '')
      from jsonb_array_elements(coalesce(p -> 'wrong', '[]')) x;
  if coalesce(btrim(p ->> 'solution_1'), '') <> '' then insert into cms.cms_version_solutions (version_id, slot, text) values (vid, 1, btrim(p ->> 'solution_1')); end if;
  insert into cms.cms_version_hints (version_id, level, text)
    select vid, h.n, btrim(h.v) from jsonb_array_elements_text(coalesce(p -> 'hints', '[]')) with ordinality as h(v, n) where btrim(h.v) <> '';
  after := cms.cms_english_state(vid);
  update cms.cms_question_versions set content_hash = cms.cms_english_structure_hash(after) where version_id = vid;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
    values ('question_version', 'cms_question_versions', qid || ' v' || vno, act,
            coalesce(nullif(btrim(coalesce(p ->> 'reason', '')), ''), case act when 'create' then 'added by hand' end),
            case when act = 'create' then jsonb_build_object('status', jsonb_build_object('before', null, 'after', 'in_review'), 'origin', 'manual',
                                                             'flags', jsonb_build_array('attributes_pending', 'originality_pending'))
                 else (select jsonb_object_agg(k, jsonb_build_object('before', before -> k, 'after', after -> k)) from jsonb_object_keys(after) k where before -> k is distinct from after -> k) end,
            uid, 'Sambit');
  return jsonb_build_object('question_id', qid, 'version_no', vno, 'mode', act,
                            'attributes_pending', (select v.attributes_pending from cms.cms_question_versions v where v.version_id = vid));
end;
$$;

create or replace view cms.cms_english_derived with (security_invoker = true) as
select v.version_id, v.question_id, v.version_no,
       mk.n as markers, mk.list as marker_list,
       sb.band as steps_band,
       case when v.reading is null and sb.band is null then null else greatest(coalesce(v.reading, 0), coalesce(sb.band, 0)) end as load,
       case when v.reading is null and sb.band is null then null
            when v.reading is not null and v.reading >= coalesce(sb.band, 0) then 'reading' else 'multi_step' end as load_driver,
       case when exists (select 1 from cms.cms_version_wrong_answers w where w.version_id = v.version_id and w.tag = 'misconception') then 2
            when exists (select 1 from cms.cms_version_wrong_answers w where w.version_id = v.version_id and w.tag = 'shortcut') then 1 else 0 end as trap_level,
       null::text as primary_row_id,
       -- 0061 (Q47): primary (central) concept + question level + item type, e.g. GT0085-C02|L4|IT1 (no setting)
       case when v.item_type_id is null or cc.ids is null or v.question_level is null then null::text
            -- 0065 (passage model): a passage question adds its passage, e.g. GT0198-C01|L2|IT12|PSG-0007
            else cc.ids || '|L' || v.question_level || '|' || v.item_type_id || coalesce('|' || q.passage_id, '') end as clone_key,
       cc.ids as central_concepts, v.item_type_id
  from cms.cms_question_versions v
  join cms.cms_questions q on q.question_id = v.question_id and q.subject = 'grammar'
  left join lateral (select string_agg(c.concept_id, '+' order by c.concept_id) as ids from cms.cms_version_concepts c
                      where c.version_id = v.version_id and c.involvement = 1.0) cc on true
  left join lateral (
    select (b ->> 'band')::int as band
      from cms.cms_config c, jsonb_array_elements(c.value) b
     where c.key = 'science_steps_bands' and v.steps >= (b ->> 'min')::int and (b ->> 'max' is null or v.steps <= (b ->> 'max')::int)
     limit 1) sb on true
  cross join lateral (
    select count(*)::int as n, coalesce(array_agg(m.label order by m.ord), '{}') as list
      from (values (1, '2+ concepts tested', (select count(*) from cms.cms_version_concepts c where c.version_id = v.version_id) >= 2),
                   (2, 'Steps ≥ 3', coalesce(v.steps >= 3, false)),
                   (3, 'Inhibition 3', coalesce(v.inhibition = 3, false)),
                   (4, 'Hidden idea', coalesce(v.has_hidden_idea, false)),
                   (5, 'Rare setting', coalesce(v.setting_familiarity = 'Rare', false))) as m(ord, label, hit)
     where m.hit) mk;

-- ---------------------------------------------------------------- the ready list: the only way passage questions are shown or exported
create view cms.cms_passage_ready_questions with (security_invoker = true) as
select q.question_id, q.approved_version as version_no, av.version_id, q.passage_id, p.approved_version as passage_version_no,
       pv.version_id as passage_version_id, pv.passage_type, pv.title as passage_title, pv.text as passage_text, pv.data_blocks,
       pv.image_path as passage_image_path, pv.word_count, av.comprehension_level, q.class, q.level, q.topic_id, q.locale
  from cms.cms_questions q
  join cms.cms_question_versions av on av.question_id = q.question_id and av.version_no = q.approved_version and av.status = 'approved'
  join cms.cms_passages p on p.passage_id = q.passage_id and p.retired_at is null
  join cms.cms_passage_versions pv on pv.passage_id = p.passage_id and pv.version_no = p.approved_version and pv.status = 'approved'
 where q.bank = 'production' and q.retired_at is null and av.passage_version_checked = p.approved_version;
grant select on cms.cms_passage_ready_questions to authenticated;

-- approved passage questions not re-checked against their passage's approved version
create view cms.cms_passage_questions_to_recheck with (security_invoker = true) as
select q.question_id, q.approved_version as version_no, q.passage_id, av.passage_version_checked, p.approved_version as passage_version_no
  from cms.cms_questions q
  join cms.cms_question_versions av on av.question_id = q.question_id and av.version_no = q.approved_version
  join cms.cms_passages p on p.passage_id = q.passage_id and p.retired_at is null and p.approved_version is not null
 where q.retired_at is null and av.passage_version_checked is distinct from p.approved_version;
grant select on cms.cms_passage_questions_to_recheck to authenticated;

-- ---------------------------------------------------------------- "Still right": re-check approved questions after a new passage version
-- p = { passage_id, question_ids? (absent = all of the passage's questions to re-check), reason? }
create function cms.cms_passage_recheck(p jsonb)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  ps cms.cms_passages;
  x record;
  want text[] := case when jsonb_typeof(p -> 'question_ids') = 'array' then array(select jsonb_array_elements_text(p -> 'question_ids')) end;
  done text[] := '{}';
  why text := coalesce(nullif(btrim(coalesce(p ->> 'reason', '')), ''), 'still right after the passage changed');
begin
  if not cms.cms_is_admin(uid) then raise exception 'Only the CMS admin can re-check passage questions.' using errcode = '42501'; end if;
  select * into ps from cms.cms_passages where passage_id = p ->> 'passage_id' for update;
  if not found then raise exception 'Passage % does not exist.', p ->> 'passage_id'; end if;
  if ps.approved_version is null then raise exception 'Passage % has no approved version to check against.', ps.passage_id; end if;
  if want is not null and exists (select 1 from unnest(want) w where not exists (
       select 1 from cms.cms_questions q where q.question_id = w and q.passage_id = ps.passage_id)) then
    raise exception 'Not a question of passage %: %.', ps.passage_id,
      (select string_agg(w, ', ') from unnest(want) w where not exists (select 1 from cms.cms_questions q where q.question_id = w and q.passage_id = ps.passage_id));
  end if;
  for x in select r.question_id, r.version_no, r.passage_version_checked from cms.cms_passage_questions_to_recheck r
            where r.passage_id = ps.passage_id and (want is null or r.question_id = any (want)) order by r.question_id loop
    update cms.cms_question_versions set passage_version_checked = ps.approved_version where question_id = x.question_id and version_no = x.version_no;
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('question_version', 'cms_question_versions', x.question_id || ' v' || x.version_no, 'passage_recheck', why,
              jsonb_build_object('passage_id', ps.passage_id, 'passage_version_checked', jsonb_build_object('before', x.passage_version_checked, 'after', ps.approved_version)),
              uid, 'Sambit');
    done := done || x.question_id;
  end loop;
  return jsonb_build_object('passage_id', ps.passage_id, 'passage_version_no', ps.approved_version, 'rechecked', to_jsonb(done));
end;
$$;
revoke execute on function cms.cms_passage_recheck(jsonb) from public;
grant execute on function cms.cms_passage_recheck(jsonb) to authenticated;

-- ---------------------------------------------------------------- retire / restore a passage (admin, audited)
-- p = { passage_id, retire: true | false, reason, confirm? (true: retire its unapproved questions with it) }
create function cms.cms_retire_passage(p jsonb)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  ps cms.cms_passages;
  ret boolean := coalesce((p ->> 'retire')::boolean, true);
  why text := nullif(btrim(coalesce(p ->> 'reason', '')), '');
  ids text;
  qs text[] := '{}';
  x record;
begin
  if not cms.cms_is_admin(uid) then raise exception 'Only the CMS admin can retire passages.' using errcode = '42501'; end if;
  if why is null then raise exception 'Retiring or restoring a passage needs a reason.'; end if;
  select * into ps from cms.cms_passages where passage_id = p ->> 'passage_id' for update;
  if not found then raise exception 'Passage % does not exist.', p ->> 'passage_id'; end if;
  if ret then
    if ps.retired_at is not null then raise exception 'Passage % is already retired.', ps.passage_id; end if;
    select string_agg(q.question_id, ', ' order by q.question_id) into ids from cms.cms_questions q
     where q.passage_id = ps.passage_id and q.retired_at is null and q.approved_version is not null;
    if ids is not null then raise exception 'Passage % can''t be retired: approved questions use it (%). Retire those first.', ps.passage_id, ids; end if;
    select string_agg(q.question_id, ', ' order by q.question_id) into ids from cms.cms_questions q where q.passage_id = ps.passage_id and q.retired_at is null;
    if ids is not null and not coalesce((p ->> 'confirm')::boolean, false) then
      raise exception 'Passage % has questions that are not approved (%); they are retired with it. Confirm to go on.', ps.passage_id, ids;
    end if;
    for x in select q.question_id from cms.cms_questions q where q.passage_id = ps.passage_id and q.retired_at is null order by 1 for update loop
      update cms.cms_questions set retired_at = now() where question_id = x.question_id;
      insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
        values ('question_version', 'cms_questions', x.question_id, 'retire', 'retired with its passage ' || ps.passage_id || ': ' || why,
                jsonb_build_object('retired_at', jsonb_build_object('before', null, 'after', 'now'), 'passage_id', ps.passage_id), uid, 'Sambit');
      qs := qs || x.question_id;
    end loop;
    update cms.cms_passages set retired_at = now() where passage_id = ps.passage_id;
  else
    if ps.retired_at is null then raise exception 'Passage % is not retired.', ps.passage_id; end if;
    update cms.cms_passages set retired_at = null where passage_id = ps.passage_id;   -- its questions stay retired
  end if;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
    values ('passage', 'cms_passages', ps.passage_id, case when ret then 'retire' else 'restore' end, why,
            jsonb_build_object('retired_at', jsonb_build_object('before', ps.retired_at, 'after', case when ret then 'now' end), 'questions_retired', to_jsonb(qs)), uid, 'Sambit');
  return jsonb_build_object('passage_id', ps.passage_id, 'retired', ret, 'questions_retired', to_jsonb(qs));
end;
$$;
revoke execute on function cms.cms_retire_passage(jsonb) from public;
grant execute on function cms.cms_retire_passage(jsonb) to authenticated;
