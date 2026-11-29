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
