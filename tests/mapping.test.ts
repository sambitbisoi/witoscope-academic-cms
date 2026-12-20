// Question → micro-concept mapping (0081): the loader's plan, with the made-up fixture tests/fixtures/mapping-run.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildPlan, dryRun, modelId, modelIdAction, readModelName, type DryWorld, fileProblems, groupOf, linkState, normDecision, normMove, type PlanLink, readInput, reasonKey,
  type TargetRow, textHash } from '../scripts/lib/mapping.ts';

const FIX = join(import.meta.dirname, 'fixtures/mapping-run');
const inp = () => readInput(FIX, 'claude');

describe('values from the files', () => {
  it('normalises decisions and move kinds', () => {
    expect(normDecision('own concept')).toBe('own_concept');
    expect(normDecision('proposed new')).toBe('new_skill');
    expect(normDecision('no answer')).toBe('low_confidence');
    expect(() => normDecision('maybe')).toThrow(/unknown decision/);
    expect(normMove('to existing secondary concept')).toEqual({ move_kind: 'existing_secondary_concept', via_dedupe: false });
    expect(normMove('within the group via dedupe')).toEqual({ move_kind: 'within_group', via_dedupe: true });
    expect(normMove('to another group (found by the all-library check) via dedupe')).toEqual({ move_kind: 'another_group', via_dedupe: true });
    expect(normMove(null)).toEqual({ move_kind: null, via_dedupe: false });
    expect(groupOf('G15')).toBe(15);
    expect(groupOf('x')).toBeNull();
  });
  it('hashes name + newline + statement, first 16 hex (as the library snapshot)', () => {
    expect(textHash('a', 'b')).toMatch(/^[0-9a-f]{16}$/);
    expect(textHash('a', 'b')).not.toBe(textHash('a\nb', ''));
    const lib = inp();
    expect(lib.librarySnapshot.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('file checks', () => {
  it('the fixture passes', () => { expect(fileProblems(inp())).toEqual([]); });
  it('the model id comes from the run files only; the fixture has none, so it is empty', () => { expect(inp().modelName).toBeNull(); });
  it('reads a model id from runs/<model>-G<n>/meta.json; the bare family name or two different ids give none', () => {
    const d = mkdtempSync(join(tmpdir(), 'map-model-'));
    try {
      mkdirSync(join(d, 'runs/claude-G1'), { recursive: true }); mkdirSync(join(d, 'runs/claude-G2'), { recursive: true });
      writeFileSync(join(d, 'runs/claude-G1/meta.json'), JSON.stringify({ model: 'claude' }));
      expect(readModelName(d, 'claude')).toBeNull();
      writeFileSync(join(d, 'runs/claude-G2/meta.json'), JSON.stringify({ model: 'claude', model_id: 'claude-sonnet-5-5' }));
      expect(readModelName(d, 'claude')).toBe('claude-sonnet-5-5');
      writeFileSync(join(d, 'runs/driver-claude.json'), JSON.stringify({ model_name: 'claude-opus-5-5' }));
      expect(readModelName(d, 'claude')).toBeNull();
    } finally { rmSync(d, { recursive: true, force: true }); }
  });
  it('stops on two primaries, a missing proposal, disagreeing records and a foreign run id', () => {
    const i = inp();
    i.links.links.push({ ...i.links.links[0]!, role: 'primary' });
    i.links.links.push({ ...i.links.links[6]!, proposal_id: 'NOPE' });
    i.links.links.push({ ...i.links.links[1]!, confidence: 'low' });
    i.low.push({ ...i.low[0]!, run_id: 'MAP-2099-01-01-other' });
    const p = fileProblems(i);
    expect(p.join('\n')).toMatch(/FQ001: 2 primaries/);
    expect(p.join('\n')).toMatch(/proposal NOPE is not in the file/);
    expect(p.join('\n')).toMatch(/FQ001: records disagree on confidence/);
    expect(p.join('\n')).toMatch(/run ids in the files/);
  });
});

describe('the plan', () => {
  it('one mapping per question, primary first, positions 1.. for secondaries, low confidence with tentative links and no links', () => {
    const { questions, proposals } = buildPlan(inp());
    expect(questions.map((q) => q.question_id)).toEqual(['FQ001', 'FQ002', 'FQ003', 'FQ004', 'FQ005']);
    const q1 = questions[0]!;
    expect(q1).toMatchObject({ decision: 'own_concept', batch_group: 7, confidence: 'high', flags: [] });
    expect(q1.links.map((l) => [l.role, l.position, l.association, l.target_kind])).toEqual([
      ['primary', 0, 'high', 'discovery_group'], ['secondary', 1, 'medium', 'discovery_group'], ['secondary', 2, 'low', 'micro']]);
    expect(q1.links[0]).toMatchObject({ group_pk: 1001, key: 'FX-C1/G1', target_batch_group: 7 });
    expect(q1.links[2]).toMatchObject({ micro_id: 'MCR-9901', group_pk: null });
    const q5 = questions[4]!;
    expect(q5).toMatchObject({ decision: 'low_confidence', links: [], tentative: { primary: 'FX-C1/G1', secondary: [{ key: 'FX-C1/G2', association: 'medium' }] } });
    expect(proposals.map((p) => p.proposal_id)).toEqual(['G7-P01']);
  });
  it('a target listed twice keeps the first link and flags the question', () => {
    const q2 = buildPlan(inp()).questions[1]!;
    expect(q2).toMatchObject({ decision: 'moved', move_kind: 'within_group', via_dedupe: true });
    expect(q2.links.map((l) => [l.role, l.key, l.position])).toEqual([['primary', 'FX-C1/G2', 0], ['secondary', 'FX-C1/G1', 1]]);
    expect(q2.flags).toEqual(['duplicate_target_dropped: FX-C1/G2 (secondary, low)']);
  });
  it('a proposal link carries the hash of the proposal text (title + statement)', () => {
    const l = buildPlan(inp()).questions[2]!.links[0]!;
    expect(l).toMatchObject({ target_kind: 'proposal', proposal_id: 'G7-P01', key: null, key_hash: textHash('Made-up proposal', 'A made-up statement.') });
  });
  it('--group keeps only the questions whose own concept is in that batch group', () => {
    expect(buildPlan(inp(), { group: 8 }).questions.map((q) => q.question_id)).toEqual(['FQ004']);
    expect(buildPlan(inp(), { group: 8 }).proposals).toEqual([]);
    expect(buildPlan(inp(), { group: 7 }).questions).toHaveLength(4);
  });
});

// ---------------------------------------------------------------- link state (mirror of cms.cms_mapping_link_state)
const T = (o: Partial<TargetRow>): TargetRow => ({ target_kind: 'discovery_group', key: 'FX-C1/G1', group_pk: 1001, status: 'pending', micro_id: null, text_hash: 'h1', run_superseded: false, ...o });
function world(o: { groups?: TargetRow[]; micros?: TargetRow[]; version?: number; retired?: boolean; proposalGroup?: number | null; active?: boolean } = {}): DryWorld {
  const G = new Map((o.groups ?? [T({})]).map((g) => [g.group_pk!, g]));
  const M = new Map((o.micros ?? []).map((m) => [m.key, m]));
  return { question: () => ({ question_id: 'Q', current_version: o.version ?? 1, retired: o.retired ?? false }), micro: (k) => M.get(k), group: (pk) => G.get(pk),
    proposalGroup: () => o.proposalGroup, runActive: o.active ?? true, mapped: () => false, activeElsewhere: () => false, proposalExists: () => false, snapshotVersion: () => 1 };
}
const L = (o: Partial<PlanLink> = {}): PlanLink => ({ role: 'primary', association: 'high', position: 0, target_kind: 'discovery_group', micro_id: null, key: 'FX-C1/G1',
  key_hash: 'h1', group_pk: 1001, proposal_id: null, target_batch_group: 7, ...o });
const q = { question_id: 'Q', question_version: 1 };

describe('link state', () => {
  it('pending group with the same text → staged; changed text → review', () => {
    expect(linkState(L(), q, world())).toEqual({ state: 'staged', reason: null, resolved_micro_id: null });
    expect(linkState(L({ key_hash: 'zz' }), q, world()).reason).toBe('discovery group text changed since mapping');
  });
  it('question retired or at another version → review (checked first)', () => {
    expect(linkState(L(), q, world({ retired: true })).reason).toBe('question retired');
    expect(linkState(L(), q, world({ version: 2 })).reason).toBe('question version changed (mapped v1, now v2)');
  });
  it('key that does not match the group, rejected group, superseded run → review', () => {
    expect(linkState(L({ key: 'FX-C1/G9' }), q, world()).reason).toMatch(/does not match group 1001/);
    expect(linkState(L(), q, world({ groups: [T({ status: 'rejected' })] })).reason).toBe('discovery group rejected');
    expect(linkState(L(), q, world({ groups: [T({ run_superseded: true })] })).reason).toBe('discovery run superseded');
  });
  it('accepted group: resolved when the MCR text is what was mapped, else review; accepted as existing: resolved, flagged via existing', () => {
    const m = T({ target_kind: 'micro', key: 'MCR-0500', group_pk: null, status: 'proposed', micro_id: 'MCR-0500', text_hash: 'h1' });
    expect(linkState(L(), q, world({ groups: [T({ status: 'accepted', micro_id: 'MCR-0500' })], micros: [m] }))).toEqual({ state: 'resolved', reason: null, resolved_micro_id: 'MCR-0500', via: 'direct' });
    expect(linkState(L(), q, world({ groups: [T({ status: 'accepted', micro_id: 'MCR-0500' })], micros: [{ ...m, text_hash: 'h2' }] })).reason).toBe('group accepted as MCR-0500 with a changed text');
    expect(linkState(L(), q, world({ groups: [T({ status: 'accepted_existing', micro_id: 'MCR-0500' })], micros: [{ ...m, text_hash: 'h2' }] })))
      .toEqual({ state: 'resolved', reason: null, resolved_micro_id: 'MCR-0500', via: 'existing' });
    expect(linkState(L(), q, world({ groups: [T({ status: 'accepted_existing', micro_id: 'MCR-0500' })], micros: [{ ...m, status: 'retired' }] })).state).toBe('review');
    expect(linkState(L(), q, world({ groups: [T({ status: 'accepted', micro_id: 'MCR-0500' })], micros: [{ ...m, status: 'retired' }] })).reason).toMatch(/missing or retired/);
  });
  it('MCR target: resolved at once; retired or changed text → review', () => {
    const m = T({ target_kind: 'micro', key: 'MCR-9901', group_pk: null, status: 'proposed', micro_id: 'MCR-9901', text_hash: 'h1' });
    const l = L({ target_kind: 'micro', micro_id: 'MCR-9901', key: 'MCR-9901', group_pk: null });
    expect(linkState(l, q, world({ micros: [m] }))).toEqual({ state: 'resolved', reason: null, resolved_micro_id: 'MCR-9901', via: 'direct' });
    expect(linkState(l, q, world({ micros: [{ ...m, status: 'retired' }] })).reason).toBe('MCR-9901 is retired');
    expect(linkState(l, q, world({ micros: [{ ...m, text_hash: 'x' }] })).reason).toBe('MCR-9901 text changed since mapping');
  });
  it('proposal: staged (new or not in Discovery); once in Discovery, as its group', () => {
    const l = L({ target_kind: 'proposal', proposal_id: 'G7-P01', key: null, group_pk: null });
    expect(linkState(l, q, world({ proposalGroup: undefined })).state).toBe('staged');
    expect(linkState(l, q, world({ proposalGroup: null })).state).toBe('staged');
    expect(linkState(l, q, world({ proposalGroup: 1001, groups: [T({ status: 'rejected' })] })).reason).toBe('discovery group rejected');
  });
  it('review reasons are grouped without numbers and ids', () => {
    expect(reasonKey('question version changed (mapped v1, now v2)')).toBe('question version changed (mapped #, now #)');
    expect(reasonKey('MCR-0311 was retired')).toBe('# was retired');
  });
});

describe('dry run counts', () => {
  it('counts mappings, links by state, proposals, activation and the secondary flag (setting 1)', () => {
    const plan = buildPlan(inp());
    const groups = [T({}), T({ key: 'FX-C1/G2', group_pk: 1002, text_hash: textHash('Carry slip', 'Forgets to carry the ten.') }), T({ key: 'FX-C2/G1', group_pk: 1003, text_hash: 'stale' })];
    for (const l of plan.questions.flatMap((x) => x.links)) if (l.key === 'FX-C1/G1') l.key_hash = 'h1';
    const micros = [T({ target_kind: 'micro', key: 'MCR-9901', group_pk: null, status: 'proposed', micro_id: 'MCR-9901', text_hash: textHash('Count on by ten', 'Count on in tens from a number.') })];
    const r = dryRun(plan, world({ groups, micros }), 1);
    expect(r).toMatchObject({ questions: 5, mappings_new: 5, low_confidence: 1, links_new: 7, staged: 5, resolved: 1, review: 1, activated: 5, flag_over_secondary: 1,
      flag_text: 1, duplicate_dropped: 1, proposals_new: 1, discovery_groups_new: 1, review_reasons: { 'discovery group text changed since mapping': 1 } });
    expect(dryRun(plan, { ...world({ groups, micros, active: false }), mapped: (x) => x === 'FQ001' }, 4)).toMatchObject({ mappings_existing: 1, mappings_new: 4, left_inactive: 4, discovery_groups_new: 0, flag_over_secondary: 0 });
  });
});

describe('model id set by hand (--model-name, Sambit 20 Dec 2026)', () => {
  it('--model-name wins and is recorded as set by hand; else the run files; else empty', () => {
    expect(modelId('claude-sonnet-5-5', 'something-else')).toEqual({ modelName: 'claude-sonnet-5-5', modelNameSource: 'by_hand' });
    expect(modelId(null, 'gemini-x')).toEqual({ modelName: 'gemini-x', modelNameSource: 'run_files' });
    expect(modelId('  ', null)).toEqual({ modelName: null, modelNameSource: null });
    expect(() => modelId('bad name!', null)).toThrow(/not a model id/);
  });
  it('a run that exists: set the id when it has none, stop when it has another', () => {
    expect(modelIdAction(false, null, 'm')).toBe('none');
    expect(modelIdAction(true, null, 'm')).toBe('set');
    expect(modelIdAction(true, 'm', 'm')).toBe('none');
    expect(modelIdAction(true, 'other', 'm')).toBe('conflict');
    expect(modelIdAction(true, 'other', null)).toBe('none');
  });
});
