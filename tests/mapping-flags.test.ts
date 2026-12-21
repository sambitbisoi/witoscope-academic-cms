// Review flags of the cross-group re-map (0081, Sambit 21 Dec 2026): who changed the primary, the union, "look first", the flag file
// check against the run being loaded, and the Mapping tab's flag list, filter and before / after line. Made-up keys only.
import { describe, expect, it } from 'vitest';
import { computeFlags, flagCounts, flagFileProblems, type FlagFile, listedOtherGroup, ownSecondaryBest, planLabel, primaries, type QInfo } from '../scripts/lib/mappingFlags.ts';
import { type FileLink, linksArgProblem, type LowConf, type PlanQuestion } from '../scripts/lib/mapping.ts';
import { beforeAfterLine, filterRows, inList, listCounts, mapHash, NO_FILTERS, parseMapRoute, type MapRow } from '../web/src/mappingLogic.ts';

const L = (q: string, role: 'primary' | 'secondary', key: string, association = 'high', extra: Partial<FileLink> = {}): FileLink => ({ run_id: 'R', question_id: q, question_version: 1,
  original_concept_id: 'OWN', decision: 'own concept', move_kind: null, new_concept_id: null, confidence: 'high', reason: '', role, association,
  target_type: key.startsWith('MCR-') ? 'micro_concept' : 'discovery_group', key, key_hash: '0'.repeat(16), ...extra });
const low = (q: string, t: string | null): LowConf => ({ run_id: 'R', question_id: q, question_version: 1, original_concept_id: 'OWN', decision: 'low confidence', move_kind: null,
  new_concept_id: null, confidence: 'low', reason: '', tentative_primary: t, tentative_secondary: [] });
const CONCEPT: Record<string, string> = { 'OWN/G1': 'OWN', 'OWN/G2': 'OWN', 'OTHER/G1': 'OTHER', 'OTHER/G2': 'OTHER', 'NEAR/G1': 'NEAR' };
const conceptOf = (k: string) => CONCEPT[k] ?? null;
const Q = (id: string): QInfo => ({ question_id: id, own_concept: 'OWN', group: 1, tied_primary: [], secondary_concepts: ['OTHER', 'NEAR'] });
const CG = { OWN: 1, OTHER: 2, NEAR: 1 };

describe('primaries from the files', () => {
  it('micro-concept key, new skill (proposal) or low confidence (with the tentative key for display)', () => {
    const p = primaries({ links: [L('A', 'primary', 'OWN/G1'), L('A', 'secondary', 'OWN/G2', 'low'),
      { ...L('B', 'primary', ''), target_type: 'proposal', key: undefined, proposal_id: 'G1-X01' }] }, [low('C', 'OWN/G2')]);
    expect(p.get('A')).toMatchObject({ kind: 'micro', key: 'OWN/G1', label: 'OWN/G1', secondary: [{ key: 'OWN/G2', association: 'low' }] });
    expect(p.get('B')).toMatchObject({ kind: 'new_skill', key: null, label: 'new skill', display: 'new skill G1-X01' });
    expect(p.get('C')).toMatchObject({ kind: 'low_confidence', label: 'low confidence', display: 'low confidence (tentative OWN/G2)' });
  });
  it('listed concepts from another group; the best own-concept secondary', () => {
    expect(listedOtherGroup(Q('A'), CG)).toEqual(['OTHER']);
    const p = primaries({ links: [L('A', 'primary', 'OTHER/G1'), L('A', 'secondary', 'OWN/G1', 'low'), L('A', 'secondary', 'OWN/G2', 'medium')] }, []).get('A')!;
    expect(ownSecondaryBest(p, 'OWN', conceptOf)).toBe('medium');
    expect(ownSecondaryBest({ ...p, secondary: [] }, 'OWN', conceptOf)).toBe('none');
  });
});

