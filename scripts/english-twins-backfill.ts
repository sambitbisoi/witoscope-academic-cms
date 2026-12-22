// Q47 (Sambit, 30 Nov 2026): back-fill English twin groups and "extra" from what the English session wrote so far.
//   Sources: (1) each English question's author_notes ("twin group TG-…", "extra (sibling <local_id>)", "clone key …");
//            (2) optionally the draft's twin-group table (--groups CMS-QUEUE-english-twin-clone.md: "| TG-… | GQ… (…), GQ… (…) |"),
//            which also names questions whose notes say nothing (e.g. GR0141's).
//   An extra with no twin group of its own takes its sibling's (the sibling found by its local_id in an English run).
//   Conflicts (a question in two groups, an extra whose group can't be found) are reported and left out. Clone keys in the notes
//   are compared with the CMS's (computed: primary concept|L<level>|item type) and only reported.
//
//   npm run twins:backfill -- [--groups <md>] [--runs GR0141,GR0143,GR0144] [--min-members 2] [--dry-run] [--confirm-real]
//   --min-members N (22 Dec 2026): leave a question out when its group would have fewer than N live members (build phase 1 uses 2).
//   Real project: npx tsx --env-file=.env.real scripts/english-twins-backfill.ts … --dry-run, then --confirm-real.
// One transaction, under the work lease; idempotent (a question already in its group is unchanged).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { assertCmsOwner, connect, takeLease, targetUrl, type Lease, type Sql } from './lib/db.ts';
import { parseGroupsTable, parseTwinNote, resolveTwins, type TwinRow } from './lib/english-twins.ts';

const args = process.argv.slice(2);
const opt = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] ?? null : null; };
const dryRun = args.includes('--dry-run');
const url = targetUrl(), host = new URL(url).hostname;
const target = host === '127.0.0.1' || host === 'localhost' ? (new URL(url).pathname === '/cms_rehearsal' ? 'rehearsal' : 'local') : 'real';
if (target === 'real' && !dryRun && !args.includes('--confirm-real')) { console.error('Refused: a real-project back-fill needs a dry run first, then --confirm-real.'); process.exit(1); }
const runs = (opt('--runs') ?? '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
const groupsFile = opt('--groups');
const minMembers = Number(opt('--min-members') ?? 1);
const table = groupsFile ? parseGroupsTable(readFileSync(resolve(groupsFile.replace(/^~/, homedir())), 'utf8')) : new Map<string, string>();
class DryRollback extends Error {}

const sql = connect();
let lease: Lease | null = null;
try {
  await assertCmsOwner(sql);
  lease = await takeLease({ kind: 'script', holder: `twins:backfill (pid ${process.pid})`, note: `English twin groups ${dryRun ? '(dry run)' : ''}` });
  let report: Record<string, unknown> = {};
  await sql.begin(async (tx) => {
    const s = tx as unknown as Sql;
    // every current English question (not retired) with its notes, the run that imported it and its local_id there
    const rows = await s<TwinRow[]>`
      select q.question_id, q.twin_group_id, q.is_extra, v.author_notes, d.clone_key, g.run_code, g.local_id
        from cms.cms_questions q
        join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version
        left join cms.cms_english_derived d on d.version_id = v.version_id
        left join lateral (select r.run_code, gi.local_id from cms.cms_generation_items gi join cms.cms_generation_runs r on r.run_id = gi.run_id
                            where gi.question_id = q.question_id and gi.status = 'imported' order by gi.run_id desc limit 1) g on true
       where q.subject = 'grammar' and q.retired_at is null and q.bank = 'production'`;
    const res = resolveTwins(rows, table, runs, minMembers);
    const r = res.items.length
      ? (await s`select cms.cms_set_twins(${s.json({ by_label: 'twins:backfill', reason: `back-fill from author notes${groupsFile ? ' and the twin-group table' : ''}`, items: res.items } as never)}) as r`)[0]!.r
      : { set: 0, unchanged: 0, skipped: [] };
    const after = (await s`select count(distinct twin_group_id)::int as groups, count(*) filter (where twin_group_id is not null)::int as members, count(*) filter (where is_extra)::int as extras
                             from cms.cms_questions where subject = 'grammar' and retired_at is null`)[0]!;
    report = { target, dry_run: dryRun, runs: runs.length ? runs : 'all English runs', groups_table: groupsFile ? table.size : null, result: r, after,
      per_run: res.perRun, min_members: minMembers, left_alone: res.leftAlone, conflicts: res.conflicts, clone_key_note_differs: res.cloneKeyDiffers, items: res.items };
    if (dryRun) throw new DryRollback();
  }).catch((e) => { if (!(e instanceof DryRollback)) throw e; });
  const r = report.result as { set: number; unchanged: number; skipped: unknown[] }, a = report.after as { groups: number; members: number; extras: number };
  console.log(`twins:backfill → ${target}${dryRun ? ' (dry run, rolled back)' : ''} · runs: ${runs.length ? runs.join(', ') : 'all English'}${groupsFile ? ` · table: ${table.size} questions` : ''}`);
  console.log(`  ${r.set} set · ${r.unchanged} unchanged · ${r.skipped.length} skipped → ${a.groups} twin groups · ${a.members} questions · ${a.extras} extras`);
  for (const [run, n] of Object.entries(report.per_run as Record<string, { members: number; extras: number }>)) console.log(`  ${run}: ${n.members} in a twin group · ${n.extras} extras`);
  const alone = report.left_alone as string[];
  if (alone.length) console.log(`  left alone (group would have fewer than ${minMembers} live members): ${alone.length}`);
  const conflicts = report.conflicts as string[];
  if (conflicts.length) { console.log(`  left out (${conflicts.length}):`); for (const c of conflicts) console.log(`    ${c}`); }
  const ck = report.clone_key_note_differs as string[];
  if (ck.length) console.log(`  clone key in the notes ≠ the CMS's (computed; notes are older): ${ck.length}`);
  const dir = join(import.meta.dirname, '..', '.local-import'); mkdirSync(dir, { recursive: true });
  const out = join(dir, `twins-backfill-${target}${dryRun ? '-dry-run' : ''}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '')}.json`);
  writeFileSync(out, JSON.stringify(report, null, 1) + '\n');
  console.log(`Report (IDs only): ${out}`);
} catch (e) {
  console.error(`twins:backfill failed: ${(e as Error).message}`); process.exitCode = 1;
} finally {
  await lease?.release().catch(() => {});
  await sql.end();
}
