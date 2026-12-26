// Q38 PR 1: the generation pack import ("pack mode"): Science, English (0057) and Math (0069). Plan: docs/plan-2026-11-23-q38-direct-generation.md §2.
//
// A pack (schema/generation-pack.schema.json) is one run of the engine, in our own wording, with run-local IDs only.
// This module validates it, picks what to import (pilot: only what Sambit approved in the Mac review pack; steady state:
// everything that passed the checks), uploads figures FIRST (R2, verified), then writes small batches through the
// admin-checked cms_gen_import_batch: each batch is its own transaction on a fresh connection, and the CMS keeps a
// per-item ledger (cms_generation_items), so a pooler drop or a pause loses only the open batch and a re-run continues.
// The CMS mints every key and catalogue ID. Nothing outside the run is added, edited or flagged.
import { createHash } from 'node:crypto';
import { briefProblem, type ImageBrief } from '../../shared/image-brief.ts';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import Ajv2020, { type ErrorObject } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import type { Sql, UnitRunner } from './db.ts';
import { readRaw, type Cell } from './xlsx.ts';
import { mixWarnings, passageLinkProblems, wordCount, wordRange, questionRange, PASSAGE_ID, type MixTopics, type QuestionCounts, type WordLimits } from '../../shared/passage.ts';
import { isOptionFormat, mathDerived, mathStructureHash, type MathItem } from '../../shared/math-pack.ts';
import { typedTimeProblems } from '../../shared/typed-time.ts';
import type { DerivedConfig } from '../../shared/types.ts';

// ---------------------------------------------------------------- types
export type Role = 'primary' | 'secondary' | 'supporting';
export type Decision = 'approve' | 'fix' | 'drop' | 'rescue' | null;
export interface PackOriginalityResult { result: 'clear' | 'flagged' | 'near_copy' | 'no_sources'; similarity: number; same_numbers?: boolean | null; closest_ref?: string | null; field?: string | null }
export interface PackQuestion {
  local_id: string; subject: 'science'; topic_id: string; class: number; level?: number | null;
  format: 'MCQ-4' | 'MCQ-3' | 'True/False'; display_format?: string | null; text: string; options: string[]; answer: 'A' | 'B' | 'C' | 'D';
  solution_1: string; solution_2?: string | null; figure_needed?: boolean; figure_description?: string | null;
  figure?: { file: string; sha256: string; width?: number; height?: number; svg?: string | null; alt?: string | null } | null;
  /** Images PR (DL-040): the structured image brief (shared/image-brief.ts); written to image_brief, figure_description = its text */
  figure_brief?: ImageBrief | null;
  linked_rows: { row_id: string; role: Role }[]; misconception?: { row_id: string; item_no: number } | null;
  wrong_option_tags?: { option: 'A' | 'B' | 'C' | 'D'; tag: string; row_id?: string | null; item_no?: number | null; why?: string | null }[];
  science_question_type?: number | null; setting?: { setting_id: string } | { new: string } | null; setting_note?: string | null; setting_familiarity?: string | null;
  hidden_idea?: boolean | null; experiment?: boolean | null;
  drivers?: { reading?: number | null; steps?: number | null; inhibition?: number | null; visual?: number | null; irrelevant_info?: boolean | null };
  safety_note?: string | null; author_notes?: string | null;
  passed: boolean; warnings?: { kind: string; reason: string }[]; warning_reason?: string | null; checks?: Record<string, unknown>;
  originality: 'not_checked' | PackOriginalityResult; review?: { decision?: Decision; comment?: string | null } | null;
}
/** English E5 (0057, plan docs/plan-2026-11-28-english-grammar.md §6): an English (Grammar) question of a grammar run. */
export type WrongTagEn = 'misconception' | 'concept_error' | 'shortcut' | 'partial' | 'lost_step' | 'used_irrelevant' | 'misread' | 'unit_slip' | 'implausible' | 'l1_interference';
export interface EnglishPackQuestion {
  local_id: string; subject: 'grammar'; topic_id: string; class: number; level?: number | null;
  format: 'MCQ-4' | 'MCQ-3' | 'True/False' | 'Typed-text' | 'Typed-word' | 'Typed-sentence' | 'Reorder-words' | 'Spot-the-error';
  text: string; options?: string[]; answer?: 'A' | 'B' | 'C' | 'D' | null; correct?: string | null; accepted?: string[]; word_tiles?: string[]; correction?: string | null;
  concepts: { concept_id: string; involvement: number }[]; item_type?: string | null; question_level?: number | null;
  misconception?: { concept_id: string; item_no: number } | null;
  wrong_option_tags?: { option: 'A' | 'B' | 'C' | 'D'; tag: WrongTagEn; concept_id?: string | null; item_no?: number | null; target_concept_id?: string | null; why?: string | null }[];
  wrong_answers?: { value: string; tag: WrongTagEn; concept_id?: string | null; item_no?: number | null; target_concept_id?: string | null; why?: string | null }[];
  drivers?: { reading?: number | null; steps?: number | null; inhibition?: number | null; visual?: number | null; irrelevant_info?: boolean | null };
  is_pure_fact?: boolean | null; hidden_idea?: boolean | null; setting?: { setting_id: string } | { new: string } | null; setting_note?: string | null; setting_familiarity?: string | null;
  word_set_id?: string | null; regional_item_rule?: 'accept_both' | 'never_test' | 'teach_uk_never_us_wrong' | null; hints?: string[]; solution_1: string; duration_s?: number | null;
  figure_needed?: boolean; figure_description?: string | null; author_notes?: string | null;
  /** Q47: twin group (TG-…), the kept sibling of an extra (local_id in the pack, or a question ID), the clone key as the engine saw it */
  twin_group?: string | null; extra_of?: string | null; clone_key?: string | null;
  /** Passage model (0066): a passage's local_id in this pack, or an existing PSG-…; then item type IT12 and a comprehension level */
  passage?: string | null; comprehension_level?: 'literal' | 'inferential' | 'evaluative' | null;
  /** 0086: the structured picture brief (shared/image-brief.ts); needs figure_needed; gen:import attaches it (cms_gen_set_briefs) */
  figure_brief?: ImageBrief | null;
  /** never in an English pack (no drawn figure files); here so the shared code can read it */ figure?: undefined;
  passed: boolean; warnings?: { kind: string; reason: string }[]; warning_reason?: string | null; checks?: Record<string, unknown>;
  originality: 'not_checked' | PackOriginalityResult; review?: { decision?: Decision; comment?: string | null } | null;
}
/** Math (0069, Q38 PR 5 minimal scope): one part; existing catalogue items only; micro-concept links (0068). */
export interface MathPackQuestion extends MathItem {
  local_id: string; subject: 'math';
  /** the figure as the pack carries it (relative PNG); dbItem turns it into its R2 key */
  figure?: { file: string; sha256: string; width?: number; height?: number; svg?: string | null; alt?: string | null } | null;
  micro_concepts?: { primary: string; secondary?: string[]; confidence?: 'high' | 'medium' | null } | null; sample?: boolean;
  /** never in a Math pack (settings are out of the minimal scope); here so the shared code can read it */ setting?: undefined; setting_note?: undefined;
  passed: boolean; warnings?: { kind: string; reason: string }[]; warning_reason?: string | null; checks?: Record<string, unknown>;
  originality: 'not_checked' | PackOriginalityResult; review?: { decision?: Decision; comment?: string | null } | null;
}
export type AnyPackQuestion = PackQuestion | EnglishPackQuestion | MathPackQuestion;
/** Passage model (0066): a Reading passage of an English pack; our own writing. */
export interface PassageOriginality { result: 'clear' | 'flagged' | 'near_copy' | 'sources_missing'; similarity: number; longest_run: number; identical_lines?: number | null;
  closest_ref?: string | null; checked?: string[]; missing?: string[]; tool: string; thresholds?: Record<string, unknown>; checked_at?: string | null }
