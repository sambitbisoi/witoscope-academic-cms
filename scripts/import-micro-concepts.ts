// npm run import:micro-concepts — the add-only import of a micro-concept set (build step 3, Sambit 16 Dec 2026; scripts/lib/micro-concepts.ts).
//   npx tsx [--env-file=.env.real] scripts/import-micro-concepts.ts [--dir <folder>] (--check | --dry-run [--with-migration <0070 file>] | --confirm-real)
//        [--id-map <csv>] [--report <json>] [--expect none] [--what "<audit reason>"] [--subject math|grammar]
//   --subject grammar  English (0086): concepts and questions must be English (GQ…); types base_skill / rule / exception / usage /
//                      misconception; roles primary / secondary / additional (1 primary, at most 1 secondary); confidence also low.
//                      Needs --dir and --expect none (the Fractions pilot counts are Math).
//   --check            read-only: the file checks and the checks against the CMS; prints the table; writes nothing
//   --dry-run          everything in ONE transaction that is rolled back (cms.dry_run on: the mint records nothing).
//                      --with-migration applies the given migration file inside that transaction first (when the statement column is missing)
//   --confirm-real     needed to write to any database that is not this repo's local container
// Stops (exit 2) on any failed check; exit 3 when a table other than the three micro-concept tables (and the grow-only audit/registry rows)
// changed inside the transaction (it is rolled back). Re-running writes nothing. The ID map (local_ref → MCR-####) is written after a commit:
// to --id-map, or by default <dir>/MCR-ID-MAP.csv when the target is not local.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { assertCmsOwner, connect, freshConnections, type Lease, takeLease, targetUrl } from './lib/db.ts';
import { diffFingerprints, fingerprint, maxId } from './lib/fingerprint.ts';
import { checkAgainstDb, distribution, FILES, type ImportResult, parseInputs, PILOT_EXPECT, type Subject, SUBJECTS, writeImport } from './lib/micro-concepts.ts';

const args = process.argv.slice(2);
const opt = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] ?? null : null);
const subject = (opt('--subject') ?? 'math') as Subject;
if (!SUBJECTS.includes(subject)) { console.error(`--subject is ${SUBJECTS.join(' or ')}`); process.exit(1); }
if (subject !== 'math' && (!opt('--dir') || opt('--expect') !== 'none')) { console.error('--subject grammar needs --dir <folder> and --expect none.'); process.exit(1); }
const dir = opt('--dir') ?? join(homedir(), 'WitoScope/ContentResearch/Math/micro-concepts');
const check = args.includes('--check'), dryRun = args.includes('--dry-run'), confirmReal = args.includes('--confirm-real');
const withMigration = opt('--with-migration');
const what = opt('--what') ?? 'micro-concepts import: Fractions pilot (build step 3, Sambit 16 Dec 2026)';
const host = new URL(targetUrl()).hostname, local = host === '127.0.0.1' || host === 'localhost';
const target = local ? 'local' : 'REAL';
if ([check, dryRun, confirmReal].filter(Boolean).length > 1) { console.error('Give one of --check, --dry-run, --confirm-real.'); process.exit(1); }
if (withMigration && !dryRun) { console.error('--with-migration is for --dry-run only (apply migrations with migrate-guarded).'); process.exit(1); }
if (!local && !check && !dryRun && !confirmReal) { console.error(`Refusing to write to ${host} without --confirm-real (or use --check / --dry-run).`); process.exit(1); }
const idMapPath = opt('--id-map') ?? (local ? null : join(dir, 'MCR-ID-MAP.csv'));
const tables = ['cms_micro_concepts', 'cms_question_micro_concepts', 'cms_micro_concept_misconceptions'];

const inp = parseInputs({ micro: readFileSync(join(dir, FILES.micro), 'utf8'), links: readFileSync(join(dir, FILES.links), 'utf8'),
  catalogue: readFileSync(join(dir, FILES.catalogue), 'utf8') }, opt('--expect') === 'none' ? null : PILOT_EXPECT, subject);
