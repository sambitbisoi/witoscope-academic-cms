// Micro-concepts build step 5: the pure helpers of the Discovery screen (web/src/discoveryLogic.ts), its route, and the
// loader's file checks on the fixture run (scripts/lib/discovery.ts, no database).
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { discHash, editsOf, groupMatches, linkText, NO_DISC_FILTERS, outcomeText, over12, parseDiscRoute, samplesOf, sortGroups, type DiscConcept, type DiscGroup, type DiscItem } from '../web/src/discoveryLogic.ts';
import { parseRoute } from '../web/src/logic.ts';
import { classRange, readRun } from '../scripts/lib/discovery.ts';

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