export interface PackPassage {
  local_id: string; class: number; locale?: 'IN' | 'US'; passage_type: string; title: string; text: string;
  /** 0086: the other classes the passage serves; each class has its own questions (a question's level is one of the passage's classes) */
  extra_classes?: number[];
  data_blocks?: { kind: string; title?: string | null; columns: string[]; rows: unknown[][]; unit?: string | null; caption?: string | null }[];
  reading_level: number; setting?: { setting_id: string } | { new: string } | null; topic_note?: string | null; familiarity: string;
  picture_needed?: boolean; figure_brief?: Record<string, unknown> | null; author_notes?: string | null;
  passed: boolean; warnings?: { kind: string; reason: string }[]; warning_reason?: string | null; checks?: Record<string, unknown>;
  review?: { decision?: Decision; comment?: string | null } | null; originality: 'not_checked' | PassageOriginality;
}
/** The passage settings (cms_gen_config, 0066); defaults = the 10 Dec values. */
export interface PassageSettings { passage_word_limits: WordLimits; passage_question_counts: QuestionCounts; passage_mix_topics: MixTopics }
export const DEFAULT_PASSAGE_SETTINGS: PassageSettings = {
  passage_word_limits: { IN: { default: { 1: [40, 60], 2: [60, 100], 3: [100, 150], 4: [150, 200], 5: [200, 250], 6: [200, 300] },
                               poem: { 1: [20, 60], 2: [30, 100], 3: [40, 150], 4: [60, 200], 5: [60, 250], 6: [80, 350] } } },
  passage_question_counts: { IN: { 1: [2, 3], 2: [2, 3], 3: [3, 5], 4: [3, 5], 5: [3, 5], 6: [3, 5] } },
  passage_mix_topics: { vocabulary: ['GT0217', 'GT0219'], main_idea: ['GT0198', 'GT0199', 'GT0200'] },
};
export interface Pack {
  file_schema: 'generation-pack/1';
  run: { source_run: string; subject: 'science' | 'math' | 'grammar'; route: 'A' | 'B'; engine?: string; engine_version?: string; prompt_hashes?: Record<string, string>;
         models?: Record<string, string>; cms_commit?: string | null; snapshot_id?: string | null; rule_version?: string | null; topics?: string[];
         cost_usd?: number | null; cost_detail?: Record<string, unknown>; tokens_in?: number | null; tokens_out?: number | null; created_at?: string | null };
  originality?: { tool: string; checked_at: string; threshold: number; near_copy_threshold: number; read?: string[]; missing?: string[]; report_file?: string | null; report_sha256?: string | null } | null;
  catalogue_new?: { settings?: { local_id: string; name: string; description?: string | null }[] };
  questions: AnyPackQuestion[];
  /** Passage model (0066): English packs only */
  passages?: PackPassage[];
}

