# Science concept import (0085)

Session B, 24 Dec 2026. Creates new Science **topics** ("concepts") and **content rows** ("micro-concepts") from a file, with IDs as given. First use: the 245 olympiad rows (`id-map.csv`, "New row id"), 37 new topics, 2 new chapters.

In Science the CMS has no separate concept / micro-concept tables: a concept is a topic (`ST####`), a micro-concept is a content row (`C<class>-<code>-<nnn>`).

## Files

| File | Made by | Holds |
|---|---|---|
| `placement.csv` | by hand (decisions) | per NEWC concept: CMS chapter (`SCnn` or `NEWCH-…`), merges (`topic_key`), merge into an existing topic (`existing_topic_id`), basis |
| `new-chapters.csv` | by hand (decisions) | `NEWCH-…` → name, strand |
| `chapters.csv`, `topics.csv`, `rows.csv` | `npm run science:concepts-build` | the import files (from the consolidated workbook, `id-map.csv`, the chapter files' Content tabs and the two decision files) |
| `.local-import/science-concepts-id-map.csv` | the first `--check` | the **frozen** map: `NEWCH-…` → `SCnn`, topic_key → `ST####`. Never rewritten |
| `.local-import/science-concepts-row-map.csv` | the real write | proposed_id → row_id → topic_id |

`--chapter-role-from` has no default (chapter files: all Extension; consolidated Level: Core / Stretch through `--level-map`). Sambit decides.

## What the import does

- **Checks (stop on any):** curriculum owned by the CMS; strands, chapters and existing topics exist and are Science and active; the frozen IDs are free, or already this import's own (a re-run); new chapter IDs are the next the CMS gives; the topic IDs are either held by an open ST reservation or the next free block; no other Science chapter has a new chapter's name; row IDs don't exist, are above the highest number ever used for their prefix, and use a code that CMS rows of that class already use (or `CMS`); file shape, enums, counts (`--expect`).
- **Writes, one transaction:** reserves the ST block (unless already reserved) → chapters (`cms_save_curriculum`) → topics with active class links, source `CMS` (`cms_save_curriculum`, given IDs) → chapter and topic order, new items last (`cms_save_order`) → **proposed** links on existing topics for classes not yet linked → content rows (source `Claude-added`, originality not checked, "Filed under" copied from the prefix's other rows). One `cms_imports` row (kind `science_concepts`), one audit row per row, topic, chapter, order list and reservation.
- **Guard:** fingerprint of every cms table; anything outside chapters, topics, topic classes, order, proposals, content rows, reservations and the lease → rolled back (exit 3).
- **Re-run:** writes nothing. A row or topic that exists but differs → stop.

## Real run (after Sambit merges; session A or a new session)

1. `pg_dump` real → `~/WitoScope/CMS-backups/real-cms-<date>-pre-0085.dump`.
2. `npx tsx --env-file=.env.real scripts/migrate-guarded.ts` (0085), then `db:verify`.
3. Rebuild the files after the chapter_role decision: `npm run science:concepts-build -- --chapter-role-from <…> [--level-map "…"] --dir <folder>`.
4. `npx tsx --env-file=.env.real scripts/import-science-concepts.ts --dir <folder> --check --expect "chapters=2,new_topics=37,rows=245"` → writes the frozen map. Give the map to the generation thread (newrows packs).
5. Optional, to keep the ST block from being taken meanwhile: `npx tsx --env-file=.env.real scripts/keys.ts reserve --kind topic --prefix ST --count 37 --purpose "science concepts import"` (the import then uses that reservation). Chapter numbers can't be reserved: if a chapter is created in between, the import refuses.
6. `--dry-run`, then `--confirm-real`, then `npm run db:verify` again.
7. The question files' Topic IDs (nearest topic today) must be changed to the new ST IDs before those questions are imported.

Rehearsed 24 Dec 2026 on a private local copy (`cms_sci_concepts_test`, from `cms_dav_c6_base2`, 0084): 0085 → db:verify ✓ → import (2 chapters, 37 topics, 245 rows, 322 audit rows, nothing else changed) → db:verify ✓ → re-run wrote nothing.
