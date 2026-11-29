// Clean reading view (29 Nov 2026): pure helpers behind the Read / Edit switch, folds and pins (unit-tested).

export type Mode = 'read' | 'edit';
/** A stored mode; anything else (an old or broken value) reads as Read, the default. */
export const parseMode = (v: unknown): Mode => (v === 'edit' ? 'edit' : 'read');

/** Is a fold open? A pinned fold is always open; otherwise what the reader chose (since the last Read / Edit or
 *  Expand switch), else open when "Expand details by default" is on or the fold opens by default (Solution 1, or
 *  Topic details in Edit mode). */
export function foldOpen(p: { pinned: boolean; expand: boolean; chosen: boolean | undefined; byDefault: boolean }): boolean {
  if (p.pinned) return true;
  return p.chosen ?? (p.expand || p.byDefault);
}

/** Pin or unpin an ID (a stored list that isn't a list of strings starts afresh). */
export function togglePin(list: unknown, id: string): string[] {
  const l = Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
  return l.includes(id) ? l.filter((x) => x !== id) : [...l, id];
}

/** An active filter shown as a removable chip. */
export interface Chip { key: string; label: string; clear: () => void }
/** The chips of a filter set: each definition that is active becomes a chip (in the order given). */
export function chipsOf(defs: ({ key: string; label: string; active: boolean; clear: () => void } | false | null | undefined)[]): Chip[] {
  return defs.filter((d): d is { key: string; label: string; active: boolean; clear: () => void } => !!d && d.active).map(({ key, label, clear }) => ({ key, label, clear }));
}

/** "3 Qs · Simple 3" / "1 Q · Medium 1" / "0 Qs": the count of a row, with only the levels that have questions. */
export function countLine(n: number, mix?: Record<string, number>): string {
  const head = `${n} Q${n === 1 ? '' : 's'}`;
  const parts = mix ? Object.entries(mix).filter(([, v]) => v > 0).map(([k, v]) => `${k} ${v}`) : [];
  return parts.length ? `${head} · ${parts.join(' · ')}` : head;
}

const REVIEW_TEXT: Record<string, string> = { not_started: 'Not started', in_progress: 'In progress', done: 'Done' };
/** "review: In progress · note" for the Topic details line (a topic without a row is Not started). */
export function reviewText(r: { status: string; note: string | null } | undefined): string {
  const s = REVIEW_TEXT[r?.status ?? 'not_started'] ?? r?.status ?? 'Not started';
  return `review: ${s}${r?.note ? ` · ${r.note}` : ''}`;
}

/** The one-line Topic details summary: the parts that have a value, joined with " · ". */
export const detailsLine = (parts: (string | null | false | undefined)[]) => parts.filter((p): p is string => !!p).join(' · ');
