# English micro-concepts + passage support (0086): decisions

Sambit's unattended brief of 25–26 Dec 2026. Built in worktree `~/WitoScope/witoscope-cms-english-micro`, branch
`english-micro-0086` (from origin/main c717216). Nothing written to the real CMS; read-only checks only, as `cms_reader`.
Each decision says whether it was **given** (in the brief), **found** (in the code / data) or **guessed** (my choice; flagged).

## Setup

- D1 (found) Real is at 0085 (read-only, 25 Dec 23:30 IST), so the migration is **0086**. Rehearsal copy: the latest real backup
  `CMS-backups/real-cms-2026-12-25-before-mc15-c5-reimport.dump` (25 Dec 09:01 IST) restored into the local scratch database
  `cms_en86_base` (48,926 questions, same as real at the time of the check). Real has one import after that dump (#2673, the
  MC15 C5 re-import); the counts below were taken on the copy, so real counts can differ by that import.
- D2 (guessed) Scratch databases are named `cms_en86_*`, not `cms_rehearsal`, so another session's rehearsal is never overwritten.

## A. Migration 0086

- D3 (given) Types `rule`, `exception`, `usage` added; Base → `base_skill`, Misconception → `misconception`.
- D4 (given + guessed) Role `additional` added. The rule "exactly 1 primary, at most 1 secondary, any number of additional" is
  enforced **for English questions only**, by a deferred constraint trigger (checked at commit). *Guessed:* Math keeps its current
  rule (at most 1 primary, any secondaries), because the Math pack format allows several secondaries and the brief asks for
  Math/Science behaviour unchanged. Real today: 0 questions with more than 1 secondary.
- D5 (guessed) Confidence `low` added to the link CHECK. The run's `mappings.csv` has 272 links with confidence "low" (all on
  existing questions); keeping the value is more useful for review than folding it into "medium" or dropping it. Blank → null.
- D6 (given + found) Option distinctness for English = exact text after trimming spaces (case and punctuation count). It lives in
  two database functions (`cms_gen_write_item_english`, `cms_save_english_question`) and in two TS checks (`englishProblems` had
  none; `english-gold.ts` had the case-blind one). The Math (`cms_gen_write_item_math`, `mathProblems`), Science/generic
  (`cms_gen_write_item`) and discovery checks are unchanged. The English screens have no option check of their own (the
  database function is the check). Note: in today's offline set no question has options that differ only in case, so this
  rule changes no count in this load; it unblocks future items.
- D7 (found) Pictures for English need **no database change**: the English writer already turns `figure_needed` into
  `image_status = needs_image` ("Image needed") and stores the description, and `gen:import` already sends every structured
  brief (shown, style, must_not_show, layout, labels A–D) through `cms_gen_set_briefs`, which is subject-free. Only the English
  pack type and schema had to accept `figure_brief`. The 922 briefs in the run are `image-briefs/1` and all fit
  `cms_image_brief_problem` (layout single 637, row4 282, grid2x2 3; 286 with labels A–D = option pictures as labelled panels).
- D8 (found + guessed) Passages: the live model had **one class per passage** and no order. Added `cms_passages.extra_classes`
  (the other classes the passage serves) and `cms_questions.passage_position` (reading order inside the class's set, from the
  pack order, after any question already there). *Guessed:* the "question's class" for its set is `cms_questions.level` (the class
  the question is written for), because that is what the passage import already compares to the passage's class; for English
  `cms_questions.class` is the topic's home class. No batch is stored anywhere (checked: the pack's `passage_question_counts`
  max is a warning only).
- D9 (guessed) A new passage with extra classes needs each class's minimum number of questions (`min_by_class`, from
  `passage_question_counts`), as a one-class passage already needs its class's minimum.
- D10 (given + found) Class levels: `cms_micro_level_universe` already reads Math concepts only, so English rows never had a level;
  but inserting English micro-concepts / links still marked them "dirty" and would have triggered a full recalculation (over 500
  keys / 2,000 questions) on every import commit. The two touch triggers now skip non-Math rows.
