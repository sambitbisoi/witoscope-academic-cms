// Passage model (plan docs/plan-2026-12-10-q47-passage-model.md §1–§2, approved 10 Dec 2026): the rules the CMS screens, the
// pack import and db:verify share. The word count is the same rule as cms.cms_word_count (0064); a DB test compares them.

export const PASSAGE_TYPES = ['story', 'poem', 'informational', 'technical', 'letter_notice_diary_dialogue', 'case_based'] as const;
export type PassageType = (typeof PASSAGE_TYPES)[number];
export const PASSAGE_TYPE_LABEL: Record<PassageType, string> = {
  story: 'Story / fable', poem: 'Poem', informational: 'Informational', technical: 'Technical / explanatory',
  letter_notice_diary_dialogue: 'Letter / notice / diary / dialogue', case_based: 'Case-based (chart or table)',
};
export const COMPREHENSION_LEVELS = ['literal', 'inferential', 'evaluative'] as const;
export type ComprehensionLevel = (typeof COMPREHENSION_LEVELS)[number];
export const FAMILIARITY = ['Everyday', 'Less familiar', 'Rare'] as const;
export const PASSAGE_ITEM_TYPE = 'IT12';
export const PASSAGE_ID = /^PSG-[0-9]{4}$/;

/** Words in a passage: runs of non-space characters with a letter or digit. Contractions and hyphenated words count once.
 *  Not counted: gap markers (___ and a numbered gap like (1)), the markup ** and "# " at a line start. */
export function wordCount(text: string | null | undefined): number {
  const t = (text ?? '').replace(/(^|\n)#[ \t]+/g, '$1').replace(/\*\*/g, '').replace(/_{2,}/g, ' ').replace(/\(\d{1,2}\)/g, ' ');
  return t.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

export type Range = [number, number];
/** cms_config passage_word_limits: { locale: { default: { "1": [min, max], … }, poem?: { … } } } */
export type WordLimits = Record<string, { default: Record<string, Range>; poem?: Record<string, Range> }>;
/** cms_config passage_question_counts: { locale: { "1": [min, max], … } } */
export type QuestionCounts = Record<string, Record<string, Range>>;

/** The word range for a passage (as cms_passage_word_range): a poem uses the poem row when it has the class. */
export function wordRange(limits: WordLimits, locale: string, type: string, cls: number): Range | null {
  const l = limits[locale];
  return (type === 'poem' ? l?.poem?.[String(cls)] : undefined) ?? l?.default?.[String(cls)] ?? null;
}
export type LengthStatus = { ok: boolean; words: number; range: Range | null; message: string | null };
export function lengthStatus(text: string, limits: WordLimits, locale: string, type: string, cls: number): LengthStatus {
  const words = wordCount(text), range = wordRange(limits, locale, type, cls);
  const ok = !range || (words >= range[0] && words <= range[1]);
  return { ok, words, range, message: ok ? null : `${words} words, outside ${range![0]}–${range![1]} for Class ${cls}` };
}

export function questionRange(counts: QuestionCounts, locale: string, cls: number): Range | null {
  return counts[locale]?.[String(cls)] ?? null;
}

/** IT12 ⇔ a passage; a passage question has a comprehension level, any other none (same rule as cms_passage_link_check). */
export function passageLinkProblems(q: { item_type?: string | null; passage?: string | null; comprehension_level?: string | null }): string[] {
  const out: string[] = [];
  if (q.item_type === PASSAGE_ITEM_TYPE && !q.passage) out.push('an IT12 (passage-based) question needs its passage');
  if (q.passage && q.item_type !== PASSAGE_ITEM_TYPE) out.push(`a passage question must be item type ${PASSAGE_ITEM_TYPE}`);
  if (q.passage && !q.comprehension_level) out.push('a passage question needs its comprehension level (literal, inferential or evaluative)');
  if (q.comprehension_level && !(COMPREHENSION_LEVELS as readonly string[]).includes(q.comprehension_level)) out.push(`comprehension level "${q.comprehension_level}" is not literal, inferential or evaluative`);
  if (!q.passage && q.comprehension_level) out.push('a question without a passage has no comprehension level');
  return out;
}

/** P6 mix, in this order, applied only as far as the number of questions allows (Sambit, 10 Dec 2026). */
export const MIX = ['literal', 'inferential', 'vocabulary', 'main_idea'] as const;
export type MixNeed = (typeof MIX)[number];
/** cms_config passage_mix_topics: the topics whose questions count as "vocabulary" and "main idea or title" for the mix
 *  (Sambit, 10 Dec 2026: vocabulary GT0217, GT0219; main idea / title GT0198, GT0199, GT0200; GT0218 pronoun reference is not vocabulary). */
export interface MixTopics { vocabulary: string[]; main_idea: string[] }
export interface MixQuestion { comprehension_level?: string | null; topic_id?: string | null }
/** Warnings for one passage's question set: outside the class's count, and the mix needs the count allows that are missing. */
export function mixWarnings(qs: MixQuestion[], range: Range | null, topics: MixTopics): string[] {
  const out: string[] = [];
  if (range && (qs.length < range[0] || qs.length > range[1])) out.push(`${qs.length} question${qs.length === 1 ? '' : 's'}, outside ${range[0]}–${range[1]} for this class`);
  const has: Record<MixNeed, boolean> = {
    literal: qs.some((q) => q.comprehension_level === 'literal'),
    inferential: qs.some((q) => q.comprehension_level === 'inferential'),
    vocabulary: qs.some((q) => topics.vocabulary.includes(q.topic_id ?? '')),
    main_idea: qs.some((q) => topics.main_idea.includes(q.topic_id ?? '')),
  };
  const missing = MIX.slice(0, Math.min(qs.length, MIX.length)).filter((m) => !has[m]);
  if (missing.length) out.push(`mix: no ${missing.map((m) => m.replace('_', ' ')).join(', no ')} question`);
  return out;
}

/** Clone key of an English question (as cms_english_derived): central concepts + level + item type (+ passage). */
export function englishCloneKey(central: string[], level: number | null, itemType: string | null, passageId?: string | null): string | null {
  if (!central.length || level == null || !itemType) return null;
  return `${[...central].sort().join('+')}|L${level}|${itemType}${passageId ? `|${passageId}` : ''}`;
}
