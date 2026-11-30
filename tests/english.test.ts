// English E3 (0056): the shared English rules (labels, tier, derived values, warnings, blockers). SQL parity: english.db.test.ts.
import { describe, expect, it } from 'vitest';
import { centralConcepts, englishBlockers, englishDerive, englishWarnings, levelLabel, tierOf, wordIn, WRONG_TAGS } from '../shared/english.ts';

describe('levels and tier', () => {
  it('labels per subject; tier 1–3 School · 4 Achiever · 5 Super Achiever', () => {
    expect([1, 2, 3, 4, 5].map((n) => levelLabel('grammar', n))).toEqual(['Simple', 'Medium', 'Complex', 'Achiever', 'Super Achiever']);
    expect([1, 2, 3, 4, 5].map((n) => levelLabel('science', n))).toEqual(['Fact', 'Basic understanding', 'Curiosity/application', 'Achiever', 'Super Achiever']);
    expect(levelLabel('grammar', null)).toBeNull();
    expect([1, 2, 3, 4, 5, null].map(tierOf)).toEqual(['School', 'School', 'School', 'Achiever', 'Super Achiever', null]);
  });
  it('the 10 wrong-answer tags include l1_interference', () => {
    expect(WRONG_TAGS).toHaveLength(10);
    expect(WRONG_TAGS).toContain('l1_interference');
  });
});

describe('derived', () => {
  const base = { question_level: 4, reading: 1, steps: 1, inhibition: 1, has_hidden_idea: false, setting_familiarity: 'Bare', setting_id: null, item_type_id: 'IT1', concepts: [{ concept_id: 'GT0049-C02', involvement: 1 }], wrongTags: [] };
  it('load = max(Reading, Steps band), a tie to reading; trap level; markers; clone group = central + item type + setting', () => {
    expect(englishDerive(base)).toMatchObject({ load: 1, loadDriver: 'reading', trapLevel: 0, markers: 0, cloneGroup: 'GT0049-C02|L4|IT1' });
    expect(englishDerive({ ...base, setting_id: 'SET023' }).cloneGroup).toBe('GT0049-C02|L4|IT1');
    expect(englishDerive({ ...base, question_level: null }).cloneGroup).toBeNull();
    expect(englishDerive({ ...base, steps: 4, reading: 2 })).toMatchObject({ stepsBand: 3, load: 3, loadDriver: 'multi_step' });
    expect(englishDerive({ ...base, wrongTags: ['shortcut'] }).trapLevel).toBe(1);
    expect(englishDerive({ ...base, wrongTags: ['shortcut', 'misconception'] }).trapLevel).toBe(2);
    expect(englishDerive({ ...base, steps: 3, inhibition: 3, has_hidden_idea: true, setting_familiarity: 'Rare', concepts: [...base.concepts, { concept_id: 'GT0089-C02', involvement: 0.5 }] }).markerList)
      .toEqual(['2+ concepts tested', 'Steps ≥ 3', 'Inhibition 3', 'Hidden idea', 'Rare setting']);
    expect(englishDerive({ ...base, item_type_id: null }).cloneGroup).toBeNull();
    expect(englishDerive({ ...base, concepts: [{ concept_id: 'X', involvement: 0.5 }] }).cloneGroup).toBeNull();
    expect(centralConcepts([{ concept_id: 'B', involvement: 1 }, { concept_id: 'A', involvement: 1 }, { concept_id: 'C', involvement: 0.2 }])).toBe('A+B');
  });
});