- D11 (found) Re-created bodies follow the 0065/0066 method: previous migration text + listed substitutions
  (`tests/lib/english-micro-rederive.ts`), checked by `tests/english-micro.test.ts`.

## Converter and load tools (26 Dec 2026)
- D12 (given + guessed) The 963 workbook sample MCQs (WS-…, after the 11 excluded) are loaded **as questions** with the run's
  questions: `mappings.csv` links them (primary = their micro-concept, marked `is_sample`), and the run's report says a sample
  becomes a question on upload. Their topic is the concept's topic and their class / level the concept's first-taught class
  (*guessed*); their attributes (item type, drivers, duration) are left pending for review. Total questions: 12,782 − 0
  excluded run items in the final file + 963 samples = **13,745** (the 95 excluded run-1 items are not in `new_questions.jsonl`).
- D13 (found) 77 run-2 questions have inhibition **4**; the CMS scale is 0–3 (DB check and pack schema). Loaded as **3**, each
  noted in `notes/question_notes.csv`. 108 questions have an expected duration of **45 s**; the CMS allows 30/60/90/120, so
  they are loaded as **60 s**, noted the same way. 185 notes in all.
- D14 (given + guessed) Exactly one Base per concept: 8 run proposals typed Base sit on concepts that already have their Base
  (GT0009-C05-P01, GT0036-C03-P02, GT0038-C01-P01, GT0052-C02-P01, GT0085-C04-P01, GT0090-C01-P01, GT0091-C02-P01,
  GT0160-C02-P01). They are loaded as **Rule** with a note "decide which is the Base" (`notes/flagged_proposals.csv`).
  Result: 1,036 micro-concepts on 607 concepts: base_skill 607, rule 308, exception 24, usage 36, misconception 61; all Proposed.
- D15 (found) New concepts: the rule is the Base micro-concept's plain statement; the misconception item is the Misconception
  micro-concept where there is one (11 of 16), else the most common wrong option of the concept's central questions. For
  NEW-01 every wrong option occurs once, so its drafted item is weak ("Chooses …, seen in 1 of its questions"): **flagged for
  review** in `concepts/new_concepts_review.csv`. `proposed_concepts.csv` is header-only today; the converter stops if it ever
  has rows (not handled).
- D16 (found) Topic–class links: recomputed at run time from the new concepts' classes. Result = exactly the 8 the brief lists
  (GT0003 +1, GT0144 +2/+4, GT0155 +1/+2, GT0177 +6, GT0164 +3/+4). "Recompute for all" is done as a **report**: active English
  concepts whose classes their topic lacks — 0 today. Existing link rows are kept as they are; new rows say source
  "English micro-concepts load" and which concept needs them.
- D17 (found) Concept IDs are given by the CMS (`cms_save_grammar_concept`, next free number per topic, reservations counted),
  so NEW-xx → real is known only after the catalogue step on real. The load therefore runs in stages: `english:build` (files with
  placeholders) → `english:concepts` (writes `concept-map-<target>.csv`) → `english:swap --stage concepts` → micro-concepts →
  packs → `english:swap --stage links` (run IDs → GQ from `cms_generation_items`) → links. Provisional IDs from the read-only check
  of real today: NEW-01 GT0003-C04 … NEW-16 GT0164-C04 (they match the rehearsal).
- D18 (found) Links go in a **second pass** (after the packs), in folders of at most 5,000 links (a question's links together),
  each one `import:micro-concepts` transaction — short enough for the real pooler. No catalogue (micro-concept ↔ misconception)
  links are loaded: the run produced none (`catalogue_links.csv` header only).
- D19 (given) GT0029-C02: GQ002987–GQ002991 retired with `cms_retire` (reason logged), GQ001610's 0.5 tag removed through the
  editor's own save (`cms_save_english_question`, mode edit; the question is In review, so its open version is edited in place,
  no new version), then the concept retired. GT0128-C04 retired (no question uses it). Both are refused by the CMS if a central
  question is still open, so the order matters.
- D20 (found) The micro-concept importer's audit `options` now also records `subject`; the English rollback finds the load's
  imports by their `--what` label ("English micro-concepts load: …").
