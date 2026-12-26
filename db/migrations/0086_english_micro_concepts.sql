-- English micro-concepts + passage support (Sambit's unattended brief, 25–26 Dec 2026; read-only check
-- CMS-reports/english-load-check-2026-12-25.md). Schema cms only. Adds only: CHECKs made wider, two nullable / defaulted
-- columns, one helper function, one deferred English-only link rule, and re-created bodies. No existing row changes
-- (real has 0 passages, 310 micro-concepts all Math, 1,483 links all Math with at most 1 secondary each, checked 25 Dec).
--
--  1 Types      cms_micro_concepts.type + rule, exception, usage (English: Base → base_skill, Rule, Exception, Usage,
--               Misconception → misconception). The Math types are kept; the discovery / mapping functions stay Math-only.
--  2 Links      cms_question_micro_concepts.role + additional; confidence + low (the English run's mappings carry "low").
--               English rule (deferred to commit, English questions only): a question with any link has exactly 1 primary,
--               at most 1 secondary and any number of additional. Math / Science questions: unchanged (at most 1 primary,
--               the existing index).
--  3 Options    English: options are compared by their exact text (case and punctuation count), so "isn't" / "is'nt" /
--               "isnt" and options that differ only in an apostrophe, hyphen or capital are accepted.
--               cms_gen_write_item_english and cms_save_english_question re-created; the Math, Science and generic checks
--               are not touched.
--  4 Pictures   no change needed: the English writer already stores figure_needed → image_status needs_image ("Image
--               needed") and the figure description, and gen:import attaches each structured brief (shown, style,
--               must_not_show, layout row4 / grid2x2 / single, labels A–D for option pictures) through cms_gen_set_briefs,
--               which is subject-free. The existing approval blockers (picture pending) apply to English as they are.
--  5 Passages   cms_passages.extra_classes: the other classes a passage serves (each class has its own questions; a
--               question's class for its set is its level, as the passage import already compares).
--               cms_questions.passage_position: the question's reading order inside its class's set (1, 2, …), set at
--               import in pack order. No stored batch: the engine picks 3–5 questions per passage at test time.
--               cms_gen_import_passage re-created (extra classes, position, per-class minimum); the three passage views
--               get the new column appended.
--  6 Levels     English micro-concepts and links never feed the class levels (Math-book based): the two touch triggers
--               skip non-Math rows (the calculation already reads Math concepts only, cms_micro_level_universe).
--
-- The re-created bodies are their previous migration text with only the substitutions in tests/lib/english-micro-rederive.ts
-- (tests/english-micro.test.ts re-derives them).

-- ---------------------------------------------------------------- 1 micro-concept types
alter table cms.cms_micro_concepts drop constraint cms_micro_concepts_type_check;
alter table cms.cms_micro_concepts add constraint cms_micro_concepts_type_check
  check (type in ('base_skill', 'misconception', 'hidden_rule', 'question_pattern', 'shortcut', 'slip', 'rule', 'exception', 'usage'));

-- ---------------------------------------------------------------- 2 link roles, confidence, the English link rule
alter table cms.cms_question_micro_concepts drop constraint cms_question_micro_concepts_role_check;
alter table cms.cms_question_micro_concepts add constraint cms_question_micro_concepts_role_check check (role in ('primary', 'secondary', 'additional'));
alter table cms.cms_question_micro_concepts drop constraint cms_question_micro_concepts_confidence_check;
alter table cms.cms_question_micro_concepts add constraint cms_question_micro_concepts_confidence_check check (confidence in ('high', 'medium', 'low'));

-- English questions only: exactly 1 primary (when the question has any link), at most 1 secondary, any number of additional.
-- Deferred to commit, so an import may write a question's links in any order.
create function cms.cms_english_micro_link_check()
  returns trigger
  language plpgsql
  set search_path = ''
as $$
declare
  qid text := case when tg_op = 'DELETE' then old.question_id else new.question_id end;
  n_links int; n_primary int; n_secondary int;
begin
  if not exists (select 1 from cms.cms_questions q where q.question_id = qid and q.subject = 'grammar') then return null; end if;
  select count(*)::int, count(*) filter (where role = 'primary')::int, count(*) filter (where role = 'secondary')::int
    into n_links, n_primary, n_secondary
    from cms.cms_question_micro_concepts where question_id = qid;
  if n_links > 0 and n_primary <> 1 then
    raise exception 'English question % has % primary micro-concept(s); it needs exactly 1.', qid, n_primary;
  end if;
  if n_secondary > 1 then
    raise exception 'English question % has % secondary micro-concepts; at most 1 (use "additional" for the others).', qid, n_secondary;
  end if;
  return null;
end;
$$;
revoke execute on function cms.cms_english_micro_link_check() from public;
create constraint trigger cms_english_micro_link_check after insert or update or delete on cms.cms_question_micro_concepts
  deferrable initially deferred for each row execute function cms.cms_english_micro_link_check();

-- ---------------------------------------------------------------- 5 passages: extra classes, position in the set
/** A class list as stored: 1–6, each once, in order. */
create function cms.cms_class_set(a smallint[])
  returns smallint[]
  language sql
  immutable
  set search_path = ''
as $$
  select coalesce(array_agg(distinct x order by x), '{}') from unnest(a) x where x is not null;
$$;
revoke execute on function cms.cms_class_set(smallint[]) from public;

alter table cms.cms_passages add column extra_classes smallint[] not null default '{}';
alter table cms.cms_passages add constraint cms_passages_extra_classes check (
  extra_classes = cms.cms_class_set(extra_classes) and extra_classes <@ array[1, 2, 3, 4, 5, 6]::smallint[] and not (class = any (extra_classes)));

alter table cms.cms_questions add column passage_position smallint;
alter table cms.cms_questions add constraint cms_questions_passage_position check (
  passage_position is null or (passage_position >= 1 and passage_id is not null));
-- one place per class's set (level = the class the question is written for); a retired question keeps its place
create unique index cms_questions_passage_position on cms.cms_questions (passage_id, level, passage_position) where passage_position is not null;

-- ---------------------------------------------------------------- re-created: cms_gen_write_item_english (from 0057_english_packs.sql)
create or replace function cms.cms_gen_write_item_english(run cms.cms_generation_runs, imp bigint, batch integer, lid text, hash text, it jsonb, topic_override text, p_placing boolean)
  returns jsonb
  language plpgsql
  set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  t cms.cms_topics;
  tid text := coalesce(topic_override, it ->> 'topic_id');
  cls int := (it ->> 'class')::int;
  lvl int := coalesce((it ->> 'level')::int, (it ->> 'class')::int);
  link_proposed boolean := false;
  hold_code text;
  hold_why text;
  ch text;
  sid text;
  fmt text := it ->> 'format';
  opts jsonb := coalesce(it -> 'options', '[]');
  cs jsonb := coalesce(it -> 'concepts', '[]');
  nopt int;
  ans int;
  v_correct text;
  central text;
  mid text;
  w jsonb;
  wpos int;
  orig jsonb := it -> 'originality';
  not_checked boolean;
  keyno int;
  qid text;
  vid bigint;
  hid bigint;
  rule text;
begin
  if it ->> 'subject' is distinct from run.subject then raise exception 'Item % is %, but run % is %.', lid, it ->> 'subject', run.run_code, run.subject; end if;
  if run.subject <> 'grammar' then raise exception 'Run % is not an English run.', run.run_code; end if;
  -- a list sent as JSON null is the same as an empty list
  it := it - coalesce((select array_agg(e.k) from jsonb_each(it) as e(k, v) where jsonb_typeof(e.v) = 'null'
                        and e.k in ('options', 'accepted', 'word_tiles', 'concepts', 'wrong_option_tags', 'wrong_answers', 'hints')), '{}');
  opts := coalesce(it -> 'options', '[]');
  cs := coalesce(it -> 'concepts', '[]');
  if cls is null or cls not between 1 and 6 then raise exception 'Item % needs a class 1–6.', lid; end if;
  if lvl not between 1 and 6 then raise exception 'Item %: level must be 1–6.', lid; end if;

  -- ------------------------------------------------ placement (held out, never a failure)
  select * into t from cms.cms_topics where topic_id = tid;
  if not found then hold_code := 'topic_missing'; hold_why := format('topic %s is not in the CMS', tid);
  elsif left(t.topic_id, 2) <> 'GT' then raise exception 'Item %: topic % is not an English topic.', lid, tid;
  elsif t.status <> 'active' then hold_code := 'topic_retired'; hold_why := format('topic %s is retired', tid);
  end if;
  if hold_code is null then
    select format('concept %s is not a Grammar concept in the CMS (or it is retired)', c ->> 'concept_id') into hold_why
      from jsonb_array_elements(cs) c
     where not exists (select 1 from cms.cms_concepts k where k.concept_id = c ->> 'concept_id' and k.subject = 'grammar' and k.status <> 'retired') limit 1;
    if hold_why is not null then hold_code := 'concept_missing'; end if;
  end if;
  if hold_code is null and (it ->> 'item_type') is not null
     and not exists (select 1 from cms.cms_item_types x where x.item_type_id = it ->> 'item_type' and x.status = 'active') then
    hold_code := 'item_type_missing'; hold_why := format('item type %s is not an active item type in the CMS', it ->> 'item_type');
  end if;
  if hold_code is null then
    -- the misconception targeted and every misconception tag: an item in the CMS (not retired)
    select format('misconception %s-M%s is not an item in the CMS (or it is retired)', x ->> 'concept_id', x ->> 'item_no') into hold_why
      from (select it -> 'misconception' as x where jsonb_typeof(it -> 'misconception') = 'object'
            union all select y from jsonb_array_elements(coalesce(it -> 'wrong_option_tags', '[]') || coalesce(it -> 'wrong_answers', '[]')) y where y ->> 'tag' = 'misconception') m(x)
     where not exists (select 1 from cms.cms_misconceptions k where k.misconception_id = (x ->> 'concept_id') || '-M' || (x ->> 'item_no') and k.status <> 'retired') limit 1;
    if hold_why is not null then hold_code := 'misconception_missing'; end if;
  end if;
  if hold_code is null and it -> 'setting' is not null and jsonb_typeof(it -> 'setting') = 'object' then
    sid := coalesce(it -> 'setting' ->> 'setting_id', run.catalogue_map -> 'settings' ->> (it -> 'setting' ->> 'new'));
    if sid is null or not exists (select 1 from cms.cms_settings s where s.setting_id = sid and s.status <> 'retired') then
      hold_code := 'setting_missing';
      hold_why := format('setting %s is not in the CMS (or it is retired)', coalesce(it -> 'setting' ->> 'setting_id', 'new ' || (it -> 'setting' ->> 'new')));
    end if;
  end if;
  if hold_code is not null then
    if p_placing then raise exception 'It still can''t be placed: %.', hold_why; end if;
    ch := t.chapter_id;
    if ch is null then raise exception 'Item %: % and no chapter is known for it.', lid, hold_why; end if;
    if orig is not null and jsonb_typeof(orig) = 'object' and orig ->> 'result' = 'near_copy' then raise exception 'Item % is a near-copy; it is never stored.', lid; end if;
    insert into cms.cms_held_out (subject, batch, import_id, file, chapter_id, file_key, class, level, reason_code, reason, question, catalogue,
                                  proposed_by, originality, run_id)
      values ('grammar', 'generation ' || run.run_code || ' (' || run.source_run || ')', imp, 'pack ' || run.source_run, ch, run.run_code || '/' || lid,
              cls, lvl, hold_code, hold_why, it, '{}', null,
              case when orig is not null and jsonb_typeof(orig) = 'object' then orig end, run.run_id)
      returning held_id into hid;
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label, import_id)
      values ('question_version', 'cms_held_out', 'held #' || hid || ' ' || run.run_code || '/' || lid, 'held_out', hold_why,
              jsonb_build_object('status', jsonb_build_object('before', null, 'after', 'held'), 'reason_code', hold_code), uid, 'gen:' || run.run_code, imp);
    insert into cms.cms_generation_items (run_id, local_id, status, content_hash, batch_no, held_id, warnings, warning_reason, checks, review, error, import_id)
      values (run.run_id, lid, 'held', hash, batch, hid, coalesce(it -> 'warnings', '[]'), it ->> 'warning_reason', coalesce(it -> 'checks', '{}'), it -> 'review', hold_why, imp)
      on conflict (run_id, local_id) do update set status = 'held', content_hash = excluded.content_hash, batch_no = excluded.batch_no, held_id = excluded.held_id,
        question_id = null, version_id = null, warnings = excluded.warnings, warning_reason = excluded.warning_reason, checks = excluded.checks,
        review = excluded.review, error = excluded.error, import_id = excluded.import_id, updated_at = now();
    return jsonb_build_object('status', 'held', 'held_id', hid, 'reason', hold_why);
  end if;

  -- ------------------------------------------------ the topic is not linked to the question's class: import it and PROPOSE the link
  if not exists (select 1 from cms.cms_topic_all_classes a where a.topic_id = t.topic_id and a.class = cls)
     and not exists (select 1 from cms.cms_topic_class_proposals pr where pr.topic_id = t.topic_id and pr.class = cls) then
    insert into cms.cms_topic_class_proposals (topic_id, class, source, evidence, suggested_role, import_id)
      values (t.topic_id, cls, 'generation ' || run.run_code, format('generated question %s (%s) is for class %s', lid, run.source_run, cls),
              case when t.class < cls then 'lower' else 'higher' end, imp);
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label, import_id)
      values ('catalogue', 'cms_topic_class_proposals', t.topic_id || ' · class ' || cls, 'create',
              'proposed by generation run ' || run.run_code || ': its questions are for this class, no link yet',
              jsonb_build_object('status', jsonb_build_object('before', null, 'after', 'proposed'), 'role', case when t.class < cls then 'lower' else 'higher' end,
                                 'home_class', t.class), uid, 'gen:' || run.run_code, imp);
    link_proposed := true;
  end if;

  -- ------------------------------------------------ values (a bad value fails this item only)
  if coalesce(btrim(it ->> 'text'), '') = '' then raise exception 'Item %: the question text is empty.', lid; end if;
  if fmt is null or fmt not in ('MCQ-4', 'MCQ-3', 'True/False', 'Typed-text', 'Typed-word', 'Typed-sentence', 'Reorder-words', 'Spot-the-error') then
    raise exception 'Item %: format % is not an English format.', lid, coalesce(fmt, 'none');
  end if;
  nopt := jsonb_array_length(opts);
  if fmt in ('MCQ-4', 'MCQ-3', 'True/False') then
    if nopt <> (case fmt when 'MCQ-4' then 4 when 'MCQ-3' then 3 else 2 end) then raise exception 'Item %: % needs % options, it has %.', lid, fmt, case fmt when 'MCQ-4' then 4 when 'MCQ-3' then 3 else 2 end, nopt; end if;
    if fmt = 'True/False' and (btrim(opts ->> 0) <> 'True' or btrim(opts ->> 1) <> 'False') then raise exception 'Item %: True/False options must be "True", "False".', lid; end if;
    if exists (select 1 from jsonb_array_elements_text(opts) o where btrim(o) = '') then raise exception 'Item %: an option is empty.', lid; end if;
    -- 0086: exact text (case and punctuation count), so "isn't" / "is'nt" / "Isn't" are three different options
    if (select count(distinct btrim(o)) from jsonb_array_elements_text(opts) o) <> nopt then raise exception 'Item %: two options are the same.', lid; end if;
    ans := position(upper(coalesce(it ->> 'answer', '')) in 'ABCD');
    if length(coalesce(it ->> 'answer', '')) <> 1 or ans = 0 or ans > nopt then raise exception 'Item %: answer "%" is not one of the options (A–%).', lid, it ->> 'answer', chr(64 + nopt); end if;
    v_correct := btrim(opts ->> (ans - 1));
  else
    if nopt > 0 then raise exception 'Item %: a % question has no options.', lid, fmt; end if;
    v_correct := nullif(btrim(coalesce(it ->> 'correct', '')), '');
    if v_correct is null then raise exception 'Item %: the correct answer is missing.', lid; end if;
  end if;
  if fmt = 'Reorder-words' and jsonb_array_length(coalesce(it -> 'word_tiles', '[]')) < 2 then raise exception 'Item %: a Reorder-words question needs 2 or more word tiles.', lid; end if;
  if fmt = 'Spot-the-error' then
    if jsonb_array_length(coalesce(it -> 'word_tiles', '[]')) < 2 then raise exception 'Item %: a Spot-the-error question needs the sentence''s words.', lid; end if;
    if not exists (select 1 from jsonb_array_elements_text(it -> 'word_tiles') x where x = v_correct) then raise exception 'Item %: the wrong word "%" is not one of the sentence''s words.', lid, v_correct; end if;
    if coalesce(btrim(it ->> 'correction'), '') = '' then raise exception 'Item %: a Spot-the-error question needs the correction.', lid; end if;
  end if;
  if coalesce(btrim(it ->> 'solution_1'), '') = '' then raise exception 'Item %: Solution 1 is empty.', lid; end if;
  if jsonb_array_length(cs) = 0 then raise exception 'Item %: no concepts tested.', lid; end if;
  if (select count(distinct c ->> 'concept_id') from jsonb_array_elements(cs) c) <> jsonb_array_length(cs) then raise exception 'Item %: a concept is tested twice.', lid; end if;
  if exists (select 1 from jsonb_array_elements(cs) c where (c ->> 'involvement')::numeric not in (1.0, 0.5, 0.2)) then raise exception 'Item %: involvement is 1.0, 0.5 or 0.2.', lid; end if;
  if not exists (select 1 from jsonb_array_elements(cs) c where (c ->> 'involvement')::numeric = 1.0) then raise exception 'Item %: at least one concept must be tested at 1.0 (central).', lid; end if;
  select c ->> 'concept_id' into central from jsonb_array_elements(cs) c where (c ->> 'involvement')::numeric = 1.0 order by c ->> 'concept_id' limit 1;
  if (it ->> 'question_level') is not null and (it ->> 'question_level')::int not between 1 and 5 then raise exception 'Item %: question level must be 1–5.', lid; end if;
  if jsonb_typeof(it -> 'misconception') = 'object' then
    mid := (it -> 'misconception' ->> 'concept_id') || '-M' || (it -> 'misconception' ->> 'item_no');
    if not exists (select 1 from jsonb_array_elements(cs) c where c ->> 'concept_id' = it -> 'misconception' ->> 'concept_id') then
      raise exception 'Item %: misconception % is not an item of a tested concept.', lid, mid; end if;
  end if;
  for w in select * from jsonb_array_elements(coalesce(it -> 'wrong_option_tags', '[]') || coalesce(it -> 'wrong_answers', '[]')) loop
    if coalesce(w ->> 'tag', '') not in ('misconception', 'concept_error', 'shortcut', 'partial', 'lost_step', 'used_irrelevant', 'misread', 'unit_slip', 'implausible', 'l1_interference') then
      raise exception 'Item %: wrong-answer tag "%" is not one of the 10 tags.', lid, coalesce(w ->> 'tag', 'none'); end if;
    if w ? 'option' then
      wpos := position(upper(coalesce(w ->> 'option', '')) in 'ABCD');
      if length(coalesce(w ->> 'option', '')) <> 1 or wpos = 0 or wpos > nopt then raise exception 'Item %: a tag names option "%", which is not an option.', lid, w ->> 'option'; end if;
      if wpos = ans then raise exception 'Item %: the correct option (%) can''t be tagged.', lid, w ->> 'option'; end if;
    elsif coalesce(btrim(w ->> 'value'), '') = '' then raise exception 'Item %: a tagged wrong answer needs its value.', lid;
    end if;
    if w ->> 'tag' = 'misconception' and not exists (select 1 from jsonb_array_elements(cs) c where c ->> 'concept_id' = w ->> 'concept_id') then
      raise exception 'Item %: a wrong option''s misconception (%-M%) is not an item of a tested concept.', lid, w ->> 'concept_id', w ->> 'item_no'; end if;
    if w ->> 'tag' = 'concept_error' and not exists (select 1 from jsonb_array_elements(cs) c where c ->> 'concept_id' = coalesce(w ->> 'target_concept_id', central)) then
      raise exception 'Item %: a concept error must name one of the tested concepts (%).', lid, w ->> 'target_concept_id'; end if;
  end loop;
  if (select count(*) from jsonb_array_elements(coalesce(it -> 'wrong_option_tags', '[]')) x group by upper(x ->> 'option') order by 1 desc limit 1) > 1 then
    raise exception 'Item %: an option is tagged twice.', lid; end if;
  if jsonb_array_length(coalesce(it -> 'hints', '[]')) > 3 then raise exception 'Item %: at most 3 hints.', lid; end if;
  not_checked := orig is null or orig = '"not_checked"'::jsonb;
  if not not_checked then
    if jsonb_typeof(orig) <> 'object' or coalesce(orig ->> 'result', '') not in ('clear', 'flagged', 'no_sources') then
      raise exception 'Item %: originality must be "not_checked" or a result clear / flagged / no_sources (a near-copy is never stored).', lid; end if;
  end if;
  rule := case when it ? 'regional_item_rule' then nullif(it ->> 'regional_item_rule', '')
               else (select k.regional_item_rule from cms.cms_concepts k join jsonb_array_elements(cs) c on (c ->> 'concept_id' = k.concept_id)
                      where (c ->> 'involvement')::numeric = 1.0 and k.regional_flag order by k.concept_id limit 1) end;

  -- ------------------------------------------------ write
  ch := t.chapter_id;
  perform pg_advisory_xact_lock(hashtext('cms_file_key:' || ch));
  select coalesce(max(substring(file_key from '-([0-9]+)$')::int), 5000) + 1 into keyno
    from cms.cms_questions where chapter_id = ch and substring(file_key from '-([0-9]+)$')::int between 5001 and 9999;
  if keyno > 9999 then raise exception 'Chapter % has used all generated keys (5001–9999).', ch; end if;
  qid := cms.cms_mint('GQ');
  insert into cms.cms_questions (question_id, bank, subject, file_key, chapter_id, topic_id, class, level, locale, current_version, setting_id, setting_note)
    values (qid, 'production', 'grammar', ch || '-' || keyno, ch, t.topic_id, t.class, lvl, 'IN', 1, sid, nullif(btrim(coalesce(it ->> 'setting_note', '')), ''));
  insert into cms.cms_question_versions (
    question_id, version_no, status, topic_id, text, figure_description, image_status, format, correct, accepted, word_tiles, correction,
    question_level, item_type_id, reading, steps, inhibition, visual, has_irrelevant_info, is_pure_fact, has_hidden_idea, setting_familiarity,
    word_set_id, regional_item_rule, misconception_id, duration_s, author_notes, content_hash, created_from, run_id, import_id,
    attributes_pending, originality_pending)
  values (
    qid, 1, 'in_review', t.topic_id, btrim(it ->> 'text'), nullif(btrim(coalesce(it ->> 'figure_description', '')), ''),
    case when coalesce((it ->> 'figure_needed')::boolean, false) then 'needs_image' end, fmt, v_correct,
    array(select btrim(a) from jsonb_array_elements_text(coalesce(it -> 'accepted', '[]')) a where btrim(a) <> ''),
    case when fmt in ('Reorder-words', 'Spot-the-error') then array(select x from jsonb_array_elements_text(it -> 'word_tiles') x) end,
    case when fmt = 'Spot-the-error' then btrim(it ->> 'correction') end,
    (it ->> 'question_level')::smallint, it ->> 'item_type',
    (it -> 'drivers' ->> 'reading')::int, (it -> 'drivers' ->> 'steps')::int, (it -> 'drivers' ->> 'inhibition')::int, (it -> 'drivers' ->> 'visual')::int,
    (it -> 'drivers' ->> 'irrelevant_info')::boolean, (it ->> 'is_pure_fact')::boolean, (it ->> 'hidden_idea')::boolean, it ->> 'setting_familiarity',
    nullif(btrim(coalesce(it ->> 'word_set_id', '')), ''), rule, mid, (it ->> 'duration_s')::int, it ->> 'author_notes',
    hash, 'generation', run.run_id, imp, true, not_checked)
  returning version_id into vid;
  insert into cms.cms_version_options (version_id, part_label, position, text, is_correct)
    select vid, '', o.n, btrim(o.v), o.n = ans from jsonb_array_elements_text(opts) with ordinality as o(v, n);
  insert into cms.cms_version_concepts (version_id, part_label, concept_id, involvement)
    select vid, '', c ->> 'concept_id', (c ->> 'involvement')::numeric from jsonb_array_elements(cs) c;
  insert into cms.cms_version_solutions (version_id, slot, text) values (vid, 1, btrim(it ->> 'solution_1'));
  insert into cms.cms_version_hints (version_id, level, text)
    select vid, h.n, btrim(h.v) from jsonb_array_elements_text(coalesce(it -> 'hints', '[]')) with ordinality as h(v, n) where btrim(h.v) <> '';
  insert into cms.cms_version_wrong_answers (version_id, part_label, value, option_position, tag, misconception_id, target_concept_id, why)
    select vid, '', case when x ? 'option' then btrim(opts ->> (position(upper(x ->> 'option') in 'ABCD') - 1)) else btrim(x ->> 'value') end,
           case when x ? 'option' then position(upper(x ->> 'option') in 'ABCD') end, x ->> 'tag',
           case when x ->> 'tag' = 'misconception' then (x ->> 'concept_id') || '-M' || (x ->> 'item_no') end,
           case when x ->> 'tag' = 'concept_error' then coalesce(x ->> 'target_concept_id', central) end, nullif(btrim(coalesce(x ->> 'why', '')), '')
      from jsonb_array_elements(coalesce(it -> 'wrong_option_tags', '[]') || coalesce(it -> 'wrong_answers', '[]')) x;
  if not not_checked then
    insert into cms.cms_originality_checks (version_id, checked_at, result, similarity, same_numbers, closest_ref, field, checked, missing,
                                            threshold, near_copy_threshold, tool, import_id)
      values (vid, coalesce((orig ->> 'checked_at')::timestamptz, now()), orig ->> 'result', (orig ->> 'similarity')::numeric,
              coalesce((orig ->> 'same_numbers')::boolean, false), orig ->> 'closest_ref', orig ->> 'field',
              coalesce(orig -> 'checked', '[]'), coalesce(orig -> 'missing', '[]'), (orig ->> 'threshold')::numeric,
              (orig ->> 'near_copy_threshold')::numeric, orig ->> 'tool', imp);
  end if;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label, import_id)
    values ('question_version', 'cms_question_versions', qid || ' v1', 'create', 'generated (' || run.run_code || ', ' || lid || ')',
            jsonb_build_object('status', jsonb_build_object('before', null, 'after', 'in_review'), 'origin', 'generation', 'run', run.run_code,
                               'mode', run.mode, 'originality', case when not_checked then 'not_checked' else orig ->> 'result' end,
                               'flags', to_jsonb(array_remove(array[case when (select v.attributes_pending from cms.cms_question_versions v where v.version_id = vid) then 'attributes_pending' end,
                                                                      case when coalesce((it ->> 'figure_needed')::boolean, false) then 'image_pending' end,
                                                                      case when not_checked then 'originality_pending' end], null))),
            uid, 'gen:' || run.run_code, imp);
  insert into cms.cms_generation_items (run_id, local_id, status, content_hash, batch_no, question_id, version_id, warnings, warning_reason, checks, review, error, import_id)
    values (run.run_id, lid, 'imported', hash, batch, qid, vid, coalesce(it -> 'warnings', '[]'), it ->> 'warning_reason', coalesce(it -> 'checks', '{}'), it -> 'review', null, imp)
    on conflict (run_id, local_id) do update set status = 'imported', content_hash = excluded.content_hash, batch_no = coalesce(cms_generation_items.batch_no, excluded.batch_no),
      question_id = excluded.question_id, version_id = excluded.version_id, warnings = excluded.warnings, warning_reason = excluded.warning_reason,
      checks = excluded.checks, review = excluded.review, error = null, import_id = excluded.import_id, updated_at = now();
  return jsonb_build_object('status', 'imported', 'question_id', qid, 'version_id', vid, 'file_key', ch || '-' || keyno, 'level', lvl,
                            'link_proposed', case when link_proposed then t.topic_id || ' · class ' || cls end);
