// Q46: the English gold set → CMS gold questions (scripts/lib/english-gold.ts). Synthetic items in the file's own shape; the
// real file (on the Mac only) is mapped too when it is present.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { mapGold, type GoldQuestion, type GoldSet } from '../scripts/lib/english-gold.ts';

const base = (o: Partial<GoldQuestion> = {}): GoldQuestion => ({
  id: 'GE1-001', cls: 1, level: 1, concepts: [['GT0024-C01', 1.0]], item_type: 'IT3', format: 'MCQ-3', stem: 'Which word is a naming word (noun)?',
  options: [{ text: 'ball', correct: true }, { text: 'run', correct: false, tag: { type: 'misconception', item: 'GT0024-C01-M1' } }, { text: 'big', correct: false, tag: { type: 'concept_error', item: null } }],
  answer: null, accepted: null, tiles: null, correction: null, misconception: 'GT0024-C01-M1', reading: 1, steps: 1, inhibition: 1, visual: 0,
  irrelevant: 'N', pure_fact: 'N', hidden: 'Y', setting: null, familiarity: 'Bare', regional_rule: null, word_set: null,
  hints: ['Naming words', 'A naming word names a thing.'], solution: 'Ball names a thing.', duration: 30, use: 'Prompt example', note: null, ...o });
const set = (...qs: GoldQuestion[]): GoldSet => ({ set: 'English gold set test', date: '2026-11-30', status: 'test', questions: qs });

describe('English gold mapping (Q46)', () => {
  it('maps every field: level = cls, question level, options, tags (concept error → central), drivers Y/N, use', () => {
    const { records: [r], problems } = mapGold(set(base()));
    expect(problems).toEqual([]);
    expect(r).toMatchObject({ question_id: 'GE1-001', level: 1, question_level: 1, central: 'GT0024-C01', item_type_id: 'IT3', correct: 'ball', accepted: [],
      misconception_id: 'GT0024-C01-M1', has_irrelevant_info: false, is_pure_fact: false, has_hidden_idea: true, setting_familiarity: 'Bare', use: 'prompt_example',
      hints: ['Naming words', 'A naming word names a thing.'], solution_1: 'Ball names a thing.', duration_s: 30, word_tiles: null, correction: null });
    expect(r!.options).toEqual([{ position: 1, text: 'ball', is_correct: true }, { position: 2, text: 'run', is_correct: false }, { position: 3, text: 'big', is_correct: false }]);
    expect(r!.wrong).toEqual([{ position: 2, value: 'run', tag: 'misconception', misconception_id: 'GT0024-C01-M1', target_concept_id: null },
      { position: 3, value: 'big', tag: 'concept_error', misconception_id: null, target_concept_id: 'GT0024-C01' }]);
    expect(r!.content_hash).toMatch(/^[0-9a-f]{64}$/);
  });
  it('True/False goes into the CMS order True, False, the tag moving with its option', () => {
    const m = mapGold(set(base({ id: 'GE3-007', cls: 3, format: 'True/False', options: [{ text: 'False', correct: true }, { text: 'True', correct: false, tag: { type: 'misconception', item: 'GT0024-C01-M1' } }] })));
    expect(m.problems).toEqual([]);
    expect(m.reordered).toEqual(['GE3-007']);
    expect(m.records[0]!.options.map((o) => `${o.text}:${o.is_correct}`)).toEqual(['True:false', 'False:true']);
    expect(m.records[0]!.wrong[0]).toMatchObject({ position: 1, value: 'True' });
    expect(m.records[0]!.correct).toBe('False');
  });
  it('text formats: Typed-word answer + accepted; Reorder-words tiles; Spot-the-error words + correction', () => {
    const t = mapGold(set(base({ id: 'GE2-001', cls: 2, format: 'Typed-word', options: null, answer: 'walked', accepted: ['walked'] }))).records[0]!;
    expect(t).toMatchObject({ correct: 'walked', accepted: ['walked'], options: [], word_tiles: null });
    const ro = mapGold(set(base({ id: 'GE4-001', cls: 4, format: 'Reorder-words', options: null, answer: 'Where are you going?', tiles: ['going', 'Where', 'are', 'you'] }))).records[0]!;
    expect(ro.word_tiles).toEqual(['going', 'Where', 'are', 'you']);
    const se = mapGold(set(base({ format: 'Spot-the-error', options: null, answer: 'i', tiles: ['Mina', 'and', 'i', 'went'], correction: 'I' })));
    expect(se.problems).toEqual([]);
    expect(se.records[0]).toMatchObject({ correct: 'i', correction: 'I', word_tiles: ['Mina', 'and', 'i', 'went'] });
  });
  it('refuses what the CMS would not accept', () => {
    const p = (o: Partial<GoldQuestion>) => mapGold(set(base(o))).problems.join(' | ');
    expect(p({ id: 'GE2-001' })).toMatch(/ID says class 2, cls is 1/);
    expect(p({ id: 'G1-001' })).toMatch(/not GE<class>-NNN/);
    expect(p({ level: 6 })).toMatch(/question level 1–5/);
    expect(p({ concepts: [['GT0024-C01', 0.5]] })).toMatch(/no central/);
    expect(p({ misconception: 'GT0099-C01-M1' })).toMatch(/not an item of a tested concept/);
    expect(p({ hidden: 'maybe' })).toMatch(/hidden is "maybe"/);
    expect(p({ use: 'Sometimes' })).toMatch(/use "Sometimes"/);
    expect(p({ format: 'Spot-the-error', options: null, answer: 'x', tiles: ['a', 'b'], correction: 'y' })).toMatch(/not one of the sentence's words/);
    expect(mapGold(set(base(), base())).problems.join()).toMatch(/used twice/);
  });
  it('the real file (v0.3, on the Mac) maps with no problems: 48 questions, levels 13/15/10/7/3', () => {
    const f = `${homedir()}/WitoScope/ContentResearch/English/Generation/docs/english-gold-set-v0.3.json`;
    if (!existsSync(f)) return;
    const m = mapGold(JSON.parse(readFileSync(f, 'utf8')) as GoldSet);
    expect(m.problems).toEqual([]);
    expect(m.unmapped).toEqual([]);
    expect(m.records).toHaveLength(48);
    const by = (l: number) => m.records.filter((r) => r.question_level === l).length;
    expect([1, 2, 3, 4, 5].map(by)).toEqual([13, 15, 10, 7, 3]);
  });
});
