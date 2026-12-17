-- Math in the generation-pack import (Q38 PR 5, minimal scope; micro-concepts build step 2). Sambit 16 Dec 2026
-- ("whatever it takes to enable Math import"). Sizing: ~/WitoScope/ContentResearch/Math/micro-concepts/MATH-IMPORT-SIZING.md §4.
-- Schema cms only. Adds one function, widens one CHECK, and replaces two functions with a three-way dispatch.
--
--  Writer    cms_gen_write_item_math: one Math pack question, single part. MCQ-4, MCQ-3, True/False, Typed-number,
--            Typed-decimal, Typed-fraction, Typed-time. Existing concepts, typical sets, patterns and misconceptions only.
--            Needs review, created_from generation, MQ via cms_mint, file keys <chapter>-5001…, class = the topic's home
--            class, level = the pack's level (default class). Stores strategy (0–3), strategy types, insight, trick, the
--            five load drivers, working memory, maths difficulty, pure fact, typed answer + accepted forms, typical set,
--            pattern, clone batch, concepts with involvement, wrong-answer tags (misconception / target concept / typed
--            value), hints, Solutions 1 and 2, duration, one figure (key from gen:import) and its description.
--            The DERIVED values (band, load, load driver, style, tier, trap level, isolating, points) and the version's
--            content_hash (the structure fingerprint of shared/version.ts) come from gen:import (shared/math-pack.ts,
--            shared/derive.ts), as the chapter import computes them: no trigger derives them for Math. The pack's own
--            hash stays in cms_generation_items, so typo fixes on approved Math questions work as for chapter imports.
--            Micro-concepts (0068): pack {primary, secondary[], confidence?} + sample → cms_question_micro_concepts rows
--            (source ai, not reviewed, is_sample on the primary). One belonging to another concept than the question's
--            own is stored with a review warning (Sambit 16 Dec); a missing or retired one holds the item out.
--            Held out (never a failure): topic_missing, topic_retired, typical_set_missing, typical_set_class,
--            pattern_missing, concept_missing, misconception_missing, micro_concept_missing (new code).
--  Dispatch  cms_gen_import_batch and cms_gen_place_held: grammar → English writer, math → Math writer, else the Science
--            writer, as before. Only those lines change (a DB test re-derives both bodies from 0066 / 0057). Place on
--            another topic passes the structure fingerprint for that topic (computed by the Held-out screen).
--            cms_gen_write_item and cms_gen_write_item_english are NOT changed. No grant changes: CREATE OR REPLACE
--            keeps the ACLs of the two replaced functions; the new writer is executable by its owner only.
--
-- CHECKs are only made wider. Nothing is dropped or renamed.

alter table cms.cms_held_out drop constraint cms_held_out_reason_code_check;
alter table cms.cms_held_out add constraint cms_held_out_reason_code_check check (reason_code in (
  'topic_missing', 'achievers_missing', 'topic_retired', 'topic_class', 'topic_chapter', 'typical_set_missing', 'typical_set_class',
  'pattern_missing', 'concept_missing', 'misconception_missing', 'row_missing', 'other_placement', 'setting_missing', 'class_not_linked',
  'item_type_missing', 'micro_concept_missing'));

