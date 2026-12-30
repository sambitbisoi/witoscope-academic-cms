// Micro-concepts build step 5 (0072): the discovery loader and the audited review actions. Local DB; every test is ONE
// rolled-back transaction. Fixture run (tests/fixtures/discovery-run, our own made-up text, made by the pipeline's --fake
// mode): two concepts, a "both", a Claude-only, a Gemini-only, a possible-match pair, existing matches and speed traps.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect } from '../scripts/lib/db.ts';
import { batchInfo, checkRunAgainstDb, mergeChecks, readQuestions, readRun, writeQuestions, writeRun } from '../scripts/lib/discovery.ts';
import { exportOpenGroups, readRecords, writeRecords } from '../scripts/lib/discovery-records.ts';
import { assertLocal, LOCAL_CMS_READER_URL, LOCAL_SUPERUSER_URL } from '../scripts/local-bootstrap.ts';

assertLocal(LOCAL_SUPERUSER_URL);
const su = postgres(LOCAL_SUPERUSER_URL, { max: 1, onnotice: () => {} });
const reader = connect(LOCAL_CMS_READER_URL);
const FIX = join(import.meta.dirname, 'fixtures/discovery-run');
const EQ = 'G4-FRC-C1', CU = 'G4-FRC-C702';
let adminId = '';
beforeAll(async () => { adminId = (await su`select value #>> '{}' as id from cms.cms_config where key = 'admin_user_id'`)[0]!.id; });
afterAll(async () => { await Promise.all([su.end(), reader.end()]); });

