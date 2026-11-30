// Review page (fix, Sambit, 30 Nov 2026): the queue is filtered by status, subject, run and flag in the database before any
// page limit (0059 cms_review_queue.run_code + cms_review_queue_counts). This file holds the pure parts: the filter, the
// counts each select shows (every other filter applied), and the "showing X of N" line.
import type { FlagFilter } from './logic';

export type ReviewStatus = 'all' | 'in_review' | 'rejected';
export interface ReviewFilter { status: ReviewStatus; subject: string; run: string; flag: FlagFilter }
export const NO_FILTER: ReviewFilter = { status: 'all', subject: '', run: '', flag: 'all' };
export const REVIEW_PAGE = 200;

/** One row of cms_review_queue_counts(). */
export interface CountRow { status: string; subject: string; run_code: string | null; created_from: string | null; attributes_pending: boolean;
  originality_pending: boolean; image_pending: boolean; n: number | string }

export function flagOfRow(f: FlagFilter, r: Pick<CountRow, 'created_from' | 'attributes_pending' | 'originality_pending' | 'image_pending'>): boolean {
  switch (f) {
    case 'manual': return r.created_from === 'manual';
    case 'upload': return r.created_from === 'upload';
    case 'attributes': return !!r.attributes_pending;
    case 'image': return !!r.image_pending;
    case 'originality': return !!r.originality_pending;
    default: return true;
  }
}

type Dim = keyof ReviewFilter;
/** Does a count row pass the filter, leaving out one dimension (the one a select is choosing)? */
export function rowPasses(r: CountRow, f: ReviewFilter, except?: Dim): boolean {
  return (except === 'status' || f.status === 'all' || r.status === f.status)
    && (except === 'subject' || !f.subject || r.subject === f.subject)
    && (except === 'run' || !f.run || r.run_code === f.run)
    && (except === 'flag' || flagOfRow(f.flag, r));
}

/** How many questions pass the whole filter. */
export const totalOf = (rows: CountRow[], f: ReviewFilter) => rows.reduce((s, r) => s + (rowPasses(r, f) ? Number(r.n) : 0), 0);

/** Counts for one select: each value of `dim`, with every other filter applied. */
export function countsBy(rows: CountRow[], f: ReviewFilter, dim: 'status' | 'subject' | 'run'): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of rows) {
    if (!rowPasses(r, f, dim)) continue;
    const k = dim === 'status' ? r.status : dim === 'subject' ? r.subject : r.run_code;
    if (k) m.set(k, (m.get(k) ?? 0) + Number(r.n));
  }
  return m;
}

/** Run select options, newest run first; a run asked for in the link (?run=) is listed even with nothing in the queue. */
export function runOptions(counts: Map<string, number>, asked: string): [string, number][] {
  const out = [...counts.entries()];
  if (asked && !counts.has(asked)) out.push([asked, 0]);
  return out.sort((a, b) => b[0].localeCompare(a[0]));
}

/** "Showing 1–200 of 5,098" · "Showing all 86" · "" when nothing. */
export function showingText(page: number, onPage: number, total: number): string {
  if (!total) return '';
  if (total <= onPage && page === 0) return `Showing all ${total.toLocaleString('en-IN')}`;
  const from = page * REVIEW_PAGE + 1;
  return `Showing ${from.toLocaleString('en-IN')}–${(from + onPage - 1).toLocaleString('en-IN')} of ${total.toLocaleString('en-IN')}`;
}

export const pageCount = (total: number) => Math.max(1, Math.ceil(total / REVIEW_PAGE));
