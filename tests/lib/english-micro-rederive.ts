// English micro-concepts + passage support (0086): the bodies 0086 re-creates, as their previous migration text plus ONLY
// these substitutions. tests/english-micro.test.ts re-derives each from the earlier migration and checks 0086 holds exactly that.
// (Same method as 0065 / 0066: tests/lib/passage-rederive.ts.)

/** [migration the body comes from, name, substitutions [from, to] applied in order; each must match exactly once] */
export const REDERIVED_0086: [string, string, [string, string][]][] = [
  // 3. English options are compared by their exact text (case and punctuation count): "isn't" / "is'nt" / "Isn't" are 3 options.
  ['0057_english_packs.sql', 'cms_gen_write_item_english', [
    ["    if (select count(distinct lower(btrim(o))) from jsonb_array_elements_text(opts) o) <> nopt then raise exception 'Item %: two options are the same.', lid; end if;",
     "    -- 0086: exact text (case and punctuation count), so \"isn't\" / \"is'nt\" / \"Isn't\" are three different options\n"
     + "    if (select count(distinct btrim(o)) from jsonb_array_elements_text(opts) o) <> nopt then raise exception 'Item %: two options are the same.', lid; end if;"],
  ]],
  ['0065_passage_questions.sql', 'cms_save_english_question', [
    ["    if (select count(distinct lower(btrim(o ->> 'text'))) from jsonb_array_elements(opts) o) <> nopt then raise exception 'Two options are the same.'; end if;",
     "    -- 0086: exact text (case and punctuation count)\n"
     + "    if (select count(distinct btrim(o ->> 'text')) from jsonb_array_elements(opts) o) <> nopt then raise exception 'Two options are the same.'; end if;"],
  ]],
  // 5. Passages: a passage may serve more classes (extra_classes); each question keeps its place in its class's set (passage_position)
  ['0066_passage_import.sql', 'cms_gen_import_passage', [
    ['  err text;\n', '  err text;\n  bad text;\n'],
    ["        insert into cms.cms_passages (passage_id, class, locale, current_version) values (pid, (pg ->> 'class')::int, coalesce(pg ->> 'locale', 'IN'), 1);",
     "        -- 0086: the other classes the passage serves (each class has its own questions)\n"
     + "        if exists (select 1 from jsonb_array_elements_text(coalesce(pg -> 'extra_classes', '[]')) x where x !~ '^[1-6]$' or x::int = (pg ->> 'class')::int) then\n"
     + "          raise exception 'extra classes are 1–6 and not the passage''s own class';\n"
     + "        end if;\n"
     + "        insert into cms.cms_passages (passage_id, class, locale, current_version, extra_classes)\n"
     + "          values (pid, (pg ->> 'class')::int, coalesce(pg ->> 'locale', 'IN'), 1,\n"
     + "                  cms.cms_class_set(array(select x::smallint from jsonb_array_elements_text(coalesce(pg -> 'extra_classes', '[]')) x)));"],
    ["      if (r ->> 'level')::int <> ps.class then raise exception 'question % is for Class %, its passage % for Class %', q ->> 'local_id', r ->> 'level', pid, ps.class; end if;\n"
     + "      update cms.cms_questions set passage_id = pid where question_id = r ->> 'question_id';",
     "      if not ((r ->> 'level')::int = ps.class or (r ->> 'level')::int = any (ps.extra_classes)) then\n"
     + "        raise exception 'question % is for Class %, its passage % for Class %', q ->> 'local_id', r ->> 'level', pid, array_to_string(array[ps.class] || ps.extra_classes, ', ');\n"
     + "      end if;\n"
     + "      -- 0086: reading order inside its class's set = the order of the set in the pack, after any question already there\n"
     + "      update cms.cms_questions set passage_id = pid,\n"
     + "             passage_position = (select coalesce(max(x.passage_position), 0) + 1 from cms.cms_questions x where x.passage_id = pid and x.level = (r ->> 'level')::int)\n"
     + "       where question_id = r ->> 'question_id';"],
    ["      raise exception 'the set has % question(s); Class % needs at least %', n_new, ps.class, coalesce((s ->> 'min_questions')::int, 1);\n    end if;\n",
     "      raise exception 'the set has % question(s); Class % needs at least %', n_new, ps.class, coalesce((s ->> 'min_questions')::int, 1);\n    end if;\n"
     + "    -- 0086: a new passage serving several classes needs each class's minimum (min_by_class {class: min}, from the settings)\n"
     + "    if made and jsonb_typeof(s -> 'min_by_class') = 'object' then\n"
     + "      select format('Class %s has %s question(s) in the set; it needs at least %s', k.key, n.n, k.value) into bad\n"
     + "        from jsonb_each_text(s -> 'min_by_class') k\n"
     + "        cross join lateral (select count(*)::int as n from cms.cms_questions x where x.question_id = any (qids) and x.level = k.key::int) n\n"
     + "       where n.n < k.value::int order by k.key limit 1;\n"
     + "      if bad is not null then raise exception '%', bad; end if;\n"
     + "    end if;\n"],
  ]],
  ['0067_passage_review_views.sql', 'cms_passage_list', [
    ['       coalesce(qc.live, 0) as questions_live, coalesce(qc.approved, 0) as questions_approved, coalesce(qc.recheck, 0) as questions_recheck\n',
     '       coalesce(qc.live, 0) as questions_live, coalesce(qc.approved, 0) as questions_approved, coalesce(qc.recheck, 0) as questions_recheck,\n'
     + '       p.extra_classes   -- 0086\n'],
  ]],
  ['0067_passage_review_views.sql', 'cms_passage_question_list', [
    ['       exists (select 1 from cms.cms_passage_questions_to_recheck r where r.question_id = q.question_id) as needs_recheck\n',
     '       exists (select 1 from cms.cms_passage_questions_to_recheck r where r.question_id = q.question_id) as needs_recheck,\n'
     + '       q.passage_position   -- 0086\n'],
  ]],
  ['0065_passage_questions.sql', 'cms_passage_ready_questions', [
    ['       pv.image_path as passage_image_path, pv.word_count, av.comprehension_level, q.class, q.level, q.topic_id, q.locale\n',
     '       pv.image_path as passage_image_path, pv.word_count, av.comprehension_level, q.class, q.level, q.topic_id, q.locale,\n'
     + '       q.passage_position   -- 0086: reading order inside the set of its class (q.level)\n'],
  ]],
  // 6. English micro-concepts and their links never feed the class levels (Math-book based): the touch triggers skip them
  ['0083_levels_incremental.sql', 'cms_levels_touch_links', [
    ["  elsif tg_op = 'INSERT' then ids := array(select n.question_id from new_rows n);\n"
     + "  elsif tg_op = 'DELETE' then ids := array(select o.question_id from old_rows o);\n"
     + "  else ids := array(select n.question_id from new_rows n union select o.question_id from old_rows o);\n"
     + "  end if;\n",
     "  elsif tg_op = 'INSERT' then ids := array(select n.question_id from new_rows n);\n"
     + "  elsif tg_op = 'DELETE' then ids := array(select o.question_id from old_rows o);\n"
     + "  else ids := array(select n.question_id from new_rows n union select o.question_id from old_rows o);\n"
     + "  end if;\n"
     + "  -- 0086: hand links of English (or any non-Math) questions feed no class level\n"
     + "  if tg_table_name = 'cms_question_micro_concepts' then\n"
     + "    ids := array(select x from unnest(ids) x where exists (select 1 from cms.cms_questions q where q.question_id = x and q.subject = 'math'));\n"
     + "  end if;\n"],
  ]],
  ['0083_levels_incremental.sql', 'cms_levels_touch_micro', [
    ["                    where (n.status, n.concept_id, n.micro_id) is distinct from (o.status, o.concept_id, o.micro_id));\n  end if;\n",
     "                    where (n.status, n.concept_id, n.micro_id) is distinct from (o.status, o.concept_id, o.micro_id));\n  end if;\n"
     + "  -- 0086: micro-concepts of English (or any non-Math) concepts feed no class level\n"
     + "  ks := array(select x from unnest(ks) x where not exists (select 1 from cms.cms_micro_concepts m join cms.cms_concepts c on c.concept_id = m.concept_id\n"
     + "                                                           where m.micro_id = x and c.subject <> 'math'));\n"],
  ]],
];
