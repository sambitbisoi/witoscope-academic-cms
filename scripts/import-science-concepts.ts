// npm run import:science-concepts — new Science topics ("concepts") and content rows ("micro-concepts") from a file, IDs as given
// (session B, Sambit 24 Dec 2026; scripts/lib/science-concepts.ts, migration 0085).
//   npx tsx [--env-file=.env.real] scripts/import-science-concepts.ts [--dir <folder>] (--check | --dry-run [--with-migration <0085 file>] | --confirm-real)
//        [--map <frozen id map csv>] [--report <json>] [--expect "chapters=2,new_topics=37,rows=245"] [--what "<audit reason>"]
//   --check         read-only: file checks, checks against the CMS, the plan. The FIRST --check writes the frozen ID map
//                   (default <repo>/.local-import/science-concepts-id-map.csv); later runs read it and never change it.
//   --dry-run       everything in ONE transaction that is rolled back. --with-migration applies 0085 inside it when the kind is missing.
//   --confirm-real  needed to write to any database that is not this repo's local container. Needs the frozen map.
// Stops (exit 2) on any failed check, including an ID clash; exit 3 when a table outside the allowed ones changed (rolled back).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { assertCmsOwner, connect, freshConnections, type Lease, takeLease, targetUrl } from './lib/db.ts';
import { diffFingerprints, fingerprint, maxId } from './lib/fingerprint.ts';
import { checkAgainstDb, type Expect, FILES, type ImportResult, MAP_FILE, mapToCsv, parseInputs, parseMap, writeImport } from './lib/science-concepts.ts';

const args = process.argv.slice(2);
const opt = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] ?? null : null);
const repo = join(import.meta.dirname, '..');
const dir = opt('--dir') ?? join(repo, '.local-import', 'science-concepts');
const mapPath = opt('--map') ?? join(repo, '.local-import', MAP_FILE);
const check = args.includes('--check'), dryRun = args.includes('--dry-run'), confirmReal = args.includes('--confirm-real');
const withMigration = opt('--with-migration');
const what = opt('--what') ?? 'Science concepts + micro-concepts from the olympiad course map (session B, Sambit 24 Dec 2026)';
const host = new URL(targetUrl()).hostname, local = host === '127.0.0.1' || host === 'localhost';
const target = local ? 'local' : 'REAL';
if ([check, dryRun, confirmReal].filter(Boolean).length > 1) { console.error('Give one of --check, --dry-run, --confirm-real.'); process.exit(1); }
if (withMigration && !dryRun) { console.error('--with-migration is for --dry-run only (apply migrations with migrate-guarded).'); process.exit(1); }
if (!local && !check && !dryRun && !confirmReal) { console.error(`Refusing to write to ${host} without --confirm-real (or use --check / --dry-run).`); process.exit(1); }
const expect: Expect | null = opt('--expect') ? Object.fromEntries(opt('--expect')!.split(',').map((kv) => { const [k, v] = kv.split('='); return [k!.trim(), Number(v)]; })) : null;
const ALLOWED = ['cms_chapters', 'cms_topics', 'cms_topic_classes', 'cms_topic_order', 'cms_chapter_order', 'cms_topic_class_proposals', 'cms_content_rows',
  'cms_key_reservations', 'cms_work_lease'];

const inp = parseInputs({ chapters: readFileSync(join(dir, FILES.chapters), 'utf8'), topics: readFileSync(join(dir, FILES.topics), 'utf8'), rows: readFileSync(join(dir, FILES.rows), 'utf8') }, expect);
console.log(`science concepts import → ${target} (${check ? 'check only' : dryRun ? 'DRY RUN, rolled back' : 'WRITE'}) from ${dir}`);
console.log(`files: ${inp.chapters.length} new chapters, ${inp.topics.filter((t) => !t.existing_topic_id).length} new topics, ${inp.topics.filter((t) => t.existing_topic_id).length} existing topics, ${inp.rows.length} rows`);
for (const w of inp.warnings) console.log(`  warning: ${w}`);
if (inp.stops.length) { console.log(`STOP: the files fail ${inp.stops.length} check(s):`); for (const s of inp.stops) console.log(`  ✗ ${s}`); process.exit(2); }
let frozen = null;
if (existsSync(mapPath)) {
  const m = parseMap(readFileSync(mapPath, 'utf8'));
  if (m.stops.length) { console.log('STOP: the frozen map is broken:'); for (const s of m.stops) console.log(`  ✗ ${s}`); process.exit(2); }
  frozen = m.map;
  console.log(`frozen ID map: ${mapPath} (${frozen.length} entries; never rewritten)`);
} else if (!check) { console.error(`No frozen ID map at ${mapPath}: run --check first (it writes the map), then review it.`); process.exit(2); }

