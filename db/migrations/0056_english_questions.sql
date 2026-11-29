-- English (Grammar) E3: the English question model (plan docs/plan-2026-11-28-english-grammar.md §4; decisions Q1–Q12,
-- Sambit 28 Nov 2026; build brief 29 Nov 2026). Schema cms only; adds only. Science and Math rows are never rewritten.
--
--  Level        question_level smallint 1–5, a NEW version column written by English only (labels 1 Simple · 2 Medium ·
--               3 Complex · 4 Achiever · 5 Super Achiever). science_question_type is untouched. View cms_question_level
--               reads coalesce(question_level, science_question_type) with the subject's label; tier 1–3 School ·
--               4 Achiever · 5 Super Achiever (stored by the version trigger, as Science's).
--  Item type    cms_item_types IT1–IT13 (sheet r31 "Question attributes"); the admin adds, edits or retires, never deletes
--               (cms_save_item_type, audited). One item type per English version (item_type_id).
--  Concepts     cms_version_concepts with involvement 1.0 / 0.5 / 0.2; an English version needs at least one 1.0 (central).
--  Misconception  misconception_id on the version (an item <concept>-M<n> of a tested concept; no free text). Wrong options
--               tagged misconception name an item of a tested concept (cms_version_wrong_answers.misconception_id);
--               concept_error names a tested concept (target_concept_id). New tag l1_interference (all subjects may use it).
--  Formats      + Typed-word, Typed-sentence, Reorder-words, Spot-the-error (Typed-text stays). Accepted forms = accepted[].
--               Reorder-words keeps its tiles and Spot-the-error the sentence's words in word_tiles; Spot-the-error keeps
--               the corrected word in correction (correct = the word to tap).
--  Drivers      reading, steps, inhibition, visual, has_irrelevant_info, is_pure_fact, has_hidden_idea, the setting
--               (shared SET catalogue, any subject, not retired) and setting_familiarity. Attributes stay pending until all
--               eight are set (0 / No allowed where the scale has it).
--  New fields   word_set_id (free text WS-…, Q11), regional_item_rule (copied from a flagged central concept, editable).
--  Approval     (production) level, item type, a central concept, Solution 1, items of tested concepts only, no free-text
--               misconception; Reorder-words / Spot-the-error need their words. The trigger enforces it; the
--               cms_approval_blockers view lists it. Gold stays never publishable (unchanged).
--  Derived      view cms_english_derived (same columns as cms_science_derived + central concepts and item type):
--               load = max(Reading, Steps band) (Science bands), trap level as today, clone group = central concept(s) +
--               item type + setting.
--  Warnings     view cms_english_warnings (shown, never block): regional_wrong_option, low_level_hidden_idea,
--               level5_plain, never_test_central. Same rules in shared/english.ts (a DB test checks TS = SQL).
--  Save         cms_save_english_question(p): create (by hand: Needs review, attributes and originality pending),
--               edit an open draft in place, a new version of an approved / rejected one, or a typo fix (same version).
--               Admin only; audited before → after. cms_apply_save and cms_add_questions are NOT changed.
--
-- CHECKs are only made wider. Nothing is dropped or renamed.

-- ---------------------------------------------------------------- item types
create table cms.cms_item_types (
  item_type_id text primary key check (item_type_id ~ '^IT[0-9]{1,3}$'),
  subject      text not null default 'grammar' check (subject = 'grammar'),
  name         text not null check (length(btrim(name)) between 1 and 120),
  example      text,
  note         text,
  status       text not null default 'active' check (status in ('active', 'retired')),
  sort         int not null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create unique index cms_item_types_name on cms.cms_item_types (lower(name));
alter table cms.cms_item_types enable row level security;
grant select on cms.cms_item_types to authenticated;
create policy cms_admin_only on cms.cms_item_types for all to authenticated
  using (cms.cms_is_admin((select cms.cms_current_uid()))) with check (cms.cms_is_admin((select cms.cms_current_uid())));

-- Grammar sheet r31, tab "Question attributes", rows 43–55 (examples are our own, from the sheet)
insert into cms.cms_item_types (item_type_id, name, example, sort) values
  ('IT1',  'Choose the correct form', 'She ___ (go / goes) to school.', 1),
  ('IT2',  'Fill the blank (typed)', 'Yesterday I ___ (eat) rice. → ate', 2),
  ('IT3',  'Identify / classify', 'Which word is a noun? / Is this sentence a question?', 3),
  ('IT4',  'Spot the error', 'He don''t like milk. → don''t', 4),
  ('IT5',  'Correct the sentence', 'Choose the corrected sentence', 5),
  ('IT6',  'Rewrite / transform', 'Change to the past tense; active → passive', 6),
  ('IT7',  'Combine sentences', 'I was tired. I slept. → I was tired, so I slept.', 7),
  ('IT8',  'Reorder words', 'ball / kicked / Ravi / the', 8),
  ('IT9',  'Match', 'Animal – young one; word – meaning', 9),
  ('IT10', 'Odd one out', 'cat, dog, cow, chair', 10),
  ('IT11', 'Word meaning / relation', 'Synonym, antonym, homophone, idiom meaning', 11),
  ('IT12', 'Passage-based', 'Edit a passage; choose the right word in a paragraph; comprehension; a Grammar question shown with a passage (keeps its own Grammar concept)', 12),
  ('IT13', 'Complete the dialogue / choose the right response', 'A: Thank you for the lovely gift! B: ___ (You''re welcome / Same to you / Sorry)', 13);
insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_label)
select 'catalogue', 'cms_item_types', t.item_type_id, 'create', 'English item types (Grammar sheet r31, Question attributes)',
       jsonb_build_object('before', null, 'after', jsonb_build_object('name', t.name, 'status', t.status)), 'migration 0056'
  from cms.cms_item_types t;

-- ---------------------------------------------------------------- version columns (English only; null on every other row)
alter table cms.cms_question_versions
  add column question_level     smallint check (question_level between 1 and 5),
  add column item_type_id       text references cms.cms_item_types (item_type_id),
  add column word_set_id        text check (word_set_id ~ '^WS-[A-Za-z0-9._-]{1,40}$'),
  add column regional_item_rule text check (regional_item_rule in ('accept_both', 'never_test', 'teach_uk_never_us_wrong')),
  add column misconception_id   text references cms.cms_misconceptions (misconception_id),
  add column word_tiles         text[],
  add column correction         text;
create index cms_question_versions_item_type on cms.cms_question_versions (item_type_id) where item_type_id is not null;

alter table cms.cms_question_versions drop constraint cms_question_versions_format_check;
alter table cms.cms_question_versions add constraint cms_question_versions_format_check check (format in (
  'MCQ-4', 'MCQ-3', 'True/False', 'Typed-number', 'Typed-decimal', 'Typed-fraction', 'Typed-text', 'Typed-time', 'Multi-part',
  'Typed-word', 'Typed-sentence', 'Reorder-words', 'Spot-the-error'));
alter table cms.cms_version_wrong_answers drop constraint cms_version_wrong_answers_tag_check;
alter table cms.cms_version_wrong_answers add constraint cms_version_wrong_answers_tag_check check (tag in (
  'misconception', 'concept_error', 'shortcut', 'partial', 'lost_step', 'used_irrelevant', 'misread', 'unit_slip', 'implausible',
  'l1_interference'));

-- ---------------------------------------------------------------- the version trigger: English fields, tier, attributes, approval
create or replace function cms.cms_version_flags()
  returns trigger
  language plpgsql
  set search_path = ''
as $$
declare
  bank text;
  subj text;
  becoming_approved boolean;
begin
  if tg_op = 'INSERT' and new.created_from = 'edit' then
    new.originality_pending := coalesce((select v.originality_pending from cms.cms_question_versions v
                                          where v.question_id = new.question_id and v.version_no = new.version_no - 1), false);
  end if;
  select q.bank, q.subject into bank, subj from cms.cms_questions q where q.question_id = new.question_id;
  -- 0041 (Q26/Q27): Science question attributes are Science-only; the authored Science tier (level_tier) is retired and frozen
  -- 0056 (E3): setting familiarity and hidden idea are shared with English
  if subj is distinct from 'science' and (new.science_question_type is not null or new.has_experiment is not null or new.science_tier_legacy is not null
       or (subj is distinct from 'grammar' and (new.setting_familiarity is not null or new.has_hidden_idea is not null))) then
    raise exception 'v% of %: Science question type, setting familiarity, hidden idea, experiment and the legacy tier are Science-only fields.', new.version_no, new.question_id;
  end if;
  -- 0056 (E3): the English fields are English-only
  if subj is distinct from 'grammar' and (new.question_level is not null or new.item_type_id is not null or new.word_set_id is not null
       or new.regional_item_rule is not null or new.misconception_id is not null or new.word_tiles is not null or new.correction is not null) then
    raise exception 'v% of %: question level, item type, word set, regional item rule, misconception item, word tiles and correction are English-only fields.', new.version_no, new.question_id;
  end if;
  -- 0042 (Q29): a Science version's tier is derived from its Science question type and stored (as Math's tier is):
  -- type 1–3 → School · 4 → Achiever · 5 → Super Achiever; untyped → none. Math tiers are untouched (shared/derive.ts).
  if subj = 'science' then
    new.tier := case when new.science_question_type between 1 and 3 then 'School' when new.science_question_type = 4 then 'Achiever'
                     when new.science_question_type = 5 then 'Super Achiever' end;
  end if;
  -- 0056 (E3): the same tier rule for English, from its question level
  if subj = 'grammar' then
    new.tier := case when new.question_level between 1 and 3 then 'School' when new.question_level = 4 then 'Achiever'
                     when new.question_level = 5 then 'Super Achiever' end;
  end if;
  if (tg_op = 'INSERT' and new.level_tier is not null) or (tg_op = 'UPDATE' and new.level_tier is distinct from old.level_tier) then
    raise exception 'v% of %: the authored Science tier (L1–L3) is retired and kept read-only in science_tier_legacy (Q27). Set the Science question type instead.', new.version_no, new.question_id;
  end if;
  if new.attributes_pending and new.reading is not null and new.steps is not null and new.inhibition is not null and new.visual is not null
     and (case when subj = 'science' then new.has_irrelevant_info is not null
               when subj = 'grammar' then new.has_irrelevant_info is not null and new.is_pure_fact is not null and new.has_hidden_idea is not null
                                          and new.setting_familiarity is not null
               else new.working_memory is not null and new.strategy is not null and new.math_difficulty is not null end) then
    new.attributes_pending := false;
  end if;
  becoming_approved := new.status = 'approved' and (tg_op = 'INSERT' or old.status is distinct from 'approved');
  if becoming_approved then
    if new.originality_pending then
      raise exception 'v% of % can''t be approved yet: its originality check is pending (run the pending originality check from the Mac).',
        new.version_no, new.question_id;
    end if;
    if coalesce(bank, 'production') = 'production' then
      if new.image_status = 'needs_image' then
        raise exception 'v% of % can''t be approved yet: its picture is pending (a picture is needed and not added yet).', new.version_no, new.question_id;
      end if;
      if new.attributes_pending then
        raise exception 'v% of % can''t be approved yet: its attributes are pending (edit it and fill in the signature).', new.version_no, new.question_id;
      end if;
      -- Science (0035, Sambit 16 Nov 2026): Solution 1, one confirmed primary row, misconceptions only as items of its own rows
      if subj = 'science' then
        if new.science_question_type is null then
          raise exception 'v% of % can''t be approved yet: its Science question type is not set (1 Fact · 2 Basic understanding · 3 Curiosity/application · 4 Achiever · 5 Super Achiever).', new.version_no, new.question_id;
        end if;
        if exists (select 1 from cms.cms_version_wrong_answers w where w.version_id = new.version_id and w.tag = 'concept_error'
                     and (w.target_row_id is null or not exists (select 1 from cms.cms_question_content_rows l where l.version_id = new.version_id and l.row_id = w.target_row_id))) then
          raise exception 'v% of % can''t be approved yet: a wrong option tagged concept error needs a target row from its own content rows.', new.version_no, new.question_id;
        end if;
        if not exists (select 1 from cms.cms_version_solutions s where s.version_id = new.version_id and s.slot = 1 and btrim(s.text) <> '') then
          raise exception 'v% of % can''t be approved yet: Solution 1 is empty (answer + short reasoning from its content rows).', new.version_no, new.question_id;
        end if;
        if (select count(*) from cms.cms_question_content_rows l where l.version_id = new.version_id and l.rank = 'primary' and not l.rank_proposed) <> 1 then
          raise exception 'v% of % can''t be approved yet: it needs one confirmed primary content row (confirm the proposed primary).', new.version_no, new.question_id;
        end if;
        if btrim(coalesce(new.misconception_targeted, '')) <> '' then
          raise exception 'v% of % can''t be approved yet: its misconception is free text; pick an item of its content rows.', new.version_no, new.question_id;
        end if;
        if new.misconception_row_id is not null and not exists (
             select 1 from cms.cms_row_misconceptions m join cms.cms_question_content_rows l on l.row_id = m.row_id and l.version_id = new.version_id
              where m.row_id = new.misconception_row_id and m.item_no = new.misconception_item_no and m.status = 'active') then
          raise exception 'v% of % can''t be approved yet: its misconception % #% is not an active item of its content rows (approve the item in Proposed first).',
            new.version_no, new.question_id, new.misconception_row_id, new.misconception_item_no;
        end if;
        if exists (select 1 from cms.cms_version_wrong_answers w where w.version_id = new.version_id and w.tag = 'misconception'
                     and (w.mc_row_id is null or not exists (
                       select 1 from cms.cms_row_misconceptions m join cms.cms_question_content_rows l on l.row_id = m.row_id and l.version_id = new.version_id
                        where m.row_id = w.mc_row_id and m.item_no = w.mc_item_no and m.status = 'active'))) then
          raise exception 'v% of % can''t be approved yet: a wrong option''s misconception is not an active item of its content rows.', new.version_no, new.question_id;
        end if;
      end if;
      -- English (0056, E3): one reason at a time, in the order cms_english_blockers lists them
      if subj = 'grammar' then
        perform 1 from cms.cms_english_blockers(new) b limit 1;
        if found then
          raise exception 'v% of % can''t be approved yet: %.', new.version_no, new.question_id,
            (select b.message from cms.cms_english_blockers(new) b limit 1);
        end if;
      end if;
    end if;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------- English approval blockers (one place; trigger + view)
