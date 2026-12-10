// Passage model PR 2: the passage originality rules (shared/passage-originality.ts), on synthetic texts written for this test
// (our own words; no book text). Thresholds: the 10 Dec defaults (prose near-copy 15 words / 25 %, flagged 8 / 10 %;
// poem near-copy 2 lines in a row, flagged 1 line of 5+ words).
import { describe, expect, it } from 'vitest';
import { bookRefs, checkPassage, DEFAULT_THRESHOLDS, judge, matchSource, prepare, words } from '../shared/passage-originality.ts';

// a long synthetic "reader page" (invented for the test)
const READER = [
  'Every morning the old ferryman rowed his wooden boat across the wide brown river to the market town.',
  'The children on the far bank waved at him and he lifted his straw hat in return.',
  'One windy day a small green parrot landed on the edge of the boat and would not fly away.',
  'Over the summer the parrot learned to call out the names of the villages along the river.',
  'Soon travellers came from distant places just to hear the clever bird shout the names aloud.',
].join(' ');
const POEM_SOURCE = 'Silver rain upon the roof\nTapping softly through the night\nLittle frogs begin to sing\nUnder lamps of yellow light';
const src = [{ ref: 'NCERT zzzz101 p.4', text: READER }, { ref: 'NCERT zzzz102 p.9', text: POEM_SOURCE }];

describe('prose', () => {
  it('15+ identical words in a row = near-copy (with the closest citation, numbers only)', () => {
    const p = 'Our story begins here. One windy day a small green parrot landed on the edge of the boat and would not fly away. Then we wrote our own ending about a kite.';
    const r = checkPassage(p, false, src, []);
    expect(r.result).toBe('near_copy');
    expect(r.longest_run).toBeGreaterThanOrEqual(15);
    expect(r.closest_ref).toBe('NCERT zzzz101 p.4');
    expect(Object.keys(r).sort()).toEqual(['checked', 'closest_ref', 'found', 'identical_lines', 'longest_run', 'missing', 'result', 'similarity']);
    expect(r.checked).toEqual(['NCERT zzzz101', 'NCERT zzzz102']);   // books, not pages
  });
  it('8–14 identical words = flagged; a clear passage = clear', () => {
    const p = 'Ravi met a goat near the school gate. He saw the old ferryman rowed his wooden boat across that morning and smiled at the sun.' + ' Mina and her brother spent the long holiday building a tree house with planks from their uncle, painting it blue, hanging a rope ladder from the lowest branch and inviting every child in the lane to a party with lemon rice and songs.';
    const m = matchSource(p, false, prepare(src[0]!));
    expect(m.longest_run).toBeGreaterThanOrEqual(8);
    expect(m.longest_run).toBeLessThan(15);
    expect(checkPassage(p, false, src, []).result).toBe('flagged');
    const clear = 'Mina planted three tomato seeds in a yoghurt cup and watered them every evening after school until two green shoots appeared.';
    expect(checkPassage(clear, false, src, [])).toMatchObject({ result: 'clear', similarity: 0, closest_ref: null });
    expect(checkPassage(clear, false, src, []).longest_run).toBeLessThan(8);
  });
  it('a share of 5-word runs ≥ 25 % = near-copy, ≥ 10 % = flagged (prose only; judge, from the numbers)', () => {
    const base = { ref: 'x', longest_run: 6, identical_lines: 0, consecutive_lines: 0 };
    expect(judge({ ...base, similarity: 0.25 }, false)).toBe('near_copy');
    expect(judge({ ...base, similarity: 0.1 }, false)).toBe('flagged');
    expect(judge({ ...base, similarity: 0.09 }, false)).toBe('clear');
    expect(judge({ ...base, similarity: 0.6 }, true)).toBe('clear');   // poems: lines and runs, not the share
  });
  it('thresholds come from the setting', () => {
    const p = 'He saw the old ferryman rowed his wooden boat across that morning.' + ' Mina and her brother spent the long holiday building a tree house with planks from their uncle, painting it blue, hanging a rope ladder from the lowest branch and inviting every child in the lane to a party with lemon rice and songs.';
    expect(checkPassage(p, false, src, []).result).toBe('flagged');
    expect(checkPassage(p, false, src, [], { ...DEFAULT_THRESHOLDS, prose: { ...DEFAULT_THRESHOLDS.prose, flag_run: 12, flag_share: 0.9, near_copy_share: 0.95 } }).result).toBe('clear');
  });
  it('words: case, curly quotes and punctuation do not hide a copy', () => {
    expect(words('“Don’t,” she said — DON’T!')).toEqual(["don't", 'she', 'said', "don't"]);
  });
});

