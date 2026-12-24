-- Science concept import (session B, Sambit 24 Dec 2026): new Science topics ("concepts") and content rows ("micro-concepts")
-- from a file, with IDs as given (scripts/import-science-concepts.ts, scripts/lib/science-concepts.ts).
-- Schema cms only; adds only: cms_imports gains the kind 'science_concepts'. Nothing else changes:
--   * topics and chapters are created through cms_save_curriculum (topic IDs from an ST reservation, 0053), the order through
--     cms_save_order, proposed topic–class links as import:science makes them;
--   * content rows are inserted by the import as cms_owner (as import:science does), source 'Claude-added', originality not
--     checked (Sambit 24 Dec 2026: as Route A questions; the sweep runs later), one cms_reviews 'create' row each.

alter table cms.cms_imports drop constraint cms_imports_kind_check;
alter table cms.cms_imports add constraint cms_imports_kind_check check (kind in (
  'chapter', 'topics', 'seed', 'sources', 'book', 'originality', 'proposals', 'figures', 'updates', 'upload', 'science', 'science_rationalise',
  'tier_recompute', 'held_out', 'held_out_place', 'concept_class', 'book_chapters', 'course_upload', 'generation_pack', 'micro_concepts', 'discovery',
  'images', 'mapping', 'science_concepts'));
