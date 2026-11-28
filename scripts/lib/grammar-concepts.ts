// English (Grammar) E2: the Grammar concept catalogue from the sheet's Concepts tab (plan docs/plan-2026-11-28-english-grammar.md §3).
// Our own wording only (rules, examples, misconceptions); column N holds source labels (citations), never book text.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readWorkbook, type Cell } from './xlsx.ts';

export const SHEET_REVISION = 'r30';
export const BY_LABEL = `grammar:concepts ${SHEET_REVISION}`;
const H = {
  id: 'Concept ID', topic: 'Topic ID', topicName: 'Topic', name: 'Concept', rule: 'Rule (our words)', examples: 'Examples', first: 'First taught (class)',
  classes: 'Classes', frequency: 'Frequency', exception: 'Exception', regional: 'UK/India vs US', misconceptions: 'Common misconceptions',
  secondary: 'Secondary topics', source: 'Source', review: 'Review', check: 'Check notes', notes: 'Notes',
} as const;
export type SheetConcept = { row: number } & { [K in keyof typeof H]: string };
const s = (c: Cell | undefined) => (c === null || c === undefined ? '' : String(c).trim());

export async function readSheetConcepts(path: string): Promise<{ concepts: SheetConcept[]; sha256: string }> {
  const w = await readWorkbook(path);
  const rows = w.sheets.get('Concepts');
  if (!rows) throw new Error(`${path}: no "Concepts" tab`);
  const have = new Set(rows.flatMap((r) => Object.keys(r.values)));
  const missing = Object.values(H).filter((h) => !have.has(h) && !['Examples', 'Secondary topics', 'Source', 'Review', 'Check notes', 'Notes', 'UK/India vs US'].includes(h));
  if (missing.length) throw new Error(`Concepts tab: missing column(s) ${missing.join(', ')}`);
  const concepts = rows.filter((r) => s(r.values[H.id])).map((r) => {
    const o = { row: r.row } as SheetConcept;
    for (const [k, h] of Object.entries(H)) (o as Record<string, unknown>)[k] = s(r.values[h]);
    return o;
  });
  return { concepts, sha256: w.sha256 };
}

/** docs/grammar/new-id-mapping-*.csv: topic and concept rows old_id → new_id. */
export function readMapping(path: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const line of readFileSync(path, 'utf8').split('\n').slice(1)) { const [kind, a, b] = line.split(','); if ((kind === 'topic' || kind === 'concept') && a && b) m.set(a, b); }
  return m;
}

