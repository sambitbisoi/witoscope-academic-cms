// Passage model PR 1: shared rules (shared/passage.ts). The word count is also compared with the database in passage.db.test.ts.
import { describe, expect, it } from 'vitest';
import { WORD_CASES } from './lib/word-cases.ts';
import { englishCloneKey, lengthStatus, type MixTopics, mixWarnings, passageLinkProblems, questionRange, wordCount, wordRange, type QuestionCounts, type WordLimits } from '../shared/passage.ts';


describe('word count', () => {
  it.each(WORD_CASES)('%j → %i', (t, n) => expect(wordCount(t)).toBe(n));
});

const LIMITS: WordLimits = { IN: { default: { 1: [40, 60], 2: [60, 100], 3: [100, 150], 4: [150, 200], 5: [200, 250], 6: [200, 300] },
  poem: { 1: [20, 60], 2: [30, 100], 3: [40, 150], 4: [60, 200], 5: [60, 250], 6: [80, 350] } } };
const COUNTS: QuestionCounts = { IN: { 1: [2, 3], 2: [2, 3], 3: [3, 5], 4: [3, 5], 5: [3, 5], 6: [3, 5] } };

describe('limits (settings)', () => {
  it('a poem uses the poem row; other types the default; Class 6 default 200–300', () => {
    expect(wordRange(LIMITS, 'IN', 'poem', 3)).toEqual([40, 150]);
    expect(wordRange(LIMITS, 'IN', 'story', 6)).toEqual([200, 300]);
    expect(wordRange(LIMITS, 'US', 'story', 6)).toBeNull();
    expect(wordRange({ IN: { default: { 1: [1, 2] } } } as WordLimits, 'IN', 'poem', 1)).toEqual([1, 2]);
  });
  it('length status', () => {
    expect(lengthStatus('one two three', LIMITS, 'IN', 'story', 1)).toMatchObject({ ok: false, words: 3, message: '3 words, outside 40–60 for Class 1' });
    expect(lengthStatus(Array(45).fill('w').join(' '), LIMITS, 'IN', 'story', 1).ok).toBe(true);
  });
  it('question counts by class', () => {
    expect(questionRange(COUNTS, 'IN', 1)).toEqual([2, 3]);
    expect(questionRange(COUNTS, 'IN', 4)).toEqual([3, 5]);
  });
});

describe('IT12 ⇔ passage, comprehension level', () => {
  it('a passage question is IT12 with a level; others have neither', () => {
    expect(passageLinkProblems({ item_type: 'IT12', passage: 'PSG-0001', comprehension_level: 'literal' })).toEqual([]);
    expect(passageLinkProblems({ item_type: 'IT1' })).toEqual([]);
    expect(passageLinkProblems({ item_type: 'IT12' })).toEqual(['an IT12 (passage-based) question needs its passage']);
    expect(passageLinkProblems({ item_type: 'IT1', passage: 'PSG-0001', comprehension_level: 'literal' })).toEqual(['a passage question must be item type IT12']);
    expect(passageLinkProblems({ item_type: 'IT12', passage: 'PSG-0001' })).toHaveLength(1);
    expect(passageLinkProblems({ item_type: 'IT1', comprehension_level: 'literal' })).toEqual(['a question without a passage has no comprehension level']);
    expect(passageLinkProblems({ item_type: 'IT12', passage: 'PSG-0001', comprehension_level: 'critical' })).toHaveLength(1);
  });
});

describe('mix (warning, as far as the count allows); topics come from the setting', () => {
  const T: MixTopics = { vocabulary: ['GT0217', 'GT0219'], main_idea: ['GT0198', 'GT0199', 'GT0200'] };   // cms_config passage_mix_topics (0064)
  const q = (l: string, t = 'GT0195') => ({ comprehension_level: l, topic_id: t });
  it('a 2-question Class 1 set is checked for literal + inferential only', () => {
    expect(mixWarnings([q('literal'), q('inferential')], [2, 3], T)).toEqual([]);
    expect(mixWarnings([q('literal'), q('literal')], [2, 3], T)).toEqual(['mix: no inferential question']);
  });
  it('4+ questions: all four needs; count outside the range', () => {
    expect(mixWarnings([q('literal'), q('inferential'), q('literal', 'GT0217'), q('evaluative', 'GT0200')], [3, 5], T)).toEqual([]);
    expect(mixWarnings([q('literal'), q('inferential'), q('literal'), q('evaluative')], [3, 5], T)).toEqual(['mix: no vocabulary, no main idea question']);
    expect(mixWarnings([q('literal')], [3, 5], T)).toEqual(['1 question, outside 3–5 for this class']);
  });
  it('GT0218 (pronoun reference) is not vocabulary; GT0219 (figurative language) is; the lists are whatever the setting says', () => {
    const set = (t: string) => [q('literal'), q('inferential'), q('literal', t), q('literal', 'GT0199')];
    expect(mixWarnings(set('GT0218'), [3, 5], T)).toEqual(['mix: no vocabulary question']);
    expect(mixWarnings(set('GT0219'), [3, 5], T)).toEqual([]);
    expect(mixWarnings(set('GT0218'), [3, 5], { ...T, vocabulary: ['GT0218'] })).toEqual([]);
  });
});

describe('clone key', () => {
  it('adds the passage for a passage question only', () => {
    expect(englishCloneKey(['GT0198-C01'], 2, 'IT12', 'PSG-0007')).toBe('GT0198-C01|L2|IT12|PSG-0007');
    expect(englishCloneKey(['GT0085-C02'], 4, 'IT1')).toBe('GT0085-C02|L4|IT1');
    expect(englishCloneKey([], 4, 'IT1')).toBeNull();
  });
});
