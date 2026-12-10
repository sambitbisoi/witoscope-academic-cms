# Q47 · Passage model for Reading — plan (10 Dec 2026)

**Status: approved by Sambit, 10 Dec 2026**, with the changes in "Decisions (10 Dec)" at the end. PR 1 (migrations 0064–0065) is being built.

**Note on the name:** "Q47" is already used for English twin groups (migration 0061). In code and migration comments this work is called **"passage model"**.

**Sources:** `docs/grammar/english-question-attributes.md` (P1–P10; the 29 Nov level rule is in the copy under `ContentResearch/English/Generation/docs/`), `docs/grammar/cms-queue-grammar.md` F2, `ContentResearch/English/Generation/runs/READING-FE-CONCEPTS-DRAFT.md`.

## 0. Where things stand (read-only check on real, `cms_owner`, 10 Dec)

| Item | Value |
|---|---|
| Migrations applied | 63 (the same count as the repo, 0001–0063) |
| Reading | 28 topics, 61 concepts (subject `grammar`, active) |
| Functional English | 11 topics, 27 concepts. **Out of this build** |
| English questions (not retired) | 11,055; 48 approved |
| Questions with item type IT12, or on Reading topics | **0** — the new rules cannot break an existing question |
| English book sources cited | 59 NCERT. The PDFs are **not on the Mac** (30 Nov) |
| Work lease | free |

## 1. Passage entity

### 1.1 ID
- Format `PSG-0001`. The CMS mints it; packs carry run-local IDs only.
- The key registry (`cms_key_reservations`) gets kind **`passage`**, prefix `PSG`. Next number = highest stored or reserved + 1, under an advisory lock. Each minted passage is recorded as `used`.
- Passages are never deleted, so a number is never reused. A dry run rolls back and takes no number.

### 1.2 Tables
Same identity + versions shape as questions.

`cms.cms_passages` (identity, never changes with an edit)

| Column | Note |
|---|---|
| `passage_id` | `PSG-0001` |
| `class` | 1–6: the class it is written for |
| `locale`, `variant_of` | `IN` now; `variant_of` is for a later US sibling (§9) |
| `current_version`, `approved_version`, `retired_at` | as on questions |

`cms.cms_passage_versions`

| Column | Note |
|---|---|
| `status` | `in_review` (Needs review) · `draft` · `approved` · `rejected` |
| `passage_type` | `story` · `poem` · `informational` · `technical` · `letter_notice_diary_dialogue` · `case_based` (P2) |
| `title` | required |
| `text` | plain text; every line break kept; blank line = new paragraph or stanza |
| `data_blocks` | tables and charts (§8) |
| `word_count` | computed by the database, never taken from the pack |
| `length_override_reason` | needed to approve a passage outside the limits |
| `reading_level` | 1–5 (P4) |
| `setting_id`, `topic_note` | SET catalogue ID (any subject, as English does today) + a short free-text topic (P5) |
| `familiarity` | Everyday · Less familiar · Rare (P10) |
| `source` | only `own` is allowed (P7) |
| `originality_pending`, `image_status`, `image_brief` | §4, §8 |
| `run_id`, `import_id`, `content_hash`, `edited_at` | as on question versions |

**Markup:** only `**bold**` and a line starting `# ` (heading). GT0212 (headings, bold words) needs them; nothing else is interpreted.

### 1.3 Word count and limits
- A word = a run of non-space characters containing a letter or digit. Contractions and hyphenated words count once. Gap markers (`___`, `(1)`), markup and table cells are not counted. Same function in SQL and TypeScript, tested against each other.
- Limits live in `cms_config.passage_word_limits`, changed in the app (audited), no migration:

```json
{ "IN": { "default": { "1": [40,60], "2": [60,100], "3": [100,150], "4": [150,200], "5": [200,250], "6": [200,300] },
          "poem":    { "1": [20,60], "2": [30,100], "3": [40,150], "4": [60,200], "5": [60,250], "6": [80,350] } } }
```

- The `default` row is the draft from P3, with Class 6 set to 200–300 (Sambit, 10 Dec). **The `poem` row is my guess**, kept as is.
- Outside the limits: a warning at import; approval needs a typed reason. Changing the limits never changes an approved passage.

