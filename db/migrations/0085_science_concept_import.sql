-- Science concept import (session B, Sambit 24 Dec 2026): new Science topics ("concepts") and content rows ("micro-concepts")
-- from a file, with IDs as given (scripts/import-science-concepts.ts, scripts/lib/science-concepts.ts; docs/science-concept-import.md).
-- Schema cms only; adds only. Roll back with scripts/sql/rollback-0085.sql (only before any science_concepts import).
--
--  * cms_imports gains the kind 'science_concepts'.
--  * cms_content_rows gains `core` (Sambit 24 Dec 2026): true = a core science row of its topic, false = an additional fact
--    around the topic; null = not tagged (every existing row). It is NOT chapter_role, which keeps its meaning (Core = in the
--    book chapter, Extension = added by us, Preview). `core_status` says who set it: 'draft' (from a file, for Sambit's review)
--    or 'reviewed'; null exactly when core is null. No screen edits it yet; content_hash and cms_save_content_row are unchanged.
--  * Nothing else: topics and chapters are created through cms_save_curriculum (topic IDs from an ST reservation, 0053), order
--    through cms_save_order, proposed topic–class links as import:science makes them; content rows are inserted by the import
--    as cms_owner (as import:science does), source 'Claude-added', originality not checked (the sweep runs later).

alter table cms.cms_imports drop constraint cms_imports_kind_check;
alter table cms.cms_imports add constraint cms_imports_kind_check check (kind in (
  'chapter', 'topics', 'seed', 'sources', 'book', 'originality', 'proposals', 'figures', 'updates', 'upload', 'science', 'science_rationalise',
  'tier_recompute', 'held_out', 'held_out_place', 'concept_class', 'book_chapters', 'course_upload', 'generation_pack', 'micro_concepts', 'discovery',
  'images', 'mapping', 'science_concepts'));

alter table cms.cms_content_rows
  add column core        boolean,
  add column core_status text check (core_status in ('draft', 'reviewed')),
  add constraint cms_content_rows_core_status check ((core is null) = (core_status is null));
