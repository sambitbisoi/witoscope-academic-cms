// npm run images:seed — record the picture descriptions of a discovery run's loaded groups (0080, Sambit 18 Dec 2026): for every
// group whose question has needs_picture, the question picture's description and, where the record gives them (option_pictures,
// proposed), the option pictures' descriptions become its cms_image_media rows (only where none exists: Sambit's saved text
// wins), so the group shows image_status needs_image before anything is drawn, and stays so when the drawing ends in an
// error. The batch runs it right after discovery:load-records. Through cms_image_seed (cms_owner, audited, idempotent); one
// small transaction per group under a script lease; a group's transaction may change only the media, the group's image_status
// and the grow-only audit rows (else it is rolled back, exit 3); the whole-schema fingerprint is compared before and after.
//   npx tsx [--env-file=.env.real] scripts/images-seed.ts --run <run id> (--check | --dry-run | --confirm-real) [--groups 12,15] [--report <json>]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { assertCmsOwner, connect, freshConnections, type Lease, takeLease, targetUrl } from './lib/db.ts';
import { diffFingerprints, fingerprint, maxId } from './lib/fingerprint.ts';
import { plannable, recordDescriptions, unitChanges } from './lib/images.ts';

const args = process.argv.slice(2);
const opt = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] ?? null : null);
const runId = opt('--run');
const only = opt('--groups')?.split(',').map((x) => Number(x.replace(/^g/, ''))) ?? null;
const check = args.includes('--check'), dryRun = args.includes('--dry-run'), confirmReal = args.includes('--confirm-real');
const host = new URL(targetUrl()).hostname, local = host === '127.0.0.1' || host === 'localhost';
if (!runId) { console.error('usage: npm run images:seed -- --run <run id> (--check | --dry-run | --confirm-real) [--groups 12,15]'); process.exit(1); }
if ([check, dryRun, confirmReal].filter(Boolean).length > 1) { console.error('Give one of --check, --dry-run, --confirm-real.'); process.exit(1); }
if (!local && !check && !dryRun && !confirmReal) { console.error(`Refusing to write to ${host} without --confirm-real (or use --check / --dry-run).`); process.exit(1); }

const MEDIA_TABLES = ['cms_image_media', 'cms_work_lease'];
const UNIT_TABLES = [...MEDIA_TABLES, 'cms_reviews', 'cms_discovery_groups'];
const report: Record<string, unknown> = { target: local ? 'local' : 'REAL', mode: check ? 'check' : dryRun ? 'dry_run' : 'write', run_id: runId, at: new Date().toISOString() };
const saveReport = () => { const p = opt('--report'); if (p) writeFileSync(p, JSON.stringify(report, null, 1)); };
class Rollback extends Error { constructor(public r: unknown) { super('rolled back'); } }