-- ---------------------------------------------------------------- write ONE Math item (helper, not callable by the app user)
-- As cms_gen_write_item_english, for run subject math. Returns {status: 'imported', …} or {status: 'held', …}; raises on a bad
-- value (the batch records it as failed). p_placing = true (from the Held-out area): a placement problem raises.
-- it = { local_id, subject, topic_id, class, level?, format, text, options[] + answer (option formats) | correct + accepted[]
--        (typed), typical_set_id, pattern_id?, clone_batch_id?, concepts [{concept_id, involvement}],
--        wrong_option_tags [{option, tag, misconception_id?, target_concept_id?, why?}] | wrong_answers [{value, tag, …}],
--        drivers {reading, steps, inhibition, visual, irrelevant_info}, working_memory, math_difficulty, is_pure_fact, strategy,
--        strategy_type?, strategy_type_2?, strategy_other_note?, insight_id?, trick_ref?, hints[], solution_1, solution_2?,
--        solution_2_type?, duration_s?, figure_needed?, figure_description?, figure_brief?, figure {key, sha256}?,
--        micro_concepts {primary, secondary[], confidence?}?, sample?, author_notes?, originality, warnings, warning_reason,
--        checks, review,
--        structure_hash + structure_topic (the version content_hash and the topic it was computed for), derived {multistep_band,
--        load, load_driver, style, tier, trap_level, is_isolating, difficulty_points} — both from gen:import }
create function cms.cms_gen_write_item_math(run cms.cms_generation_runs, imp bigint, batch integer, lid text, hash text, it jsonb, topic_override text, p_placing boolean)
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
  fmt text := it ->> 'format';
  opts jsonb;
  cs jsonb;
  tags jsonb;
  mc jsonb;
  mids text[];
  nopt int;
  ans int;
  v_correct text;
  w jsonb;
  wpos int;
  orig jsonb := it -> 'originality';
  not_checked boolean;
  d jsonb := it -> 'derived';
  warns jsonb := coalesce(it -> 'warnings', '[]');
  img_status text;
  img_path text;
  fdesc text;
  keyno int;
  qid text;
  vid bigint;
  hid bigint;
