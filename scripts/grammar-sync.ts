// English (Grammar) E1 / E1b: curriculum sync from the Grammar sheet. Plan docs/plan-2026-11-28-english-grammar.md §2.
//
//   E1b (r31): npm run grammar:sync -- --sheet ~/WitoScope/ContentResearch/English/WitoScope_English_Grammar_2026-11-28-r31.xlsx
//                [--previous ~/WitoScope/ContentResearch/English/WitoScope_English_Grammar_2026-11-28.xlsx] [--dry-run] [--confirm-real]
//   Defaults for r31: --revision r31 --expect 232 --recheck-through 194 and both mapping files (r30 NEW-xx, r31 RD-xx / FE-xx).
//   E1 (r30) was: --revision r30 --expect 193 --recheck-through 0 --mapping docs/grammar/new-id-mapping-2026-11-28.csv
//   Real project: npx tsx --env-file=.env.real scripts/grammar-sync.ts … --dry-run, then the same with --confirm-real.
//
// First reserve the new topic IDs (the mapping file names them): npm run keys -- reserve --kind topic --prefix GT --count 39 --purpose "…".
// Rows up to --recheck-through are re-checked only: a difference from the CMS is reported, never written. Writes go through
// cms_create_strand / cms_save_curriculum / cms_save_order as the admin (audited before → after, by_label "grammar:sync <rev>"),
// one strand, chapter, topic or order list per transaction on a fresh connection, under the work lease. Safe to re-run:
// what already matches is "unchanged". A dry run does everything in one transaction and rolls it back.
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { assertCmsOwner, connect, freshConnections, takeLease, targetUrl, type Lease, type Sql } from './lib/db.ts';
import { applyChapter, applyOrder, applyOutline, applyStrand, applyTopic, planSync, readDbState, readSheetTopics, readTopicMapping, type ApplyResult, type SheetTopic } from './lib/grammar-sync.ts';

const args = process.argv.slice(2);
const opt = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] ?? null : null; };
const opts = (n: string) => args.flatMap((a, i) => (a === n && args[i + 1] ? [args[i + 1]!] : []));
const home = (p: string) => resolve(p.replace(/^~/, homedir()));
const sheetPath = opt('--sheet');
if (!sheetPath) { console.error('usage: npm run grammar:sync -- --sheet <xlsx> [--revision r31] [--expect 232] [--recheck-through 194] [--mapping <csv> …] [--previous <xlsx>] [--dry-run] [--confirm-real]'); process.exit(1); }
const docs = join(import.meta.dirname, '..', 'docs', 'grammar');
const revision = opt('--revision') ?? 'r31';
const expect = Number(opt('--expect') ?? 232), recheckThrough = Number(opt('--recheck-through') ?? 194);
const mappingPaths = (opts('--mapping').length ? opts('--mapping') : [join(docs, 'new-id-mapping-2026-11-28.csv'), join(docs, 'new-id-mapping-2026-11-28-r31.csv')]).map(home);
const dryRun = args.includes('--dry-run');
const url = targetUrl(), host = new URL(url).hostname;
const target = host === '127.0.0.1' || host === 'localhost' ? (new URL(url).pathname === '/cms_rehearsal' ? 'rehearsal' : 'local') : 'real';
if (target === 'real' && !dryRun && !args.includes('--confirm-real')) { console.error('Refused: a real-project sync needs a dry run first, then --confirm-real.'); process.exit(1); }
class DryRollback extends Error {}

const sheet = await readSheetTopics(home(sheetPath));
const mapping = new Map(mappingPaths.flatMap((p) => [...readTopicMapping(p)]));
const newRows = sheet.topics.filter((t) => t.row > recheckThrough);
console.log(`grammar:sync ${home(sheetPath).replace(homedir(), '~')} (sha ${sheet.sha256.slice(0, 12)}, ${revision}) → ${target}${dryRun ? ' (dry run)' : ''}: ${sheet.topics.length} topics`
  + (recheckThrough ? ` · rows 2–${recheckThrough} re-checked only (${sheet.topics.length - newRows.length}) · rows after: ${newRows.length} (${[...new Set(newRows.map((t) => t.strand))].join(', ')})` : '')
  + ` · mapping ${mapping.size} IDs`);

