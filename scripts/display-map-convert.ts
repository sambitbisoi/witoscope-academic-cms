// npm run display-map:convert -- [--out <folder>] [--math <xlsx>] [--english <xlsx>] [--science <xlsx>]
// Files only (reads the workbooks, writes upload files + a report; no database). Re-run it after the workbooks change
// (the micro-concept clean-up changes IDs): the Upload screen's preview then flags any ID that is retired or became another.
//   Math     "WitoScope Math chapters and topics v2.xlsx", tab "Topic micro-concepts": Class, Display chapter, Display topic,
//            Micro-concept ID (one row per class already).
//   English  english-bank-…-Olympiad-review.xlsx, tab "Display micro-concepts": Classes ("1, 2, 3"), Display chapter, Display topic,
//            Micro-concept ID → one row per class.
//   Science  science-content-map-….xlsx, tab "Content rows": Class, Chapter ("LIV-05 Animals…" → "Animals…"), Topic name, Row id.
//            There is no Science display workbook: this uses the CMS chapters and topics as a starting point.
// Output: <out>/math-display-mapping.xlsx, english-display-mapping.xlsx, science-display-mapping.xlsx, converter-report.md.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { mapColumns, type MapSubject } from '../shared/display-map.ts';

const REPORTS = '/Users/sambitbisoi/WitoScope/CMS-reports';
const args = process.argv.slice(2);
const opt = (k: string, d: string) => { const i = args.indexOf(`--${k}`); return i >= 0 && args[i + 1] ? args[i + 1]! : d; };
const OUT = opt('out', '/Users/sambitbisoi/WitoScope/CMS-updates/2027-01-02-review-screen/upload-files');
const FILES = {
  math: opt('math', join(REPORTS, '2026-12-26-thickness/WitoScope Math chapters and topics v2.xlsx')),
  grammar: opt('english', join(REPORTS, 'english-bank-2026-12-24-Olympiad-review.xlsx')),
  science: opt('science', join(REPORTS, 'science-content-map-2026-12-22.xlsx')),
};

type Row = { class: number; chapter: string; topic: string; item: string };
type Issue = { sheetRow: number; why: string; text: string };

