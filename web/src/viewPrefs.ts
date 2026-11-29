// Clean reading view (Sambit, 29 Nov 2026; docs/design/cms-clean-reading-view.md §1): the global Read / Edit switch, the
// "Expand details by default" switch and the pins of folded sections, remembered per user in localStorage (best effort:
// a storage error never breaks a screen; the value then lives for the session only).
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { parseMode, togglePin } from './viewLogic';

export type ViewMode = 'read' | 'edit';
export interface ViewPrefs { mode: ViewMode; expand: boolean }

let user = 'anon';
const subs = new Set<() => void>();
const cache = new Map<string, unknown>();
const emit = () => subs.forEach((f) => f());

/** The signed-in user the preferences belong to (set once the session is known). */
export function setPrefUser(uid: string | null | undefined) {
  const next = uid || 'anon';
  if (next === user) return;
  user = next; cache.clear(); emit();
}
/** The localStorage key of a per-user preference. */
export const userKey = (k: string) => `cms.u.${user}.${k}`;

function read<T>(k: string, initial: T): T {
  const key = userKey(k);
  if (cache.has(key)) return cache.get(key) as T;
  let v = initial;
  try { const s = localStorage.getItem(key); if (s !== null) v = JSON.parse(s) as T; } catch { /* best effort */ }
  cache.set(key, v);
  return v;
}
function write<T>(k: string, v: T) {
  const key = userKey(k);
  cache.set(key, v);
  try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* best effort */ }
  emit();
}
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

/** A per-user preference shared by every component that reads it (a change re-renders all of them). */
export function useUserPref<T>(k: string, initial: T): [T, (v: T) => void] {
  const v = useSyncExternalStore(subscribe, () => read(k, initial));
  const set = useCallback((x: T) => write(k, x), [k]);
  return [v, set];
}

/** Read / Edit (default Read) and "Expand details by default" (default Off). */
export function useViewPrefs() {
  const [mode, setMode] = useUserPref<ViewMode>('viewMode', 'read');
  const [expand, setExpand] = useUserPref<boolean>('expandDetails', false);
  const m = parseMode(mode);
  return { mode: m, edit: m === 'edit', expand: expand === true, setMode, setExpand };
}

// ---------------------------------------------------------------- pins (a pinned section or row stays open)
/** Pins of one kind ("detail" = the question pane's sections, "row" = middle-pane rows, "topic" = Topic details). */
export function usePins(kind: string) {
  const [list, setList] = useUserPref<string[]>(`pins.${kind}`, []);
  const has = useCallback((id: string) => list.includes(id), [list]);
  const toggle = useCallback((id: string) => setList(togglePin(list, id)), [list, setList]);
  return { has, toggle };
}

export { foldOpen } from './viewLogic';

/** Ask a fold to open (e.g. "Change" on a pending main row scrolls to Linked content). */
export const openFold = (id: string) => window.dispatchEvent(new CustomEvent('cms:open-fold', { detail: id }));
export function useOpenFoldEvent(id: string, onOpen: () => void) {
  useEffect(() => {
    const on = (e: Event) => { if ((e as CustomEvent<string>).detail === id) onOpen(); };
    window.addEventListener('cms:open-fold', on);
    return () => window.removeEventListener('cms:open-fold', on);
  }, [id, onOpen]);
}