describe('computeFlags: union of the two models, look first per model', () => {
  const r1 = { links: [L('A', 'primary', 'OWN/G1'), L('B', 'primary', 'OWN/G1'), L('C', 'primary', 'OWN/G1'), L('D', 'primary', 'OWN/G1')] };
  const r2c = { links: [L('A', 'primary', 'OTHER/G1'), L('B', 'primary', 'OWN/G1'), L('C', 'primary', 'OTHER/G1'), L('C', 'secondary', 'OWN/G2', 'high'), L('D', 'primary', 'OWN/G1')] };
  const r2g = { links: [L('A', 'primary', 'OWN/G2'), L('B', 'primary', 'OTHER/G2'), L('B', 'secondary', 'OWN/G1', 'low'), L('C', 'primary', 'OWN/G1'), L('D', 'primary', 'OWN/G1')] };
  const run = (label: string, links: { links: FileLink[] }, lc: LowConf[] = []) => ({ runLabel: label, prim: primaries(links, lc) });
  const res = computeFlags({ claude: run('R1C', r1), gemini: run('R1G', r1, [low('E', null)]) },
    { claude: run('R2C', { links: [...r2c.links] }), gemini: run('R2G', r2g, [low('E', 'OWN/G1')]) },
    new Map(['A', 'B', 'C', 'D', 'E'].map((q) => [q, Q(q)])), CG, conceptOf);
  it('flags a question when either model changed its primary (low confidence to low confidence is no change); D is unchanged', () => {
    expect(res.missing).toEqual([]);
    expect(res.flags.map((f) => `${f.question_id} ${f.changed_by}`)).toEqual(['A both', 'B gemini', 'C claude']);
    expect(res.changed).toEqual({ claude: 2, gemini: 2 });
  });
  it('look first: the new primary in the listed other-group concept and no / only low own-concept secondary (per model)', () => {
    expect(res.flags.map((f) => `${f.question_id} ${f.look_first_models.join('+') || '-'}`)).toEqual(['A claude', 'B gemini', 'C -']);
    expect(res.lookFirst).toEqual({ claude: 1, gemini: 1 });
    const a = res.flags[0]!.detail;
    expect(a.claude).toMatchObject({ r1_primary: 'OWN/G1', r2_primary: 'OTHER/G1', changed: true, look_first: true, r2_primary_concept: 'OTHER', own_secondary_best: 'none' });
    expect(a.gemini).toMatchObject({ r1_primary: 'OWN/G1', r2_primary: 'OWN/G2', changed: true, look_first: false });
  });
});

