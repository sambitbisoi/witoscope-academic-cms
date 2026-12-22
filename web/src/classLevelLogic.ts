// Class levels tab (build phase 1, Sambit 22 Dec 2026): route, filters, paging and labels. Pure, so it is unit-tested.

export type LevelValue = 'core' | 'noncore' | 'none';
export interface LevelRow {
  key: string; kind: 'micro' | 'group'; micro_id: string | null; group_pk: number | null; name: string | null; type: string | null; status: string;
  possible_duplicate: boolean; dup_of: { group_pk?: number; group_id?: string; concept_id?: string; reason?: string }[];
  concept_id: string; concept_name: string | null; topic_id: string | null; topic_name: string | null; chapter_id: string | null; chapter_name: string | null;
  strand_id: string | null; strand_name: string | null;
  v1: LevelValue | null; v2: LevelValue | null; v3: LevelValue | null; v4: LevelValue | null; v5: LevelValue | null; v6: LevelValue | null;
  c1: LevelValue | null; c2: LevelValue | null; c3: LevelValue | null; c4: LevelValue | null; c5: LevelValue | null; c6: LevelValue | null;
  manual_classes: number[]; differs_classes: number[]; has_manual: boolean; differs: boolean; n_dav: number; n_ncert: number;
  counts: Record<string, { dav: number; ncert: number; low: number }> | null; core_any: boolean;
}
export const CLASSES = [1, 2, 3, 4, 5, 6] as const;
export const VALUE_LABEL: Record<LevelValue, string> = { core: 'Core', noncore: 'Non-core', none: 'Not associated' };
/** the dropdown: three values and "Auto" (back to the calculated value) */
export const CHOICES: [LevelValue | 'auto', string][] = [['core', 'Core'], ['noncore', 'Non-core'], ['none', 'Not associated'], ['auto', 'Auto']];
export const SYMBOL: Record<LevelValue, string> = { core: '✓', noncore: '●', none: '–' };

export const value = (r: LevelRow, cls: number) => (r[`v${cls}` as 'v1'] ?? 'none') as LevelValue;
export const calc = (r: LevelRow, cls: number) => (r[`c${cls}` as 'c1'] ?? 'none') as LevelValue;
export const isManual = (r: LevelRow, cls: number) => r.manual_classes.includes(cls);
export const differsAt = (r: LevelRow, cls: number) => r.differs_classes.includes(cls);

export interface LevelRoute { strand: string; chapter: string; concept: string; cls: string; val: '' | LevelValue; manual: boolean; differs: boolean; dup: boolean; q: string; page: number; open: string | null }
export const EMPTY_ROUTE: LevelRoute = { strand: '', chapter: '', concept: '', cls: '', val: '', manual: false, differs: false, dup: false, q: '', page: 1, open: null };

export function parseLevelRoute(qs: URLSearchParams): LevelRoute {
  const val = qs.get('val');
  return {
    strand: qs.get('strand') ?? '', chapter: qs.get('chapter') ?? '', concept: qs.get('concept') ?? '',
    cls: /^[1-6]$/.test(qs.get('cls') ?? '') ? qs.get('cls')! : '',
    val: val === 'core' || val === 'noncore' || val === 'none' ? val : '',
    manual: qs.get('manual') === '1', differs: qs.get('differs') === '1', dup: qs.get('dup') === '1',
    q: qs.get('q') ?? '', page: Math.max(1, Number(qs.get('page')) || 1), open: qs.get('open'),
  };
}
export function levelHash(r: Partial<LevelRoute>): string {
  const p = new URLSearchParams();
  const x = { ...EMPTY_ROUTE, ...r };
  if (x.strand) p.set('strand', x.strand);
  if (x.chapter) p.set('chapter', x.chapter);
  if (x.concept) p.set('concept', x.concept);
  if (x.cls) p.set('cls', x.cls);
  if (x.val) p.set('val', x.val);
  if (x.manual) p.set('manual', '1');
  if (x.differs) p.set('differs', '1');
  if (x.dup) p.set('dup', '1');
  if (x.q) p.set('q', x.q);
  if (x.page > 1) p.set('page', String(x.page));
  if (x.open) p.set('open', x.open);
  const s = p.toString();
  return `#/micro-concepts/class-levels${s ? `?${s}` : ''}`;
}