### 1.4 Questions per passage (setting)
- `cms_config.passage_question_counts`, changed in the app like the word limits: `{ "IN": { "1": [2,3], "2": [2,3], "3": [3,5], "4": [3,5], "5": [3,5], "6": [3,5] } }`.
- The P6 mix (≥ 1 literal, ≥ 1 inferential, 1 vocabulary, 1 main idea or title) is a **warning**, applied only as far as the count allows (a 2-question Class 1 set is checked for literal + inferential only).

## 2. Question link

| Where | New column | Rule |
|---|---|---|
| `cms_questions` | `passage_id` | Set when the question is created, never moved. Many questions → one passage. English only |
| `cms_question_versions` | `comprehension_level` | `literal` · `inferential` · `evaluative` (P8). Required with a passage, empty without |
| `cms_question_versions` | `passage_version_checked` | The passage version this question was last approved against |

Rules (database, not only screens):
- **IT12 ⇔ passage.** An IT12 question needs a passage, and a question with a passage is IT12. This also covers "a Grammar question shown with a passage", which keeps its Grammar concept.
- A Reading-topic question **without** a passage is a review warning, not a block (GT0221 "put sentences in order" can stand alone).
- Concept links (1.0 / 0.5 / 0.2), misconception items, wrong-option tags, formats and drivers stay as today.
- The question's `level` = the passage's class. Its Reading driver is not lower than the passage's reading level (P4).
- The question's setting and familiarity are copied from the passage.

**"Never shown, approved or exported without its passage"**
- Every screen that shows a whole question (detail, passage review) renders the passage with it. List rows show the stem with a `PSG-…` chip that opens it.
- One view, `cms_passage_ready_questions`, returns only approved questions whose passage is approved and re-checked, with the passage text joined. Phase 8 publishing must read passage questions from it.

## 3. Approval, edit and retire rules

| Action | Rule |
|---|---|
| Approve a passage | Originality recorded and not a near-copy · word count inside the limits or a reason · picture not pending · reading level, familiarity set |
| Approve a question | All today's English rules **plus**: passage approved and current (no open newer version) · comprehension level set · IT12 · Reading ≥ passage reading level |
| Edit an approved passage | Always a **new version** (Needs review, originality pending). No typo-fix on an approved passage |
| Edit an unapproved passage | In place, audited before → after; originality pending again if the text changed |
| New passage version approved | Each approved question on it is flagged **Re-check passage** and leaves the ready view until confirmed ("Still right", one or all, audited) or edited |
| While a new passage version is open | The old approved version and its questions stay ready |
| Reject a passage | Its questions stay Needs review, blocked with that reason |
| Retire a passage | **Refused** while any question on it is approved (retire those first). Unapproved questions are retired with it after a confirm |
| Restore a question | Refused while its passage is retired |

Where it is enforced: `cms_english_blockers` gains the passage reasons, so the approval trigger and the blockers view both pick them up from one place.

## 4. Originality for passages

English Grammar questions are "not applicable" because they have no source text. A passage is long original prose or verse, so it does need a check. Migration 0063 already says Reading passages will be checked "against the books as usual". Today there is no English book on the Mac to check against.

| Option | What is compared | For | Against |
|---|---|---|---|
| A. Not applicable | nothing | no work | A copied poem or textbook paragraph would pass |
| B. Mac check, what is there now | our passage bank + NCERT EVS / Science PDFs already on the Mac | catches duplicates and copied informational text | nothing for stories and poems from English readers |
| **C. B + NCERT English readers** | B + the 59 cited NCERT English PDFs, downloaded from ncert.nic.in, kept on the Mac | covers the books children in India actually read | reverses your 30 Nov "no download" for this one purpose |
| D. External plagiarism / web search | the open web | widest | a paid service, our unpublished text leaves to a third party, noisy |

**Decided (Sambit, 10 Dec 2026, DL-065): option B** — our own passage bank (CMS passages + the pack) only; C (downloading the NCERT English readers) is not pursued; an accidental match with an outside book is accepted, as DL-013 / DL-015. Reader PDFs stay optional (`--readers`), so a folder can be added later. *(Original recommendation: C)*, plus a writer rule (new plot, own names; no retelling of a named published story or poem; public-domain fables only as a fresh retelling) and your review of every passage. IXL and SOF text is included only if it is already on the Mac.

