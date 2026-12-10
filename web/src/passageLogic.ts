// Passage model PR 3 (plan docs/plan-2026-12-10-q47-passage-model.md §7–§8): the pure parts of the Passages screens.
// Text: line breaks kept; a blank line starts a new paragraph or stanza; "# " at a line start is a heading; **…** is bold;
// nothing else is interpreted (no HTML). Data blocks: tables, bar charts and pictograms drawn from their numbers.

export type Span = { text: string; bold: boolean };
export type Block = { kind: 'heading'; spans: Span[] } | { kind: 'para'; lines: Span[][] };

/** "a **b** c" → [a ][b bold][ c]. An unclosed ** stays as text. */
export function spans(line: string): Span[] {
  const out: Span[] = [];
  const parts = line.split('**');
  if (parts.length % 2 === 0) return [{ text: line, bold: false }];   // unbalanced: show as written
  parts.forEach((t, i) => { if (t) out.push({ text: t, bold: i % 2 === 1 }); });
  return out;
}
/** The passage as blocks: headings ("# …"), and paragraphs / stanzas (blank-line separated) keeping each line. */
export function passageBlocks(text: string): Block[] {
  const out: Block[] = [];
  let lines: Span[][] = [];
  const flush = () => { if (lines.length) out.push({ kind: 'para', lines }); lines = []; };
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const h = /^#[ \t]+(.*)$/.exec(raw);
    if (h) { flush(); out.push({ kind: 'heading', spans: spans(h[1]!.trim()) }); continue; }
    if (!raw.trim()) { flush(); continue; }
    lines.push(spans(raw));
  }
  flush();
  return out;
}

export interface DataBlock { kind: 'table' | 'bar_chart' | 'pictogram' | string; title?: string | null; columns: string[]; rows: unknown[][]; unit?: string | null; caption?: string | null }
export interface Bar { label: string; value: number; pct: number; display: string }
/** Bars of a chart / pictogram: the first column is the label, the first numeric column the value. Null when no numbers. */
export function bars(b: DataBlock): Bar[] | null {
  const vi = b.columns.findIndex((_c, i) => i > 0 && b.rows.every((r) => typeof r[i] === 'number' || (typeof r[i] === 'string' && r[i] !== '' && !Number.isNaN(Number(r[i])))));
  if (vi < 0) return null;
  const vals = b.rows.map((r) => Number(r[vi]));
  const max = Math.max(...vals, 0);
  return b.rows.map((r, i) => ({ label: String(r[0] ?? ''), value: vals[i]!, pct: max > 0 ? Math.round((vals[i]! / max) * 100) : 0,
    display: `${vals[i]}${b.unit ? ` ${b.unit}` : ''}` }));
}
/** A pictogram row: one symbol per `per` units (whole symbols only), at most 20. */
export const pictoCount = (value: number, per: number) => Math.min(20, Math.max(0, Math.round(value / Math.max(per, 1))));
export const pictoUnit = (values: number[]) => { const max = Math.max(...values, 0); return max <= 20 ? 1 : Math.ceil(max / 20); };

export const TYPE_LABEL: Record<string, string> = {
  story: 'Story / fable', poem: 'Poem', informational: 'Informational', technical: 'Technical / explanatory',
  letter_notice_diary_dialogue: 'Letter / notice / diary / dialogue', case_based: 'Case-based (chart or table)',
};
export const PASSAGE_TYPES = Object.keys(TYPE_LABEL);
export const LEVEL_LABEL: Record<string, string> = { literal: 'Literal', inferential: 'Inferential', evaluative: 'Evaluative' };
export const ORIGINALITY_LABEL: Record<string, string> = { clear: 'Originality clear', flagged: 'Originality flagged', near_copy: 'Near-copy', sources_missing: 'Sources missing' };

/** "134 words (100–150)" and whether it is inside the class's range. */
export function wordsText(words: number, range: number[] | null): { text: string; ok: boolean } {
  if (!range || range.length !== 2) return { text: `${words} words`, ok: true };
  return { text: `${words} words (${range[0]}–${range[1]})`, ok: words >= range[0]! && words <= range[1]! };
}

/** Why a passage version can't be approved yet (the database applies the same rules; this is for the button). */
export function passageBlockers(p: { status: string; originality_result: string | null; originality_pending: boolean; image_status: string | null;
  reading_level: number | null; familiarity: string | null; word_count: number; word_range: number[] | null; length_override_reason: string | null; retired_at: string | null }): string[] {
  const out: string[] = [];
  if (p.retired_at) out.push('it is retired');
  if (p.originality_result === 'near_copy') out.push('its originality check found a near-copy');
  else if (p.originality_result === 'sources_missing' || (!p.originality_result && p.originality_pending)) out.push('its originality check is pending');
  if (p.image_status === 'needs_image') out.push('Image needed');
  if (p.image_status === 'to_check') out.push('its image is to check');
  if (p.reading_level == null) out.push('its reading level is not set');
  if (!p.familiarity) out.push('its familiarity is not set');
  if (!wordsText(p.word_count, p.word_range).ok && !p.length_override_reason) out.push('its word count is outside the range (give a reason)');
  return out;
}

