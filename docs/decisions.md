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