- D21 (given) The UI change is labels only (Rule / Exception / Usage types and the "additional" role on the Micro-concepts
  screen); no layout change, so no screenshots were taken. Passage extra classes and positions have **no screen** yet (data and
  import only).
- D22 (found) Rollbacks: 0086 can be taken off only before any English micro-concept exists (`scripts/sql/rollback-0086.sql`
  refuses after; tested both ways). After that, data steps are undone in reverse: links (`rollback-english-micro.sql what=links`),
  packs (`gen:rollback` per run), micro-concepts (`what=all`, retired never deleted), catalogue (`english:concepts --rollback`).
- D23 (found + guessed) db:verify's passage rule (`IT12 ⇔ a passage`) counts a question with **no item type** as off the rule, and
  every existing English question has one. The workbook samples had none, so the first rehearsal failed that check (963). Each
  sample now gets the most common item type of the run questions whose primary micro-concept is the sample's (else of its
  concept's central questions, else IT1), noted in `author_notes` and `notes/question_notes.csv` as guessed. All 963 came from
  their own micro-concept's or concept's questions (IT1 515, IT3 245, IT11 49, IT10 48, …).
- D24 (found) db:verify gets one English check (0086): 1 primary / ≤ 1 secondary per English question, no cross-subject link,
  English types only on English concepts, no English class level, passage positions only within the passage's classes.

## Workbook samples enriched (26 Dec 2026, before the real window)
- D25 (given) The workbook samples get the run's full attribute set (`english:build --samples <samples_enriched.jsonl>`); D12's "attributes
  pending" and D23's guessed item type no longer apply. Work folder: `~/WitoScope/english-load-2026-12-26/enrich-samples/` (its `before/` holds the
  previous load files). **The build must be given `--samples`**; without it the old, unenriched samples come back. New counts: 13,743 questions,
  26,302 links. The rehearsal of 26 Dec used the old counts and was not repeated.
- D26 (found) No level field has a comment in the database. `level` = class written for (0020, D1/D3), `question_level` = 1–5 (0056).
- D27 (given) Level rule R2-21 with the workbook level as the base; a rating 2+ away wins and the question carries a `level_review` warning.
- D28 (guessed) A question that fails the blind re-solve after its fix is dropped (the run's R2-23): 2 dropped.
- D29 (guessed) 33 samples the first solver passed had the same clipped stem as flagged ones ("Choose punctuation."); reworded and re-solved too.
- D30 (found) 30 samples have options that differ only in capital letters. The run's validator refused these; the brief asks for "distinct by exact text"
  and 0086 allows them, so they stay. IDs: `enrich-samples/caps_only_ids.txt`. Settled by D32.
- D31 (guessed) Drivers were re-set by hand on 16 fixed questions whose text or main trap changed.

## Before the real window: capitals, originality, second rehearsal (26 Dec 2026)
- D32 (given) A capitals-only sample stays only if capitalisation is the skill its micro-concept tests. Checked one by one against the 30 micro-concept
  statements: all 30 are about capitals (or about when *not* to use one: seasons, directions, job words, "my mum", "she said"), so all 30 stay,
  unchanged; nothing was rewritten, re-solved or dropped. No other question of the load has options that differ only in capitals.
  List with reasons: `enrich-samples/caps_only_result.csv`.
- D33 (found) English originality was already loaded as "not applicable": `gen:import` calls `cms_originality_not_applicable` (0063) for every English
  pack. `not_checked` in the pack files is only the format's value (it has no "not applicable"). The samples report of 26 Dec said they load as
  "not checked"; that was wrong. Added: a `db:verify` check that no question of a finished English run waits for originality, and a line in the build report.
- D34 (guessed) The new `db:verify` check leaves out hand-added English questions: they do wait for a check by design (0056, 0063).
- D35 (found) Rehearsal 5 uses `real-cms-2026-12-26-davc12-base.dump` (26 Dec, 09:28), the newest real backup. Real has had a DAV Math load since; its
  English counts are the same (read-only check, 26 Dec 17:04). The rehearsal scripts and logs are in `~/WitoScope/english-load-2026-12-26/rehearsal/`.