// ---------------------------------------------------------------- validation
const schema = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', 'schema', 'generation-pack.schema.json'), 'utf8'));
const ajv = new Ajv2020({ allErrors: true, strict: false });
(addFormats as unknown as (a: Ajv2020) => void)(ajv);
const validateSchema = ajv.compile(schema);
const plain = (e: ErrorObject, pack: unknown) => {
  const m = /^\/questions\/(\d+)(.*)$/.exec(e.instancePath);
  const lid = m ? (pack as Pack).questions?.[Number(m[1])]?.local_id ?? `question ${Number(m[1]) + 1}` : null;
  const at = (m ? m[2] ?? "" : e.instancePath).replace(/\//g, '.').replace(/^\./, '') || (lid ? '' : 'the pack');
  const what = e.keyword === 'additionalProperties' ? `unknown field "${(e.params as { additionalProperty: string }).additionalProperty}"`
    : e.keyword === 'required' ? `missing "${(e.params as { missingProperty: string }).missingProperty}"` : e.message ?? e.keyword;
  return `${lid ? `${lid}: ` : ''}${at ? `${at} ` : ''}${what}`;
};

/** Schema + cross-field problems. An empty list = the pack can be imported. */
export function packProblems(pack: unknown, packDir?: string): string[] {
  if (!validateSchema(pack)) return [...new Set((validateSchema.errors ?? []).filter((e) => e.keyword !== 'oneOf' && e.keyword !== 'if').map((e) => plain(e, pack)))].slice(0, 200);
  const p = pack as Pack, out: string[] = [];
  const seen = new Set<string>();
  const settings = new Set((p.catalogue_new?.settings ?? []).map((s) => s.local_id));
  if (settings.size !== (p.catalogue_new?.settings ?? []).length) out.push('catalogue_new.settings: a local_id is used twice');
  for (const q0 of p.questions) {
    const at = q0.local_id;
    if (seen.has(at)) out.push(`${at}: local_id is used twice in the run`); seen.add(at);
    if (q0.subject !== p.run.subject) out.push(`${at}: subject ${q0.subject}, but the run is ${p.run.subject}`);
    // English E5: its own checks (the database checks them again, item by item)
    if (q0.subject === 'grammar') {
      out.push(...englishProblems(q0, settings));
      // Q47: an extra names the sibling kept for its slot: a local_id in this pack, or a question already imported (GQ…)
      const x = q0.extra_of;
      if (x && x === at) out.push(`${at}: extra_of names the question itself`);
      else if (x && !/^GQ\d{6}$/.test(x) && !p.questions.some((o) => o.local_id === x)) out.push(`${at}: extra_of "${x}" is not a local_id in this pack or a question ID`);
      continue;
    }
    // 0069: Math, its own checks (the database checks them again, item by item)
    if (q0.subject === 'math') { out.push(...mathProblems(q0, packDir)); continue; }
    const q = q0;
    const need = q.format === 'MCQ-4' ? 4 : q.format === 'MCQ-3' ? 3 : 2;
    if (q.options.length !== need) out.push(`${at}: ${q.format} needs ${need} options, it has ${q.options.length}`);
    if ('ABCD'.indexOf(q.answer) >= q.options.length) out.push(`${at}: answer ${q.answer} is not one of its options`);
    if (q.linked_rows.filter((l) => l.role === 'primary').length !== 1) out.push(`${at}: needs exactly one primary row`);
    if (new Set(q.linked_rows.map((l) => l.row_id)).size !== q.linked_rows.length) out.push(`${at}: a content row is linked twice`);
    for (const t of q.wrong_option_tags ?? []) {
      if (t.option === q.answer) out.push(`${at}: the correct option ${t.option} can't be tagged`);
      if ((t.tag === 'misconception' || t.tag === 'concept_error') && !q.linked_rows.some((l) => l.row_id === t.row_id)) out.push(`${at}: option ${t.option} ${t.tag} needs a row of its own linked rows (${t.row_id ?? 'none'})`);
      if (t.tag === 'misconception' && !t.item_no) out.push(`${at}: option ${t.option} misconception needs an item number`);
    }
    if (q.misconception && !q.linked_rows.some((l) => l.row_id === q.misconception!.row_id)) out.push(`${at}: misconception ${q.misconception.row_id} #${q.misconception.item_no} is not on one of its linked rows`);
    if (q.setting && 'new' in q.setting && !settings.has(q.setting.new)) out.push(`${at}: new setting "${q.setting.new}" is not in catalogue_new.settings`);
    out.push(...figureProblems(q, packDir));
  }
  if (p.run.route === 'B') {
    const unchecked = p.questions.filter((q) => q.originality === 'not_checked').map((q) => q.local_id);
    if (unchecked.length) out.push(`route B checks originality on the Mac before writing; not checked: ${unchecked.slice(0, 10).join(', ')}${unchecked.length > 10 ? ', …' : ''}`);
    if (!p.originality) out.push('route B: the pack has no originality block (tool, checked_at, thresholds)');
  }
  out.push(...passageProblems(p));
  if (p.originality?.report_file && packDir) {
    const f = resolve(packDir, p.originality.report_file);
    if (!existsSync(f)) out.push(`originality report ${p.originality.report_file} is missing`);
    else if (p.originality.report_sha256 && sha256(readFileSync(f)) !== p.originality.report_sha256) out.push(`originality report ${p.originality.report_file} changed since the pack was made (sha256)`);
  }
  return out;
}

/** The figure and image brief of a Science or Math question: brief shape; PNG present, unchanged, ≥ 1800 px wide. */
function figureProblems(q: PackQuestion | MathPackQuestion, packDir?: string): string[] {
  const out: string[] = [], at = q.local_id;
  if (q.figure_brief !== undefined && q.figure_brief !== null) { const bp = briefProblem(q.figure_brief); if (bp) out.push(`${at}: figure_brief: ${bp}`); }
  if (q.figure && packDir) {
    const f = resolve(packDir, q.figure.file);
    if (!existsSync(f)) out.push(`${at}: figure ${q.figure.file} is missing`);
    else {
      const b = readFileSync(f);
      if (sha256(b) !== q.figure.sha256) out.push(`${at}: figure ${q.figure.file} changed since the pack was made (sha256)`);
      const sz = pngSize(b);
      if (!sz) out.push(`${at}: figure ${q.figure.file} is not a PNG`);
      else if (sz.width < MIN_FIGURE_WIDTH) out.push(`${at}: figure ${q.figure.file} is ${sz.width} px wide; the figure rule needs ≥ ${MIN_FIGURE_WIDTH} px`);
      if (b.length > 50 * 1024 * 1024) out.push(`${at}: figure ${q.figure.file} is over 50 MB`);
    }
  }
  return out;
}

/** 0069: cross-field problems of one Math question (the schema already checked the shape; the database checks the catalogue). */
export function mathProblems(q: MathPackQuestion, packDir?: string): string[] {
  const out: string[] = [], at = q.local_id;
  const opts = q.options ?? [];
  if (isOptionFormat(q.format)) {
    const need = q.format === 'MCQ-4' ? 4 : q.format === 'MCQ-3' ? 3 : 2;
    if (opts.length !== need) out.push(`${at}: ${q.format} needs ${need} options, it has ${opts.length}`);
    if (q.format === 'True/False' && opts.length === 2 && (opts[0] !== 'True' || opts[1] !== 'False')) out.push(`${at}: True/False options must be "True", "False"`);
    if (new Set(opts.map((o) => o.trim().toLowerCase())).size !== opts.length) out.push(`${at}: two options are the same`);
    if (!q.answer || 'ABCD'.indexOf(q.answer) >= opts.length) out.push(`${at}: answer ${q.answer ?? '(none)'} is not one of its options`);
    if (q.correct) out.push(`${at}: an option format takes "answer" (A–D), not "correct"`);
    if (q.accepted?.length) out.push(`${at}: accepted forms are for typed formats only`);
    if (q.wrong_answers?.length) out.push(`${at}: an option format tags its options (wrong_option_tags), not wrong_answers`);
  } else {
    if (opts.length) out.push(`${at}: a ${q.format} question has no options`);
    if (q.answer) out.push(`${at}: a ${q.format} question takes "correct", not "answer"`);
    if (!q.correct?.trim()) out.push(`${at}: a ${q.format} question needs "correct" (the answer)`);
    if (q.wrong_option_tags?.length) out.push(`${at}: a ${q.format} question has no options to tag (use wrong_answers)`);
    if (q.format === 'Typed-time' && q.correct) for (const m of typedTimeProblems({ correct: q.correct.trim(), options: [] }).errors) out.push(`${at}: ${m}`);
    for (const w of q.wrong_answers ?? []) if (w.value.trim() === (q.correct ?? '').trim()) out.push(`${at}: the correct answer "${w.value}" is also tagged as wrong`);
  }
  const tested = new Set(q.concepts.map((c) => c.concept_id));
  if (tested.size !== q.concepts.length) out.push(`${at}: a concept is tested twice`);
  if (!q.concepts.some((c) => Number(c.involvement) === 1)) out.push(`${at}: needs at least one concept at involvement 1.0 (central)`);
  const seenOpt = new Set<string>();
  for (const t of q.wrong_option_tags ?? []) {
    if (t.option === q.answer) out.push(`${at}: the correct option ${t.option} can't be tagged`);
    if ('ABCD'.indexOf(t.option) >= opts.length) out.push(`${at}: option ${t.option} is not an option`);
    if (seenOpt.has(t.option)) out.push(`${at}: option ${t.option} is tagged twice`); seenOpt.add(t.option);
  }
  const m = q.micro_concepts;
  if (m) {
    const sec = m.secondary ?? [];
    if (sec.includes(m.primary)) out.push(`${at}: micro-concept ${m.primary} is both primary and secondary`);
    if (new Set(sec).size !== sec.length) out.push(`${at}: a secondary micro-concept is listed twice`);
  }
  if (q.sample && !m) out.push(`${at}: "sample" needs micro_concepts (it is a sample of its primary micro-concept)`);
  out.push(...figureProblems(q, packDir));
  return out;
}

/** Passage model (0066): the passages of a pack and the link of each question to one (the schema already checked the shape). */
export function passageProblems(p: Pack): string[] {
  const out: string[] = [], ps = p.passages ?? [];
  if (ps.length && p.run.subject !== 'grammar') out.push('passages are for English (grammar) packs only');
  const byId = new Map<string, PackPassage>();
  for (const x of ps) {
    if (byId.has(x.local_id)) out.push(`passage ${x.local_id}: local_id is used twice`);
    byId.set(x.local_id, x);
    if (p.questions.some((q) => q.local_id === x.local_id)) out.push(`passage ${x.local_id}: local_id is also a question's`);
    if (PASSAGE_ID.test(x.local_id)) out.push(`passage ${x.local_id}: a pack passage takes a run-local ID, not a CMS passage ID`);
    if (!x.text.trim()) out.push(`passage ${x.local_id}: the text is empty`);
    for (const [i, b] of (x.data_blocks ?? []).entries()) if (b.rows.some((r) => r.length !== b.columns.length)) out.push(`passage ${x.local_id}: data block ${i + 1}: every row needs one cell per column`);
    if (x.picture_needed && !x.figure_brief) out.push(`passage ${x.local_id}: a picture is needed, so the figure brief is required`);
    if (p.run.route === 'B' && x.originality === 'not_checked') out.push(`passage ${x.local_id}: route B checks passage originality on the Mac before the import (npm run check:originality -- --passage-pack)`);
    if (x.setting && 'new' in x.setting && !(p.catalogue_new?.settings ?? []).some((s) => s.local_id === (x.setting as { new: string }).new)) out.push(`passage ${x.local_id}: new setting "${x.setting.new}" is not in catalogue_new.settings`);
    if (!p.questions.some((q) => (q as EnglishPackQuestion).passage === x.local_id)) out.push(`passage ${x.local_id}: no question uses it`);
    const extra = x.extra_classes ?? [];
    if (extra.includes(x.class)) out.push(`passage ${x.local_id}: extra_classes repeats its own class ${x.class}`);
    if (new Set(extra).size !== extra.length) out.push(`passage ${x.local_id}: a class is listed twice in extra_classes`);
  }
  for (const q of p.questions) {
    if (q.subject !== 'grammar') continue;
    const e = q as EnglishPackQuestion, at = e.local_id;
    for (const m of passageLinkProblems({ item_type: e.item_type, passage: e.passage, comprehension_level: e.comprehension_level })) out.push(`${at}: ${m}`);
    if (!e.passage) continue;
    const x = byId.get(e.passage);
    if (!x && !PASSAGE_ID.test(e.passage)) out.push(`${at}: passage "${e.passage}" is not a passage of this pack or a PSG-… ID`);
    // 0086: a passage may serve more classes; the question's class (its level) picks its class's set
    const classes = x ? passageClasses(x) : [];
    if (x && !classes.includes(e.class)) out.push(`${at}: Class ${e.class}, but its passage ${x.local_id} is ${classes.length > 1 ? 'for ' : ''}Class ${classes.join(', ')}`);
    if (x && !classes.includes(e.level ?? e.class)) out.push(classes.length > 1 ? `${at}: level ${e.level}, but a passage question's level is one of its passage's classes (${classes.join(', ')})`
      : `${at}: level ${e.level}, but a passage question's level is its passage's class (${x.class})`);
    if (x && e.drivers?.reading != null && e.drivers.reading < x.reading_level) out.push(`${at}: Reading ${e.drivers.reading} is below its passage's reading level ${x.reading_level}`);
  }
  return out;
}

/** 0086: every class a passage serves: its own class first, then its extra classes in order. */
export const passageClasses = (x: Pick<PackPassage, 'class' | 'extra_classes'>) => [x.class, ...[...new Set(x.extra_classes ?? [])].filter((c) => c !== x.class).sort((a, b) => a - b)];

/** English E5: cross-field problems of one English question (the schema already checked the shape). */
export function englishProblems(q: EnglishPackQuestion, newSettings: Set<string> = new Set()): string[] {
  const out: string[] = [], at = q.local_id;
  const optionFormat = q.format === 'MCQ-4' || q.format === 'MCQ-3' || q.format === 'True/False';
  const opts = q.options ?? [];
  if (optionFormat) {
    const need = q.format === 'MCQ-4' ? 4 : q.format === 'MCQ-3' ? 3 : 2;
    if (opts.length !== need) out.push(`${at}: ${q.format} needs ${need} options, it has ${opts.length}`);
    // 0086: English options are compared by their exact text (case and punctuation count), as the database does
    if (new Set(opts.map((o) => o.trim())).size !== opts.length) out.push(`${at}: two options are the same`);
    if (!q.answer || 'ABCD'.indexOf(q.answer) >= opts.length) out.push(`${at}: answer ${q.answer ?? '(none)'} is not one of its options`);
    if (q.correct) out.push(`${at}: an option format takes "answer" (A–D), not "correct"`);
    if (q.wrong_answers?.length) out.push(`${at}: an option format tags its options (wrong_option_tags), not wrong_answers`);
  } else {
    if (opts.length) out.push(`${at}: a ${q.format} question has no options`);
    if (!q.correct?.trim()) out.push(`${at}: a ${q.format} question needs "correct" (the answer)`);
    if (q.wrong_option_tags?.length) out.push(`${at}: a ${q.format} question has no options to tag (use wrong_answers)`);
  }
  if (q.format === 'Reorder-words' && (q.word_tiles ?? []).length < 2) out.push(`${at}: Reorder-words needs 2 or more word_tiles`);
  if (q.format === 'Spot-the-error') {
    if ((q.word_tiles ?? []).length < 2) out.push(`${at}: Spot-the-error needs the sentence's words in word_tiles`);
    else if (!q.word_tiles!.includes(q.correct ?? '')) out.push(`${at}: Spot-the-error: the wrong word "${q.correct}" is not one of word_tiles`);
    if (!q.correction?.trim()) out.push(`${at}: Spot-the-error needs the correction`);
  }
  if (q.format !== 'Reorder-words' && q.format !== 'Spot-the-error' && (q.word_tiles ?? []).length) out.push(`${at}: word_tiles are only for Reorder-words and Spot-the-error`);
  const tested = new Set(q.concepts.map((c) => c.concept_id));
  if (tested.size !== q.concepts.length) out.push(`${at}: a concept is tested twice`);
  if (!q.concepts.some((c) => Number(c.involvement) === 1)) out.push(`${at}: needs at least one concept at involvement 1.0 (central)`);
  if (q.misconception && !tested.has(q.misconception.concept_id)) out.push(`${at}: misconception ${q.misconception.concept_id}-M${q.misconception.item_no} is not an item of a tested concept`);
  for (const t of [...(q.wrong_option_tags ?? []), ...(q.wrong_answers ?? [])]) {
    const where = 'option' in t ? `option ${t.option}` : `wrong answer "${t.value}"`;
    if ('option' in t && t.option === q.answer) out.push(`${at}: the correct option ${t.option} can't be tagged`);
    if ('option' in t && 'ABCD'.indexOf(t.option) >= opts.length) out.push(`${at}: ${where} is not an option`);
    if (t.tag === 'misconception' && (!t.concept_id || !t.item_no)) out.push(`${at}: ${where} misconception needs concept_id and item_no`);
    else if (t.tag === 'misconception' && !tested.has(t.concept_id!)) out.push(`${at}: ${where} misconception ${t.concept_id}-M${t.item_no} is not an item of a tested concept`);
    if (t.tag === 'concept_error' && t.target_concept_id && !tested.has(t.target_concept_id)) out.push(`${at}: ${where} concept error names ${t.target_concept_id}, not a tested concept`);
  }
  if (q.setting && 'new' in q.setting && !newSettings.has(q.setting.new)) out.push(`${at}: new setting "${q.setting.new}" is not in catalogue_new.settings`);
  // 0086: picture questions: the brief's shape, and a brief means the picture is needed (it imports as Image needed)
  if (q.figure_brief) {
    const bp = briefProblem(q.figure_brief);
    if (bp) out.push(`${at}: figure_brief: ${bp}`);
    if (!q.figure_needed) out.push(`${at}: a figure_brief needs figure_needed: true`);
  }
  return out;
}

// ---------------------------------------------------------------- helpers
export const MIN_FIGURE_WIDTH = 1800;   // Math figure rule (18 Nov): PNG ≥ 1800 px wide; same for Science (plan §2.5)
export const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
export function pngSize(b: Buffer): { width: number; height: number } | null {
  if (b.length < 24 || b.readUInt32BE(0) !== 0x89504e47 || b.toString('ascii', 12, 16) !== 'IHDR') return null;
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}
const canon = (v: unknown): unknown => Array.isArray(v) ? v.map(canon)
  : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v as object).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => [k, canon((v as Record<string, unknown>)[k])])) : v;
