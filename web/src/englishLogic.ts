// English E4: pure helpers for the English screens (no React, no network). Unit-tested in tests/english-screens.test.ts.
import { ENGLISH_LEVELS } from '../../shared/english.ts';

export interface EnglishFilter {
  itemTypes: string[]; levels: string[]; tier: 'all' | 'School' | 'Achiever' | 'Super Achiever'; concept: string; regional: 'all' | 'flagged' | 'not';
  status: 'all' | 'draft' | 'in_review' | 'approved' | 'rejected' | 'retired'; run: string; warnings: 'all' | 'with' | 'without';
  /** Q47: all · grouped (in a twin group) · extras · single (in none) · a twin group ID (TG-…) */
  twins: string;
}
export const NO_ENGLISH_FILTER: EnglishFilter = { itemTypes: [], levels: [], tier: 'all', concept: 'all', regional: 'all', status: 'all', run: 'all', warnings: 'all', twins: 'all' };
export interface FilterRow {
  item_type_id: string | null; question_level: number | null; tier: string | null; status: string; retired_at: string | null; run_code: string | null;
  flagged: boolean; warnings: string[]; concepts: { concept_id: string; involvement: number }[];
  twin_group_id?: string | null; is_extra?: boolean;
}
export function englishFilter<T extends FilterRow>(rows: T[], f: EnglishFilter): T[] {
  return rows.filter((q) =>
    (!f.itemTypes.length || f.itemTypes.includes(q.item_type_id ?? 'none'))
    && (!f.levels.length || f.levels.includes(q.question_level ? String(q.question_level) : 'none'))
    && (f.tier === 'all' || q.tier === f.tier)
    && (f.concept === 'all' || q.concepts.some((c) => c.concept_id === f.concept))
    && (f.regional === 'all' || (f.regional === 'flagged') === q.flagged)
    && (f.status === 'all' || (f.status === 'retired' ? !!q.retired_at : !q.retired_at && q.status === f.status))
    && (f.run === 'all' || (f.run === 'none' ? !q.run_code : q.run_code === f.run))
    && (f.warnings === 'all' || (f.warnings === 'with') === q.warnings.length > 0)
    && twinMatch(f.twins ?? 'all', q));
}
const twinMatch = (t: string, q: FilterRow) => t === 'all' || (t === 'grouped' ? !!q.twin_group_id : t === 'extras' ? !!q.is_extra : t === 'single' ? !q.twin_group_id : q.twin_group_id === t);
/** Q47: questions per twin group. */
export function twinSizes(rows: { twin_group_id?: string | null }[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of rows) if (r.twin_group_id) m.set(r.twin_group_id, (m.get(r.twin_group_id) ?? 0) + 1);
  return m;
}
/** Q47: twins together (by group, the kept question before its extras), the rest after in their order. */
export function byTwinGroup<T extends { question_id: string; twin_group_id?: string | null; is_extra?: boolean }>(rows: T[]): T[] {
  const g = rows.filter((r) => r.twin_group_id).sort((a, b) => a.twin_group_id!.localeCompare(b.twin_group_id!, 'en', { numeric: true })
    || Number(!!a.is_extra) - Number(!!b.is_extra) || a.question_id.localeCompare(b.question_id));
  return [...g, ...rows.filter((r) => !r.twin_group_id)];
}
export const isFiltered = (f: EnglishFilter) => JSON.stringify(f) !== JSON.stringify(NO_ENGLISH_FILTER);

/** Coverage per concept × class: questions whose concepts include the concept, by the question's Level (class), with
 *  counts per question level (1–5) and per item type. Central (1.0) and supporting (0.5 / 0.2) counted apart. */