-- Reads the version's child rows by version_id, so it sees the state at the moment of approval.
create function cms.cms_english_blockers(v cms.cms_question_versions)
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
  ) x order by x.ord;
$$;
revoke execute on function cms.cms_english_blockers(cms.cms_question_versions) from public;
grant execute on function cms.cms_english_blockers(cms.cms_question_versions) to authenticated;

-- ---------------------------------------------------------------- the shared 1–5 level (Q2)
create view cms.cms_question_level with (security_invoker = true) as
select v.version_id, v.question_id, v.version_no, q.subject,
       coalesce(v.question_level, v.science_question_type)::smallint as level_1_5,
       case coalesce(v.question_level, v.science_question_type)
         when 1 then case q.subject when 'science' then 'Fact' else 'Simple' end
         when 2 then case q.subject when 'science' then 'Basic understanding' else 'Medium' end
         when 3 then case q.subject when 'science' then 'Curiosity/application' else 'Complex' end
         when 4 then 'Achiever' when 5 then 'Super Achiever' end as level_label,
       case when coalesce(v.question_level, v.science_question_type) between 1 and 3 then 'School'
            when coalesce(v.question_level, v.science_question_type) = 4 then 'Achiever'
            when coalesce(v.question_level, v.science_question_type) = 5 then 'Super Achiever' end as tier
  from cms.cms_question_versions v
  join cms.cms_questions q on q.question_id = v.question_id and q.subject in ('science', 'grammar');