**Method** (new passage mode in `check:originality`; the thresholds are **my guesses**, calibrated in the pilot):

| Result | Prose | Poem |
|---|---|---|
| near-copy (never imported) | 15+ words in a row identical, or ≥ 25% of 5-word runs found in one source | 2 lines in a row identical |
| flagged (warning) | 8–14 words in a row, or 10–25% | 1 identical line of 5+ words |
| clear | below that | below that |

- Against our own bank the same rules catch repeats; the run also compares passages within the pack.
- **The CMS stores** per passage version: result, score, longest identical run (a number), closest citation (book, class, chapter, page — or a `PSG` ID), sources read and missing, tool, thresholds, date. **No book text.**
- Passage **questions** stay "not applicable" as other English questions are; the passage's check gates them. (Stems like "What is the main idea?" would only produce false matches.)
- Passages edited in the CMS are picked up by `check:originality -- --pending`.

## 5. Pack format and `gen:import`

Same `generation-pack/1`, with optional additions (subject `grammar` only):

```json
{ "passages": [ { "local_id": "R01-P001", "class": 3, "type": "story", "title": "…", "text": "line\nline\n\nline",
    "reading_level": 2, "setting": { "setting_id": "SET004" }, "topic_note": "…", "familiarity": "Everyday",
    "data_blocks": [], "figure_brief": null, "originality": { "result": "clear", "similarity": 0.04 },
    "passed": true, "warnings": [] } ],
  "questions": [ { "local_id": "R01-P001-Q1", "passage": "R01-P001", "comprehension_level": "literal", "item_type": "IT12", "…": "…" } ] }
```

- `"passage": "PSG-0007"` adds questions to a passage already in the CMS (top-ups).
- **One transaction per passage** (`cms_gen_import_passage`): the passage and all its questions, or nothing. One call on a fresh connection, so a pooler drop loses only the open passage.
- It reuses the existing English item writer unchanged, then sets the passage link and comprehension level.
- **No Held-out for passage sets.** A missing topic, concept or misconception fails the whole set; it is reported, you fix it, and a re-run picks it up.
- A ledger row per passage (`cms_generation_passages`) makes re-runs safe: unchanged / changed (never touched) / imported / failed / dropped.
- Everything lands **Needs review**. Same `GR####` run codes, lease, `--dry-run`, `--confirm-real`.
- Dry run output, two separate blocks:
  - Passages: to import / dropped / failed, by type and class, word counts outside limits.
  - Questions: the same, plus comprehension-level mix and passages outside the class's question count (§1.4) or short of the mix (as far as the count allows) — **warnings**, P6.
- Pilot review pack: decisions per passage and per question. A dropped passage drops its questions. Fewer surviving questions than the class minimum (2 for Classes 1–2, 3 for Classes 3–6, from §1.4) skips the whole set.
- **Rollback:** `gen:rollback --run GR0xxx` as today, plus `--import <import ID>` for one pass. It retires the untouched questions, then retires a passage only if nothing live is left on it. Approved or edited items are kept and listed.

## 6. Engine, twins, Q-level and Load

The CMS has no serving engine yet, so these are the rules the data carries for Phase 8 / the app.

| Topic | Rule |
|---|---|
| Same passage in a session | Served **once, as one block**: the passage with its ready questions together. Never a second time in that session |
| Order inside a block | literal → inferential → evaluative; main idea / title last |
| Clone key | Passage questions: `concept\|L<level>\|IT12\|PSG-0007`. Without the passage ID, every "main idea" question at one level would look like a clone of every other |
| Twins (same passage) | Two questions asking for the same fact or idea share a `TG-` group; a block serves one of them |
| Giveaways | Checker rule: no stem or option may reveal another question's answer on the same passage |
| Near-same passages | Caught by the bank comparison in §4; not a clone-key matter |
| Q-level 1–5 | Same field, labels and tier rule, judged **with the passage in front of the child**; trap strength counts most |
| Load | Unchanged: max(question Reading, Steps band). The floor from P4 carries the passage's difficulty into it |
| Duration | The question's `duration_s` excludes reading the passage; passage reading time is derived from word count by class (setting, tuned later) |

## 7. Review screens

New **Passages** view in Review (`#/review/passages`). Screenshots come to you before commit.