export interface CoverageCell { n: number; central: number; byLevel: Record<string, number>; byItemType: Record<string, number> }
export interface CoverageRow { concept_id: string; cells: Map<number, CoverageCell>; total: number }
export function coverage(concepts: { concept_id: string; classes: number[] | null; class: number }[],
  questions: { effective_level: number; question_level: number | null; item_type_id: string | null; retired_at: string | null; bank: string; concepts: { concept_id: string; involvement: number }[] }[]): CoverageRow[] {
  const live = questions.filter((q) => !q.retired_at && q.bank === 'production');
  return concepts.map((c) => {
    const cells = new Map<number, CoverageCell>();
    for (const cls of c.classes?.length ? c.classes : [c.class]) cells.set(cls, { n: 0, central: 0, byLevel: {}, byItemType: {} });
    let total = 0;
    for (const q of live) {
      const link = q.concepts.find((x) => x.concept_id === c.concept_id);
      if (!link) continue;
      total++;
      const cell = cells.get(q.effective_level) ?? { n: 0, central: 0, byLevel: {}, byItemType: {} };
      cell.n++;
      if (Number(link.involvement) === 1) cell.central++;
      const lv = q.question_level ? String(q.question_level) : '—';
      cell.byLevel[lv] = (cell.byLevel[lv] ?? 0) + 1;
      const it = q.item_type_id ?? '—';
      cell.byItemType[it] = (cell.byItemType[it] ?? 0) + 1;
      cells.set(q.effective_level, cell);
    }
    return { concept_id: c.concept_id, cells, total };
  });
}
export const countsText = (m: Record<string, number>, prefix = '') => Object.entries(m).sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true })).map(([k, v]) => `${prefix}${k} ×${v}`).join(' · ');

/** A sentence → its words (Spot-the-error taps a word; Reorder-words shuffles them). Punctuation stays on its word. */
export const splitWords = (s: string) => s.split(/\s+/).map((w) => w.trim()).filter(Boolean);
/** "kite / flies / Meena / a" or one per line → tiles. */
export const parseTiles = (s: string) => s.split(/\s*\/\s*|\n/).map((w) => w.trim()).filter(Boolean);
/** Accepted forms: one per line or comma-separated. */
export const parseList = (s: string) => [...new Set(s.split(/\n|,/).map((w) => w.trim()).filter(Boolean))];

export const OPTION_COUNT: Record<string, number> = { 'MCQ-4': 4, 'MCQ-3': 3, 'True/False': 2 };
/** Options of a new format, keeping what was typed. True/False options are fixed. */
export function resizeOptions(opts: { text: string; correct: boolean }[], format: string) {
  const n = OPTION_COUNT[format] ?? 0;
  if (format === 'True/False') return [{ text: 'True', correct: opts[0]?.correct ?? true }, { text: 'False', correct: opts[1]?.correct ?? false }];
  const out = Array.from({ length: n }, (_, i) => opts[i] ?? { text: '', correct: false });
  if (n && !out.some((o) => o.correct)) out[0] = { ...out[0]!, correct: true };
  return out;
}

/** NEW-01 / NEW-01-C02 (old sheet IDs) → the alias list to look for (aliases is an exact-match array). */
export const aliasCandidates = (s: string): string[] => {
  const m = /^new-(\d{2})(?:-c(\d{2}))?$/i.exec(s.trim());
  if (!m) return [];
  return m[2] ? [`NEW-${m[1]}-C${m[2]}`] : Array.from({ length: 30 }, (_, i) => `NEW-${m[1]}-C${String(i + 1).padStart(2, '0')}`);
};

// ---------------------------------------------------------------- Q44 and Q43 (clean reading view, 29 Nov 2026)
/** Q44: "Q-level 3 · Complex", shown next to the question's class Level (never "Level 6" alone for English). */
export const qLevelText = (n: number | null | undefined): string | null =>
  n === 1 || n === 2 || n === 3 || n === 4 || n === 5 ? `Q-level ${n} · ${ENGLISH_LEVELS[n]}` : null;

/** Q43: the add / edit concept form as typed (strings as in the inputs). */
export interface ConceptDraft {
  name: string; rule: string; examples: string; cls: number; classes: number[]; frequency: '' | 'Common' | 'Less common'; exception: '' | 'Y' | 'N';
  regionalRule: '' | 'accept_both' | 'never_test' | 'teach_uk_never_us_wrong'; regionalNote: string; otherForms: string;
  secondary: string; sourceNote: string; notes: string; checkNotes: string; aliases: string;
  items: { item_no?: number; text: string; status: 'active' | 'retired' }[];
}
export const BLANK_CONCEPT = (cls: number): ConceptDraft => ({ name: '', rule: '', examples: '', cls, classes: [cls], frequency: '', exception: '', regionalRule: '', regionalNote: '',
  otherForms: '', secondary: '', sourceNote: '', notes: '', checkNotes: '', aliases: '', items: [{ text: '', status: 'active' }] });
