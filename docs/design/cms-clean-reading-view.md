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

---

## As built (29 Nov 2026; PRs A → B → C)
Choices made where the spec left room (each listed in the PRs under "Decisions I made"):
- **Remembered per user:** localStorage keys `cms.u.<user id>.viewMode | expandDetails | pins.detail | pins.row | pins.topic`, in try/catch (a storage error only loses the memory). Pane widths and the tree keep their existing keys.
- **Folds:** a pinned fold is always open; closing a pinned fold unpins it. Switching Read / Edit or the Expand switch folds everything back to its default, except pins. "Expand details by default" On opens every row's ▸ more, every question-pane section and Topic details; a row's question list still opens on click. Topic details opens by itself in Edit mode.
- **Pins:** a question-pane section pin applies to every question (pin Attributes once, it stays open as you move on); a row pin belongs to that row; the Topic details pin applies to every topic.
- **Question pane:** Edit · Approve · More ▾ stay in Read and Edit (keys A / R / F too); Needs review (and its clear), Reject and Generate similar sit under More ▾, and a "⚑ Needs review" tag shows the flag. Proposal decisions inside the pane (Science pending main row, the Science review box) show in Edit mode; Read shows an amber dot and "switch to Edit". Warnings holds the review warnings and the pending flags; "Approve is off until …" stays visible. The Science safety note stays visible under the preview.
- **Science rows:** key facts = number · type · row class · ID | Also in · Source; the CMS classes line needs the row's detail, so it is in ▸ more. The right column keeps its row / all-questions lists. Image runs, topic–class Confirm / Reject and misconception-item decisions are Edit-mode actions (an amber dot in Read).
- **English:** the Questions tab stays a list of questions; the concept rows (Q42) are the Concepts tab. ↓↑ there walks the questions of the open concept rows. The concept page shows Edit in both modes (a detail page, like the question pane). Q44's label is the shared English level name ("Q-level 3 · Complex"). "Not tagged" is grey on every subject.
- **Q43 (migration 0058, `cms_save_grammar_concept`):** a new concept's ID is the next number after every stored concept of its topic and every grammar_concept reservation of that prefix (open or closed), under the registry's lock: the same numbering as `cms_reserve_keys`. Audit actions are the existing create / edit_catalogue / retire / restore. A concept keeps at least one active misconception item (as the sheet import requires). An item can be retired while a question targets it; that question then can't be approved until it is retargeted (the existing rule). The Grammar sheet import is unchanged: a CMS edit stays until the sheet's own row for that concept changes. **Since 0062 (Q45, 30 Nov 2026) the CMS is master: the sheet only adds new concepts and reports differences; it never overwrites a concept.**
- **Not built:** the optional hover ⓘ quick-peek (▸ more and Pin cover it); Science's existing (i) summary stays.