begin
  if it ->> 'subject' is distinct from run.subject then raise exception 'Item % is %, but run % is %.', lid, it ->> 'subject', run.run_code, run.subject; end if;
  if run.subject <> 'math' then raise exception 'Run % is not a Math run.', run.run_code; end if;
  -- a list sent as JSON null is the same as an empty list
  it := it - coalesce((select array_agg(e.k) from jsonb_each(it) as e(k, v) where jsonb_typeof(e.v) = 'null'
                        and e.k in ('options', 'accepted', 'concepts', 'wrong_option_tags', 'wrong_answers', 'hints', 'micro_concepts')), '{}');
  opts := coalesce(it -> 'options', '[]');
  cs := coalesce(it -> 'concepts', '[]');
  tags := coalesce(it -> 'wrong_option_tags', '[]') || coalesce(it -> 'wrong_answers', '[]');
  mc := it -> 'micro_concepts';
  mids := case when jsonb_typeof(mc) = 'object' then array[mc ->> 'primary'] || array(select jsonb_array_elements_text(coalesce(mc -> 'secondary', '[]'))) else '{}' end;
  if cls is null or cls not between 1 and 6 then raise exception 'Item % needs a class 1–6.', lid; end if;
  if lvl not between 1 and 6 then raise exception 'Item %: level must be 1–6.', lid; end if;

  -- ------------------------------------------------ placement (held out, never a failure)
  select * into t from cms.cms_topics where topic_id = tid;
  if not found then hold_code := 'topic_missing'; hold_why := format('topic %s is not in the CMS', tid);
  elsif left(t.topic_id, 2) <> 'MT' then raise exception 'Item %: topic % is not a Math topic.', lid, tid;
  elsif t.status <> 'active' then hold_code := 'topic_retired'; hold_why := format('topic %s is retired', tid);
  end if;
  if hold_code is null then
    if not exists (select 1 from cms.cms_typical_sets s where s.typical_set_id = it ->> 'typical_set_id' and s.subject = 'math' and s.status <> 'retired') then
      hold_code := 'typical_set_missing'; hold_why := format('typical set %s is not a Math typical set in the CMS (or it is retired)', it ->> 'typical_set_id');
    elsif (select s.class from cms.cms_typical_sets s where s.typical_set_id = it ->> 'typical_set_id') <> t.class then
      hold_code := 'typical_set_class'; hold_why := format('typical set %s is class %s, but topic %s is class %s', it ->> 'typical_set_id',
        (select s.class from cms.cms_typical_sets s where s.typical_set_id = it ->> 'typical_set_id'), t.topic_id, t.class);
    end if;
  end if;
  if hold_code is null and coalesce(it ->> 'pattern_id', '') <> ''
     and not exists (select 1 from cms.cms_patterns x where x.pattern_id = it ->> 'pattern_id' and x.status <> 'retired') then
    hold_code := 'pattern_missing'; hold_why := format('pattern %s is not in the CMS (or it is retired)', it ->> 'pattern_id');
  end if;
  if hold_code is null then
    -- the concepts tested and every concept error's target: Math concepts in the CMS (not retired)
    select format('concept %s is not a Math concept in the CMS (or it is retired)', x) into hold_why
      from (select c ->> 'concept_id' from jsonb_array_elements(cs) c
            union all select y ->> 'target_concept_id' from jsonb_array_elements(tags) y where y ->> 'tag' = 'concept_error') m(x)
     where not exists (select 1 from cms.cms_concepts k where k.concept_id = x and k.subject = 'math' and k.status <> 'retired') limit 1;
    if hold_why is not null then hold_code := 'concept_missing'; end if;
  end if;
  if hold_code is null then
    select format('misconception %s is not in the CMS (or it is retired)', y ->> 'misconception_id') into hold_why
      from jsonb_array_elements(tags) y
     where y ->> 'tag' = 'misconception' and not exists (select 1 from cms.cms_misconceptions k where k.misconception_id = y ->> 'misconception_id' and k.status <> 'retired') limit 1;
    if hold_why is not null then hold_code := 'misconception_missing'; end if;
  end if;
  if hold_code is null then
    select format('micro-concept %s is not in the CMS (or it is retired)', x) into hold_why
      from unnest(mids) x where not exists (select 1 from cms.cms_micro_concepts k where k.micro_id = x and k.status <> 'retired') limit 1;
    if hold_why is not null then hold_code := 'micro_concept_missing'; end if;
  end if;
  if hold_code is not null then
    if p_placing then raise exception 'It still can''t be placed: %.', hold_why; end if;
    ch := t.chapter_id;
    if ch is null then raise exception 'Item %: % and no chapter is known for it.', lid, hold_why; end if;
    if orig is not null and jsonb_typeof(orig) = 'object' and orig ->> 'result' = 'near_copy' then raise exception 'Item % is a near-copy; it is never stored.', lid; end if;
    insert into cms.cms_held_out (subject, batch, import_id, file, chapter_id, file_key, class, level, reason_code, reason, question, catalogue,
                                  proposed_by, originality, run_id)
      values ('math', 'generation ' || run.run_code || ' (' || run.source_run || ')', imp, 'pack ' || run.source_run, ch, run.run_code || '/' || lid,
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
  if fmt is null or fmt not in ('MCQ-4', 'MCQ-3', 'True/False', 'Typed-number', 'Typed-decimal', 'Typed-fraction', 'Typed-time') then
    raise exception 'Item %: format % is not a Math pack format (MCQ-4, MCQ-3, True/False, Typed-number, Typed-decimal, Typed-fraction, Typed-time).', lid, coalesce(fmt, 'none');
  end if;
  nopt := jsonb_array_length(opts);
  if fmt in ('MCQ-4', 'MCQ-3', 'True/False') then
    if nopt <> (case fmt when 'MCQ-4' then 4 when 'MCQ-3' then 3 else 2 end) then raise exception 'Item %: % needs % options, it has %.', lid, fmt, case fmt when 'MCQ-4' then 4 when 'MCQ-3' then 3 else 2 end, nopt; end if;
    if fmt = 'True/False' and (btrim(opts ->> 0) <> 'True' or btrim(opts ->> 1) <> 'False') then raise exception 'Item %: True/False options must be "True", "False".', lid; end if;
    if exists (select 1 from jsonb_array_elements_text(opts) o where btrim(o) = '') then raise exception 'Item %: an option is empty.', lid; end if;
    if (select count(distinct lower(btrim(o))) from jsonb_array_elements_text(opts) o) <> nopt then raise exception 'Item %: two options are the same.', lid; end if;
    ans := position(upper(coalesce(it ->> 'answer', '')) in 'ABCD');
    if length(coalesce(it ->> 'answer', '')) <> 1 or ans = 0 or ans > nopt then raise exception 'Item %: answer "%" is not one of the options (A–%).', lid, it ->> 'answer', chr(64 + nopt); end if;
    v_correct := btrim(opts ->> (ans - 1));
    if jsonb_array_length(coalesce(it -> 'accepted', '[]')) > 0 then raise exception 'Item %: accepted forms are for typed formats only.', lid; end if;
    if jsonb_array_length(coalesce(it -> 'wrong_answers', '[]')) > 0 then raise exception 'Item %: an option format tags its options, not typed wrong answers.', lid; end if;
  else
    if nopt > 0 then raise exception 'Item %: a % question has no options.', lid, fmt; end if;
    v_correct := nullif(btrim(coalesce(it ->> 'correct', '')), '');
    if v_correct is null then raise exception 'Item %: the correct answer is missing.', lid; end if;
    -- Q36 (0046): Typed-time is stored h:mm (hours 0–23 without a leading zero, minutes 00–59; no a.m./p.m.)
    if fmt = 'Typed-time' and v_correct !~ '^([0-9]|1[0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'Item %: Typed-time answer "%" is not a time h:mm (e.g. 7:30).', lid, v_correct; end if;
    if jsonb_array_length(coalesce(it -> 'wrong_option_tags', '[]')) > 0 then raise exception 'Item %: a % question has no options to tag.', lid, fmt; end if;
  end if;
  if coalesce(btrim(it ->> 'solution_1'), '') = '' then raise exception 'Item %: Solution 1 is empty.', lid; end if;
  if coalesce(it ->> 'solution_2_type', 'Another way') not in ('Smarter way', 'Another way') then raise exception 'Item %: Solution 2 type is Smarter way or Another way.', lid; end if;
  if jsonb_array_length(cs) = 0 then raise exception 'Item %: no concepts tested.', lid; end if;
  if jsonb_array_length(cs) > 3 then raise exception 'Item %: at most 3 concepts.', lid; end if;
  if (select count(distinct c ->> 'concept_id') from jsonb_array_elements(cs) c) <> jsonb_array_length(cs) then raise exception 'Item %: a concept is tested twice.', lid; end if;
  if exists (select 1 from jsonb_array_elements(cs) c where (c ->> 'involvement')::numeric not in (1.0, 0.5, 0.2)) then raise exception 'Item %: involvement is 1.0, 0.5 or 0.2.', lid; end if;
  if not exists (select 1 from jsonb_array_elements(cs) c where (c ->> 'involvement')::numeric = 1.0) then raise exception 'Item %: at least one concept must be tested at 1.0 (central).', lid; end if;
  for w in select * from jsonb_array_elements(tags) loop
    if coalesce(w ->> 'tag', '') not in ('misconception', 'concept_error', 'shortcut', 'partial', 'lost_step', 'used_irrelevant', 'misread', 'unit_slip', 'implausible') then
      raise exception 'Item %: wrong-answer tag "%" is not one of the 9 Math tags.', lid, coalesce(w ->> 'tag', 'none'); end if;
    if w ? 'option' then
      wpos := position(upper(coalesce(w ->> 'option', '')) in 'ABCD');
      if length(coalesce(w ->> 'option', '')) <> 1 or wpos = 0 or wpos > nopt then raise exception 'Item %: a tag names option "%", which is not an option.', lid, w ->> 'option'; end if;
      if wpos = ans then raise exception 'Item %: the correct option (%) can''t be tagged.', lid, w ->> 'option'; end if;
    elsif coalesce(btrim(w ->> 'value'), '') = '' then raise exception 'Item %: a tagged wrong answer needs its value.', lid;
    elsif btrim(w ->> 'value') = v_correct then raise exception 'Item %: the correct answer "%" is also tagged as wrong.', lid, v_correct;
    end if;
    if w ->> 'tag' = 'misconception' and coalesce(w ->> 'misconception_id', '') = '' then raise exception 'Item %: a misconception tag needs its misconception_id.', lid; end if;
    if w ->> 'tag' = 'concept_error' and coalesce(w ->> 'target_concept_id', '') = '' then raise exception 'Item %: a concept error tag needs its target_concept_id.', lid; end if;
  end loop;
  if (select count(*) from jsonb_array_elements(coalesce(it -> 'wrong_option_tags', '[]')) x group by upper(x ->> 'option') order by 1 desc limit 1) > 1 then
    raise exception 'Item %: an option is tagged twice.', lid; end if;
  if (select count(*) from jsonb_array_elements(coalesce(it -> 'wrong_answers', '[]')) x group by btrim(x ->> 'value') order by 1 desc limit 1) > 1 then
    raise exception 'Item %: a wrong answer is tagged twice.', lid; end if;
  if jsonb_array_length(coalesce(it -> 'hints', '[]')) > 3 then raise exception 'Item %: at most 3 hints.', lid; end if;
  if coalesce((it ->> 'strategy')::int, -1) not between 0 and 3 then raise exception 'Item %: strategy is 0–3.', lid; end if;
  if coalesce(it ->> 'insight_id', '') <> '' and not exists (select 1 from cms.cms_insights i where i.insight_id = it ->> 'insight_id') then
    raise exception 'Item %: insight % is not in the CMS.', lid, it ->> 'insight_id'; end if;
  if (it ->> 'duration_s') is not null and (it ->> 'duration_s')::int not in (30, 60, 90, 120) then raise exception 'Item %: duration is 30, 60, 90 or 120 seconds.', lid; end if;
  if jsonb_typeof(mc) = 'object' then
    if cardinality(mids) <> (select count(distinct x) from unnest(mids) x) then raise exception 'Item %: a micro-concept is linked twice.', lid; end if;
    if coalesce(mc ->> 'confidence', 'high') not in ('high', 'medium') then raise exception 'Item %: micro-concept confidence is high or medium.', lid; end if;
  elsif coalesce((it ->> 'sample')::boolean, false) then raise exception 'Item %: "sample" needs micro-concepts.', lid;
  end if;
  -- from gen:import (shared/math-pack.ts): the structure fingerprint for THIS topic, and the derived values
  if coalesce(it ->> 'structure_hash', '') !~ '^[0-9a-f]{64}$' then raise exception 'Item %: the structure fingerprint is missing (import Math packs with gen:import).', lid; end if;
  if it ->> 'structure_topic' is distinct from t.topic_id then
    raise exception 'Item %: its fingerprint was computed for topic %, not %; place it from the Held-out screen, which computes it for the new topic.', lid, it ->> 'structure_topic', t.topic_id; end if;
  if jsonb_typeof(d) <> 'object' or (select count(*) from jsonb_object_keys(d) k where k in ('multistep_band', 'load', 'load_driver', 'style', 'tier', 'trap_level', 'is_isolating', 'difficulty_points')) <> 8 then
    raise exception 'Item %: the derived values are missing (import Math packs with gen:import).', lid; end if;
  not_checked := orig is null or orig = '"not_checked"'::jsonb;
  if not not_checked then
    if jsonb_typeof(orig) <> 'object' or coalesce(orig ->> 'result', '') not in ('clear', 'flagged', 'no_sources') then
      raise exception 'Item %: originality must be "not_checked" or a result clear / flagged / no_sources (a near-copy is never stored).', lid; end if;
  end if;
  if it -> 'figure' is not null and jsonb_typeof(it -> 'figure') = 'object' then
    img_path := it -> 'figure' ->> 'key';
    if img_path !~ '^figures/[A-Za-z0-9._-]+\.png$' then raise exception 'Item %: figure key % is not figures/<name>.png.', lid, img_path; end if;
    img_status := 'has_image';
  elsif coalesce((it ->> 'figure_needed')::boolean, false) then
    img_status := 'needs_image';
  end if;
  -- the brief's text is the description when the pack gives none (cms_gen_set_briefs writes the same text later)
  fdesc := coalesce(nullif(btrim(coalesce(it ->> 'figure_description', '')), ''),
                    case when jsonb_typeof(it -> 'figure_brief') = 'object' then cms.cms_image_brief_text(it -> 'figure_brief') end);
  -- a micro-concept of another concept than the question's own: stored, with a review warning (Sambit 16 Dec 2026)
  warns := warns || coalesce((select jsonb_agg(jsonb_build_object('kind', 'micro_concept', 'reason',
             format('micro-concept %s belongs to concept %s, not one of this question''s concepts', k.micro_id, k.concept_id)) order by k.micro_id)
             from cms.cms_micro_concepts k where k.micro_id = any(mids)
              and not exists (select 1 from jsonb_array_elements(cs) c where c ->> 'concept_id' = k.concept_id)), '[]');

  -- ------------------------------------------------ write
  ch := t.chapter_id;
  perform pg_advisory_xact_lock(hashtext('cms_file_key:' || ch));
  select coalesce(max(substring(file_key from '-([0-9]+)$')::int), 5000) + 1 into keyno
    from cms.cms_questions where chapter_id = ch and substring(file_key from '-([0-9]+)$')::int between 5001 and 9999;
  if keyno > 9999 then raise exception 'Chapter % has used all generated keys (5001–9999).', ch; end if;
  qid := cms.cms_mint('MQ');
  insert into cms.cms_questions (question_id, bank, subject, file_key, chapter_id, topic_id, class, level, locale, current_version,
                                 typical_set_id, pattern_id, clone_batch_id)
    values (qid, 'production', 'math', ch || '-' || keyno, ch, t.topic_id, t.class, lvl, 'IN', 1,
            it ->> 'typical_set_id', nullif(it ->> 'pattern_id', ''), nullif(btrim(coalesce(it ->> 'clone_batch_id', '')), ''));
  insert into cms.cms_question_versions (
    question_id, version_no, status, topic_id, typical_set_id, pattern_id, text, figure_description, image_status, image_path, format, correct, accepted,
    duration_s, math_difficulty, is_pure_fact, reading, has_irrelevant_info, steps, working_memory, inhibition, visual, strategy,
    strategy_type, strategy_type_2, strategy_other_note, insight_id, trick_ref,
    multistep_band, load, load_driver, style, tier, trap_level, is_isolating, difficulty_points,
    author_notes, content_hash, created_from, run_id, import_id, attributes_pending, originality_pending)
  values (
    qid, 1, 'in_review', t.topic_id, it ->> 'typical_set_id', nullif(it ->> 'pattern_id', ''), btrim(it ->> 'text'), fdesc, img_status, img_path, fmt, v_correct,
    case when fmt in ('MCQ-4', 'MCQ-3', 'True/False') then '{}'
         else array(select btrim(a) from jsonb_array_elements_text(coalesce(it -> 'accepted', '[]')) a where btrim(a) <> '') end,
    (it ->> 'duration_s')::int, it ->> 'math_difficulty', (it ->> 'is_pure_fact')::boolean,
    (it -> 'drivers' ->> 'reading')::int, (it -> 'drivers' ->> 'irrelevant_info')::boolean, (it -> 'drivers' ->> 'steps')::int, (it ->> 'working_memory')::int,
    (it -> 'drivers' ->> 'inhibition')::int, (it -> 'drivers' ->> 'visual')::int, (it ->> 'strategy')::int,
    nullif(it ->> 'strategy_type', ''), nullif(it ->> 'strategy_type_2', ''), nullif(btrim(coalesce(it ->> 'strategy_other_note', '')), ''),
    nullif(it ->> 'insight_id', ''), nullif(btrim(coalesce(it ->> 'trick_ref', '')), ''),
    (d ->> 'multistep_band')::int, (d ->> 'load')::int, d ->> 'load_driver', d ->> 'style', d ->> 'tier', (d ->> 'trap_level')::int,
    (d ->> 'is_isolating')::boolean, (d ->> 'difficulty_points')::int,
    it ->> 'author_notes', it ->> 'structure_hash', 'generation', run.run_id, imp, true, not_checked)
  returning version_id into vid;
  insert into cms.cms_version_options (version_id, part_label, position, text, is_correct)
    select vid, '', o.n, btrim(o.v), o.n = ans from jsonb_array_elements_text(opts) with ordinality as o(v, n);
  insert into cms.cms_version_concepts (version_id, part_label, concept_id, involvement)
    select vid, '', c ->> 'concept_id', (c ->> 'involvement')::numeric from jsonb_array_elements(cs) c;
  insert into cms.cms_version_solutions (version_id, slot, text) values (vid, 1, btrim(it ->> 'solution_1'));
  if coalesce(btrim(it ->> 'solution_2'), '') <> '' then
    insert into cms.cms_version_solutions (version_id, slot, text, type) values (vid, 2, btrim(it ->> 'solution_2'), coalesce(it ->> 'solution_2_type', 'Another way'));
  end if;
  insert into cms.cms_version_hints (version_id, level, text)
    select vid, h.n, btrim(h.v) from jsonb_array_elements_text(coalesce(it -> 'hints', '[]')) with ordinality as h(v, n) where btrim(h.v) <> '';
  insert into cms.cms_version_wrong_answers (version_id, part_label, value, option_position, tag, misconception_id, target_concept_id, why)
    select vid, '', case when x ? 'option' then btrim(opts ->> (position(upper(x ->> 'option') in 'ABCD') - 1)) else btrim(x ->> 'value') end,
           case when x ? 'option' then position(upper(x ->> 'option') in 'ABCD') end, x ->> 'tag',
           case when x ->> 'tag' = 'misconception' then x ->> 'misconception_id' end,
           case when x ->> 'tag' = 'concept_error' then x ->> 'target_concept_id' end, nullif(btrim(coalesce(x ->> 'why', '')), '')
      from jsonb_array_elements(tags) x;
  if not not_checked then
    insert into cms.cms_originality_checks (version_id, checked_at, result, similarity, same_numbers, closest_ref, field, checked, missing,
                                            threshold, near_copy_threshold, tool, import_id)
      values (vid, coalesce((orig ->> 'checked_at')::timestamptz, now()), orig ->> 'result', (orig ->> 'similarity')::numeric,
              coalesce((orig ->> 'same_numbers')::boolean, false), orig ->> 'closest_ref', orig ->> 'field',
              coalesce(orig -> 'checked', '[]'), coalesce(orig -> 'missing', '[]'), (orig ->> 'threshold')::numeric,
              (orig ->> 'near_copy_threshold')::numeric, orig ->> 'tool', imp);
  end if;
  -- micro-concept links (0068): per question; source ai, not reviewed; the sample flag on the primary
  insert into cms.cms_question_micro_concepts (question_id, micro_id, role, confidence, source, reviewed, is_sample)
    select qid, x.m, case when x.n = 1 then 'primary' else 'secondary' end, mc ->> 'confidence', 'ai', false,
           x.n = 1 and coalesce((it ->> 'sample')::boolean, false)
      from unnest(mids) with ordinality as x(m, n);
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label, import_id)
    values ('question_version', 'cms_question_versions', qid || ' v1', 'create', 'generated (' || run.run_code || ', ' || lid || ')',
            jsonb_build_object('status', jsonb_build_object('before', null, 'after', 'in_review'), 'origin', 'generation', 'run', run.run_code,
                               'mode', run.mode, 'originality', case when not_checked then 'not_checked' else orig ->> 'result' end,
                               'micro_concepts', to_jsonb(mids),
                               'flags', to_jsonb(array_remove(array[case when (select v.attributes_pending from cms.cms_question_versions v where v.version_id = vid) then 'attributes_pending' end,
                                                                      case when img_status = 'needs_image' then 'image_pending' end,
                                                                      case when not_checked then 'originality_pending' end], null))),
            uid, 'gen:' || run.run_code, imp);
  insert into cms.cms_generation_items (run_id, local_id, status, content_hash, batch_no, question_id, version_id, warnings, warning_reason, checks, review, error, import_id)
    values (run.run_id, lid, 'imported', hash, batch, qid, vid, warns, it ->> 'warning_reason', coalesce(it -> 'checks', '{}'), it -> 'review', null, imp)
    on conflict (run_id, local_id) do update set status = 'imported', content_hash = excluded.content_hash, batch_no = coalesce(cms_generation_items.batch_no, excluded.batch_no),
      question_id = excluded.question_id, version_id = excluded.version_id, warnings = excluded.warnings, warning_reason = excluded.warning_reason,
      checks = excluded.checks, review = excluded.review, error = null, import_id = excluded.import_id, updated_at = now();
  return jsonb_build_object('status', 'imported', 'question_id', qid, 'version_id', vid, 'file_key', ch || '-' || keyno, 'level', lvl,
                            'link_proposed', case when link_proposed then t.topic_id || ' · class ' || cls end,
                            'warnings', (select coalesce(jsonb_agg(x), '[]') from jsonb_array_elements(warns) x where x ->> 'kind' = 'micro_concept'));
