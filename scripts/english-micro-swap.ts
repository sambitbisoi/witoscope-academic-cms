// npm run english:swap — the English micro-concepts load: placeholders → real IDs, between the load steps. Writes files only.
//   --stage concepts   after english:concepts: NEW-xx → the real concept IDs (concepts/concept-map-<target>.csv) in
//                      micro/micro_concepts.csv (concept_id, local_ref NEW-xx-Mnn → GTxxxx-Cnn-Mnn, placeholder kept in notes)
//                      and every pack → <load>/staged-<target>/micro/ (all rows), micro-NN/ (≤ --micro-per-part rows each, to import
//                      in order) and staged-<target>/packs/
//   --stage links      after the packs (reads the CMS, read-only): the run IDs of the imported questions → GQxxxxxx
//                      (cms_generation_items of the runs <prefix>-Pnn), NEW-xx refs → real, in links/links.csv; split into
//                      staged-<target>/links-NN/ folders for import:micro-concepts (micro_concepts.csv in full — its rows
//                      are skipped as present — + at most --links-per-part links, a question's links kept together)
//   npm run english:swap -- --load ~/WitoScope/english-load-2026-12-26 --stage concepts|links [--target local-cms_en86_r|real] [--run-prefix EN-MICRO]
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { assertRole, connect, targetUrl } from './lib/db.ts';
import { CAT_HEAD, LINK_HEAD, MICRO_HEAD, swapId, swapPackQuestion, toCsv } from './lib/english-micro-load.ts';
import { packProblems, type EnglishPackQuestion, type Pack } from './lib/gen-pack.ts';
import { parseCsv } from './lib/updates.ts';

const args = process.argv.slice(2);
const opt = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] ?? null : null; };
const load = resolve((opt('--load') ?? '~/WitoScope/english-load-2026-12-26').replace(/^~/, homedir()));
const stage = opt('--stage');
const u = new URL(targetUrl());
const target = opt('--target') ?? (u.hostname === '127.0.0.1' || u.hostname === 'localhost' ? `local-${u.pathname.slice(1)}` : 'real');
const prefix = opt('--run-prefix') ?? 'EN-MICRO';
const perPart = Number(opt('--links-per-part') ?? 2500);
// real pooler: one transaction with ~1,000 round trips is not reliable; the importer mints one statement per micro-concept,
// so micro-concepts go in folders of at most --micro-per-part rows (a concept's rows together, file order kept)
const microPerPart = Number(opt('--micro-per-part') ?? 200);
if (stage !== 'concepts' && stage !== 'links') { console.error('usage: npm run english:swap -- --load <dir> --stage concepts|links [--target …]'); process.exit(1); }
const staged = join(load, `staged-${target}`);
const rows = (p: string) => parseCsv(readFileSync(p, 'utf8')).rows.map((r) => r.values as Record<string, string>);
const mapPath = join(load, 'concepts', `concept-map-${target}.csv`);
if (!existsSync(mapPath)) { console.error(`No ${mapPath.replace(homedir(), '~')}: run english:concepts on ${target} first.`); process.exit(1); }
const cmap = new Map(rows(mapPath).map((r) => [r.placeholder!, r.concept_id!]));
const cname = new Map(rows(mapPath).map((r) => [r.concept_id!, r.name!]));
if ([...cmap.values()].some((v) => !/^GT\d{4}-C\d{2}$/.test(v ?? ''))) { console.error('The concept map has a row without its real ID.'); process.exit(1); }
const problems: string[] = [];