end;
$$;
-- ---------------------------------------------------------------- re-created: cms_save_english_question (from 0065_passage_questions.sql)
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
    -- 0086: exact text (case and punctuation count)
    if (select count(distinct btrim(o ->> 'text')) from jsonb_array_elements(opts) o) <> nopt then raise exception 'Two options are the same.'; end if;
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
-- ---------------------------------------------------------------- re-created: cms_gen_import_passage (from 0066_passage_import.sql)
create or replace function cms.cms_gen_import_passage(p jsonb)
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
  bad text;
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
        -- 0086: the other classes the passage serves (each class has its own questions)
        if exists (select 1 from jsonb_array_elements_text(coalesce(pg -> 'extra_classes', '[]')) x where x !~ '^[1-6]$' or x::int = (pg ->> 'class')::int) then
          raise exception 'extra classes are 1–6 and not the passage''s own class';
        end if;
        insert into cms.cms_passages (passage_id, class, locale, current_version, extra_classes)
          values (pid, (pg ->> 'class')::int, coalesce(pg ->> 'locale', 'IN'), 1,
                  cms.cms_class_set(array(select x::smallint from jsonb_array_elements_text(coalesce(pg -> 'extra_classes', '[]')) x)));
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
      if not ((r ->> 'level')::int = ps.class or (r ->> 'level')::int = any (ps.extra_classes)) then
        raise exception 'question % is for Class %, its passage % for Class %', q ->> 'local_id', r ->> 'level', pid, array_to_string(array[ps.class] || ps.extra_classes, ', ');
      end if;
      -- 0086: reading order inside its class's set = the order of the set in the pack, after any question already there
      update cms.cms_questions set passage_id = pid,
             passage_position = (select coalesce(max(x.passage_position), 0) + 1 from cms.cms_questions x where x.passage_id = pid and x.level = (r ->> 'level')::int)
       where question_id = r ->> 'question_id';
      update cms.cms_question_versions set comprehension_level = q ->> 'comprehension_level' where version_id = (r ->> 'version_id')::bigint;
      res := res || (r || jsonb_build_object('local_id', q ->> 'local_id'));
      qids := qids || (r ->> 'question_id');
      n_new := n_new + 1;
    end loop;
    if made and n_new < coalesce((s ->> 'min_questions')::int, 1) then
      raise exception 'the set has % question(s); Class % needs at least %', n_new, ps.class, coalesce((s ->> 'min_questions')::int, 1);
    end if;
    -- 0086: a new passage serving several classes needs each class's minimum (min_by_class {class: min}, from the settings)
    if made and jsonb_typeof(s -> 'min_by_class') = 'object' then
      select format('Class %s has %s question(s) in the set; it needs at least %s', k.key, n.n, k.value) into bad
        from jsonb_each_text(s -> 'min_by_class') k
        cross join lateral (select count(*)::int as n from cms.cms_questions x where x.question_id = any (qids) and x.level = k.key::int) n
       where n.n < k.value::int order by k.key limit 1;
      if bad is not null then raise exception '%', bad; end if;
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
-- ---------------------------------------------------------------- re-created: cms_passage_list (from 0067_passage_review_views.sql)
create or replace view cms.cms_passage_list with (security_invoker = true) as
select p.passage_id, p.class, p.locale, p.current_version, p.approved_version, p.retired_at, p.created_at,
       v.version_id, v.status, v.passage_type, v.title, v.word_count, v.reading_level, v.familiarity, v.setting_id, v.topic_note,
       v.image_status, v.originality_pending, v.created_from, v.length_override_reason,
       cms.cms_passage_word_range(p.locale, v.passage_type, p.class) as word_range,
       o.result as originality_result, o.similarity as originality_similarity, o.longest_run as originality_longest_run, o.closest_ref as originality_closest_ref,
       g.run_code,
       coalesce(qc.live, 0) as questions_live, coalesce(qc.approved, 0) as questions_approved, coalesce(qc.recheck, 0) as questions_recheck,
       p.extra_classes   -- 0086
  from cms.cms_passages p
  join cms.cms_passage_versions v on v.passage_id = p.passage_id and v.version_no = p.current_version
  left join lateral (select x.result, x.similarity, x.longest_run, x.closest_ref from cms.cms_passage_originality x
                      where x.version_id = v.version_id order by x.check_id desc limit 1) o on true
  left join lateral (select r.run_code from cms.cms_passage_versions v1 join cms.cms_generation_runs r on r.run_id = v1.run_id
                      where v1.passage_id = p.passage_id and v1.version_no = 1) g on true
  left join lateral (select count(*) filter (where q.retired_at is null)::int as live,
                            count(*) filter (where q.retired_at is null and q.approved_version is not null)::int as approved,
                            (select count(*)::int from cms.cms_passage_questions_to_recheck r where r.passage_id = p.passage_id) as recheck
                       from cms.cms_questions q where q.passage_id = p.passage_id) qc on true;

