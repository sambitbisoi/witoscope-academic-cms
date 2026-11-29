// English E4: pure helpers for the English screens (no React, no network). Unit-tested in tests/english-screens.test.ts.

export interface EnglishFilter {
  itemTypes: string[]; levels: string[]; tier: 'all' | 'School' | 'Achiever' | 'Super Achiever'; concept: string; regional: 'all' | 'flagged' | 'not';
  status: 'all' | 'draft' | 'in_review' | 'approved' | 'rejected' | 'retired'; run: string; warnings: 'all' | 'with' | 'without';
}
export const NO_ENGLISH_FILTER: EnglishFilter = { itemTypes: [], levels: [], tier: 'all', concept: 'all', regional: 'all', status: 'all', run: 'all', warnings: 'all' };
export interface FilterRow {
  item_type_id: string | null; question_level: number | null; tier: string | null; status: string; retired_at: string | null; run_code: string | null;
  flagged: boolean; warnings: string[]; concepts: { concept_id: string; involvement: number }[];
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
    && (f.warnings === 'all' || (f.warnings === 'with') === q.warnings.length > 0));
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
