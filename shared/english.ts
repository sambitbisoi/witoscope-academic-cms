// English (Grammar) E3 (0056, plan docs/plan-2026-11-28-english-grammar.md §4): the English question model in TypeScript.
// The same rules are in SQL (cms_version_flags + cms_english_blockers, views cms_english_derived and cms_english_warnings);
// a DB test checks TS = SQL on the same versions. Stored subject value: 'grammar'; shown as "English".
//   Level       question_level 1–5: 1 Simple · 2 Medium · 3 Complex · 4 Achiever · 5 Super Achiever
//   Tier        1–3 School · 4 Achiever · 5 Super Achiever (as Science)
//   Load        max(Reading, Steps band), the Science bands; a tie goes to reading
//   Trap level  2 if a wrong option is tagged misconception, 1 if shortcut, else 0
//   Clone group central concept(s) + item type + setting (none until both are set)
//   Markers     2+ concepts tested · Steps ≥ 3 · Inhibition 3 · Hidden idea · Rare setting
//   Warnings    shown, never block: regional_wrong_option · low_level_hidden_idea · level5_plain · never_test_central
import { SCIENCE_STEPS_BANDS, stepsBand, type StepsBand } from './science-derive.ts';

export const ENGLISH_LABEL = 'English';
export const ENGLISH_FORMATS = ['MCQ-4', 'MCQ-3', 'True/False', 'Typed-word', 'Typed-sentence', 'Typed-text', 'Reorder-words', 'Spot-the-error'] as const;
export type EnglishFormat = (typeof ENGLISH_FORMATS)[number];
export const isTypedFormat = (f: string) => f.startsWith('Typed-');
export const ENGLISH_LEVELS: Record<1 | 2 | 3 | 4 | 5, string> = { 1: 'Simple', 2: 'Medium', 3: 'Complex', 4: 'Achiever', 5: 'Super Achiever' };
export const SCIENCE_LEVELS: Record<1 | 2 | 3 | 4 | 5, string> = { 1: 'Fact', 2: 'Basic understanding', 3: 'Curiosity/application', 4: 'Achiever', 5: 'Super Achiever' };
/** The label of the shared 1–5 level (cms_question_level.level_label). */
export const levelLabel = (subject: string, n: number | null | undefined): string | null =>
  n === 1 || n === 2 || n === 3 || n === 4 || n === 5 ? (subject === 'science' ? SCIENCE_LEVELS : ENGLISH_LEVELS)[n] : null;
export type Tier = 'School' | 'Achiever' | 'Super Achiever';
export const tierOf = (n: number | null | undefined): Tier | null => (n === 1 || n === 2 || n === 3 ? 'School' : n === 4 ? 'Achiever' : n === 5 ? 'Super Achiever' : null);

export const WRONG_TAGS = ['misconception', 'concept_error', 'shortcut', 'partial', 'lost_step', 'used_irrelevant', 'misread', 'unit_slip', 'implausible', 'l1_interference'] as const;
export const WRONG_TAG_LABEL: Record<string, string> = {
  misconception: 'Misconception', concept_error: 'Concept error', shortcut: 'Shortcut', partial: 'Partial', lost_step: 'Lost step',
  used_irrelevant: 'Used irrelevant info', misread: 'Misread', unit_slip: 'Unit slip', implausible: 'Implausible', l1_interference: 'L1 interference',
};
export const REGIONAL_RULES = ['accept_both', 'never_test', 'teach_uk_never_us_wrong'] as const;
export type RegionalRule = (typeof REGIONAL_RULES)[number];
export const REGIONAL_RULE_LABEL: Record<RegionalRule, string> = {
  accept_both: 'Accept both', never_test: 'Never test', teach_uk_never_us_wrong: 'Teach UK/India, never make the US form wrong',
};
export const INVOLVEMENTS = [1.0, 0.5, 0.2] as const;
export const WORD_SET_RE = /^WS-[A-Za-z0-9._-]{1,40}$/;

export interface EnglishConcept { concept_id: string; involvement: number }
/** The central concepts (involvement 1.0), sorted, joined with "+" (as SQL). */
export const centralConcepts = (cs: EnglishConcept[]): string | null => {
  const ids = cs.filter((c) => Number(c.involvement) === 1).map((c) => c.concept_id).sort();
  return ids.length ? ids.join('+') : null;
};

export interface EnglishDeriveInput {
  question_level?: number | null; reading: number | null; steps: number | null; inhibition: number | null;
  has_hidden_idea?: boolean | null; setting_familiarity?: string | null; setting_id?: string | null; item_type_id?: string | null;
  concepts: EnglishConcept[]; wrongTags: (string | null | undefined)[];
}
export interface EnglishDerived {
  tier: Tier | null; markers: number; markerList: string[]; load: number | null; loadDriver: 'reading' | 'multi_step' | null;
  stepsBand: number | null; trapLevel: 0 | 1 | 2; centralConcepts: string | null; cloneGroup: string | null;
}
export function englishDerive(x: EnglishDeriveInput, bands: StepsBand[] = SCIENCE_STEPS_BANDS): EnglishDerived {
  const markerList = [
    x.concepts.length >= 2 && '2+ concepts tested',
    x.steps !== null && x.steps >= 3 && 'Steps ≥ 3',
    x.inhibition === 3 && 'Inhibition 3',
    x.has_hidden_idea === true && 'Hidden idea',
    x.setting_familiarity === 'Rare' && 'Rare setting',
  ].filter((m): m is string => !!m);
  const band = stepsBand(x.steps, bands);
  const load = x.reading === null && band === null ? null : Math.max(x.reading ?? 0, band ?? 0);
  const loadDriver = load === null ? null : x.reading !== null && x.reading >= (band ?? 0) ? 'reading' : 'multi_step';
  const trapLevel = x.wrongTags.includes('misconception') ? 2 : x.wrongTags.includes('shortcut') ? 1 : 0;
  const central = centralConcepts(x.concepts);
  return {
    tier: tierOf(x.question_level), markers: markerList.length, markerList, load, loadDriver, stepsBand: band, trapLevel, centralConcepts: central,
    // 0061 (Q47): primary (central) concept + question level + item type, as the CMS stores it: "GT0085-C02|L4|IT1"
    cloneGroup: central === null || !x.item_type_id || !x.question_level ? null : `${central}|L${x.question_level}|${x.item_type_id}`,
  };
}

