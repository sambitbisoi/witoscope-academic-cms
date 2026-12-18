// npm run images:worker — the Mac worker for the Regenerate button (images phase 1, Sambit 18 Dec 2026). The screen queues
// a job (cms_image_jobs, via cms_image_queue); this worker claims it with a job lease (cms_image_claim), runs the shared
// module witoscope_images for that one question, and records the result (cms_image_record) or the failure
// (cms_image_job_fail), each in one short transaction under the CMS work lease (waits while another script holds it).
// One worker per Mac (PID lock file); a heartbeat every 30 s lets the screen say "Waiting for the Mac worker" when none runs.
//   npx tsx [--env-file=.env.real] scripts/images-worker.ts [--once] [--fake] [--poll 5] [--r2 local:<folder>]
//        [--confirm-real]          needed for any database that is not this repo's local container
//        [--confirm-real-r2]       needed with --r2 wrangler:cms-sources (step 2 only)
//   --once  stop when the queue is empty (tests, the rehearsal); otherwise runs until Ctrl-C.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join, resolve } from 'node:path';
import type postgres from 'postgres';
import { assertCmsOwner, connect, takeLease, targetUrl } from './lib/db.ts';
import { filesProblems, groupJob, type GroupQuestion, jobsFile, type Method, LOCAL_R2, loadStyle, readResults, record, recordInput, resultProblems, runModule, savedQuestion } from './lib/images.ts';

const args = process.argv.slice(2);
const opt = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] ?? null : null);
const once = args.includes('--once'), fake = args.includes('--fake');
const poll = Math.max(1, Number(opt('--poll') ?? 5));
const r2 = opt('--r2') ?? `local:${LOCAL_R2}`;
const host = new URL(targetUrl()).hostname, local = host === '127.0.0.1' || host === 'localhost';
if (!local && !args.includes('--confirm-real')) { console.error(`Refusing to work on ${host} without --confirm-real.`); process.exit(1); }
if (r2.startsWith('wrangler:') && !args.includes('--confirm-real-r2')) { console.error('Refusing to write to the real R2 bucket without --confirm-real-r2.'); process.exit(1); }

const WORK = resolve(import.meta.dirname, '..', '.images-worker');
const PID_FILE = join(WORK, 'worker.pid');
const workerId = `${hostname().split('.')[0]}:${resolve(import.meta.dirname, '..').split('/').pop()}`;
const say = (s: string) => console.log(`[${new Date().toLocaleTimeString('en-GB')}] ${s}`);

// ---- PID lock: one worker per checkout
mkdirSync(WORK, { recursive: true });
if (existsSync(PID_FILE)) {
  const pid = Number(readFileSync(PID_FILE, 'utf8').trim());
  let alive = false;
  try { process.kill(pid, 0); alive = true; } catch { /* not running */ }
  if (alive && pid !== process.pid) { console.error(`Another images worker runs (pid ${pid}, ${PID_FILE}). Stop it first.`); process.exit(1); }
  say(`removing a stale lock (pid ${pid} is not running)`);
}
writeFileSync(PID_FILE, String(process.pid));

const sql = connect(undefined, { keepAliveSeconds: 10 });
let stopping = false;
const beat = (stop = false) => sql`select cms.cms_image_worker_beat(${workerId}, ${hostname()}, ${process.pid}, ${stop})`;
const timer = setInterval(() => { beat().catch((e: Error) => say(`heartbeat failed: ${e.message}`)); }, 30_000);
const shutdown = async (code: number) => {
  clearInterval(timer);
  await beat(true).catch(() => {});
  await sql.end({ timeout: 2 }).catch(() => {});
  try { if (readFileSync(PID_FILE, 'utf8').trim() === String(process.pid)) rmSync(PID_FILE); } catch { /* gone */ }
  process.exit(code);
};
process.on('SIGINT', () => { if (stopping) return; stopping = true; say('stopping after the current job (Ctrl-C again is ignored; the job lease keeps it safe)'); });
process.on('SIGTERM', () => { stopping = true; });

/** Run fn inside one short transaction while holding the CMS work lease; wait (up to 10 min) while another script has it. */
async function underLease<T>(what: string, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    let lease;
    try { lease = await takeLease({ kind: 'script', holder: `images:worker (pid ${process.pid})`, note: what, minutes: 5, log: say }); }
    catch (e) {
      if (i >= 40 || !/lease/i.test((e as Error).message)) throw e;
      if (i === 0) say(`the CMS work lease is busy (${(e as Error).message.slice(0, 120)}); waiting`);
      await new Promise((r) => setTimeout(r, 15_000));
      continue;
    }
    try { return await sql.begin(fn) as T; } finally { await lease.release().catch(() => {}); }
  }
}

type Claimed = { job: { job_id: number; group_pk: number; scope: 'all' | 'question' | 'options'; option_keys: string[] | null;
  descriptions: { question: string | null; options: Record<string, string> }; image_model: string | null; method?: Method | null };
  group: { group_pk: number; run_id: string; group_id: string; question: GroupQuestion } };

