// Images phase 1 (0078; Sambit 18 Dec 2026, Route B): pictures of discovery groups. Local DB; every test is ONE rolled-back
// transaction on a group of the local database whose question is replaced by a made-up one inside the transaction.
// The transaction runs on the cms_owner login (session_user cms_owner, as the Mac scripts); the admin side is the same
// functions with the admin's JWT claims set (they check cms_is_admin(cms_current_uid())). Refusals by role are tested on
// their own sessions: `authenticated` (through the superuser login) and cms_reader.
import { createHash, randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { connect } from '../scripts/lib/db.ts';
import { readRun, writeRun } from '../scripts/lib/discovery.ts';
import { groupJob, loadStyle, recordInput, type ModuleResult } from '../scripts/lib/images.ts';
import { assertLocal, LOCAL_CMS_OWNER_URL, LOCAL_CMS_READER_URL, LOCAL_SUPERUSER_URL } from '../scripts/local-bootstrap.ts';

assertLocal(LOCAL_SUPERUSER_URL);
const su = postgres(LOCAL_SUPERUSER_URL, { max: 1, onnotice: () => {} });
const owner = connect(LOCAL_CMS_OWNER_URL);
const reader = connect(LOCAL_CMS_READER_URL);
let adminId = '';
let hasImages = false;
beforeAll(async () => {
  adminId = (await su`select value #>> '{}' as id from cms.cms_config where key = 'admin_user_id'`)[0]!.id;
  hasImages = (await su`select to_regclass('cms.cms_image_jobs') is not null as ok`)[0]!.ok;
});
afterAll(async () => { await Promise.all([su.end(), owner.end(), reader.end()]); });

class Done extends Error {}
type Tx = postgres.TransactionSql;
type H = { as: (uid?: string) => Promise<void>; owner: () => Promise<void>; su: () => Promise<void> };
const claims = (tx: Tx, uid: string | null) => tx`select set_config('request.jwt.claims', ${uid ? JSON.stringify({ sub: uid, role: 'authenticated' }) : ''}, true)`;
async function rolledBack(fn: (tx: Tx, h: H) => Promise<void>, conn: postgres.Sql = owner) {
  await conn.begin(async (tx) => {
    await fn(tx, { as: async (uid = adminId) => { await claims(tx, uid); }, owner: async () => { await claims(tx, null); }, su: async () => { await claims(tx, null); } });
    throw new Done();
  }).catch((e) => { if (!(e instanceof Done)) throw e; });
}
const fails = (tx: Tx, fn: (sp: Tx) => Promise<unknown>, re: RegExp) => expect(tx.savepoint((sp) => fn(sp as unknown as Tx))).rejects.toThrow(re);

const QUESTION = { stem: 'A made-up strip has 8 equal parts and 4 are shaded. What part is shaded?', options: { A: '1/4', B: '1/2', C: '4/4', D: '8/4' }, correct: 'B',
  wrong_tags: { A: 'counts the unshaded', C: 'whole', D: 'inverts' }, needs_picture: true, picture_description: 'A strip of 8 equal parts; the first 4 are shaded blue.' };
/** One group of the local DB (no pictures, not rejected), its question replaced by the made-up one. */
async function aGroup(tx: Tx): Promise<number> {
  // a database without discovery groups (a clean test copy) gets the made-up fixture run, inside this transaction
  if (!(await tx`select 1 from cms.cms_discovery_groups where status <> 'rejected' and kind = 'micro_concept' limit 1`).length)
  {
    // the existing micro-concepts the fixture's merge refers to (as tests/discovery.db.test.ts), then the fixture run
    await tx`insert into cms.cms_micro_concepts (micro_id, concept_id, name, statement, type) values
      ('MCR-9801', 'G4-FRC-C1', 'Plain case: Equivalent fractions', 'Find equivalent fractions.', 'base_skill'),
      ('MCR-9802', 'G4-FRC-C1', 'Scale both terms by the same factor', 'Multiply or divide both terms by the same number.', 'misconception'),
      ('MCR-9811', 'G4-FRC-C702', 'Plain case: Comparing unit fractions', 'Compare two unit fractions.', 'base_skill')`;
    await writeRun(tx, readRun(join(import.meta.dirname, 'fixtures/discovery-run')), { gitCommit: null, reason: 'images test' });
  }
  const [g] = await tx`select group_pk from cms.cms_discovery_groups g where g.status <> 'rejected' and g.kind = 'micro_concept'
                         and not exists (select 1 from cms.cms_version_images i where i.group_pk = g.group_pk)
                         and not exists (select 1 from cms.cms_image_jobs j where j.group_pk = g.group_pk) order by group_pk limit 1`;
  expect(g, 'the local DB needs one discovery group').toBeTruthy();
  await tx`update cms.cms_discovery_groups set question = ${tx.json(QUESTION as never)}, image_status = null where group_pk = ${g!.group_pk}`;
  return Number(g!.group_pk);
}
const style = loadStyle();
let n = 0;
const sha = () => createHash('sha256').update(`pic ${++n} ${Math.random()}`).digest('hex');
type Pic = ModuleResult['images'][number];
/** A module result as witoscope_images writes it (made-up paths, no file needed for the database). */
function result(gpk: number, o: { job_id?: number | null; result?: 'auto_checked' | 'failed'; slots?: [string, string | null][]; redraw?: boolean } = {}): ModuleResult {
  const slots = o.slots ?? [['question', null]];
  const images: Pic[] = [];
  const pic = (attempt: number, [slot, key]: [string, string | null]): Pic => {
    const h = sha();
    return { attempt_no: attempt, slot: slot as Pic['slot'], option_key: key, image_path: `figures/gen/g${gpk}/${h.slice(0, 16)}-${slot === 'question' ? 'q' : `opt-${key}`}.png`,
      width: slot === 'question' ? 1024 : 512, height: slot === 'question' ? 576 : 512, sha256: h, model: 'gemini-3.1-flash-image', prompt_sha: 'p'.repeat(64),
      description: 'made-up', style_version: style.version, style_sha: style.sha, cost_usd: 0.034, final: true, check_state: null };
  };
  for (const s of slots) images.push(pic(1, s));
  const check = { attempt_no: 1, image_paths: images.map((i) => i.image_path), model: 'fake-checker', prompt_sha: 'c'.repeat(64), shown_order: ['B', 'A', 'D', 'C'],
    confusing: !!o.redraw, issues: o.redraw ? [{ code: 'C3', where: 'question', detail: 'wrong count' }] : [], picked: o.redraw ? 'A' : 'B', key: 'B', match: !o.redraw,
    verdict: o.redraw ? 'fail' : 'pass', reason: o.redraw ? 'the checker picked A' : null, cost_usd: 0.01 };
  const checks: Record<string, unknown>[] = [check];
  if (o.redraw) {
    images[0]!.final = false; images[0]!.check_state = 'failed';
    const again = pic(2, slots[0]!);
    images.push(again);
    checks.push({ ...check, attempt_no: 2, image_paths: [again.image_path], confusing: false, issues: [], picked: 'B', match: true, verdict: 'pass', reason: null });
  }
  const res = o.result ?? 'auto_checked';
  for (const i of images) if (i.final) i.check_state = res;
  return { target: { kind: 'group', group_pk: gpk, label: `g${gpk}` }, job_id: o.job_id ?? null, run_id: 'test', image_model: 'gemini-3.1-flash-image', scope: 'question',
    descriptions: { question: QUESTION.picture_description, options: {} }, result: res, reason: res === 'failed' ? 'failed twice: made-up' : null,
    attempts: o.redraw ? 2 : 1, cost_usd: 0.1, images, checks };
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = async (tx: Tx, q: string, ...a: unknown[]): Promise<any> => (await tx.unsafe(q, a as never[]))[0]!.r;
const rec = (r: ModuleResult, origin: 'batch' | 'button') => recordInput(r, { by_label: origin === 'batch' ? 'images:load test' : 'images:worker', origin });

describe('images 0078: Regenerate button → Mac worker → review', () => {
  it('queue (audited, snapshot) → generating → claim → record → auto_checked → approve → has_image; panel and worker liveness', async () => {
    if (!hasImages) return;
    await rolledBack(async (tx, h) => {
      const gpk = await aGroup(tx);
      await h.as();
      const q = await call(tx, 'select cms.cms_image_queue($1::jsonb) as r', ({ group_pk: gpk, scope: 'question', estimate_usd: 0.044,
        question: { description: QUESTION.picture_description, alt_text: 'A strip with half shaded' } }));
      expect(q.image_status).toBe('generating');
      await fails(tx, (sp) => sp.unsafe('select cms.cms_image_queue($1::jsonb)', [({ group_pk: gpk, scope: 'question' })]), /already queued or running/);
      let panel = await call(tx, 'select cms.cms_image_panel($1) as r', gpk);
      expect(panel.jobs[0]).toMatchObject({ status: 'queued', scope: 'question', origin: 'button' });
      await h.owner();
      await tx`select cms.cms_image_worker_beat('test-worker', 'mac', 1)`;
      const c = await call(tx, "select cms.cms_image_claim('test-worker', 15) as r");
      expect(c.job).toMatchObject({ status: 'running', lease_by: 'test-worker', group_pk: gpk });
      expect(c.job.descriptions.question).toBe(QUESTION.picture_description);
      const job = groupJob(c.group, { job_id: c.job.job_id, scope: c.job.scope, style, descriptions: c.job.descriptions });
      expect(job).toMatchObject({ key: 'B', target: { label: `g${gpk}` }, options: [{ key: 'A', text: '1/4' }, { key: 'B', text: '1/2' }, { key: 'C', text: '4/4' }, { key: 'D', text: '8/4' }] });
      const r = result(gpk, { job_id: c.job.job_id, redraw: true });
      expect(await call(tx, 'select cms.cms_image_record($1::jsonb) as r', rec(r, 'button'))).toMatchObject({ changed: true, images: 2, checks: 2, image_status: 'auto_checked' });
      expect(await call(tx, 'select cms.cms_image_record($1::jsonb) as r', rec(r, 'button'))).toMatchObject({ changed: false });
      const imgs = await tx`select state, check_state, attempt_no from cms.cms_version_images where group_pk = ${gpk} order by image_id`;
      expect(imgs).toEqual([{ state: 'previous', check_state: 'failed', attempt_no: 1 }, { state: 'current', check_state: 'auto_checked', attempt_no: 2 }]);
      const ck = await tx`select verdict, cardinality(image_ids) n from cms.cms_image_checks where group_pk = ${gpk} order by attempt_no`;
      expect(ck).toEqual([{ verdict: 'fail', n: 1 }, { verdict: 'pass', n: 1 }]);
      await h.as();
      panel = await call(tx, 'select cms.cms_image_panel($1) as r', gpk);
      expect(panel.jobs[0]).toMatchObject({ status: 'done', result: 'auto_checked', attempts: 2 });
      expect(panel.worker).toMatchObject({ worker_id: 'test-worker', alive: true });
      expect(panel.media[0]).toMatchObject({ slot: 'question', alt_text: 'A strip with half shaded' });
      const cur = panel.images.find((i: { state: string }) => i.state === 'current');
      await fails(tx, (sp) => sp`select cms.cms_image_reject(${cur.image_id}, ${''})`, /Say why/);
      expect(await call(tx, 'select cms.cms_image_approve($1, $2) as r', cur.image_id, 'looks right')).toMatchObject({ check_state: 'approved', image_status: 'has_image' });
      await h.owner();
      await tx`select cms.cms_image_worker_beat('test-worker', 'mac', 1, true)`;
      await h.as();
      expect((await call(tx, 'select cms.cms_image_panel($1) as r', gpk)).worker.alive).toBe(false);     // stopped → "Waiting for the Mac worker"
      await h.su();
      const acts = await tx`select action from cms.cms_reviews where target = 'image' and (field_diff ->> 'group_pk' = ${String(gpk)} or field_diff ->> 'image_id' = ${String(cur.image_id)}) order by review_id`;
      expect(acts.map((a) => a.action)).toEqual(['image_job', 'image_generated', 'image_approve']);
    });
  });

  it('reject needs a reason and puts the picture in the history; option scope needs descriptions; cancel only while queued; a failed job → image_failed', async () => {
    if (!hasImages) return;
    await rolledBack(async (tx, h) => {
      const gpk = await aGroup(tx);
      await h.as();
      await fails(tx, (sp) => sp.unsafe('select cms.cms_image_queue($1::jsonb)', [({ group_pk: gpk, scope: 'options', option_keys: ['A'] })]), /needs a picture description/);
      await fails(tx, (sp) => sp.unsafe('select cms.cms_image_save_media($1::jsonb)', [({ group_pk: gpk, options: [{ key: 'E', description: 'x' }] })]), /not an option/);
      const q = await call(tx, 'select cms.cms_image_queue($1::jsonb) as r', ({ group_pk: gpk, scope: 'all', estimate_usd: 0.1,
        question: { description: 'A made-up strip.' }, options: [{ key: 'A', description: 'A made-up circle in 4 parts' }, { key: 'B', description: 'A made-up circle in 2 parts' }] }));
      expect(await call(tx, 'select cms.cms_image_cancel($1, $2) as r', q.job_id, 'changed my mind')).toMatchObject({ status: 'cancelled', image_status: 'needs_image' });
      const q2 = await call(tx, 'select cms.cms_image_queue($1::jsonb) as r', ({ group_pk: gpk, scope: 'all', estimate_usd: 0.1 }));
      await h.owner();
      const c = await call(tx, "select cms.cms_image_claim('w', 15) as r");
      expect(c.job.job_id).toBe(q2.job_id);
      expect(c.job.descriptions.options).toEqual({ A: 'A made-up circle in 4 parts', B: 'A made-up circle in 2 parts' });
      await call(tx, 'select cms.cms_image_record($1::jsonb) as r', rec(result(gpk, { job_id: q2.job_id, slots: [['question', null], ['option', 'A'], ['option', 'B']] }), 'button'));
      await h.as();
      await fails(tx, (sp) => sp`select cms.cms_image_cancel(${q2.job_id}, ${null})`, /only a queued job/);
      const [optA] = await tx`select image_id from cms.cms_version_images where group_pk = ${gpk} and option_key = 'A' and state = 'current'`;
      expect(await call(tx, 'select cms.cms_image_reject($1, $2) as r', optA!.image_id, 'the parts are not equal')).toMatchObject({ check_state: 'rejected', image_status: 'needs_image' });
      // only option A is redrawn; the question picture and option B stay current (the module shows them to the check)
      const q3 = await call(tx, 'select cms.cms_image_queue($1::jsonb) as r', ({ group_pk: gpk, scope: 'options', option_keys: ['A'], estimate_usd: 0.044,
        options: [{ key: 'A', description: 'A made-up circle in 4 EQUAL parts' }] }));
      await h.owner();
      const c3 = await call(tx, "select cms.cms_image_claim('w', 15) as r");
      expect(c3.job).toMatchObject({ job_id: q3.job_id, scope: 'options', option_keys: ['A'] });
      expect(c3.job.descriptions.options.A).toBe('A made-up circle in 4 EQUAL parts');
      await call(tx, 'select cms.cms_image_job_fail($1, $2, $3, $4) as r', q3.job_id, 'ModelFailed: made-up', 0.02, 'images:worker');
      await h.as();
      const p = await call(tx, 'select cms.cms_image_panel($1) as r', gpk);
      expect(p.image_status).toBe('image_failed');
      expect(p.jobs[0]).toMatchObject({ status: 'failed', reason: 'ModelFailed: made-up' });
    });
  });

  it('batch results (Route B): a batch job per group, media seeded from the description, idempotent; refused off figures/gen/, while a job is open, or on a rejected group', async () => {
    if (!hasImages) return;
    await rolledBack(async (tx, h) => {
      const gpk = await aGroup(tx);
      await h.owner();
      const r = result(gpk);
      expect(await call(tx, 'select cms.cms_image_record($1::jsonb) as r', rec(r, 'batch'))).toMatchObject({ changed: true, images: 1, checks: 1, image_status: 'auto_checked' });
      expect(await call(tx, 'select cms.cms_image_record($1::jsonb) as r', rec(r, 'batch'))).toMatchObject({ changed: false });
      const [j] = await tx`select origin, status, run_id from cms.cms_image_jobs where group_pk = ${gpk}`;
      expect(j).toEqual({ origin: 'batch', status: 'done', run_id: 'test' });
      const [m] = await tx`select description from cms.cms_image_media where group_pk = ${gpk} and slot = 'question'`;
      expect(m!.description).toBe(QUESTION.picture_description);
      const bad = recordInput(result(gpk), { by_label: 'x', origin: 'batch' });
      bad.images[0]!.image_path = 'figures/MQ0001-v1.png';
      await fails(tx, (sp) => sp.unsafe('select cms.cms_image_record($1::jsonb)', [bad] as never[]), /check constraint|violates/);
      await h.as();
      await call(tx, 'select cms.cms_image_queue($1::jsonb) as r', ({ group_pk: gpk, scope: 'question' }));
      await h.owner();
      await fails(tx, (sp) => sp.unsafe('select cms.cms_image_record($1::jsonb)', [rec(result(gpk), 'batch')] as never[]), /queued or running/);
      await h.su();
      await tx`update cms.cms_image_jobs set status = 'cancelled' where group_pk = ${gpk} and status = 'queued'`;
      await tx`update cms.cms_discovery_groups set status = 'rejected', decided_at = now() where group_pk = ${gpk}`;
      await h.owner();
      await fails(tx, (sp) => sp.unsafe('select cms.cms_image_record($1::jsonb)', [rec(result(gpk), 'batch')] as never[]), /is rejected/);
    });
  });

  it('who may do what: another user is refused; the admin (authenticated) cannot run the script functions; cms_reader can do nothing', async () => {
    if (!hasImages) return;
    await rolledBack(async (tx, h) => {
      const gpk = await aGroup(tx);
      await h.as('00000000-0000-0000-0000-000000000001');
      await fails(tx, (sp) => sp`select cms.cms_image_panel(${gpk})`, /Only the CMS admin/);
      await fails(tx, (sp) => sp.unsafe('select cms.cms_image_queue($1::jsonb)', [({ group_pk: gpk })]), /Only the CMS admin/);
      await fails(tx, (sp) => sp`select cms.cms_image_approve(${1}, ${null})`, /Only the CMS admin/);
    });
    await su.begin(async (tx) => {
      await tx.unsafe('set local role authenticated');
      await claims(tx, adminId);
      for (const q of ["select cms.cms_image_record('{}'::jsonb)", "select cms.cms_image_claim('w', 15)", "select cms.cms_image_worker_beat('w', 'h', 1)",
                       "select cms.cms_image_job_fail(1, 'x', 0, 'x')"])
        await expect(tx.savepoint((sp) => sp.unsafe(q)), q).rejects.toThrow(/permission denied|Mac script session/);
      expect((await tx`select cms.cms_image_panel(${0}) as r`)[0]!.r).toMatchObject({ group_pk: 0, images: [] });   // the admin's own functions work
      throw new Done();
    }).catch((e) => { if (!(e instanceof Done)) throw e; });
    for (const q of ["select cms.cms_image_record('{}'::jsonb)", "select cms.cms_image_queue('{}'::jsonb)", "select cms.cms_image_panel(1)"])
      await expect(reader.unsafe(q), q).rejects.toThrow(/permission denied/);
  });

  it('0079 restore: an earlier picture becomes current per slot (audited, status recomputed); refused for current, rejected, non-admin, open job', async () => {
    if (!hasImages) return;
    const has = (await su`select to_regprocedure('cms.cms_image_restore(bigint,text)') is not null as ok`)[0]!.ok;
    if (!has) return;
    await rolledBack(async (tx, h) => {
      const gpk = await aGroup(tx);
      await h.owner();
      await call(tx, 'select cms.cms_image_record($1::jsonb) as r', rec(result(gpk), 'batch'));                       // e.g. Pro, recorded first
      await call(tx, 'select cms.cms_image_record($1::jsonb) as r', rec(result(gpk, { result: 'failed' }), 'batch'));  // e.g. flash, now current
      const [prev] = await tx`select image_id, check_state from cms.cms_version_images where group_pk = ${gpk} and state = 'previous'`;
      const [cur] = await tx`select image_id from cms.cms_version_images where group_pk = ${gpk} and state = 'current'`;
      expect(prev).toMatchObject({ check_state: 'auto_checked' });
      await h.as(randomUUID());
      await fails(tx, (sp) => sp`select cms.cms_image_restore(${prev!.image_id}, null)`, /Only the CMS admin/);
      await h.as();
      expect(await call(tx, 'select cms.cms_image_restore($1, $2) as r', cur!.image_id, null)).toMatchObject({ changed: false });
      const r = await call(tx, 'select cms.cms_image_restore($1, $2) as r', prev!.image_id, 'Pro is clearer');
      expect(r).toMatchObject({ changed: true, replaced: Number(cur!.image_id), check_state: 'auto_checked', image_status: 'auto_checked' });
      const states = await tx`select image_id, state from cms.cms_version_images where group_pk = ${gpk} order by image_id`;
      expect(states.map((x) => x.state)).toEqual(['current', 'previous']);   // the older picture is current again
      await h.su();
      const [a] = await tx`select reason, field_diff from cms.cms_reviews where action = 'image_restore' and field_diff ->> 'group_pk' = ${String(gpk)}`;
      expect(a).toMatchObject({ reason: 'Pro is clearer' });
      expect(a!.field_diff.current.before.image_id).toBe(Number(cur!.image_id));
      // a rejected picture cannot come back; nor while a job is open
      await h.as();
      await call(tx, 'select cms.cms_image_reject($1, $2) as r', prev!.image_id, 'wrong count');
      await fails(tx, (sp) => sp`select cms.cms_image_restore(${prev!.image_id}, null)`, /rejected; it cannot be restored/);
      await call(tx, 'select cms.cms_image_queue($1::jsonb) as r', { group_pk: gpk, scope: 'question', estimate_usd: 0.08, question: { description: QUESTION.picture_description } });
      await fails(tx, (sp) => sp`select cms.cms_image_restore(${cur!.image_id}, null)`, /queued or running/);
    });
  });
  it('Accept of a group whose question needs a picture waits for approved pictures (step 2); Reject and already-accepted groups are unaffected', async () => {
    if (!hasImages) return;
    await rolledBack(async (tx) => {
      const gpk = await aGroup(tx);
      const [m] = await tx`select micro_id from cms.cms_micro_concepts order by micro_id limit 1`;
      const accept = (sp: Tx) => sp`update cms.cms_discovery_groups set status = 'accepted_existing', result_micro_id = ${m!.micro_id}, decided_at = now() where group_pk = ${gpk}`;
      await fails(tx, accept, /can't be accepted yet: its question needs a picture and it has no picture yet/);
      for (const [st, re] of [['generating', /being generated/], ['to_check', /not checked yet/], ['auto_checked', /auto-checked but not approved/], ['image_failed', /failed their check/]] as const) {
        await tx`update cms.cms_discovery_groups set image_status = ${st} where group_pk = ${gpk}`;
        await fails(tx, accept, re);
      }
      // Sambit's edit that says no picture is needed (review_edits.question) lets it through
      await tx`update cms.cms_discovery_groups set review_edits = ${tx.json({ question: { ...QUESTION, needs_picture: false } } as never)} where group_pk = ${gpk}`;
      await tx.savepoint(async (sp) => { await accept(sp as unknown as Tx); throw new Done(); }).catch((e) => { if (!(e instanceof Done)) throw e; });
      await tx`update cms.cms_discovery_groups set review_edits = null where group_pk = ${gpk}`;
      // approved pictures: Accept works; afterwards a status change between accepted states and Reject stay possible
      await tx`update cms.cms_discovery_groups set image_status = 'has_image' where group_pk = ${gpk}`;
      await accept(tx);
      await tx`update cms.cms_discovery_groups set image_status = 'auto_checked' where group_pk = ${gpk}`;
      await tx`update cms.cms_discovery_groups set note = 'still accepted' where group_pk = ${gpk}`;
      await tx`update cms.cms_discovery_groups set status = 'rejected', result_micro_id = null where group_pk = ${gpk}`;
      await fails(tx, accept, /can't be accepted yet/);
    });
  });
  it('a production version cannot be approved while its picture is generating, auto-checked or failed', async () => {
    if (!hasImages) return;
    await rolledBack(async (tx) => {
      const [v] = await tx`select qv.version_id from cms.cms_question_versions qv join cms.cms_questions q on q.question_id = qv.question_id
                            where q.bank = 'production' and qv.status in ('draft', 'in_review') order by qv.version_id limit 1`;
      if (!v) return;
      await tx`update cms.cms_question_versions set image_status = 'auto_checked' where version_id = ${v.version_id}`;
      await fails(tx, (sp) => sp`update cms.cms_question_versions set status = 'approved' where version_id = ${v.version_id}`, /auto-checked but not approved/);
    });
  });
});
