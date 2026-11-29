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

// ---------------------------------------------------------------- clean reading view: Q42–Q44 (29 Nov 2026)
import { BLANK_CONCEPT, conceptPayload, conceptProblems, draftOf, qLevelText } from '../web/src/englishLogic.ts';
import { readFileSync } from 'node:fs';

describe('Q44: the English question level label', () => {
  it('"Q-level 3 · Complex", with every level named; nothing for a missing level', () => {
    expect(qLevelText(3)).toBe('Q-level 3 · Complex');
    expect([1, 2, 4, 5].map((n) => qLevelText(n))).toEqual(['Q-level 1 · Simple', 'Q-level 2 · Medium', 'Q-level 4 · Achiever', 'Q-level 5 · Super Achiever']);
    expect(qLevelText(null)).toBeNull();
    expect(qLevelText(6)).toBeNull();
  });
  it('the question pane shows it next to the class Level; "Not tagged" is grey', () => {
    const qd = readFileSync(new URL('../web/src/QuestionDetail.tsx', import.meta.url), 'utf8');
    expect(qd).toMatch(/q\.subject === 'grammar' && <span className="tag qlevel"/);
    const css = readFileSync(new URL('../web/src/styles.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\.untagged \{ color: var\(--muted\); \}/);
  });
});

describe('Q42: concept rows', () => {
  const en = readFileSync(new URL('../web/src/English.tsx', import.meta.url), 'utf8');
  it('the concept title is a link to #/concepts/<id> that does not also toggle the row', () => {
    expect(en).toContain('<a href={`#/concepts/${encodeURIComponent(c.concept_id)}`} onClick={(e) => e.stopPropagation()}');
    expect(parseRoute('#/concepts/GT0002-C01')).toEqual({ name: 'concept', id: 'GT0002-C01' });
  });
  it('a concept row opens in place with its questions, and its ▸ more lists every remaining field', () => {
    for (const t of ['Examples', 'First taught', 'Classes', 'Frequency', 'Exception', 'Regional', 'other forms', 'Misconceptions', 'Secondary topics', 'Source', 'Notes', 'Aliases', 'No questions use this concept yet.'])
      expect(en, t).toContain(t);
  });
});

describe('Q43: the concept form', () => {
  const stored = { name: 'Unscramble', rule: 'Put the words in order.', examples: 'a / b', class: 1, classes: [1, 2], frequency: 'Common', is_exception: false,
    regional_item_rule: null, regional_note: null, regional_other_forms: [], secondary_topic_ids: ['GT0004'], source_note: 'IXL', notes: null, check_notes: null, aliases: ['NEW-01-C01'] };
  const its = [{ item_no: 2, description: 'starts small', status: 'retired' }, { item_no: 1, description: 'keeps the order', status: 'active' }];
  it('a stored concept round-trips: items in number order, retired kept, numbers kept', () => {
    const d = draftOf(stored, its);
    expect(d.items).toEqual([{ item_no: 1, text: 'keeps the order', status: 'active' }, { item_no: 2, text: 'starts small', status: 'retired' }]);
    expect(conceptProblems(d)).toEqual([]);
    const p = conceptPayload(d, { action: 'edit', concept_id: 'GT0002-C01' }, '');
    expect(p).toMatchObject({ action: 'edit', concept_id: 'GT0002-C01', name: 'Unscramble', class: 1, classes: [1, 2], frequency: 'Common', is_exception: false,
      regional_flag: false, regional_item_rule: null, secondary_topic_ids: ['GT0004'], aliases: ['NEW-01-C01'], reason: null });
    expect(p.items).toEqual([{ item_no: 1, text: 'keeps the order', status: 'active' }, { item_no: 2, text: 'starts small', status: 'retired' }]);
  });
  it('a new concept: name, rule and one active item are needed; empty new items are dropped; new items carry no number', () => {
    const d = BLANK_CONCEPT(3);
    expect(conceptProblems(d)).toEqual(['name', 'rule', 'at least one active misconception item']);
    const ok = { ...d, name: 'N', rule: 'R', items: [{ text: 'belief', status: 'active' as const }, { text: ' ', status: 'active' as const }] };
    expect(conceptProblems(ok)).toEqual(['an empty new misconception item (remove it or write it)']);
    const p = conceptPayload({ ...ok, items: [ok.items[0]!] }, { action: 'create', topic_id: 'GT0002' }, ' why ');
    expect(p).toMatchObject({ action: 'create', topic_id: 'GT0002', class: 3, classes: [3], reason: 'why' });
    expect(p.items).toEqual([{ text: 'belief', status: 'active' }]);
  });
  it('a regional rule sets the flag and keeps its note and other forms; no rule clears them', () => {
    const d = { ...draftOf(stored, its), regionalRule: 'teach_uk_never_us_wrong' as const, regionalNote: 'UK colour', otherForms: 'color, toward ,color' };
    expect(conceptPayload(d, { action: 'edit', concept_id: 'X' }, '')).toMatchObject({ regional_flag: true, regional_item_rule: 'teach_uk_never_us_wrong', regional_note: 'UK colour', regional_other_forms: ['color', 'toward'] });
    expect(conceptPayload({ ...d, regionalRule: '' }, { action: 'edit', concept_id: 'X' }, '')).toMatchObject({ regional_flag: false, regional_item_rule: null, regional_note: null, regional_other_forms: [] });
  });
  it('the classes must include the first taught class; secondary topics are topic IDs', () => {
    const d = draftOf(stored, its);
    expect(conceptProblems({ ...d, cls: 3 })).toContain('the classes must include the first taught class');
    expect(conceptProblems({ ...d, secondary: 'GT0004, nonsense' })).toContain('secondary topics are topic IDs (GT0001, …)');
  });
});
