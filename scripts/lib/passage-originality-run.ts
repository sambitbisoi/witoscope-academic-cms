// Passage originality on THIS Mac (plan §4; option B, Sambit 10 Dec 2026, DL-065): every passage is compared with our own passage
// bank (CMS passages + the pack's other passages). English reader PDFs are OPTIONAL: none are downloaded (an accidental match with
// an outside book is accepted, as DL-013 / DL-015); a folder can be added later with --readers or $CMS_ENGLISH_READERS. Book text,
// if any, stays in memory here. The CMS gets numbers and citations only (cms_record_passage_originality, or the pack's passage
// originality block for gen:import).
//
//   npm run check:originality -- --passage-pack <generation-pack.json> [--readers <folder>] [--write]
//       every passage of the pack; --write puts each result into the pack (passages[].originality)
//   npm run check:originality -- --passages --pending [--readers <folder>] [--dry-run]
//       CMS passage versions still originality pending (e.g. edited in the CMS): checks and records each result
//
// Readers folder (optional): --readers, else $CMS_ENGLISH_READERS. None configured, or none on disk, or no PDF in it: the check
// runs against the own bank only and gives a normal clear / flagged / near-copy, with sources read = "own bank". Only when the
// folder has PDFs and some can't be read (or pdftotext is missing) is the result "sources missing" (never clear).
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Sql } from './db.ts';
import { hasPdftotext, pdfPages } from './local-books.ts';
import { bookRefs, checkPassage, DEFAULT_THRESHOLDS, prepare, type OriginalityThresholds, type PassageCheck, type Prepared } from '../../shared/passage-originality.ts';

export const PASSAGE_TOOL = 'check-originality passage 1';
export const OWN_BANK = 'own bank';
/** The readers folder if one is configured (--readers, else $CMS_ENGLISH_READERS), else null (own bank only). */
export const readersFolder = (arg?: string | null): string | null => {
  const v = arg ?? process.env.CMS_ENGLISH_READERS ?? null;
  return v && v.trim() ? resolve(v.trim().replace(/^~/, homedir())) : null;
};

function walkPdfs(dir: string): string[] {
  const out: string[] = [];
  for (const n of readdirSync(dir)) { const p = join(dir, n); if (statSync(p).isDirectory()) out.push(...walkPdfs(p)); else if (/\.pdf$/i.test(n)) out.push(p); }
  return out.sort();
}
export interface Readers { sources: Prepared[]; missing: string[]; books: number; note: string }
/** The reader PDFs (optional), one source per page ("NCERT <file stem> p.<n>"), prepared once. `missing` names the PDFs that
 *  could not be read: only then is a passage "sources missing". No folder, none on disk or no PDF = own bank only. */
export function readerSources(folder: string | null, th: OriginalityThresholds, read: (file: string, ref: string) => { text: string; page: number }[] = defaultRead): Readers {
  if (!folder) return { sources: [], missing: [], books: 0, note: 'no readers folder configured (own bank only)' };
  if (!existsSync(folder)) return { sources: [], missing: [], books: 0, note: 'readers folder not on disk (own bank only)' };
  const pdfs = walkPdfs(folder);
  if (!pdfs.length) return { sources: [], missing: [], books: 0, note: 'no PDF in the readers folder (own bank only)' };
  if (read === defaultRead && !hasPdftotext()) return { sources: [], missing: ['English readers (pdftotext is not installed)'], books: 0, note: 'pdftotext is not installed' };
  const sources: Prepared[] = [], missing: string[] = [];
  for (const f of pdfs) {
    const stem = f.split('/').pop()!.replace(/\.pdf$/i, '');
    try { for (const pg of read(f, stem)) sources.push(prepare({ ref: `NCERT ${stem} p.${pg.page}`, text: pg.text }, th)); }
    catch { missing.push(`NCERT ${stem} (could not be read)`); }
  }
  return { sources, missing, books: pdfs.length - missing.length, note: `${pdfs.length - missing.length} reader book(s)` };
}

/** One passage against the readers (if any), our CMS passage bank and the pack's other passages. Sources read = "own bank" +
 *  the reader books read. Pure (the caller loads the sources). */
export function checkOne(text: string, isPoem: boolean, readers: Readers, own: Prepared[], th: OriginalityThresholds = DEFAULT_THRESHOLDS): PassageCheck {
  const c = checkPassage(text, isPoem, [...readers.sources, ...own], readers.missing, th);
  return { ...c, checked: [OWN_BANK, ...bookRefs(readers.sources.map((x) => x.ref))] };
}
function defaultRead(file: string, stem: string) { return pdfPages(file, stem).map((p) => ({ text: p.text, page: p.pdf_page })); }

