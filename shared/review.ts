// Review screen (2 Jan 2027): pure rules for the question cards. Used by web/src/ReviewScreen.tsx; tested in tests/review-screen.test.ts.

export type Subject = 'math' | 'grammar' | 'science';

export interface Card {
  question_id: string; subject: Subject; class: number; bank: string; version_no: number; status: string; approved_version: number | null;
  text: string; format: string | null; correct: string | null; accepted: string[] | null; image_status: string | null; image_path: string | null;
  tier: string | null; math_difficulty: string | null; question_level: number | null; science_question_type: number | null;
  origin: string | null; made_how: string | null; parent_question_id: string | null;
  book_publisher: string | null; book_class: number | null; book_page: number | null; passage_id: string | null; flagged: boolean;
  options: { part: string; pos: number; text: string; correct: boolean }[] | null;
  parts: { label: string; text: string; format: string | null; correct: string | null; accepted: string[] | null }[] | null;
}

const DIFFICULTY: Record<string, string> = { Simple: 'L1', Medium: 'L2', Complex: 'L3' };

/** Level badge. Math: tier wins (Achiever L4, Super Achiever L5), else School difficulty Simple L1 / Medium L2 / Complex L3.
 *  English: question level 1–5. Science: question type 1–5. Null when the stored value is missing. */
export function levelBadge(c: Pick<Card, 'subject' | 'tier' | 'math_difficulty' | 'question_level' | 'science_question_type'>): string | null {
  if (c.subject === 'math') {
    if (c.tier === 'Super Achiever') return 'L5';
    if (c.tier === 'Achiever') return 'L4';
    return c.math_difficulty ? DIFFICULTY[c.math_difficulty] ?? null : null;
  }
  const n = c.subject === 'grammar' ? c.question_level : c.science_question_type;
  return n != null && n >= 1 && n <= 5 ? `L${n}` : null;
}

/** Achiever view: L4 or L5 on the card badge (Math Achiever / Super Achiever, English level 4–5, Science type 4–5). */
export const isAdvanced = (c: Parameters<typeof levelBadge>[0]) => { const b = levelBadge(c); return b === 'L4' || b === 'L5'; };

/** Left panel width (splitter): default, minimum, and at most 60% of the window (never below the minimum). */
export const LEFT_WIDTH = { def: 380, min: 260, max: 760 };
export function clampLeftWidth(w: number | null | undefined, viewport: number): number {
  const max = Math.max(LEFT_WIDTH.min, Math.min(LEFT_WIDTH.max, Math.floor(viewport * 0.6)));
  if (w == null || !Number.isFinite(w)) return Math.min(LEFT_WIDTH.def, max);
  return Math.round(Math.min(max, Math.max(LEFT_WIDTH.min, w)));
}

/** A question's class: its level (the class it is written for), else its class field. The server sends this already. */
export const questionClass = (q: { level: number | null; class: number }) => q.level ?? q.class;

/** Book flag (Math only): the rewrite that stands for one cited book item = origin NCERT/DAV and no parent question. */
export const isBookQuestion = (c: Pick<Card, 'subject' | 'origin' | 'parent_question_id'>) =>
  c.subject === 'math' && (c.origin === 'ncert' || c.origin === 'dav') && !c.parent_question_id;

export function bookLabel(c: Pick<Card, 'origin' | 'book_publisher' | 'book_class' | 'book_page'>): string {
  const pub = c.book_publisher ?? (c.origin === 'ncert' ? 'NCERT' : c.origin === 'dav' ? 'DAV' : 'Book');
  return [pub, c.book_class ? `class ${c.book_class}` : null, c.book_page != null ? `p. ${c.book_page}` : null].filter(Boolean).join(' · ');
}

export type Unit<T> =
  | { kind: 'single'; card: T }
  | { kind: 'family'; head: T; clones: T[] }           // a question followed by its clones
  | { kind: 'orphans'; parentId: string; clones: T[] }; // clones whose original is not in this list

/** Group the list (kept in its order): a question is followed by its clones inside one bracket; clones whose original is not
 *  in the list are bracketed together where the first of them appears, naming the original. */
export function groupFamilies<T extends { question_id: string; parent_question_id: string | null }>(cards: T[]): Unit<T>[] {
  const ids = new Set(cards.map((c) => c.question_id));
  const clonesOf = new Map<string, T[]>();
  for (const c of cards) if (c.parent_question_id) clonesOf.set(c.parent_question_id, [...(clonesOf.get(c.parent_question_id) ?? []), c]);
  const out: Unit<T>[] = [];
  const placedOrphans = new Set<string>();
  for (const c of cards) {
    const p = c.parent_question_id;
    if (p && ids.has(p)) continue;                              // shown under its original
    if (p) {                                                    // original not in the list
      if (placedOrphans.has(p)) continue;
      placedOrphans.add(p);
      out.push({ kind: 'orphans', parentId: p, clones: clonesOf.get(p)! });
      continue;
    }
    const kids = clonesOf.get(c.question_id);
    out.push(kids?.length ? { kind: 'family', head: c, clones: kids } : { kind: 'single', card: c });
  }
  return out;
}

/** What Approve would do with the questions shown (the server decides; this is the confirm box's forecast). */
/** A drop-down entry: a display chapter number, or 'u' = Unplaced (always last). */
export type ChapterRef = number | 'u';

/** The chapter before / after: after the last chapter comes Unplaced; nothing before chapter 1 or after Unplaced. */
export function chapterStep(ch: ChapterRef, nChapters: number, dir: 1 | -1): ChapterRef | null {
  if (ch === 'u') return dir < 0 && nChapters > 0 ? nChapters : null;
  const next = ch + dir;
  if (next < 1) return null;
  return next > nChapters ? 'u' : next;
}

/** Previous / next micro-concept: within the loaded chapter's items, else the first (next) or last (previous) item of the
 *  neighbouring chapter ('~first' / '~last' are resolved when that chapter has loaded). */
export function stepTarget(ch: ChapterRef, items: string[], current: string | null, nChapters: number, dir: 1 | -1): { ch: ChapterRef; i: string } | null {
  const idx = current ? items.indexOf(current) : -1;
  if (idx < 0 && items.length) return { ch, i: dir > 0 ? items[0]! : items[items.length - 1]! };
  const j = idx + dir;
  if (j >= 0 && j < items.length) return { ch, i: items[j]! };
  const other = chapterStep(ch, nChapters, dir);
  return other === null ? null : { ch: other, i: dir > 0 ? '~first' : '~last' };
}

/** "120 micro-concepts · 1,592 questions" */
export const countLabel = (nItems: number | null, nQuestions: number | null, itemWord = 'micro-concept') =>
  [nItems !== null ? `${nItems.toLocaleString('en')} ${itemWord}${nItems === 1 ? '' : 's'}` : null,
   nQuestions !== null ? `${nQuestions.toLocaleString('en')} question${nQuestions === 1 ? '' : 's'}` : null].filter(Boolean).join(' · ');

export const STATUS_TEXT: Record<string, string> = { draft: 'Draft', in_review: 'Needs review', approved: 'Approved', rejected: 'Rejected', withdrawn: 'Withdrawn' };