describe('poems', () => {
  it('2 identical lines in a row = near-copy; 1 identical line of 5+ words = flagged; shorter or none = clear', () => {
    expect(checkPassage('Morning comes with song\nTapping softly through the night\nLittle frogs begin to sing\nAnd so we go', true, src, []).result).toBe('near_copy');
    expect(checkPassage('Morning comes with song\nTapping softly through the night\nAnd buses hum along', true, src, []).result).toBe('flagged');
    expect(checkPassage('Morning comes with song\nSilver rain\nAnd buses hum along', true, src, []).result).toBe('clear');   // 2-word line: not flagged
  });
  it('two matching lines that are not next to each other in the source are not "in a row"', () => {
    const p = 'Silver rain upon the roof\nLittle frogs begin to sing';
    const m = matchSource(p, true, prepare(src[1]!));
    expect([m.identical_lines, m.consecutive_lines]).toEqual([2, 1]);
    expect(checkPassage(p, true, src, []).result).toBe('flagged');
  });
});

describe('sources missing', () => {
  it('never clear (nor flagged) when a source could not be read; a near-copy in what was read still shows', () => {
    const clear = 'Mina planted three tomato seeds in a yoghurt cup and watered them every evening after school.';
    expect(checkPassage(clear, false, src, ['English readers folder (not found)'])).toMatchObject({ result: 'sources_missing', found: 'clear', missing: ['English readers folder (not found)'] });
    expect(checkPassage('He saw the old ferryman rowed his wooden boat across that morning.' + ' Mina and her brother spent the long holiday building a tree house with planks from their uncle, painting it blue, hanging a rope ladder from the lowest branch and inviting every child in the lane to a party with lemon rice and songs.', false, src, ['x'])).toMatchObject({ result: 'sources_missing', found: 'flagged' });
    expect(checkPassage('One windy day a small green parrot landed on the edge of the boat and would not fly away.', false, src, ['x']).result).toBe('near_copy');
    expect(checkPassage(clear, false, [], ['x']).result).toBe('sources_missing');
  });
  it('book citations: one per book', () => expect(bookRefs(['NCERT a p.1', 'NCERT a p.2', 'PSG-0001'])).toEqual(['NCERT a', 'PSG-0001']));
});

describe('the Mac runner: the readers folder', () => {
  it('a missing folder or one without PDFs = sources missing; PDFs are read page by page as citations', async () => {
    const { mkdtempSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { readerSources } = await import('../scripts/lib/passage-originality-run.ts');
    expect(readerSources(join(tmpdir(), 'no-such-readers-folder-xyz'), DEFAULT_THRESHOLDS)).toEqual({ sources: [], missing: ['English readers (folder not found on this Mac)'], books: 0 });
    const d = mkdtempSync(join(tmpdir(), 'readers-'));
    expect(readerSources(d, DEFAULT_THRESHOLDS).missing).toEqual(['English readers (no PDF in the folder)']);
    writeFileSync(join(d, 'zzzz101.pdf'), 'fixture'); writeFileSync(join(d, 'zzzz102.pdf'), 'fixture');
    const fake = (file: string) => { if (file.endsWith('zzzz102.pdf')) throw new Error('unreadable'); return [{ page: 4, text: 'Silver rain upon the roof\nTapping softly through the night' }]; };
    const r = readerSources(d, DEFAULT_THRESHOLDS, fake);
    expect([r.books, r.sources.map((s) => s.ref), r.missing]).toEqual([1, ['NCERT zzzz101 p.4'], ['NCERT zzzz102 (could not be read)']]);
    // one unreadable book: never clear
    expect(checkPassage('Morning comes with song\nAnd buses hum along', true, r.sources, r.missing).result).toBe('sources_missing');
  });
});