console.log(`micro-concepts import (${subject}) → ${target} (${check ? 'check only' : dryRun ? 'DRY RUN, rolled back' : 'WRITE'}) from ${dir}`);
console.log(`columns: ${FILES.catalogue}: ${inp.columns.catalogue.join(', ')}`);
console.log(`files: ${inp.micro.length} micro-concepts (${inp.micro.filter((r) => r.type === 'base_skill').length} base skills), ${new Set(inp.micro.map((r) => r.concept_id)).size} concepts, `
  + `${inp.links.length} question links (${inp.links.filter((l) => l.role === 'primary').length} primary), ${inp.catalogueRows} catalogue rows → ${inp.catLinks.length} misconception links`);
for (const w of inp.warnings) console.log(`  warning: ${w}`);
if (inp.stops.length) { console.log(`STOP: the files fail ${inp.stops.length} check(s):`); for (const s of inp.stops) console.log(`  ✗ ${s}`); process.exit(2); }

const report: Record<string, unknown> = { subject, target, mode: check ? 'check' : dryRun ? 'dry_run' : 'write', dir, files: inp.hashes, at: new Date().toISOString() };
const saveReport = () => { const p = opt('--report'); if (p) writeFileSync(p, JSON.stringify(report, null, 1)); };
class Rollback extends Error { constructor(public r: unknown) { super('rolled back'); } }
const sql = connect();
let lease: Lease | null = null;
let code = 0;
try {
  await assertCmsOwner(sql);
  lease = await takeLease({ kind: 'script', holder: `import:micro-concepts (pid ${process.pid})`, note: `micro-concepts import${dryRun ? ' (dry run)' : check ? ' (check)' : ''}` });
  const db = await checkAgainstDb(sql, inp);
  console.log('\ncheck | result'); for (const t of db.table) console.log(`${t.ok ? '✓' : '✗'} ${t.check} | ${t.result}`);
  for (const w of db.warnings) console.log(`  warning: ${w}`);
  console.log(`cross-concept primary links (primary micro-concept not of the question's main concept; warning only): ${db.crossConcept.length}, of which ${db.crossConcept.filter((c) => c.outside_all).length} outside all its concepts`);
  if (db.crossConcept.length > 40) console.log(`  (first 40 of ${db.crossConcept.length}; all in --report)`);
  for (const c of db.crossConcept.slice(0, 40)) console.log(`  ${c.question_id} → ${c.local_ref} (concept ${c.micro_concept_concept}; main ${c.main_concepts.join(', ') || 'none'}; all ${c.question_concepts.join(', ')})${c.outside_all ? ' [outside all]' : ''}`);
  const dist = distribution(inp);
  const zp = dist.zeroPrimary;
  console.log(`zero PRIMARY questions: ${zp.length} (${zp.filter((z) => z.type === 'base_skill').length} base skills, ${zp.filter((z) => z.type !== 'base_skill').length} others)`);
  console.log(`questions per micro-concept: min ${dist.min}, median ${dist.median}, max ${dist.max}; zero questions (any link): ${dist.zero.length} `
    + `(${dist.zero.filter((z) => z.type === 'base_skill').length} base skills, ${dist.zero.filter((z) => z.type !== 'base_skill').length} others${dist.zero.some((z) => z.type !== 'base_skill') ? `: ${dist.zero.filter((z) => z.type !== 'base_skill').map((z) => `${z.local_ref} ${z.type}`).join(', ')}` : ''})`);
  console.log(`already in the CMS (skipped): ${db.skipped.micro.length} micro-concepts, ${db.skipped.links} question links, ${db.skipped.catLinks} misconception links`);
  Object.assign(report, { checks: db.table, warnings: [...inp.warnings, ...db.warnings], cross_concept: db.crossConcept, distribution: dist, skipped: db.skipped });
  if (db.stops.length) { console.log(`\nSTOP: ${db.stops.length} check(s) against the CMS failed.`); code = 2; }
  else if (!check) {
    const gitCommit = (() => { try { return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return null; } })();
    const before = await fingerprint(sql);
    const upTo = { cms_reviews: { col: 'review_id', max: await maxId(sql, 'cms_reviews', 'review_id') }, cms_imports: { col: 'import_id', max: await maxId(sql, 'cms_imports', 'import_id') },
      cms_key_reservations: { col: 'reservation_id', max: await maxId(sql, 'cms_key_reservations', 'reservation_id') } };
    const runUnit = freshConnections();
    let res: ImportResult & { counts?: Record<string, number>; samples?: unknown[]; changed?: string[]; migrated?: boolean };
    try {
      res = await runUnit('micro-concepts import', (s) => s.begin(async (tx) => {
        let migrated = false;
        if (withMigration) {
          const [col] = await tx`select 1 from information_schema.columns where table_schema = 'cms' and table_name = 'cms_micro_concepts' and column_name = 'statement'`;
          if (!col) { await tx.unsafe(readFileSync(withMigration, 'utf8')); migrated = true; }
        }
        const r = await writeImport(tx, inp, { dryRun, gitCommit, reason: what });
        const after = await fingerprint(tx, { upTo });
        const changed = diffFingerprints(before, after, [...tables, 'cms_work_lease']);
        const [c] = await tx`select (select count(*)::int from cms.cms_micro_concepts) micro, (select count(*)::int from cms.cms_micro_concepts where btrim(coalesce(statement, '')) = '') no_statement,
          (select count(*)::int from cms.cms_micro_concepts where status <> 'proposed' or ceiling_complexity is not null) not_proposed,
          (select count(*)::int from cms.cms_question_micro_concepts) links, (select count(*)::int from cms.cms_question_micro_concepts where reviewed) reviewed,
          (select count(*)::int from cms.cms_micro_concept_misconceptions) cat_links`;
        const samples = await tx`select micro_id, local_ref, type, statement from cms.cms_micro_concepts where local_ref = any(${
          ['misconception', 'hidden_rule', 'question_pattern', 'shortcut', 'base_skill', 'rule', 'exception', 'usage'].map((t) => inp.micro.find((m) => m.type === t)?.local_ref).filter(Boolean) as string[]}) order by micro_id`;
        const out = { ...r, counts: c, samples, changed, migrated };
        if (dryRun || changed.length) throw new Rollback(out);
        return out;
      }) as never);
    } catch (e) { if (!(e instanceof Rollback)) throw e; res = e.r as typeof res; }
    console.log(`\n${dryRun ? 'would insert (rolled back)' : 'inserted'}: ${res.inserted.micro} micro-concepts, ${res.inserted.links} question links, ${res.inserted.catLinks} misconception links, `
      + `${res.inserted.reviews} audit rows (cms_reviews), ${res.inserted.imports} cms_imports row, ${res.inserted.registry} registry rows${res.migrated ? '; the migration was applied inside the transaction' : ''}`);
    console.log(`skipped (already there): ${res.skipped.micro} micro-concepts, ${res.skipped.links} question links, ${res.skipped.catLinks} misconception links`);
    if (res.counts) console.log(`tables inside the transaction: ${JSON.stringify(res.counts)}`);
    const newIds = res.idMap.filter((m) => m.new).map((m) => m.micro_id);
    if (newIds.length) console.log(`IDs: ${newIds[0]} … ${newIds[newIds.length - 1]} (${newIds.length})`);
    for (const x of (res.samples ?? []) as { micro_id: string; local_ref: string; type: string; statement: string }[]) console.log(`  sample ${x.micro_id} ${x.local_ref} (${x.type}): ${x.statement}`);
    console.log(`other tables changed: ${res.changed?.length ? res.changed.join('; ') : 'none'}`);
    Object.assign(report, { result: res });
    if (res.changed?.length) { console.log('STOP: other tables changed; rolled back.'); code = 3; }
    else if (!dryRun && idMapPath && res.idMap.length) {
      writeFileSync(idMapPath, 'local_ref,micro_id\n' + res.idMap.map((m) => `${m.local_ref},${m.micro_id}`).join('\n') + '\n');
      console.log(`ID map: ${idMapPath}`);
    }
  }
} catch (e) { console.error(`micro-concepts import failed: ${(e as Error).message}`); code = 1; report.error = (e as Error).message; }
finally { saveReport(); await lease?.release().catch(() => {}); await sql.end(); }
process.exit(code);
