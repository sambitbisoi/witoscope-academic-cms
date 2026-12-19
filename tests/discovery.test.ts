// Micro-concepts build step 5: the pure helpers of the Discovery screen (web/src/discoveryLogic.ts), its route, and the
// loader's file checks on the fixture run (scripts/lib/discovery.ts, no database). Step 6 design v1.5: compact samples,
// name and type from the merge (fixture run 2 is a v1.5 run).
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { discHash, dupFlags, dupText, editsOf, examplesOf, groupMatches, questionOptions, linkText, namedByMerge, NO_DISC_FILTERS, outcomeText, over12, parseDiscRoute, sampleOptions, samplesOf, sortGroups, visibleRuns,
  type DiscConcept, type DiscGroup, type DiscItem, type DiscRun } from '../web/src/discoveryLogic.ts';
import { parseRoute } from '../web/src/logic.ts';
import { classRange, droppedItemKeys, dupChecks, dupOf, groupChosen, mergeChecks, questionShape, readQuestions, readRun, type MergeFile } from '../scripts/lib/discovery.ts';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';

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

describe('step 6 v1.5: compact samples and the name and type from the merge', () => {
  const FIX2 = join(import.meta.dirname, 'fixtures/discovery-run-2');
  it('the v1.5 run passes: the models wrote no name or type; the merge did, and it is read from the merge', () => {
    const r = readRun(FIX2);
    expect(r.stops).toEqual([]);
    const items = r.answers.claude!.concepts.flatMap((c) => c.micro_concepts);
    expect(items.every((i) => !('name' in i) && !('type' in i) && typeof i.is_base_skill === 'boolean')).toBe(true);
    const m = r.merges.find((x) => x.concept_id === 'G4-FRC-C1')!;
    const g1 = m.groups[1]!;
    expect(groupChosen(g1)).toMatchObject({ name: 'Adds the same number to both terms', type: 'misconception', statement: expect.stringContaining('never add') });
    // chosen without name/type: taken from the group's own (merge) fields
    const bare = { ...g1, chosen: { ...g1.chosen, name: undefined, type: undefined } };
    expect(groupChosen(bare)).toMatchObject({ name: 'Adds the same number to both terms', type: 'misconception' });
  });
  it('the loader checks the merge names and types: missing or long name, bad type, two base skills; a rewritten statement still fails', () => {
    const r = readRun(FIX2);
    const m = structuredClone(r.merges.find((x) => x.concept_id === 'G4-FRC-C1')!) as MergeFile;
    const [, g2, g3, g4, g5] = m.groups as [MergeFile['groups'][number], ...MergeFile['groups'][number][]];
    g2!.chosen = { ...g2!.chosen, name: '' };
    delete g2!.name;
    g3!.chosen = { ...g3!.chosen, name: 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen' };
    g4!.chosen = { ...g4!.chosen, type: 'trick' };
    g5!.chosen = { ...g5!.chosen, type: 'base_skill', statement: 'Rewritten by the merge.' };
    const out = mergeChecks(m, r.answers).join('\n');
    for (const want of ['group G2: no name', 'group G3: name has 17 words (more than 16)', 'group G4: unknown type "trick"', '2 base_skill groups (exactly one is required)',
      'group G5: chosen statement is not copied from a grouped item']) expect(out).toContain(want);
    expect(out).not.toContain('chosen name is not copied');                      // the name is the merge's own, never compared with items
  });
  it('compact sample options: letters, the correct one marked, the tag of each wrong option; the old format still reads', () => {
    expect(sampleOptions({ stem: 'Which equals 2/3?', options: { B: '4/5', A: '4/6', C: '3/4', D: '2/6' }, correct: 'A', wrong_tags: { B: 'adds 2 to both', C: 'adds 1', D: 'bottom only' } }))
      .toEqual([{ letter: 'A', text: '4/6', correct: true, tag: null }, { letter: 'B', text: '4/5', correct: false, tag: 'adds 2 to both' },
        { letter: 'C', text: '3/4', correct: false, tag: 'adds 1' }, { letter: 'D', text: '2/6', correct: false, tag: 'bottom only' }]);
    expect(sampleOptions({ options: ['A) 6/8', 'B) 4/5'], correct: 'A', wrong_answers: [{ value: '4/5', from_failure: 'adds 1' }] }))
      .toEqual([{ letter: 'A', text: '6/8', correct: true, tag: null }, { letter: 'B', text: '4/5', correct: false, tag: 'adds 1' }]);
    expect(sampleOptions(null)).toEqual([]);
  });
  it('the "named by the merge" marker shows only when no item of the group has a name or type', () => {
    const it2 = (id: number, payload: Record<string, unknown>): DiscItem => ({ item_id: id, concept_id: 'C1', model: 'claude', kind: 'micro_concept', idx: 0, payload, flags: [] });
    expect(namedByMerge(g({ item_ids: [1, 2] }), [it2(1, { statement: 's', is_base_skill: false }), it2(2, { statement: 't' })])).toBe(true);
    expect(namedByMerge(g({ item_ids: [1] }), [it2(1, { name: 'n', type: 'slip', statement: 's' })])).toBe(false);
    expect(namedByMerge(g({ item_ids: [] }), [])).toBe(false);
  });
});

describe('step 6 v1.6 / merge v4: examples, "use", the written question', () => {
  const FIX3 = join(import.meta.dirname, 'fixtures/discovery-run-3');
  it('the v1.6 run passes: items carry statement and example (no sample, no failure); chosen is copied from the "use" item', () => {
    const r = readRun(FIX3);
    expect(r.stops).toEqual([]);
    const items = r.answers.claude!.concepts.flatMap((c) => c.micro_concepts);
    expect(items.every((i) => typeof i.example === 'string' && !('sample' in i) && !('failure' in i) && !('name' in i))).toBe(true);
    const g2 = r.merges.find((x) => x.concept_id === 'G4-FRC-C1')!.groups[1]!;
    expect(g2.use).toEqual({ list: 'B', index: 1 });
    const b1 = r.answers.gemini!.concepts.find((c) => c.concept_id === 'G4-FRC-C1')!.micro_concepts[1]!;
    for (const k of ['statement', 'example', 'ceiling', 'ceiling_reason', 'needs_picture']) expect(g2.chosen[k]).toEqual(b1[k]);
  });
  it('merge v4 checks: "use" outside the group, text not from the "use" item (even if another grouped item has it) are stopped', () => {
    const r = readRun(FIX3);
    const m = structuredClone(r.merges.find((x) => x.concept_id === 'G4-FRC-C1')!) as MergeFile;
    const a1 = r.answers.claude!.concepts.find((c) => c.concept_id === 'G4-FRC-C1')!.micro_concepts[1]!;
    m.groups[1]!.chosen = { ...m.groups[1]!.chosen, example: a1.example };         // A1 is in the group, but "use" is B1
    m.groups[2]!.use = { list: 'B', index: 0 };                                     // G3 holds only A2
    const out = mergeChecks(m, r.answers).join('\n');
    expect(out).toContain('group G2: chosen example is not copied from the "use" item B1');
    expect(out).toContain('group G3: "use" B0 is not one of the group\'s items');
  });
  it('set-aside merge files (*.superseded-*.json, *.failed-*.json) are not read', () => {
    const d = mkdtempSync(join(tmpdir(), 'r3-'));
    cpSync(FIX3, d, { recursive: true });
    writeFileSync(join(d, 'merge/G4-FRC-C1.failed-2026-12-17T105642.json'), JSON.stringify({ concept_id: 'G4-FRC-C1', groups: [], trap_groups: [], checks: { ok: false, failures: ['old'] } }));
    expect(readRun(d).stops).toEqual([]);
  });
  it('two base-skill groups stop the load unless run.json allows them for that concept; zero always stops', () => {
    const r = readRun(FIX3);
    const m = structuredClone(r.merges.find((x) => x.concept_id === 'G4-FRC-C1')!) as MergeFile;
    m.groups[2]!.chosen = { ...m.groups[2]!.chosen, type: 'base_skill' };
    expect(mergeChecks(m, r.answers).join()).toContain('2 base_skill groups');
    expect(mergeChecks(m, r.answers, { multiBaseOk: true }).join()).not.toContain('base_skill groups');
    for (const g of m.groups) if (g.chosen.type === 'base_skill') g.chosen = { ...g.chosen, type: 'hidden_rule' };
    expect(mergeChecks(m, r.answers, { multiBaseOk: true }).join()).toContain('0 base_skill groups');
  });
  it('examples side by side, Claude first, the kept one marked; questions: options with the correct one and the wrong tags', () => {
    const it3 = (id: number, model: 'claude' | 'gemini', idx: number, example: string): DiscItem => ({ item_id: id, concept_id: 'C1', model, kind: 'micro_concept', idx,
      payload: { statement: 's', example, needs_picture: model === 'gemini' }, flags: model === 'claude' ? ['arithmetic: x'] : [] });
    const grp = g({ items: [{ list: 'B', model: 'gemini', index: 1, item_id: 2 }, { list: 'A', model: 'claude', index: 1, item_id: 1 }], item_ids: [2, 1],
      chosen: { name: 'n', statement: 's', type: 'misconception', example: 'G ex', from: 'B', use_index: 1 } });
    expect(examplesOf(grp, [it3(1, 'claude', 1, 'C ex'), it3(2, 'gemini', 1, 'G ex')])).toEqual([
      { model: 'claude', idx: 1, example: 'C ex', needs_picture: false, flags: ['arithmetic: x'], used: false },
      { model: 'gemini', idx: 1, example: 'G ex', needs_picture: true, flags: [], used: true }]);
    expect(examplesOf(g({ item_ids: [1], items: [{ list: 'A', model: 'claude', index: 0, item_id: 1 }] }), [{ ...it3(1, 'claude', 0, 'x'), payload: { sample: {} } }])).toEqual([]);   // v1.5 items: none
    expect(questionOptions({ stem: 'q', options: { A: '1', B: '2', C: '3', D: '4' }, correct: 'C', wrong_tags: { A: 'a', B: 'b', D: 'd' } }).map((o) => [o.letter, o.correct, o.tag]))
      .toEqual([['A', false, 'a'], ['B', false, 'b'], ['C', true, null], ['D', false, 'd']]);
    expect(questionOptions(null)).toEqual([]);
  });
  it('question file checks: shape (four options, distinct, a correct letter, a tag on each wrong option), run id, duplicates', () => {
    const good = { stem: 'Which is equal to 1/2?', options: { A: '2/4', B: '2/3', C: '1/3', D: '3/4' }, correct: 'A', wrong_tags: { B: 'adds 1 to both', C: 'top only', D: 'swaps' } };
    expect(questionShape(good)).toEqual([]);
    expect(questionShape({ ...good, options: { ...good.options, D: '2/4' } })).toEqual(['two options are the same']);
    expect(questionShape({ ...good, correct: 'E' })[0]).toContain('correct must be a letter');
    expect(questionShape({ ...good, wrong_tags: { B: 'x' } })).toEqual(['no tag for wrong option(s) C, D']);
    expect(questionShape([])).toEqual(['not an object']);
    const d = mkdtempSync(join(tmpdir(), 'q-'));
    const f = join(d, 'questions.json');
    const row = { group_pk: 5, group_id: 'G2', concept_id: 'C1', question: good, flags: [] };
    writeFileSync(f, JSON.stringify({ run_id: 'R1', status: 'ok', prompt: { version: 'v1', sha256: 'x' }, model: 'm', questions: [row, row] }));
    expect(readQuestions(f, 'R2').stops.join('\n')).toMatch(/run_id R1 is not R2[\s\S]*appears twice/);
  });
});

// ---------------------------------------------------------------- step 8 (0075): merged record, question, edits, filters, bulk
import { bulkPlan, currentQuestion, currentText, editsFrom, highExisting, problemOf, questionProblems } from '../web/src/discoveryLogic.ts';
import { EXAMPLE_HARD_MAX, flagsOf, readRecords, recordFlags, recordShape, storedObjects, type RecordRow, type RecordsFile } from '../scripts/lib/discovery-records.ts';
describe('step 8: the merged record and question on the card', () => {
  const Q = { stem: 'Which is equal to 2/5?', options: { A: '4/10', B: '4/7', C: '3/6', D: '2/10' }, correct: 'A', wrong_tags: { B: 'adds 2', C: 'adds 1', D: 'top only' } };
  it('0077: the record v2 title (final.name) is the name; the type never comes from the record', () => {
    const x = g({ chosen: { name: 'merge name', type: 'misconception' }, final: { name: 'When you add fractions, add the tops only.', type: 'base_skill' } as never });
    expect([currentText(x, 'name'), currentText(x, 'type')]).toEqual(['When you add fractions, add the tops only.', 'misconception']);
    expect(currentText({ ...x, review_edits: { name: 'my title' } }, 'name')).toBe('my title');
  });
  it('shows Sambit\'s edit, else the merged record, else the merge text; a v1 record has no name, so the merge name shows', () => {
    const x = g({ chosen: { name: 'merge name', statement: 'merge statement', example: 'merge example', type: 'misconception' },
      final: { statement: 'merged statement', example: '' }, question: Q });
    expect([currentText(x, 'statement'), currentText(x, 'example'), currentText(x, 'name')]).toEqual(['merged statement', 'merge example', 'merge name']);
    const y = { ...x, review_edits: { statement: 'my statement', question: { ...Q, stem: 'mine?' } } };
    expect(currentText(y, 'statement')).toBe('my statement');
    expect(currentQuestion(y)!.stem).toBe('mine?');
    expect(currentQuestion(x)!.stem).toBe('Which is equal to 2/5?');
  });
  it('edits: only what differs from the current text; the question compared as a whole', () => {
    const x = g({ chosen: { name: 'n', statement: 's', type: 'misconception' }, final: { statement: 'merged', example: 'e' }, question: Q });
    expect(editsFrom(x, { name: 'n', statement: 'merged ', example: 'e' }, Q)).toEqual({});
    expect(editsFrom(x, { name: 'n2', statement: 'merged', example: 'e' }, { ...Q, correct: 'A' })).toEqual({ name: 'n2' });
    const e = editsFrom(x, { statement: 'merged' }, { ...Q, stem: ' new? ' });
    expect(e.question).toMatchObject({ stem: 'new?', correct: 'A', wrong_tags: { B: 'adds 2', C: 'adds 1', D: 'top only' } });
    expect(questionProblems({ ...Q, options: { ...Q.options, D: '4/10' } })).toEqual(['four different options']);
    expect(questionProblems({ ...Q, correct: 'B' })).toEqual(['a tag on each wrong option']);
  });
  it('filters "No merged record yet" and "Has problem or note"', () => {
    const a = g({ group_id: 'G1', final: null });
    const b = g({ group_id: 'G2', final: { statement: 's', note: 'items disagree' } });
    const c = g({ group_id: 'G3', final: { statement: 's' }, question: { ...Q, problem: 'the example says 3/6' } });
    const d = g({ group_id: 'G4', final: { statement: 's', note: '', problem: '' } });
    const run = (f: Partial<typeof NO_DISC_FILTERS>) => [a, b, c, d].filter((x) => groupMatches(x, { ...NO_DISC_FILTERS, ...f })).map((x) => x.group_id);
    expect(run({ noRecord: true })).toEqual(['G1']);
    expect(run({ problem: true })).toEqual(['G2', 'G3']);
    expect(problemOf(c)).toEqual(['Problem: the example says 3/6']);
  });
  it('a high existing match makes Accept as existing the main action; medium does not', () => {
    expect(highExisting(g({ existing_match_micro_id: 'MCR-1', existing_match: { confidence: 'high' } }))).toBe(true);
    expect(highExisting(g({ existing_match_micro_id: 'MCR-1', existing_match: { confidence: 'medium' } }))).toBe(false);
    expect(highExisting(g({ kind: 'speed_trap', existing_match_micro_id: null }))).toBe(false);
  });
  it('rejected after accept says which row was retired', () => {
    expect(outcomeText(g({ status: 'rejected', note: 'dup', result_micro_id: 'MCR-0300' }))).toBe('Rejected: dup · MCR-0300 retired');
    expect(outcomeText(g({ status: 'rejected', result_micro_id: null }))).toBe('Rejected');
  });
  it('bulk: high matches as existing, the rest as new; skips duplicates, medium matches, possible matches, notes, problems and a concept with two base skills', () => {
    const fin = { statement: 's', note: '', problem: '' };
    const hi = g({ group_pk: 1, group_id: 'G1', existing_match_micro_id: 'MCR-1', existing_match: { confidence: 'high' }, final: fin });
    const med = g({ group_pk: 2, group_id: 'G2', existing_match_micro_id: 'MCR-2', existing_match: { confidence: 'medium' }, final: fin });
    const plain = g({ group_pk: 3, group_id: 'G3', final: fin });
    const dup = g({ group_pk: 4, group_id: 'G4', dup_of: [{ group_pk: 9, group_id: 'G1', concept_id: 'C2', reason: 'r', suggested_owner: 'C2' }], final: fin });
    const poss = g({ group_pk: 5, group_id: 'G5', possible_match: [{ group_id: 'G3' }], final: fin });
    const note = g({ group_pk: 6, group_id: 'G6', final: { ...fin, note: 'disagree' } });
    const prob = g({ group_pk: 7, group_id: 'G7', final: { ...fin, problem: 'wrong answer' } });
    const done = g({ group_pk: 8, group_id: 'G8', status: 'accepted', final: fin });
    const p = bulkPlan([hi, med, plain, dup, poss, note, prob, done], [hi, med, plain, dup, poss, note, prob, done]);
    expect(p.asExisting.map((x) => x.group_id)).toEqual(['G1']);
    expect(p.asNew.map((x) => x.group_id)).toEqual(['G3']);
    expect(Object.fromEntries(p.skipped.map((s) => [s.g.group_id, s.why]))).toEqual({ G2: ['medium existing match (MCR-2)'], G4: ['possible duplicate'],
      G5: ['possible match'], G6: ['record note'], G7: ['problem'] });
    const b1 = g({ group_pk: 11, group_id: 'G1', chosen: { type: 'base_skill' }, final: fin });
    const b2 = g({ group_pk: 12, group_id: 'G2', chosen: { type: 'base_skill' }, final: fin });
    const other = g({ group_pk: 13, group_id: 'G3', final: fin });
    const q = bulkPlan([b1, b2, other], [b1, b2, other]);
    expect(q.skipped.map((s) => [s.g.group_id, s.why])).toEqual([['G1', ['the concept has two base-skill groups']], ['G2', ['the concept has two base-skill groups']]]);
    expect(q.asNew.map((x) => x.group_id)).toEqual(['G3']);
    // one base skill rejected: the other is no longer skipped
    expect(bulkPlan([b1], [b1, { ...b2, status: 'rejected' }, other]).asNew.map((x) => x.group_id)).toEqual(['G1']);
  });
});

describe('step 8: the records file checks (no database)', () => {
  const Q = { stem: 's?', options: { A: '1', B: '2', C: '3', D: '4' }, correct: 'C', wrong_tags: { A: 'a', B: 'b', D: 'd' } };
  const row = (o: Partial<RecordRow>): RecordRow => ({ group_pk: 1, group_id: 'G1', concept_id: 'C1', kind: 'micro_concept', final: { statement: 'Know how.', example: 'e' }, question: Q, ...o });
  it('a statement over 30 words, an example over 80, a trap without quick_check or rule, a bad question', () => {
    expect(recordShape(row({}))).toEqual([]);
    expect(recordShape(row({ final: { statement: Array(31).fill('w').join(' '), example: Array(81).fill('w').join(' ') } })))
      .toEqual(['statement has 31 words (max 30)', 'example has 81 words (max 80)']);
    expect(recordShape(row({ kind: 'speed_trap', final: { scenario: 's', quick_way: 'q' } }))).toEqual(['no rule', 'question has no quick_check']);
    expect(recordShape(row({ question: { ...Q, correct: 'E' } }))).toEqual(['question: correct must be a letter A to D (got "E")']);
  });
  it('step 10: v2 limits (title 24, statement 60; trap scenario 35, rule 40; examples: see 19 Dec); v1 limits unchanged', () => {
    const w = (n: number) => Array(n).fill('w').join(' ');
    expect(recordShape(row({ final: { statement: w(31), example: 'e' } }), 'v2')).toEqual(['no name (title)']);
    expect(recordShape(row({ final: { name: w(24), statement: w(60), example: w(100) } }), 'v2')).toEqual([]);
    expect(recordShape(row({ final: { name: w(25), statement: w(61), example: w(201) } }), 'v2'))
      .toEqual(['name has 25 words (max 24)', 'statement has 61 words (max 60)', 'example has 201 words (max 200)']);
    expect(recordShape(row({ final: { name: w(25), statement: w(31), example: 'e' } }), 'v1')).toEqual(['statement has 31 words (max 30)']);
    const T = { ...Q, quick_check: 'k' };
    expect(recordShape(row({ kind: 'speed_trap', final: { scenario: w(35), quick_way: 'q', rule: w(40), example: w(100) }, question: T }), 'v2')).toEqual([]);
    expect(recordShape(row({ kind: 'speed_trap', final: { scenario: w(36), quick_way: 'q', rule: w(41), example: w(201) }, question: T }), 'v2'))
      .toEqual(['scenario has 36 words (max 35)', 'rule has 41 words (max 40)', 'example has 201 words (max 200)']);
    expect(recordShape(row({ kind: 'speed_trap', final: { scenario: w(36), quick_way: 'q', rule: w(41), example: w(111) }, question: T }), 'v1')).toEqual([]);
  });
  it('19 Dec: examples of both kinds, 100 normal, 101 and 200 load with the flag "long example (N words)", 201 stops; v1 unchanged', () => {
    const w = (n: number) => Array(n).fill('w').join(' ');
    const T = { ...Q, quick_check: 'k' };
    const mk = (kind: RecordRow['kind'], n: number, flags?: string[]) => (kind === 'micro_concept'
      ? row({ final: { name: 'Title', statement: 'Know how.', example: w(n) }, flags })
      : row({ kind, final: { scenario: 's', quick_way: 'q', rule: 'r', example: w(n) }, question: T, flags }));
    const d = { prompts: { record: { version: 'v2.1', sha256: 'x' }, trap: { version: 'v2', sha256: 'y' } }, model: 'm', at: '2026-12-19T00:00:00Z' } as unknown as RecordsFile;
    expect(EXAMPLE_HARD_MAX).toBe(200);
    for (const kind of ['micro_concept', 'speed_trap'] as const) {
      const v = kind === 'micro_concept' ? 'v2.1' : 'v2';
      expect([100, 101, 200, 201].map((n) => recordShape(mk(kind, n), v))).toEqual([[], [], [], ['example has 201 words (max 200)']]);
      expect([100, 101, 200, 201].map((n) => recordFlags(mk(kind, n), v))).toEqual([[], ['long example (101 words)'], ['long example (200 words)'], []]);
      // stored with the record and the question, like the other script flags; a flag the file already has is kept once
      const s = storedObjects(mk(kind, 157, ['long example (157 words)', 'tag on option(s) B is longer than 8 words']), d);
      expect(s.final.flags).toEqual(['long example (157 words)', 'tag on option(s) B is longer than 8 words']);
      expect(s.question.flags).toEqual(s.final.flags);
      expect(flagsOf(mk(kind, 120), d)).toEqual(['long example (120 words)']);
      expect(storedObjects(mk(kind, 100, ['x']), d).final.flags).toEqual(['x']);
    }
    // v1 records: limits and flags as before
    expect(recordShape(mk('micro_concept', 81), 'v1')).toEqual(['example has 81 words (max 80)']);
    expect(recordFlags(mk('micro_concept', 150), 'v1')).toEqual([]);
    expect(recordShape(mk('speed_trap', 500), 'v1')).toEqual([]);
    expect(recordFlags(mk('speed_trap', 150), 'v1')).toEqual([]);
  });
  it('19 Dec: the file parser loads a 101-200-word example with a warning, stops a 201-word one', () => {
    const w = (n: number) => Array(n).fill('w').join(' ');
    const dir = mkdtempSync(join(tmpdir(), 'rec-'));
    const f = join(dir, 'records.json');
    writeFileSync(f, JSON.stringify({ run_id: 'R1', status: 'ok', prompts: { record: { version: 'v2.1', sha256: 'x' }, trap: { version: 'v2', sha256: 'y' } }, model: 'm', records: [
      row({ group_pk: 1, final: { name: 'T', statement: 'S.', example: w(113) } }),
      row({ group_pk: 2, kind: 'speed_trap', final: { scenario: 's', quick_way: 'q', rule: 'r', example: w(105) }, question: { ...Q, quick_check: 'k' } }),
      row({ group_pk: 3, group_id: 'G3', final: { name: 'T', statement: 'S.', example: w(201) } })] }));
    const r = readRecords(f, 'R1');
    expect(r.stops).toEqual(['C1/G3 (group 3): example has 201 words (max 200)']);
    expect(r.warnings).toEqual(['C1/G1 (group 1): long example (113 words) (loads with this flag)', 'C1/G1 (group 2): long example (105 words) (loads with this flag)']);
  });
  it('the file: run id, prompts, duplicates', () => {
    const d = mkdtempSync(join(tmpdir(), 'rec-'));
    const f = join(d, 'records.json');
    writeFileSync(f, JSON.stringify({ run_id: 'R1', status: 'partial', prompts: { record: { version: 'v1', sha256: 'x' } }, model: 'm', records: [row({}), row({}), row({ group_pk: 2, kind: 'speed_trap', final: { scenario: 's', quick_way: 'q', rule: 'r' }, question: { ...Q, quick_check: 'k' } })] }));
    const r = readRecords(f, 'R2');
    expect(r.stops).toEqual(['run_id R1 is not R2', 'no trap prompt version / sha256', 'C1/G1 (group 1): appears twice'].map((x) => (x.startsWith('C1') ? x : `${f}: ${x}`)));
    expect(r.warnings[0]).toContain('status partial');
  });
});

import { exampleParts, titleFromRecord } from '../web/src/discoveryLogic.ts';
describe('step 10 UI: the example in four lines and the title from the record', () => {
  it('splits a record v2 example into Question, Answer, Right way, Common wrong way', () => {
    const p = exampleParts('Question: A hall has 640 seats and 85% are filled. How many? Answer: 85 × 640 ÷ 100 = 544 seats. Right way: Find 85% of the total. Common wrong way: subtracts 85 from 640, which gives 555, because "per cent" sounds like "take away".');
    expect(p!.map((x) => x.label)).toEqual(['Question', 'Answer', 'Right way', 'Common wrong way']);
    expect(p![1]!.text).toBe('85 × 640 ÷ 100 = 544 seats.');
    expect(p![3]!.text).toMatch(/^subtracts 85 from 640/);
  });
  it('takes the base-skill shape (Watch for) as the fourth line', () => {
    expect(exampleParts('Question: q. Answer: a. Right way: r. Watch for: w.')!.map((x) => x.label)).toEqual(['Question', 'Answer', 'Right way', 'Watch for']);
  });
  it('falls back to one paragraph for any other shape', () => {
    for (const t of ['3/4 + 1/4 = 1, not 4/8.', 'Question: q. Answer: a.', 'Answer: a. Question: q. Right way: r. Common wrong way: w.', 'Question: q. Answer: a. Right way: r. Common wrong way: ', ''])
      expect(exampleParts(t)).toBeNull();
  });
  it('the title comes from the record unless Sambit edited it', () => {
    expect(titleFromRecord({ final: { name: 'When you find a per cent increase, divide by the old price.' } as never, review_edits: null })).toBe(true);
    expect(titleFromRecord({ final: { name: 'T' } as never, review_edits: { name: 'Mine' } })).toBe(false);
    expect(titleFromRecord({ final: { statement: 's' } as never, review_edits: null })).toBe(false);
    expect(titleFromRecord({ final: null, review_edits: null })).toBe(false);
  });
});

describe('merge v5 (Sambit 18 Dec 2026): dropped groups in merge-dropped.json', () => {
  const FIX3 = join(import.meta.dirname, 'fixtures/discovery-run-3');
  const C = 'G4-FRC-C1';
  /** A copy of fixture run 3 where the merge dropped G5 (claude_only, A3) of G4-FRC-C1, covered by G1. */
  const withDrop = (edit?: (d: { run_id: string; dropped: unknown[] }) => void, keepInGroups = false) => {
    const d = mkdtempSync(join(tmpdir(), 'v5-'));
    cpSync(FIX3, d, { recursive: true });
    const mp = join(d, `merge/${C}.json`);
    const m = JSON.parse(readFileSync(mp, 'utf8')) as MergeFile;
    if (!keepInGroups) m.groups = m.groups.filter((g) => g.group_id !== 'G5');
    writeFileSync(mp, JSON.stringify(m));
    const run = JSON.parse(readFileSync(join(d, 'run.json'), 'utf8')) as { run_id: string };
    const f = { run_id: run.run_id, dropped: [{ concept_id: C, group_id: 'D5', source: 'claude_only', items: [{ list: 'A', index: 3 }], covered_by: 'G1', reason: 'covered by the base skill' }] };
    edit?.(f);
    writeFileSync(join(d, 'merge-dropped.json'), JSON.stringify(f));
    return d;
  };
  it('a run with merge-dropped.json passes; the dropped item counts as placed; a warning gives the count', () => {
    const r = readRun(withDrop());
    expect(r.stops).toEqual([]);
    expect(r.dropped).toHaveLength(1);
    expect(r.warnings).toContain('merge-dropped.json: 1 group(s) dropped by merge v5 (their items are not loaded)');
    expect([...droppedItemKeys(r.dropped)]).toEqual([`${C}|claude|micro_concept|3`]);
  });
  it('without merge-dropped.json the item is still "in no group (dropped)"', () => {
    const d = withDrop();
    writeFileSync(join(d, 'merge-dropped.json'), JSON.stringify({ run_id: 'X', dropped: [] }));
    const out = readRun(d).stops.join('\n');
    expect(out).toContain('micro-concept A3 is in no group (dropped)');
    expect(out).toContain('merge-dropped.json: run_id X is not');
  });
  it('an item both kept and dropped, an invented item, an id also kept, a concept outside the scope are stopped', () => {
    expect(readRun(withDrop(undefined, true)).stops.join('\n')).toContain('item A3 is in dropped D5 and G5');
    expect(readRun(withDrop((f) => { (f.dropped[0] as { items: unknown[] }).items = [{ list: 'A', index: 9 }]; })).stops.join('\n'))
      .toContain('dropped D5: item A9 does not exist (invented)');
    expect(readRun(withDrop((f) => { (f.dropped[0] as { group_id: string }).group_id = 'G1'; })).stops.join('\n')).toContain('dropped G1: the same id is also a kept group');
    expect(readRun(withDrop((f) => { f.dropped.push({ concept_id: 'NOPE', group_id: 'D1', items: [{ list: 'A', index: 0 }] }); })).stops.join('\n'))
      .toContain('merge-dropped.json: NOPE D1 is not in the run\'s scope');
  });
});
