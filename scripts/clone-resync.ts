// Re-sync NCERT clones from their parents' mappings (0084; Sambit, 22 Dec 2026: the import copies once; this command brings a
// parent's later mapping changes to its clones, and never overwrites a decision made on a clone).
//
//   npm run clone:resync -- --dry-run [--clones MQ1,MQ2 | --parents MQ1,MQ2] [--out <file.csv>]
//        read-only (cms_reader is enough): every change a re-sync would make, and every difference it leaves alone ("kept",
//        decided on the clone), as counts and a CSV (IDs, run labels and micro-concept IDs only)
//   npm run clone:resync -- [--clones … | --parents …] [--batch 100]          local: apply
//   npx tsx --env-file=.env.real scripts/clone-resync.ts --dry-run, then --confirm-real   (real; cms_owner, under the work lease)
//
// What changes and what is kept: see db/migrations/0084_clone_import.sql (cms_clone_sync_plan). Units of --batch clones, each its
// own transaction on a fresh connection (the real pooler drops long transactions); each unit recalculates class levels at commit
// (clones are not counted, so the levels do not move). Idempotent: a second run finds nothing to change.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { analyzeTables } from './lib/analyze.ts';
import { assertCmsOwner, connect, freshConnections, takeLease, targetUrl, urlRole, type Lease } from './lib/db.ts';

const args = process.argv.slice(2);
const opt = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] ?? null : null; };
const list = (n: string) => opt(n)?.split(',').map((s) => s.trim()).filter(Boolean) ?? null;
const dryRun = args.includes('--dry-run');
const batch = Number(opt('--batch') ?? 100);
const url = targetUrl(), host = new URL(url).hostname;
const target = host === '127.0.0.1' || host === 'localhost' ? `local (${new URL(url).pathname.slice(1)})` : 'real';
if (target === 'real' && !dryRun && !args.includes('--confirm-real')) { console.error('Refused: a real-project re-sync needs a dry run first, then --confirm-real.'); process.exit(1); }
const bad = [...(list('--clones') ?? []), ...(list('--parents') ?? [])].filter((id) => !/^MQ[0-9]{6}$/.test(id));
if (bad.length) { console.error(`Not a Math question ID: ${bad.join(', ')}`); process.exit(1); }

type Row = { clone_id: string; parent_id: string; run_label: string | null; change: string; detail: string };
const csv = (v: string | null) => (v == null ? '' : /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

const sql = connect();
let lease: Lease | null = null;
const t0 = Date.now();
try {
  let clones = list('--clones');
  const parents = list('--parents');
  if (parents) {
    clones = [...new Set([...(clones ?? []), ...(await sql<{ question_id: string }[]>`
      select question_id from cms.cms_questions where parent_question_id = any (${parents}) and retired_at is null order by 1`).map((r) => r.question_id)])];
    if (!clones.length) { console.log(`No live clone of ${parents.join(', ')}.`); process.exit(0); }
  }
  const plan = (await sql<Row[]>`select * from cms.cms_clone_sync_plan(${clones}::text[])`) as Row[];
  const by = new Map<string, number>(); for (const r of plan) by.set(r.change, (by.get(r.change) ?? 0) + 1);
  const toChange = [...new Set(plan.filter((r) => r.change !== 'kept').map((r) => r.clone_id))];
  const [n] = await sql`select count(*)::int as n from cms.cms_questions where parent_question_id is not null and retired_at is null and (${clones}::text[] is null or question_id = any (${clones}::text[]))`;
  console.log(`clone:resync → ${target}${dryRun ? ` (dry run, read only as ${urlRole(url)})` : ''}: ${n!.n} live clones checked; ${toChange.length} to change`);
  for (const k of ['add_mapping', 'mapping_fields', 'links', 'active', 'hand_add', 'hand_update', 'kept']) if (by.get(k)) console.log(`  ${k.padEnd(15)} ${String(by.get(k)).padStart(6)}`);
  const dir = join(import.meta.dirname, '..', '.local-import'); mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '');
  const out = opt('--out') ?? join(dir, `clone-resync-plan-${target.split(' ')[0]}-${stamp}.csv`);
  writeFileSync(out, ['clone_id,parent_id,run,change,detail', ...plan.map((r) => [r.clone_id, r.parent_id, r.run_label, r.change, r.detail].map(csv).join(','))].join('\n') + '\n');
  console.log(`  list: ${out}`);
  if (!dryRun && toChange.length) {
    await assertCmsOwner(sql);
    lease = await takeLease({ kind: 'script', holder: `clone:resync (pid ${process.pid})`, note: `re-sync ${toChange.length} clones from their parents` });
    const run = freshConnections();
    const totals: Record<string, number> = {};
    for (let i = 0; i < toChange.length; i += batch) {
      const unit = toChange.slice(i, i + batch), tu = Date.now();
      const res = await run(`clones ${i + 1}–${i + unit.length}`, async (s) =>
        (await s`select cms.cms_clone_resync(${unit}::text[], 'clone:resync') as r`)[0]!.r as Record<string, number>);
      for (const [k, v] of Object.entries(res)) totals[k] = (totals[k] ?? 0) + v;
      console.log(`  clones ${i + 1}–${i + unit.length}: ${JSON.stringify(res)} (${Date.now() - tu} ms)`);
    }
    await analyzeTables(sql, ['cms_question_mappings', 'cms_question_mapping_links']);
    const left = (await sql<Row[]>`select * from cms.cms_clone_sync_plan(${clones}::text[])`).filter((r) => r.change !== 'kept').length;
    const [lv] = await sql`select last_result from cms.cms_levels_state`;
    console.log(`clone:resync → ${target}: ${JSON.stringify(totals)} in ${((Date.now() - t0) / 1000).toFixed(1)} s; changes left: ${left} (expected 0)`);
    console.log(`  class levels at the last commit: ${JSON.stringify(lv!.last_result)}`);
    if (left) process.exitCode = 1;
  }
} catch (e) {
  console.error(`clone:resync failed: ${(e as Error).message}`); process.exitCode = 1;
} finally {
  await lease?.release().catch(() => {});
  await sql.end();
}