// rows 2–recheckThrough against the previous sheet, cell by cell (a report only)
const prevPath = opt('--previous');
const cellDiffs: string[] = [];
if (prevPath) {
  const prev = await readSheetTopics(home(prevPath));
  const fields: (keyof SheetTopic)[] = ['chapter_id', 'chapter', 'sheet_id', 'name', 'home', 'ticks', 'ixl', 'ncert', 'dav', 'sub_skills', 'notes', 'strand'];
  const within = (ts: SheetTopic[]) => new Map(ts.filter((t) => t.row <= recheckThrough).map((t) => [t.row, t]));
  const a = within(prev.topics), b = within(sheet.topics);
  for (const k of [...new Set([...a.keys(), ...b.keys()])].sort((x, y) => x - y)) {
    const x = a.get(k), y = b.get(k);
    if (!x || !y) { cellDiffs.push(`row ${k}: ${x ? 'gone' : 'new'} (${(x ?? y)!.sheet_id})`); continue; }
    for (const f of fields) if (JSON.stringify(x[f]) !== JSON.stringify(y[f])) cellDiffs.push(`row ${k} ${y.sheet_id} ${f}: ${JSON.stringify(x[f])} → ${JSON.stringify(y[f])}`);
  }
  console.log(`rows 2–${recheckThrough} vs ${home(prevPath).replace(homedir(), '~')} (sha ${prev.sha256.slice(0, 12)}): ${cellDiffs.length ? `${cellDiffs.length} cell difference(s)` : 'identical'}`);
  for (const d of cellDiffs) console.log(`  ≠ ${d}`);
}

