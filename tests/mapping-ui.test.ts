// 0081 Part B: the Mapping tab's pure logic (web/src/mappingLogic.ts), its route, the Tree count text, and a few source checks
// (the screen saves only through the audited functions and never writes a question).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { editChanged, editFrom, editPayload, editProblems, filterOptions, filterRows, inList, listCounts, mapHash, matchClass, nextInList, NO_FILTERS,
  parseMapRoute, secondaryLabel, type LinkRow, type MapRow } from '../web/src/mappingLogic.ts';
import { linkCountText } from '../web/src/microLogic.ts';
import { parseRoute } from '../web/src/logic.ts';

const row = (p: Partial<MapRow>): MapRow => ({
  question_id: 'Q1', class: 3, image_status: null, has_picture: false, stem: 'Shade 3/4 of the shape', book: 'NCERT', batch_group: 15, concept_id: 'FX-C1', concept_name: 'Fractions',
  c_mapping_id: 1, c_run: 'MAP-2099-01-01-claude', c_decision: 'own_concept', c_move_kind: null, c_confidence: 'high', c_reason: null,
  c_primary: 'MCR-0001', c_primary_name: 'Part of a whole', c_primary_type: 'base_skill', c_primary_concept: 'FX-C1', c_primary_assoc: 'high', c_n_secondary: 1,
  g_mapping_id: 2, g_run: 'MAP-2099-01-01-gemini', g_decision: 'own_concept', g_move_kind: null, g_confidence: 'high', g_reason: null,
  g_primary: 'MCR-0001', g_primary_name: 'Part of a whole', g_primary_type: 'base_skill', g_primary_concept: 'FX-C1', g_primary_assoc: 'high', g_n_secondary: 1,
  match_primary: 'same_micro', sec_common: 1, sec_total: 1, other_group: false,
  active_model: 'claude', active_run: 'MAP-2099-01-01-claude', active_mapping_id: 1, decision: 'own_concept', move_kind: null, confidence: 'high',
  review_status: 'to_review', reviewed_at: null, flags: [], active_primary_type: 'misconception', n_secondary: 1, multi_skill: false,
  n_review_links: 0, n_staged_links: 0, n_resolved_links: 2, via_existing: false, ...p,
});

const link = (p: Partial<LinkRow>): LinkRow => ({
  link_id: 1, mapping_id: 1, question_id: 'Q1', run_id: 1, run_label: 'MAP-2099-01-01-claude', model: 'claude', is_active: true, role: 'primary', association: 'high', position: 0,
  target_kind: 'micro', micro_id: 'MCR-0001', discovery_key: null, group_pk: null, proposal_pk: null, proposal_id: null, discovery_group_pk: null, discovery_run_id: null,
  target_batch_group: 15, resolved_micro_id: 'MCR-0001', resolved_via: 'direct', state: 'resolved', state_reason: null, source: 'model', ident: 'MCR-0001',
  target_name: 'Part of a whole', target_type: 'base_skill', target_concept_id: 'FX-C1', target_concept_name: 'Fractions', target_status: 'active', ...p,
});

describe('Mapping tab: secondary match and the primary chip', () => {
  it('"2 of 3 (67%)": common of all distinct secondaries; none when neither model has one', () => {
    expect(secondaryLabel(2, 3)).toBe('2 of 3 (67%)');
    expect(secondaryLabel(0, 4)).toBe('0 of 4 (0%)');
    expect(secondaryLabel(3, 3)).toBe('3 of 3 (100%)');
    expect(secondaryLabel(0, 0)).toBe('none');
  });
  it('chip colours: same micro green, same concept yellow, different concept orange, no primary grey', () => {
    expect(matchClass('same_micro')).toBe('mm-green');
    expect(matchClass('same_concept')).toBe('mm-yellow');
    expect(matchClass('different_concept')).toBe('mm-orange');
    expect(matchClass('none')).toBe('mm-grey');
  });
});