describe('the flag file is checked against the run being loaded', () => {
  const pq = (key: string | null, decision: PlanQuestion['decision'] = 'own_concept') => ({ decision,
    links: key ? [{ role: 'primary' as const, association: 'high' as const, position: 0, target_kind: 'discovery_group' as const, micro_id: null, key, key_hash: null, group_pk: 1, proposal_id: null, target_batch_group: 1 }] : [] });
  const flag = { question_id: 'A', reason: 'xgroup_primary_changed', reason_text: 'x', changed_by: 'claude' as const, look_first: false, look_first_models: [],
    detail: { own_concept: 'OWN', listed_other_group: [], claude: { r1_run: 'R1C', r2_run: 'R2C', r1_primary: 'OWN/G1', r2_primary: 'OTHER/G1', r1_label: 'OWN/G1', r2_label: 'OTHER/G1',
      r1_display: '', r2_display: '', changed: true, look_first: false, r2_primary_concept: 'OTHER', own_secondary_best: 'none' } } };
  const ff = (p: Partial<FlagFile> = {}): FlagFile => ({ kind: 'xgroup_primary_changed', reason: 'xgroup_primary_changed', reason_text: 'x',
    r1: {} as never, r2: { claude: { file: 'f', sha256: 's', run_id: 'R2C' }, gemini: { file: 'g', sha256: 's', run_id: 'R2G' } },
    counts: flagCounts([flag]), flags: [flag], ...p });
  it('ok when the run and every flagged primary match; planLabel mirrors the file labels', () => {
    expect(flagFileProblems(ff(), 'claude', 'R2C', new Map([['A', pq('OTHER/G1')]]))).toEqual([]);
    expect(planLabel(pq(null, 'low_confidence'))).toBe('low confidence');
  });
  it('refuses another run, a different primary, a question not in the run, wrong counts', () => {
    expect(flagFileProblems(ff(), 'claude', 'R2X', new Map([['A', pq('OTHER/G1')]])).join(' ')).toMatch(/made from R2 run R2C/);
    expect(flagFileProblems(ff(), 'claude', 'R2C', new Map([['A', pq('OWN/G2')]])).join(' ')).toMatch(/R2 primary is OTHER\/G1, the file has OWN\/G2/);
    expect(flagFileProblems(ff(), 'claude', 'R2C', new Map()).join(' ')).toMatch(/not in this run's files/);
    expect(flagFileProblems(ff({ counts: { claude: 9, gemini: 0, union: 1, look_first: { claude: 0, gemini: 0 } } }), 'claude', 'R2C', new Map([['A', pq('OTHER/G1')]])).join(' ')).toMatch(/counts/);
  });
});

describe('Mapping tab: the cross-group re-map review list', () => {
  const base = { question_id: 'Q', class: 3, image_status: null, has_picture: false, stem: '', book: 'NCERT', batch_group: 1, concept_id: 'OWN', concept_name: 'Own',
    c_mapping_id: 1, c_run: 'R2C', g_mapping_id: 2, g_run: 'R2G', match_primary: 'same_micro', sec_common: 0, sec_total: 0, other_group: false, review_status: 'to_review',
    flags: [], n_secondary: 0, multi_skill: false, n_review_links: 0, n_staged_links: 0, n_resolved_links: 0, via_existing: false } as unknown as MapRow;
  const rows: MapRow[] = [
    { ...base, question_id: 'Q1', flag_status: 'open', flag_look_first: false },
    { ...base, question_id: 'Q2', flag_status: 'open', flag_look_first: true },
    { ...base, question_id: 'Q3', flag_status: 'resolved', flag_resolved_how: 'keep' },
    { ...base, question_id: 'Q4' },
  ];
  it('lists open flags only, "look first" first; the count is the open flags', () => {
    expect(inList(rows[2]!, 'xgroup')).toBe(false);
    expect(filterRows(rows, { ...NO_FILTERS, list: 'xgroup' }).map((r) => r.question_id)).toEqual(['Q2', 'Q1']);
    expect(listCounts(rows, NO_FILTERS).xgroup).toBe(2);
  });
  it('the flag filter: flagged, open, look first, resolved; kept in the route', () => {
    const f = (flag: NonNullable<MapRow['flag_status']> | 'any_flag' | 'look_first') => filterRows(rows, { ...NO_FILTERS, flag: flag as never }).map((r) => r.question_id);
    expect(f('any_flag')).toEqual(['Q1', 'Q2', 'Q3']);
    expect(f('open')).toEqual(['Q1', 'Q2']);
    expect(f('look_first')).toEqual(['Q2']);
    expect(f('resolved')).toEqual(['Q3']);
    expect(mapHash({ list: 'xgroup', flag: 'look_first' })).toBe('#/micro-concepts/mapping?list=xgroup&flag=look_first');
    expect(parseMapRoute(new URLSearchParams('list=xgroup&flag=look_first'))).toMatchObject({ list: 'xgroup', flag: 'look_first' });
    expect(parseMapRoute(new URLSearchParams('flag=bogus')).flag).toBe('');
  });
  it('the before / after line names both models\' primaries (names when known)', () => {
    const d = { own_concept: 'OWN', listed_other_group: ['OTHER'],
      claude: { r1_run: 'R1C', r2_run: 'R2C', r1_primary: null, r2_primary: 'OTHER/G1', r1_display: 'low confidence (tentative OWN/G1)', r2_display: 'OTHER/G1', changed: true, look_first: true, own_secondary_best: 'none' },
      gemini: { r1_run: 'R1G', r2_run: 'R2G', r1_primary: 'OWN/G1', r2_primary: 'OWN/G1', r1_display: 'OWN/G1', r2_display: 'OWN/G1', changed: false, look_first: false, own_secondary_best: 'none' } };
    expect(beforeAfterLine(d, (k) => (k === 'OTHER/G1' ? 'A week has 7 days' : null)))
      .toBe('Before the re-map: Claude low confidence (tentative OWN/G1), Gemini OWN/G1; after: Claude A week has 7 days (OTHER/G1), Gemini OWN/G1');
    expect(beforeAfterLine(null)).toBeNull();
  });
});

describe('mapping:load --links is required (Sambit 21 Dec 2026: no fallback to the R1 files)', () => {
  const has = (p: string) => p.startsWith('/x/');
  it('refuses a missing --links, a missing file and a file of the other model', () => {
    expect(linksArgProblem(null, 'claude')).toMatch(/--links <file> is required/);
    expect(linksArgProblem('/nowhere/links-claude-r2.json', 'claude', has)).toMatch(/no such file/);
    expect(linksArgProblem('/x/loader/links-gemini-r2.json', 'claude', has)).toMatch(/must start with links-claude/);
    expect(linksArgProblem('/x/loader/links-claude-r2.json', 'gemini', has)).toMatch(/must start with links-gemini/);
    expect(linksArgProblem('/x/loader/links-claudex.json', 'claude', has)).toMatch(/must start with links-claude/);
  });
  it('accepts the run model\'s links file by path', () => {
    expect(linksArgProblem('/x/loader/links-claude-r2.json', 'claude', has)).toBeNull();
    expect(linksArgProblem('/x/loader/links-gemini-r2.json', 'gemini', has)).toBeNull();
    expect(linksArgProblem('/x/loader/links-claude.json', 'claude', has)).toBeNull();
  });
});
