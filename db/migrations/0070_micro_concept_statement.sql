-- Micro-concepts, build step 3 (Sambit, 16 Dec 2026): the add-only import of the Fractions pilot. Schema cms only; adds only.
--
--  cms_micro_concepts.statement  One advice-style sentence for parent reports ("Compare the area, not the perimeter, …").
--                                Nullable in the table (it is empty when this runs, so no row is touched);
--                                npm run import:micro-concepts refuses any row with an empty statement.
--  cms_imports.kind              + 'micro_concepts' (the import's own audit row). Every existing kind is kept.
--  Audit                         The import writes cms_reviews rows with target 'catalogue', action 'create' and
--                                target_table cms_micro_concepts / cms_question_micro_concepts / cms_micro_concept_misconceptions,
--                                all of which the existing CHECKs already allow (target_table has no CHECK). Nothing else changes.

alter table cms.cms_micro_concepts add column statement text;

alter table cms.cms_imports drop constraint cms_imports_kind_check;
alter table cms.cms_imports add constraint cms_imports_kind_check check (kind in (
  'chapter', 'topics', 'seed', 'sources', 'book', 'originality', 'proposals', 'figures', 'updates', 'upload', 'science', 'science_rationalise',
  'tier_recompute', 'held_out', 'held_out_place', 'concept_class', 'book_chapters', 'course_upload', 'generation_pack', 'micro_concepts'));
