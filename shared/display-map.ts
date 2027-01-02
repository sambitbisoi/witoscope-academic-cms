// Display mapping (Review screen, 2 Jan 2027): one spreadsheet per subject, all classes. Columns Class, Display chapter,
// Display topic, Micro-concept ID (Science: Content row ID). Row order = display order. Pure functions, used by the browser
// (upload, download, the left list) and by the converter (scripts/display-map-convert.ts).

export type MapSubject = 'math' | 'grammar' | 'science';
export type Cell = string | number | boolean | null;

export interface MapRow { row: number; class: number | string | null; chapter: string | null; topic: string | null; item: string | null }

export const itemColumn = (s: MapSubject) => (s === 'science' ? 'Content row ID' : 'Micro-concept ID');
export const mapColumns = (s: MapSubject) => ['Class', 'Display chapter', 'Display topic', itemColumn(s)];
export const SUBJECT_LABEL: Record<MapSubject, string> = { math: 'Math', grammar: 'English', science: 'Science' };

/** Header aliases (lower case) → field. The item column accepts any of the ID headings, so an English file saved from the
 *  Science template still reads. */
const ALIASES: Record<string, keyof Omit<MapRow, 'row'>> = {
  class: 'class', 'display chapter': 'chapter', chapter: 'chapter', 'display topic': 'topic', topic: 'topic',
  'micro-concept id': 'item', 'micro concept id': 'item', 'microconcept id': 'item', 'content row id': 'item', 'row id': 'item', id: 'item',
};

export interface ParsedSheet { rows: MapRow[]; missingColumns: string[] }

/** Rows of one sheet (header on row 1, as readCourseXlsx gives them) → mapping rows, file order kept. Blank rows are dropped. */
export function parseMapSheet(rows: { row: number; values: Record<string, Cell> }[]): ParsedSheet {
  const present = new Set<string>();
  for (const r of rows.slice(0, 5)) for (const k of Object.keys(r.values)) if (ALIASES[k.trim().toLowerCase()]) present.add(ALIASES[k.trim().toLowerCase()]!);
  const missingColumns = (['class', 'chapter', 'topic', 'item'] as const).filter((f) => !present.has(f))
    .map((f) => ({ class: 'Class', chapter: 'Display chapter', topic: 'Display topic', item: 'Micro-concept ID' })[f]);
  const out: MapRow[] = [];
  for (const r of rows) {
    const m: MapRow = { row: r.row, class: null, chapter: null, topic: null, item: null };
    for (const [k, v] of Object.entries(r.values)) {
      const f = ALIASES[k.trim().toLowerCase()];
      if (!f || v === null || v === '') continue;
      if (f === 'class') m.class = typeof v === 'number' ? v : String(v).trim();
      else m[f] = String(v).trim();
    }
    if (m.class === null && !m.chapter && !m.topic && !m.item) continue;
    out.push(m);
  }
  return { rows: out, missingColumns };
}

/** Pick the sheet to read: the first whose header has the four columns (else the first sheet). */
export function pickMapSheet(sheets: Map<string, { row: number; values: Record<string, Cell> }[]>): { name: string; parsed: ParsedSheet } | null {
  let first: { name: string; parsed: ParsedSheet } | null = null;
  for (const [name, rows] of sheets) {
    const parsed = parseMapSheet(rows);
    if (!first) first = { name, parsed };
    if (!parsed.missingColumns.length && parsed.rows.length) return { name, parsed };
  }
  return first;
}

/** Same ID twice in one class, found in the browser before the server check (the server checks again). */
export function duplicatesInFile(rows: MapRow[]): { class: string; item: string; rows: number[] }[] {
  const seen = new Map<string, number[]>();
  for (const r of rows) {
    if (r.class === null || !r.item) continue;
    const k = `${String(r.class).trim()}|${r.item.trim().toUpperCase()}`;
    seen.set(k, [...(seen.get(k) ?? []), r.row]);
  }
  return [...seen].filter(([, rs]) => rs.length > 1).map(([k, rs]) => ({ class: k.split('|')[0]!, item: k.split('|')[1]!, rows: rs }));
}

// ---------------------------------------------------------------- the left list
export interface TreeItem<T> { no: string; item: T }
export interface TreeTopic<T> { no: string; name: string; items: TreeItem<T>[] }
export interface TreeChapter<T> { no: string; name: string; topics: TreeTopic<T>[] }

/** Rows in display order → chapters › topics › items, numbered 1. / 1.2 / 1.2.3 with no gaps. A chapter or topic is placed
 *  where it first appears; a later row with the same names joins it (names compared trimmed, case ignored). */
export function buildTree<T extends { chapter: string; topic: string }>(rows: T[], start = 1): TreeChapter<T>[] {
  const chapters: TreeChapter<T>[] = [];
  const key = (s: string) => s.trim().toLowerCase();
  for (const r of rows) {
    let ch = chapters.find((c) => key(c.name) === key(r.chapter));
    if (!ch) { ch = { no: String(chapters.length + start), name: r.chapter.trim(), topics: [] }; chapters.push(ch); }
    let tp = ch.topics.find((t) => key(t.name) === key(r.topic));
    if (!tp) { tp = { no: `${ch.no}.${ch.topics.length + 1}`, name: r.topic.trim(), items: [] }; ch.topics.push(tp); }
    tp.items.push({ no: `${tp.no}.${tp.items.length + 1}`, item: r });
  }
  return chapters;
}

/** Rows for the download (current mapping) or the blank template. */
export function downloadSheet(subject: MapSubject, rows: { class: number; chapter: string; topic: string; item: string; name?: string | null }[]) {
  return {
    name: `${SUBJECT_LABEL[subject]} display mapping`,
    columns: [...mapColumns(subject), 'Name (not read on upload)'],
    rows: rows.map((r) => [r.class, r.chapter, r.topic, r.item, r.name ?? null] as Cell[]),
  };
}
