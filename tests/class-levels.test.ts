// Class levels tab (build phase 1): route, filters, paging, one-cell update; Generate similar's save route.
import { describe, expect, it } from 'vitest';
import { applyCell, classTotals, EMPTY_ROUTE, filterChoices, filterLevels, levelHash, pageOf, parseLevelRoute, value, type LevelRow } from '../web/src/classLevelLogic.ts';
import { saveRoute } from '../web/src/genSave.ts';

const row = (key: string, v: Partial<LevelRow> = {}): LevelRow => ({
  key, kind: key.startsWith('MCR') ? 'micro' : 'group', micro_id: key.startsWith('MCR') ? key : null, group_pk: key.startsWith('G') ? Number(key.slice(1)) : null,
  name: `Name ${key}`, type: 'misconception', status: 'pending', possible_duplicate: false, dup_of: [], concept_id: 'G3-FRC-C1', concept_name: 'Fractions',
  topic_id: 'MT1', topic_name: 'T', chapter_id: 'MC01', chapter_name: 'Fractions ch', strand_id: 'S1', strand_name: 'Number',
  v1: 'none', v2: 'none', v3: 'core', v4: 'noncore', v5: 'none', v6: 'none', c1: 'none', c2: 'none', c3: 'core', c4: 'noncore', c5: 'none', c6: 'none',
  manual_classes: [], differs_classes: [], has_manual: false, differs: false, n_dav: 1, n_ncert: 2, counts: null, core_any: true, ...v });

describe('class levels: route', () => {
  it('round-trips through the hash and ignores bad values', () => {
    const r = { ...EMPTY_ROUTE, strand: 'S1', cls: '4', val: 'noncore' as const, manual: true, dup: true, q: 'frac', page: 3, open: 'G12' };
    const h = levelHash(r);
    expect(h.startsWith('#/micro-concepts/class-levels?')).toBe(true);
    expect(parseLevelRoute(new URLSearchParams(h.split('?')[1]))).toEqual(r);
    expect(parseLevelRoute(new URLSearchParams('cls=9&val=maybe&page=-2'))).toMatchObject({ cls: '', val: '', page: 1 });
    expect(levelHash({})).toBe('#/micro-concepts/class-levels');
  });
});

describe('class levels: filters and paging', () => {
  const rows = [row('MCR-0001'), row('G5', { v3: 'none', c3: 'none', core_any: false, possible_duplicate: true, strand_id: 'S2', strand_name: 'Geometry', chapter_id: 'MC09' }),
    row('G6', { v4: 'core', manual_classes: [4], differs_classes: [4], has_manual: true, differs: true })];
  it('value in a class, or in any class', () => {
    expect(filterLevels(rows, { ...EMPTY_ROUTE, cls: '3', val: 'core' }).map((r) => r.key)).toEqual(['MCR-0001', 'G6']);
    expect(filterLevels(rows, { ...EMPTY_ROUTE, val: 'core' }).map((r) => r.key)).toEqual(['MCR-0001', 'G6']);
    expect(filterLevels(rows, { ...EMPTY_ROUTE, cls: '4', val: 'core' }).map((r) => r.key)).toEqual(['G6']);
  });
  it('set by hand, differs, possible duplicate, strand, search', () => {
    expect(filterLevels(rows, { ...EMPTY_ROUTE, manual: true }).map((r) => r.key)).toEqual(['G6']);
    expect(filterLevels(rows, { ...EMPTY_ROUTE, differs: true, cls: '3' })).toEqual([]);
    expect(filterLevels(rows, { ...EMPTY_ROUTE, dup: true }).map((r) => r.key)).toEqual(['G5']);
    expect(filterLevels(rows, { ...EMPTY_ROUTE, strand: 'S2' }).map((r) => r.key)).toEqual(['G5']);
    expect(filterLevels(rows, { ...EMPTY_ROUTE, q: 'mcr-0001' }).map((r) => r.key)).toEqual(['MCR-0001']);
  });
  it('choices follow the strand; totals count effective values', () => {
    expect(filterChoices(rows, { ...EMPTY_ROUTE, strand: 'S2' }).chapters).toEqual([['MC09', 'Fractions ch']]);
    expect(classTotals(rows)[3]).toEqual({ cls: 4, core: 1, noncore: 2 });
  });
  it('pages of 100, clamped', () => {
    const many = Array.from({ length: 250 }, (_, i) => i);
    expect(pageOf(many, 3)).toMatchObject({ page: 3, pages: 3, from: 201, to: 250 });
    expect(pageOf(many, 9).page).toBe(3);
    expect(pageOf([], 1)).toMatchObject({ page: 1, pages: 1, from: 0, to: 0 });
  });
});

describe('class levels: one cell', () => {
  it('a hand value wins and is marked; Auto goes back to the calculated value', () => {
    const r = row('G7');
    const m = applyCell(r, 4, 'none');
    expect(value(m, 4)).toBe('none');
    expect(m).toMatchObject({ manual_classes: [4], differs_classes: [4], has_manual: true, differs: true });
    const same = applyCell(r, 3, 'core');
    expect(same).toMatchObject({ manual_classes: [3], differs_classes: [], differs: false });
    const back = applyCell(m, 4, null);
    expect(value(back, 4)).toBe('noncore');
    expect(back).toMatchObject({ manual_classes: [], has_manual: false, differs: false });
    expect(applyCell(row('G8', { v3: 'core' }), 3, 'noncore').core_any).toBe(false);
  });
});

describe('Generate similar: save route', () => {
  it('a Math clone goes through cms_save_clone with the parent and its book refs', () => {
    const r = saveRoute({ mode: 'similar', subject: 'math', sourceId: 'MQ000123', source: { source_refs: [{ ref_id: 'N5-01-003', relation: 'modelled_on' }] } });
    expect(r).toEqual({ fn: 'cms_save_clone', args: { p_parent: 'MQ000123' }, sourceRefs: [{ ref_id: 'N5-01-003', relation: 'modelled_on' }] });
  });
  it('fill a typical set is unchanged (no parent, no book ref)', () => {
    expect(saveRoute({ mode: 'fill', subject: 'math', sourceId: null, source: { source_refs: [{ ref_id: 'N5-01-003', relation: 'modelled_on' }] } }))
      .toEqual({ fn: 'cms_apply_save', args: {}, sourceRefs: [] });
  });
  it('Science and English clones are saved as before 0082 (no lineage, no book ref)', () => {
    for (const subject of ['science', 'grammar'])
      expect(saveRoute({ mode: 'similar', subject, sourceId: 'SQ000001', source: { source_refs: [{ ref_id: 'N5-01-003', relation: 'modelled_on' }] } }))
        .toEqual({ fn: 'cms_apply_save', args: {}, sourceRefs: [] });
  });
});
