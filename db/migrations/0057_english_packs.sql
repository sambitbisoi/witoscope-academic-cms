-- English (Grammar) E5: English questions in the generation-pack import (plan docs/plan-2026-11-28-english-grammar.md §6;
-- Sambit 29 Nov 2026). Schema cms only; adds only.
--
--  Runs      cms_gen_open_run takes subject grammar (shown as English). A new setting an English run proposes is created
--            subject 'both', Proposed (Q10: no English-only settings); an existing setting of any subject is used as it is
--            (its subject is never changed by an English run). Three lines changed; the Math and Science paths are unchanged.
--  Writer    cms_gen_write_item_english: the English profile per question (concepts with involvement, item type, question
--            level, drivers, word set, regional item rule, misconception item of a tested concept, wrong-answer tags incl.
--            l1_interference, accepted forms, word tiles / correction, hints, Solution 1, duration). Needs review, created_from
--            generation, GQ via cms_mint, file keys <chapter>-5001…; attributes pending until every driver is set; originality
--            pending when the pack says not_checked (Route A).
--            Held out (never a failure): topic_missing, topic_retired, concept_missing, item_type_missing (new code),
--            misconception_missing, setting_missing.
--  Dispatch  cms_gen_import_batch and cms_gen_place_held call the English writer for a grammar run. cms_gen_write_item (the
--            Science writer) is NOT changed (a DB test re-derives its body).
--
-- CHECKs are only made wider. Nothing is dropped or renamed.

alter table cms.cms_held_out drop constraint cms_held_out_reason_code_check;
alter table cms.cms_held_out add constraint cms_held_out_reason_code_check check (reason_code in (
  'topic_missing', 'achievers_missing', 'topic_retired', 'topic_class', 'topic_chapter', 'typical_set_missing', 'typical_set_class',
  'pattern_missing', 'concept_missing', 'misconception_missing', 'row_missing', 'other_placement', 'setting_missing', 'class_not_linked',
  'item_type_missing'));

-- ---------------------------------------------------------------- write ONE English item (helper, not callable by the app user)
-- As cms_gen_write_item (Science), for run subject grammar (plan §6). Returns {status: 'imported', …} or {status: 'held', …};
-- raises on a bad value (the batch records it as failed). p_placing = true (from the Held-out area): a placement problem raises.
-- Held out (placement): topic_missing · topic_retired · concept_missing · item_type_missing · misconception_missing · setting_missing.
-- it = { local_id, subject, topic_id, class, level?, format, text, options[], answer (A–D, option formats) | correct (text formats),
--        accepted[], word_tiles[], correction, concepts [{concept_id, involvement}], item_type, question_level,
--        misconception {concept_id, item_no}, wrong_option_tags [{option, tag, concept_id?, item_no?, target_concept_id?, why?}],
--        wrong_answers [{value, tag, …}] (text formats), drivers {reading, steps, inhibition, visual, irrelevant_info}, is_pure_fact,
--        hidden_idea, setting {setting_id} | {new} | null, setting_note, setting_familiarity, word_set_id, regional_item_rule (absent =
--        copied from a flagged central concept), hints[], solution_1, duration_s, figure_needed, figure_description, author_notes,
--        originality, warnings, warning_reason, checks, review }
create function cms.cms_gen_write_item_english(run cms.cms_generation_runs, imp bigint, batch integer, lid text, hash text, it jsonb, topic_override text, p_placing boolean)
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
    if (select count(distinct lower(btrim(o))) from jsonb_array_elements_text(opts) o) <> nopt then raise exception 'Item %: two options are the same.', lid; end if;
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
revoke execute on function cms.cms_gen_write_item_english(cms.cms_generation_runs, bigint, integer, text, text, jsonb, text, boolean) from public;

