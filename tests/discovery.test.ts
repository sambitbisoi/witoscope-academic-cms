// Micro-concepts build step 5: the pure helpers of the Discovery screen (web/src/discoveryLogic.ts), its route, and the
// loader's file checks on the fixture run (scripts/lib/discovery.ts, no database).
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { discHash, dupFlags, dupText, editsOf, groupMatches, linkText, NO_DISC_FILTERS, outcomeText, over12, parseDiscRoute, samplesOf, sortGroups, visibleRuns,
  type DiscConcept, type DiscGroup, type DiscItem, type DiscRun } from '../web/src/discoveryLogic.ts';
import { parseRoute } from '../web/src/logic.ts';
import { classRange, dupChecks, dupOf, readRun } from '../scripts/lib/discovery.ts';

const g = (o: Partial<DiscGroup>): DiscGroup => ({ group_pk: 1, run_id: 'R1', concept_id: 'C1', kind: 'micro_concept', group_id: 'G1', source: 'both',
  chosen: { name: 'n', statement: 's', type: 'misconception', ceiling: 'Simple' }, items: [], item_ids: [], possible_match: [], existing_match_micro_id: null,
  existing_match: null, related_micro_id: null, link_strength: null, reason: null, status: 'pending', edited: null, decided_at: null, note: null, result_micro_id: null,
  result_spt_id: null, ...o });

describe('discovery route', () => {
  it('parses and builds the hash', () => {
    expect(parseRoute('#/micro-concepts/discovery?run=DR-1&concept=G4-FRC-C1&tab=traps')).toEqual({ name: 'discovery', run: 'DR-1', concept: 'G4-FRC-C1', tab: 'traps' });
    expect(parseRoute('#/micro-concepts/discovery')).toEqual({ name: 'discovery', run: null, concept: null, tab: 'micro' });
    expect(parseRoute('#/micro-concepts')).toMatchObject({ name: 'micro' });
    expect(parseDiscRoute(new URLSearchParams('run=bad id&concept=x;y'))).toEqual({ run: null, concept: null, tab: 'micro' });
    expect(discHash({ run: 'DR-1', concept: 'C1', tab: 'traps' })).toBe('#/micro-concepts/discovery?run=DR-1&concept=C1&tab=traps');
    expect(discHash({})).toBe('#/micro-concepts/discovery');
  });
});

