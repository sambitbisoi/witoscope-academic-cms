# Build phase 1: question origin and lineage, same-shape key, micro-concept class levels (22 Dec 2026)

Branch `origin-lineage-phase1` (worktree `~/WitoScope/witoscope-cms-origin`, from `main` 1c6e28f, upstream unset). Local only: no push, no merge, nothing on real.
Scratch databases (this repo's local container): `cms_origin_base` = pg_restore of `real-cms-2026-12-22-before-c6ba-import.dump` (real at 0081, 22 Dec 09:55);
`cms_origin_scratch` = base + 0082 + backfill + twins (screens, counts); the DB tests run on a copy too.
Inputs: `~/WitoScope/CMS-updates/2026-12-22-origin-check/report.md` (origin report), `…/2026-12-22-micro-reconcile/` (the 4,328 set), `docs/runbook-mapping-0081.md`.

## Scope change (Sambit, 22 Dec 2026, before any real step): data changes are MATH ONLY

Science and English have no micro-concepts, so their part is deferred. This overrides the Science / English rows below. Those rows are kept as the record of the derivation rules; the view `cms_origin_derived` still holds them, but nothing applies them.

| Item | Now |
|---|---|
| Origin fill (back-fill and the commit-time trigger) | Math only; Science / English rows are skipped |
| `cms_save_clone`, `cms_set_question_origin` | refuse a non-Math question |
| Generate similar (web) | Math → `cms_save_clone`; Science / English → `cms_apply_save` exactly as before 0082 |
| Twin groups | English (as before) and Math (clones); Science still none. CHECK `cms_questions_twins_english_math` |
| English twins back-fill | not in the real runbook. `twins:backfill` keeps its old default; `--min-members` and `rollback-twins-backfill.sql` stay unused for the later English phase |
| New columns | optional (null / constant defaults); empty on Science and English rows; db:verify fails otherwise |
| Expected back-fill | 6,406 Math (6,328 production + 78 gold); Science / English 0 |

Rehearsal evidence is in `docs/runbook-origin-0082.md` ("Rehearsal record"):
- row hashes before and after are identical
- Science and English imports work on 0082
- function rights are checked

## What gets built

| # | Part | Where | Writes |
|---|---|---|---|
| 1 | Origin and lineage on the question (all subjects) | migration 0082: new columns on `cms_questions`; `npm run origin:backfill` | columns only (migration); backfill fills them |
| 2 | Twin groups: English from notes; clones join the parent's group | existing `twins:backfill`; 0082 lets Math carry a twin group; lineage functions | English 4,574 (script); Math 0 today |
| 3 | Generate similar keeps the book ref and records lineage | `cms_save_clone` (wrapper of `cms_apply_save`); `web/src/genApi.ts`; `cms_set_question_origin` cascades to clones | new drafts only |
| 4 | Same-shape key (Math) | `cms_questions.shape_key`, recalculated | recalculation |
| 5 | Class levels table (Math) | `cms_micro_class_levels` + views + recalculation at commit | recalculation |
| 6 | Screen "Class levels" (4th tab under Micro-concepts) | `web/src/ClassLevels.tsx`, `cms_set_class_level` | one cell per click, audited |
| — | db:verify, tests, runbook, screenshots | `scripts/db-verify.ts`, `tests/`, `docs/runbook-origin-0082.md` | — |

## 1. Origin and lineage (columns on `cms_questions`)

Stored on the question, like `twin_group_id` and `clone_batch_id`: changing them is **not** a new version; every change is audited (`cms_reviews` action `origin_set`).

| Column | Values | Notes |
|---|---|---|
| `origin` | `ncert` · `dav` · `own` · `other` · `unknown` | null only between insert and commit (filled at commit, see below) |
| `made_how` | `from_book` · `ai_clone` · `ai_generated` · `typed` · `unknown` | |
| `book_citations` | jsonb array, NCERT first: `{publisher, source_id, class, page_from, page_to, ref_id?}` | every citation kept; citation-only shape (db:verify) |
| `book_class`, `book_page` | int | the headline citation; null = unknown |
| `parent_question_id` | MQ…/SQ…/GQ… | the bank question it was cloned from |
| `parent_source_kind`, `parent_source_ref` | `book_item` + ref_id (e.g. N5-01-003); `uploaded_item` later | |
| `origin_by_hand` | bool | set by `cms_set_question_origin`; the automatic fill never overwrites it |
| `shape_key` | text (md5) | part 4 |

**Backfill** (as in the origin report; "guessed" → unknown):

| Population | origin | made_how | citations / class / page | parent source |
|---|---|---|---|---|
| Math live, ref `modelled_on` (4,463) | NCERT / DAV (source publisher) | `ai_clone` | the source item: class, page | book_item ref_id |
| Math live, ref `same_idea` (1,865) | NCERT / DAV | `ai_generated` **(guess, see G2)** | same | book_item ref_id |
| Math gold (78) | own | unknown | — | — |
| Science, direct rows from one book (9,957) | NCERT / DAV | `ai_generated` (generated) · unknown (134 imports, "guessed") | all citations of the direct rows, NCERT first; class if all agree; page if exactly one citation | — |
| Science, rows from both books (35) | unknown ("guessed") | as above | all citations kept, NCERT first | — |
| English generated (live 11,288 + retired 95) | own | `ai_generated` | — | — |
| English gold (48) | own | unknown | — | — |

**New questions.** A deferred trigger on the first version fills the same fields at commit with the same rules (one function, `cms_origin_derive`), so imports, packs, manual add and upload need no change. Manual add / upload → `typed`; CMS generation with no parent → `ai_generated`, origin `own` unless it carries a book ref. An error in the fill never blocks the import: it leaves `unknown` (secondary feature).
`gp6-` clone ids and `clone_batch_id` stay as they are.

## 2. Twin groups

- English: `npm run twins:backfill` unchanged (expected 4,574 set; 313 notes with no live partner and the 3 single-member groups left alone).
- 0082 widens the English-only check so a Math question may carry a twin group (`is_extra` stays English-only).
- A clone joins its parent's twin group; if the parent has none, `TG-<parent id>` is created for both. Clones of one source item with no bank parent share `TG-<ref id>` once there are two of them (today no book item has two questions, so the backfill creates no Math groups).

## 3. Generate similar

`processDrafts` calls `cms_save_clone(payload, parent)` instead of `cms_apply_save` when the run has a source question: one transaction that saves the draft (unchanged path, now with the parent's book refs) and sets `parent_question_id`, `made_how = ai_clone`, origin / citations / class / page copied, twin group joined. Fill a typical set is unchanged.
`cms_set_question_origin` (admin, audited) corrects a question's origin / citations and passes the change down to its clones (recursively; a clone corrected by hand is left alone).

## 4. Same-shape key (Math, stored)

`md5(primary | sorted high+medium secondaries | the 12 signature attributes of the current version)`, without format. Primary / secondaries are the identities the Mapping tab uses (MCR, else `g<group>`, proposals via their group); links = active mapping + the hand mapping. Null when there is no primary or the attributes are pending. Recalculated with the class levels. The computed clone groups (`cms_question_list.clone_key`) stay.

## 5. Class levels (Math)

Universe: MCRs that are not retired (310) + pending micro-concept groups of non-superseded runs that are not recorded equal to an MCR (4,018). Rejected groups, superseded runs and speed traps are left out. Links: the active mapping (all live link states, following "equal to" and accepted groups to their MCR) + the hand mapping (a secondary with no rating counts as medium; reported).

| Value | Rule for class X |
|---|---|
| core | a live Math question with origin NCERT or DAV and book class X links it as primary or as a high / medium secondary |
| noncore | not core, and linked from class X only at low, or class X is among its concept's classes (first taught + its topic's classes) |
| none | neither |

Table `cms_micro_class_levels` (one row per micro-concept and class): calculated value, DAV and NCERT counts (questions that make it core), low-only count, a manual value (wins; kept through every recalculation; "Auto" clears it), in-scope flag (a group accepted later goes out of scope; its manual values move to the MCR when that MCR has none). Nothing is deleted.
**Recalculation** runs once per transaction, at commit, when a mapping load or decision, the hand mapping, a Discovery accept / accept-as-existing / reject, a micro-concept change, a Math question's retire or origin, its attributes, or a Math concept's classes changed (statement triggers mark the transaction; one deferred trigger recalculates). It also refreshes the shape keys. `db:verify` fails if a stored value differs from the fresh view.

## 6. Screen: Micro-concepts → Class levels

All Math micro-concepts, 100 per page; filters strand, chapter, concept, class + value, "set by hand", "differs from calculated", "possible duplicate". One column per class 1–6: ✓ green = Core, ● blue = Non-core, – grey = none. Clicking a cell opens Core / Non-core / Not associated / Auto, which **saves at once and is audited** (agreed exception to the explicit-Save rule). Hand-set cells are marked; the row shows DAV / NCERT counts and opens the linked question ids per class.

## Expected numbers (to check, not to force)

6,328 Math questions · 4,328 micro-concepts (310 + 4,018) · Core per class 304 / 369 / 565 / 732 / 950 / 901 · 1,656 Core in no class · 4,574 English twin fills · 464 possible duplicates (= pending groups in the set whose Discovery record names a duplicate, `dup_of`).

## Guesses and choices made here (flagged)

- G1 Origin fields live on the question, not the version; a change is audited, not versioned.
- G2 Math `same_idea` (report: "twin") → `ai_generated`; `modelled_on` → `ai_clone`. `from_book` is not used yet (book questions never enter the bank).
- G3 Science headline page only when the direct rows cite exactly one page; class only when all citations agree; otherwise null, with every citation kept.
- G4 CMS generation without a parent → origin `own`; manual add / upload → `typed`, origin unknown unless the typed source matched a book item.
- G5 Source-item twin group only from the second clone on (no single-member groups).
- G6 "Linked only at low" includes the hand mapping's low ratings (none today); link state review counts like staged / resolved.
- G7 A clone's version source refs are not rewritten when the parent's book tag is corrected (that would be a new version); only the question's origin fields follow.
- G8 New definer functions mean real's db:verify on old `main` fails once 0082 is on real, so the migration and the merge go in the same window (as 0081).
