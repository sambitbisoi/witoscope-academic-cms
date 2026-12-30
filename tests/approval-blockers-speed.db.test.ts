// 0090 (30 Dec 2026), local DB, rolled back: cms_approval_blockers filters to the requested questions first.
// Run as the browser does (role authenticated, the admin's claims, the 8 s statement_timeout the authenticated role has on
// real). Meaningful on a copy of real (tens of thousands of open questions); on a small database it simply passes.
// The whole view (the Decisions screen) is not timed here: on a copy of real it still takes ~11 s as the browser role, almost
// all of it cms_english_blockers() called once per English question (a SQL function with search_path '' is never inlined).
import postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import { assertLocal, LOCAL_SUPERUSER_URL } from '../scripts/local-bootstrap.ts';

assertLocal(LOCAL_SUPERUSER_URL);
const su = postgres(LOCAL_SUPERUSER_URL, { max: 1, onnotice: () => {} });
afterAll(() => su.end());
class Done extends Error {}
type Tx = postgres.TransactionSql;
async function asBrowser(fn: (tx: Tx, ids: string[]) => Promise<void>) {
  await su.begin(async (tx) => {
    const [a] = await tx`select value #>> '{}' as id from cms.cms_config where key = 'admin_user_id'`;
    // 50 open production questions, the newest first (what a screen of questions asks for)
    const ids = (await tx`select q.question_id from cms.cms_questions q join cms.cms_question_versions v on v.question_id = q.question_id
      and v.version_no = q.current_version where q.bank = 'production' and q.retired_at is null and v.status in ('draft', 'in_review')
      order by q.question_id desc limit 50`).map((r) => r.question_id as string);
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: a!.id, role: 'authenticated' })}, true)`;
    await tx.unsafe('set local role authenticated');
    await tx.unsafe(`set local statement_timeout = '8s'`);
    await fn(tx, ids);
    throw new Done();
  }).catch((e) => { if (!(e instanceof Done)) throw e; });
}
/** Best of three runs, in ms: the plan's cost, not a cold cache or a busy machine. */
async function bestMs(f: () => Promise<unknown>) {
  let best = Infinity;
  for (let i = 0; i < 3; i++) { const t = performance.now(); await f(); best = Math.min(best, performance.now() - t); }
  return best;
}

describe('cms_approval_blockers speed (0090)', () => {
  it('50 questions answer in under 1 s within the 8 s limit, and the plan reaches the questions first (no CTE scan)', async () => {
    await asBrowser(async (tx, ids) => {
      const ms = await bestMs(() => tx`select * from cms.cms_approval_blockers where question_id = any(${ids})`);
      expect(ms, `50 questions took ${Math.round(ms)} ms`).toBeLessThan(1000);
      const [plan] = await tx`explain (format json) select * from cms.cms_approval_blockers where question_id = any(${ids})`;
      expect(JSON.stringify(plan)).not.toContain('CTE Scan');
    });
  }, 60_000);

  it('a filtered read returns exactly those questions\' rows of the whole view', async () => {
    await asBrowser(async (tx, ids) => {
      await tx.unsafe(`set local statement_timeout = '120s'`);   // correctness, not speed: the whole view is read once to compare
      const key = (r: postgres.Row) => JSON.stringify([r.question_id, r.version_no, r.reason, r.detail]);
      const part = (await tx`select * from cms.cms_approval_blockers where question_id = any(${ids})`).map(key).sort();
      const all = (await tx`select * from cms.cms_approval_blockers`).filter((r) => ids.includes(r.question_id as string)).map(key).sort();
      expect(part).toEqual(all);
    });
  }, 120_000);
});
