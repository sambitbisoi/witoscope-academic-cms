// npm run discovery:load-records — store the merged record and the question written by the record step (record.py on the Mac,
// record-prompt.md v1 / trap-record-prompt.md v1) in cms_discovery_groups.final and .question (migration 0075; step 8, Sambit 17 Dec 2026).
// Only on "go load merge"; groups of the run that are not rejected; each column only where it is still NULL (a re-run writes
// nothing). Never changes chosen, the items, the status or a micro-concept. As cms_owner, under a script lease. scripts/lib/discovery-records.ts.
//   npx tsx [--env-file=.env.real] scripts/discovery-load-records.ts --run <run id> --file <records.json> (--check | --dry-run | --confirm-real) [--report <json>]
//   --check         read-only: the file checks and the checks against the CMS
//   --dry-run       the write in ONE transaction that is rolled back
//   --confirm-real  needed to write to any database that is not this repo's local container
//   --replace       step 10 (Sambit, 18 Dec 2026): also REPLACE a group's record and question when the group is not rejected,
//                   has no review_edits and its stored record is from an earlier prompt version than the file's (for the run
//                   named in --run only). Accepted groups: only the record and question; the micro-concept is never touched.
//                   One audit row per group with before → after. A re-run writes nothing.
// Stops (exit 2) on a failed check; exit 3 when anything but cms_discovery_groups.final / .question and the grow-only audit /
// import rows changed inside the transaction (rolled back).
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { assertCmsOwner, connect, freshConnections, type Lease, takeLease, targetUrl } from './lib/db.ts';
import { diffFingerprints, fingerprint, maxId } from './lib/fingerprint.ts';
import { readRecords, type RecordsResult, writeRecords } from './lib/discovery-records.ts';

const args = process.argv.slice(2);
const opt = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] ?? null : null);
const runId = opt('--run'), fileArg = opt('--file');
const check = args.includes('--check'), dryRun = args.includes('--dry-run'), confirmReal = args.includes('--confirm-real'), replace = args.includes('--replace');
const host = new URL(targetUrl()).hostname, local = host === '127.0.0.1' || host === 'localhost';
if (!runId || !fileArg) { console.error('usage: npm run discovery:load-records -- --run <run id> --file <records.json> (--check | --dry-run | --confirm-real)'); process.exit(1); }
if ([check, dryRun, confirmReal].filter(Boolean).length > 1) { console.error('Give one of --check, --dry-run, --confirm-real.'); process.exit(1); }
if (!local && !check && !dryRun && !confirmReal) { console.error(`Refusing to write to ${host} without --confirm-real (or use --check / --dry-run).`); process.exit(1); }

const inp = readRecords(resolve(fileArg), runId);
const report: Record<string, unknown> = { target: local ? 'local' : 'REAL', mode: check ? 'check' : dryRun ? 'dry_run' : 'write', replace, file: inp.file, hash: inp.hash, at: new Date().toISOString() };
const saveReport = () => { const p = opt('--report'); if (p) writeFileSync(p, JSON.stringify(report, null, 1)); };
const recs = inp.data.records ?? [];
console.log(`records load → ${local ? 'local' : 'REAL'} (${check ? 'check only' : dryRun ? 'DRY RUN, rolled back' : 'WRITE'}${replace ? ', REPLACE older records' : ''}) run ${runId}: `
  + `${recs.filter((r) => r.kind === 'micro_concept').length} micro-concept and ${recs.filter((r) => r.kind === 'speed_trap').length} speed-trap record(s), `
  + `${recs.filter((r) => r.flags?.length).length} flagged`);
for (const w of inp.warnings) console.log(`  warning: ${w}`);
if (inp.stops.length) { console.log(`STOP: the file fails ${inp.stops.length} check(s):`); for (const s of inp.stops) console.log(`  ✗ ${s}`); report.stops = inp.stops; saveReport(); process.exit(2); }

