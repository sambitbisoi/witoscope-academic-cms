// Passage model PR 3: the pure parts of the Passages screens (web/src/passageLogic.ts) and the routes.
import { describe, expect, it } from 'vitest';
import { parseRoute } from '../web/src/logic.ts';
import {
  bars, mixProblems, questionPassageBlockers, NO_PASSAGE_FILTER, passageBlockers, passageBlocks, passagesHash, pictoCount, pictoUnit, rangeProblems, recheckWarning, spans, thresholdProblems, topicList, walk, wordsText,
} from '../web/src/passageLogic.ts';

describe('passage text', () => {
  it('keeps every line; a blank line starts a new paragraph or stanza; "# " is a heading; **bold**', () => {
    const b = passageBlocks('# Rain in Our Town\nLine one of the poem\nline two\n\nA new **stanza** here\r\n\n\n');
    expect(b).toEqual([
      { kind: 'heading', spans: [{ text: 'Rain in Our Town', bold: false }] },
      { kind: 'para', lines: [[{ text: 'Line one of the poem', bold: false }], [{ text: 'line two', bold: false }]] },
      { kind: 'para', lines: [[{ text: 'A new ', bold: false }, { text: 'stanza', bold: true }, { text: ' here', bold: false }]] },
    ]);
  });
  it('nothing else is interpreted: HTML stays text; an unbalanced ** stays as written; "#" without a space is text', () => {
    expect(spans('<b>x</b> and **y')).toEqual([{ text: '<b>x</b> and **y', bold: false }]);
    expect(passageBlocks('#hashtag line')[0]).toEqual({ kind: 'para', lines: [[{ text: '#hashtag line', bold: false }]] });
  });
});

describe('data blocks', () => {
  const table = { kind: 'bar_chart', title: 'Rain', columns: ['Month', 'Rain (mm)'], rows: [['March', 4], ['June', 210], ['July', 260]], unit: 'mm' };
  it('bars: label = first column, value = first numeric column, % of the largest', () => {
    expect(bars(table)).toEqual([{ label: 'March', value: 4, pct: 2, display: '4 mm' }, { label: 'June', value: 210, pct: 81, display: '210 mm' }, { label: 'July', value: 260, pct: 100, display: '260 mm' }]);
    expect(bars({ kind: 'bar_chart', columns: ['A', 'B'], rows: [['x', 'y']] })).toBeNull();   // no numbers → shown as a table
  });
  it('pictograms: whole symbols, at most 20', () => {
    expect(pictoUnit([4, 12])).toBe(1);
    expect(pictoUnit([210, 260])).toBe(13);
    expect(pictoCount(260, 13)).toBe(20);
    expect(pictoCount(4, 13)).toBe(0);
  });
});

describe('the passage card', () => {
  it('word count against the class range', () => {
    expect(wordsText(134, [100, 150])).toEqual({ text: '134 words (100–150)', ok: true });
    expect(wordsText(30, [40, 60]).ok).toBe(false);
    expect(wordsText(30, null)).toEqual({ text: '30 words', ok: true });
  });
  it('approve blockers mirror the database rules (picture → "Image needed")', () => {
    const ok = { status: 'in_review', originality_result: 'clear', originality_pending: false, image_status: null, reading_level: 2, familiarity: 'Everyday', word_count: 134, word_range: [100, 150], length_override_reason: null, retired_at: null };
    expect(passageBlockers(ok)).toEqual([]);
    expect(passageBlockers({ ...ok, image_status: 'needs_image' })).toEqual(['Image needed']);
    expect(passageBlockers({ ...ok, originality_result: 'near_copy' })).toEqual(['its originality check found a near-copy']);
    expect(passageBlockers({ ...ok, originality_result: null, originality_pending: true })).toEqual(['its originality check is pending']);
    expect(passageBlockers({ ...ok, word_count: 30 })).toEqual(['its word count is outside the range (give a reason)']);
    expect(passageBlockers({ ...ok, word_count: 30, length_override_reason: 'short on purpose' })).toEqual([]);
  });
  it('the edit warning for an approved passage says how many approved questions will need a re-check', () => {
    expect(recheckWarning(3)).toMatch(/3 approved questions will need a re-check/);
    expect(recheckWarning(1)).toMatch(/1 approved question will need a re-check \("Still right"\) before it is shown again/);
    expect(recheckWarning(0)).toMatch(/no approved question uses it yet/);
  });
});