/** SQL cms_word_in: the needle as a whole word or phrase in the haystack, any case. */
export function wordIn(hay: string | null | undefined, needle: string | null | undefined): boolean {
  if (!hay || !needle?.trim()) return false;
  const esc = needle.trim().toLowerCase().replace(/[.^$*+?()[\]{}|\\-]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}\\p{N}'])${esc}($|[^\\p{L}\\p{N}'])`, 'u').test(hay.toLowerCase());
}

export interface WarningConcept extends EnglishConcept {
  regional_flag?: boolean | null; regional_item_rule?: string | null; regional_other_forms?: string[] | null;
}
export interface EnglishWarningInput {
  question_level?: number | null; has_hidden_idea?: boolean | null; inhibition: number | null;
  /** wrong option texts (MCQ) and tagged wrong answers (typed) */ wrongOptions: string[];
  concepts: WarningConcept[];
}
export interface EnglishWarning { code: 'regional_wrong_option' | 'low_level_hidden_idea' | 'level5_plain' | 'never_test_central'; message: string; detail: string | null }
const RULE_SHORT: Record<string, string> = { accept_both: 'accept both', never_test: 'never test', teach_uk_never_us_wrong: 'teach UK/India, never make the US form wrong' };
export function englishWarnings(x: EnglishWarningInput): EnglishWarning[] {
  const out: EnglishWarning[] = [];
  for (const w of [...new Set(x.wrongOptions)]) for (const c of x.concepts) {
    if (!c.regional_flag) continue;
    for (const f of c.regional_other_forms ?? []) if (wordIn(w, f)) out.push({ code: 'regional_wrong_option',
      message: `wrong option "${w}" is the other-locale form of a flagged concept (${c.concept_id}, ${RULE_SHORT[c.regional_item_rule ?? ''] ?? c.regional_item_rule})`, detail: `${c.concept_id}: ${f}` });
  }
  const lvl = x.question_level ?? null;
  if ((lvl === 1 || lvl === 2) && x.has_hidden_idea === true) out.push({ code: 'low_level_hidden_idea', message: `level ${lvl} (School) with a hidden idea: hidden ideas belong mainly to level 5`, detail: null });
  if (lvl === 5 && x.has_hidden_idea !== true && (x.inhibition ?? 0) < 2) out.push({ code: 'level5_plain', message: `level 5 (Super Achiever) with no hidden idea and Inhibition ${x.inhibition ?? 'not set'} (below 2)`, detail: null });
  for (const c of x.concepts) if (Number(c.involvement) === 1 && c.regional_item_rule === 'never_test') out.push({ code: 'never_test_central', message: `central concept ${c.concept_id} is "never test" (regional rule)`, detail: c.concept_id });
  return out;
}

/** English approval blockers (as cms_english_blockers, plus the shared ones the screen already shows). */
export interface EnglishBlockerInput {
  question_level?: number | null; item_type_id?: string | null; itemTypeRetired?: boolean; concepts: EnglishConcept[]; solution1: string | null | undefined;
  misconception_targeted?: string | null; misconception_id?: string | null;
  /** active items of the tested concepts */ testedItems: Set<string>;
  wrong: { tag: string | null; misconception_id?: string | null; target_concept_id?: string | null }[];
  format: string; correct: string | null; word_tiles?: string[] | null; correction?: string | null;
}
export function englishBlockers(x: EnglishBlockerInput): string[] {
  const out: string[] = [];
  const tested = new Set(x.concepts.map((c) => c.concept_id));
  if (!x.question_level) out.push('question level not set');
  if (!x.item_type_id) out.push('item type not set');
  else if (x.itemTypeRetired) out.push(`item type ${x.item_type_id} is retired`);
  if (!x.concepts.some((c) => Number(c.involvement) === 1)) out.push('no central concept (1.0)');
  if (!x.solution1?.trim()) out.push('Solution 1 empty');
  if (x.misconception_targeted?.trim()) out.push('misconception is free text');
  if (x.misconception_id && !x.testedItems.has(x.misconception_id)) out.push(`misconception ${x.misconception_id} is not an item of a tested concept`);
  if (x.wrong.some((w) => w.tag === 'misconception' && (!w.misconception_id || !x.testedItems.has(w.misconception_id)))) out.push("a wrong option's misconception is not an item of a tested concept");
  if (x.wrong.some((w) => w.tag === 'concept_error' && (!w.target_concept_id || !tested.has(w.target_concept_id)))) out.push('a concept error does not name a tested concept');
  const tiles = x.word_tiles ?? [];
  if (x.format === 'Reorder-words' && tiles.length < 2) out.push('word tiles missing');
  if (x.format === 'Spot-the-error' && (tiles.length < 2 || !x.correct || !tiles.includes(x.correct) || !x.correction?.trim())) out.push('sentence words / wrong word / correction missing');
  return out;
}
