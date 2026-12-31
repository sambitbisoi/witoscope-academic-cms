# Science concept import (0085)

Session B, 24 Dec 2026. Creates new Science **topics** ("concepts") and **content rows** ("micro-concepts") from a file, with IDs as given. First use: the 245 olympiad rows (`id-map.csv`, "New row id"): 36 new topics, 10 existing topics, 2 new chapters.

In Science the CMS has no separate concept / micro-concept tables: a concept is a topic (`ST####`), a micro-concept is a content row (`C<class>-<code>-<nnn>`).

## Merge note

**Migration 0085 (adds only, schema cms):**
- `cms_imports` kind check gains `science_concepts`.
- `cms_content_rows` gains `core boolean` (true = core science row, false = additional fact around the topic, null = not tagged) and `core_status` (`draft` | `reviewed`, null exactly when core is null). All existing rows stay null. `chapter_role` keeps its meaning (Core = in the book chapter, Extension = added by us, Preview).
- No function, view, trigger, grant or RLS change. `cms_save_content_row`, `content_hash` and the screens are unchanged; no screen shows or edits `core` yet.

**What the script can touch** (one transaction; a fingerprint of every cms table rolls back anything else, exit 3):
- creates: chapters, topics with their class links, chapter / topic order entries, proposed topic–class links on existing topics, content rows, one ST topic reservation, one `cms_imports` row, audit rows;
- through the CMS's own functions where they exist: `cms_reserve_keys`, `cms_save_curriculum` (chapters, topics), `cms_save_order`; proposed links and content rows are inserted as cms_owner, as `import:science` does;
- **re-saves the order lists the new items join**: `cms_save_order` rewrites the whole list of each (class, strand) chapter list and (class, chapter) topic list that gets a new chapter or topic, so the existing entries of those lists are re-saved with their positions unchanged and only `updated_at` changing. In the rehearsal that was 20 existing order rows (17 topic order, 3 chapter order), one audit row ('reorder') per list;
- the ST reservation it makes is closed as 'used' by `cms_save_curriculum` (one row status change).

**What it cannot touch:** apart from the order rows and its own reservation above, it never updates an existing row and never deletes anything; it never edits an existing topic, chapter, content row, question, class link or misconception item; never writes outside schema cms. An existing row or topic that differs from the file stops the run. IDs come from the file and the frozen map; any clash stops the run before writing.

**Rollback:**
- Before any import: `scripts/sql/rollback-0085.sql` takes 0085 off, back to 0084 exactly (refuses once a `science_concepts` import exists or any row has a core tag).
- After an import: `scripts/sql/rollback-science-concepts-import.sql -v imports=<id> [-v dry=1]` retires (never deletes) what the import made, from its own `counts.created` record: rows (kept and listed if a question links them, they got misconception items or were changed since), proposed links, then topics and chapters left with nothing active. IDs are never reused. 0085 stays.
- Both need Sambit's go, run as cms_owner under the work lease, `dry=1` first.

## Decisions (Sambit, 24 Dec 2026)

- Row ID = "New row id"; "Proposed id" is kept as a reference (notes, audit, row map).
- `chapter_role` = Extension for all 245 (as in the chapter files); `core` from the consolidated Level (Core = true, Stretch = false), imported as `core_status = 'draft'` for review: 242 true, 3 false.
- Types: the chapter files' CMS types (the workbook's own tags Safety / Example / Process / Misconception are ignored).
- Merges: NEWC-C2-02 + NEWC-C3-05 → one topic (Classes 2, 3); NEWC-C1-07 → ST0044; NEWC-C4-06 → ST0197 (missing class links are proposed; on real-shaped data both already have them).
- Rows go to **10 existing topics** (ST0008, ST0027, ST0039, ST0044, ST0092, ST0096, ST0112, ST0197, ST0230, ST0231; no change to the topics themselves) and 36 new ones.
- New chapters: Transport and Communication (`science-ENV`), Family and Festivals (`science-HUM`); NEWC-C3-04 goes to Transport and Communication. Strands are kept for now.
- Originality: not checked (the sweep runs later).