end;
$$;
revoke execute on function cms.cms_gen_write_item_math(cms.cms_generation_runs, bigint, integer, text, text, jsonb, text, boolean) from public;

-- ---------------------------------------------------------------- dispatch: + math (the 0066 body; one line added)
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
                when run.subject = 'math' then cms.cms_gen_write_item_math(run, imp, batch, lid, hash, e -> 'item', null, false)   -- 0069: Math writer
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

-- ---------------------------------------------------------------- Place a held generated item: + math (the 0057 body; the Math branch added)
-- p = { held_id, topic_id?, note?, structure_hash? (Math on another topic: the version fingerprint for that topic, from the Held-out screen) }
create or replace function cms.cms_gen_place_held(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  who text := cms.cms_gen_caller();
  uid uuid := cms.cms_current_uid();
  h cms.cms_held_out;
  run cms.cms_generation_runs;
  gi cms.cms_generation_items;
  imp bigint;
  r jsonb;
  why text := nullif(btrim(coalesce(p ->> 'note', '')), '');
begin
  if who is null then raise exception 'Only the CMS admin can place held-out items.' using errcode = '42501'; end if;
  select * into h from cms.cms_held_out where held_id = (p ->> 'held_id')::bigint for update;
  if not found then raise exception 'Held-out item % does not exist.', p ->> 'held_id'; end if;
  if h.run_id is null then raise exception 'Held-out item % is not from a generation run; place it with cms_place_held_out.', h.held_id; end if;
  if h.status <> 'held' then raise exception 'Held-out item % is already %.', h.held_id, h.status; end if;
  select * into run from cms.cms_generation_runs where run_id = h.run_id;
  if run.status = 'rolled_back' then raise exception 'Run % was rolled back; its items can''t be placed.', run.run_code; end if;
  select * into gi from cms.cms_generation_items where run_id = run.run_id and held_id = h.held_id;
  if not found then raise exception 'Held-out item % has no generation item.', h.held_id; end if;
  insert into cms.cms_imports (kind, file_path, file_hash, chapter_id, options)
    values ('held_out_place', h.file || ' · ' || h.file_key, gi.content_hash, h.chapter_id,
            jsonb_build_object('held_id', h.held_id, 'topic_id', coalesce(p ->> 'topic_id', h.question ->> 'topic_id'), 'batch', h.batch, 'run_code', run.run_code, 'by', 'Held-out area'))
    returning import_id into imp;
  r := case when run.subject = 'grammar' then cms.cms_gen_write_item_english(run, imp, gi.batch_no, gi.local_id, gi.content_hash, h.question, nullif(p ->> 'topic_id', ''), true)
            when run.subject = 'math' then cms.cms_gen_write_item_math(run, imp, gi.batch_no, gi.local_id, gi.content_hash,   -- 0069: Math writer; on another topic,
              h.question || case when coalesce(p ->> 'structure_hash', '') <> '' then jsonb_build_object('structure_hash', p ->> 'structure_hash',   -- the fingerprint
                'structure_topic', coalesce(nullif(p ->> 'topic_id', ''), h.question ->> 'topic_id')) else '{}'::jsonb end, nullif(p ->> 'topic_id', ''), true)   -- for it
            else cms.cms_gen_write_item(run, imp, gi.batch_no, gi.local_id, gi.content_hash, h.question, nullif(p ->> 'topic_id', ''), true) end;   -- 0057
  update cms.cms_held_out set status = 'placed', placed_question_id = r ->> 'question_id', placed_topic_id = coalesce(nullif(p ->> 'topic_id', ''), h.question ->> 'topic_id'),
         decided_at = now(), decided_by = uid, note = why where held_id = h.held_id;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label, import_id)
    values ('question_version', 'cms_held_out', 'held #' || h.held_id || ' ' || h.file_key, 'held_out_place', why,
            jsonb_build_object('status', jsonb_build_object('before', 'held', 'after', 'placed'), 'question_id', r ->> 'question_id'), uid,
            case who when 'admin' then 'Sambit' else 'gen:' || run.run_code end, imp);
  update cms.cms_imports set finished_at = now(), result = 'ok', counts = jsonb_build_object('placed', 1, 'question_id', r ->> 'question_id') where import_id = imp;
  return jsonb_build_object('question_id', r ->> 'question_id', 'import_id', imp);
end;
$function$;
