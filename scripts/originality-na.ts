// English Grammar originality (Sambit, 30 Nov 2026): record "not applicable (no source)" for the English Grammar questions
// that wait for their originality check (0063 cms_originality_not_applicable). gen:import does it for every new English pack;
// this is for the runs already imported.
//   npm run originality:na -- [--run GR0145] [--dry-run] [--confirm-real]
//   Real project: npx tsx --env-file=.env.real scripts/originality-na.ts --dry-run, then --confirm-real.
import { assertCmsOwner, connect, takeLease, targetUrl, type Lease, type Sql } from './lib/db.ts';

const args = process.argv.slice(2);
const opt = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] ?? null : null; };
const run = opt('--run');
const dryRun = args.includes('--dry-run');
const url = targetUrl(), host = new URL(url).hostname;
const target = host === '127.0.0.1' || host === 'localhost' ? (new URL(url).pathname === '/cms_rehearsal' ? 'rehearsal' : 'local') : 'real';
if (target === 'real' && !dryRun && !args.includes('--confirm-real')) { console.error('Refused: on the real project run --dry-run first, then --confirm-real.'); process.exit(1); }
class DryRollback extends Error {}
const sql = connect();
let lease: Lease | null = null;
try {
  await assertCmsOwner(sql);
  lease = await takeLease({ kind: 'script', holder: `originality:na (pid ${process.pid})`, note: `English Grammar originality n/a ${dryRun ? '(dry run)' : ''}` });
  const pending = async (s: Sql) => (await s`select g.run_code, count(distinct v.version_id)::int as n
      from cms.cms_generation_items gi join cms.cms_generation_runs g on g.run_id = gi.run_id
      join cms.cms_questions q on q.question_id = gi.question_id join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version
     where g.subject = 'grammar' and g.status <> 'rolled_back' and gi.status = 'imported' and q.retired_at is null and v.originality_pending group by 1 order by 1`)
    .map((r) => `${r.run_code} ${r.n}`).join(' · ') || 'none';
  let out: { marked: number; runs: string[] } = { marked: 0, runs: [] }, before = '', after = '';
  await sql.begin(async (tx) => {
    const s = tx as unknown as Sql;
    before = await pending(s);
    out = (await s`select cms.cms_originality_not_applicable(${s.json({ run_code: run, by_label: 'originality:na' } as never)}) as r`)[0]!.r;
    after = await pending(s);
    if (dryRun) throw new DryRollback();
  }).catch((e) => { if (!(e instanceof DryRollback)) throw e; });
  console.log(`originality:na → ${target}${dryRun ? ' (dry run, rolled back)' : ''}${run ? ` · run ${run}` : ' · every English Grammar run'}`);
  console.log(`  pending before: ${before}`);
  console.log(`  ${out.marked} marked "not applicable (no source)" in ${out.runs.join(', ') || 'no run'} · pending after: ${after}`);
} catch (e) {
  console.error(`originality:na failed: ${(e as Error).message}`); process.exitCode = 1;
} finally {
  await lease?.release().catch(() => {});
  await sql.end();
}