grant select on cms.cms_question_level to authenticated;

-- ---------------------------------------------------------------- derived values (same formulas as shared/english.ts)
create view cms.cms_english_derived with (security_invoker = true) as
select v.version_id, v.question_id, v.version_no,
       mk.n as markers, mk.list as marker_list,
       sb.band as steps_band,
       case when v.reading is null and sb.band is null then null else greatest(coalesce(v.reading, 0), coalesce(sb.band, 0)) end as load,
       case when v.reading is null and sb.band is null then null
            when v.reading is not null and v.reading >= coalesce(sb.band, 0) then 'reading' else 'multi_step' end as load_driver,
       case when exists (select 1 from cms.cms_version_wrong_answers w where w.version_id = v.version_id and w.tag = 'misconception') then 2
            when exists (select 1 from cms.cms_version_wrong_answers w where w.version_id = v.version_id and w.tag = 'shortcut') then 1 else 0 end as trap_level,
       null::text as primary_row_id,
       case when v.item_type_id is null or cc.ids is null then null::text
            else md5(concat_ws('|', 'grammar', cc.ids, v.item_type_id, coalesce(q.setting_id, 'bare'))) end as clone_key,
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
grant select on cms.cms_english_derived to authenticated;

-- ---------------------------------------------------------------- review warnings (shown, never block)
-- regional_wrong_option   a wrong option holds (as a whole word or phrase, any case) an other-locale form of a flagged tested concept
-- low_level_hidden_idea   level 1–2 with Hidden idea = Y
-- level5_plain            level 5 with no Hidden idea and Inhibition < 2
-- never_test_central      a "Never test" concept is a central (1.0) concept
create function cms.cms_word_in(hay text, needle text)
  returns boolean
  language sql
  immutable
  set search_path = ''