/** The message before editing an approved passage. */
export const recheckWarning = (approvedQuestions: number) => approvedQuestions === 0
  ? 'This passage is approved. Saving makes a new version (Needs review); no approved question uses it yet.'
  : `This passage is approved. Saving makes a new version (Needs review). Once that version is approved, ${approvedQuestions} approved question${approvedQuestions === 1 ? '' : 's'} will need a re-check ("Still right") before ${approvedQuestions === 1 ? 'it is' : 'they are'} shown again.`;

// ---------------------------------------------------------------- the Passages view: filters and the passage walk
export interface PassageFilter { run: string; type: string; cls: string; status: string }
export const NO_PASSAGE_FILTER: PassageFilter = { run: '', type: '', cls: '', status: '' };
export function passagesHash(f: PassageFilter, i = 0): string {
  const qs = new URLSearchParams();
  if (f.run) qs.set('run', f.run); if (f.type) qs.set('type', f.type); if (f.cls) qs.set('class', f.cls); if (f.status) qs.set('status', f.status);
  if (i) qs.set('i', String(i));
  const s = qs.toString();
  return `#/review/passages${s ? `?${s}` : ''}`;
}
export function parsePassageFilter(qs: URLSearchParams): { f: PassageFilter; i: number } {
  const i = Number(qs.get('i') ?? 0);
  return { f: { run: qs.get('run') ?? '', type: qs.get('type') ?? '', cls: qs.get('class') ?? '', status: qs.get('status') ?? '' }, i: Number.isInteger(i) && i >= 0 ? i : 0 };
}
/** Previous / Next within the filtered list: index clamped; null at either end. */
export const walk = (i: number, total: number) => ({ index: Math.min(Math.max(i, 0), Math.max(total - 1, 0)), prev: i > 0 ? i - 1 : null, next: i + 1 < total ? i + 1 : null });

// ---------------------------------------------------------------- the settings editor (forms ↔ the JSON the audited function takes)
export type Range = [number, number];
export interface WordLimitsForm { [locale: string]: { default: Record<string, Range>; poem?: Record<string, Range> } }
export const CLASSES = ['1', '2', '3', '4', '5', '6'];
/** Problems in a ranges table (each [min, max], whole numbers, 0 < min ≤ max, every class). Empty = ok. */
export function rangeProblems(rows: Record<string, Range> | undefined, label: string): string[] {
  const out: string[] = [];
  for (const c of CLASSES) {
    const r = rows?.[c];
    if (!r) { out.push(`${label}: Class ${c} is missing`); continue; }
    const [a, b] = r;
    if (!Number.isInteger(a) || !Number.isInteger(b) || a <= 0 || a > b) out.push(`${label}: Class ${c} needs whole numbers with 0 < min ≤ max`);
  }
  return out;
}
/** "GT0217, GT0219" → ['GT0217', 'GT0219'] (upper case, no blanks, no repeats). */
export const topicList = (s: string) => [...new Set(s.split(/[\s,;]+/).map((x) => x.trim().toUpperCase()).filter(Boolean))];
export function mixProblems(v: { vocabulary: string[]; main_idea: string[] }): string[] {
  const out: string[] = [];
  for (const t of [...v.vocabulary, ...v.main_idea]) if (!/^GT[0-9]{4}$/.test(t)) out.push(`${t} is not a topic ID (GT….)`);
  const both = v.vocabulary.filter((t) => v.main_idea.includes(t));
  if (both.length) out.push(`${both.join(', ')} can't be in both lists`);
  return out;
}
export interface Thresholds { prose: { shingle: number; near_copy_run: number; near_copy_share: number; flag_run: number; flag_share: number }; poem: { near_copy_lines: number; flag_line_words: number } }
export function thresholdProblems(t: Thresholds): string[] {
  const p = t.prose, out: string[] = [];
  if (!(p.shingle >= 3 && p.shingle <= 10)) out.push('word-run size: 3–10');
  if (!(p.flag_run >= 1 && p.flag_run <= p.near_copy_run)) out.push('flagged run ≤ near-copy run');
  if (!(p.flag_share > 0 && p.flag_share <= p.near_copy_share && p.near_copy_share <= 1)) out.push('0 < flagged share ≤ near-copy share ≤ 1');
  if (!(t.poem.near_copy_lines >= 1 && t.poem.flag_line_words >= 1)) out.push('poem values ≥ 1');
  return out;
}

/** Why a passage question can't be approved because of its passage (same reasons as cms_english_blockers 11–14; the
 *  Reading floor needs the approved version's reading level, so it is checked here only when the passage row has it). */
export function questionPassageBlockers(p: { approved_version: number | null; current_version: number; status: string; retired_at: string | null; reading_level: number | null } | null,
  id: string, reading: number | null): string[] {
  if (!p) return [`checking its passage ${id}…`];
  const out: string[] = [];
  if (p.retired_at) out.push(`its passage ${id} is retired`);
  if (!p.approved_version) out.push(`its passage ${id} is not approved yet`);
  else if (p.current_version > p.approved_version && (p.status === 'draft' || p.status === 'in_review')) out.push(`its passage ${id} has a newer version (v${p.current_version}) open`);
  else if (p.reading_level != null && (reading ?? 0) < p.reading_level) out.push(`its Reading (${reading ?? 'not set'}) is lower than its passage's reading level (${p.reading_level})`);
  return out;
}