describe('warnings (never block)', () => {
  const flagged = { concept_id: 'GT0167-C01', involvement: 1, regional_flag: true, regional_item_rule: 'teach_uk_never_us_wrong', regional_other_forms: ['color', 'center', 'traveled', 'program'] };
  it('a wrong option equal to (or holding, as a word) a flagged tested concept\'s other-locale form', () => {
    const w = englishWarnings({ question_level: 3, inhibition: 2, wrongOptions: ['color', 'colur', 'culour'], concepts: [flagged] });
    expect(w.map((x) => x.code)).toEqual(['regional_wrong_option']);
    expect(w[0]!.detail).toBe('GT0167-C01: color');
    expect(englishWarnings({ question_level: 3, inhibition: 2, wrongOptions: ['The room is painted a bright Color.'], concepts: [flagged] })).toHaveLength(1);
    expect(englishWarnings({ question_level: 3, inhibition: 2, wrongOptions: ['colorful', 'centered'], concepts: [flagged] })).toEqual([]);
    expect(englishWarnings({ question_level: 2, inhibition: 1, wrongOptions: ['along', 'into', 'onto'], concepts: [{ ...flagged, concept_id: 'GT0069-C04', regional_other_forms: ['toward'] }] })).toEqual([]);
    expect(englishWarnings({ question_level: 3, inhibition: 2, wrongOptions: ['color'], concepts: [{ ...flagged, regional_flag: false }] })).toEqual([]);
  });
  it('level 1–2 with a hidden idea; level 5 plain; a never-test central concept', () => {
    expect(englishWarnings({ question_level: 2, has_hidden_idea: true, inhibition: 1, wrongOptions: [], concepts: [] }).map((x) => x.code)).toEqual(['low_level_hidden_idea']);
    expect(englishWarnings({ question_level: 3, has_hidden_idea: true, inhibition: 1, wrongOptions: [], concepts: [] })).toEqual([]);
    expect(englishWarnings({ question_level: 5, has_hidden_idea: false, inhibition: 1, wrongOptions: [], concepts: [] }).map((x) => x.code)).toEqual(['level5_plain']);
    expect(englishWarnings({ question_level: 5, has_hidden_idea: false, inhibition: 2, wrongOptions: [], concepts: [] })).toEqual([]);
    expect(englishWarnings({ question_level: 5, has_hidden_idea: true, inhibition: 0, wrongOptions: [], concepts: [] })).toEqual([]);
    expect(englishWarnings({ question_level: 1, inhibition: 1, wrongOptions: [], concepts: [{ concept_id: 'X', involvement: 1, regional_item_rule: 'never_test', regional_flag: true }] }).map((x) => x.code)).toEqual(['never_test_central']);
    expect(englishWarnings({ question_level: 1, inhibition: 1, wrongOptions: [], concepts: [{ concept_id: 'X', involvement: 0.5, regional_item_rule: 'never_test', regional_flag: true }] })).toEqual([]);
  });
  it('wordIn escapes the form and matches whole words, any case', () => {
    expect(wordIn('Mr. Rao came', 'mr.')).toBe(true);
    expect(wordIn('Mrs Rao came', 'mr.')).toBe(false);
    expect(wordIn("it's late", 'its')).toBe(false);
    expect(wordIn('He walked TOWARD the gate', 'toward')).toBe(true);
    expect(wordIn('', 'x')).toBe(false);
  });
});

describe('approval blockers (as cms_english_blockers)', () => {
  const ok = { question_level: 2, item_type_id: 'IT1', concepts: [{ concept_id: 'C1', involvement: 1 }], solution1: 'Because.', testedItems: new Set(['C1-M1']),
    misconception_id: 'C1-M1', wrong: [{ tag: 'misconception', misconception_id: 'C1-M1' }, { tag: 'concept_error', target_concept_id: 'C1' }], format: 'MCQ-4', correct: 'a' };
  it('none when complete; each missing piece named', () => {
    expect(englishBlockers(ok)).toEqual([]);
    expect(englishBlockers({ ...ok, question_level: null, item_type_id: null, solution1: ' ' })).toEqual(['question level not set', 'item type not set', 'Solution 1 empty']);
    expect(englishBlockers({ ...ok, concepts: [{ concept_id: 'C1', involvement: 0.5 }] })).toEqual(['no central concept (1.0)']);
    expect(englishBlockers({ ...ok, misconception_id: 'C2-M1' })).toEqual(['misconception C2-M1 is not an item of a tested concept']);
    expect(englishBlockers({ ...ok, wrong: [{ tag: 'concept_error', target_concept_id: 'C9' }] })).toEqual(['a concept error does not name a tested concept']);
    expect(englishBlockers({ ...ok, format: 'Spot-the-error', correct: "it's", word_tiles: ['The', "it's"], correction: '' })).toEqual(['sentence words / wrong word / correction missing']);
    expect(englishBlockers({ ...ok, format: 'Reorder-words', word_tiles: ['a', 'b'] })).toEqual([]);
    expect(englishBlockers({ ...ok, itemTypeRetired: true })).toEqual(['item type IT1 is retired']);
  });
});