const sql = connect();
let lease: Lease | null = null;
const results: ApplyResult[] = [];
try {
  await assertCmsOwner(sql);
  const admin = (await sql<{ admin: string }[]>`select value #>> '{}' as admin from cms.cms_config where key = 'admin_user_id'`)[0]!.admin;
  const planOpts = { revision, recheckThroughRow: recheckThrough, chapters: sheet.chapters };
  const plan = planSync(sheet.topics, await readDbState(sql), mapping, expect, planOpts);
  const fmt = (c: Record<string, number>) => Object.entries(c).map(([k, v]) => `${v} ${k.replace(/_/g, ' ')}`).join(' · ');
  console.log(`plan: ${fmt(plan.counts)}`);
  for (const r of plan.recheck) console.log(`  ≠ re-check row ${r.row} ${r.topic_id}: ${r.changes.join('; ')} (NOT written)`);
  for (const x of plan.strands) console.log(`  strand ${x.strand_id} "${x.name}" (sort ${x.sort})`);
  for (const c of plan.chapters) console.log(`  chapter ${c.chapter_id} "${c.name}" → ${c.strand_id || '(new strand)'}`);
  for (const p of plan.topics.filter((x) => x.action !== 'unchanged')) console.log(`  ${p.action.padEnd(6)} ${p.topic_id}${p.sheet_id !== p.topic_id ? ` (${p.sheet_id})` : ''}: ${p.changes.join('; ')}`);
  for (const o of plan.outline) console.log(`  order  class ${o.class} ${o.level}s${o.parent_id ? ` in ${o.parent_id}` : ''}: ${o.after.join(' ')}`);
  for (const o of plan.order) console.log(`  order  class ${o.class} ${o.chapter_id}: ${o.after.join(' ')}  (placed ${o.placed.join(', ')})`);
  if (plan.problems.length) { for (const x of plan.problems) console.log(`  ✗ ${x}`); throw new Error(`${plan.problems.length} problem(s); nothing written`); }
  lease = await takeLease({ kind: 'script', holder: `grammar:sync (pid ${process.pid})`, note: `Grammar sheet ${revision}${dryRun ? ' (dry run)' : ''}` });
  const todo = plan.topics.filter((p) => p.action !== 'unchanged');
  const ach = async (s: Sql) => (await s<{ n: number }[]>`select count(*)::int as n from cms.cms_topics t join cms.cms_chapters c on c.chapter_id = t.chapter_id where c.subject = 'grammar' and t.topic_kind = 'achievers'`)[0]!.n;
  const achBefore = await ach(sql);
  const run = async (unit: (label: string, fn: (s: Sql) => Promise<unknown>) => Promise<unknown>) => {
    for (const x of plan.strands) await unit(`strand ${x.strand_id}`, (s) => inTx(s, (tx) => applyStrand(tx, admin!, x, revision)));
    for (const c of plan.chapters) await unit(`chapter ${c.chapter_id}`, (s) => inTx(s, (tx) => applyChapter(tx, admin!, c, revision)));
    for (const p of todo) results.push(await unit(`topic ${p.topic_id}`, (s) => inTx(s, (tx) => applyTopic(tx, admin!, p, revision))) as ApplyResult);
    for (const o of plan.outline) await unit(`order ${o.class} ${o.level} ${o.parent_id ?? ''}`, (s) => inTx(s, (tx) => applyOutline(tx, admin!, o)));
    for (const o of plan.order) await unit(`order ${o.class} ${o.chapter_id}`, (s) => inTx(s, (tx) => applyOrder(tx, admin!, o)));
  };
  const afterLine = async (s: Sql) => { const after = planSync(sheet.topics, await readDbState(s), mapping, expect, planOpts);
    return `${fmt(after.counts)} · problems ${after.problems.length} · Achievers rows ${achBefore} → ${await ach(s)}`; };
  if (dryRun) {
    await sql.begin(async (tx) => { await run(async (_l, fn) => fn(tx as unknown as Sql)); console.log(`after (inside the dry run): ${await afterLine(tx as unknown as Sql)}`); throw new DryRollback(); })
      .catch((e) => { if (!(e instanceof DryRollback)) throw e; });
  } else {
    await run(freshConnections({ log: (s) => console.log(s) }) as never);
    console.log(`after: ${await afterLine(sql)}`);
  }
  console.log(`${dryRun ? 'dry run (rolled back): ' : ''}${plan.strands.length} strands · ${plan.chapters.length} chapters · ${results.filter((r) => r.action === 'create').length} topics created · `
    + `${results.filter((r) => r.action === 'update').length} updated · ${plan.outline.length + plan.order.length} order lists · re-check differences ${plan.recheck.length} (not written)`);
  const dir = join(import.meta.dirname, '..', '.local-import'); mkdirSync(dir, { recursive: true });
  const out = join(dir, `grammar-sync-${revision}-${target}${dryRun ? '-dry-run' : ''}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '')}.json`);
  writeFileSync(out, JSON.stringify({ target, dry_run: dryRun, revision, sheet_sha256: sheet.sha256, counts: plan.counts, recheck: plan.recheck, previous_sheet_cell_diffs: cellDiffs,
    strands: plan.strands, chapters: plan.chapters, topics: plan.topics, outline: plan.outline, order: plan.order, results }, null, 1) + '\n');
  console.log(`Report: ${out}`);
} catch (e) {
  console.error(`grammar:sync failed: ${(e as Error).message}`); process.exitCode = 1;
} finally {
  await lease?.release().catch(() => {});
  await sql.end();
}

async function inTx<T>(s: Sql, fn: (tx: Sql) => Promise<T>): Promise<T> {
  const x = s as unknown as { begin?: (f: (t: unknown) => Promise<T>) => Promise<T>; savepoint: (f: (t: unknown) => Promise<T>) => Promise<T> };
  return typeof x.begin === 'function' ? x.begin((t) => fn(t as Sql)) : x.savepoint((t) => fn(t as Sql));
}