class Done extends Error {}
type Tx = postgres.TransactionSql;
type H = { as: (uid?: string) => Promise<void>; owner: () => Promise<void> };
async function rolledBack(fn: (tx: Tx, h: H) => Promise<void>) {
  await su.begin(async (tx) => {
    // the fixture's own base skills (MCR-9801 of EQ, MCR-9811 of CU) need those concepts free of a live base skill
    // (one per concept, 0068): the database's own (e.g. real's since the 16 Dec import) are retired here, rolled back
    await tx`update cms.cms_micro_concepts set status = 'retired' where type = 'base_skill' and status <> 'retired' and concept_id in (${EQ}, ${CU})`;
    const as = async (uid = adminId) => { await tx.unsafe('set local role authenticated'); await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: uid, role: 'authenticated' })}, true)`; };
    const owner = async () => { await tx.unsafe('reset role'); };
    await fn(tx, { as, owner });
    throw new Done();
  }).catch((e) => { if (!(e instanceof Done)) throw e; });
}
const fails = (tx: Tx, fn: (sp: Tx) => Promise<unknown>, re: RegExp) => expect(tx.savepoint((sp) => fn(sp as unknown as Tx))).rejects.toThrow(re);

/** The existing micro-concepts the fixture's merge refers to (MCR-9801/9802 of EQ, MCR-9811 of CU), then the fixture loaded. */
async function setup(tx: Tx) {
  await tx`insert into cms.cms_micro_concepts (micro_id, concept_id, name, statement, type) values
    ('MCR-9801', ${EQ}, 'Plain case: Equivalent fractions', 'Find equivalent fractions.', 'base_skill'),
    ('MCR-9802', ${EQ}, 'Scale both terms by the same factor', 'Multiply or divide both terms by the same number; do not add.', 'misconception'),
    ('MCR-9811', ${CU}, 'Plain case: Comparing unit fractions', 'Compare two unit fractions.', 'base_skill')`;
  const inp = readRun(FIX);
  expect(inp.stops).toEqual([]);
  const res = await writeRun(tx, inp, { gitCommit: null, reason: 'test' });
  return { inp, res };
}
const group = async (tx: Tx, concept: string, kind: string, gid: string) =>
  (await tx`select * from cms.cms_discovery_groups where run_id = 'FIXTURE-DR-1' and concept_id = ${concept} and kind = ${kind} and group_id = ${gid}`)[0]!;
const maxReview = async (tx: Tx) => Number((await tx`select coalesce(max(review_id), 0) n from cms.cms_reviews`)[0]!.n);
const nMicro = async (tx: Tx) => Number((await tx`select count(*)::int n from cms.cms_micro_concepts`)[0]!.n);

describe('discovery loader', () => {
  it('loads the fixture run: run, raw items per model, groups; samples stay in jsonb; re-running writes nothing', async () => {
    await rolledBack(async (tx) => {
      const before = { micro: await nMicro(tx), q: Number((await tx`select count(*)::int n from cms.cms_questions`)[0]!.n) };
      const { res } = await setup(tx);
      expect(res.inserted).toEqual({ runs: 1, items: 16, groups: 11, reviews: 12, imports: 1 });
      const items = await tx`select model, kind, count(*)::int n from cms.cms_discovery_items where run_id = 'FIXTURE-DR-1' group by 1, 2 order by 1, 2`;
      expect(items).toEqual([{ model: 'claude', kind: 'micro_concept', n: 6 }, { model: 'claude', kind: 'speed_trap', n: 1 },
        { model: 'gemini', kind: 'micro_concept', n: 7 }, { model: 'gemini', kind: 'speed_trap', n: 2 }]);
      const [s] = await tx`select payload -> 'sample' ->> 'stem' as stem from cms.cms_discovery_items where run_id = 'FIXTURE-DR-1' and model = 'claude' and concept_id = ${EQ} and idx = 0`;
      expect(s!.stem).toBe('Which fraction is equal to 2/3?');
      const g1 = await group(tx, EQ, 'micro_concept', 'G1');
      expect(g1).toMatchObject({ source: 'both', status: 'pending', existing_match_micro_id: 'MCR-9801' });
      expect(g1.item_ids).toHaveLength(2);
      expect((await group(tx, EQ, 'micro_concept', 'G3')).possible_match).toEqual([{ group_id: 'G4', reason: expect.any(String) }]);
      expect(await group(tx, EQ, 'speed_trap', 'T1')).toMatchObject({ source: 'both', related_micro_id: 'MCR-9802', link_strength: 'partial' });
      const [c] = await tx`select * from cms.cms_discovery_concepts where run_id = 'FIXTURE-DR-1' and concept_id = ${EQ}`;
      expect(c).toMatchObject({ n_groups: 6, n_both: 2, n_claude_only: 2, n_gemini_only: 2, n_pending: 6, n_existing_match: 2, n_possible_match: 2, n_traps: 2 });
      expect(await nMicro(tx)).toBe(before.micro + 3);   // only the three made-up existing ones; the loader creates no micro-concept
      expect(Number((await tx`select count(*)::int n from cms.cms_questions`)[0]!.n)).toBe(before.q);   // no question imported
      const again = await writeRun(tx, readRun(FIX), { gitCommit: null, reason: 'test' });
      expect(again.inserted).toEqual({ runs: 0, items: 0, groups: 0, reviews: 0, imports: 0 });
      expect(again.skipped).toEqual({ items: 16, groups: 11 });
    });
  });

  it('the CMS checks stop an existing_match that is not a micro-concept of the concept', async () => {
    await rolledBack(async (tx) => {
      const inp = readRun(FIX);
      const r = await checkRunAgainstDb(tx, inp);   // MCR-98xx are not there in this transaction
      expect(r.stops.some((s) => /existing_match MCR-9801 is not in the CMS/.test(s))).toBe(true);
      await tx`insert into cms.cms_micro_concepts (micro_id, concept_id, name, statement, type) values ('MCR-9801', ${CU}, 'x', 'y', 'slip'),
        ('MCR-9802', ${EQ}, 'x', 'y', 'slip'), ('MCR-9811', ${CU}, 'x', 'y', 'base_skill')`;
      const r2 = await checkRunAgainstDb(tx, inp);
      expect(r2.stops).toEqual([`${EQ} G1: existing_match MCR-9801 belongs to ${CU}`]);
    });
  });
});

describe('batch info (step 9, read-only)', () => {
  it('lists each math chapter with its concepts and class range, and the runs that are not superseded', async () => {
    await rolledBack(async (tx) => {
      // the database's own runs on EQ (real has DR-2026-12-16-FRACTIONS), read before the fixture is loaded
      const byId = (r: { run_id: string }[]) => [...r].sort((a, b) => a.run_id.localeCompare(b.run_id));
      const own = (await batchInfo(tx, 'math')).chapters.flatMap((c) => c.concepts).find((c) => c.concept_id === EQ)?.runs ?? [];
      await setup(tx);
      const info = await batchInfo(tx, 'math');
      expect(info.chapters.every((c) => c.chapter_id.startsWith('MC'))).toBe(true);
      const ch = info.chapters.find((c) => c.concepts.some((x) => x.concept_id === EQ))!;
      const n = Number((await tx`select count(*)::int n from cms.cms_concepts c join cms.cms_topics t on t.topic_id = c.topic_id
        where t.chapter_id = ${ch.chapter_id} and c.subject = 'math' and c.status <> 'retired'`)[0]!.n);
      expect(ch.n_concepts).toBe(n);
      expect(ch.class_low).toBe(Math.min(...ch.concepts.map((c) => c.class_low)));
      const eq = ch.concepts.find((c) => c.concept_id === EQ)!;
      expect(byId(eq.runs)).toEqual(byId([...own, { run_id: 'FIXTURE-DR-1', status: 'loaded' }]));
      expect(ch.runs.map((r) => r.run_id)).toContain('FIXTURE-DR-1');
      await tx`insert into cms.cms_discovery_runs (run_id, subject, scope, models, prompt_versions) values ('OTHER-RUN', 'math', '{"chapters": [], "concepts": []}', '{}', '{}')`;
      await tx`update cms.cms_discovery_runs set status = 'superseded', superseded_by = 'OTHER-RUN', superseded_at = now() where run_id = 'FIXTURE-DR-1'`;
      const after = await batchInfo(tx, 'math');
      expect(byId(after.chapters.find((c) => c.chapter_id === ch.chapter_id)!.concepts.find((c) => c.concept_id === EQ)!.runs)).toEqual(byId(own));   // the superseded fixture run is gone
    });
  });
});

describe('loader file checks (no database)', () => {
  const tmpRun = (edit: (dir: string) => void) => { const d = mkdtempSync(join(tmpdir(), 'disc-')); cpSync(FIX, d, { recursive: true }); edit(d); return readRun(d); };
  const editJson = (p: string, f: (x: any) => void) => { const x = JSON.parse(readFileSync(p, 'utf8')); f(x); writeFileSync(p, JSON.stringify(x)); };   // eslint-disable-line @typescript-eslint/no-explicit-any
  it('a dropped item, an invented item, rewritten chosen text and a wrong source are stopped', async () => {
    const inp = readRun(FIX);
    const m = structuredClone(inp.merges.find((x) => x.concept_id === EQ)!);
    m.groups = m.groups.filter((g) => g.group_id !== 'G5');                         // drops A3
    m.groups[0]!.items.push({ list: 'B', index: 9 });                               // invents B9
    m.groups[1]!.chosen = { ...m.groups[1]!.chosen, statement: 'A new sentence nobody wrote.' };
    m.groups[2]!.source = 'both';
    const out = mergeChecks(m, inp.answers);
    expect(out).toEqual(expect.arrayContaining([
      'micro-concept A3 is in no group (dropped)', 'group G1: item B9 does not exist (invented)',
      'group G2: chosen statement is not copied from a grouped item', 'group G3: source both but items from A']));
  });
  it('a model answer that failed its checks, or a merge that failed its own, is not loaded', async () => {
    const a = tmpRun((d) => editJson(join(d, 'discovery/gemini.json'), (x) => { x.status = 'failed'; }));
    expect(a.stops).toContain('discovery/gemini.json: status failed (only a run whose answers passed the checks is loaded)');
    const b = tmpRun((d) => editJson(join(d, 'merge/G4-FRC-C702.json'), (x) => { x.checks = { ok: false, failures: ['item B2 is in no group (dropped)'] }; }));
    expect(b.stops[0]).toMatch(/merge\/G4-FRC-C702.json failed its script checks/);
    const c = tmpRun((d) => editJson(join(d, 'merge/G4-FRC-C1.json'), (x) => { x.groups[0].chosen.type = 'trick'; }));
    expect(c.stops).toEqual(expect.arrayContaining(['merge/G4-FRC-C1.json: group G1: unknown type "trick"']));
  });
});

describe('review actions', () => {
  it('accept creates exactly one MCR (proposed) with the edited text and one audit row; accepting again is a no-op', async () => {
    await rolledBack(async (tx, h) => {
      await setup(tx);
      const g = await group(tx, EQ, 'micro_concept', 'G3');
      const n0 = await nMicro(tx), r0 = await maxReview(tx);
      await h.as();
      const [r] = await tx`select cms.cms_accept_discovery_group(${g.group_pk}, ${tx.json({ name: 'Missing term when the terms get smaller', type: 'question_pattern' } as never)}) as r`;
      await h.owner();
      expect(r!.r).toMatchObject({ changed: true, status: 'accepted', edited: { name: { before: 'Missing term when scaling down', after: 'Missing term when the terms get smaller' } } });
      const id = r!.r.micro_id as string;
      expect(await nMicro(tx)).toBe(n0 + 1);
      const [m] = await tx`select * from cms.cms_micro_concepts where micro_id = ${id}`;
      expect(m).toMatchObject({ concept_id: EQ, name: 'Missing term when the terms get smaller', type: 'question_pattern', status: 'proposed', origin: 'discovery claude',
        statement: 'When the new denominator is smaller, divide both terms by the same number to find the missing term.', ceiling_complexity: 'Medium',
        failure_description: 'Multiplies instead of dividing when the second fraction has smaller terms.' });
      const aud = await tx`select target_table, target_id, action, by_label from cms.cms_reviews where review_id > ${r0}`;
      expect(aud).toEqual([{ target_table: 'cms_micro_concepts', target_id: id, action: 'create', by_label: 'Sambit' }]);
      expect(await group(tx, EQ, 'micro_concept', 'G3')).toMatchObject({ status: 'accepted', result_micro_id: id });
      expect(Number((await tx`select count(*)::int n from cms.cms_key_reservations where kind = 'micro_concept' and note = ${id}`)[0]!.n)).toBe(1);
      await h.as();
      const [again] = await tx`select cms.cms_accept_discovery_group(${g.group_pk}, null) as r`;
      await h.owner();
      expect(again!.r).toMatchObject({ changed: false, micro_id: id });
      expect(await nMicro(tx)).toBe(n0 + 1);
      expect(await maxReview(tx)).toBe(r0 + 1);
    });
  });

  it('origin follows the source: both / gemini', async () => {
    await rolledBack(async (tx, h) => {
      await setup(tx);
      const g2 = await group(tx, CU, 'micro_concept', 'G2'), g3 = await group(tx, CU, 'micro_concept', 'G3');
      await h.as();
      const [a] = await tx`select cms.cms_accept_discovery_group(${g2.group_pk}, null) as r`;
      const [b] = await tx`select cms.cms_accept_discovery_group(${g3.group_pk}, null) as r`;
      await h.owner();
      const o = await tx`select micro_id, origin from cms.cms_micro_concepts where micro_id in (${a!.r.micro_id}, ${b!.r.micro_id}) order by micro_id`;
      expect(o.map((x) => x.origin)).toEqual(['discovery both', 'discovery gemini']);
    });
  });

  it('a second base skill is refused with a clear error; nothing is written', async () => {
    await rolledBack(async (tx, h) => {
      await setup(tx);
      const g1 = await group(tx, EQ, 'micro_concept', 'G1');
      const n0 = await nMicro(tx), r0 = await maxReview(tx);
      await h.as();
      await fails(tx, (sp) => sp`select cms.cms_accept_discovery_group(${g1.group_pk}, null)`, /already has a base skill \(MCR-9801\)/);
      // the same group with its type changed is accepted
      const [r] = await tx`select cms.cms_accept_discovery_group(${g1.group_pk}, ${tx.json({ type: 'hidden_rule' } as never)}) as r`;
      await h.owner();
      expect(r!.r.changed).toBe(true);
      expect(await nMicro(tx)).toBe(n0 + 1);
      expect(await maxReview(tx)).toBe(r0 + 1);
    });
  });

  it('accept as existing links to the MCR and creates nothing; reject keeps the note; an accepted-as-existing group is not accepted again before a Reject', async () => {
    await rolledBack(async (tx, h) => {
      await setup(tx);
      const g1 = await group(tx, EQ, 'micro_concept', 'G1'), g6 = await group(tx, EQ, 'micro_concept', 'G6'), g3 = await group(tx, EQ, 'micro_concept', 'G3');
      const n0 = await nMicro(tx), r0 = await maxReview(tx);
      await h.as();
      const [x] = await tx`select cms.cms_accept_discovery_group_existing(${g1.group_pk}, null, 'same as the plain case') as r`;
      const [y] = await tx`select cms.cms_reject_discovery_group(${g6.group_pk}, 'Olympiad, later') as r`;
      await fails(tx, (sp) => sp`select cms.cms_accept_discovery_group(${g1.group_pk}, null)`, /already accepted as existing \(MCR-9801\)\. Reject it first/);
      await fails(tx, (sp) => sp`select cms.cms_accept_discovery_group_existing(${g3.group_pk}, 'MCR-9811', null)`, /belongs to concept G4-FRC-C702/);
      const [again] = await tx`select cms.cms_reject_discovery_group(${g6.group_pk}, null) as r`;
      await h.owner();
      expect(x!.r).toMatchObject({ changed: true, micro_id: 'MCR-9801', status: 'accepted_existing' });
      expect(y!.r).toMatchObject({ changed: true, status: 'rejected' });
      expect(again!.r.changed).toBe(false);
      expect(await nMicro(tx)).toBe(n0);
      expect(await group(tx, EQ, 'micro_concept', 'G1')).toMatchObject({ status: 'accepted_existing', result_micro_id: 'MCR-9801', note: 'same as the plain case' });
      expect(await group(tx, EQ, 'micro_concept', 'G6')).toMatchObject({ status: 'rejected', note: 'Olympiad, later', result_micro_id: null });
      const aud = await tx`select target_table, action, field_diff ->> 'decision' d from cms.cms_reviews where review_id > ${r0} order by review_id`;
      expect(aud).toEqual([{ target_table: 'cms_discovery_groups', action: 'edit_catalogue', d: 'accept_existing' }, { target_table: 'cms_discovery_groups', action: 'edit_catalogue', d: 'reject' }]);
    });
  });

  it('trap accept mints SPT-#### with the link as given; edits apply; micro-concept accept refuses a trap group', async () => {
    await rolledBack(async (tx, h) => {
      await setup(tx);
      const t1 = await group(tx, EQ, 'speed_trap', 'T1'), t2 = await group(tx, EQ, 'speed_trap', 'T2');
      await h.as();
      const [a] = await tx`select cms.cms_accept_trap_group(${t1.group_pk}, ${tx.json({ rule: 'Find the multiplier from the denominators first.' } as never)}) as r`;
      const [b] = await tx`select cms.cms_accept_trap_group(${t2.group_pk}, null) as r`;
      await fails(tx, (sp) => sp`select cms.cms_accept_discovery_group(${t1.group_pk}, null)`, /speed-trap group/);
      await h.owner();
      expect(a!.r.spt_id).toMatch(/^SPT-[0-9]{4}$/);
      const traps = await tx`select spt_id, concept_id, rule, micro_id, link_strength, status, source, origin from cms.cms_speed_traps where spt_id in (${a!.r.spt_id}, ${b!.r.spt_id}) order by spt_id`;
      expect(traps).toEqual([
        { spt_id: a!.r.spt_id, concept_id: EQ, rule: 'Find the multiplier from the denominators first.', micro_id: 'MCR-9802', link_strength: 'partial', status: 'proposed', source: 'both', origin: 'discovery both' },
        { spt_id: b!.r.spt_id, concept_id: EQ, rule: expect.any(String), micro_id: null, link_strength: null, status: 'proposed', source: 'gemini_only', origin: 'discovery gemini' }]);
      expect(Number((await tx`select count(*)::int n from cms.cms_key_reservations where kind = 'speed_trap' and prefix = 'SPT'`)[0]!.n)).toBeGreaterThanOrEqual(2);
    });
  });

  it('cms_reader can read the discovery tables but cannot run any action; another user is refused', async () => {
    for (const t of ['cms_discovery_runs', 'cms_discovery_items', 'cms_discovery_groups', 'cms_speed_traps', 'cms_discovery_concepts'])
      await expect(reader.unsafe(`select count(*) from cms.${t}`)).resolves.toBeDefined();
    await expect(reader`select cms.cms_accept_discovery_group(1, null)`).rejects.toThrow(/permission denied/);
    await expect(reader`select cms.cms_accept_discovery_group_existing(1, null, null)`).rejects.toThrow(/permission denied/);
    await expect(reader`select cms.cms_reject_discovery_group(1, null)`).rejects.toThrow(/permission denied/);
    await expect(reader`select cms.cms_accept_trap_group(1, null)`).rejects.toThrow(/permission denied/);
    await expect(reader`insert into cms.cms_discovery_groups (run_id) values ('x')`).rejects.toThrow(/permission denied|read-only transaction/);
    await rolledBack(async (tx, h) => {
      await setup(tx);
      const g = await group(tx, EQ, 'micro_concept', 'G3');
      await h.as('00000000-0000-0000-0000-000000000123');
      await fails(tx, (sp) => sp`select cms.cms_accept_discovery_group(${g.group_pk}, null)`, /Only the CMS admin/);
      await fails(tx, (sp) => sp`select cms.cms_reject_discovery_group(${g.group_pk}, null)`, /Only the CMS admin/);
    });
  });

  it('rollback: an accept inside a transaction that then fails leaves no micro-concept, no audit row, the group pending', async () => {
    await rolledBack(async (tx, h) => {
      await setup(tx);
      const g = await group(tx, EQ, 'micro_concept', 'G5');
      const n0 = await nMicro(tx), r0 = await maxReview(tx);
      await expect(tx.savepoint(async (sp) => {
        await sp.unsafe('set local role authenticated');
        await sp`select set_config('request.jwt.claims', ${JSON.stringify({ sub: adminId, role: 'authenticated' })}, true)`;
        await sp`select cms.cms_accept_discovery_group(${g.group_pk}, null)`;
        throw new Error('later step failed');
      })).rejects.toThrow('later step failed');
      await h.owner();
      expect(await nMicro(tx)).toBe(n0);
      expect(await maxReview(tx)).toBe(r0);
      expect((await group(tx, EQ, 'micro_concept', 'G5')).status).toBe('pending');
    });
  });

  it('edits are limited to name / statement / type, and a group needs a valid type', async () => {
    await rolledBack(async (tx, h) => {
      await setup(tx);
      const g = await group(tx, EQ, 'micro_concept', 'G5');
      await h.as();
      await fails(tx, (sp) => sp`select cms.cms_accept_discovery_group(${g.group_pk}, ${sp.json({ ceiling: 'Achiever' } as never)})`, /Field "ceiling" can't be edited here/);
      await fails(tx, (sp) => sp`select cms.cms_accept_discovery_group(${g.group_pk}, ${sp.json({ type: 'trick' } as never)})`, /Unknown micro-concept type/);
      await fails(tx, (sp) => sp`select cms.cms_accept_discovery_group(${g.group_pk}, ${sp.json({ statement: '  ' } as never)})`, /needs a statement/);
    });
  });
});

// ---------------------------------------------------------------- step 6 (0073): duplicate flags and superseded runs
// Fixture run 2 (tests/fixtures/discovery-run-2, made by the pipeline's one-command --fake run): the same two concepts,
// a duplicate check with one kept pair (EQ G6 ~ CU G3, suggested owner CU) and three pairs the script rejected (not
// loaded), and run.json "supersedes": "FIXTURE-DR-1".
const FIX2 = join(import.meta.dirname, 'fixtures/discovery-run-2');
const R2 = 'FIXTURE-DR-2';
const runRows = async (tx: Tx, run: string) => ({
  groups: (await tx`select md5(coalesce(string_agg(to_jsonb(g)::text, '|' order by g.group_pk), '')) h from cms.cms_discovery_groups g where run_id = ${run}`)[0]!.h,
  items: (await tx`select md5(coalesce(string_agg(to_jsonb(i)::text, '|' order by i.item_id), '')) h from cms.cms_discovery_items i where run_id = ${run}`)[0]!.h });
const copyRun = (src: string, edit: (dir: string) => void) => { const d = mkdtempSync(join(tmpdir(), 'disc2-')); cpSync(src, d, { recursive: true }); edit(d); return d; };
const editJson2 = (p: string, f: (x: any) => void) => { const x = JSON.parse(readFileSync(p, 'utf8')); f(x); writeFileSync(p, JSON.stringify(x)); };   // eslint-disable-line @typescript-eslint/no-explicit-any

describe('merge v5: dropped groups are not loaded', () => {
  it('the items of a dropped group are not inserted; the import counts note merge_dropped; the rest loads as before', async () => {
    await rolledBack(async (tx) => {
      await tx`insert into cms.cms_micro_concepts (micro_id, concept_id, name, statement, type) values
        ('MCR-9801', ${EQ}, 'Plain case: Equivalent fractions', 'Find equivalent fractions.', 'base_skill'),
        ('MCR-9802', ${EQ}, 'Scale both terms by the same factor', 'Multiply or divide both terms by the same number; do not add.', 'misconception'),
        ('MCR-9811', ${CU}, 'Plain case: Comparing unit fractions', 'Compare two unit fractions.', 'base_skill')`;
      const d = copyRun(FIX, (dir) => {
        editJson2(join(dir, `merge/${EQ}.json`), (m) => { m.groups = m.groups.filter((g: { group_id: string }) => g.group_id !== 'G5'); });
        writeFileSync(join(dir, 'merge-dropped.json'), JSON.stringify({ run_id: 'FIXTURE-DR-1', dropped: [
          { concept_id: EQ, group_id: 'D5', source: 'claude_only', items: [{ list: 'A', index: 3 }], covered_by: 'G1', reason: 'covered' }] }));
      });
      const inp = readRun(d);
      expect(inp.stops).toEqual([]);
      const res = await writeRun(tx, inp, { gitCommit: null, reason: 'test' });
      expect(res.inserted).toMatchObject({ runs: 1, items: 15, groups: 10, imports: 1 });
      expect((await tx`select count(*)::int n from cms.cms_discovery_items where run_id = 'FIXTURE-DR-1' and concept_id = ${EQ} and model = 'claude' and kind = 'micro_concept' and idx = 3`)[0]!.n).toBe(0);
      expect((await tx`select counts from cms.cms_imports where import_id = ${res.importId}`)[0]!.counts).toMatchObject({ merge_dropped: 1, items: 15 });
      const again = await writeRun(tx, readRun(d), { gitCommit: null, reason: 'test' });
      expect(again.inserted).toEqual({ runs: 0, items: 0, groups: 0, reviews: 0, imports: 0 });
      expect(again.skipped).toEqual({ items: 15, groups: 10 });
    });
  });
});

describe('step 6: duplicate flags and superseded runs', () => {
  it('loads dup_of on both groups of a pair (other concept, group, reason, owner, group_pk); unflagged groups get []; rejected pairs are not loaded', async () => {
    await rolledBack(async (tx) => {
      await setup(tx);
      const inp = readRun(FIX2);
      expect(inp.stops).toEqual([]);
      expect(inp.warnings).toContain('dupcheck/dupcheck.json: 3 pair(s) rejected by the script checks (not loaded)');
      expect((await checkRunAgainstDb(tx, inp)).stops).toEqual([]);
      const res = await writeRun(tx, inp, { gitCommit: null, reason: 'test' });
      expect(res.inserted).toMatchObject({ runs: 1, items: 16, groups: 11, imports: 1 });
      expect(res.dup).toEqual({ set: 11, flagged: 2, pairs: 1 });
      const [eq6, cu3] = [await tx`select * from cms.cms_discovery_groups where run_id = ${R2} and concept_id = ${EQ} and group_id = 'G6'`,
        await tx`select * from cms.cms_discovery_groups where run_id = ${R2} and concept_id = ${CU} and group_id = 'G3'`].map((r) => r[0]!) as Awaited<ReturnType<typeof group>>[];
      const reason = 'Both check that the two fractions are parts of the same whole before they are compared.';
      expect(eq6!.dup_of).toEqual([{ group_pk: Number(cu3!.group_pk), group_id: 'G3', concept_id: CU, reason, suggested_owner: CU }]);
      expect(cu3!.dup_of).toEqual([{ group_pk: Number(eq6!.group_pk), group_id: 'G6', concept_id: EQ, reason, suggested_owner: CU }]);
      const rest = await tx`select count(*)::int n from cms.cms_discovery_groups where run_id = ${R2} and dup_of = '[]'::jsonb`;
      expect(rest[0]!.n).toBe(9);
      expect((await tx`select count(*)::int n from cms.cms_discovery_groups where run_id = 'FIXTURE-DR-1' and dup_of is not null`)[0]!.n).toBe(0);   // no check: NULL
      const v = await tx`select concept_id, n_dup, n_traps_dup from cms.cms_discovery_concepts where run_id = ${R2} order by concept_id`;
      expect(v).toEqual([{ concept_id: EQ, n_dup: 1, n_traps_dup: 0 }, { concept_id: CU, n_dup: 1, n_traps_dup: 0 }]);
    });
  });

  it('marks the earlier run superseded (status, by, at; one audit row) and changes none of its groups or items; re-running writes nothing', async () => {
    await rolledBack(async (tx) => {
      await setup(tx);
      const before = await runRows(tx, 'FIXTURE-DR-1');
      const r0 = await maxReview(tx);
      const res = await writeRun(tx, readRun(FIX2), { gitCommit: null, reason: 'test' });
      expect(res.superseded).toBe('FIXTURE-DR-1');
      expect(await runRows(tx, 'FIXTURE-DR-1')).toEqual(before);
      const [old] = await tx`select status, superseded_by, superseded_at from cms.cms_discovery_runs where run_id = 'FIXTURE-DR-1'`;
      expect(old).toMatchObject({ status: 'superseded', superseded_by: R2 });
      expect(old!.superseded_at).toBeTruthy();
      const audit = await tx`select target_table, target_id, action, field_diff from cms.cms_reviews where review_id > ${r0} and target_table = 'cms_discovery_runs' order by review_id`;
      expect(audit.map((a) => [a.target_id, a.action])).toEqual([[R2, 'create'], ['FIXTURE-DR-1', 'edit_catalogue']]);
      expect(audit[1]!.field_diff).toEqual({ status: { before: 'loaded', after: 'superseded' }, superseded_by: R2 });
      expect(res.inserted.reviews).toBe(1 + 11 + 1);
      const after1 = { r2: await runRows(tx, R2), max: await maxReview(tx), imp: Number((await tx`select max(import_id) n from cms.cms_imports`)[0]!.n) };
      const again = await writeRun(tx, readRun(FIX2), { gitCommit: null, reason: 'test' });
      expect(again).toMatchObject({ inserted: { runs: 0, items: 0, groups: 0, reviews: 0, imports: 0 }, dup: { set: 0, flagged: 0 }, superseded: null });
      expect({ r2: await runRows(tx, R2), max: await maxReview(tx), imp: Number((await tx`select max(import_id) n from cms.cms_imports`)[0]!.n) }).toEqual(after1);
    });
  });

  it('groups of a superseded run and flagged groups are still decided with the same actions', async () => {
    await rolledBack(async (tx, h) => {
      await setup(tx);
      await writeRun(tx, readRun(FIX2), { gitCommit: null, reason: 'test' });
      const oldG = await group(tx, EQ, 'micro_concept', 'G3');                   // FIXTURE-DR-1, now superseded
      const [flagged] = await tx`select group_pk from cms.cms_discovery_groups where run_id = ${R2} and concept_id = ${CU} and group_id = 'G3'`;
      await h.as();
      const [a] = await tx`select cms.cms_reject_discovery_group(${oldG.group_pk}, 'superseded run') as r`;
      const [b] = await tx`select cms.cms_reject_discovery_group(${flagged!.group_pk}, 'duplicate of F16') as r`;
      await h.owner();
      expect([a!.r.status, b!.r.status]).toEqual(['rejected', 'rejected']);
      const [g] = await tx`select dup_of, note from cms.cms_discovery_groups where group_pk = ${flagged!.group_pk}`;
      expect(g!.note).toBe('duplicate of F16');
      expect(g!.dup_of).toHaveLength(1);                                          // the flag stays; the decision is separate
    });
  });

  it('a run loaded before its duplicate check gets dup_of filled later (NULL only, audited), then nothing more', async () => {
    await rolledBack(async (tx) => {
      await setup(tx);
      const noDup = copyRun(FIX2, (d) => { rmSync(join(d, 'dupcheck'), { recursive: true }); editJson2(join(d, 'run.json'), (x) => { delete x.prompt_versions.dupcheck; delete x.supersedes; }); });
      const a = readRun(noDup);
      expect(a.warnings).toContain('no duplicate check in this run: dup_of stays empty (NULL)');
      await writeRun(tx, a, { gitCommit: null, reason: 'test' });
      expect((await tx`select count(*)::int n from cms.cms_discovery_groups where run_id = ${R2} and dup_of is null`)[0]!.n).toBe(11);
      const r0 = await maxReview(tx);
      const full = copyRun(FIX2, (d) => editJson2(join(d, 'run.json'), (x) => { delete x.supersedes; }));
      const b = await writeRun(tx, readRun(full), { gitCommit: null, reason: 'test' });
      expect(b.inserted).toMatchObject({ runs: 0, items: 0, groups: 0, imports: 1, reviews: 11 });
      expect(b.dup).toEqual({ set: 11, flagged: 2, pairs: 1 });
      const audit = await tx`select field_diff from cms.cms_reviews where review_id > ${r0} and target_id = ${`${R2} · ${EQ} · G6`}`;
      expect(audit[0]!.field_diff.dup_of.before).toBeNull();
      expect(audit[0]!.field_diff.dup_of.after).toHaveLength(1);
      const c = await writeRun(tx, readRun(full), { gitCommit: null, reason: 'test' });
      expect(c.inserted).toEqual({ runs: 0, items: 0, groups: 0, reviews: 0, imports: 0 });
    });
  });

  it('stops: supersedes a run that does not exist; a bad or failed dup flag file; the table checks hold', async () => {
    await rolledBack(async (tx) => {
      await setup(tx);
      const bad = readRun(copyRun(FIX2, (d) => editJson2(join(d, 'run.json'), (x) => { x.supersedes = 'DR-NOPE'; })));
      expect((await checkRunAgainstDb(tx, bad)).stops).toEqual(['supersedes DR-NOPE: no such run in the CMS']);
      const f = readRun(copyRun(FIX2, (d) => editJson2(join(d, 'dupcheck/dupcheck.json'), (x) => {
        x.pairs.push({ kind: 'micro_concept', a: { concept_id: EQ, group_id: 'G2' }, b: { concept_id: EQ, group_id: 'G4' }, reason: 'x', suggested_owner: EQ });
        x.pairs.push({ kind: 'micro_concept', a: { concept_id: EQ, group_id: 'G99' }, b: { concept_id: CU, group_id: 'G1' }, reason: 'x', suggested_owner: CU });
      })));
      expect(f.stops).toEqual(expect.arrayContaining([
        `dupcheck/dupcheck.json: pair 2 (${EQ} G2 / ${EQ} G4): both groups are under the same concept`,
        `dupcheck/dupcheck.json: pair 3 (${EQ} G99 / ${CU} G1): ${EQ} G99 is not a micro-concept group of this run`]));
      const failed = readRun(copyRun(FIX2, (d) => editJson2(join(d, 'dupcheck/dupcheck.json'), (x) => { x.status = 'failed'; })));
      expect(failed.stops).toContain('dupcheck/dupcheck.json: status failed (redo the duplicate check first)');
      const missing = readRun(copyRun(FIX2, (d) => rmSync(join(d, 'dupcheck'), { recursive: true })));
      expect(missing.stops).toContain('dupcheck/dupcheck.json is missing (the run has a duplicate-check step; run dupcheck.py first)');
      await fails(tx, (sp) => sp`update cms.cms_discovery_groups set dup_of = '{}'::jsonb where run_id = 'FIXTURE-DR-1'`, /dup_of_array/);
      await fails(tx, (sp) => sp`update cms.cms_discovery_runs set status = 'superseded' where run_id = 'FIXTURE-DR-1'`, /cms_discovery_runs_superseded/);
      await fails(tx, (sp) => sp`update cms.cms_discovery_runs set status = 'gone' where run_id = 'FIXTURE-DR-1'`, /status_check/);
    });
  });
});

// ---------------------------------------------------------------- step 6 design v1.5: name and type from the merge
describe('step 6 v1.5: items without a name or type; groups named and typed by the merge', () => {
  it('stores the compact items as written and the merge name and type in chosen; Accept uses them, or Sambit\'s edits', async () => {
    await rolledBack(async (tx, h) => {
      await setup(tx);
      await writeRun(tx, readRun(FIX2), { gitCommit: null, reason: 'test' });
      const items = await tx`select payload from cms.cms_discovery_items where run_id = ${R2} and kind = 'micro_concept'`;
      expect(items).toHaveLength(13);
      expect(items.every((i) => !('name' in i.payload) && !('type' in i.payload) && typeof i.payload.is_base_skill === 'boolean')).toBe(true);
      expect(Object.keys(items[0]!.payload.sample).sort()).toEqual(['correct', 'needs_picture', 'options', 'picture_description', 'stem', 'wrong_tags']);
      const [g2] = await tx`select group_pk, chosen from cms.cms_discovery_groups where run_id = ${R2} and concept_id = ${EQ} and group_id = 'G2'`;
      expect(g2!.chosen).toMatchObject({ name: 'Adds the same number to both terms', type: 'misconception', from: 'B' });
      const [g5] = await tx`select group_pk from cms.cms_discovery_groups where run_id = ${R2} and concept_id = ${EQ} and group_id = 'G5'`;
      await h.as();
      const [a] = await tx`select cms.cms_accept_discovery_group(${g2!.group_pk}, '{}'::jsonb) as r`;
      const [b] = await tx`select cms.cms_accept_discovery_group(${g5!.group_pk}, ${tx.json({ name: 'Simplest form in one step', type: 'shortcut' } as never)}) as r`;
      await h.owner();
      const made = await tx`select micro_id, name, type from cms.cms_micro_concepts where micro_id in (${a!.r.micro_id}, ${b!.r.micro_id}) order by micro_id`;
      expect(made.map((m) => [m.name, m.type])).toEqual([['Adds the same number to both terms', 'misconception'], ['Simplest form in one step', 'shortcut']]);
      expect(b!.r.edited).toEqual({ name: { before: 'Simplest form needs the highest common factor', after: 'Simplest form in one step' },
        type: { before: 'hidden_rule', after: 'shortcut' } });
    });
  });
});

const FIX3 = join(import.meta.dirname, 'fixtures/discovery-run-3');
const R3 = 'FIXTURE-DR-3';
const g3 = async (tx: Tx, concept: string, gid: string) =>
  (await tx`select * from cms.cms_discovery_groups where run_id = ${R3} and concept_id = ${concept} and kind = 'micro_concept' and group_id = ${gid}`)[0]!;
const Q = (stem: string, correct = 'A') => ({ stem, options: { A: '4/10', B: '4/7', C: '3/6', D: '2/10' }, correct,
  wrong_tags: Object.fromEntries(['A', 'B', 'C', 'D'].filter((l) => l !== correct).map((l) => [l, `slip ${l}`])), needs_picture: false, picture_description: '', problem: '' });
const qFile = (rows: unknown[], runId = R3) => { const d = mkdtempSync(join(tmpdir(), 'dq-')); const f = join(d, 'questions.json');
  writeFileSync(f, JSON.stringify({ run_id: runId, status: 'ok', prompt: { version: 'v1', sha256: 'abc' }, model: 'claude-sonnet-5-5', at: '2026-12-17T10:00:00Z', questions: rows }));
  return readQuestions(f, runId); };

describe('step 6 v1.6 / 0074: examples stay on the group; one question per accepted group', () => {
  it('stores the v1.6 items (example, no sample) and the "use" item text in chosen; Accept does not copy the example into the micro-concept', async () => {
    await rolledBack(async (tx, h) => {
      await setup(tx);
      const r = await writeRun(tx, readRun(FIX3), { gitCommit: null, reason: 'test' });
      expect(r.inserted.groups).toBe(11);
      const items = await tx`select payload from cms.cms_discovery_items where run_id = ${R3} and kind = 'micro_concept'`;
      expect(items.every((i) => typeof i.payload.example === 'string' && !('sample' in i.payload))).toBe(true);
      const g2 = await g3(tx, EQ, 'G2');
      expect(g2.chosen).toMatchObject({ name: 'Adds the same number to both terms', type: 'misconception', from: 'B', use_index: 1, example: expect.stringContaining('Aman writes 2/5') });
      expect(g2.question).toBeNull();
      await h.as();
      const [a] = await tx`select cms.cms_accept_discovery_group(${g2.group_pk}, '{}'::jsonb) as r`;
      await h.owner();
      const [m] = await tx`select to_jsonb(m) as j from cms.cms_micro_concepts m where micro_id = ${a!.r.micro_id}`;
      expect(m!.j).toMatchObject({ name: 'Adds the same number to both terms', statement: g2.chosen.statement, type: 'misconception', status: 'proposed' });
      expect(JSON.stringify(m!.j)).not.toContain('Aman writes');           // the example stays with the group
      expect((await g3(tx, EQ, 'G2')).chosen.example).toBe(g2.chosen.example);
    });
  });

  it('loads questions on accepted groups only (audited, one import row); a re-run writes nothing; pending groups, other runs and bad shapes are stopped', async () => {
    await rolledBack(async (tx, h) => {
      await setup(tx);
      await writeRun(tx, readRun(FIX3), { gitCommit: null, reason: 'test' });
      const [ga, gb, gp] = [await g3(tx, EQ, 'G2'), await g3(tx, EQ, 'G3'), await g3(tx, EQ, 'G4')];
      await h.as();
      await tx`select cms.cms_accept_discovery_group(${ga.group_pk}, '{}'::jsonb)`;
      await tx`select cms.cms_accept_discovery_group(${gb.group_pk}, '{}'::jsonb)`;
      await h.owner();
      const row = (g: typeof ga, stem: string, correct?: string) => ({ group_pk: Number(g.group_pk), group_id: g.group_id, concept_id: g.concept_id, question: Q(stem, correct), flags: [] as string[] });
      const rev0 = await maxReview(tx);
      const inp = qFile([row(ga, 'Which is equal to 2/5?'), { ...row(gb, 'Fill the box: 3/4 = ?/8', 'C'), flags: ['problem: check the example'] }]);
      expect(inp.stops).toEqual([]);
      const res = await writeQuestions(tx, inp, { gitCommit: null, reason: 'test', write: true });
      expect(res).toMatchObject({ set: 2, skipped_has_question: 0, reviews: 2, stops: [] });
      const q = (await g3(tx, EQ, 'G2')).question;
      expect(q).toMatchObject({ stem: 'Which is equal to 2/5?', correct: 'A', prompt_version: 'v1', prompt_sha256: 'abc', model: 'claude-sonnet-5-5', written_at: '2026-12-17T10:00:00Z' });
      expect((await g3(tx, EQ, 'G3')).question.flags).toEqual(['problem: check the example']);
      const revs = await tx`select target_id, action, by_label, field_diff from cms.cms_reviews where review_id > ${rev0} order by review_id`;
      expect(revs.map((x) => [x.action, x.by_label])).toEqual([['edit_catalogue', 'discovery:load-questions'], ['edit_catalogue', 'discovery:load-questions']]);
      expect(revs[0]!.field_diff.question.before).toBeNull();
      const [imp] = await tx`select kind, options from cms.cms_imports where import_id = ${res.importId}`;
      expect(imp).toMatchObject({ kind: 'discovery', options: { run_id: R3, step: 'questions' } });
      // re-run: nothing written
      const again = await writeQuestions(tx, inp, { gitCommit: null, reason: 'test', write: true });
      expect(again).toMatchObject({ set: 0, skipped_has_question: 2, reviews: 0, importId: null });
      expect(await maxReview(tx)).toBe(rev0 + 2);
      // a pending group, a group of another run
      const g1r1 = await group(tx, EQ, 'micro_concept', 'G1');
      const bad = await writeQuestions(tx, qFile([row(gp, 'x?'), { ...row(g1r1, 'y?'), group_id: g1r1.group_id }]), { gitCommit: null, reason: 'test', write: true });
      expect(bad.stops.join('\n')).toMatch(/status pending \(only accepted groups get a question\)[\s\S]*belongs to run FIXTURE-DR-1/);
      expect(bad.set).toBe(0);
      expect((await g3(tx, EQ, 'G4')).question).toBeNull();
      // the table check and the file check
      await fails(tx, (sp) => sp`update cms.cms_discovery_groups set question = '[]'::jsonb where group_pk = ${gp.group_pk}`, /cms_discovery_groups_question_object/);
      expect(qFile([{ ...row(gp, 'z?'), question: { ...Q('z?'), wrong_tags: {} } }]).stops[0]).toContain('no tag for wrong option(s) B, C, D');
    });
  });
});

// ---------------------------------------------------------------- step 8 (0075): merged record + question; re-deciding; Edit
const trapG = async (tx: Tx, concept: string, gid: string) =>
  (await tx`select * from cms.cms_discovery_groups where run_id = ${R3} and concept_id = ${concept} and kind = 'speed_trap' and group_id = ${gid}`)[0]!;
const QT = (stem: string, correct = 'B') => ({ ...Q(stem, correct), quick_check: 'halve, then halve again' });
const recRow = (g: Record<string, unknown>, final: Record<string, unknown>, question: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  ({ group_pk: Number(g.group_pk), group_id: g.group_id, concept_id: g.concept_id, kind: g.kind, final, question, problem: '', flags: [] as string[], ...extra });
const recFile = (rows: unknown[], runId = R3, v = 'v1', extra: Record<string, unknown> = {}) => { const d = mkdtempSync(join(tmpdir(), 'dr-')); const f = join(d, 'records.json');
  writeFileSync(f, JSON.stringify({ run_id: runId, status: 'ok', prompts: { record: { version: v, sha256: v === 'v1' ? 'r1' : `r${v}` }, trap: { version: v, sha256: v === 'v1' ? 't1' : `t${v}` } },
    model: 'claude-sonnet-5-5', effort: 'low', at: '2026-12-17T18:00:00Z', records: rows, ...extra }));
  return readRecords(f, runId); };
const MERGED = 'Know how to add the same number to both terms? No: multiply both terms by the same number, because adding changes the size.';
async function setup3(tx: Tx) { await setup(tx); await writeRun(tx, readRun(FIX3), { gitCommit: null, reason: 'test' }); }
const one = async (tx: Tx, q: postgres.PendingQuery<postgres.Row[]>) => (await q)[0]!.r;

describe('step 8 / 0075: merged records and questions', () => {
  it('STEP 11: a Gemini records file: the model id on every stored record and record_model in the import note (no migration)', async () => {
    await rolledBack(async (tx) => {
      await setup3(tx);
      const gp = await g3(tx, EQ, 'G3');
      const inp = recFile([{ ...recRow(gp, { statement: 'When the terms get smaller, divide both by the same number.', example: 'Fill 6/9 = ?/3: 2.', note: '' }, Q('6/9 = ?/3', 'C')),
        record_model: 'gemini-flash', model_id: 'gemini-3.8-flash' }], R3, 'v1', { model: 'gemini-3.8-flash', record_model: 'gemini-flash' });
      expect(inp.stops).toEqual([]);
      const res = await writeRecords(tx, inp, { gitCommit: null, reason: 'test', write: true });
      expect(res.groups).toBe(1);
      const g = await g3(tx, EQ, 'G3');
      expect([g.final.model, g.question.model]).toEqual(['gemini-3.8-flash', 'gemini-3.8-flash']);
      expect((await tx`select options from cms.cms_imports where import_id = ${res.importId}`)[0]!.options)
        .toMatchObject({ step: 'records', model: 'gemini-3.8-flash', record_model: 'gemini-flash' });
    });
  });
  it('loads final + question on pending, accepted and trap groups (only where NULL, audited, one import row); rejected groups are left out; a re-run writes nothing; the micro-concept is not changed', async () => {
    await rolledBack(async (tx, h) => {
      await setup3(tx);
      const [gp, ga, gr, t1] = [await g3(tx, EQ, 'G3'), await g3(tx, EQ, 'G2'), await g3(tx, EQ, 'G4'), await trapG(tx, EQ, 'T1')];
      await h.as();
      const acc = await one(tx, tx`select cms.cms_accept_discovery_group(${ga.group_pk}, '{}'::jsonb) as r`);
      await tx`select cms.cms_reject_discovery_group(${gr.group_pk}, 'not this one')`;
      await h.owner();
      const [m0] = await tx`select to_jsonb(m) j from cms.cms_micro_concepts m where micro_id = ${acc.micro_id}`;
      const exp = await exportOpenGroups(tx, R3);
      expect(exp.groups.some((g) => g.group_pk === Number(gr.group_pk))).toBe(false);
      expect(exp.n_rejected_skipped).toBe(1);
      const e2 = exp.groups.find((g) => g.group_pk === Number(ga.group_pk))!;
      expect(e2.items.map((i: { model: string }) => i.model)).toEqual(['claude', 'gemini']);
      expect(e2.items[0].payload.statement).toEqual(expect.any(String));
      const rev0 = await maxReview(tx);
      const inp = recFile([
        recRow(gp, { statement: 'Know how to find the missing term when the terms get smaller.', example: 'Fill 6/9 = ?/3: divide both by 3, so 2.', note: '' }, Q('6/9 = ?/3', 'C')),
        recRow(ga, { statement: MERGED, example: 'Aman writes 2/5 = 4/7.', note: 'the two items disagree on the example' }, Q('Which is equal to 2/5?', 'D'), { flags: ['note'] }),
        recRow(gr, { statement: 'x', example: 'y', note: '' }, Q('rejected?')),
        recRow(t1, { scenario: 'Scaling to a bigger denominator', clue: 'the denominators are multiples', lengthy_way: 'list multiples', quick_way: 'divide the denominators', holds_when: 'always for multiples', example: '2/3 = ?/12: 12 ÷ 3 = 4, so 8', rule: 'Find the multiplier first.', note: '' },
          QT('2/3 = ?/12')),
      ]);
      expect(inp.stops).toEqual([]);
      const res = await writeRecords(tx, inp, { gitCommit: null, reason: 'test', write: true });
      expect(res).toMatchObject({ groups: 3, set_final: 3, set_question: 3, skipped_rejected: 1, skipped_has_both: 0, reviews: 3, stops: [] });
      expect((await tx`select options from cms.cms_imports where import_id = ${res.importId}`)[0]!.options)
        .toMatchObject({ step: 'records', model: 'claude-sonnet-5-5', record_model: 'claude' });   // STEP 11: older files (no record_model) are Claude
      const a = await g3(tx, EQ, 'G2');
      expect(a.final).toMatchObject({ statement: MERGED, note: 'the two items disagree on the example', flags: ['note'], prompt_version: 'v1', prompt_sha256: 'r1', model: 'claude-sonnet-5-5' });
      expect(a.question).toMatchObject({ stem: 'Which is equal to 2/5?', correct: 'D' });
      expect(a.chosen).toEqual(ga.chosen);                      // the merge output is unchanged
      expect(a.status).toBe('accepted');
      expect((await trapG(tx, EQ, 'T1')).question).toMatchObject({ quick_check: 'halve, then halve again', prompt_sha256: 't1' });
      expect((await g3(tx, EQ, 'G4')).final).toBeNull();
      const [m1] = await tx`select to_jsonb(m) j from cms.cms_micro_concepts m where micro_id = ${acc.micro_id}`;
      expect(m1!.j).toEqual(m0!.j);                               // accepted: only attached, the micro-concept is unchanged
      const revs = await tx`select by_label, field_diff from cms.cms_reviews where review_id > ${rev0} order by review_id`;
      expect(revs.map((r) => r.by_label)).toEqual(['discovery:load-records', 'discovery:load-records', 'discovery:load-records']);
      expect(revs[0]!.field_diff.final.before).toBeNull();
      const again = await writeRecords(tx, inp, { gitCommit: null, reason: 'test', write: true });
      expect(again).toMatchObject({ groups: 0, skipped_has_both: 3, reviews: 0, importId: null });
      const [c] = await tx`select n_accepted, n_rejected, n_no_record, n_problem from cms.cms_discovery_concepts where run_id = ${R3} and concept_id = ${EQ}`;
      expect(c).toEqual({ n_accepted: 1, n_rejected: 1, n_no_record: 3 + 1, n_problem: 1 });  // G1 G5 G6 + T2 have none; G2 has a note
    });
  });

  it('stops: a wrong kind, another run, a long statement, a bad question, a trap without quick_check', async () => {
    await rolledBack(async (tx) => {
      await setup3(tx);
      const [gp, t1] = [await g3(tx, EQ, 'G3'), await trapG(tx, EQ, 'T1')];
      const long = Array(31).fill('word').join(' ');
      const bad = recFile([recRow(gp, { statement: long, example: 'e' }, { ...Q('q?'), options: { A: '1', B: '1', C: '2', D: '3' } }),
        recRow(t1, { scenario: 's', quick_way: 'q', rule: 'r' }, Q('t?'))]);
      expect(bad.stops.join('\n')).toMatch(/statement has 31 words[\s\S]*two options are the same[\s\S]*no quick_check/);
      const g1r1 = await group(tx, EQ, 'micro_concept', 'G1');
      const r = await writeRecords(tx, recFile([recRow({ ...gp, kind: 'speed_trap' }, { scenario: 's', quick_way: 'q', rule: 'r' }, QT('x?')),
        recRow(g1r1, { statement: 's', example: 'e' }, Q('y?'))]), { gitCommit: null, reason: 'test', write: true });
      expect(r.stops.join('\n')).toMatch(/is a micro_concept group, the record a speed_trap record[\s\S]*belongs to run FIXTURE-DR-1/);
      expect(r.groups).toBe(0);
      await fails(tx, (sp) => sp`update cms.cms_discovery_groups set final = '"x"'::jsonb where group_pk = ${gp.group_pk}`, /cms_discovery_groups_final_object/);
    });
  });

  it('Accept uses the merged statement; Edit on an accepted group writes name/type/statement to its MCR and keeps example/question on the group; audited', async () => {
    await rolledBack(async (tx, h) => {
      await setup3(tx);
      const ga = await g3(tx, EQ, 'G2');
      await writeRecords(tx, recFile([recRow(ga, { statement: MERGED, example: 'Aman writes 2/5 = 4/7.', note: '' }, Q('Which is equal to 2/5?', 'D'))]), { gitCommit: null, reason: 'test', write: true });
      await h.as();
      const a = await one(tx, tx`select cms.cms_accept_discovery_group(${ga.group_pk}, '{}'::jsonb) as r`);
      const [m] = await tx`select statement from cms.cms_micro_concepts where micro_id = ${a.micro_id}`;
      expect(m!.statement).toBe(MERGED);
      const r0 = await maxReview(tx);
      const q2 = Q('Which fraction equals 2/5?', 'B');
      const e = await one(tx, tx`select cms.cms_edit_discovery_group(${ga.group_pk}, ${tx.json({ name: 'Adds instead of multiplying', statement: 'Multiply both terms; never add.', example: 'Riya writes 2/5 = 3/6.', question: q2 } as never)}, 'tidy') as r`);
      expect(e).toMatchObject({ changed: true, written_to: a.micro_id });
      expect(Object.keys(e.edited).sort()).toEqual(['example', 'name', 'question', 'statement']);
      const same = await one(tx, tx`select cms.cms_edit_discovery_group(${ga.group_pk}, ${tx.json({ example: 'Riya writes 2/5 = 3/6.' } as never)}, null) as r`);
      expect(same.changed).toBe(false);
      await fails(tx, (sp) => sp`select cms.cms_edit_discovery_group(${ga.group_pk}, ${sp.json({ question: { stem: 'x' } } as never)}, null)`, /A question needs a stem/);
      await fails(tx, (sp) => sp`select cms.cms_edit_discovery_group(${ga.group_pk}, ${sp.json({ ceiling: 'Simple' } as never)}, null)`, /Field "ceiling" can't be edited here/);
      await fails(tx, (sp) => sp`select cms.cms_edit_discovery_group(${ga.group_pk}, ${sp.json({ type: 'base_skill' } as never)}, null)`, /already has a base skill \(MCR-9801\)/);
      await h.owner();
      const [m2] = await tx`select name, statement, type from cms.cms_micro_concepts where micro_id = ${a.micro_id}`;
      expect(m2).toEqual({ name: 'Adds instead of multiplying', statement: 'Multiply both terms; never add.', type: 'misconception' });
      const g = await g3(tx, EQ, 'G2');
      expect(g.review_edits).toMatchObject({ example: 'Riya writes 2/5 = 3/6.', question: { stem: 'Which fraction equals 2/5?' } });
      expect(g.final.statement).toBe(MERGED);                     // the model's record is never changed
      expect(g.question.stem).toBe('Which is equal to 2/5?');
      const aud = await tx`select target_table, reason from cms.cms_reviews where review_id > ${r0} order by review_id`;
      expect(aud).toEqual([{ target_table: 'cms_micro_concepts', reason: 'tidy' }, { target_table: 'cms_discovery_groups', reason: 'tidy' }]);
    });
  });

  it('Reject on an accepted group retires its MCR (linked questions unchanged); Accept again brings the SAME MCR back as proposed with the current text', async () => {
    await rolledBack(async (tx, h) => {
      await setup3(tx);
      const ga = await g3(tx, EQ, 'G2');
      await h.as();
      const a = await one(tx, tx`select cms.cms_accept_discovery_group(${ga.group_pk}, '{}'::jsonb) as r`);
      await h.owner();
      const [qid] = await tx`select question_id from cms.cms_questions order by question_id limit 1`;
      if (qid) await tx`insert into cms.cms_question_micro_concepts (question_id, micro_id, role, source) values (${qid.question_id}, ${a.micro_id}, 'secondary', 'manual')`;
      const links0 = await tx`select * from cms.cms_question_micro_concepts where micro_id = ${a.micro_id}`;
      const n0 = await nMicro(tx);
      await h.as();
      const rj = await one(tx, tx`select cms.cms_reject_discovery_group(${ga.group_pk}, 'duplicate of G3') as r`);
      await h.owner();
      expect(rj).toMatchObject({ changed: true, status: 'rejected', retired: a.micro_id });
      expect((await tx`select status from cms.cms_micro_concepts where micro_id = ${a.micro_id}`)[0]!.status).toBe('retired');
      expect(await tx`select * from cms.cms_question_micro_concepts where micro_id = ${a.micro_id}`).toEqual(links0);
      expect(await g3(tx, EQ, 'G2')).toMatchObject({ status: 'rejected', note: 'duplicate of G3', result_micro_id: a.micro_id });
      await h.as();
      // 0076: Edit on a rejected group saves on the group only; the retired MCR is not touched
      const [m0] = await tx`select to_jsonb(m) j from cms.cms_micro_concepts m where micro_id = ${a.micro_id}`;
      const ed = await one(tx, tx`select cms.cms_edit_discovery_group(${ga.group_pk}, ${tx.json({ statement: 'Multiply both terms by the same number.', example: 'x', question: Q('Which is equal to 3/4?', 'B') } as never)}, 'fix before re-accepting') as r`);
      expect(ed).toMatchObject({ changed: true, status: 'rejected', written_to: null });
      await h.owner();
      expect((await tx`select to_jsonb(m) j from cms.cms_micro_concepts m where micro_id = ${a.micro_id}`)[0]!.j).toEqual(m0!.j);
      expect((await g3(tx, EQ, 'G2')).review_edits).toMatchObject({ statement: 'Multiply both terms by the same number.', example: 'x', question: { stem: 'Which is equal to 3/4?' } });
      const [au] = await tx`select reason, field_diff from cms.cms_reviews where target_table = 'cms_discovery_groups' order by review_id desc limit 1`;
      expect(au).toMatchObject({ reason: 'fix before re-accepting', field_diff: { status: 'rejected', written_to: null } });
      await h.as();
      const b = await one(tx, tx`select cms.cms_accept_discovery_group(${ga.group_pk}, ${tx.json({ name: 'Adds the same number again' } as never)}) as r`);
      await h.owner();
      expect(b).toMatchObject({ changed: true, restored: true, micro_id: a.micro_id });
      expect(await nMicro(tx)).toBe(n0);
      expect((await tx`select status, name, statement from cms.cms_micro_concepts where micro_id = ${a.micro_id}`)[0]).toEqual({ status: 'proposed', name: 'Adds the same number again', statement: 'Multiply both terms by the same number.' });
      expect((await g3(tx, EQ, 'G2')).review_edits).toMatchObject({ name: 'Adds the same number again', statement: 'Multiply both terms by the same number.', example: 'x' });
      const acts = await tx`select action from cms.cms_reviews where target_id = ${a.micro_id} order by review_id`;
      expect(acts.map((x) => x.action)).toEqual(['create', 'edit_catalogue', 'restore']);
    });
  });

  it('Accept as existing: keep the text, or replace the statement (audited); Reject unlinks and leaves the existing MCR; a rejected group can be accepted as new', async () => {
    await rolledBack(async (tx, h) => {
      await setup3(tx);
      const g1 = await g3(tx, EQ, 'G1');
      await h.as();
      const k = await one(tx, tx`select cms.cms_accept_discovery_group_existing(${g1.group_pk}, null, null, null) as r`);
      expect(k).toMatchObject({ status: 'accepted_existing', micro_id: 'MCR-9801', statement_replaced: false });
      await fails(tx, (sp) => sp`select cms.cms_edit_discovery_group(${g1.group_pk}, ${sp.json({ statement: 'new' } as never)}, null)`, /accepted as existing \(MCR-9801\)/);
      const ok = await one(tx, tx`select cms.cms_edit_discovery_group(${g1.group_pk}, ${tx.json({ example: 'Half of a square.' } as never)}, null) as r`);
      expect(ok.changed).toBe(true);
      await tx`select cms.cms_reject_discovery_group(${g1.group_pk}, 'wrong link')`;
      await h.owner();
      expect(await g3(tx, EQ, 'G1')).toMatchObject({ status: 'rejected', result_micro_id: null });
      expect((await tx`select status from cms.cms_micro_concepts where micro_id = 'MCR-9801'`)[0]!.status).toBe('proposed');
      await h.as();
      const rep = await one(tx, tx`select cms.cms_accept_discovery_group_existing(${g1.group_pk}, null, 'use the merged one', 'Know how to find a half: two equal parts, one shaded.') as r`);
      await h.owner();
      expect(rep.statement_replaced).toBe(true);
      expect((await tx`select statement from cms.cms_micro_concepts where micro_id = 'MCR-9801'`)[0]!.statement).toBe('Know how to find a half: two equal parts, one shaded.');
      const [au] = await tx`select field_diff from cms.cms_reviews where target_id = 'MCR-9801' order by review_id desc limit 1`;
      expect(au!.field_diff.statement).toEqual({ before: 'Find equivalent fractions.', after: 'Know how to find a half: two equal parts, one shaded.' });
      // a rejected micro-concept group with nothing of its own: Accept mints a new MCR
      const g6 = await g3(tx, EQ, 'G6');
      await h.as();
      await tx`select cms.cms_reject_discovery_group(${g6.group_pk}, null)`;
      const n = await one(tx, tx`select cms.cms_accept_discovery_group(${g6.group_pk}, '{}'::jsonb) as r`);
      await h.owner();
      expect(n).toMatchObject({ changed: true, restored: false, micro_id: expect.stringMatching(/^MCR-/) });
    });
  });

  it('speed traps: Reject after Accept retires the SPT; Accept again restores it; Edit writes the trap fields to the SPT', async () => {
    await rolledBack(async (tx, h) => {
      await setup3(tx);
      const t1 = await trapG(tx, EQ, 'T1');
      await h.as();
      const a = await one(tx, tx`select cms.cms_accept_trap_group(${t1.group_pk}, '{}'::jsonb) as r`);
      const e = await one(tx, tx`select cms.cms_edit_discovery_group(${t1.group_pk}, ${tx.json({ rule: 'Divide the denominators first.', question: QT('2/3 = ?/12') } as never)}, null) as r`);
      expect(e).toMatchObject({ changed: true, written_to: a.spt_id });
      await fails(tx, (sp) => sp`select cms.cms_edit_discovery_group(${t1.group_pk}, ${sp.json({ name: 'x' } as never)}, null)`, /Field "name" can't be edited here/);
      const r = await one(tx, tx`select cms.cms_reject_discovery_group(${t1.group_pk}, 'not a trap') as r`);
      expect(r.retired).toBe(a.spt_id);
      const b = await one(tx, tx`select cms.cms_accept_trap_group(${t1.group_pk}, '{}'::jsonb) as r`);
      await h.owner();
      expect(b).toMatchObject({ restored: true, spt_id: a.spt_id });
      expect((await tx`select status, rule from cms.cms_speed_traps where spt_id = ${a.spt_id}`)[0]).toEqual({ status: 'proposed', rule: 'Divide the denominators first.' });
    });
  });

  it('0076: Edit on a rejected speed trap saves on the group only (the retired SPT keeps its text); Accept again restores the SPT with the edit', async () => {
    await rolledBack(async (tx, h) => {
      await setup3(tx);
      const t1 = await trapG(tx, EQ, 'T1');
      await h.as();
      const a = await one(tx, tx`select cms.cms_accept_trap_group(${t1.group_pk}, '{}'::jsonb) as r`);
      await tx`select cms.cms_reject_discovery_group(${t1.group_pk}, null)`;
      await h.owner();
      const [s0] = await tx`select to_jsonb(s) j from cms.cms_speed_traps s where spt_id = ${a.spt_id}`;
      await h.as();
      const e = await one(tx, tx`select cms.cms_edit_discovery_group(${t1.group_pk}, ${tx.json({ rule: 'Check the denominators first.' } as never)}, null) as r`);
      expect(e).toMatchObject({ changed: true, status: 'rejected', written_to: null });
      await fails(tx, (sp) => sp`select cms.cms_edit_discovery_group(${t1.group_pk}, ${sp.json({ rule: '' } as never)}, null)`, /needs a scenario, a quick way and a rule/);
      await h.owner();
      expect((await tx`select to_jsonb(s) j from cms.cms_speed_traps s where spt_id = ${a.spt_id}`)[0]!.j).toEqual(s0!.j);
      await h.as();
      const b = await one(tx, tx`select cms.cms_accept_trap_group(${t1.group_pk}, '{}'::jsonb) as r`);
      await h.owner();
      expect(b).toMatchObject({ restored: true, spt_id: a.spt_id });
      expect((await tx`select status, rule from cms.cms_speed_traps where spt_id = ${a.spt_id}`)[0]).toEqual({ status: 'proposed', rule: 'Check the denominators first.' });
    });
  });

  it('cms_reader cannot edit; another user is refused; no bank question is ever created', async () => {
    await expect(reader`select cms.cms_edit_discovery_group(1, '{}'::jsonb, null)`).rejects.toThrow(/permission denied/);
    await expect(reader`select cms.cms_accept_discovery_group_existing(1, null, null, null)`).rejects.toThrow(/permission denied/);
    await rolledBack(async (tx, h) => {
      await setup3(tx);
      const ga = await g3(tx, EQ, 'G2');
      const q0 = Number((await tx`select count(*)::int n from cms.cms_questions`)[0]!.n);
      await h.as('00000000-0000-0000-0000-000000000123');
      await fails(tx, (sp) => sp`select cms.cms_edit_discovery_group(${ga.group_pk}, '{}'::jsonb, null)`, /Only the CMS admin/);
      await h.as();
      await tx`select cms.cms_accept_discovery_group(${ga.group_pk}, ${tx.json({ question: Q('Which is equal to 2/5?') } as never)})`;
      await h.owner();
      expect(Number((await tx`select count(*)::int n from cms.cms_questions`)[0]!.n)).toBe(q0);
      expect((await g3(tx, EQ, 'G2')).review_edits.question.stem).toBe('Which is equal to 2/5?');
    });
  });
});

describe('step 10 / 0077: record v2 titles and --replace', () => {
  const TRAP2 = { scenario: 'When the new denominator is a multiple of the old one, find the multiplier first instead of listing multiples.',
    clue: 'The bigger denominator is a multiple.', lengthy_way: 'List multiples.', quick_way: 'Divide the denominators.', holds_when: 'Works when: a multiple. Does not work when: not a multiple.',
    example: 'Question: 2/3 = ?/12. Lengthy way: list. Quick way: 12 ÷ 3 = 4, 2 × 4 = 8. Both give 8.', rule: 'Find the multiplier first.', note: '' };
  const V2 = (name: string) => ({ name, statement: 'Know how to keep a fraction equal: multiply the top and the bottom by the same number, because that keeps the size.',
    example: 'Question: 2/5 = ?/10. Answer: 4. Right way: times 2 on both. Common wrong way: adds 5, which gives 7, because a child adds.', note: '' });

  it('--replace: only older records of groups without edits (pending, accepted, trap); new groups get one; audited before → after; the MCR is untouched; a re-run writes nothing', async () => {
    await rolledBack(async (tx, h) => {
      await setup3(tx);
      const [gp, ga, ge, g1, t1] = [await g3(tx, EQ, 'G3'), await g3(tx, EQ, 'G2'), await g3(tx, EQ, 'G5'), await g3(tx, EQ, 'G1'), await trapG(tx, EQ, 'T1')];
      const v1 = recFile([recRow(gp, { statement: 'old p', example: 'e', note: '' }, Q('p?')), recRow(ga, { statement: 'old a', example: 'e', note: '' }, Q('a?')),
        recRow(ge, { statement: 'old e', example: 'e', note: '' }, Q('e?')), recRow(t1, { ...TRAP2, scenario: 'old trap' }, QT('t?'))]);
      expect((await writeRecords(tx, v1, { gitCommit: null, reason: 'v1', write: true })).groups).toBe(4);
      await h.as();
      const acc = await one(tx, tx`select cms.cms_accept_discovery_group(${ga.group_pk}, '{}'::jsonb) as r`);
      await tx`select cms.cms_edit_discovery_group(${ge.group_pk}, ${tx.json({ statement: 'my own statement' } as never)}, null)`;
      await h.owner();
      const [m0] = await tx`select to_jsonb(m) j from cms.cms_micro_concepts m where micro_id = ${acc.micro_id}`;
      const v2 = recFile([recRow(gp, V2('When a fraction must stay equal, multiply the top and bottom by the same number.'), Q('p2?', 'A')),
        recRow(ga, V2('When you scale a fraction, never add the same number to the top and bottom.'), Q('a2?', 'C')),
        recRow(ge, V2('An edited group keeps its record.'), Q('e2?')), recRow(g1, V2('Plain case: two equal parts make halves.'), Q('g1?')),
        recRow(t1, TRAP2, QT('t2?', 'D'))], R3, 'v2');
      expect(v2.stops).toEqual([]);
      const plain = await writeRecords(tx, v2, { gitCommit: null, reason: 'no replace', write: false });
      expect(plain).toMatchObject({ skipped_has_both: 4, replaced: 0 });
      const chk = await writeRecords(tx, v2, { gitCommit: null, reason: 'check', write: false, replace: true });
      expect(chk).toMatchObject({ replaced: 3, skipped_edited: 1, skipped_not_older: 0, stops: [] });
      const rev0 = await maxReview(tx);
      const res = await writeRecords(tx, v2, { gitCommit: null, reason: 'v1 → v2', write: true, replace: true });
      expect(res).toMatchObject({ groups: 4, replaced: 3, skipped_edited: 1, reviews: 4 });
      expect((await g3(tx, EQ, 'G3')).final).toMatchObject({ name: 'When a fraction must stay equal, multiply the top and bottom by the same number.', prompt_version: 'v2' });
      expect((await g3(tx, EQ, 'G3')).question).toMatchObject({ stem: 'p2?', prompt_version: 'v2' });
      expect((await g3(tx, EQ, 'G1')).final).toMatchObject({ name: 'Plain case: two equal parts make halves.' });
      expect((await g3(tx, EQ, 'G5')).final).toMatchObject({ statement: 'old e', prompt_version: 'v1' });
      expect((await trapG(tx, EQ, 'T1')).final).toMatchObject({ scenario: TRAP2.scenario, prompt_version: 'v2' });
      const [m1] = await tx`select to_jsonb(m) j from cms.cms_micro_concepts m where micro_id = ${acc.micro_id}`;
      expect(m1!.j).toEqual(m0!.j);
      const ra = await tx`select field_diff from cms.cms_reviews where review_id > ${rev0} and field_diff ? 'replace' order by review_id`;
      expect(ra).toHaveLength(3);
      expect(ra[0]!.field_diff.final.before).toMatchObject({ statement: expect.any(String), prompt_version: 'v1' });
      expect(ra[0]!.field_diff.replace).toEqual({ from: 'v1', to: 'v2' });
      const again = await writeRecords(tx, v2, { gitCommit: null, reason: 'again', write: true, replace: true });
      expect(again).toMatchObject({ groups: 0, replaced: 0, skipped_edited: 1, skipped_not_older: 4, importId: null });
      const exp = await exportOpenGroups(tx, R3);
      expect(exp.groups.find((g) => g.group_pk === Number(ge.group_pk))).toMatchObject({ final_prompt_version: 'v1', has_edits: true });
      expect(exp.groups.find((g) => g.group_pk === Number(gp.group_pk))).toMatchObject({ final_prompt_version: 'v2', has_edits: false });
    });
  });

  it('0077: Accept names the micro-concept from the v2 title (an edited title wins); Accept as existing can replace the title and the statement (audited); the 4-argument form keeps the name', async () => {
    await rolledBack(async (tx, h) => {
      await setup3(tx);
      const [gp, g1, g6] = [await g3(tx, EQ, 'G3'), await g3(tx, EQ, 'G1'), await g3(tx, EQ, 'G6')];
      const T3 = 'When a fraction must stay equal, multiply the top and bottom by the same number.';
      await writeRecords(tx, recFile([recRow(gp, V2(T3), Q('p?')), recRow(g1, V2('Plain case: halves are two equal parts of one whole.'), Q('g1?')),
        recRow(g6, V2('When you compare, look at the size of the parts.'), Q('g6?'))], R3, 'v2'), { gitCommit: null, reason: 'v2', write: true });
      await h.as();
      const a = await one(tx, tx`select cms.cms_accept_discovery_group(${gp.group_pk}, '{}'::jsonb) as r`);
      await tx`select cms.cms_edit_discovery_group(${g6.group_pk}, ${tx.json({ name: 'My own title' } as never)}, null)`;
      const b = await one(tx, tx`select cms.cms_accept_discovery_group(${g6.group_pk}, '{}'::jsonb) as r`);
      await h.owner();
      expect((await tx`select name from cms.cms_micro_concepts where micro_id = ${a.micro_id}`)[0]!.name).toBe(T3);
      expect((await tx`select name from cms.cms_micro_concepts where micro_id = ${b.micro_id}`)[0]!.name).toBe('My own title');
      await h.as();
      const k = await one(tx, tx`select cms.cms_accept_discovery_group_existing(${g1.group_pk}, null, null, 'Know how to find a half.') as r`);
      expect(k).toMatchObject({ statement_replaced: true, name_replaced: false });
      await tx`select cms.cms_reject_discovery_group(${g1.group_pk}, null)`;
      const r = await one(tx, tx`select cms.cms_accept_discovery_group_existing(${g1.group_pk}, null, null, null, 'Plain case: halves are two equal parts of one whole.') as r`);
      await h.owner();
      expect(r).toMatchObject({ status: 'accepted_existing', micro_id: 'MCR-9801', statement_replaced: false, name_replaced: true });
      expect((await tx`select name, statement from cms.cms_micro_concepts where micro_id = 'MCR-9801'`)[0]).toEqual({ name: 'Plain case: halves are two equal parts of one whole.', statement: 'Know how to find a half.' });
      const [au] = await tx`select field_diff from cms.cms_reviews where target_id = 'MCR-9801' order by review_id desc limit 1`;
      expect(Object.keys(au!.field_diff).sort()).toEqual(['discovery', 'name']);
    });
  });
});