describe('discovery filters and helpers', () => {
  it('filters by source, type, ceiling, pending, possible and existing match; trap groups ignore the micro-concept filters', () => {
    const a = g({ source: 'claude_only', possible_match: [{ group_id: 'G2' }] });
    const b = g({ group_id: 'G2', source: 'both', existing_match_micro_id: 'MCR-0001', chosen: { type: 'base_skill', ceiling: 'Achiever' }, status: 'accepted' });
    const t = g({ kind: 'speed_trap', group_id: 'T1', source: 'gemini_only', related_micro_id: 'MCR-0001', link_strength: 'mapped' });
    const run = (f: Partial<typeof NO_DISC_FILTERS>) => [a, b, t].filter((x) => groupMatches(x, { ...NO_DISC_FILTERS, ...f })).map((x) => x.group_id);
    expect(run({ source: 'both' })).toEqual(['G2']);
    expect(run({ type: 'base_skill' })).toEqual(['G2', 'T1']);
    expect(run({ ceiling: 'Achiever' })).toEqual(['G2', 'T1']);
    expect(run({ pending: true })).toEqual(['G1', 'T1']);
    expect(run({ possible: true })).toEqual(['G1', 'T1']);
    expect(run({ existing: true })).toEqual(['G2', 'T1']);
  });
  it('sorts the base skill first, then by group number; flags concepts over 12', () => {
    expect(sortGroups([g({ group_id: 'G10' }), g({ group_id: 'G2' }), g({ group_id: 'G3', chosen: { type: 'base_skill' } })]).map((x) => x.group_id)).toEqual(['G3', 'G2', 'G10']);
    expect(over12([{ n_groups: 13 } as DiscConcept, { n_groups: 12 } as DiscConcept])).toHaveLength(1);
  });
  it('samples: Claude first, side by side; the trap link is info text; outcomes; edits only send changed fields', () => {
    const items: DiscItem[] = [
      { item_id: 7, concept_id: 'C1', model: 'gemini', kind: 'micro_concept', idx: 0, payload: { sample: { stem: 'g' } }, flags: [] },
      { item_id: 3, concept_id: 'C1', model: 'claude', kind: 'micro_concept', idx: 2, payload: { sample: { stem: 'c' } }, flags: ['arithmetic: x'] }];
    expect(samplesOf(g({ item_ids: [7, 3] }), items).map((s) => [s.model, s.sample?.stem, s.flags.length])).toEqual([['claude', 'c', 1], ['gemini', 'g', 0]]);
    expect(linkText({ related_micro_id: 'MCR-0007', link_strength: 'partial' })).toBe('partial to MCR-0007');
    expect(linkText({ related_micro_id: 'MCR-0007', link_strength: 'mapped' })).toBe('mapped to MCR-0007');
    expect(linkText({ related_micro_id: null, link_strength: null })).toBeNull();
    expect(outcomeText(g({ status: 'accepted', result_micro_id: 'MCR-0300' }))).toBe('Accepted as MCR-0300');
    expect(outcomeText(g({ status: 'accepted_existing', result_micro_id: 'MCR-0079' }))).toBe('Accepted as existing MCR-0079');
    expect(outcomeText(g({ status: 'rejected', note: 'dup' }))).toBe('Rejected: dup');
    expect(outcomeText(g({ kind: 'speed_trap', status: 'accepted', result_spt_id: 'SPT-0001' }))).toBe('Accepted as SPT-0001');
    expect(editsOf({ name: 'A', statement: 'B', type: 'slip' }, { name: 'A ', statement: 'B2', type: 'slip' })).toEqual({ statement: 'B2' });
  });
});

describe('loader file checks on the fixture run', () => {
  it('the fixture run passes; class range rule', () => {
    const r = readRun(join(import.meta.dirname, 'fixtures/discovery-run'));
    expect(r.stops).toEqual([]);
    expect(r.run.run_id).toBe('FIXTURE-DR-1');
    expect(r.merges.map((m) => m.groups.length)).toEqual([6, 3]);
    expect(classRange({ class: 3, topic_max_class: 6 })).toEqual({ low: 3, high: 6 });
    expect(classRange({ class: 4, topic_max_class: 2 })).toEqual({ low: 4, high: 4 });
    expect(classRange({ class: 5, topic_max_class: null })).toEqual({ low: 5, high: 5 });
  });
});

