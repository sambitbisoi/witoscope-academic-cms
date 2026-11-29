# CMS clean reading view — spec (Sambit, 29 Nov 2026)

Wireframes (claude.ai design canvas, private to Sambit): "WitoScope CMS — Clean reading view (wireframes)" — copies of the artboard markup are in this folder (`*.dc.html`, reference only; read them as layout notes, not code to ship).

**Goal:** the Browse screen for Science, Math and English is too crowded. Make a clean reading view by default. **Nothing is removed** — every attribute and action stays reachable; it is folded away until needed.

## 1. Global controls (top of the screen, all subjects)
- **Read / Edit switch** (segmented control in the filter bar). Default **Read**. Remember the choice per user (localStorage, wrapped in try/catch).
- **"Expand details by default" switch** in the very top bar. **Off** (default) = every row compact; **On** = every row opens with its details. Remember per user.
- Keyboard shortcut legend moves behind a "?" button.

## 2. Left tree
Unchanged (already clean), keeps Pin / Unpin.

## 3. Middle pane
- **Topic header:** title + ID + class chips only. Math keeps its one-line count (Simple · Medium · Complex · ⚠ gaps).
- **"Topic details" fold:** one line, collapsed by default — chapter, home class, taught in / books (DAV, ISO, IMO, IXL, NCERT), prerequisites, sub-skills, clone groups, **review status** (Not started / In progress / Done + note). Opens automatically in Edit mode.
- **Tabs** as today (Science: Content · Questions · Sources; Math: By question type · By concept · Sources; English: Questions · Concepts · Coverage · Sources).
- **Filters:** one "Filters (n)" button opens today's filter set; active filters show as removable chips with "Clear".
- **Rows (content row / question type / concept):**
  - **Compact line:** key facts only, then `▸ more`, `Pin`, question count. Science: type chip · row class · row ID | Classes · Also in · Source. Math: name · ID · ● Proposed | class · parent-visible · patterns count. English: title · ID, and the **rule** on a second line.
  - **Click the row** → it opens in place and lists **its questions** (key, short stem, type/level chips, status). **Click a question → it opens in the right pane** (same as today). Up/Down walk that row's questions.
  - **`▸ more`** shows every remaining attribute (Science: classes, also taught in, row class, source, citation, notes, misconception items; Math: question type / pattern details, concepts, settings, gaps; English: examples, first taught, classes, frequency, exception, regional note + rule + other forms, numbered misconceptions, secondary topics, source, notes, aliases).
  - **Pin** keeps a row's details open (remembered per user).
  - Hover an ⓘ → quick-peek popover of the details (optional, nice to have).
  - Rows with 0 questions stay visible (gaps show while reading).
  - **Proposed items keep a small amber dot** in Read mode.
- **Edit mode only:** + Add question, + Add content row / + Question type / + Pattern / + Concept, Edit row / Edit concept, Confirm all, Bulk upload (Excel), Approve / Reject / Fill gaps on proposals. In Edit mode a toolbar strip appears under the header with the topic-level actions, and each row shows its own actions.

## 4. Right pane (question)
Question first: ID, class badge, (English: "Q-level n · Label"), status; buttons Edit · Approve · More ▾ (Needs review, Reject, Generate similar…). Preview as the child sees it. Then folded sections, each with a pin that remembers: **Solution 1 (open by default)**, Hints, Image, Attributes, Concepts / Linked content, Sources & originality, Warnings, History.

## 5. Includes (English)
- **Q42** concept expand-in-place with its questions (this spec's row behaviour) + fix the concept title link (`#/concepts/<id>`) that did nothing.
- **Q43** add / edit English concepts (registry IDs, misconception items add/edit/retire never delete, retire concept only if no central use, Approved on save, audited).
- **Q44** "Q-level 3 · Complex" label; "Not tagged" in grey.

## Rules
Screens only except Q43 (small migration). No change to data, imports or Science generation. Same look and components as today; reuse the existing splitter and pin behaviour.
