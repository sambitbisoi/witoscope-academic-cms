// Review screen (2 Jan 2027): level badge, class, book flag, clone grouping, approve forecast; display-mapping file parsing and tree.
import { describe, expect, it } from 'vitest';
import { approveForecast, bookLabel, groupFamilies, isBookQuestion, levelBadge, questionClass } from '../shared/review.ts';
import { buildTree, duplicatesInFile, mapColumns, parseMapSheet, pickMapSheet, type Cell } from '../shared/display-map.ts';

const lv = (o: Partial<Parameters<typeof levelBadge>[0]>) =>
  levelBadge({ subject: 'math', tier: null, math_difficulty: null, question_level: null, science_question_type: null, ...o });

describe('level badge', () => {
  it('Math: School difficulty Simple/Medium/Complex = L1/L2/L3', () => {
    expect(lv({ tier: 'School', math_difficulty: 'Simple' })).toBe('L1');
    expect(lv({ tier: 'School', math_difficulty: 'Medium' })).toBe('L2');
    expect(lv({ tier: 'School', math_difficulty: 'Complex' })).toBe('L3');
  });
  it('Math: the tier wins over difficulty (Achiever L4, Super Achiever L5)', () => {
    expect(lv({ tier: 'Achiever', math_difficulty: 'Simple' })).toBe('L4');
    expect(lv({ tier: 'Super Achiever', math_difficulty: 'Medium' })).toBe('L5');
  });
  it('Math: nothing stored → no badge', () => expect(lv({})).toBeNull());
  it('English: question level 1–5; the Math fields are ignored', () => {
    expect(lv({ subject: 'grammar', question_level: 4, tier: 'Achiever' })).toBe('L4');
    expect(lv({ subject: 'grammar', question_level: null })).toBeNull();
  });
  it('Science: question type 1–5; out of range → none', () => {
    expect(lv({ subject: 'science', science_question_type: 2 })).toBe('L2');
    expect(lv({ subject: 'science', science_question_type: 7 })).toBeNull();
  });
});

describe('class of a question', () => {
  it('is its level (the class written for), else its class field', () => {
    expect(questionClass({ level: 5, class: 3 })).toBe(5);
    expect(questionClass({ level: null, class: 3 })).toBe(3);
  });
});

describe('book flag', () => {
  it('Math only, origin NCERT/DAV and no parent question', () => {
    expect(isBookQuestion({ subject: 'math', origin: 'ncert', parent_question_id: null })).toBe(true);
    expect(isBookQuestion({ subject: 'math', origin: 'dav', parent_question_id: 'MQ000001' })).toBe(false);   // a clone
    expect(isBookQuestion({ subject: 'math', origin: 'own', parent_question_id: null })).toBe(false);
    expect(isBookQuestion({ subject: 'grammar', origin: 'ncert', parent_question_id: null })).toBe(false);
  });
  it('label: publisher, class, page', () => {
    expect(bookLabel({ origin: 'ncert', book_publisher: 'NCERT', book_class: 5, book_page: 186 })).toBe('NCERT · class 5 · p. 186');
    expect(bookLabel({ origin: 'dav', book_publisher: null, book_class: null, book_page: null })).toBe('DAV');
  });
});

describe('grouping: a question followed by its clones', () => {
  const q = (id: string, parent: string | null = null) => ({ question_id: id, parent_question_id: parent });
  it('keeps list order; clones go right after their original inside one bracket', () => {
    const u = groupFamilies([q('A'), q('B'), q('A1', 'A'), q('C'), q('A2', 'A')]);
    expect(u.map((x) => x.kind)).toEqual(['family', 'single', 'single']);
    expect(u[0]).toEqual({ kind: 'family', head: q('A'), clones: [q('A1', 'A'), q('A2', 'A')] });
  });
  it('clones whose original is not in the list are bracketed together, naming the original', () => {
    const u = groupFamilies([q('X1', 'X'), q('B'), q('X2', 'X'), q('Y1', 'Y')]);
    expect(u).toEqual([
      { kind: 'orphans', parentId: 'X', clones: [q('X1', 'X'), q('X2', 'X')] },
      { kind: 'single', card: q('B') },
      { kind: 'orphans', parentId: 'Y', clones: [q('Y1', 'Y')] },
    ]);
  });
  it('every question appears exactly once', () => {
    const cards = [q('A'), q('A1', 'A'), q('Z1', 'Z'), q('B'), q('Z2', 'Z')];
    const ids = groupFamilies(cards).flatMap((u) => (u.kind === 'single' ? [u.card] : u.kind === 'family' ? [u.head, ...u.clones] : u.clones).map((c) => c.question_id));
    expect(ids.sort()).toEqual(cards.map((c) => c.question_id).sort());
  });
});

