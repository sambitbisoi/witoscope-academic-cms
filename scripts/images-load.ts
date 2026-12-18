// npm run images:load — record the shared image module's results (out/results/g<pk>.json) for one discovery run:
// pictures, checks and one batch job per group, through cms_image_record (migration 0078; audited, idempotent: a result
// already recorded is skipped). One small transaction per group (the real pooler drops long transactions), as cms_owner,
// under a script lease. Results that ended in an error are not recorded (the module retries them with --retry-errors).
//   npx tsx [--env-file=.env.real] scripts/images-load.ts --run <run id> --out <module out folder> (--check | --dry-run | --confirm-real)
//        [--bucket <folder>]  local rehearsal: the bucket folder the module wrote to (checks every file and its sha256)
//        [--report <json>]
// Exit 2 on a failed check; 3 when a table outside the picture tables changed (a group's own write: that unit is rolled back;
// the whole-schema fingerprint before vs after the load: reported, the load is already committed).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { assertCmsOwner, connect, freshConnections, type Lease, takeLease, targetUrl } from './lib/db.ts';
import { diffFingerprints, fingerprint, maxId } from './lib/fingerprint.ts';
import { alreadyRecorded, filesProblems, loadStyle, readResults, record, recordInput, resultProblems, unitChanges } from './lib/images.ts';

const args = process.argv.slice(2);
const opt = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] ?? null : null);
const runId = opt('--run'), outDir = opt('--out'), bucket = opt('--bucket');
const check = args.includes('--check'), dryRun = args.includes('--dry-run'), confirmReal = args.includes('--confirm-real');
const host = new URL(targetUrl()).hostname, local = host === '127.0.0.1' || host === 'localhost';
if (!runId || !outDir) { console.error('usage: npm run images:load -- --run <run id> --out <folder> (--check | --dry-run | --confirm-real) [--bucket <folder>]'); process.exit(1); }
if ([check, dryRun, confirmReal].filter(Boolean).length > 1) { console.error('Give one of --check, --dry-run, --confirm-real.'); process.exit(1); }
if (!local && !check && !dryRun && !confirmReal) { console.error(`Refusing to write to ${host} without --confirm-real (or use --check / --dry-run).`); process.exit(1); }

// tables a picture result may change; everything else must stay as it was
const PICTURE_TABLES = ['cms_version_images', 'cms_image_checks', 'cms_image_jobs', 'cms_image_media', 'cms_work_lease'];
// per group (inside its transaction, cheap): the cms tables it wrote must be these; reviews only grow; the group changes only
// in image_status. The whole-schema fingerprint is taken once before and once after the load (Sambit 18 Dec 2026, step 2).
const UNIT_TABLES = [...PICTURE_TABLES, 'cms_reviews', 'cms_discovery_groups'];
const style = loadStyle();
// the module's run id is the discovery run's id, or that id + '-images' (the batch runner's ledger run); every group is also
// checked to belong to the run in the CMS before anything is written
const found = readResults(resolve(outDir));
const all = found.filter((r) => r.run_id === runId || r.run_id === `${runId}-images`);
if (found.length && !all.length) { console.error(`STOP: ${found.length} result(s) in ${resolve(outDir)}, none of run ${runId} (they name ${[...new Set(found.map((r) => r.run_id))].join(', ')}).`); process.exit(2); }
const errors = all.filter((r) => r.result === 'error');
const results = all.filter((r) => r.result !== 'error');
const stops = results.flatMap((r) => [...resultProblems(r, style), ...(bucket ? filesProblems(r, resolve(bucket)) : [])]);
const report: Record<string, unknown> = { target: local ? 'local' : 'REAL', mode: check ? 'check' : dryRun ? 'dry_run' : 'write', run_id: runId, out: resolve(outDir), at: new Date().toISOString() };
const saveReport = () => { const p = opt('--report'); if (p) writeFileSync(p, JSON.stringify(report, null, 1)); };
console.log(`images load → ${local ? 'local' : 'REAL'} (${check ? 'check only' : dryRun ? 'DRY RUN, rolled back' : 'WRITE'}) run ${runId}: `
  + `${results.length} result(s) (${results.filter((r) => r.result === 'auto_checked').length} auto_checked, ${results.filter((r) => r.result === 'failed').length} failed), `
  + `${errors.length} error(s) not recorded`);
for (const r of errors) console.log(`  error ${r.target.label}: ${r.reason}`);
if (stops.length) { console.log(`STOP: ${stops.length} check(s) failed:`); for (const s of stops) console.log(`  ✗ ${s}`); report.stops = stops; saveReport(); process.exit(2); }