as $$
  select hay is not null and btrim(coalesce(needle, '')) <> ''
     and lower(hay) ~ ('(^|[^[:alnum:]''])' || regexp_replace(lower(btrim(needle)), '([.^$*+?()\[\]{}|\\-])', '\\\1', 'g') || '($|[^[:alnum:]''])');
$$;
grant execute on function cms.cms_word_in(text, text) to authenticated;

create view cms.cms_english_warnings with (security_invoker = true) as
with ver as (
  select v.* from cms.cms_question_versions v join cms.cms_questions q on q.question_id = v.question_id and q.subject = 'grammar'
), wrong as (
  -- wrong options of an MCQ, and the tagged wrong answers of a typed one
  select o.version_id, o.text from cms.cms_version_options o join ver on ver.version_id = o.version_id where not o.is_correct
  union
  select w.version_id, w.value from cms.cms_version_wrong_answers w join ver on ver.version_id = w.version_id where w.option_position is null
)
select ver.version_id, ver.question_id, ver.version_no, x.code, x.message, x.detail
  from ver
  cross join lateral (
    select 1 as ord, 'regional_wrong_option'::text as code,
           format('wrong option "%s" is the other-locale form of a flagged concept (%s, %s)', w.text, c.concept_id,
                  case c.regional_item_rule when 'accept_both' then 'accept both' when 'never_test' then 'never test' else 'teach UK/India, never make the US form wrong' end) as message,
           c.concept_id || ': ' || f as detail
      from wrong w
      join cms.cms_version_concepts vc on vc.version_id = w.version_id
      join cms.cms_concepts c on c.concept_id = vc.concept_id and c.regional_flag
      cross join lateral unnest(coalesce(c.regional_other_forms, '{}')) f
     where w.version_id = ver.version_id and cms.cms_word_in(w.text, f)
    union all
    select 2, 'low_level_hidden_idea', 'level ' || ver.question_level || ' (School) with a hidden idea: hidden ideas belong mainly to level 5', null
     where ver.question_level in (1, 2) and coalesce(ver.has_hidden_idea, false)
    union all
    select 3, 'level5_plain', 'level 5 (Super Achiever) with no hidden idea and Inhibition ' || coalesce(ver.inhibition::text, 'not set') || ' (below 2)', null
     where ver.question_level = 5 and not coalesce(ver.has_hidden_idea, false) and coalesce(ver.inhibition, 0) < 2
    union all
    select 4, 'never_test_central', format('central concept %s is "never test" (regional rule)', c.concept_id), c.concept_id
      from cms.cms_version_concepts vc join cms.cms_concepts c on c.concept_id = vc.concept_id and c.regional_item_rule = 'never_test'
     where vc.version_id = ver.version_id and vc.involvement = 1.0
  ) x;
