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

describe('option B (Sambit 10 Dec 2026, DL-065): own passage bank; reader PDFs optional', () => {
  const own = (refs: [string, string][]) => refs.map(([ref, text]) => prepare({ ref, text }));
  const BANK = own([['PSG-0007', 'Every evening Tara fed the stray kittens behind the bakery and gave each one a name from her favourite storybook about the sea.'],
                    ['pack R01-P002', 'The busy market woke up early when the fruit sellers pulled their carts into the square and shouted their prices.']]);
  it('own bank only (no readers folder configured): a normal result; sources read = "own bank"; clear is approvable', async () => {
    const { checkOne, readerSources, readersFolder, OWN_BANK } = await import('../scripts/lib/passage-originality-run.ts');
    const saved = process.env.CMS_ENGLISH_READERS; delete process.env.CMS_ENGLISH_READERS;
    try {
      expect(readersFolder(null)).toBeNull();
      const readers = readerSources(readersFolder(null), DEFAULT_THRESHOLDS);
      expect(readers).toMatchObject({ sources: [], missing: [], books: 0 });
      const c = checkOne('Mina planted three tomato seeds in a yoghurt cup and watered them every evening after school until two green shoots appeared one morning.', false, readers, BANK);
      expect(c).toMatchObject({ result: 'clear', missing: [], checked: [OWN_BANK] });   // clear (or flagged) passes the approval gate; sources_missing never does
    } finally { if (saved !== undefined) process.env.CMS_ENGLISH_READERS = saved; }
  });
  it('an identical run inside the own bank (CMS passage or the pack) = near-copy, with that passage as the citation', async () => {
    const { checkOne, readerSources } = await import('../scripts/lib/passage-originality-run.ts');
    const r = readerSources(null, DEFAULT_THRESHOLDS);
    const fromCms = checkOne('A new story. Every evening Tara fed the stray kittens behind the bakery and gave each one a name from her favourite storybook. The end.', false, r, BANK);
    expect([fromCms.result, fromCms.closest_ref]).toEqual(['near_copy', 'PSG-0007']);
    const fromPack = checkOne('Our town. The busy market woke up early when the fruit sellers pulled their carts into the square and shouted. Then it rained.', false, r, BANK);
    expect([fromPack.result, fromPack.closest_ref]).toEqual(['near_copy', 'pack R01-P002']);
    const flagged = checkOne('In the morning Tara fed the stray kittens behind the bakery, then went home to read about ships, oceans, lighthouses and whales with her grandfather by the window.', false, r, BANK);
    expect(flagged.result).toBe('flagged');   // a warning only
  });
  it('readers folder configured: missing on disk or without PDFs = own bank only; PDFs that cannot be read = sources missing', async () => {
    const { mkdtempSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { checkOne, readerSources, readersFolder, OWN_BANK } = await import('../scripts/lib/passage-originality-run.ts');
    expect(readersFolder('~/x/readers')).toMatch(/\/x\/readers$/);
    expect(readerSources(join(tmpdir(), 'no-such-readers-folder-xyz'), DEFAULT_THRESHOLDS)).toMatchObject({ sources: [], missing: [], books: 0 });
    const d = mkdtempSync(join(tmpdir(), 'readers-'));
    expect(readerSources(d, DEFAULT_THRESHOLDS)).toMatchObject({ missing: [], books: 0 });
    writeFileSync(join(d, 'zzzz101.pdf'), 'fixture'); writeFileSync(join(d, 'zzzz102.pdf'), 'fixture');
    const fake = (file: string) => { if (file.endsWith('zzzz102.pdf')) throw new Error('unreadable'); return [{ page: 4, text: 'Silver rain upon the roof\nTapping softly through the night' }]; };
    const r = readerSources(d, DEFAULT_THRESHOLDS, fake);
    expect([r.books, r.sources.map((s) => s.ref), r.missing]).toEqual([1, ['NCERT zzzz101 p.4'], ['NCERT zzzz102 (could not be read)']]);
    const c = checkOne('Morning comes with song\nAnd buses hum along', true, r, BANK);
    expect([c.result, c.checked]).toEqual(['sources_missing', [OWN_BANK, 'NCERT zzzz101']]);
    // all readable: a normal result, books listed after the own bank
    const ok = readerSources(d, DEFAULT_THRESHOLDS, () => [{ page: 4, text: 'Silver rain upon the roof' }]);
    expect(checkOne('Morning comes with song\nAnd buses hum along', true, ok, BANK)).toMatchObject({ result: 'clear', checked: [OWN_BANK, 'NCERT zzzz101', 'NCERT zzzz102'] });
  });
});