describe('step 6: possible duplicates and superseded runs on the screen', () => {
  const flag = { group_pk: 42, group_id: 'G3', concept_id: 'C2', reason: 'same point', suggested_owner: 'C2' };
  it('the jump link carries the other group; a bad group in the hash is ignored', () => {
    expect(discHash({ run: 'DR-2', concept: 'C2', tab: 'micro', group: 42 })).toBe('#/micro-concepts/discovery?run=DR-2&concept=C2&group=42');
    expect(parseDiscRoute(new URLSearchParams('run=DR-2&concept=C2&tab=traps&group=42'))).toEqual({ run: 'DR-2', concept: 'C2', tab: 'traps', group: 42 });
    expect(parseDiscRoute(new URLSearchParams('run=DR-2&group=4x2'))).toEqual({ run: 'DR-2', concept: null, tab: 'micro' });
    expect(parseRoute('#/micro-concepts/discovery?run=DR-2&concept=C2&group=42')).toEqual({ name: 'discovery', run: 'DR-2', concept: 'C2', tab: 'micro', group: 42 });
  });
  it('the "possible duplicate" filter keeps flagged micro-concept and speed-trap groups only; NULL and [] are not flagged', () => {
    const a = g({ group_id: 'G1', dup_of: [flag] }), b = g({ group_id: 'G2', dup_of: [] }), c = g({ group_id: 'G3', dup_of: null }), d = g({ group_id: 'G4' });
    const t = g({ kind: 'speed_trap', group_id: 'T1', dup_of: [{ ...flag, group_id: 'T2' }] }), t2 = g({ kind: 'speed_trap', group_id: 'T3', dup_of: [] });
    expect([a, b, c, d, t, t2].filter((x) => groupMatches(x, { ...NO_DISC_FILTERS, dup: true })).map((x) => x.group_id)).toEqual(['G1', 'T1']);
    expect([a, b, c, d].filter((x) => groupMatches(x, NO_DISC_FILTERS))).toHaveLength(4);
    expect(dupFlags(c)).toEqual([]);
  });
  it('the badge text names the other concept, its group and the suggested owner', () => {
    const names: Record<string, string> = { C1: 'Equivalent fractions', C2: 'Comparing unit fractions' };
    expect(dupText(flag, (id) => names[id], (pk) => (pk === 42 ? 'Comparing parts of different wholes' : undefined)))
      .toEqual({ concept: 'Comparing unit fractions', group: 'Comparing parts of different wholes', owner: 'Comparing unit fractions', ownerIsOther: true });
    expect(dupText({ ...flag, suggested_owner: 'C1' }, (id) => names[id], () => undefined)).toMatchObject({ group: 'G3', owner: 'Equivalent fractions', ownerIsOther: false });
  });
  it('superseded runs are hidden unless asked for; the open one stays', () => {
    const r = (run_id: string, status: string) => ({ run_id, status }) as DiscRun;
    const runs = [r('DR-NEW', 'loaded'), r('DR-OLD', 'superseded'), r('DR-X', 'closed')];
    expect(visibleRuns(runs, false, null).map((x) => x.run_id)).toEqual(['DR-NEW', 'DR-X']);
    expect(visibleRuns(runs, true, null).map((x) => x.run_id)).toEqual(['DR-NEW', 'DR-OLD', 'DR-X']);
    expect(visibleRuns(runs, false, 'DR-OLD').map((x) => x.run_id)).toEqual(['DR-NEW', 'DR-OLD', 'DR-X']);
  });
});

describe('step 6: loader file checks on fixture run 2', () => {
  it('reads the duplicate check, re-checks its pairs and gives both groups of the pair a flag', () => {
    const r = readRun(join(import.meta.dirname, 'fixtures/discovery-run-2'));
    expect(r.stops).toEqual([]);
    expect(r.run.supersedes).toBe('FIXTURE-DR-1');
    const d = dupOf(r)!;
    expect(d.get('G4-FRC-C1|micro_concept|G6')).toEqual([{ group_id: 'G3', concept_id: 'G4-FRC-C702', reason: expect.any(String), suggested_owner: 'G4-FRC-C702' }]);
    expect(d.get('G4-FRC-C702|micro_concept|G3')).toEqual([{ group_id: 'G6', concept_id: 'G4-FRC-C1', reason: expect.any(String), suggested_owner: 'G4-FRC-C702' }]);
    expect([...d.values()].filter((x) => x.length === 0)).toHaveLength(9);
    const bad = { ...r.dupcheck!, pairs: [{ kind: 'speed_trap' as const, a: { concept_id: 'G4-FRC-C1', group_id: 'T1' }, b: { concept_id: 'G4-FRC-C702', group_id: 'T1' }, reason: 'x', suggested_owner: 'G4-FRC-C9' }] };
    expect(dupChecks(bad, r.merges)).toEqual(['pair 1 (G4-FRC-C1 T1 / G4-FRC-C702 T1): G4-FRC-C702 T1 is not a speed-trap group of this run',
      'pair 1 (G4-FRC-C1 T1 / G4-FRC-C702 T1): suggested_owner G4-FRC-C9 is neither concept']);
    expect(dupOf(readRun(join(import.meta.dirname, 'fixtures/discovery-run')))).toBeNull();   // the step-5 run had no duplicate check
  });
});
