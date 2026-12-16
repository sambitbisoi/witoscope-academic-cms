// Math in the generation-pack import (0069, Q38 PR 5 minimal scope; micro-concepts step 2, Sambit 16 Dec 2026).
//
// One Math pack question → the rows the database writer (cms_gen_write_item_math) stores, as a DbBundle, and from there
// the chapter-shape Question (shared/fromDb.ts). Everything Math that is computed outside the database goes through here:
//  - the version's content_hash = structureHash() of that Question, so the typo-fix path (which compares the stored hash
//    with the question rebuilt from its rows) works on approved Math questions exactly as for chapter imports;
//  - the derived values (band, load, load driver, style, tier, trap level, isolating, points) with shared/derive.ts, as
//    the chapter import computes them (no trigger derives them for Math);
//  - the originality check of a question pack (check:originality --question-pack) reads the same Question.
// Used by scripts/lib/gen-pack.ts, scripts/check-originality.ts and the Held-out screen (Place on another topic).
import { briefText, type ImageBrief } from './image-brief.ts';
import { derive, type Derived } from './derive.ts';
import { questionFromDb, type DbBundle } from './fromDb.ts';
import { structureHash } from './version.ts';
import type { DerivedConfig, Question, WrongTag } from './types.ts';

export type MathFormat = 'MCQ-4' | 'MCQ-3' | 'True/False' | 'Typed-number' | 'Typed-decimal' | 'Typed-fraction' | 'Typed-time';
export const MATH_FORMATS: MathFormat[] = ['MCQ-4', 'MCQ-3', 'True/False', 'Typed-number', 'Typed-decimal', 'Typed-fraction', 'Typed-time'];
export const MATH_OPTION_FORMATS: MathFormat[] = ['MCQ-4', 'MCQ-3', 'True/False'];
export const isOptionFormat = (f: string) => (MATH_OPTION_FORMATS as string[]).includes(f);
export interface MathWrongTag { tag: WrongTag; misconception_id?: string | null; target_concept_id?: string | null; why?: string | null }

/** The question part of a Math pack item (pack form: figure {file, sha256}; database form: figure {key, sha256}). */
export interface MathItem {
  topic_id: string; class: number; level?: number | null;
  typical_set_id: string; pattern_id?: string | null; clone_batch_id?: string | null;
  format: MathFormat; text: string;
  options?: string[] | null; answer?: 'A' | 'B' | 'C' | 'D' | null; correct?: string | null; accepted?: string[] | null;
  concepts: { concept_id: string; involvement: number }[];
  wrong_option_tags?: ({ option: 'A' | 'B' | 'C' | 'D' } & MathWrongTag)[] | null;
  wrong_answers?: ({ value: string } & MathWrongTag)[] | null;
  drivers: { reading: number; steps: number; inhibition: number; visual: number; irrelevant_info: boolean };
  working_memory: number; math_difficulty: 'Simple' | 'Medium' | 'Complex'; is_pure_fact: boolean;
  strategy: number; strategy_type?: string | null; strategy_type_2?: string | null; strategy_other_note?: string | null;
  insight_id?: string | null; trick_ref?: string | null;
  hints?: string[] | null; solution_1: string; solution_2?: string | null; solution_2_type?: 'Smarter way' | 'Another way' | null;
  duration_s?: 30 | 60 | 90 | 120 | null;
  figure_needed?: boolean; figure_description?: string | null; figure_brief?: ImageBrief | null;
  figure?: { key?: string; file?: string; sha256: string } | null;
  author_notes?: string | null;
}

/** As SQL btrim(): spaces only. The writer trims with btrim, so this side must trim the same way. */
const bt = (s: string | null | undefined) => (s ?? '').replace(/^ +| +$/g, '');
const nn = (s: string | null | undefined) => { const t = bt(s); return t === '' ? null : t; };

/** The version's figure description as the writer stores it: the pack's own, else the image brief's text. */
export const mathFigureDescription = (it: Pick<MathItem, 'figure_description' | 'figure_brief'>) =>
  nn(it.figure_description) ?? (it.figure_brief ? briefText(it.figure_brief) : null);