/** The question's content fingerprint: everything that is the question itself (not the review decision, the checks,
 *  the warnings or the originality score). The same item re-sent with the same hash is "unchanged". */
export function contentHash(q: AnyPackQuestion): string {
  // figure_brief is left out: a brief added to a pack later (images:briefs) never makes an imported question "changed"
  // Q47: twin group, extra_of and clone key are left out too: they are set on the question after the import (cms_set_twins)
  const { review: _r, warnings: _w, warning_reason: _wr, checks: _c, passed: _p, originality: _o, figure, figure_brief: _fb, ...rest0 } = q;
  const { twin_group: _tg, extra_of: _xo, clone_key: _ck, ...rest } = rest0 as EnglishPackQuestion;
  return sha256(JSON.stringify(canon({ ...rest, figure: figure ? { sha256: figure.sha256 } : null })));
}
/** A passage's content fingerprint (not its review, checks, warnings or originality). */
export function passageHash(x: PackPassage): string {
  const { review: _r, warnings: _w, warning_reason: _wr, checks: _c, passed: _p, originality: _o, ...rest } = x;
  return sha256(JSON.stringify(canon(rest)));
}
/** Published R2 key of a figure: flat, under figures/ (upload-figures and /api/files accept only figures/<name>.png). */
export const figureKey = (runCode: string, localId: string) => `figures/${runCode}-${localId}.png`;

