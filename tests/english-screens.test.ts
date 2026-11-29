// English E4: pure helpers of the English screens (filters, coverage, words, options, old-ID search, routes).
import { describe, expect, it } from 'vitest';
import { aliasCandidates, coverage, englishFilter, NO_ENGLISH_FILTER, parseList, parseTiles, resizeOptions, splitWords } from '../web/src/englishLogic.ts';
import { parseRoute, subjectLabel } from '../web/src/logic.ts';

const row = (o: Record<string, unknown> = {}) => ({ item_type_id: 'IT1', question_level: 2, tier: 'School', status: 'in_review', retired_at: null, run_code: 'GR0150',
  flagged: false, warnings: [] as string[], concepts: [{ concept_id: 'GT0049-C02', involvement: 1 }], ...o });

describe('English filters', () => {
  const rows = [row(), row({ item_type_id: 'IT4', question_level: 4, tier: 'Achiever', flagged: true, warnings: ['regional_wrong_option'], run_code: null }),
    row({ status: 'approved', concepts: [{ concept_id: 'GT0049-C03', involvement: 1 }] }), row({ retired_at: '2026-11-29' }), row({ item_type_id: null, question_level: null, tier: null })];
  it('item type, level, tier, concept, regional flag, status, run and warnings combine', () => {
    expect(englishFilter(rows, NO_ENGLISH_FILTER)).toHaveLength(5);
    expect(englishFilter(rows, { ...NO_ENGLISH_FILTER, itemTypes: ['IT4', 'none'] })).toHaveLength(2);
    expect(englishFilter(rows, { ...NO_ENGLISH_FILTER, levels: ['4'] })).toHaveLength(1);
    expect(englishFilter(rows, { ...NO_ENGLISH_FILTER, tier: 'School' })).toHaveLength(3);
    expect(englishFilter(rows, { ...NO_ENGLISH_FILTER, concept: 'GT0049-C03' })).toHaveLength(1);
    expect(englishFilter(rows, { ...NO_ENGLISH_FILTER, regional: 'flagged' })).toHaveLength(1);
    expect(englishFilter(rows, { ...NO_ENGLISH_FILTER, status: 'in_review' })).toHaveLength(3);
    expect(englishFilter(rows, { ...NO_ENGLISH_FILTER, status: 'retired' })).toHaveLength(1);
    expect(englishFilter(rows, { ...NO_ENGLISH_FILTER, run: 'none' })).toHaveLength(1);
    expect(englishFilter(rows, { ...NO_ENGLISH_FILTER, warnings: 'with' })).toHaveLength(1);
  });
});

describe('coverage per concept × class', () => {
  it('counts questions by Level, central apart, with levels and item types; retired and gold are left out', () => {
    const q = (lvl: number, ql: number | null, it: string | null, inv = 1, extra: Record<string, unknown> = {}) =>
      ({ effective_level: lvl, question_level: ql, item_type_id: it, retired_at: null, bank: 'production', concepts: [{ concept_id: 'C1', involvement: inv }], ...extra });
    const [r] = coverage([{ concept_id: 'C1', classes: [1, 2], class: 1 }],
      [q(1, 1, 'IT1'), q(1, 2, 'IT1'), q(1, 1, 'IT4', 0.5), q(2, 3, 'IT2'), q(2, 1, 'IT1', 1, { retired_at: 'x' }), q(1, 1, 'IT1', 1, { bank: 'gold' })]);
    expect(r!.total).toBe(4);
    expect(r!.cells.get(1)).toEqual({ n: 3, central: 2, byLevel: { 1: 2, 2: 1 }, byItemType: { IT1: 2, IT4: 1 } });
    expect(r!.cells.get(2)).toEqual({ n: 1, central: 1, byLevel: { 3: 1 }, byItemType: { IT2: 1 } });
    const [empty] = coverage([{ concept_id: 'C9', classes: null, class: 3 }], []);
    expect([...empty!.cells.keys()]).toEqual([3]);   // a taught class with no questions shows as a gap
  });
});

describe('words, lists and options', () => {
  it('splits a sentence into words (punctuation stays), tiles on "/" or lines, accepted forms on lines or commas', () => {
    expect(splitWords("The dog wagged it's tail happily.")).toEqual(['The', 'dog', 'wagged', "it's", 'tail', 'happily.']);
    expect(parseTiles('kite / flies / Meena / a')).toEqual(['kite', 'flies', 'Meena', 'a']);
    expect(parseList('mew\nmiaow, meow\nmew')).toEqual(['mew', 'miaow', 'meow']);
  });
  it('resizes options to the format and keeps one correct', () => {
    expect(resizeOptions([], 'MCQ-3')).toEqual([{ text: '', correct: true }, { text: '', correct: false }, { text: '', correct: false }]);
    expect(resizeOptions([{ text: 'a', correct: false }, { text: 'b', correct: true }, { text: 'c', correct: false }, { text: 'd', correct: false }], 'MCQ-3').map((o) => o.text)).toEqual(['a', 'b', 'c']);
    expect(resizeOptions([], 'True/False').map((o) => o.text)).toEqual(['True', 'False']);
    expect(resizeOptions([{ text: 'a', correct: true }], 'Typed-word')).toEqual([]);
  });
  it('old sheet IDs: NEW-01-C02 exactly, NEW-01 → its concepts C01…C30', () => {
    expect(aliasCandidates('new-01-c02')).toEqual(['NEW-01-C02']);
    expect(aliasCandidates('NEW-06')).toHaveLength(30);
    expect(aliasCandidates('GT0049')).toEqual([]);
  });
});

describe('routes and labels', () => {
  it('#/concepts/<id> opens a concept; grammar is shown as English', () => {
    expect(parseRoute('#/concepts/GT0049-C02')).toEqual({ name: 'concept', id: 'GT0049-C02' });
    expect(subjectLabel('grammar')).toBe('English');
  });
});