const list = (s: string) => [...new Set(s.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean))];

/** A stored concept (and its items) as a draft. */
export function draftOf(c: { name: string; rule: string | null; examples: string | null; class: number; classes: number[] | null; frequency: string | null; is_exception: boolean | null;
  regional_item_rule: string | null; regional_note: string | null; regional_other_forms: string[] | null; secondary_topic_ids: string[] | null; source_note: string | null;
  notes: string | null; check_notes: string | null; aliases: string[] | null }, items: { item_no: number; description: string; status: string }[]): ConceptDraft {
  return {
    name: c.name, rule: c.rule ?? '', examples: c.examples ?? '', cls: c.class, classes: c.classes?.length ? [...c.classes] : [c.class],
    frequency: c.frequency === 'Common' || c.frequency === 'Less common' ? c.frequency : '', exception: c.is_exception === null ? '' : c.is_exception ? 'Y' : 'N',
    regionalRule: (c.regional_item_rule ?? '') as ConceptDraft['regionalRule'], regionalNote: c.regional_note ?? '', otherForms: (c.regional_other_forms ?? []).join(', '),
    secondary: (c.secondary_topic_ids ?? []).join(', '), sourceNote: c.source_note ?? '', notes: c.notes ?? '', checkNotes: c.check_notes ?? '', aliases: (c.aliases ?? []).join(', '),
    items: [...items].sort((a, b) => a.item_no - b.item_no).map((i) => ({ item_no: i.item_no, text: i.description, status: i.status === 'retired' ? 'retired' : 'active' })),
  };
}

/** What still stops Save (the SQL checks the same). */
export function conceptProblems(d: ConceptDraft): string[] {
  const out: string[] = [];
  if (!d.name.trim()) out.push('name');
  if (!d.rule.trim()) out.push('rule');
  if (!d.classes.includes(d.cls)) out.push('the classes must include the first taught class');
  if (d.items.some((i) => i.item_no === undefined && !i.text.trim() && d.items.length > 1)) out.push('an empty new misconception item (remove it or write it)');
  if (d.items.some((i) => i.item_no !== undefined && !i.text.trim())) out.push('a misconception item has no text');
  if (!d.items.some((i) => i.status === 'active' && i.text.trim())) out.push('at least one active misconception item');
  if (list(d.secondary).some((t) => !/^[GMS]T\d{4}$/.test(t))) out.push('secondary topics are topic IDs (GT0001, …)');
  return out;
}

/** The save payload (0058) of a draft; empty new items are left out. */
export function conceptPayload(d: ConceptDraft, at: { action: 'create'; topic_id: string } | { action: 'edit'; concept_id: string }, reason: string) {
  return {
    ...at, reason: reason.trim() || null, name: d.name.trim(), rule: d.rule.trim(), examples: d.examples.trim() || null, class: d.cls, classes: [...new Set(d.classes)].sort((a, b) => a - b),
    frequency: d.frequency || null, is_exception: d.exception === '' ? null : d.exception === 'Y', regional_flag: d.regionalRule !== '', regional_item_rule: d.regionalRule || null,
    regional_note: d.regionalRule ? d.regionalNote.trim() || null : null, regional_other_forms: d.regionalRule ? list(d.otherForms) : [],
    secondary_topic_ids: list(d.secondary).map((x) => x.toUpperCase()), source_note: d.sourceNote.trim() || null, notes: d.notes.trim() || null, check_notes: d.checkNotes.trim() || null,
    aliases: list(d.aliases), items: d.items.filter((i) => i.item_no !== undefined || i.text.trim()).map((i) => ({ ...(i.item_no !== undefined ? { item_no: i.item_no } : {}), text: i.text.trim(), status: i.status })),
  };
}