// ---------------------------------------------------------------- the Mac review pack (pilot approvals)
export interface ReviewDecisions { sha256: string; decisions: Map<string, { decision: Decision; comment: string | null; sheet: string }> }
const DECISION: Record<string, Decision> = { approve: 'approve', approved: 'approve', fix: 'fix', drop: 'drop', rescue: 'rescue' };
/** Reads "Decision (…)" + "Comment" by "Slot" from the Questions and Failed checks tabs (header in row 1). */
export async function readReviewPack(path: string): Promise<ReviewDecisions> {
  const w = await readRaw(path);
  const decisions: ReviewDecisions['decisions'] = new Map();
  for (const sheet of ['Questions', 'Failed checks']) {
    const rows = w.sheets.get(sheet);
    if (!rows?.length) continue;
    const head = rows[0]!.map((c) => String(c ?? '').trim());
    const iSlot = head.findIndex((h) => /^slot$/i.test(h)), iDec = head.findIndex((h) => /^decision\b/i.test(h)), iCom = head.findIndex((h) => /^comment$/i.test(h));
    if (iSlot < 0 || iDec < 0) throw new Error(`${path}: tab "${sheet}" has no Slot / Decision column`);
    for (const r of rows.slice(1)) {
      const slot = str(r[iSlot]); if (!slot) continue;
      const raw = str(r[iDec]);
      const d = raw ? DECISION[raw.toLowerCase().split(/[\s(/:]/)[0]!] : null;
      if (raw && d === undefined) throw new Error(`${path}: ${sheet} ${slot}: decision "${raw}" is not Approve / Fix / Drop / Rescue`);
      decisions.set(slot, { decision: d ?? null, comment: iCom >= 0 ? str(r[iCom]) : null, sheet });
    }
  }
  return { sha256: w.sha256, decisions };
}
const str = (c: Cell | undefined) => (c === null || c === undefined || String(c).trim() === '' ? null : String(c).trim());

// ---------------------------------------------------------------- what to import
export type Mode = 'pilot' | 'steady';
export type DropStatus = 'dropped_near_copy' | 'dropped_review' | 'dropped_checks';
export interface Planned { q: AnyPackQuestion; hash: string; drop: { status: DropStatus; reason: string } | null }
export function planItems(pack: Pack, mode: Mode, review: ReviewDecisions | null): Planned[] {
  return [...pack.questions].sort((a, b) => a.local_id.localeCompare(b.local_id)).map((q0) => {
    const r = review?.decisions.get(q0.local_id);
    const q: AnyPackQuestion = r ? { ...q0, review: { decision: r.decision, comment: r.comment } } : q0;
    const d = q.review?.decision ?? null;
    const o = q.originality;
    const drop = (status: DropStatus, reason: string): Planned => ({ q, hash: contentHash(q), drop: { status, reason } });
    if (o !== 'not_checked' && o.result === 'near_copy') return drop('dropped_near_copy', `near-copy (${o.field ?? 'text'} ${o.similarity}, closest ${o.closest_ref ?? '?'}); never stored`);
    if (d === 'drop') return drop('dropped_review', 'Mac review: Drop');
    if (!q.passed && d !== 'rescue') return drop('dropped_checks', `failed the engine's checks${q.warning_reason ? ` (${q.warning_reason})` : ''}`);
    if (mode === 'pilot' && d !== 'approve' && d !== 'rescue') return drop('dropped_review', d === 'fix' ? 'Mac review: Fix (not imported until approved)' : 'not approved in the Mac review pack yet');
    return { q, hash: contentHash(q), drop: null };
  });
}

// ---------------------------------------------------------------- passage sets (0066)
export interface PassageSet {
  key: string; passage: PackPassage | null; passage_id: string | null; hash: string; cls: number; min: number;
  /** 0086: a new passage's minimum per class it serves (passage_question_counts); sent as min_by_class */
  minByClass: Record<number, number>;
  questions: Planned[]; dropped: Planned[]; drop: { reason: string } | null; review: { decision?: Decision; comment?: string | null } | null; warnings: string[];
}
/** The passage sets of a pack: each passage with its questions. A passage dropped (near-copy, review, failed checks, pilot not
 *  approved) drops its questions; a NEW passage left with fewer questions than its class minimum (passage_question_counts) is
 *  dropped whole. Word range, question count and the P6 mix are warnings only. Questions on an existing PSG-… form a set too. */
export function planPassageSets(pack: Pack, planned: Planned[], mode: Mode, review: ReviewDecisions | null, settings: PassageSettings = DEFAULT_PASSAGE_SETTINGS): PassageSet[] {
  const byKey = new Map<string, Planned[]>();
  for (const pl of planned) { const k = (pl.q as EnglishPackQuestion).passage; if (pl.q.subject === 'grammar' && k) byKey.set(k, [...(byKey.get(k) ?? []), pl]); }
  const out: PassageSet[] = [];
  for (const [key, qs] of [...byKey.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const x = (pack.passages ?? []).find((y) => y.local_id === key) ?? null;
    const cls = x?.class ?? qs[0]!.q.class;
    const locale = x?.locale ?? 'IN';
    const r = review?.decisions.get(key);
    const rv = r ? { decision: r.decision, comment: r.comment } : x?.review ?? null;
    const d = rv?.decision ?? null;
    let drop: string | null = null, status: DropStatus = 'dropped_checks';
    if (x) {
      const o = x.originality;
      if (o !== 'not_checked' && o.result === 'near_copy') { drop = `near-copy (longest run ${o.longest_run}, ${o.similarity}, closest ${o.closest_ref ?? '?'}); never stored`; status = 'dropped_near_copy'; }
      else if (d === 'drop') { drop = 'Mac review: Drop'; status = 'dropped_review'; }
      else if (!x.passed && d !== 'rescue') drop = `failed the engine's checks${x.warning_reason ? ` (${x.warning_reason})` : ''}`;
      else if (mode === 'pilot' && d !== 'approve' && d !== 'rescue') { drop = d === 'fix' ? 'Mac review: Fix (not imported until approved)' : 'not approved in the Mac review pack yet'; status = 'dropped_review'; }
    }
    const range = questionRange(settings.passage_question_counts, locale, cls);
    const min = x ? range?.[0] ?? 1 : 0;
    const live = qs.filter((pl) => !pl.drop);
    if (!drop && x && live.length < min) drop = `${live.length} question${live.length === 1 ? '' : 's'} left; Class ${cls} needs at least ${min}`;
    // 0086: a passage serving several classes needs each class's minimum (a question's class = its level)
    const minByClass: Record<number, number> = {};
    if (x && x.extra_classes?.length) {
      for (const c of passageClasses(x)) {
        minByClass[c] = questionRange(settings.passage_question_counts, locale, c)?.[0] ?? 1;
        const n = live.filter((pl) => ((pl.q as EnglishPackQuestion).level ?? pl.q.class) === c).length;
        if (!drop && n < minByClass[c]!) drop = `${n} question${n === 1 ? '' : 's'} left for Class ${c}; it needs at least ${minByClass[c]}`;
      }
    }
    const dropQ = (pl: Planned): Planned => pl.drop ? pl : { ...pl, drop: { status, reason: `passage set ${key} dropped: ${drop}` } };
    const questions = drop ? [] : live;
    const dropped = drop ? qs.map(dropQ) : qs.filter((pl) => pl.drop);
    const warnings: string[] = [];
    if (x) {
      const wr = wordRange(settings.passage_word_limits, locale, x.passage_type, cls), n = wordCount(x.text);
      if (wr && (n < wr[0] || n > wr[1])) warnings.push(`${n} words, outside ${wr[0]}–${wr[1]} for Class ${cls}`);
      if (x.originality !== 'not_checked' && x.originality.result === 'sources_missing') warnings.push(`originality: sources missing (${(x.originality.missing ?? []).join(', ')}); can't be approved until checked`);
      if (x.originality !== 'not_checked' && x.originality.result === 'flagged') warnings.push(`originality flagged (longest run ${x.originality.longest_run}, closest ${x.originality.closest_ref ?? '?'})`);
    }
    if (!drop) warnings.push(...mixWarnings(questions.map((pl) => ({ comprehension_level: (pl.q as EnglishPackQuestion).comprehension_level, topic_id: pl.q.topic_id })), x ? range : null, settings.passage_mix_topics));
    out.push({ key, passage: x, passage_id: x ? null : key, hash: x ? passageHash(x) : sha256(key), cls, min, minByClass, questions, dropped, drop: drop ? { reason: drop } : null, review: rv, warnings });
  }
  return out;
}
/** A passage as cms_gen_import_passage takes it. */
const dbPassage = (x: PackPassage) => { const { review: _r, checks: _c, passed: _p, warnings: _w, warning_reason: _wr, local_id: _l, author_notes: _a, ...rest } = x; return rest; };

/** 0069: what the derived values of a Math question need from the CMS (read as cms_owner: cms_gen_writer can't read them). */
export interface MathContext { cfg: DerivedConfig; conceptClass: Map<string, number> }
export async function loadMathContext(sql: Sql, conceptIds: string[]): Promise<MathContext> {
  const rows = await sql<{ key: string; value: unknown }[]>`select key, value from cms.cms_config where key in ('multistep_bands', 'difficulty_points', 'load_thresholds')`;
  const cfg = Object.fromEntries(rows.map((r) => [r.key, r.value])) as unknown as DerivedConfig;
  if (!cfg.multistep_bands || !cfg.difficulty_points) throw new Error('the derived-value settings (multistep_bands, difficulty_points) are missing from cms_config');
  const cs = conceptIds.length ? await sql<{ concept_id: string; class: number }[]>`select concept_id, class from cms.cms_concepts where concept_id = any(${conceptIds})` : [];
  return { cfg, conceptClass: new Map(cs.map((c) => [c.concept_id, Number(c.class)])) };
}

/** The item as the database function takes it: run-level originality details merged in, the figure as its R2 key.
 *  Math (0069): plus the version's structure fingerprint (shared/version.ts; the pack hash stays in cms_generation_items),
 *  the topic it was computed for, and the derived values (shared/derive.ts), computed here as the chapter import does. */
export function dbItem(pack: Pack, q: AnyPackQuestion, runCode: string, math?: MathContext): Record<string, unknown> {
  const { figure, originality, ...rest0 } = q;
  const { twin_group: _tg, extra_of: _xo, clone_key: _ck, ...rest } = rest0 as typeof rest0 & Pick<EnglishPackQuestion, 'twin_group' | 'extra_of' | 'clone_key'>;
  const o = pack.originality;
  const item: Record<string, unknown> = {
    ...rest,
    figure: figure ? { key: figureKey(runCode, q.local_id), sha256: figure.sha256 } : null,
    originality: originality === 'not_checked' ? 'not_checked'
      : { ...originality, checked_at: o?.checked_at ?? null, tool: o?.tool ?? null, threshold: o?.threshold ?? null, near_copy_threshold: o?.near_copy_threshold ?? null,
          checked: o?.read ?? [], missing: o?.missing ?? [] },
  };
  if (q.subject === 'math') {
    if (!math) throw new Error(`${q.local_id}: a Math item needs the derived-value settings and concept classes`);
    const it = item as unknown as MathItem;
    item.structure_hash = mathStructureHash(it, q.topic_id);
    item.structure_topic = q.topic_id;
    item.derived = mathDerived(it, math.cfg, (id) => math.conceptClass.get(id));
  }
  return item;
}

// ---------------------------------------------------------------- figures (uploaded before the batch that references them)
export interface FigureStore {
  /** Make sure `key` holds exactly these bytes (upload if absent or different), then verify. Throws if it can't. */
  ensure(key: string, bytes: Buffer): Promise<'present' | 'uploaded'>;
}

// ---------------------------------------------------------------- the import
export interface ImportOptions {
  packPath: string; pack: Pack; mode: Mode; review: ReviewDecisions | null; dryRun: boolean;
  batchSize: number; runUnit: UnitRunner; figures: FigureStore; gitCommit?: string | null;
  log?: (s: string) => void;
  /** dry run: one transaction for everything, always rolled back */
  dryRunSql?: Sql;
  /** PR 1b (plan §2.7): after the import, approve the questions Sambit marked Approve / Rescue in the Mac review pack,
   *  through cms_approve_questions → cms_set_status (every approval rule applies), by_label "pack-approved <run>".
   *  Pilot mode only (approvePlanProblem). */
  approve?: boolean;
}
/** Why --approve can't be used with these options (null = it can). */
export function approvePlanProblem(mode: Mode, pack: Pack, review: ReviewDecisions | null): string | null {
  if (mode !== 'pilot') return '--approve is for pilot imports only: in steady state questions are reviewed and approved in the CMS';
  if (pack.run.route !== 'B') return '--approve is for Route B packs only (Route A questions are always reviewed in the CMS)';
  if (!review && !pack.questions.some((q) => q.review?.decision)) return '--approve needs the Mac review pack decisions (--review <xlsx>)';
  return null;
}
export const approveLabel = (runCode: string) => `pack-approved ${runCode}`;
export interface ApproveResult { approved: { local_id: string; question_id: string; version_no: number }[]; blocked: { local_id: string; question_id: string; reason: string }[];
  already: { local_id: string; question_id: string; version_no: number }[]; not_imported: string[] }
export interface ItemResult { local_id: string; status: string; question_id?: string; held_id?: string; file_key?: string; level?: number; link_proposed?: string | null; reason?: string; error?: string; was?: string }
export interface ImportResult {
  run_code: string; run_id: number; import_id: number; created: boolean; mode: Mode; settings: Record<string, string>; shared: Record<string, string>;
  links_proposed: string[]; setting_use: { existing: number; new: number; bare: number; new_settings: number; existing_settings: number };
  items: ItemResult[]; counts: Record<string, number>; /** PR 1b: --approve only */ approve: ApproveResult | null; figures: { uploaded: number; present: number }; /** Images PR */ briefs: { set: number; unchanged: number; skipped: number }; closed: { status: string; items: Record<string, number> } | null;
  changed: string[]; dry_run: boolean;
  /** Q47 (English): twin groups and extras set after the batches; clone keys in the pack that differ from the CMS's */
  twins?: { set: number; unchanged: number; skipped: number; clone_key_differs: string[] };
  /** English Grammar (0063): questions recorded as originality "not applicable (no source)" */
  originality_na?: number;
  /** Passage model (0066): one row per passage set; counts by status */
  passages: { local_id: string; status: string; passage_id?: string | null; created?: boolean; error?: string; reason?: string; questions: number; warnings: string[]; cls: number; type: string | null }[];
  passage_counts: Record<string, number>;
}
class DryRollback extends Error { constructor(public result: ImportResult) { super('dry run: rolled back'); } }

export async function runPackImport(o: ImportOptions): Promise<ImportResult> {
  const log = o.log ?? (() => {});
  const { pack } = o;
  const planned = planItems(pack, o.mode, o.review);
  const classes = [...new Set(pack.questions.map((q) => String(q.class)))].sort();
  const openPayload = {
    subject: pack.run.subject, route: pack.run.route, source_run: pack.run.source_run, mode: o.mode, classes,
    engine_version: [pack.run.engine, pack.run.engine_version].filter(Boolean).join(' ') || null, prompt_hashes: pack.run.prompt_hashes ?? {},
    models: pack.run.models ?? {}, model: pack.run.models?.writer ?? null, cms_commit: pack.run.cms_commit ?? null, snapshot_id: pack.run.snapshot_id ?? null,
    rule_version: pack.run.rule_version ?? null, topics: pack.run.topics ?? [...new Set(pack.questions.map((q) => q.topic_id))].sort(),
    pack_sha256: sha256(readFileSync(o.packPath)), review_sha256: o.review?.sha256 ?? null, cost: pack.run.cost_usd ?? null, cost_detail: pack.run.cost_detail ?? {},
    tokens_in: pack.run.tokens_in ?? null, tokens_out: pack.run.tokens_out ?? null,
    settings: pack.catalogue_new?.settings ?? [],
    share_settings: [...new Set(pack.questions.flatMap((q) => (q.setting && 'setting_id' in q.setting ? [q.setting.setting_id] : [])))].sort(),
    import: { file_path: o.packPath.replace(process.env.HOME ?? '~', '~'), git_commit: o.gitCommit ?? null, file_hash: sha256(readFileSync(o.packPath)),
              options: { mode: o.mode, dry_run: o.dryRun, review_sha256: o.review?.sha256 ?? null, batch_size: o.batchSize } },
  };
  const body = async (unit: UnitRunner) => {
    const [opened] = await unit('open run', (sql) => sql<{ r: { run_id: number; run_code: string; import_id: number; created: boolean; settings: Record<string, string>; shared: Record<string, string> } }[]>`
      select cms.cms_gen_open_run(${sql.json(openPayload as never)}) as r`);
    const run = opened!.r;
    log(`${run.created ? 'Opened' : 'Continuing'} run ${run.run_code} (${pack.run.source_run}, ${o.mode}) · import #${run.import_id}`);
    // 0066: a passage question without its own setting takes its passage's (as cms_gen_import_passage writes it)
    const imported = planned.filter((p) => !p.drop).map((p) => {
      const e = p.q as EnglishPackQuestion, x = e.passage ? (pack.passages ?? []).find((y) => y.local_id === e.passage) : undefined;
      return x && e.setting === undefined ? { ...p.q, setting: x.setting ?? null } as AnyPackQuestion : p.q;
    });
    const setting_use = { existing: imported.filter((q) => q.setting && 'setting_id' in q.setting).length, new: imported.filter((q) => q.setting && 'new' in q.setting).length,
      bare: imported.filter((q) => !q.setting).length, new_settings: new Set(imported.flatMap((q) => (q.setting && 'new' in q.setting ? [q.setting.new] : []))).size,
      existing_settings: new Set(imported.flatMap((q) => (q.setting && 'setting_id' in q.setting ? [q.setting.setting_id] : []))).size };
    const res: ImportResult = { run_code: run.run_code, run_id: Number(run.run_id), import_id: Number(run.import_id), created: run.created, mode: o.mode, settings: run.settings,
      shared: run.shared ?? {}, links_proposed: [], setting_use,
      items: [], counts: {}, figures: { uploaded: 0, present: 0 }, briefs: { set: 0, unchanged: 0, skipped: 0 }, closed: null, changed: [], dry_run: o.dryRun, approve: null,
      passages: [], passage_counts: {} };
    const dir = dirname(o.packPath);
    // 0069: Math derived values need the cms_config settings and the class of each tested concept (read once per pass)
    const mathCtx = planned.some((p) => !p.drop && p.q.subject === 'math')
      ? await unit('derived-value settings', (sql) => loadMathContext(sql, [...new Set(planned.flatMap((p) => (p.q.subject === 'math' ? p.q.concepts.map((c) => c.concept_id) : [])))].sort()))
      : undefined;
    // 0066: passage questions go in their passage's set (one transaction each), the rest in batches as before
    const inSet = (pl: Planned) => pl.q.subject === 'grammar' && !!(pl.q as EnglishPackQuestion).passage;
    const batched = planned.filter((pl) => !inSet(pl));
    for (let i = 0; i < batched.length; i += o.batchSize) {
      const chunk = batched.slice(i, i + o.batchSize);
      const batchNo = i / o.batchSize + 1;
      // figures first: a batch never references a file that is not in R2
      if (!o.dryRun) for (const p of chunk) {
        if (p.drop || !p.q.figure) continue;
        const r = await o.figures.ensure(figureKey(run.run_code, p.q.local_id), readFileSync(resolve(dir, p.q.figure.file)));
        res.figures[r]++;
      }
      const items = chunk.map((p) => p.drop
        ? { local_id: p.q.local_id, content_hash: p.hash, drop: p.drop, item: { warnings: p.q.warnings ?? [], warning_reason: p.q.warning_reason ?? null, checks: p.q.checks ?? {}, review: p.q.review ?? null } }
        : { local_id: p.q.local_id, content_hash: p.hash, item: dbItem(pack, p.q, run.run_code, mathCtx) });
      const [b] = await unit(`batch ${batchNo}`, (sql) => sql<{ r: { items: ItemResult[] } }[]>`
        select cms.cms_gen_import_batch(${sql.json({ run_code: run.run_code, import_id: run.import_id, batch_no: batchNo, items } as never)}) as r`);
      for (const it of b!.r.items) {
        res.items.push(it); res.counts[it.status] = (res.counts[it.status] ?? 0) + 1;
        if (it.status === 'changed') res.changed.push(it.local_id);
        if (it.link_proposed && !res.links_proposed.includes(it.link_proposed)) res.links_proposed.push(it.link_proposed);
      }
      log(`  batch ${batchNo}: ${fmtCounts(b!.r.items.reduce((m: Record<string, number>, x) => (m[x.status] = (m[x.status] ?? 0) + 1, m), {}))}`);
      // Images PR: structured briefs of this batch's imported questions (idempotent; never on a question someone approved)
      const briefs = chunk.filter((p) => !p.drop && p.q.figure_brief && b!.r.items.some((x) => x.local_id === p.q.local_id && ['imported', 'unchanged'].includes(x.status)))
        .map((p) => ({ local_id: p.q.local_id, brief: p.q.figure_brief }));
      if (briefs.length) {
        const [s2] = await unit(`briefs ${batchNo}`, (sql) => sql<{ r: { set: number; unchanged: number; skipped: unknown[] } }[]>`
          select cms.cms_gen_set_briefs(${sql.json({ run_code: run.run_code, briefs } as never)}) as r`);
        res.briefs.set += s2!.r.set; res.briefs.unchanged += s2!.r.unchanged; res.briefs.skipped += s2!.r.skipped.length;
      }
    }
    // 0066: passage sets, one transaction each (the passage and all its questions, or nothing)
    if (planned.some(inSet)) {
      const [cfg] = await unit('passage settings', (sql) => sql<{ c: Partial<PassageSettings> }[]>`select cms.cms_gen_config() as c`);
      const settings = { ...DEFAULT_PASSAGE_SETTINGS, ...Object.fromEntries(Object.entries(cfg!.c).filter(([k, v]) => k.startsWith('passage_') && v)) } as PassageSettings;
      const sets = planPassageSets(pack, planned, o.mode, o.review, settings);
      let batchNo = Math.ceil(batched.length / o.batchSize);
      for (const st of sets) {
        batchNo++;
        const qItem = (pl: Planned) => {
          const q = pl.q as EnglishPackQuestion, x = st.passage;
          // a passage question takes its passage's setting and familiarity unless it gives its own
          const filled = x ? { ...q, setting: q.setting === undefined ? x.setting ?? null : q.setting, setting_familiarity: q.setting_familiarity ?? x.familiarity } : q;
          return { local_id: q.local_id, content_hash: pl.hash, comprehension_level: q.comprehension_level, item: dbItem(pack, filled, run.run_code) };
        };
        const payload = { run_code: run.run_code, import_id: run.import_id, batch_no: batchNo, set: {
          local_id: st.key, content_hash: st.hash, ...(st.passage ? { passage: dbPassage(st.passage) } : { passage_id: st.passage_id }),
          min_questions: st.min, ...(Object.keys(st.minByClass).length ? { min_by_class: st.minByClass } : {}), warnings: st.warnings.map((w) => ({ kind: 'passage', reason: w })), review: st.review, ...(st.drop ? { drop: st.drop } : {}),
          questions: st.questions.map(qItem),
          dropped: st.dropped.map((pl) => ({ local_id: pl.q.local_id, content_hash: pl.hash, drop: pl.drop, item: { warnings: pl.q.warnings ?? [], warning_reason: pl.q.warning_reason ?? null, checks: pl.q.checks ?? {}, review: pl.q.review ?? null } })) } };
        const [r] = await unit(`passage ${st.key}`, (sql) => sql<{ r: { local_id: string; status: string; passage_id?: string; created?: boolean; error?: string; reason?: string; questions: ItemResult[] } }[]>`
          select cms.cms_gen_import_passage(${sql.json(payload as never)}) as r`);
        const pr = r!.r;
        for (const it of pr.questions ?? []) {
          res.items.push(it); res.counts[it.status] = (res.counts[it.status] ?? 0) + 1;
          if (it.status === 'changed') res.changed.push(it.local_id);
          if (it.link_proposed && !res.links_proposed.includes(it.link_proposed)) res.links_proposed.push(it.link_proposed);
        }
        if (pr.status === 'changed') res.changed.push(st.key);
        res.passages.push({ local_id: st.key, status: pr.status, passage_id: pr.passage_id ?? null, created: pr.created, error: pr.error, reason: pr.reason,
          questions: st.questions.length, warnings: st.warnings, cls: st.cls, type: st.passage?.passage_type ?? null });
        res.passage_counts[pr.status] = (res.passage_counts[pr.status] ?? 0) + 1;
        log(`  passage ${st.key}${pr.passage_id ? ` → ${pr.passage_id}` : ''}: ${pr.status}${pr.error ? ` (${pr.error})` : pr.reason ? ` (${pr.reason})` : ''} · questions ${fmtCounts((pr.questions ?? []).reduce((m: Record<string, number>, x) => (m[x.status] = (m[x.status] ?? 0) + 1, m), {})) || 'none'}`);
      }
    }
    // Q47 (English): twin groups and extras, on the questions this run imported (idempotent; audited)
    if (pack.run.subject === 'grammar' && pack.questions.some((q) => q.subject === 'grammar' && ((q as EnglishPackQuestion).twin_group || (q as EnglishPackQuestion).extra_of || (q as EnglishPackQuestion).clone_key))) {
      const t = twinItems(planned, res.items, pack.run.source_run);
      res.twins = { set: 0, unchanged: 0, skipped: 0, clone_key_differs: t.cloneKeyDiffers };
      if (t.items.length) {
        const [s3] = await unit('twins', (sql) => sql<{ r: { set: number; unchanged: number; skipped: unknown[] } }[]>`
          select cms.cms_set_twins(${sql.json({ by_label: `gen:${run.run_code}`, reason: `twin groups from ${pack.run.source_run}`, items: t.items } as never)}) as r`);
        res.twins = { ...res.twins, set: s3!.r.set, unchanged: s3!.r.unchanged, skipped: s3!.r.skipped.length };
      }
      log(`  twins: ${res.twins.set} set · ${res.twins.unchanged} unchanged · ${res.twins.skipped} skipped${t.cloneKeyDiffers.length ? ` · clone key in the pack differs from the CMS's for ${t.cloneKeyDiffers.length} (the CMS computes it)` : ''}`);
    }
    // English Grammar (0063, Sambit 30 Nov 2026): no source text, so originality is "not applicable (no source)", audited
    if (pack.run.subject === 'grammar') {
      const [na] = await unit('originality n/a', (sql) => sql<{ r: { marked: number } }[]>`
        select cms.cms_originality_not_applicable(${sql.json({ run_code: run.run_code, by_label: `gen:${run.run_code}` } as never)}) as r`);
      res.originality_na = na!.r.marked;
      log(`  originality: ${na!.r.marked} recorded as not applicable (English Grammar, no source text)`);
    }
    if (o.approve) res.approve = await approveImported(unit, res, planned, o.batchSize, log);
    const [c] = await unit('close run', (sql) => sql<{ r: { status: string; items: Record<string, number> } }[]>`
      select cms.cms_gen_close_run(${sql.json({ run_code: run.run_code, import_id: run.import_id, counts: { this_pass: res.counts, passages: res.passage_counts, figures: res.figures, ...(res.approve ? { approve: approveCounts(res.approve) } : {}) },
        error_report: [...res.items.filter((x) => ['failed', 'changed'].includes(x.status)).map((x) => ({ local_id: x.local_id, status: x.status, why: x.error ?? 'imported earlier with different content' })),
          ...res.passages.filter((x) => ['failed', 'changed'].includes(x.status)).map((x) => ({ local_id: x.local_id, status: `passage ${x.status}`, why: x.error ?? 'imported earlier with different content' }))] } as never)}) as r`);
    res.closed = c!.r;
    return res;
  };
  if (!o.dryRun) return body(o.runUnit);
  if (!o.dryRunSql) throw new Error('dry run needs dryRunSql');
  try {
    await o.dryRunSql.begin(async (tx) => {
      await tx`select set_config('cms.dry_run', 'on', true)`;   // Q38 PR 3 (0052): the dry run takes no GR code and no SQ/MQ number
      const r = await body(async (_l, fn) => fn(tx as unknown as Sql)); throw new DryRollback(r);
    });
  } catch (e) { if (e instanceof DryRollback) return e.result; throw e; }
  throw new Error('unreachable');
}
/** Q47: the twin group / extra of each imported English question, for cms_set_twins. An extra with no twin group of its own
 *  takes its kept sibling's (from the pack), else TG-<source run>-<sibling>; a kept sibling in the pack with no group of its own
 *  joins it. Questions not imported (held, failed, dropped) are left out. */
export function twinItems(planned: Planned[], items: ItemResult[], sourceRun: string): { items: { question_id: string; twin_group_id: string; is_extra: boolean }[]; cloneKeyDiffers: string[] } {
  const qid = new Map(items.filter((x) => x.question_id).map((x) => [x.local_id, x.question_id!]));
  const en = planned.filter((p) => !p.drop && p.q.subject === 'grammar').map((p) => p.q as EnglishPackQuestion);
  const own = new Map(en.filter((q) => q.twin_group).map((q) => [q.local_id, q.twin_group!]));
  const out = new Map<string, { question_id: string; twin_group_id: string; is_extra: boolean }>();
  const put = (lid: string, tg: string, extra: boolean) => {
    const id = /^GQ\d{6}$/.test(lid) && !qid.has(lid) ? null : qid.get(lid);
    if (id && (!out.has(id) || extra)) out.set(id, { question_id: id, twin_group_id: tg, is_extra: extra });
  };
  for (const q of en) {
    if (!q.twin_group && !q.extra_of) continue;
    const kept = q.extra_of ?? null;
    const tg = q.twin_group ?? (kept ? own.get(kept) ?? `TG-${sourceRun}-${kept}` : null);
    if (!tg) continue;
    put(q.local_id, tg, !!kept);
    if (kept && !own.has(kept) && qid.has(kept)) put(kept, tg, false);
  }
  const cloneKeyDiffers = en.filter((q) => q.clone_key).filter((q) => {
    const central = q.concepts.filter((c) => Number(c.involvement) === 1).map((c) => c.concept_id).sort().join('+');
    return q.clone_key !== `${central}|L${q.question_level ?? '?'}|${q.item_type ?? '?'}`;
  }).map((q) => q.local_id);
  return { items: [...out.values()], cloneKeyDiffers };
}
export const approveCounts = (a: ApproveResult) => ({ approved: a.approved.length, blocked: a.blocked.length, already: a.already.length, not_imported: a.not_imported.length });
/** PR 1b: the run's imported questions (this pass or earlier) that the Mac review pack marks Approve / Rescue, approved in
 *  batches. Each batch is one transaction (admin claims set in it, as PostgREST does) calling cms_approve_questions, which
 *  approves question by question in its own sub-transaction: a blocked one is listed with its reason and the rest go on.
 *  Already-approved questions are skipped, so a re-run is safe. The import itself is never undone by a blocked approval. */
async function approveImported(unit: UnitRunner, res: ImportResult, planned: Planned[], batchSize: number, log: (s: string) => void): Promise<ApproveResult> {
  const want = new Set(planned.filter((p) => !p.drop && ['approve', 'rescue'].includes(p.q.review?.decision ?? '')).map((p) => p.q.local_id));
  const ledger = await unit('approve: list', (sql) => sql<{ local_id: string; question_id: string }[]>`
    select local_id, question_id from cms.cms_generation_items where run_id = ${res.run_id} and status = 'imported' and question_id is not null order by local_id`);
  const byQ = new Map(ledger.filter((r) => want.has(r.local_id)).map((r) => [r.question_id, r.local_id]));
  const out: ApproveResult = { approved: [], blocked: [], already: [], not_imported: [...want].filter((l) => !ledger.some((r) => r.local_id === l)).sort() };
  const ids = [...byQ.keys()];
  const label = approveLabel(res.run_code), reason = `Approved by Sambit in the Mac review pack (run ${res.run_code})`;
  for (let i = 0; i < ids.length; i += batchSize) {
    const chunk = ids.slice(i, i + batchSize), n = i / batchSize + 1;
    const r = await unit(`approve ${n}`, (sql) => inTransaction(sql, async (tx) => {
      const [a] = await tx<{ admin: string | null }[]>`select value #>> '{}' as admin from cms.cms_config where key = 'admin_user_id'`;
      if (!a?.admin) throw new Error('cms_config admin_user_id is not set');
      await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: a.admin, role: 'authenticated' })}, true)`;
      const [x] = await tx<{ r: { approved: { question_id: string; version_no: number }[]; blocked: { question_id: string; reason: string }[]; already: { question_id: string; version_no: number }[] } }[]>`
        select cms.cms_approve_questions(${chunk}::text[], ${reason}, ${label}) as r`;
      return x!.r;
    }));
    for (const x of r.approved) out.approved.push({ local_id: byQ.get(x.question_id)!, question_id: x.question_id, version_no: x.version_no });
    for (const x of r.blocked) out.blocked.push({ local_id: byQ.get(x.question_id)!, question_id: x.question_id, reason: x.reason });
    for (const x of r.already) out.already.push({ local_id: byQ.get(x.question_id)!, question_id: x.question_id, version_no: x.version_no });
    log(`  approve ${n}: ${r.approved.length} approved · ${r.blocked.length} blocked · ${r.already.length} already approved`);
  }
  return out;
}
/** A transaction on a plain connection; a savepoint inside one already open (the dry run, the tests). */
async function inTransaction<T>(sql: Sql, fn: (tx: Sql) => Promise<T>): Promise<T> {
  const s = sql as unknown as { begin?: (f: (t: unknown) => Promise<T>) => Promise<T>; savepoint: (f: (t: unknown) => Promise<T>) => Promise<T> };
  return typeof s.begin === 'function' ? s.begin((t) => fn(t as Sql)) : s.savepoint((t) => fn(t as Sql));
}
const fmtCounts = (m: Record<string, number>) => Object.entries(m).map(([k, v]) => `${v} ${k}`).join(' · ');