/** exceljs can't read workbooks with Excel "tables"; drop the table parts (data is untouched) before loading. */
async function loadWorkbook(file: string): Promise<ExcelJS.Workbook> {
  const zip = await JSZip.loadAsync(readFileSync(file));
  for (const name of Object.keys(zip.files)) {
    if (/^xl\/tables\//.test(name)) zip.remove(name);
    if (/^xl\/worksheets\/_rels\/.*\.rels$/.test(name)) {
      const xml = await zip.file(name)!.async('string');
      zip.file(name, xml.replace(/<Relationship [^>]*Type="[^"]*\/table"[^>]*\/>/g, ''));
    }
    if (/^xl\/worksheets\/sheet\d+\.xml$/.test(name)) {
      const xml = await zip.file(name)!.async('string');
      zip.file(name, xml.replace(/<tableParts[^>]*\/>|<tableParts[^>]*>[\s\S]*?<\/tableParts>/g, ''));
    }
    if (name === '[Content_Types].xml') {
      const xml = await zip.file(name)!.async('string');
      zip.file(name, xml.replace(/<Override [^>]*PartName="\/xl\/tables\/[^"]*"[^>]*\/>/g, ''));
    }
  }
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await zip.generateAsync({ type: 'nodebuffer' }));
  return wb;
}

const cell = (v: unknown): string => {
  if (v == null) return '';
  if (typeof v === 'object') { const o = v as Record<string, unknown>; if (Array.isArray(o.richText)) return (o.richText as { text: string }[]).map((t) => t.text).join('').trim(); if ('result' in o) return cell(o.result); if ('text' in o) return cell(o.text); return ''; }
  return String(v).trim();
};

/** Rows of a tab as objects keyed by the header (the first row whose cells include all `need` headings). */
function table(wb: ExcelJS.Workbook, tab: string, need: string[]): { row: number; v: Record<string, string> }[] {
  const ws = wb.getWorksheet(tab);
  if (!ws) throw new Error(`tab "${tab}" not found`);
  let header: string[] | null = null; let headerRow = 0;
  for (let i = 1; i <= Math.min(10, ws.rowCount); i++) {
    const h = (ws.getRow(i).values as unknown[]).map(cell);
    if (need.every((n) => h.includes(n))) { header = h; headerRow = i; break; }
  }
  if (!header) throw new Error(`tab "${tab}": no header with ${need.join(', ')}`);
  const out: { row: number; v: Record<string, string> }[] = [];
  for (let i = headerRow + 1; i <= ws.rowCount; i++) {
    const vals = ws.getRow(i).values as unknown[];
    const v: Record<string, string> = {};
    header.forEach((h, ci) => { if (h) v[h] = cell(vals[ci]); });
    if (Object.values(v).some(Boolean)) out.push({ row: i, v });
  }
  return out;
}

const ID = { math: /^(MCR-\d{4,6}|G\d{1,9})$/, grammar: /^MCR-\d{4,6}$/, science: /^C[1-6]-[0-9A-Z]{2,4}-\d{3}$/ };

function finish(subject: MapSubject, rows: Row[], issues: Issue[]) {
  // same ID twice in one class: keep the first, list the rest (duplicates would block the upload)
  const seen = new Set<string>(); const kept: Row[] = [];
  for (const r of rows) {
    const k = `${r.class}|${r.item}`;
    if (seen.has(k)) { issues.push({ sheetRow: 0, why: `same ID twice in class ${r.class} (second one left out)`, text: `${r.item} · ${r.chapter} › ${r.topic}` }); continue; }
    seen.add(k); kept.push(r);
  }
  kept.sort((a, b) => a.class - b.class);   // stable: file order kept inside a class
  return { subject, rows: kept, issues };
}

async function math() {
  const wb = await loadWorkbook(FILES.math);
  const rows: Row[] = []; const issues: Issue[] = [];
  for (const { row, v } of table(wb, 'Topic micro-concepts', ['Class', 'Display chapter', 'Display topic', 'Micro-concept ID'])) {
    const cls = Number(v['Class']); const item = v['Micro-concept ID']!.toUpperCase();
    if (!(cls >= 1 && cls <= 6) || !v['Display chapter'] || !v['Display topic'] || !ID.math.test(item)) {
      issues.push({ sheetRow: row, why: 'missing or unreadable class, chapter, topic or ID', text: `${v['Class']} · ${v['Display chapter']} › ${v['Display topic']} · ${v['Micro-concept ID']}` }); continue;
    }
    rows.push({ class: cls, chapter: v['Display chapter']!, topic: v['Display topic']!, item });
  }
  // the workbook's own list of core micro-concepts it could not place
  try {
    for (const { row, v } of table(wb, 'Core but not listed', ['Class', 'Micro-concept ID'])) {
      issues.push({ sheetRow: row, why: 'core in this class but not in any display topic ("Core but not listed" tab)', text: `class ${v['Class']} · ${v['Micro-concept ID']} · ${(v['Micro-concept'] ?? '').slice(0, 70)} · home: ${v['Home chapter > topic of the concept'] ?? ''}` });
    }
  } catch { /* tab optional */ }
  return finish('math', rows, issues);
}

async function english() {
  const wb = await loadWorkbook(FILES.grammar);
  const rows: Row[] = []; const issues: Issue[] = [];
  for (const { row, v } of table(wb, 'Display micro-concepts', ['Classes', 'Display chapter', 'Display topic', 'Micro-concept ID'])) {
    const item = v['Micro-concept ID']!.toUpperCase();
    const classes = (v['Classes'] ?? '').split(/[,;\s]+/).map(Number).filter((n) => n >= 1 && n <= 6);
    if (!classes.length || !v['Display chapter'] || !v['Display topic'] || !ID.grammar.test(item)) {
      issues.push({ sheetRow: row, why: 'missing or unreadable classes, chapter, topic or ID', text: `${v['Classes']} · ${v['Display chapter']} › ${v['Display topic']} · ${v['Micro-concept ID']}` }); continue;
    }
    for (const c of classes) rows.push({ class: c, chapter: v['Display chapter']!, topic: v['Display topic']!, item });
  }
  return finish('grammar', rows, issues);
}

async function science() {
  const wb = await loadWorkbook(FILES.science);
  const rows: Row[] = []; const issues: Issue[] = [];
  for (const { row, v } of table(wb, 'Content rows', ['Class', 'Chapter', 'Topic name', 'Row id'])) {
    const cls = Number(v['Class']); const item = v['Row id']!.toUpperCase();
    const chapter = (v['Chapter'] ?? '').replace(/^[A-Z]{2,4}-\d{2}\s+/, '').trim();
    if (!(cls >= 1 && cls <= 6) || !chapter || !v['Topic name'] || !ID.science.test(item)) {
      issues.push({ sheetRow: row, why: 'missing or unreadable class, chapter, topic or row id', text: `${v['Class']} · ${v['Chapter']} › ${v['Topic name']} · ${v['Row id']}` }); continue;
    }
    rows.push({ class: cls, chapter: chapter.slice(0, 160), topic: v['Topic name']!.slice(0, 160), item });
  }
  return finish('science', rows, issues);
}

async function write(subject: MapSubject, rows: Row[]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Display mapping', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.addRow(mapColumns(subject)); ws.getRow(1).font = { bold: true };
  for (const r of rows) ws.addRow([r.class, r.chapter, r.topic, r.item]);
  [8, 40, 44, 18].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  const name = `${subject === 'grammar' ? 'english' : subject}-display-mapping.xlsx`;
  await wb.xlsx.writeFile(join(OUT, name));
  return name;
}

mkdirSync(OUT, { recursive: true });
const report: string[] = [`# Display mapping converter — ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`, '',
  'Files only. Upload each file on the **Display mapping** screen; its preview checks every ID against the CMS (unknown, retired, or merged into another ID).', ''];
for (const [label, fn, file] of [['Math', math, FILES.math], ['English', english, FILES.grammar], ['Science', science, FILES.science]] as const) {
  try {
    const r = await fn();
    const name = await write(r.subject, r.rows);
    const byClass = [1, 2, 3, 4, 5, 6].map((c) => `C${c} ${r.rows.filter((x) => x.class === c).length}`).join(' · ');
    report.push(`## ${label}`, '', `Source: \`${file}\``, `Output: \`${name}\` — ${r.rows.length} rows (${byClass})`, '',
      r.issues.length ? `Could not place ${r.issues.length}:` : 'Everything placed.', '');
    for (const i of r.issues.slice(0, 400)) report.push(`- ${i.sheetRow ? `row ${i.sheetRow}: ` : ''}${i.why} — ${i.text}`);
    if (r.issues.length > 400) report.push(`- … and ${r.issues.length - 400} more`);
    report.push('');
    console.log(`${label}: ${r.rows.length} rows → ${name}; ${r.issues.length} not placed`);
  } catch (e) {
    report.push(`## ${label}`, '', `FAILED: ${(e as Error).message}`, '');
    console.error(`${label}: FAILED ${(e as Error).message}`);
  }
}
if (FILES.science) report.push('Note: Science has no display workbook; its file uses the CMS chapters and topics of the 22 Dec content map (needs Sambit\'s display names).');
writeFileSync(join(OUT, 'converter-report.md'), report.join('\n') + '\n');
console.log(`report → ${join(OUT, 'converter-report.md')}`);