export type ItemRule = 'accept_both' | 'never_test' | 'teach_uk_never_us_wrong';
const RULE: [RegExp, ItemRule][] = [[/^accept both/i, 'accept_both'], [/^never test/i, 'never_test'], [/^teach uk\/india/i, 'teach_uk_never_us_wrong']];
/** docs/grammar/regional-review-*.csv (Sambit's decisions, 28 Nov): concepts flagged Y and their item rule. */
export function readRegional(path: string): Map<string, { rule: ItemRule; list: string }> {
  const out = new Map<string, { rule: ItemRule; list: string }>();
  const lines = readFileSync(path, 'utf8').split(/\r?\n/).filter(Boolean);
  const cells = (l: string) => { const r: string[] = []; let cur = '', q = false; for (let i = 0; i < l.length; i++) { const ch = l[i]!;
    if (q) { if (ch === '"' && l[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; } else if (ch === '"') q = true; else if (ch === ',') { r.push(cur); cur = ''; } else cur += ch; }
    r.push(cur); return r; };
  const head = cells(lines[0]!);
  const iId = head.indexOf('concept_id'), iFlag = head.indexOf('regional_flag_proposed'), iRule = head.indexOf('suggested_item_rule'), iList = head.indexOf('list');
  for (const l of lines.slice(1)) {
    const c = cells(l);
    if (c[iFlag] !== 'Y') continue;
    const rule = RULE.find(([re]) => re.test(c[iRule] ?? ''))?.[1];
    if (!rule) throw new Error(`${path}: ${c[iId]} is flagged Y with no item rule ("${c[iRule]}")`);
    if (out.has(c[iId]!)) throw new Error(`${path}: ${c[iId]} is flagged twice`);
    out.set(c[iId]!, { rule, list: c[iList]! });
  }
  return out;
}

/** The US forms a column-K note names ("… US: color, center, traveled"): the text after each "US:" label up to the
 *  next sentence or ";", split on commas, slashes and "or". Notes that mention US without that label are not parsed. */
export function parseOtherForms(note: string): { forms: string[]; parsed: boolean } {
  if (!note) return { forms: [], parsed: true };
  if (!/\bUS:/.test(note)) return { forms: [], parsed: !/\bUS\b/.test(note) };
  // a label's list ends at ";", at a full stop that starts a new sentence, or at the end ("US: Mr., Mrs., Dr." keeps its dots)
  const segs = (label: string) => [...note.matchAll(new RegExp(`\\b${label}:\\s*(.+?)(?=;|\\.\\s+[A-Z]|$)`, 'g'))].map((m) => m[1]!);
  const tokens = (seg: string) => seg.replace(/\([^)]*\)/g, ' ').split(/,|\/|\bor\b|–/)
    .map((x) => x.replace(/\s+/g, ' ').replace(/[…"“”()]/g, '').trim().toLowerCase())
    .map((x) => (/^[a-z]{1,3}\.$/.test(x) ? x : x.replace(/\.$/, '')))   // keep the dot of a short abbreviation (mr., dr.), drop a sentence's
    .filter((x) => x && x.split(' ').length <= 4 && !/\b(only|rarely|used|uses|except|mostly|usually|always|often|both)\b/i.test(x));
  const ukSegs = segs('UK(?:\\/India)?');
  const uk = new Set(ukSegs.flatMap(tokens));   // a form the UK/India side also uses is never an "other-locale" form (got in get – got – got)
  const forms: string[] = [];
  for (const t of segs('US').flatMap(tokens)) {
    if (!t.startsWith('-')) { if (!uk.has(t)) forms.push(t); continue; }
    // a suffix ("US: -ize"): apply it to the UK side's examples ("UK/India: -ise (organise, realise)") → organize, realize
    for (const seg of ukSegs) for (const m of seg.matchAll(/-(\w+)\s*\(([^)]*)\)/g)) {
      const from = m[1]!.toLowerCase(), to = t.slice(1);
      for (const ex of m[2]!.split(/,\s*/)) { const w = ex.trim().toLowerCase(); if (w.endsWith(from)) forms.push(w.slice(0, -from.length) + to); }
    }
  }
  const out = [...new Set(forms)];
  return { forms: out, parsed: out.length > 0 };
}

export const splitItems = (l: string) => l.split(/;\s*/).map((x) => x.trim()).filter(Boolean);
const list = (v: string) => v.split(/[,;]\s*/).map((x) => x.trim()).filter(Boolean);
const canon = (v: unknown): unknown => Array.isArray(v) ? v.map(canon) : v && typeof v === 'object'
  ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, canon((v as Record<string, unknown>)[k])])) : v;

export interface ConceptPayload {
  concept_id: string; topic_id: string; name: string; rule: string; examples: string | null; class: number; classes: number[]; frequency: string;
  is_exception: boolean; secondary_topic_ids: string[]; source_note: string | null; review_note: string | null; check_notes: string | null; notes: string | null;
  aliases: string[]; regional_flag: boolean; regional_note: string | null; regional_item_rule: ItemRule | null; regional_other_forms: string[];
  misconceptions: string[]; content_hash: string;
}
export interface Built { payloads: ConceptPayload[]; problems: string[]; twoItem: { concept_id: string; items: number }[]; unparsed: { concept_id: string; note: string }[];
  remapped: { from: string; to: string }[]; regionalFromNotes: string[] }