grant select on cms.cms_english_warnings to authenticated;

-- ---------------------------------------------------------------- the list view: English clone groups, level and item type
-- 0042's view; changes: clone_key gets an English branch, markers read English too, and two columns are appended.
create or replace view cms.cms_question_list with (security_invoker = true) as
select q.question_id, q.bank, q.subject, q.file_key, q.chapter_id, q.topic_id, q.class, q.class_override, q.typical_set_id,
       q.pattern_id, q.clone_batch_id, q.current_version, q.approved_version, q.retired_at, v.version_id, v.status, v.text,
       v.format, v.math_difficulty, v.tier, v.strategy, v.load, v.trap_level, v.created_from, v.created_at as version_created_at,
       g.use as gold_use,
       q.bank = 'production' and q.retired_at is null and (v.status <> 'rejected' or q.approved_version is not null) as counted,
       q.level, coalesce(q.level, q.class) as effective_level, q.setting_id,
       case when q.subject = 'science' then sd.clone_key
            when q.subject = 'grammar' then ed.clone_key
            when q.pattern_id is null or v.attributes_pending then null::text
            else md5(concat_ws('|', q.pattern_id, v.math_difficulty, v.is_pure_fact, v.reading, v.has_irrelevant_info, v.steps, v.working_memory,
                               v.inhibition, v.visual, v.strategy, v.strategy_type, v.strategy_type_2, v.insight_id,
                               (select string_agg(c.part_label || ':' || c.concept_id || ':' || c.involvement::text, ',' order by c.part_label, c.concept_id)
                                  from cms.cms_version_concepts c where c.version_id = v.version_id)))
       end as clone_key,
       v.attributes_pending, v.originality_pending, v.image_status = 'needs_image' as image_pending,
       v.import_id, case when v.created_from = 'upload' then i.file_path end as upload_file,
       case when v.created_from = 'upload' then i.started_at end as uploaded_at,
       -- 0042 (Q29/Q34): Science question type and markers, for Browse filters (columns appended; Math rows get null)
       v.science_question_type, coalesce(sd.markers, ed.markers) as markers,
       -- 0056 (E3): English question level and item type (appended; null on Math and Science rows)
       v.question_level, v.item_type_id
