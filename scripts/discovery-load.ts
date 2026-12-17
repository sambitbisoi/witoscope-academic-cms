// npm run discovery:load — load one micro-concept discovery run (raw answers + merge groups) into the CMS (build step 5,
// Sambit 16 Dec 2026; scripts/lib/discovery.ts). Add-only and idempotent, as cms_owner. No question is imported.
//   npx tsx [--env-file=.env.real] scripts/discovery-load.ts --run <run folder> (--check | --dry-run | --confirm-real) [--report <json>]
//   --check         read-only: the file checks (schema, merge script checks) and the checks against the CMS
//   --dry-run       the write in ONE transaction that is rolled back
//   --confirm-real  needed to write to any database that is not this repo's local container
// Stops (exit 2) on a failed check; exit 3 when a table other than the discovery tables and the grow-only audit / import rows
// changed inside the transaction, or when any group or item of ANOTHER run changed (rolled back). Re-running writes nothing.
// Step 6 (0073): also loads the duplicate flags (dupcheck/dupcheck.json → dup_of) and, when run.json says "supersedes",
// marks that earlier run superseded (its status only).
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { assertCmsOwner, connect, freshConnections, type Lease, takeLease, targetUrl } from './lib/db.ts';
import { diffFingerprints, fingerprint, maxId } from './lib/fingerprint.ts';
import { checkRunAgainstDb, type LoadResult, readRun, writeRun } from './lib/discovery.ts';

const args = process.argv.slice(2);
const opt = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] ?? null : null);
const dirArg = opt('--run');
const check = args.includes('--check'), dryRun = args.includes('--dry-run'), confirmReal = args.includes('--confirm-real');
const host = new URL(targetUrl()).hostname, local = host === '127.0.0.1' || host === 'localhost';
if (!dirArg) { console.error('usage: npm run discovery:load -- --run <run folder> (--check | --dry-run | --confirm-real)'); process.exit(1); }
if ([check, dryRun, confirmReal].filter(Boolean).length > 1) { console.error('Give one of --check, --dry-run, --confirm-real.'); process.exit(1); }
if (!local && !check && !dryRun && !confirmReal) { console.error(`Refusing to write to ${host} without --confirm-real (or use --check / --dry-run).`); process.exit(1); }
const dir = resolve(dirArg);
const tables = ['cms_discovery_runs', 'cms_discovery_items', 'cms_discovery_groups'];

const inp = readRun(dir);
const report: Record<string, unknown> = { target: local ? 'local' : 'REAL', mode: check ? 'check' : dryRun ? 'dry_run' : 'write', dir, hash: inp.hash, at: new Date().toISOString() };
const saveReport = () => { const p = opt('--report'); if (p) writeFileSync(p, JSON.stringify(report, null, 1)); };
console.log(`discovery load → ${local ? 'local' : 'REAL'} (${check ? 'check only' : dryRun ? 'DRY RUN, rolled back' : 'WRITE'}) run ${inp.run.run_id} from ${dir}`);
const nItems = (m: 'claude' | 'gemini', k: 'micro_concepts' | 'speed_traps') => (inp.answers[m]?.concepts ?? []).reduce((a, c) => a + (c[k]?.length ?? 0), 0);
console.log(`files: ${inp.run.scope.concepts.length} concepts; claude ${nItems('claude', 'micro_concepts')} micro-concepts + ${nItems('claude', 'speed_traps')} traps; `
  + `gemini ${nItems('gemini', 'micro_concepts')} + ${nItems('gemini', 'speed_traps')}; merge ${inp.merges.reduce((a, m) => a + (m.groups?.length ?? 0), 0)} groups + `
  + `${inp.merges.reduce((a, m) => a + (m.trap_groups?.length ?? 0), 0)} trap groups; `
  + (inp.dupcheck ? `duplicate check ${inp.dupcheck.prompt?.version ?? '?'}: ${inp.dupcheck.pairs.filter((p) => p.kind === 'micro_concept').length} micro-concept + `
    + `${inp.dupcheck.pairs.filter((p) => p.kind === 'speed_trap').length} speed-trap pair(s)` : 'no duplicate check')
  + (inp.run.supersedes ? `; supersedes ${inp.run.supersedes}` : ''));
for (const w of inp.warnings) console.log(`  warning: ${w}`);
if (inp.stops.length) { console.log(`STOP: the run folder fails ${inp.stops.length} check(s):`); for (const s of inp.stops) console.log(`  ✗ ${s}`); report.stops = inp.stops; saveReport(); process.exit(2); }