**Changing a chapter's strand later:** ✎ on the chapter (Curriculum screen) → Strand → Save (`cms_save_curriculum` update, audited before → after). The chapter's old order row still names the old strand, so in the new strand it shows unordered at the end until it is placed with Reorder (tested in `tests/science-concepts.db.test.ts`).

## Files

| File | Made by | Holds |
|---|---|---|
| `placement.csv` | by hand (decisions) | per NEWC concept: CMS chapter (`SCnn` or `NEWCH-…`), merges (`topic_key`), merge into an existing topic (`existing_topic_id`), basis |
| `new-chapters.csv` | by hand (decisions) | `NEWCH-…` → name, strand |
| `chapters.csv`, `topics.csv`, `rows.csv` | `npm run science:concepts-build` | the import files (from the consolidated workbook, `id-map.csv`, the chapter files' Content tabs and the two decision files) |
| `.local-import/science-concepts-id-map.csv` | the first `--check` | the **frozen** map: `NEWCH-…` → `SCnn`, topic_key → `ST####`. Never rewritten |
| `.local-import/science-concepts-row-map.csv` | the real write | proposed_id → row_id → topic_id |

The decision files are kept in `~/WitoScope/CMS-updates/2026-12-24-science-concepts/` (`.local-import/` is not in git).

## Checks (stop on any)

Curriculum owned by the CMS; strands, chapters and existing topics exist and are Science and active; the frozen IDs are free, or already this import's own (a re-run); new chapter IDs are the next the CMS gives; the topic IDs are either held by an open ST reservation or the next free block; no other Science chapter has a new chapter's name; row IDs don't exist, are above the highest number ever used for their prefix, and use a code that CMS rows of that class already use (or `CMS`); file shape, enums, core values, counts (`--expect`). `db:verify` gains one check for this import's rows and topics.

## Real run (after Sambit merges; session A or a new session)

1. `pg_dump` real → `~/WitoScope/CMS-backups/real-cms-<date>-pre-0085.dump`.
2. `npx tsx --env-file=.env.real scripts/migrate-guarded.ts --exclude cms_content_rows.core,cms_content_rows.core_status` (0085 adds these two columns; without the exclude the fingerprint guard stops), then `db:verify`.
3. `npm run science:concepts-build -- --dir <folder with the two decision files>`.
4. `npx tsx --env-file=.env.real scripts/import-science-concepts.ts --dir <folder> --check --expect "chapters=2,new_topics=36,rows=245"` → writes the frozen map. Give the map to the generation thread (newrows packs).
5. Optional, to keep the ST block from being taken meanwhile: `npx tsx --env-file=.env.real scripts/keys.ts reserve --kind topic --prefix ST --count 36 --purpose "science concepts import"` (the import then uses that reservation). Chapter numbers can't be reserved: if a chapter is created in between, the import refuses.
6. `--dry-run`, then `--confirm-real`, then `db:verify` again.
7. Questions on these rows: the question files' Topic IDs (nearest topic today) must be changed to the new ST IDs before they are imported; questions already on real that use these rows need moving.

## Rehearsal (24 Dec 2026, private local copies of `cms_dav_c6_base2`, 0084)

`cms_sci_concepts_test`: 0085 → db:verify ✓ → check → dry run → import (2 chapters, 36 topics, 37 class links, 245 rows: core 242 true / 3 false, all draft; 35 order lists, 320 audit rows; no other table changed) → db:verify ✓ → re-run wrote nothing → import rollback dry run, then real (245 rows, 36 topics, 2 chapters retired) → a second rollback refused → db:verify ✓. `rollback-0085.sql` refused while the import existed. `cms_sci_concepts_t3`: 0085 → rollback-0085 → back to 0084 (no core columns, kind check identical) → db:verify ✓.