async function runJob(c: Claimed, style: ReturnType<typeof loadStyle>) {
  const { job } = c;
  // the claim returns the stored question; draw and check against the saved (edited) one the screen shows
  const group = { ...c.group, question: (await savedQuestion(sql, c.group.group_pk)) ?? c.group.question };
  say(`job ${job.job_id}: g${group.group_pk} ${group.group_id}, method ${job.method ?? 'auto'}, scope ${job.scope}${job.option_keys?.length ? ` (${job.option_keys.join(', ')})` : ''}`);
  const existing = await sql<{ slot: 'question' | 'option'; option_key: string | null; image_path: string }[]>`
    select slot, option_key, image_path from cms.cms_version_images where group_pk = ${group.group_pk} and state = 'current' order by image_id`;
  const dir = join(WORK, `job-${job.job_id}`);
  mkdirSync(dir, { recursive: true });
  const jobsPath = join(dir, 'jobs.json');
  const runId = `images-job-${job.job_id}`;
  writeFileSync(jobsPath, JSON.stringify(jobsFile(runId, [groupJob(group, {
    job_id: job.job_id, scope: job.scope, option_keys: job.option_keys, style, image_model: job.image_model, method: job.method ?? 'auto',
    descriptions: { question: job.descriptions?.question ?? null, options: job.descriptions?.options ?? {} }, existing: [...existing],
  })]), null, 1));
  let exit: number;
  try { exit = await runModule({ jobs: jobsPath, out: dir, r2, runId, fake, workers: 1, retryErrors: true, log: (s) => process.stdout.write(`    ${s.replace(/\n(?=.)/g, '\n    ')}`), confirmRealR2: args.includes('--confirm-real-r2') }); }
  catch (e) { exit = -1; say(`module did not start: ${(e as Error).message}`); }
  const res = readResults(dir).find((r) => r.job_id === job.job_id);
  if (!res || res.result === 'error') {
    const why = res?.reason ?? `the image module exited ${exit} without a result`;
    await underLease(`images job ${job.job_id} failed`, (tx) => tx`select cms.cms_image_job_fail(${job.job_id}, ${why}, ${res?.cost_usd ?? 0}, ${'images:worker'})`);
    say(`job ${job.job_id}: failed (${why})`);
    return;
  }
  const problems = [...resultProblems(res, style), ...(r2.startsWith('local:') ? filesProblems(res, r2.slice(6)) : [])];
  if (problems.length) {
    const why = `result not recorded: ${problems.join('; ')}`;
    await underLease(`images job ${job.job_id} failed`, (tx) => tx`select cms.cms_image_job_fail(${job.job_id}, ${why}, ${res.cost_usd}, ${'images:worker'})`);
    say(`job ${job.job_id}: ${why}`);
    return;
  }
  const out = await underLease(`images job ${job.job_id}`, (tx) => record(tx, recordInput(res, { by_label: 'images:worker', origin: 'button' })));
  if (!out.changed) {
    // never leave a job running: a result the database did not take closes the job as failed
    const why = `result not recorded: ${out.reason ?? 'unchanged'}`;
    await underLease(`images job ${job.job_id} failed`, (tx) => tx`select cms.cms_image_job_fail(${job.job_id}, ${why}, ${res.cost_usd}, ${'images:worker'})`);
    say(`job ${job.job_id}: ${why}`);
    return;
  }
  say(`job ${job.job_id}: ${res.result}, ${out.images ?? 0} new picture(s)${out.kept ? `, ${out.kept} kept (same picture)` : ''}, ${out.checks ?? 0} check(s), $${res.cost_usd.toFixed(3)}${res.reason ? ` (${res.reason})` : ''}`);
}

let code = 0;
try {
  await assertCmsOwner(sql);
  const style = loadStyle();
  await beat();
  say(`images worker ${workerId} (pid ${process.pid}) on ${local ? 'the LOCAL database' : host}; ${fake ? 'FAKE models' : 'Gemini'}; store ${r2}; style ${style.version}`);
  while (!stopping) {
    const [row] = await sql`select cms.cms_image_claim(${workerId}, 15) as c`;
    const c = row!.c as Claimed | null;
    if (!c) {
      if (once) { say('queue empty; stopping (--once)'); break; }
      await new Promise((r) => setTimeout(r, poll * 1000));
      continue;
    }
    try { await runJob(c, style); }
    catch (e) {
      say(`job ${c.job.job_id}: ${(e as Error).message}`);
      await underLease(`images job ${c.job.job_id} failed`, (tx) => tx`select cms.cms_image_job_fail(${c.job.job_id}, ${`worker error: ${(e as Error).message}`}, 0, ${'images:worker'})`).catch(() => {});
      code = 1;
    }
  }
} catch (e) { console.error(`images worker failed: ${(e as Error).message}`); code = 1; }
await shutdown(code);