if (stage === 'concepts') {
  mkdirSync(join(staged, 'micro'), { recursive: true }); mkdirSync(join(staged, 'packs'), { recursive: true });
  const micro = rows(join(load, 'micro/micro_concepts.csv')).map((r) => {
    if (!/^NEW-\d{2}/.test(r.local_ref!)) return r;
    const id = swapId(r.concept_id!, cmap);
    return { ...r, concept_id: id, concept_name: cname.get(id) ?? r.concept_name, local_ref: swapId(r.local_ref!, cmap), notes: [r.notes, `placeholder ${r.local_ref}`].filter(Boolean).join(' · ') };
  });
  writeFileSync(join(staged, 'micro/micro_concepts.csv'), toCsv(MICRO_HEAD, micro));   // all rows: the link folders carry it
  writeFileSync(join(staged, 'micro/question_links.csv'), toCsv(LINK_HEAD, []));
  writeFileSync(join(staged, 'micro/catalogue_links.csv'), toCsv(CAT_HEAD, []));
  // a concept's rows together (the importer needs each concept's Base in the same file): the run's proposals come after all
  // workbook rows in micro_concepts.csv, so group by concept first (first appearance order, rows in file order within a concept)
  const firstAt = new Map<string, number>(); micro.forEach((r, i) => { if (!firstAt.has(r.concept_id!)) firstAt.set(r.concept_id!, i); });
  const grouped = micro.map((r, i) => ({ r, i })).sort((a, b) => firstAt.get(a.r.concept_id!)! - firstAt.get(b.r.concept_id!)! || a.i - b.i).map((x) => x.r);
  const mparts: (typeof micro)[] = [[]];
  for (let i = 0; i < grouped.length;) {
    let j = i; while (j < grouped.length && grouped[j]!.concept_id === grouped[i]!.concept_id) j++;
    if (mparts.at(-1)!.length && mparts.at(-1)!.length + (j - i) > microPerPart) mparts.push([]);
    mparts.at(-1)!.push(...grouped.slice(i, j)); i = j;
  }
  mparts.forEach((p, k) => {
    const d = join(staged, `micro-${String(k + 1).padStart(2, '0')}`); mkdirSync(d, { recursive: true });
    writeFileSync(join(d, 'micro_concepts.csv'), toCsv(MICRO_HEAD, p));
    writeFileSync(join(d, 'question_links.csv'), toCsv(LINK_HEAD, []));
    writeFileSync(join(d, 'catalogue_links.csv'), toCsv(CAT_HEAD, []));
  });
  console.log(`micro-concepts in ${mparts.length} folders (micro-01 … micro-${String(mparts.length).padStart(2, '0')}): ${mparts.map((p) => p.length).join(', ')}`);
  let nq = 0;
  for (const f of readdirSync(join(load, 'packs')).filter((x) => x.endsWith('.json')).sort()) {
    const p = JSON.parse(readFileSync(join(load, 'packs', f), 'utf8')) as Pack;
    const out = { ...p, questions: p.questions.map((q) => swapPackQuestion(q as EnglishPackQuestion, cmap)) } as Pack;
    problems.push(...packProblems(out).map((x) => `${f}: ${x}`));
    writeFileSync(join(staged, 'packs', f), JSON.stringify(out, null, 1) + '\n'); nq += out.questions.length;
  }
  const left = JSON.stringify(micro).match(/NEW-\d{2}/g)?.length ?? 0;
  console.log(`staged ${micro.length} micro-concepts (${micro.filter((r) => /placeholder NEW-/.test(r.notes ?? '')).length} renamed) and ${nq} questions → ${staged.replace(homedir(), '~')} · NEW-xx left in the micro file outside notes: ${left - micro.filter((r) => /placeholder NEW-/.test(r.notes ?? '')).length}`);
} else {
  const sql = connect();
  let qmap: Map<string, string>;
  try {
    await assertRole(sql, ['cms_owner', 'cms_reader']);
    const r = await sql.begin('read only', (tx) => tx<{ local_id: string; question_id: string | null; status: string }[]>`
      select i.local_id, i.question_id, i.status from cms.cms_generation_items i join cms.cms_generation_runs g on g.run_id = i.run_id
       where g.source_run like ${prefix + '-P%'} and g.rolled_back_at is null`);
    qmap = new Map(r.filter((x) => x.question_id).map((x) => [x.local_id, x.question_id!]));
    console.log(`imported items of ${prefix}-Pnn: ${qmap.size} with a question (${r.length - qmap.size} without)`);
  } finally { await sql.end(); }
  const micro = join(staged, 'micro/micro_concepts.csv');
  if (!existsSync(micro)) { console.error('Run --stage concepts first.'); process.exit(1); }
  const links = rows(join(load, 'links/links.csv')).map((l) => {
    const q = /^GQ\d{6}$/.test(l.cms_id!) ? l.cms_id! : qmap.get(l.cms_id!);
    if (!q) problems.push(`${l.cms_id}: not imported (no question yet)`);
    return { ...l, cms_id: q ?? l.cms_id, local_ref: swapId(l.local_ref!, cmap), note: [l.note, /^GQ/.test(l.cms_id!) ? '' : `run id ${l.cms_id}`].filter(Boolean).join(' · ') };
  });
  if (problems.length) { console.log(`✗ ${problems.length} link(s) to questions that are not imported: ${[...new Set(problems)].slice(0, 10).join('; ')} …`); process.exit(2); }
  const byQ = new Map<string, typeof links>();
  for (const l of links) { const a = byQ.get(l.cms_id!) ?? []; a.push(l); byQ.set(l.cms_id!, a); }
  const parts: (typeof links)[] = [[]];
  for (const qs of [...byQ.keys()].sort()) { if (parts.at(-1)!.length + byQ.get(qs)!.length > perPart) parts.push([]); parts.at(-1)!.push(...byQ.get(qs)!); }
  const microText = readFileSync(micro, 'utf8');
  parts.forEach((p, i) => {
    const d = join(staged, `links-${String(i + 1).padStart(2, '0')}`); mkdirSync(d, { recursive: true });
    writeFileSync(join(d, 'micro_concepts.csv'), microText);
    writeFileSync(join(d, 'question_links.csv'), toCsv(LINK_HEAD, p));
    writeFileSync(join(d, 'catalogue_links.csv'), toCsv(CAT_HEAD, []));
  });
  console.log(`staged ${links.length} links on ${byQ.size} questions in ${parts.length} folders (links-01 … links-${String(parts.length).padStart(2, '0')}) → ${staged.replace(homedir(), '~')}`);
}
if (problems.length) { for (const p of problems.slice(0, 30)) console.log(`  ✗ ${p}`); process.exit(2); }