const report: Record<string, unknown> = { target, mode: check ? 'check' : dryRun ? 'dry_run' : 'write', dir, files: inp.hashes, map: frozen ? mapPath : null, at: new Date().toISOString() };
const saveReport = () => { const p = opt('--report'); if (p) writeFileSync(p, JSON.stringify(report, null, 1)); };
class Rollback extends Error { constructor(public r: unknown) { super('rolled back'); } }
const sql = connect();
let lease: Lease | null = null;
let code = 0;
try {
  await assertCmsOwner(sql);
  if (!check) lease = await takeLease({ kind: 'script', holder: `import:science-concepts (pid ${process.pid})`, note: `science concepts import${dryRun ? ' (dry run)' : ''}` });
  const db = await sql.begin('read only', (tx) => checkAgainstDb(tx as never, inp, frozen)) as Awaited<ReturnType<typeof checkAgainstDb>>;
  console.log('\ncheck | result'); for (const t of db.table) console.log(`${t.ok ? '✓' : '✗'} ${t.check} | ${t.result}`);
  for (const w of db.warnings) console.log(`  warning: ${w}`);
  const p = db.plan;
  console.log(`\nIDs ${frozen ? 'from the frozen map' : 'the CMS would give now'}:`);
  for (const e of p.ids) console.log(`  ${e.kind} ${e.key} → ${e.id}  ${e.name}${e.local_ids ? ` [${e.local_ids}]` : ''}${e.kind === 'topic' ? ` in ${e.chapter}` : ` (strand ${e.chapter})`}`);
  if (p.topicBlock) console.log(`topic block: ${p.topicBlock.first}–${p.topicBlock.last} (${p.topicBlock.count}), ${p.topicBlock.mode === 'reserve' ? 'reserved by the import in its transaction' : 'already held by an open reservation'}`);
  console.log(`proposed links on existing topics: ${p.proposals.length ? p.proposals.map((x) => `${x.topic_id} · class ${x.class} (${x.role}; ${x.reason})`).join('; ') : 'none'}`);
  console.log(`links already there: ${p.linkedAlready.length ? p.linkedAlready.map((x) => `${x.topic_id} · class ${x.class} (${x.how})`).join('; ') : 'none'}`);
  console.log(`already imported (skipped): ${p.skippedChapters.length} chapters, ${p.skippedTopics.length} topics, ${p.skippedRows.length} rows`);
  Object.assign(report, { checks: db.table, warnings: [...inp.warnings, ...db.warnings], plan: p });
  if (db.stops.length) { console.log(`\nSTOP: ${db.stops.length} check(s) against the CMS failed; nothing written.`); code = 2; }
  else if (check) {
    if (!frozen) {
      mkdirSync(dirname(mapPath), { recursive: true });
      writeFileSync(mapPath, mapToCsv(p.fresh));
      console.log(`\nFROZEN ID map written: ${mapPath}. From now on every run uses exactly these IDs and refuses if one is taken.`);
      Object.assign(report, { map_written: mapPath });
    }
  } else {
    const gitCommit = (() => { try { return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return null; } })();
    const before = await fingerprint(sql);
    const upTo = { cms_reviews: { col: 'review_id', max: await maxId(sql, 'cms_reviews', 'review_id') }, cms_imports: { col: 'import_id', max: await maxId(sql, 'cms_imports', 'import_id') } };
    const runUnit = freshConnections();
    let res: ImportResult & { counts?: Record<string, number>; changed?: string[]; migrated?: boolean };
    try {
      res = await runUnit('science concepts import', (s) => s.begin(async (tx) => {
        let migrated = false;
        if (withMigration) {
          const [k] = await tx`select pg_get_constraintdef(oid) d from pg_constraint where conname = 'cms_imports_kind_check'`;
          if (!String(k?.d ?? '').includes('science_concepts')) { await tx.unsafe(readFileSync(withMigration, 'utf8')); migrated = true; }
        }
        const again = await checkAgainstDb(tx as never, inp, frozen);   // inside the transaction: nothing changed since the check
        if (again.stops.length) throw new Error(`a check failed inside the transaction: ${again.stops.join('; ')}`);
        const r = await writeImport(tx as never, inp, again.plan, { dryRun, gitCommit, reason: what });
        const after = await fingerprint(tx as never, { upTo });
        const changed = diffFingerprints(before, after, ALLOWED);
        const [c] = await tx`select (select count(*)::int from cms.cms_content_rows) rows, (select count(*)::int from cms.cms_topics where topic_id like 'ST%') topics,
          (select count(*)::int from cms.cms_chapters where subject = 'science') chapters, (select count(*)::int from cms.cms_topic_class_proposals) proposals`;
        const out = { ...r, counts: c, changed, migrated };
        if (dryRun || changed.length) throw new Rollback(out);
        return out;
      }) as never);
    } catch (e) { if (!(e instanceof Rollback)) throw e; res = e.r as typeof res; }
    const n = res.inserted;
    console.log(`\n${dryRun ? 'would insert (rolled back)' : 'inserted'}: ${n.chapters} chapters, ${n.topics} topics (${n.topic_links} class links), ${n.proposals} proposed links, `
      + `${n.rows} content rows, ${n.order_lists} order lists, ${n.reservations} reservation, ${n.reviews} audit rows, ${n.imports} cms_imports row${res.migrated ? '; 0085 applied inside the transaction' : ''}`);
    console.log(`skipped (already there): ${res.skipped.chapters} chapters, ${res.skipped.topics} topics, ${res.skipped.rows} rows`);
    if (res.counts) console.log(`tables inside the transaction: ${JSON.stringify(res.counts)}`);
    console.log(`other tables changed: ${res.changed?.length ? res.changed.join('; ') : 'none'}`);
    Object.assign(report, { result: res });
    if (res.changed?.length) { console.log('STOP: other tables changed; rolled back.'); code = 3; }
    else if (!dryRun) {
      const rowMap = join(dirname(mapPath), 'science-concepts-row-map.csv');
      writeFileSync(rowMap, 'proposed_id,row_id,topic_id\n' + res.rowMap.map((m) => `${m.proposed_id},${m.row_id},${m.topic_id}`).join('\n') + '\n');
      console.log(`row map: ${rowMap}`);
    }
  }
} catch (e) { console.error(`science concepts import failed: ${(e as Error).message}`); code = 1; report.error = (e as Error).message; }
finally { saveReport(); await lease?.release().catch(() => {}); await sql.end(); }
process.exit(code);
