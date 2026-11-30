// Review page fix (0059): cms_review_queue carries run_code and level, so the page filters by run in the database, and
// cms_review_queue_counts() sizes every filter. Against THIS repo's local database, in transactions that are rolled back.
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertLocal, LOCAL_SUPERUSER_URL } from '../scripts/local-bootstrap.ts';

assertLocal(LOCAL_SUPERUSER_URL);
const su = postgres(LOCAL_SUPERUSER_URL, { max: 1, onnotice: () => {} });
let adminId = '';
beforeAll(async () => { adminId = (await su`select value #>> '{}' as v from cms.cms_config where key = 'admin_user_id'`)[0]!.v; });
afterAll(async () => { await su.end(); });
type Tx = postgres.TransactionSql;
class Done extends Error {}
const as = async (tx: Tx, uid: string) => { await tx.unsafe('set local role authenticated'); await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: uid, role: 'authenticated' })}, true)`; };
async function inRollback(fn: (tx: Tx) => Promise<void>) {
  await su.begin(async (tx) => { await fn(tx); throw new Done(); }).catch((e) => { if (!(e instanceof Done)) throw e; });
}

describe('cms_review_queue run_code + level, cms_review_queue_counts (0059)', () => {
  it('run_code is the run that imported the question; level is its effective level; the counts add up to the view', async () => {
    await inRollback(async (tx) => {
      // the newest run "imports" one queued question too (rolled back), so that run is the one the view names
      const [q] = await tx`select question_id, version_id from cms.cms_review_queue order by question_id limit 1`;
      const [run] = await tx`select run_id, run_code from cms.cms_generation_runs order by run_id desc limit 1`;
      if (!q || !run) return;  // an empty local queue or no runs: nothing to check
      await tx`insert into cms.cms_generation_items (run_id, local_id, status, content_hash, question_id, version_id)
               values (${run.run_id}, 'review-test-1', 'imported', ${'0'.repeat(64)}, ${q.question_id}, ${q.version_id})`;
      const code = run.run_code as string;
      await as(tx, adminId);
      const [v] = await tx`select run_code, level from cms.cms_review_queue where question_id = ${q.question_id}`;
      const [l] = await tx`select effective_level from cms.cms_question_list where question_id = ${q.question_id}`;
      expect(v!.run_code).toBe(code);
      expect(v!.level).toBe(l!.effective_level);
      const counts = await tx`select * from cms.cms_review_queue_counts()`;
      const { n } = (await tx`select count(*)::int as n from cms.cms_review_queue`)[0]!;
      expect(counts.reduce((s, r) => s + Number(r.n), 0)).toBe(n);
      const inRun = counts.filter((r) => r.run_code === code).reduce((s, r) => s + Number(r.n), 0);
      const { m } = (await tx`select count(*)::int as m from cms.cms_review_queue where run_code = ${code}`)[0]!;
      expect(inRun).toBe(m);
      expect(m).toBeGreaterThanOrEqual(1);
    });
  });
  it('someone who is not the admin sees no rows and no counts (RLS applies through the view and the function)', async () => {
    await inRollback(async (tx) => {
      await as(tx, '11111111-2222-4333-8444-555555555555');
      expect((await tx`select count(*)::int as n from cms.cms_review_queue`)[0]!.n).toBe(0);
      expect(await tx`select * from cms.cms_review_queue_counts()`).toHaveLength(0);
    });
  });
});