class Rollback extends Error { constructor(public r: unknown) { super('rolled back'); } }
const sql = connect();
let lease: Lease | null = null;
let code = 0;
const EXCL = { cms_discovery_groups: ['final', 'question'] };
try {
  await assertCmsOwner(sql);
  const [col] = await sql`select 1 from information_schema.columns where table_schema = 'cms' and table_name = 'cms_discovery_groups' and column_name = 'final'`;
  if (!col) throw new Error('cms_discovery_groups.final does not exist: migration 0075 is not applied');
  lease = await takeLease({ kind: 'script', holder: `discovery:load-records (pid ${process.pid})`, note: `records ${runId}${replace ? ' replace' : ''}${dryRun ? ' (dry run)' : check ? ' (check)' : ''}` });
  const gitCommit = (() => { try { return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return null; } })();
  const v = `${inp.data.prompts.record?.version ?? '-'}/${inp.data.prompts.trap?.version ?? '-'}`;
  const reason = replace ? `merged record and question for discovery run ${runId}: older record replaced by record prompt ${v} (step 10, Sambit 18 Dec 2026)`
    : `merged record and question for discovery run ${runId} (record step, Sambit 17 Dec 2026)`;
  const say = (r: RecordsResult, verb: string) => console.log(`${verb}: ${r.groups} group(s) (${r.set_final} records, ${r.set_question} questions), ${r.reviews} audit rows, `
    + `${r.importId ? 1 : 0} cms_imports row; ${r.skipped_has_both} group(s) already had both (unchanged); ${r.skipped_rejected} rejected group(s) left out`
    + (replace ? `; REPLACED ${r.replaced}; left alone: ${r.skipped_edited} edited by Sambit, ${r.skipped_not_older} not older than ${v}` : ''));
  if (check) {
    const r = await writeRecords(sql, inp, { gitCommit, reason, write: false, replace });
    console.log(`checks against the CMS: ${r.stops.length ? `${r.stops.length} failed` : 'all passed'}; ${r.skipped_has_both} group(s) already have both; ${r.skipped_rejected} rejected`
      + (replace ? `; would replace ${r.replaced}; left alone: ${r.skipped_edited} edited, ${r.skipped_not_older} not older` : ''));
    for (const s of r.stops) console.log(`  ✗ ${s}`);
    report.result = r;
    if (r.stops.length) code = 2;
  } else {
    const before = await fingerprint(sql, { exclude: EXCL });
    const upTo = { cms_reviews: { col: 'review_id', max: await maxId(sql, 'cms_reviews', 'review_id') }, cms_imports: { col: 'import_id', max: await maxId(sql, 'cms_imports', 'import_id') } };
    const runUnit = freshConnections();
    let res: RecordsResult & { changed?: string[] };
    try {
      res = await runUnit('records load', (s) => s.begin(async (tx) => {
        const r = await writeRecords(tx, inp, { gitCommit, reason, write: true, replace });
        if (r.stops.length) throw new Rollback({ ...r, changed: [] });
        const after = await fingerprint(tx, { upTo, exclude: EXCL });
        const changed = diffFingerprints(before, after, ['cms_work_lease']);
        const out = { ...r, changed };
        if (dryRun || changed.length) throw new Rollback(out);
        return out;
      }) as never);
    } catch (e) { if (!(e instanceof Rollback)) throw e; res = e.r as typeof res; }
    for (const s of res.stops) console.log(`  ✗ ${s}`);
    if (res.stops.length) code = 2;
    else {
      say(res, dryRun ? 'would set (rolled back)' : 'set');
      console.log(`other tables changed: ${res.changed?.length ? res.changed.join('; ') : 'none'}`);
      if (res.changed?.length) { console.log('STOP: other tables changed; rolled back.'); code = 3; }
    }
    report.result = res;
  }
} catch (e) { console.error(`records load failed: ${(e as Error).message}`); code = 1; report.error = (e as Error).message; }
finally { saveReport(); await lease?.release().catch(() => {}); await sql.end(); }
process.exit(code);
