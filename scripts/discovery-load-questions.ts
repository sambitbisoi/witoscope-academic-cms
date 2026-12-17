// npm run discovery:load-questions — store the questions written by the question step (questions.py on the Mac,
// questions-prompt.md v1) in cms_discovery_groups.question (migration 0074; step 6 design v1.6, Sambit 17 Dec 2026).
// Only after Sambit's review and "go questions"; only accepted micro-concept groups of the run; only where the group has no
// question yet (a re-run writes nothing). As cms_owner, under a script lease. scripts/lib/discovery.ts.
//   npx tsx [--env-file=.env.real] scripts/discovery-load-questions.ts --run <run id> --file <questions.json> (--check | --dry-run | --confirm-real) [--report <json>]
//   --check         read-only: the file checks and the checks against the CMS
//   --dry-run       the write in ONE transaction that is rolled back
//   --confirm-real  needed to write to any database that is not this repo's local container
// Stops (exit 2) on a failed check; exit 3 when anything but cms_discovery_groups.question and the grow-only audit /
// import rows changed inside the transaction (rolled back).
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { assertCmsOwner, connect, freshConnections, type Lease, takeLease, targetUrl } from './lib/db.ts';
import { diffFingerprints, fingerprint, maxId } from './lib/fingerprint.ts';
import { type QuestionsResult, readQuestions, writeQuestions } from './lib/discovery.ts';

const args = process.argv.slice(2);
const opt = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] ?? null : null);
const runId = opt('--run'), fileArg = opt('--file');
const check = args.includes('--check'), dryRun = args.includes('--dry-run'), confirmReal = args.includes('--confirm-real');
const host = new URL(targetUrl()).hostname, local = host === '127.0.0.1' || host === 'localhost';
if (!runId || !fileArg) { console.error('usage: npm run discovery:load-questions -- --run <run id> --file <questions.json> (--check | --dry-run | --confirm-real)'); process.exit(1); }
if ([check, dryRun, confirmReal].filter(Boolean).length > 1) { console.error('Give one of --check, --dry-run, --confirm-real.'); process.exit(1); }
if (!local && !check && !dryRun && !confirmReal) { console.error(`Refusing to write to ${host} without --confirm-real (or use --check / --dry-run).`); process.exit(1); }

const inp = readQuestions(resolve(fileArg), runId);
const report: Record<string, unknown> = { target: local ? 'local' : 'REAL', mode: check ? 'check' : dryRun ? 'dry_run' : 'write', file: inp.file, hash: inp.hash, at: new Date().toISOString() };
const saveReport = () => { const p = opt('--report'); if (p) writeFileSync(p, JSON.stringify(report, null, 1)); };
console.log(`questions load → ${local ? 'local' : 'REAL'} (${check ? 'check only' : dryRun ? 'DRY RUN, rolled back' : 'WRITE'}) run ${runId}: `
  + `${inp.data.questions?.length ?? 0} question(s), prompt ${inp.data.prompt?.version ?? '?'}, ${inp.data.questions?.filter((q) => q.flags?.length).length ?? 0} flagged`);
for (const w of inp.warnings) console.log(`  warning: ${w}`);
if (inp.stops.length) { console.log(`STOP: the file fails ${inp.stops.length} check(s):`); for (const s of inp.stops) console.log(`  ✗ ${s}`); report.stops = inp.stops; saveReport(); process.exit(2); }

class Rollback extends Error { constructor(public r: unknown) { super('rolled back'); } }
const sql = connect();
let lease: Lease | null = null;
let code = 0;
try {
  await assertCmsOwner(sql);
  const [col] = await sql`select 1 from information_schema.columns where table_schema = 'cms' and table_name = 'cms_discovery_groups' and column_name = 'question'`;
  if (!col) throw new Error('cms_discovery_groups.question does not exist: migration 0074 is not applied');
  lease = await takeLease({ kind: 'script', holder: `discovery:load-questions (pid ${process.pid})`, note: `questions ${runId}${dryRun ? ' (dry run)' : check ? ' (check)' : ''}` });
  const gitCommit = (() => { try { return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return null; } })();
  const reason = `questions for the accepted groups of discovery run ${runId} (question step, Sambit 17 Dec 2026)`;
  if (check) {
    const r = await writeQuestions(sql, inp, { gitCommit, reason, write: false });
    console.log(`checks against the CMS: ${r.stops.length ? `${r.stops.length} failed` : 'all passed'}; ${r.skipped_has_question} group(s) already have a question`);
    for (const s of r.stops) console.log(`  ✗ ${s}`);
    report.result = r;
    if (r.stops.length) code = 2;
  } else {
    const before = await fingerprint(sql, { exclude: { cms_discovery_groups: ['question'] } });
    const upTo = { cms_reviews: { col: 'review_id', max: await maxId(sql, 'cms_reviews', 'review_id') }, cms_imports: { col: 'import_id', max: await maxId(sql, 'cms_imports', 'import_id') } };
    const runUnit = freshConnections();
    let res: QuestionsResult & { changed?: string[] };
    try {
      res = await runUnit('questions load', (s) => s.begin(async (tx) => {
        const r = await writeQuestions(tx, inp, { gitCommit, reason, write: true });
        if (r.stops.length) throw new Rollback({ ...r, changed: [] });
        const after = await fingerprint(tx, { upTo, exclude: { cms_discovery_groups: ['question'] } });
        const changed = diffFingerprints(before, after, ['cms_work_lease']);
        const out = { ...r, changed };
        if (dryRun || changed.length) throw new Rollback(out);
        return out;
      }) as never);
    } catch (e) { if (!(e instanceof Rollback)) throw e; res = e.r as typeof res; }
    for (const s of res.stops) console.log(`  ✗ ${s}`);
    if (res.stops.length) code = 2;
    else {
      console.log(`${dryRun ? 'would set (rolled back)' : 'set'}: ${res.set} question(s), ${res.reviews} audit rows, ${res.importId ? 1 : 0} cms_imports row; `
        + `${res.skipped_has_question} group(s) already had one (unchanged)`);
      console.log(`other tables changed: ${res.changed?.length ? res.changed.join('; ') : 'none'}`);
      if (res.changed?.length) { console.log('STOP: other tables changed; rolled back.'); code = 3; }
    }
    report.result = res;
  }
} catch (e) { console.error(`questions load failed: ${(e as Error).message}`); code = 1; report.error = (e as Error).message; }
finally { saveReport(); await lease?.release().catch(() => {}); await sql.end(); }
process.exit(code);