-- ---------------------------------------------------------------- open (or continue) a run: + grammar (0047 / 0052 body, three lines changed)
create or replace function cms.cms_gen_open_run(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  who text := cms.cms_gen_caller();
  uid uuid := cms.cms_current_uid();
  run cms.cms_generation_runs;
  imp bigint;
  s jsonb;
  sid text;
  smap jsonb;
  created boolean := false;
  steady boolean;
  shared jsonb;
  prev text;
begin
  if who is null then raise exception 'Only the CMS admin or the generation import can open a generation run.' using errcode = '42501'; end if;
  if coalesce(p ->> 'subject', '') not in ('math', 'science', 'grammar') then raise exception 'A generation run needs subject math, science or grammar.'; end if;
  if coalesce(p ->> 'route', '') not in ('A', 'B') then raise exception 'A generation run needs route A or B.'; end if;
  if coalesce(p ->> 'mode', '') not in ('pilot', 'steady') then raise exception 'A generation run needs mode pilot or steady.'; end if;
  if coalesce(btrim(p ->> 'source_run'), '') = '' then raise exception 'A generation run needs the engine''s run label (source_run).'; end if;
  -- steady state only where Sambit switched it on, for every class of the run (plan §2.7)
  if p ->> 'mode' = 'steady' then
    select bool_and(coalesce((c.value -> (p ->> 'subject') ->> x.cls)::boolean, false)) into steady
      from cms.cms_config c, jsonb_array_elements_text(coalesce(p -> 'classes', '[]')) as x(cls) where c.key = 'gen_steady_state';
    if not coalesce(steady, false) then
      raise exception 'Steady state is not enabled for every class of this run (cms_config gen_steady_state); import only the questions approved in the Mac review pack.';
    end if;
  end if;

  select * into run from cms.cms_generation_runs
   where kind = 'pack' and subject = p ->> 'subject' and source_run = p ->> 'source_run' and status <> 'rolled_back' for update;
  if not found then
    insert into cms.cms_generation_runs (kind, model, params, tokens_in, tokens_out, cost, status, run_code, subject, route, source_run,
                                         engine_version, prompt_hashes, models, cms_commit, snapshot_id, rule_version, topics, mode,
                                         pack_sha256, review_sha256, cost_detail, note)
      values ('pack', coalesce(p ->> 'model', p -> 'models' ->> 'writer', 'unknown'), '{}', (p ->> 'tokens_in')::int, (p ->> 'tokens_out')::int,
              (p ->> 'cost')::numeric, 'importing', cms.cms_mint('GR'), p ->> 'subject', p ->> 'route',
              btrim(p ->> 'source_run'), p ->> 'engine_version', coalesce(p -> 'prompt_hashes', '{}'), coalesce(p -> 'models', '{}'),
              p ->> 'cms_commit', p ->> 'snapshot_id', p ->> 'rule_version',
              coalesce(array(select jsonb_array_elements_text(coalesce(p -> 'topics', '[]'))), '{}'), p ->> 'mode',
              p ->> 'pack_sha256', p ->> 'review_sha256', coalesce(p -> 'cost_detail', '{}'), p ->> 'note')
      returning * into run;
    created := true;
  else
    if run.route <> p ->> 'route' then raise exception 'Run % (%) is route %, not %.', run.run_code, run.source_run, run.route, p ->> 'route'; end if;
    update cms.cms_generation_runs set status = 'importing', mode = p ->> 'mode', pack_sha256 = coalesce(p ->> 'pack_sha256', pack_sha256),
           review_sha256 = coalesce(p ->> 'review_sha256', review_sha256), cms_commit = coalesce(p ->> 'cms_commit', cms_commit),
           cost = coalesce((p ->> 'cost')::numeric, cost), cost_detail = coalesce(p -> 'cost_detail', cost_detail)
     where run_id = run.run_id returning * into run;
  end if;

  insert into cms.cms_imports (kind, file_path, git_commit, file_hash, options)
    values ('generation_pack', coalesce(p -> 'import' ->> 'file_path', run.source_run), p -> 'import' ->> 'git_commit', p -> 'import' ->> 'file_hash',
            coalesce(p -> 'import' -> 'options', '{}') || jsonb_build_object('run_code', run.run_code, 'by', who))
    returning import_id into imp;
  update cms.cms_generation_runs set import_id = coalesce(import_id, imp) where run_id = run.run_id;

  -- new settings of the run: an existing setting of the same subject and name is reused; otherwise created Proposed
  smap := coalesce(run.catalogue_map -> 'settings', '{}');
  for s in select * from jsonb_array_elements(coalesce(p -> 'settings', '[]')) loop
    if smap ? (s ->> 'local_id') then continue; end if;
    if coalesce(btrim(s ->> 'name'), '') = '' then raise exception 'New setting % has no name.', s ->> 'local_id'; end if;
    select setting_id into sid from cms.cms_settings where lower(name) = lower(btrim(s ->> 'name')) and subject = case when run.subject = 'grammar' then 'both' else run.subject end and status <> 'retired';
    -- a setting retired only by a generation rollback comes back as Proposed (one Sambit retired stays retired)
    if sid is null then
      select st.setting_id into sid from cms.cms_settings st
       where lower(st.name) = lower(btrim(s ->> 'name')) and st.subject = case when run.subject = 'grammar' then 'both' else run.subject end and st.status = 'retired'
         and (select r.action from cms.cms_reviews r where r.target_table = 'cms_settings' and r.target_id = st.setting_id order by r.review_id desc limit 1) = 'gen_rollback';
      if sid is not null then
        update cms.cms_settings set status = 'proposed', updated_at = now() where setting_id = sid;
        insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label, import_id)
          values ('catalogue', 'cms_settings', sid, 'restore', 'used again by generation run ' || run.run_code || ' after a rollback',
                  jsonb_build_object('status', jsonb_build_object('before', 'retired', 'after', 'proposed')), uid, 'gen:' || run.run_code, imp);
      end if;
    end if;
    if sid is null then
      if exists (select 1 from cms.cms_settings where lower(name) = lower(btrim(s ->> 'name'))) then
        raise exception 'Setting "%" already exists for another subject or is retired; rename it in the pack.', btrim(s ->> 'name');
      end if;
      lock table cms.cms_settings in share row exclusive mode;
      select 'SET' || lpad((coalesce(max(substring(setting_id from '[0-9]+$')::int), 0) + 1)::text, 3, '0') into sid from cms.cms_settings;
      insert into cms.cms_settings (setting_id, name, description, status, subject, import_id)
        values (sid, btrim(s ->> 'name'), nullif(btrim(coalesce(s ->> 'description', '')), ''), 'proposed', case when run.subject = 'grammar' then 'both' else run.subject end, imp);
      insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label, import_id)
        values ('catalogue', 'cms_settings', sid, 'create', 'new setting from generation run ' || run.run_code || ' (' || run.source_run || ')',
                jsonb_build_object('status', jsonb_build_object('before', null, 'after', 'proposed'), 'name', btrim(s ->> 'name'), 'subject', case when run.subject = 'grammar' then 'both' else run.subject end),
                uid, 'gen:' || run.run_code, imp);
    end if;
    smap := smap || jsonb_build_object(s ->> 'local_id', sid);
    sid := null;
  end loop;
  update cms.cms_generation_runs set catalogue_map = catalogue_map || jsonb_build_object('settings', smap) where run_id = run.run_id;
  -- existing SETs the run maps its scenes to: a setting of the other subject becomes shared ('both'), audited
  shared := coalesce(run.catalogue_map -> 'shared', '{}');
  for sid in select jsonb_array_elements_text(coalesce(p -> 'share_settings', '[]')) loop
    select subject into prev from cms.cms_settings where setting_id = sid and status <> 'retired';
    if prev is null then raise exception 'Setting % is not in the CMS (or retired).', sid; end if;
    if prev in (run.subject, 'both') or run.subject = 'grammar' then continue; end if;   -- 0057: English uses a setting of any subject as it is
    update cms.cms_settings set subject = 'both', updated_at = now() where setting_id = sid;
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label, import_id)
      values ('catalogue', 'cms_settings', sid, 'edit_catalogue', 'shared with ' || run.subject || ': generation run ' || run.run_code || ' maps scenes to it',
              jsonb_build_object('subject', jsonb_build_object('before', prev, 'after', 'both')), uid, 'gen:' || run.run_code, imp);
    shared := shared || jsonb_build_object(sid, prev);
  end loop;
  sid := null;
  update cms.cms_generation_runs set catalogue_map = catalogue_map || jsonb_build_object('shared', shared) where run_id = run.run_id;

  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label, import_id)
    values ('catalogue', 'cms_generation_runs', run.run_code, 'gen_run_open',
            case when created then 'generation run opened' else 'generation run continued' end || ' (' || run.source_run || ', route ' || run.route || ', ' || run.mode || ')',
            jsonb_build_object('status', jsonb_build_object('before', case when created then null else 'continued' end, 'after', 'importing'),
                               'pack_sha256', p ->> 'pack_sha256', 'review_sha256', p ->> 'review_sha256'), uid, 'gen:' || run.run_code, imp);
  return jsonb_build_object('run_id', run.run_id, 'run_code', run.run_code, 'import_id', imp, 'created', created, 'settings', smap, 'shared', shared);
end;
$function$;

-- ---------------------------------------------------------------- one batch: the English writer for a grammar run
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
    if found and gi.status in ('imported', 'held') then
      res := res || jsonb_build_object('local_id', lid, 'status', case when gi.content_hash = hash then 'unchanged' else 'changed' end,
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

-- ---------------------------------------------------------------- place a held-out generated item: the English writer for a grammar run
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