describe('approve forecast (the confirm box)', () => {
  it('counts already approved, image needed and flagged apart from the rest', () => {
    const c = (status: string, image_status: string | null = null, flagged = false) => ({ question_id: 'x', status, image_status, flagged });
    expect(approveForecast([c('approved'), c('in_review', 'needs_image'), c('in_review', null, true), c('draft'), c('in_review')]))
      .toEqual({ total: 5, already: 1, imageNeeded: 1, flagged: 1, toTry: 2 });
  });
});

// ---------------------------------------------------------------- upload file
const sheet = (cols: string[], data: Cell[][]) => data.map((d, i) => ({ row: i + 2, values: Object.fromEntries(cols.map((c, k) => [c.toLowerCase(), d[k] ?? null])) }));

describe('upload checks (in the browser; the server checks again)', () => {
  it('columns: the four named ones, Science "Content row ID" accepted', () => {
    expect(mapColumns('math')).toEqual(['Class', 'Display chapter', 'Display topic', 'Micro-concept ID']);
    expect(mapColumns('science')[3]).toBe('Content row ID');
    const p = parseMapSheet(sheet(['Class', 'Display chapter', 'Display topic', 'Content row ID'], [[4, 'Plants', 'Leaves', 'C4-01-003']]));
    expect(p.missingColumns).toEqual([]);
    expect(p.rows[0]).toEqual({ row: 2, class: 4, chapter: 'Plants', topic: 'Leaves', item: 'C4-01-003' });
  });
  it('a missing column is reported; blank rows are dropped; file order kept', () => {
    const p = parseMapSheet(sheet(['Class', 'Display chapter', 'Micro-concept ID'], [[1, 'A', 'G1'], [null, null, null], [1, 'A', 'G2']]));
    expect(p.missingColumns).toEqual(['Display topic']);
    expect(p.rows.map((r) => r.item)).toEqual(['G1', 'G2']);
  });
  it('picks the sheet that has the columns (e.g. after a Read me tab)', () => {
    const sheets = new Map([['Read me', sheet(['Note'], [['hello']])], ['Mapping', sheet(['Class', 'Display chapter', 'Display topic', 'Micro-concept ID'], [[2, 'C', 'T', 'MCR-0001']])]]);
    expect(pickMapSheet(sheets)?.name).toBe('Mapping');
  });
  it('same ID twice in one class is a duplicate (case and spaces ignored); the same ID in two classes is fine', () => {
    const rows = parseMapSheet(sheet(['Class', 'Display chapter', 'Display topic', 'Micro-concept ID'],
      [[3, 'A', 'T', 'mcr-0001'], [3, 'B', 'U', ' MCR-0001 '], [4, 'A', 'T', 'MCR-0001']])).rows;
    expect(duplicatesInFile(rows)).toEqual([{ class: '3', item: 'MCR-0001', rows: [2, 3] }]);
  });
});

describe('tree: chapters › topics › items numbered with no gaps', () => {
  it('order = first appearance; a later row with the same names joins it', () => {
    const t = buildTree([
      { chapter: 'Numbers', topic: 'Counting', id: 1 }, { chapter: 'Numbers', topic: 'Comparing', id: 2 },
      { chapter: 'Shapes', topic: 'Circles', id: 3 }, { chapter: 'numbers ', topic: 'Counting', id: 4 },
    ]);
    expect(t.map((c) => `${c.no} ${c.name}`)).toEqual(['1 Numbers', '2 Shapes']);
    expect(t[0]!.topics.map((x) => x.no)).toEqual(['1.1', '1.2']);
    expect(t[0]!.topics[0]!.items.map((i) => [i.no, i.item.id])).toEqual([['1.1.1', 1], ['1.1.2', 4]]);
    expect(t[1]!.topics[0]!.items[0]!.no).toBe('2.1.1');
  });
});
