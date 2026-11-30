// English (Grammar) E2: import the Grammar concept catalogue (566 concepts + their misconception items, all Approved).
// Q45 (0062): the CMS is master for English concepts: the sheet only ADDS new concepts; one already in the CMS is never
// overwritten, and every difference is reported (fields; changed in the sheet or edited in the CMS).
// Plan docs/plan-2026-11-28-english-grammar.md §3.
//
//   npm run grammar:concepts -- --sheet ~/WitoScope/ContentResearch/English/WitoScope_English_Grammar_2026-11-28.xlsx
//        [--mapping docs/grammar/new-id-mapping-2026-11-28.csv] [--regional docs/grammar/regional-review-2026-11-28.csv]
//        [--dry-run] [--confirm-real] [--sample GT0191-C02,…]
//   Real project: npx tsx --env-file=.env.real scripts/grammar-concepts.ts … --dry-run, then --confirm-real.
//
// Needs E1 (the topics, incl. GT0186–GT0194). Batches of 25 concepts, one transaction each on a fresh connection, under
// the work lease; idempotent by concept ID (same content = unchanged). A dry run does it all in one transaction, rolled back.
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { assertCmsOwner, connect, freshConnections, takeLease, targetUrl, type Lease, type Sql } from './lib/db.ts';
import { buildPayloads, BY_LABEL, readMapping, readRegional, readSheetConcepts, type ConceptPayload } from './lib/grammar-concepts.ts';

const args = process.argv.slice(2);
const opt = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] ?? null : null; };
const home = (p: string) => resolve(p.replace(/^~/, homedir()));
const docs = join(import.meta.dirname, '..', 'docs', 'grammar');
const sheetPath = opt('--sheet');
if (!sheetPath) { console.error('usage: npm run grammar:concepts -- --sheet <xlsx> [--mapping <csv>] [--regional <csv>] [--dry-run] [--confirm-real] [--sample ids]'); process.exit(1); }
const dryRun = args.includes('--dry-run');
const url = targetUrl(), host = new URL(url).hostname;
const target = host === '127.0.0.1' || host === 'localhost' ? (new URL(url).pathname === '/cms_rehearsal' ? 'rehearsal' : 'local') : 'real';
if (target === 'real' && !dryRun && !args.includes('--confirm-real')) { console.error('Refused: a real-project import needs a dry run first, then --confirm-real.'); process.exit(1); }
class DryRollback extends Error {}

const sheet = await readSheetConcepts(home(sheetPath));
const mapping = readMapping(home(opt('--mapping') ?? join(docs, 'new-id-mapping-2026-11-28.csv')));
const regional = readRegional(home(opt('--regional') ?? join(docs, 'regional-review-2026-11-28.csv')));
const b = buildPayloads(sheet.concepts, mapping, regional);
const items = b.payloads.reduce((n, p) => n + p.misconceptions.length, 0);
console.log(`grammar:concepts ${home(sheetPath).replace(homedir(), '~')} (sha ${sheet.sha256.slice(0, 12)}) → ${target}${dryRun ? ' (dry run)' : ''}`);
console.log(`sheet: ${sheet.concepts.length} concepts · ${items} misconception items (${b.twoItem.length} concepts split into 2) · ${b.remapped.length} NEW-xx IDs remapped · `
  + `regional ${b.payloads.filter((p) => p.regional_flag).length} flagged (${b.regionalFromNotes.length} from the notes) · US forms not parsed: ${b.unparsed.length}`);
if (b.problems.length) { for (const x of b.problems) console.log(`  ✗ ${x}`); console.error(`Refused: ${b.problems.length} problem(s) in the sheet; nothing written.`); process.exit(1); }