```
Review   [All] [Needs review] [Rejected] [Overrides] [Passages · 24]
Run ▾  Type ▾  Class ▾  Status ▾                         ‹ Previous   3 of 24   Next ›
┌ The Lost Kite · Story · Class 3 · 128 words (100–150) · Everyday ─ Needs review ┐
│ passage text, line breaks kept                          originality: clear      │
│                                              [Approve] [Reject] [Edit]  PSG-0007│
└─────────────────────────────────────────────────────────────────────────────────┘
  1 Literal      MCQ-4   stem, options, key, solution …        [Approve] [Reject]
  2 Inferential  …
  [Approve all questions]   (off until the passage is approved)
```

- Previous / Next walks **passage by passage** within the filters.
- Passage questions also stay in the normal queue and Browse, with the chip; the question page shows the passage above the question.
- **Edit passage:** title, text, type, reading level, setting, familiarity; live word count against the limits; explicit Save; a reason; audit before → after. Editing an approved passage says first how many approved questions will need a re-check.
- Word limits editor under "More".
- Not in this build: adding passages or passage questions by hand in the CMS.

## 8. Charts, tables and pictures (GT0215)

| Content | Storage | Why |
|---|---|---|
| Table, bar chart, pictogram | **Structured data** in `data_blocks`: `{kind, title, columns, rows, unit, caption}`; the CMS and app draw it | Exact numbers, checkable against answers, no image work, readable aloud, editable |
| Picture, labelled diagram (Classes 1–2, GT0212 / GT0215-C01) | `image_brief` + `image_status` on the passage version (the OL-045 statuses: needed → to check → OK). Files under `figures/` in R2 | Needs real artwork |

- The current image functions work on question versions only. In this build a picture passage can be imported and shows **Image needed**, and cannot be approved. Upload and check for passages is a later PR.
- A single picture that belongs to one question keeps using today's question image flow.
- GT0216 (compare two passages): **one passage with two parts** ("Passage A", "Passage B" headings). One link per question stays true.

## 9. Locale

| | Now (IN) | US later |
|---|---|---|
| Passage | `locale = IN`, British / Indian spelling | A **sibling passage** with a new ID, `locale = US`, `variant_of` the IN one |
| Questions | IN | New US questions on the sibling; concepts are shared |
| Word limits | under `IN` | add a `US` block in settings |
| Checks | regional warnings as today | other-locale spelling check on passage text (**not built now**) |
| Originality | NCERT corpus | a US corpus decision |

Only the two columns (`locale`, `variant_of`) and the locale level in the settings are built now.

## 10. Migrations, rollout, tests

### 10.1 Migrations (adds only; schema `cms`; numbers to be re-checked at build time)

| No. | Content |
|---|---|
| 0064 | Passage tables + RLS + grants; registry kind `passage`; `passage_word_limits`; word-count function; passage save / status / retire / limits functions; audit target `passage` |
| 0065 | Question link, comprehension level, checked version; passage reasons in `cms_english_blockers`; re-check; retire / restore guards; English clone-key branch; ready view; `cms_save_english_question` keeps and sets comprehension level |
| 0066 | `cms_gen_import_passage`, passage ledger, passage originality table, rollback with passages and by import ID |
| 0067 | Passage review list and counts views |

"Adds only" means no table, column or row is dropped or rewritten. A few functions and views are re-created and a few CHECKs widened, as earlier migrations did; each re-created body gets a test comparing it with the previous one.

### 10.2 Rehearsal and real

| Step | Where |
|---|---|
| 1. `pg_dump` of real to `CMS-backups`, restore into a local rehearsal database | Mac |
| 2. Guarded migrate (row counts and existing columns unchanged) → `db:verify` | rehearsal |
| 3. Sample pack (3 passages, ~15 questions) dry run → import → re-run (unchanged) → `db:verify` → rollback → `db:verify` | rehearsal |
| 4. Report, then **your go** | — |
| 5. Lease check → backup → guarded migrate → `db:verify` → data log | real (`.env.real`, `cms_owner`, one writer) |
| 6. First real passage pack: separate go from Sambit | real |

Build in a separate worktree, since other sessions run from the main checkout.

### 10.3 PR split and size (sizes are estimates)