class Rollback extends Error { constructor(public r: unknown) { super('rolled back'); } }
const sql = connect();
let lease: Lease | null = null;
let code = 0;
const tally = { recorded: 0, skipped_recorded: 0, images: 0, checks: 0, refused: [] as string[], changed: [] as string[], import_id: null as number | null };
try {
  await assertCmsOwner(sql);
  const [col] = await sql`select 1 from information_schema.tables where table_schema = 'cms' and table_name = 'cms_image_jobs'`;
  if (!col) throw new Error('cms_image_jobs does not exist: migration 0078 is not applied');
  lease = await takeLease({ kind: 'script', holder: `images:load (pid ${process.pid})`, note: `images ${runId}${dryRun ? ' (dry run)' : check ? ' (check)' : ''}` });
  const pks = results.map((r) => r.target.group_pk);
  const foreign = pks.length ? await sql<{ group_pk: string; run_id: string | null }[]>`
    select x.pk as group_pk, g.run_id from unnest(${pks}::bigint[]) x(pk) left join cms.cms_discovery_groups g on g.group_pk = x.pk where g.run_id is distinct from ${runId}` : [];
  if (foreign.length) throw new Error(`group(s) not of run ${runId}: ${foreign.map((f) => `g${f.group_pk} (${f.run_id ?? 'missing'})`).join(', ')}`);
  const todo = [];
  for (const r of results) { if (await alreadyRecorded(sql, r)) tally.skipped_recorded++; else todo.push(r); }
  console.log(`  ${todo.length} to record, ${tally.skipped_recorded} already recorded (unchanged)`);
  const gitCommit = (() => { try { return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return null; } })();
  if (check) {
    for (const r of todo) {
      const [g] = await sql`select cms.cms_image_target_problem(null, ${r.target.group_pk}) as p,
                                   exists (select 1 from cms.cms_image_jobs j where j.group_pk = ${r.target.group_pk} and j.status in ('queued', 'running')) as open`;
      if (g!.p || g!.open) tally.refused.push(`${r.target.label}: ${g!.p ?? 'a job is open'}`);
    }
    for (const s of tally.refused) console.log(`  ✗ ${s}`);
    if (tally.refused.length) code = 2;
  } else if (todo.length) {
    const unit = freshConnections();
    const growOnly = async () => ({ cms_reviews: { col: 'review_id', max: await maxId(sql, 'cms_reviews', 'review_id') },
                                    cms_imports: { col: 'import_id', max: await maxId(sql, 'cms_imports', 'import_id') } });
    const exclude = { cms_discovery_groups: ['image_status'] };
    // one cms_imports row for the load (its own short transaction); dry run: inside each unit instead, rolled back
    if (!dryRun) {
      const fileHash = createHash('sha256').update(JSON.stringify(todo.map((r) => [r.target.label, r.images.map((i) => i.sha256)]))).digest('hex');
      const [imp] = await sql`insert into cms.cms_imports (kind, file_path, git_commit, file_hash, options, finished_at, result, counts)
        values ('images', ${resolve(outDir)}, ${gitCommit}, ${fileHash}, ${sql.json({ run_id: runId, style: style.version, style_sha: style.sha } as never)}, now(), 'ok',
                ${sql.json({ results: todo.length } as never)}) returning import_id`;
      tally.import_id = Number(imp!.import_id);
    }
    // one whole-schema fingerprint before the load and one after it (this script holds the lease); grow-only tables
    // (reviews, imports) are compared up to one cut-off taken here, after this load's import row
    const upTo = await growOnly();
    const before = await fingerprint(sql, { upTo, exclude });
    for (const r of todo) {
      try {
        await unit(`images ${r.target.label}`, (s) => s.begin(async (tx) => {
          const groupRow = async () => (await tx`select md5((to_jsonb(g) - 'image_status')::text) as h from cms.cms_discovery_groups g where g.group_pk = ${r.target.group_pk}`)[0]?.h as string | undefined;
          const g0 = await groupRow();
          const out = await record(tx, recordInput(r, { by_label: `images:load ${runId}`, import_id: tally.import_id, origin: 'batch' }));
          const changed = unitChanges(await tx`select relname, n_tup_ins::int as ins, n_tup_upd::int as upd, n_tup_del::int as del
                                                  from pg_stat_xact_user_tables where schemaname = 'cms'` as never, UNIT_TABLES);
          if (g0 !== await groupRow()) changed.push('cms_discovery_groups: a column other than image_status');
          if (changed.length) throw new Rollback({ changed });
          if (dryRun) throw new Rollback({ out });
          return out;
        }) as never).then((o) => { const out = o as { images?: number; checks?: number }; tally.recorded++; tally.images += out.images ?? 0; tally.checks += out.checks ?? 0; });
      } catch (e) {
        if (!(e instanceof Rollback)) { tally.refused.push(`${r.target.label}: ${(e as Error).message}`); continue; }
        const x = e.r as { changed?: string[]; out?: { images?: number; checks?: number } };
        if (x.changed) { tally.changed.push(`${r.target.label}: ${x.changed.join(', ')}`); code = 3; break; }
        tally.recorded++; tally.images += x.out?.images ?? 0; tally.checks += x.out?.checks ?? 0;
      }
    }
    // the whole schema once after the load: anything outside the picture tables that changed is a STOP (exit 3)
    const whole = diffFingerprints(before, await fingerprint(sql, { upTo, exclude }), PICTURE_TABLES);
    if (whole.length) { tally.changed.push(`whole schema after the load: ${whole.join('; ')}`); code = 3; }
    if (tally.import_id) await sql`update cms.cms_imports set counts = ${sql.json({ results: todo.length, recorded: tally.recorded, images: tally.images, checks: tally.checks, refused: tally.refused.length } as never)}
                                   where import_id = ${tally.import_id}`;
    console.log(`${dryRun ? 'would record (rolled back)' : 'recorded'}: ${tally.recorded} group(s), ${tally.images} picture(s), ${tally.checks} check(s)${tally.import_id ? `; import ${tally.import_id}` : ''}`);
    for (const s of tally.refused) console.log(`  ✗ refused ${s}`);
    for (const s of tally.changed) console.log(`  STOP: other tables changed: ${s}`);
    if (tally.refused.length && !code) code = 2;
  }
  report.result = tally;
} catch (e) { console.error(`images load failed: ${(e as Error).message}`); code = 1; report.error = (e as Error).message; }
finally { saveReport(); await lease?.release().catch(() => {}); await sql.end(); }
process.exit(code);