-- ---------------------------------------------------------------- re-created: cms_passage_question_list (from 0067_passage_review_views.sql)
create or replace view cms.cms_passage_question_list with (security_invoker = true) as
select q.question_id, q.passage_id, q.topic_id, q.class, q.level, q.current_version, q.approved_version, q.retired_at,
       v.version_id, v.status, v.text, v.format, v.correct, v.item_type_id, v.comprehension_level, v.question_level,
       v.attributes_pending, v.originality_pending, v.image_status,
       exists (select 1 from cms.cms_passage_questions_to_recheck r where r.question_id = q.question_id) as needs_recheck,
       q.passage_position   -- 0086
  from cms.cms_questions q
  join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version
 where q.passage_id is not null;

-- ---------------------------------------------------------------- re-created: cms_passage_ready_questions (from 0065_passage_questions.sql)
create or replace view cms.cms_passage_ready_questions with (security_invoker = true) as
select q.question_id, q.approved_version as version_no, av.version_id, q.passage_id, p.approved_version as passage_version_no,
       pv.version_id as passage_version_id, pv.passage_type, pv.title as passage_title, pv.text as passage_text, pv.data_blocks,
       pv.image_path as passage_image_path, pv.word_count, av.comprehension_level, q.class, q.level, q.topic_id, q.locale,
       q.passage_position   -- 0086: reading order inside the set of its class (q.level)
  from cms.cms_questions q
  join cms.cms_question_versions av on av.question_id = q.question_id and av.version_no = q.approved_version and av.status = 'approved'
  join cms.cms_passages p on p.passage_id = q.passage_id and p.retired_at is null
  join cms.cms_passage_versions pv on pv.passage_id = p.passage_id and pv.version_no = p.approved_version and pv.status = 'approved'
 where q.bank = 'production' and q.retired_at is null and av.passage_version_checked = p.approved_version;