const sql = connect();
let lease: Lease | null = null;
try {
  await assertCmsOwner(sql);
  const tally: Record<string, number> = {};
  // Q45 (0062): the CMS is master; a concept already in the CMS is never written; what differs is reported
  type Res = { concept_id: string; result: string; fields?: string[]; sheet_changed?: boolean };
  const differs: Res[] = [];
  const batch = async (s: Sql, chunk: ConceptPayload[]) => (await s`select cms.cms_import_grammar_concepts(${s.json({ by_label: BY_LABEL, concepts: chunk } as never)}) as r`)[0]!.r as { concepts: Res[] };
  const add = (r: { concepts: Res[] }) => { for (const c of r.concepts) { tally[c.result] = (tally[c.result] ?? 0) + 1; if (c.result === 'differs') differs.push(c); } };
  const counts = async (s: Sql) => (await s<{ c: number; m: number; a: number; f: number }[]>`select (select count(*)::int from cms.cms_concepts where subject = 'grammar') c,
    (select count(*)::int from cms.cms_misconceptions where misconception_id like 'GT%' and status = 'active') m,
    (select count(*)::int from cms.cms_concepts where subject = 'grammar' and status = 'active') a, (select count(*)::int from cms.cms_concepts where regional_flag) f`)[0]!;
  const sampleIds = (opt('--sample') ?? '').split(',').filter(Boolean);
  const samples = async (s: Sql) => sampleIds.length ? (await s`select concept_id, cms.cms_grammar_concept_json(concept_id) as j from cms.cms_concepts where concept_id = any(${sampleIds}) order by concept_id`).map((r) => r.j) : [];
  const before = await counts(sql);
  lease = await takeLease({ kind: 'script', holder: `grammar:concepts (pid ${process.pid})`, note: `Grammar concepts ${dryRun ? '(dry run)' : ''}` });
  let after: Awaited<ReturnType<typeof counts>>, stored: unknown[] = [];
  if (dryRun) {
    await sql.begin(async (tx) => {
      for (let i = 0; i < b.payloads.length; i += 25) add(await batch(tx as unknown as Sql, b.payloads.slice(i, i + 25)));
      after = await counts(tx as unknown as Sql); stored = await samples(tx as unknown as Sql); throw new DryRollback();
    }).catch((e) => { if (!(e instanceof DryRollback)) throw e; });
  } else {
    const unit = freshConnections({ log: (x) => console.log(x) });
    for (let i = 0; i < b.payloads.length; i += 25) {
      const r = await unit(`concepts ${i + 1}–${Math.min(i + 25, b.payloads.length)}`, (c) => c.begin((tx) => batch(tx as unknown as Sql, b.payloads.slice(i, i + 25))));
      add(r);
      if ((i / 25) % 5 === 0) console.log(`  batch ${i / 25 + 1}/${Math.ceil(b.payloads.length / 25)}: ${JSON.stringify(r.concepts.reduce((m: Record<string, number>, x) => (m[x.result] = (m[x.result] ?? 0) + 1, m), {}))}`);
    }
    after = await counts(sql); stored = await samples(sql);
  }
  console.log(`${dryRun ? 'dry run (rolled back): ' : ''}${Object.entries(tally).map(([k, v]) => `${v} ${k}`).join(' · ')}`);
  console.log(`Grammar concepts ${before.c} → ${after!.c} (active ${after!.a}) · active misconception items ${before.m} → ${after!.m} · regional flags ${before.f} → ${after!.f}`);
  if (differs.length) {
    const byField = differs.flatMap((d) => d.fields ?? []).reduce((m: Record<string, number>, f) => (m[f] = (m[f] ?? 0) + 1, m), {});
    console.log(`  ${differs.length} differ from the CMS and were left as the CMS has them (the CMS is master): ${differs.filter((d) => d.sheet_changed).length} changed in the sheet since its last import, `
      + `${differs.filter((d) => !d.sheet_changed).length} edited in the CMS · fields: ${Object.entries(byField).map(([k, v]) => `${k} ${v}`).join(', ')}`);
    for (const d of differs.slice(0, 20)) console.log(`    ${d.concept_id}: ${(d.fields ?? []).join(', ')}${d.sheet_changed ? ' (sheet changed)' : ' (edited in the CMS)'}`);
    if (differs.length > 20) console.log(`    … ${differs.length - 20} more in the report`);
  }
  const dir = join(import.meta.dirname, '..', '.local-import'); mkdirSync(dir, { recursive: true });
  const out = join(dir, `grammar-concepts-${target}${dryRun ? '-dry-run' : ''}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '')}.json`);
  writeFileSync(out, JSON.stringify({ target, dry_run: dryRun, sheet_sha256: sheet.sha256, tally, before, after: after!, differs, two_item_splits: b.twoItem,
    remapped: b.remapped, regional_from_notes: b.regionalFromNotes, us_forms_not_parsed: b.unparsed,
    regional: b.payloads.filter((p) => p.regional_flag).map((p) => ({ concept_id: p.concept_id, rule: p.regional_item_rule, other_forms: p.regional_other_forms })),
    samples_stored: stored, samples_payload: b.payloads.filter((p) => sampleIds.includes(p.concept_id)) }, null, 1) + '\n');
  console.log(`Report: ${out}`);
} catch (e) {
  console.error(`grammar:concepts failed: ${(e as Error).message}`); process.exitCode = 1;
} finally {
  await lease?.release().catch(() => {});
  await sql.end();
}