describe('routes and the passage walk', () => {
  it('#/review/passages with filters and index; #/passage/PSG-…; #/review unchanged', () => {
    expect(parseRoute('#/review/passages?type=poem&class=4&i=2')).toEqual({ name: 'passages', f: { run: '', type: 'poem', cls: '4', status: '' }, i: 2 });
    expect(parseRoute('#/passage/PSG-0007')).toEqual({ name: 'passage', id: 'PSG-0007' });
    expect(parseRoute('#/passage/nope').name).toBe('notfound');
    expect(parseRoute('#/review?run=GR0143')).toEqual({ name: 'review', show: null, run: 'GR0143' });
    expect(passagesHash({ ...NO_PASSAGE_FILTER, run: 'GR0211', status: 'in_review' }, 3)).toBe('#/review/passages?run=GR0211&status=in_review&i=3');
    expect(passagesHash(NO_PASSAGE_FILTER)).toBe('#/review/passages');
  });
  it('Previous / Next stay inside the filtered list', () => {
    expect(walk(0, 3)).toEqual({ index: 0, prev: null, next: 1 });
    expect(walk(2, 3)).toEqual({ index: 2, prev: 1, next: null });
    expect(walk(7, 3)).toEqual({ index: 2, prev: 6, next: null });
    expect(walk(0, 0)).toEqual({ index: 0, prev: null, next: null });
  });
});

describe('the settings editor', () => {
  it('ranges: every class, whole numbers, 0 < min ≤ max', () => {
    const r = { 1: [2, 3], 2: [2, 3], 3: [3, 5], 4: [3, 5], 5: [3, 5], 6: [3, 5] } as Record<string, [number, number]>;
    expect(rangeProblems(r, 'Questions')).toEqual([]);
    expect(rangeProblems({ ...r, 6: [5, 3] }, 'Questions')).toEqual(['Questions: Class 6 needs whole numbers with 0 < min ≤ max']);
    expect(rangeProblems({ 1: [2, 3] }, 'Q')).toHaveLength(5);
  });
  it('mix topics and thresholds', () => {
    expect(topicList('gt0217, GT0219;GT0217 ')).toEqual(['GT0217', 'GT0219']);
    expect(mixProblems({ vocabulary: ['GT0217'], main_idea: ['GT0217', 'X1'] })).toEqual(['X1 is not a topic ID (GT….)', "GT0217 can't be in both lists"]);
    const t = { prose: { shingle: 5, near_copy_run: 15, near_copy_share: 0.25, flag_run: 8, flag_share: 0.1 }, poem: { near_copy_lines: 2, flag_line_words: 5 } };
    expect(thresholdProblems(t)).toEqual([]);
    expect(thresholdProblems({ ...t, prose: { ...t.prose, flag_run: 20 } })).toEqual(['flagged run ≤ near-copy run']);
  });
});

describe('a passage question on the question page', () => {
  const p = { approved_version: 1, current_version: 1, status: 'approved', retired_at: null, reading_level: 2 };
  it('Approve says why it is off because of the passage', () => {
    expect(questionPassageBlockers(p, 'PSG-0001', 2)).toEqual([]);
    expect(questionPassageBlockers({ ...p, approved_version: null, status: 'in_review' }, 'PSG-0001', 2)).toEqual(['its passage PSG-0001 is not approved yet']);
    expect(questionPassageBlockers({ ...p, current_version: 2, status: 'in_review' }, 'PSG-0001', 2)).toEqual(['its passage PSG-0001 has a newer version (v2) open']);
    expect(questionPassageBlockers(p, 'PSG-0001', 1)).toEqual(["its Reading (1) is lower than its passage's reading level (2)"]);
    expect(questionPassageBlockers(null, 'PSG-0001', 1)).toEqual(['checking its passage PSG-0001…']);
  });
});