const sql = connect();
let lease: Lease | null = null;
let code = 0;
const tally = { groups: 0, seeded: 0, unchanged: 0, options: 0, refused: [] as string[], changed: [] as string[], import_id: null as number | null };
try {
  await assertCmsOwner(sql);
  const [fn] = await sql`select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'cms' and p.proname = 'cms_image_seed'`;
  if (!fn) throw new Error('cms_image_seed does not exist: migration 0080 is not applied');
  lease = await takeLease({ kind: 'script', holder: `images:seed (pid ${process.pid})`, note: `picture descriptions ${runId}${dryRun ? ' (dry run)' : check ? ' (check)' : ''}` });
  // every group of the run that asks for a picture, also those that already have pictures (the function changes nothing there)
  const rows = (await plannable(sql, runId)).filter((r) => r.status !== 'rejected' && (!only || only.includes(Number(r.group_pk))));
  const all = rows.map((r) => ({ group_pk: Number(r.group_pk), group_id: r.group_id, descriptions: recordDescriptions(r.question) }));
  // only groups with a slot that has no description yet (a re-run writes nothing, not even an import row)
  const slots = all.length ? await sql<{ group_pk: string; slot: string; option_key: string | null }[]>`
    select group_pk, slot, option_key from cms.cms_image_media where group_pk = any(${all.map((t) => t.group_pk)}::bigint[])` : [];
  const has = new Set(slots.map((m) => `${m.group_pk}:${m.slot}:${m.option_key ?? ''}`));
  const todo = all.filter((t) => (t.descriptions.question && !has.has(`${t.group_pk}:question:`))
    || Object.keys(t.descriptions.options).some((k) => !has.has(`${t.group_pk}:option:${k}`)));
  tally.groups = all.length;
  tally.unchanged = all.length - todo.length;
  tally.options = all.reduce((n, t) => n + Object.keys(t.descriptions.options).length, 0);
  console.log(`images seed → ${local ? 'local' : 'REAL'} (${check ? 'check only' : dryRun ? 'DRY RUN, rolled back' : 'WRITE'}) run ${runId}: ${all.length} group(s) ask for a picture, `
    + `${todo.length} need a description recorded (${tally.unchanged} have them), ${tally.options} option description(s) in the records`);
  if (!check && todo.length) {
    const gitCommit = (() => { try { return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return null; } })();
    if (!dryRun) {
      const [imp] = await sql`insert into cms.cms_imports (kind, file_path, git_commit, file_hash, options, finished_at, result, counts)
        values ('images', ${`images:seed ${runId}`}, ${gitCommit}, ${createHash('sha256').update(JSON.stringify(todo)).digest('hex')}, ${sql.json({ run_id: runId, step: 'seed descriptions' } as never)}, now(), 'ok',
                ${sql.json({ groups: todo.length } as never)}) returning import_id`;
      tally.import_id = Number(imp!.import_id);
    }
    const upTo = { cms_reviews: { col: 'review_id', max: await maxId(sql, 'cms_reviews', 'review_id') }, cms_imports: { col: 'import_id', max: await maxId(sql, 'cms_imports', 'import_id') } };
    const exclude = { cms_discovery_groups: ['image_status'] };
    const before = await fingerprint(sql, { upTo, exclude });
    const unit = freshConnections();
    for (const t of todo) {
      try {
        const out = await unit(`seed g${t.group_pk}`, (s) => s.begin(async (tx) => {
          const groupRow = async () => (await tx`select md5((to_jsonb(g) - 'image_status')::text) as h from cms.cms_discovery_groups g where g.group_pk = ${t.group_pk}`)[0]?.h as string | undefined;
          const g0 = await groupRow();
          const [r] = await tx`select cms.cms_image_seed(${tx.json({ group_pk: t.group_pk, run_id: runId, descriptions: t.descriptions, by_label: `images:seed ${runId}`, import_id: tally.import_id } as never)}) as r`;
          const changed = unitChanges(await tx`select relname, n_tup_ins::int as ins, n_tup_upd::int as upd, n_tup_del::int as del
                                                 from pg_stat_xact_user_tables where schemaname = 'cms'` as never, UNIT_TABLES);
          if (g0 !== await groupRow()) changed.push('cms_discovery_groups: a column other than image_status');
          if (changed.length) throw new Rollback({ changed });
          if (dryRun) throw new Rollback({ out: r!.r });
          return r!.r;
        }) as never) as { changed: boolean };
        if (out.changed) tally.seeded++; else tally.unchanged++;
      } catch (e) {
        if (!(e instanceof Rollback)) { tally.refused.push(`g${t.group_pk}: ${(e as Error).message}`); continue; }
        const x = e.r as { changed?: string[]; out?: { changed: boolean } };
        if (x.changed) { tally.changed.push(`g${t.group_pk}: ${x.changed.join(', ')}`); code = 3; break; }
        if (x.out?.changed) tally.seeded++; else tally.unchanged++;
      }
    }
    const whole = diffFingerprints(before, await fingerprint(sql, { upTo, exclude }), MEDIA_TABLES);
    if (whole.length) { tally.changed.push(`whole schema after the seed: ${whole.join('; ')}`); code = 3; }
    if (tally.import_id) await sql`update cms.cms_imports set counts = ${sql.json({ groups: todo.length, seeded: tally.seeded, unchanged: tally.unchanged, refused: tally.refused.length } as never)} where import_id = ${tally.import_id}`;
    console.log(`${dryRun ? 'would record (rolled back)' : 'recorded'}: descriptions of ${tally.seeded} group(s); ${tally.unchanged} unchanged${tally.import_id ? `; import ${tally.import_id}` : ''}`);
    for (const s of tally.refused) console.log(`  ✗ refused ${s}`);
    for (const s of tally.changed) console.log(`  STOP: other tables changed: ${s}`);
    if (tally.refused.length && !code) code = 2;
  }
  report.result = tally;
} catch (e) { console.error(`images seed failed: ${(e as Error).message}`); code = 1; report.error = (e as Error).message; }
finally { saveReport(); await lease?.release().catch(() => {}); await sql.end(); }
process.exit(code);