from cms.cms_questions q
join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version
left join cms.cms_gold_meta g on g.question_id = q.question_id
left join cms.cms_imports i on i.import_id = v.import_id
left join cms.cms_science_derived sd on sd.version_id = v.version_id
left join cms.cms_english_derived ed on ed.version_id = v.version_id;

-- ---------------------------------------------------------------- the blockers view: English reasons appended (same columns)
create or replace view cms.cms_approval_blockers with (security_invoker = true) as
with cur as (
  select q.question_id, q.subject, q.class, q.chapter_id, q.topic_id, v.version_id, v.version_no, v.status, v.originality_pending, v.attributes_pending,
         v.image_status, v.misconception_targeted, v.misconception_row_id, v.misconception_item_no, v.created_from
    from cms.cms_questions q
    join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version
   where q.bank = 'production' and q.retired_at is null and v.status in ('draft', 'in_review')
), latest as (
  select distinct on (c.version_id) c.version_id, c.result, c.field, c.closest_ref
    from cms.cms_originality_checks c join cur on cur.version_id = c.version_id
   order by c.version_id, c.check_id desc
)
select cur.question_id, cur.subject, cur.class, cur.chapter_id, cur.topic_id, cur.version_no, cur.status, r.reason, r.detail
  from cur
  cross join lateral (
    select 'originality_pending'::text as reason, null::text as detail where cur.originality_pending
    union all
    select 'near_copy_no_override', l.closest_ref from latest l
     where l.version_id = cur.version_id and l.result = 'near_copy'
       and not exists (select 1 from cms.cms_override_requests o where o.version_id = cur.version_id and o.status = 'approved' and (l.field is null or o.field = l.field))
    union all
    select 'picture_pending', null where cur.image_status = 'needs_image'
    union all
    select 'image_to_check', null where cur.image_status = 'to_check'
    union all
    select 'attributes_pending', null where cur.attributes_pending
    union all
    select 'science_solution1_empty', null where cur.subject = 'science'
       and not exists (select 1 from cms.cms_version_solutions s where s.version_id = cur.version_id and s.slot = 1 and btrim(s.text) <> '')
    union all
    select 'science_primary_not_confirmed',
           (select 'rejected: ' || string_agg(l.row_id, ', ' order by l.row_id) from cms.cms_question_content_rows l where l.version_id = cur.version_id and l.primary_rejected)
     where cur.subject = 'science'
       and (select count(*) from cms.cms_question_content_rows l where l.version_id = cur.version_id and l.rank = 'primary' and not l.rank_proposed) <> 1
       and not (cur.created_from = 'generation'
                and not exists (select 1 from cms.cms_question_content_rows l where l.version_id = cur.version_id and l.rank = 'primary' and not l.rank_proposed)
                and (select count(*) from cms.cms_question_content_rows l where l.version_id = cur.version_id and l.rank = 'primary' and l.rank_proposed) = 1)
    union all
    select 'science_free_text_misconception', null where cur.subject = 'science' and btrim(coalesce(cur.misconception_targeted, '')) <> ''
    union all
    select 'science_item_not_active', cur.misconception_row_id || ' #' || cur.misconception_item_no where cur.subject = 'science' and cur.misconception_row_id is not null
       and not exists (select 1 from cms.cms_row_misconceptions m join cms.cms_question_content_rows l on l.row_id = m.row_id and l.version_id = cur.version_id
                        where m.row_id = cur.misconception_row_id and m.item_no = cur.misconception_item_no and m.status = 'active')
    union all
    select 'science_wrong_option_item_not_active', null where cur.subject = 'science'
       and exists (select 1 from cms.cms_version_wrong_answers w where w.version_id = cur.version_id and w.tag = 'misconception'
                     and (w.mc_row_id is null or not exists (
                       select 1 from cms.cms_row_misconceptions m join cms.cms_question_content_rows l on l.row_id = m.row_id and l.version_id = cur.version_id
                        where m.row_id = w.mc_row_id and m.item_no = w.mc_item_no and m.status = 'active')))
    union all
    select 'science_type_missing', null where cur.subject = 'science'
       and (select v.science_question_type from cms.cms_question_versions v where v.version_id = cur.version_id) is null
    union all
    select 'science_concept_error_row_not_linked', null where cur.subject = 'science'
       and exists (select 1 from cms.cms_version_wrong_answers w where w.version_id = cur.version_id and w.tag = 'concept_error'
                     and (w.target_row_id is null or not exists (select 1 from cms.cms_question_content_rows l where l.version_id = cur.version_id and l.row_id = w.target_row_id)))
    union all
    -- 0056 (E3): English
    select b.code, b.detail from cms.cms_question_versions v cross join lateral cms.cms_english_blockers(v) b
     where cur.subject = 'grammar' and v.version_id = cur.version_id
  ) r;