class Rollback extends Error { constructor(public r: unknown) { super('rolled back'); } }
const sql = connect();
let lease: Lease | null = null;
let code = 0;
try {
  await assertCmsOwner(sql);
  lease = await takeLease({ kind: 'script', holder: `discovery:load (pid ${process.pid})`, note: `discovery load ${inp.run.run_id}${dryRun ? ' (dry run)' : check ? ' (check)' : ''}` });
  const db = await checkRunAgainstDb(sql, inp);
  console.log(`checks against the CMS: ${db.stops.length ? `${db.stops.length} failed` : 'all passed'}${db.skipped ? ' (the run is already loaded: only missing rows would be added)' : ''}`);
  for (const s of db.stops) console.log(`  ✗ ${s}`);
  report.db_stops = db.stops;
  if (db.stops.length) code = 2;
  else if (!check) {
    const gitCommit = (() => { try { return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return null; } })();
    const before = await fingerprint(sql);
    const upTo = { cms_reviews: { col: 'review_id', max: await maxId(sql, 'cms_reviews', 'review_id') }, cms_imports: { col: 'import_id', max: await maxId(sql, 'cms_imports', 'import_id') } };
    const others = (q: typeof sql) => q`select
        (select md5(coalesce(string_agg(to_jsonb(g)::text, '|' order by g.group_pk), '')) from cms.cms_discovery_groups g where g.run_id <> ${inp.run.run_id}) groups,
        (select md5(coalesce(string_agg(to_jsonb(i)::text, '|' order by i.item_id), '')) from cms.cms_discovery_items i where i.run_id <> ${inp.run.run_id}) items`;
    const [othersBefore] = await others(sql);
    const runUnit = freshConnections();
    let res: LoadResult & { changed?: string[]; counts?: unknown };
    try {
      res = await runUnit('discovery load', (s) => s.begin(async (tx) => {
        const r = await writeRun(tx, inp, { gitCommit, reason: `discovery run ${inp.run.run_id} loaded (micro-concept discovery, Sambit 16 Dec 2026)` });
        const after = await fingerprint(tx, { upTo });
        const changed = diffFingerprints(before, after, [...tables, 'cms_work_lease']);
        const [othersAfter] = await others(tx as never);
        if (othersAfter!.groups !== othersBefore!.groups) changed.push('cms_discovery_groups of another run');
        if (othersAfter!.items !== othersBefore!.items) changed.push('cms_discovery_items of another run');
        const [c] = await tx`select (select count(*)::int from cms.cms_discovery_items where run_id = ${inp.run.run_id}) items,
          (select count(*)::int from cms.cms_discovery_groups where run_id = ${inp.run.run_id}) groups,
          (select count(*)::int from cms.cms_discovery_groups where run_id = ${inp.run.run_id} and status <> 'pending') decided,
          (select count(*)::int from cms.cms_discovery_groups where run_id = ${inp.run.run_id} and jsonb_array_length(coalesce(dup_of, '[]')) > 0) flagged,
          (select count(*)::int from cms.cms_micro_concepts) micro, (select count(*)::int from cms.cms_speed_traps) traps,
          (select coalesce(jsonb_object_agg(run_id, status), '{}') from cms.cms_discovery_runs) run_status`;
        const out = { ...r, changed, counts: c };
        if (dryRun || changed.length) throw new Rollback(out);
        return out;
      }) as never);
    } catch (e) { if (!(e instanceof Rollback)) throw e; res = e.r as typeof res; }
    console.log(`${dryRun ? 'would insert (rolled back)' : 'inserted'}: ${res.inserted.runs} run, ${res.inserted.items} items, ${res.inserted.groups} groups, `
      + `${res.inserted.reviews} audit rows, ${res.inserted.imports} cms_imports row`);
    console.log(`skipped (already there): ${res.skipped.items} items, ${res.skipped.groups} groups`);
    console.log(`duplicate flags: dup_of set on ${res.dup.set} group(s), ${res.dup.flagged} flagged (${res.dup.pairs} pair(s) in the file)`
      + `; superseded: ${res.superseded ?? 'none'}`);
    console.log(`inside the transaction: ${JSON.stringify(res.counts)}`);
    console.log(`other tables changed: ${res.changed?.length ? res.changed.join('; ') : 'none'}`);
    report.result = res;
    if (res.changed?.length) { console.log('STOP: other tables changed; rolled back.'); code = 3; }
  }
} catch (e) { console.error(`discovery load failed: ${(e as Error).message}`); code = 1; report.error = (e as Error).message; }
finally { saveReport(); await lease?.release().catch(() => {}); await sql.end(); }
process.exit(code);