/** Filters. A value without a class means "in any class"; "set by hand" and "differs" look at the chosen class, else any class. */
export function filterLevels(rows: LevelRow[], r: LevelRoute): LevelRow[] {
  const q = r.q.trim().toLowerCase();
  const cls = r.cls ? Number(r.cls) : null;
  return rows.filter((x) =>
    (!r.strand || x.strand_id === r.strand) && (!r.chapter || x.chapter_id === r.chapter) && (!r.concept || x.concept_id === r.concept)
    && (!r.val || (cls ? value(x, cls) === r.val : CLASSES.some((c) => value(x, c) === r.val)))
    && (!r.manual || (cls ? isManual(x, cls) : x.has_manual))
    && (!r.differs || (cls ? differsAt(x, cls) : x.differs))
    && (!r.dup || x.possible_duplicate)
    && (!q || x.key.toLowerCase().includes(q) || (x.name ?? '').toLowerCase().includes(q) || (x.concept_name ?? '').toLowerCase().includes(q)));
}

export const PAGE_SIZE = 100;
export function pageOf<T>(list: T[], page: number, size = PAGE_SIZE) {
  const pages = Math.max(1, Math.ceil(list.length / size));
  const p = Math.min(Math.max(1, page), pages);
  return { items: list.slice((p - 1) * size, p * size), page: p, pages, from: list.length ? (p - 1) * size + 1 : 0, to: Math.min(p * size, list.length) };
}

/** Core / Non-core per class in a list (the summary line). */
export function classTotals(rows: LevelRow[]) {
  return CLASSES.map((c) => ({ cls: c, core: rows.filter((r) => value(r, c) === 'core').length, noncore: rows.filter((r) => value(r, c) === 'noncore').length }));
}

/** Strand → chapter → concept choices, from the rows themselves (only what has micro-concepts), names first. */
export function filterChoices(rows: LevelRow[], r: LevelRoute) {
  const uniq = (xs: [string, string][]) => [...new Map(xs).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  return {
    strands: uniq(rows.filter((x) => x.strand_id).map((x) => [x.strand_id!, x.strand_name ?? x.strand_id!])),
    chapters: uniq(rows.filter((x) => x.chapter_id && (!r.strand || x.strand_id === r.strand)).map((x) => [x.chapter_id!, x.chapter_name ?? x.chapter_id!])),
    concepts: uniq(rows.filter((x) => (!r.strand || x.strand_id === r.strand) && (!r.chapter || x.chapter_id === r.chapter)).map((x) => [x.concept_id, x.concept_name ?? x.concept_id])),
  };
}

/** After a one-cell save: the row with that class's effective value, manual and differs marks updated. */
export function applyCell(r: LevelRow, cls: number, manual: LevelValue | null): LevelRow {
  const c = calc(r, cls);
  const manualClasses = r.manual_classes.filter((x) => x !== cls).concat(manual ? [cls] : []).sort();
  const differsClasses = r.differs_classes.filter((x) => x !== cls).concat(manual && manual !== c ? [cls] : []).sort();
  const next = { ...r, [`v${cls}`]: manual ?? c, manual_classes: manualClasses, differs_classes: differsClasses, has_manual: manualClasses.length > 0, differs: differsClasses.length > 0 } as LevelRow;
  return { ...next, core_any: CLASSES.some((k) => value(next, k) === 'core') };
}

export function cellTitle(r: LevelRow, cls: number): string {
  const v = value(r, cls), c = calc(r, cls), n = r.counts?.[String(cls)];
  const parts = [`Class ${cls}: ${VALUE_LABEL[v]}`];
  if (isManual(r, cls)) parts.push(`set by hand (calculated: ${VALUE_LABEL[c]})`);
  if (n && (n.dav || n.ncert)) parts.push(`DAV ${n.dav} · NCERT ${n.ncert} questions`);
  if (n?.low) parts.push(`${n.low} linked only at low`);
  return parts.join(' · ');
}