/** The rows cms_gen_write_item_math writes for this item, on topic `topicId` (default: its own). */
export function mathBundle(it: MathItem, topicId: string = it.topic_id): DbBundle {
  const opts = isOptionFormat(it.format) ? (it.options ?? []).map(bt) : [];
  const ans = it.answer ? 'ABCD'.indexOf(it.answer) : -1;
  const correct = isOptionFormat(it.format) ? (opts[ans] ?? null) : nn(it.correct);
  const accepted = isOptionFormat(it.format) ? [] : (it.accepted ?? []).map(bt).filter((a) => a !== '');
  const tags = [...(it.wrong_option_tags ?? []).map((w) => ({ ...w, value: opts['ABCD'.indexOf(w.option)] ?? '' })), ...(it.wrong_answers ?? []).map((w) => ({ ...w, value: bt(w.value) }))];
  const image_path = it.figure?.key ?? null;
  const d = it.drivers;
  return {
    question: { question_id: '', file_key: null, topic_id: topicId, typical_set_id: it.typical_set_id, pattern_id: it.pattern_id ?? null,
      clone_batch_id: nn(it.clone_batch_id), locale: 'IN', class_override: null, placement_note: null, subject: 'math', setting_id: null },
    version: {
      topic_id: topicId, typical_set_id: it.typical_set_id, pattern_id: it.pattern_id ?? null, text: bt(it.text),
      figure_description: mathFigureDescription(it), image_status: it.figure ? 'has_image' : it.figure_needed ? 'needs_image' : null, image_path,
      format: it.format, correct, accepted, duration_s: it.duration_s ?? null,
      math_difficulty: it.math_difficulty, is_pure_fact: it.is_pure_fact, reading: d.reading, has_irrelevant_info: d.irrelevant_info, steps: d.steps,
      working_memory: it.working_memory, inhibition: d.inhibition, visual: d.visual, strategy: it.strategy,
      strategy_type: it.strategy_type ?? null, strategy_type_2: it.strategy_type_2 ?? null, strategy_other_note: nn(it.strategy_other_note),
      insight_id: it.insight_id ?? null, proposed_insight: null, trick_ref: nn(it.trick_ref),
      tagging_why: null, tagged_by: null, tagging_summary: null, author_notes: it.author_notes ?? null,
    },
    parts: [],
    options: opts.map((text, i) => ({ part_label: '', position: i + 1, text, is_correct: i === ans })),
    wrong: tags.map((w) => ({ part_label: '', value: w.value, tag: w.tag, misconception_id: w.tag === 'misconception' ? w.misconception_id ?? null : null,
      target_concept_id: w.tag === 'concept_error' ? w.target_concept_id ?? null : null, why: nn(w.why) })),
    concepts: it.concepts.map((c) => ({ part_label: '', concept_id: c.concept_id, involvement: Number(c.involvement) })),
    solutions: [{ slot: 1, text: bt(it.solution_1), type: null, strategy: null },
      ...(nn(it.solution_2) ? [{ slot: 2, text: bt(it.solution_2), type: it.solution_2_type ?? 'Another way', strategy: null }] : [])],
    hints: (it.hints ?? []).map((h, i) => ({ level: i + 1, text: bt(h) })).filter((h) => h.text !== ''),
    refs: [],
  };
}

/** The chapter-shape Question of a Math pack item, exactly as shared/fromDb.ts will rebuild it from the stored rows. */
export const mathQuestion = (it: MathItem, topicId: string = it.topic_id): Question => questionFromDb(mathBundle(it, topicId));

/** The version content_hash the writer stores: the structure fingerprint of shared/version.ts (not the pack's hash). */
export const mathStructureHash = (it: MathItem, topicId: string = it.topic_id) => structureHash(mathQuestion(it, topicId), topicId);

/** The derived values, as the chapter import computes them: tier against the question's Level (Q20). */
export function mathDerived(it: MathItem, cfg: DerivedConfig, conceptClass: (id: string) => number | undefined): Derived {
  return derive(mathQuestion(it), it.level ?? it.class, conceptClass, cfg);
}