-- ---------------------------------------------------------------- item types: add, edit, retire, restore (never delete)
-- p = { action: create | edit | retire | restore, item_type_id?, name?, example?, note?, reason? }
create function cms.cms_save_item_type(p jsonb)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  t cms.cms_item_types;
  before jsonb;
  id text;
  act text := p ->> 'action';
begin
  if not cms.cms_is_admin(uid) then raise exception 'Only the CMS admin can change item types.' using errcode = '42501'; end if;
  if act = 'create' then
    if coalesce(btrim(p ->> 'name'), '') = '' then raise exception 'An item type needs a name.'; end if;
    lock table cms.cms_item_types in share row exclusive mode;
    select 'IT' || (coalesce(max(substring(item_type_id from 3)::int), 0) + 1) into id from cms.cms_item_types;
    insert into cms.cms_item_types (item_type_id, name, example, note, sort)
      values (id, btrim(p ->> 'name'), nullif(btrim(coalesce(p ->> 'example', '')), ''), nullif(btrim(coalesce(p ->> 'note', '')), ''),
              (select coalesce(max(sort), 0) + 1 from cms.cms_item_types))
      returning * into t;
    before := null;
  else
    select * into t from cms.cms_item_types where item_type_id = p ->> 'item_type_id' for update;
    if not found then raise exception 'Item type % does not exist.', p ->> 'item_type_id'; end if;
    before := to_jsonb(t) - 'updated_at' - 'created_at';
    if act = 'edit' then
      if coalesce(btrim(p ->> 'name'), '') = '' then raise exception 'An item type needs a name.'; end if;
      update cms.cms_item_types set name = btrim(p ->> 'name'), example = nullif(btrim(coalesce(p ->> 'example', '')), ''),
             note = nullif(btrim(coalesce(p ->> 'note', '')), ''), updated_at = now() where item_type_id = t.item_type_id returning * into t;
    elsif act in ('retire', 'restore') then
      update cms.cms_item_types set status = case act when 'retire' then 'retired' else 'active' end, updated_at = now()
       where item_type_id = t.item_type_id returning * into t;
    else
      raise exception 'Unknown item type action "%".', act;
    end if;
  end if;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
    values ('catalogue', 'cms_item_types', t.item_type_id, case act when 'create' then 'create' when 'edit' then 'edit_catalogue' else act end,
            nullif(btrim(coalesce(p ->> 'reason', '')), ''), jsonb_build_object('before', before, 'after', to_jsonb(t) - 'updated_at' - 'created_at'), uid, 'Sambit');
  return to_jsonb(t);