-- ---------------------------------------------------------------- re-created: cms_levels_touch_links (from 0083_levels_incremental.sql)
create or replace function cms.cms_levels_touch_links() returns trigger language plpgsql set search_path = ''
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
  -- 0086: hand links of English (or any non-Math) questions feed no class level
  if tg_table_name = 'cms_question_micro_concepts' then
    ids := array(select x from unnest(ids) x where exists (select 1 from cms.cms_questions q where q.question_id = x and q.subject = 'math'));
  end if;
  perform cms.cms_levels_mark_questions(ids);
  return null;
end;
$$;
-- ---------------------------------------------------------------- re-created: cms_levels_touch_micro (from 0083_levels_incremental.sql)
create or replace function cms.cms_levels_touch_micro() returns trigger language plpgsql set search_path = ''
as $$
declare ks text[];
begin
  if tg_op = 'INSERT' then ks := array(select n.micro_id from new_rows n);
  elsif tg_op = 'DELETE' then ks := array(select o.micro_id from old_rows o);
  else ks := array(select n.micro_id from new_rows n join old_rows o on o.micro_id = n.micro_id
                    where (n.status, n.concept_id, n.micro_id) is distinct from (o.status, o.concept_id, o.micro_id));
  end if;
  -- 0086: micro-concepts of English (or any non-Math) concepts feed no class level
  ks := array(select x from unnest(ks) x where not exists (select 1 from cms.cms_micro_concepts m join cms.cms_concepts c on c.concept_id = m.concept_id
                                                           where m.micro_id = x and c.subject <> 'math'));
  if cardinality(ks) > 0 then perform cms.cms_levels_mark_keys(ks); end if;
  return null;
end;
$$;