/** Thresholds from the CMS (cms_config passage_originality), else the defaults. */
export async function thresholds(sql: Sql): Promise<OriginalityThresholds> {
  const [r] = await sql<{ v: OriginalityThresholds | null }[]>`select (select value from cms.cms_config where key = 'passage_originality') as v`.catch(() => [{ v: null }]);
  return r?.v ?? DEFAULT_THRESHOLDS;
}
/** Our passage bank in the CMS: the current and approved versions of every passage not retired (PSG-…). */
export async function bankSources(sql: Sql, th: OriginalityThresholds): Promise<(Prepared & { passage_id: string; version_id: number })[]> {
  const rows = await sql<{ passage_id: string; version_id: number; text: string }[]>`
    select v.passage_id, v.version_id, v.title || E'\n' || v.text as text from cms.cms_passage_versions v join cms.cms_passages p on p.passage_id = v.passage_id
     where p.retired_at is null and v.version_no in (p.current_version, coalesce(p.approved_version, p.current_version))`;
  return rows.map((r) => ({ ...prepare({ ref: r.passage_id, text: r.text }, th), passage_id: r.passage_id, version_id: Number(r.version_id) }));
}
const asBlock = (c: PassageCheck, th: OriginalityThresholds) => ({ result: c.result, similarity: c.similarity, longest_run: c.longest_run, identical_lines: c.identical_lines,
  closest_ref: c.closest_ref, checked: c.checked, missing: c.missing, tool: PASSAGE_TOOL, thresholds: th, checked_at: new Date().toISOString() });

/** --passage-pack: each passage of the pack against the readers, the CMS bank and the pack's other passages. */
export async function checkPassagePack(sql: Sql, packPath: string, o: { readers?: string | null; write?: boolean; log?: (s: string) => void } = {}) {
  const log = o.log ?? console.log;
  const pack = JSON.parse(readFileSync(packPath, 'utf8')) as { passages?: { local_id: string; passage_type: string; title: string; text: string; originality: unknown }[] };
  const th = await thresholds(sql);
  const readers = readerSources(readersFolder(o.readers), th);
  const bank = await bankSources(sql, th);
  const packSrc = (pack.passages ?? []).map((x) => prepare({ ref: `pack ${x.local_id}`, text: `${x.title}\n${x.text}` }, th));
  log(`Passage originality (${PASSAGE_TOOL}): own bank = ${bank.length} CMS passage version(s) + ${packSrc.length} pack passage(s) · readers: ${readers.note}${readers.missing.length ? ` — MISSING: ${readers.missing.join(', ')}` : ''}`);
  const results: { local_id: string; check: PassageCheck }[] = [];
  for (const x of pack.passages ?? []) {
    const c = checkOne(`${x.title}\n${x.text}`, x.passage_type === 'poem', readers, [...bank, ...packSrc.filter((s) => s.ref !== `pack ${x.local_id}`)], th);
    results.push({ local_id: x.local_id, check: c });
    if (o.write) x.originality = asBlock(c, th);
    log(`  ${x.local_id}: ${c.result}${c.result === 'sources_missing' ? ` (with what was read: ${c.found})` : ''} · run ${c.longest_run} · share ${c.similarity}${c.identical_lines ? ` · lines ${c.identical_lines}` : ''}${c.closest_ref ? ` · closest ${c.closest_ref}` : ''}`);
  }
  if (o.write) { writeFileSync(packPath, JSON.stringify(pack, null, 1) + '\n'); log(`Written into ${packPath} (numbers and citations only).`); }
  return results;
}

/** --passages --pending: CMS passage versions still originality pending (open versions), checked and recorded. */
export async function checkPendingPassages(sql: Sql, o: { readers?: string | null; dryRun?: boolean; log?: (s: string) => void } = {}) {
  const log = o.log ?? console.log;
  const th = await thresholds(sql);
  const readers = readerSources(readersFolder(o.readers), th);
  const bank = await bankSources(sql, th);
  const todo = await sql<{ version_id: number; passage_id: string; version_no: number; passage_type: string; title: string; text: string }[]>`
    select v.version_id, v.passage_id, v.version_no, v.passage_type, v.title, v.text from cms.cms_passage_versions v join cms.cms_passages p on p.passage_id = v.passage_id
     where v.originality_pending and v.status in ('draft', 'in_review') and p.retired_at is null order by v.passage_id`;
  log(`Pending passage checks: ${todo.length} · own bank ${bank.length} CMS passage version(s) · readers: ${readers.note}${readers.missing.length ? ` — MISSING: ${readers.missing.join(', ')}` : ''}${o.dryRun ? ' (dry run)' : ''}`);
  const out: { passage_id: string; check: PassageCheck }[] = [];
  for (const t of todo) {
    const c = checkOne(`${t.title}\n${t.text}`, t.passage_type === 'poem', readers, bank.filter((b) => b.passage_id !== t.passage_id), th);
    out.push({ passage_id: t.passage_id, check: c });
    log(`  ${t.passage_id} v${t.version_no}: ${c.result} · run ${c.longest_run} · share ${c.similarity}${c.closest_ref ? ` · closest ${c.closest_ref}` : ''}`);
    if (!o.dryRun) await sql`select cms.cms_record_passage_originality(${sql.json({ version_id: Number(t.version_id), ...asBlock(c, th), by_label: 'check:originality --passages' } as never)})`;
  }
  return out;
}
