// npm run science:concepts-build — writes chapters.csv, topics.csv and rows.csv for import:science-concepts (Sambit 24 Dec 2026).
// Reads only Mac files; writes only into --dir. No database.
//   npx tsx scripts/science-concepts-build.ts --chapter-role-from chapter-files|consolidated [--level-map "Core=Core,Stretch=Extension"]
//        [--dir <folder with placement.csv + new-chapters.csv; outputs go here>] [--workbook <consolidated.xlsx>] [--id-map <csv>] [--chapter-files <folder>]
// --chapter-role-from has no default: the chapter files say Extension for all 245 rows, the consolidated Level says Core / Stretch.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { build, HEAD, type Rec, toCsv } from './lib/science-concepts-build.ts';
import { parseCsv } from './lib/updates.ts';
import { readWorkbook } from './lib/xlsx.ts';

const args = process.argv.slice(2);
const opt = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] ?? null : null);
const OUT = join(homedir(), 'WitoScope/ContentResearch/Science/olympiad-samples');
const dir = opt('--dir') ?? join(import.meta.dirname, '..', '.local-import', 'science-concepts');
const workbook = opt('--workbook') ?? join(OUT, 'science-course-map-consolidated.xlsx');
const idMapPath = opt('--id-map') ?? join(OUT, 'olympiad-output/import-ready/id-map.csv');
const chapterFiles = opt('--chapter-files') ?? join(OUT, 'olympiad-output/import-ready');
const roleFrom = opt('--chapter-role-from');
if (roleFrom !== 'chapter-files' && roleFrom !== 'consolidated') {
  console.error('Give --chapter-role-from chapter-files (all Extension) or consolidated (Level, with --level-map). There is no default: Sambit decides.');
  process.exit(1);
}
const levelMap = Object.fromEntries((opt('--level-map') ?? '').split(',').filter(Boolean).map((kv) => kv.split('=').map((x) => x.trim()) as [string, string]));
if (roleFrom === 'consolidated' && !Object.keys(levelMap).length) { console.error('--chapter-role-from consolidated needs --level-map, e.g. "Core=Core,Stretch=Extension".'); process.exit(1); }

const csvRecs = (p: string): Rec[] => parseCsv(readFileSync(p, 'utf8')).rows.map((r) => r.values);
const wb = await readWorkbook(workbook);
const tab = (name: string) => { const t = wb.sheets.get(name); if (!t) throw new Error(`${workbook}: no "${name}" tab`); return t.map((r) => r.values); };
const content: { file: string; row: Rec }[] = [];
for (const f of readdirSync(chapterFiles).filter((f) => /^olympiad-c[1-6]-.*\.xlsx$/.test(f)).sort()) {
  const w = await readWorkbook(join(chapterFiles, f));
  for (const r of w.sheets.get('Content') ?? []) content.push({ file: f, row: r.values });
}
const out = build({ idMap: csvRecs(idMapPath), concepts: tab('Concepts'), micro: tab('Micro-concepts'), content,
  placement: csvRecs(join(dir, 'placement.csv')), newChapters: csvRecs(join(dir, 'new-chapters.csv')), roleFrom, levelMap });
console.log(`science:concepts-build → ${dir}`);
console.log(`  ${JSON.stringify(out.summary)}`);
for (const w of out.warnings) console.log(`  warning: ${w}`);
if (out.stops.length) { console.log(`STOP: ${out.stops.length} problem(s); nothing written.`); for (const s of out.stops) console.log(`  ✗ ${s}`); process.exit(2); }
writeFileSync(join(dir, 'chapters.csv'), toCsv(HEAD.chapters, out.chapters));
writeFileSync(join(dir, 'topics.csv'), toCsv(HEAD.topics, out.topics));
writeFileSync(join(dir, 'rows.csv'), toCsv(HEAD.rows, out.rows));
console.log(`  wrote chapters.csv (${out.chapters.length}), topics.csv (${out.topics.length}), rows.csv (${out.rows.length})`);