| PR | Scope | Size |
|---|---|---|
| 1 | 0064–0065, shared word count and rules, DB tests | about 1 session |
| 2 | 0066, pack schema, `gen:import`, rollback, passage originality check, pack format doc | about 1 session |
| 3 | 0067, Passages review, passage panel on questions, Edit, limits editor, table / chart rendering | 1–2 sessions |
| Later | Passage pictures (upload and check); Phase 8 export; passage writer pipeline (content thread) | not sized |

The first real pack waits for PR 3, so nothing lands that you cannot review.

### 10.4 Tests
- Passage: ID minting and registry, never reused, dry run takes none; line breaks survive pack → DB → screen; word count SQL = TypeScript; limits read from settings.
- Rules: question blocked until passage approved; IT12 ⇔ passage; retire refused with approved questions; new passage version flags questions and drops them from the ready view; re-check restores them.
- Import: one failed question leaves no passage and no questions; re-run unchanged; changed item untouched; resume after a dropped connection; rollback by run and by import ID.
- Originality: identical run, poem lines, clear text; only citations and numbers stored.
- **Science / Grammar regression:** full existing suite; the same Science pack and `docs/grammar/ux-sample-pack.json` produce identical rows before and after; on the rehearsal copy, clone keys, derived values and the approval-blockers list for all existing questions are identical before and after; Grammar runs are still marked "originality not applicable".

### 10.5 `db:verify` additions
1. IT12 ⇔ passage; every passage question has a comprehension level; passage fields only on English.
2. No question in the ready view without an approved, re-checked passage; no approved passage question whose passage was never approved.
3. No retired passage with a live approved question.
4. Stored word counts equal a recount.
5. Every passage ID is in the registry; every passage source is `own`; no near-copy passage stored.
6. Passage originality rows hold citations and numbers only; no book-text keys in the passage ledger.
7. New functions added to the allowed `security definer` list; RLS and grants covered by the existing checks.

## 11. Out of scope
Functional English (dialogue goes inside the question), word lists (F1), the serving engine, publishing, hand-adding passages in the CMS, US content.

## 12. Open questions (my proposal in bold)

| # | Question | Proposal |
|---|---|---|
| 1 | Originality: which option in §4? | **C: download the NCERT English readers to the Mac, for passage checking only** |
| 2 | Are the P3 word ranges final, and the poem ranges? | **Start with them as settings (poem row as in §1.3); adjust after the pilot** |
| 3 | Outside the word range: block or warn? | **Warn at import; approve only with a reason** |
| 4 | Typo fix on an approved passage without a new version? | **No: any edit is a new version; "Still right (all)" makes the re-check one click** |
| 5 | One failing question in a set: fail the set or import the rest? | **Engine or review drops are left out (set needs ≥ 3); a CMS error (missing concept etc.) fails the whole set** |
| 6 | Mix rule (P6): block or warn? | **Warn** |
| 7 | Session: serve all of a passage's questions, or a few? | **Up to 5 in one block; the rest are not served again that session** |
| 8 | Compare two passages (GT0216) | **One passage with parts A and B** |
| 9 | Picture passages | **Import as Image needed; build passage image upload later** |
| 10 | Bold and headings in passage text | **Only those two** |
| 11 | Retiring a passage with unapproved questions | **Retire them together after a confirm** |

## Decisions (10 Dec)

Sambit approved the plan on 10 Dec 2026 with these answers and changes.

| # | Decision |
|---|---|
| §12.1 | ~~Option C~~ → **Option B (later on 10 Dec, DL-065):** passage originality against our own passage bank (CMS passages + the pack) only. No NCERT English readers are downloaded; an accidental match with an outside book is accepted (as DL-013 / DL-015). The readers folder stays optional in `check:originality` |
| §12.2–11 | Claude's proposals, as written in §12 |
| Questions per passage | A per-class setting, `cms_config.passage_question_counts` (§1.4): Classes 1–2 = 2–3, Classes 3–6 = 3–5. The P6 mix stays a warning, as far as the count allows. A set needs at least the class minimum of surviving questions (§5). Serving stays "up to 5 in one block" |
| Word limits | Class 6 default = 200–300 words. The other P3 ranges and the poem row as in §1.3. All are settings |
| Pause | The 3 Dec pause on generation and imports ended after the 8 Dec reset. The first real passage pack still needs Sambit's separate go |