export function buildPayloads(rows: SheetConcept[], mapping: Map<string, string>, regional: Map<string, { rule: ItemRule; list: string }>): Built {
  const out: Built = { payloads: [], problems: [], twoItem: [], unparsed: [], remapped: [], regionalFromNotes: [] };
  const map = (id: string) => mapping.get(id) ?? id;
  const ids = new Set<string>();
  for (const r of rows) {
    const old = r.id, m = /^(GT\d{4}|NEW-\d+)-(C\d{2})$/.exec(old);
    if (!m) { out.problems.push(`row ${r.row}: concept ID "${old}" is not GTxxxx-Cnn / NEW-xx-Cnn`); continue; }
    const cid = mapping.get(old) ?? `${map(m[1]!)}-${m[2]}`;
    if (/^NEW-/.test(old)) { if (!mapping.has(old)) out.problems.push(`row ${r.row}: ${old} is not in the mapping file`); out.remapped.push({ from: old, to: cid }); }
    if (ids.has(cid)) out.problems.push(`row ${r.row}: ${cid} appears twice`); ids.add(cid);
    const topic = map(r.topic);
    if (topic !== cid.slice(0, 6)) out.problems.push(`row ${r.row}: ${old} is listed under topic ${r.topic}`);
    const cls = Number(r.first), classes = list(r.classes).map(Number);
    if (!(cls >= 1 && cls <= 6)) out.problems.push(`row ${r.row}: ${old} first taught "${r.first}"`);
    if (!classes.length || classes.some((c) => !(c >= 1 && c <= 6))) out.problems.push(`row ${r.row}: ${old} classes "${r.classes}"`);
    else if (!classes.includes(cls)) out.problems.push(`row ${r.row}: ${old} is first taught in ${cls}, which is not one of its classes ${r.classes}`);
    if (!['Common', 'Less common'].includes(r.frequency)) out.problems.push(`row ${r.row}: ${old} frequency "${r.frequency}"`);
    if (!['Y', 'N'].includes(r.exception)) out.problems.push(`row ${r.row}: ${old} exception "${r.exception}"`);
    if (!r.name || !r.rule) out.problems.push(`row ${r.row}: ${old} needs a concept name and a rule`);
    const items = splitItems(r.misconceptions);
    if (!items.length) out.problems.push(`row ${r.row}: ${old} has no misconception`);
    if (items.length > 1) out.twoItem.push({ concept_id: cid, items: items.length });
    const reg = regional.get(old) ?? regional.get(cid);
    if (r.regional && !reg) out.problems.push(`row ${r.row}: ${old} has column K filled but is not flagged in the regional review`);
    const note = r.regional || (reg ? r.notes || null : null);   // flagged from the Q notes (Sambit 28 Nov): the note is that text
    if (reg && !r.regional) out.regionalFromNotes.push(cid);
    const of = reg ? parseOtherForms(note ?? '') : { forms: [], parsed: true };
    if (reg && !of.parsed) out.unparsed.push({ concept_id: cid, note: note ?? '' });
    const p = {
      concept_id: cid, topic_id: topic, name: r.name, rule: r.rule, examples: r.examples || null, class: cls, classes: [...classes].sort(), frequency: r.frequency,
      is_exception: r.exception === 'Y', secondary_topic_ids: list(r.secondary).map(map), source_note: r.source || null, review_note: r.review || null,
      check_notes: r.check || null, notes: r.notes || null, aliases: /^NEW-/.test(old) ? [old] : [],
      regional_flag: !!reg, regional_note: reg ? note : null, regional_item_rule: reg?.rule ?? null, regional_other_forms: of.forms, misconceptions: items,
    };
    out.payloads.push({ ...p, content_hash: createHash('sha256').update(JSON.stringify(canon(p))).digest('hex') });
  }
  for (const id of regional.keys()) if (!rows.some((r) => r.id === id || mapping.get(r.id) === id)) out.problems.push(`regional review flags ${id}, which is not a concept`);
  return out;
}