describe('Mapping tab: ready-made lists and filters', () => {
  const rows = [
    row({ question_id: 'A1' }),
    row({ question_id: 'A2', decision: 'moved', move_kind: 'another_group', other_group: true, match_primary: 'different_concept' }),
    row({ question_id: 'A3', decision: 'new_skill', active_primary_type: 'base_skill', has_picture: true, book: 'DAV' }),
    row({ question_id: 'A4', decision: 'low_confidence', confidence: 'low', match_primary: 'none', class: 4, batch_group: 20 }),
    row({ question_id: 'A5', via_existing: true, n_review_links: 1, review_status: 'needs_another_look', book: 'DAV + NCERT' }),
    row({ question_id: 'A6', g_mapping_id: null, g_run: null, match_primary: 'none' }),
  ];
  it('each list picks its rows (models differ needs both runs)', () => {
    const ids = (k: Parameters<typeof inList>[1]) => rows.filter((r) => inList(r, k)).map((r) => r.question_id);
    expect(ids('moved')).toEqual(['A2']);
    expect(ids('new_skill')).toEqual(['A3']);
    expect(ids('low')).toEqual(['A4']);
    expect(ids('differ')).toEqual(['A2', 'A4']);
    expect(ids('other_group')).toEqual(['A2']);
    expect(ids('base')).toEqual(['A3']);
    expect(ids('via_existing')).toEqual(['A5']);
    expect(ids('links_review')).toEqual(['A5']);
    expect(ids('look')).toEqual(['A5']);
  });
  it('counts follow the other filters; filters: group, class, book (a row with two books), picture, status, search', () => {
    expect(listCounts(rows, { ...NO_FILTERS, group: '20' }).low).toBe(1);
    expect(listCounts(rows, { ...NO_FILTERS, group: '15' }).low).toBe(0);
    expect(filterRows(rows, { ...NO_FILTERS, cls: '4' }).map((r) => r.question_id)).toEqual(['A4']);
    expect(filterRows(rows, { ...NO_FILTERS, book: 'DAV' }).map((r) => r.question_id)).toEqual(['A3', 'A5']);
    expect(filterRows(rows, { ...NO_FILTERS, pic: 'yes' }).map((r) => r.question_id)).toEqual(['A3']);
    expect(filterRows(rows, { ...NO_FILTERS, pic: 'no' })).toHaveLength(5);
    expect(filterRows(rows, { ...NO_FILTERS, status: 'needs_another_look' }).map((r) => r.question_id)).toEqual(['A5']);
    expect(filterRows(rows, { ...NO_FILTERS, q: 'a4' }).map((r) => r.question_id)).toEqual(['A4']);
    expect(filterRows(rows, { ...NO_FILTERS, q: 'part of a' })).toHaveLength(6);
    expect(filterRows(rows, { ...NO_FILTERS, list: 'moved', book: 'DAV' })).toHaveLength(0);
  });
  it('filter options come from the rows; next question in the list', () => {
    const o = filterOptions(rows);
    expect(o.groups).toEqual([15, 20]);
    expect(o.books).toEqual(['DAV', 'NCERT']);
    expect(o.classes).toEqual([3, 4]);
    expect(nextInList(rows, 'A2')).toBe('A3');
    expect(nextInList(rows, 'A6')).toBeNull();
    expect(nextInList(rows, 'gone')).toBe('A1');
    expect(nextInList([], null)).toBeNull();
  });
});

describe('Mapping tab: route', () => {
  it('round-trips the filters and the selected question; refuses junk', () => {
    const r = { ...NO_FILTERS, list: 'differ' as const, group: '15', cls: '3', book: 'DAV', pic: 'yes' as const, status: 'to_review', q: 'half', sel: 'MQ000123' };
    const h = mapHash(r);
    expect(h.startsWith('#/micro-concepts/mapping?')).toBe(true);
    expect(parseMapRoute(new URLSearchParams(h.split('?')[1]))).toEqual(r);
    const bad = parseMapRoute(new URLSearchParams('list=drop&group=x&cls=9&pic=maybe&status=deleted&sel=%27%3B'));
    expect(bad).toEqual({ ...NO_FILTERS, sel: null });
    expect(mapHash({})).toBe('#/micro-concepts/mapping');
  });
  it('the app routes #/micro-concepts/mapping to the Mapping screen (and the tree and discovery still route)', () => {
    expect(parseRoute('#/micro-concepts/mapping?list=low&sel=Q1')).toMatchObject({ name: 'mapping', list: 'low', sel: 'Q1' });
    expect(parseRoute('#/micro-concepts/discovery')).toMatchObject({ name: 'discovery' });
    expect(parseRoute('#/micro-concepts')).toMatchObject({ name: 'micro' });
  });
});