end;
$$;
revoke execute on function cms.cms_save_item_type(jsonb) from public;
grant execute on function cms.cms_save_item_type(jsonb) to authenticated;

-- ---------------------------------------------------------------- an English version as one JSON (audit before → after, change test)
create function cms.cms_english_state(p_version_id bigint)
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
    'author_notes', v.author_notes,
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
revoke execute on function cms.cms_english_state(bigint) from public;
grant execute on function cms.cms_english_state(bigint) to authenticated;

-- The structure fingerprint: everything but wording (text, solution, hints, why, notes). A typo fix keeps it.
create function cms.cms_english_structure_hash(s jsonb)
  returns text
  language sql
  immutable
  set search_path = ''
as $$
  select encode(sha256(convert_to((s - 'text' - 'solution_1' - 'hints' - 'author_notes' - 'figure_description'
                                     || jsonb_build_object('options', coalesce((select jsonb_agg(o - 'text' || jsonb_build_object('t', o ->> 'text')) from jsonb_array_elements(s -> 'options') o), '[]'),
                                                           'wrong', coalesce((select jsonb_agg(w - 'why') from jsonb_array_elements(s -> 'wrong') w), '[]')))::text, 'UTF8')), 'hex');
$$;

-- ---------------------------------------------------------------- the English save (admin only; audited before → after)
-- p = { mode: create | edit | typo_fix, question_id?, base_version_no?, topic_id, level (1–6, the class it is written for), reason?,
--       setting_id?, text, format, options?: [{text, correct}], correct?, accepted?: [], word_tiles?: [], correction?,
--       question_level?, item_type_id?, reading?, steps?, inhibition?, visual?, irrelevant_info?, is_pure_fact?, hidden_idea?,
--       setting_familiarity?, word_set_id?, regional_item_rule? (absent = copied from a flagged central concept), misconception_id?,
--       duration_s?, picture_needed?, figure_description?, author_notes?,
--       concepts: [{concept_id, involvement}], wrong: [{position? | value?, tag, misconception_id?, target_concept_id?, why?}],
--       hints: [text ≤ 3], solution_1 }
-- edit: an open (draft / Needs review) version is changed in place; an approved or rejected one gets a new version (draft).
create function cms.cms_save_english_question(p jsonb)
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
revoke execute on function cms.cms_save_english_question(jsonb) from public;
grant execute on function cms.cms_save_english_question(jsonb) to authenticated;
revoke execute on function cms.cms_english_structure_hash(jsonb) from public;