describe('Mapping tab: editing a mapping', () => {
  const links = [link({}), link({ link_id: 2, role: 'secondary', association: 'medium', position: 1, micro_id: 'MCR-0002', resolved_micro_id: null, state: 'staged', resolved_via: null, target_name: 'Equal parts' }),
    link({ link_id: 3, role: 'secondary', association: 'low', position: 2, target_kind: 'discovery_group', micro_id: null, group_pk: 77, resolved_micro_id: null, state: 'staged', resolved_via: null, target_name: 'Unit fraction' })];
  it('starts from the model links in order; payload puts the primary first; unchanged until something changes', () => {
    const e = editFrom(links);
    expect(e.map((l) => l.label)).toEqual(['Part of a whole', 'Equal parts', 'Unit fraction']);
    expect(editPayload(e)[2]).toEqual({ role: 'secondary', association: 'low', target: { kind: 'discovery_group', group_pk: 77 } });
    expect(editChanged(e, editFrom(links))).toBe(false);
    expect(editChanged(e, e.map((l, i) => (i === 1 ? { ...l, association: 'high' as const } : l)))).toBe(true);
    expect(editChanged(e, e.slice(0, 2))).toBe(true);
  });
  it('problems: exactly one primary, no duplicate target, a soft warning above the secondary setting', () => {
    const e = editFrom(links);
    expect(editProblems(e, 4)).toEqual([]);
    expect(editProblems(e.map((l) => ({ ...l, role: 'secondary' as const })), 4)).toContain('Choose exactly one primary micro-concept.');
    expect(editProblems([...e, { ...e[1]! }], 4)).toContain('A micro-concept can be listed only once.');
    expect(editProblems(e, 1).some((p) => p.includes('it saves'))).toBe(true);
  });
});

describe('Tree: combined link counts', () => {
  it('uses the combined view when there, with the hand / mapping split only when the mapping adds links', () => {
    expect(linkCountText({ n_primary: 3, n_secondary: 1 })).toEqual({ main: '3 primary · 1 secondary', split: null });
    expect(linkCountText({ n_primary: 3, n_secondary: 1, links: { n_primary: 3, n_secondary: 1, n_primary_hand: 3, n_secondary_hand: 1, n_primary_mapping: 0, n_secondary_mapping: 0 } }).split).toBeNull();
    expect(linkCountText({ n_primary: 3, n_secondary: 1, links: { n_primary: 10, n_secondary: 6, n_primary_hand: 3, n_secondary_hand: 1, n_primary_mapping: 8, n_secondary_mapping: 5 } }))
      .toEqual({ main: '10 primary · 6 secondary', split: 'hand 3 + 1 · mapping 8 + 5' });
  });
});

describe('Mapping tab: source checks', () => {
  const api = readFileSync(new URL('../web/src/mappingApi.ts', import.meta.url), 'utf8');
  const screen = readFileSync(new URL('../web/src/Mapping.tsx', import.meta.url), 'utf8');
  it('writes only through cms_mapping_decide and cms_mapping_edit (no table writes, no question writes)', () => {
    expect(api).not.toMatch(/\.(insert|update|upsert|delete)\(/);
    expect([...api.matchAll(/rpc\('([a-z_]+)'/g)].map((m) => m[1]).sort()).toEqual(['cms_mapping_decide', 'cms_mapping_edit']);
    expect(screen).not.toMatch(/supabase\./);
  });
  it('explicit Save and next, Needs another look and Skip; the bulk bar accepts Claude / Gemini or marks needs another look', () => {
    for (const t of ['Save and next', 'Needs another look', 'Skip', 'Accept Claude', 'Accept Gemini', 'Mark needs another look', 'Open it in Discovery']) expect(screen).toContain(t);
  });
});
