// Builds the three import files of import:science-concepts (scripts/lib/science-concepts.ts) from the Mac files (Sambit 24 Dec 2026):
//   id-map.csv                       Proposed id → New row id (the CMS row ID), Proposed concept
//   science-course-map-consolidated  Concepts tab (concept names, classes, course chapters), Micro-concepts tab (Status "Proposed - not in CMS yet")
//   olympiad-c*.xlsx Content tabs    every field of the new rows (our own wording)
//   placement.csv, new-chapters.csv  the decisions: CMS chapter per new concept, merges, new chapters and their strands
// Pure: the caller reads the files. Anything in `stops` means: do not write the files.
export type Cell = string | number | boolean | null;
export type Rec = Record<string, Cell>;
export interface BuildIn {
  idMap: Rec[]; concepts: Rec[]; micro: Rec[]; content: { file: string; row: Rec }[]; placement: Rec[]; newChapters: Rec[];
  /** Sambit 24 Dec 2026: chapter_role comes from the chapter files; `core` (a draft tag) from the consolidated Level: Core = true, Stretch = false */
  coreMap?: Record<string, boolean>;
}
export const CORE_MAP: Record<string, boolean> = { Core: true, Stretch: false };
export interface BuildOut { chapters: string[][]; topics: string[][]; rows: string[][]; stops: string[]; warnings: string[]; summary: Record<string, number> }

const s = (c: Cell | undefined) => (c === null || c === undefined ? '' : String(c).trim());
const norm = (c: Cell | undefined) => s(c).replace(/\s+/g, ' ');
export const HEAD = {
  chapters: ['chapter_ref', 'name', 'strand_id'],
  topics: ['topic_key', 'local_ids', 'existing_topic_id', 'name', 'chapter_ref', 'home_class', 'classes', 'notes'],
  rows: ['row_id', 'proposed_id', 'topic_key', 'row_class', 'type', 'chapter_role', 'content', 'why_it_matters', 'diagram_description',
    'picture_question', 'question_use', 'safety', 'confidence', 'notes', 'misconceptions', 'core'],
};

export function build(i: BuildIn): BuildOut {
  const stops: string[] = [], warnings: string[] = [];
  // content rows: one per Row ID (the same row may sit in two chapter files; it must be identical there)
  const content = new Map<string, { file: string; row: Rec }>();
  for (const c of i.content) {
    const id = s(c.row['Row ID']);
    if (!id) continue;
    const prev = content.get(id);
    if (prev && JSON.stringify(prev.row) !== JSON.stringify(c.row)) stops.push(`${id} differs between ${prev.file} and ${c.file}`);
    if (!prev) content.set(id, c);
  }
  const micro = new Map(i.micro.filter((m) => s(m['Status']).startsWith('Proposed')).map((m) => [s(m['Micro-concept id']), m]));
  const concepts = new Map(i.concepts.map((c) => [s(c['Concept id']), c]));
  const place = new Map(i.placement.map((p) => [s(p['local_id']), p]));
  const chapterRefs = new Set(i.newChapters.map((c) => s(c['chapter_ref'])));

  // ---- rows
  const rows: string[][] = [];
  const rowsOfConcept = new Map<string, { row_id: string; cls: number }[]>();
  if (micro.size !== i.idMap.length) stops.push(`the workbook has ${micro.size} proposed micro-concepts, id-map.csv ${i.idMap.length}`);
  for (const m of i.idMap) {
    const pid = s(m['Proposed id']), rid = s(m['New row id']), concept = s(m['Proposed concept']);
    const w = micro.get(pid), c = content.get(rid);
    if (!w) { stops.push(`${pid}: not a proposed micro-concept in the workbook`); continue; }
    if (!c) { stops.push(`${pid}: row ${rid} is in no chapter file's Content tab`); continue; }
    const r = c.row;
    if (s(w['Concept id']) !== concept) stops.push(`${pid}: concept ${s(w['Concept id'])} in the workbook, ${concept} in id-map.csv`);
    if (norm(w['Micro-concept']) !== norm(r['Content'])) stops.push(`${pid} (${rid}): the workbook's text differs from ${c.file}`);
    if (s(w['Type']) !== s(r['Type'])) warnings.push(`${pid} (${rid}): type ${s(w['Type'])} in the workbook, ${s(r['Type'])} in ${c.file} (chapter file used)`);
    if (s(r['Source']) !== 'Claude-added') stops.push(`${rid}: source "${s(r['Source'])}" (only Claude-added rows are expected)`);
    if (norm(r['Common misconceptions'])) stops.push(`${rid}: has misconceptions (not imported by this tool)`);
    const cls = Number(s(r['Row class']));
    if (String(cls) !== s(w['Class'])) warnings.push(`${pid} (${rid}): class ${s(w['Class'])} in the workbook, row class ${cls} in ${c.file} (row class used)`);
    const role = s(r['Chapter role']);
    const lv = s(w['Level']), core = (i.coreMap ?? CORE_MAP)[lv];
    if (core === undefined) stops.push(`${pid}: Level "${lv}" is neither ${Object.keys(i.coreMap ?? CORE_MAP).join(' nor ')} (core can't be set)`);
    const p = place.get(concept);
    let topicKey: string;
    if (/^ST[0-9]{4}$/.test(concept)) topicKey = concept;
    else if (!p) { stops.push(`${pid}: concept ${concept} is not in placement.csv`); continue; }
    else topicKey = s(p['existing_topic_id']) || s(p['topic_key']) || concept;
    const pic = s(r['Picture question possible (Y/N)']).toUpperCase();
    if (!['Y', 'N', ''].includes(pic)) stops.push(`${rid}: picture question "${pic}"`);
    rows.push([rid, pid, topicKey, String(cls), s(r['Type']), role, norm(r['Content']), norm(r['Why it matters / real-life link']), norm(r['Diagram description']),
      pic === 'Y' ? 'true' : 'false', s(r['Question use']), norm(r['Safety']), s(r['Confidence']).toLowerCase(), norm(r['Notes']), '', core === undefined ? '' : String(core)]);
    rowsOfConcept.set(concept, [...(rowsOfConcept.get(concept) ?? []), { row_id: rid, cls }]);
  }

  // ---- topics: new ones (grouped by topic_key), merges into existing topics, and the existing concepts the rows sit on
  const topics: string[][] = [];
  const exist = new Map<string, { lids: string[]; classes: Set<number> }>();
  const groups = new Map<string, Rec[]>();
  for (const [lid] of rowsOfConcept) {
    if (/^ST[0-9]{4}$/.test(lid)) continue;
    const p = place.get(lid)!;
    const key = s(p['existing_topic_id']) || s(p['topic_key']) || lid;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  for (const p of i.placement) if (!rowsOfConcept.has(s(p['local_id']))) warnings.push(`placement.csv: ${s(p['local_id'])} has no rows (ignored)`);
  for (const [key, ps] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    const lids = ps.map((p) => s(p['local_id']));
    const existing = s(ps[0]!['existing_topic_id']);
    const own = ps.find((p) => s(p['local_id']) === key) ?? ps[0]!;
    const cs = lids.map((l) => concepts.get(l));
    if (cs.some((c) => !c)) stops.push(`${key}: ${lids.filter((l) => !concepts.get(l)).join(', ')} not in the Concepts tab`);
    const conceptClasses = cs.map((c) => Number(s(c?.['Class'] ?? null))).filter((n) => n >= 1 && n <= 6);
    const rowClasses = lids.flatMap((l) => (rowsOfConcept.get(l) ?? []).map((r) => r.cls));
    const classes = [...new Set([...conceptClasses, ...rowClasses])].sort();
    if (ps.some((p) => s(p['existing_topic_id']) !== existing)) stops.push(`${key}: its local ids disagree on existing_topic_id`);
    const name = s(concepts.get(s(own['local_id']))?.['Concept name'] ?? null);
    const names = new Set(cs.map((c) => s(c?.['Concept name'] ?? null)));
    if (names.size > 1) warnings.push(`${key}: merged concepts have different names (${[...names].join(' / ')}); "${name}" used`);
    const course = [...new Set(cs.map((c) => `${s(c?.['Course chapter id'] ?? null)} ${s(c?.['Course chapter'] ?? null)}`))].join('; ');
    if (existing) {
      const e = exist.get(existing) ?? { lids: [], classes: new Set<number>() };
      e.lids.push(...lids); classes.forEach((c) => e.classes.add(c));
      exist.set(existing, e);
    } else {
      const ch = s(own['chapter_ref']);
      if (!/^SC[0-9]{2}$/.test(ch) && !chapterRefs.has(ch)) stops.push(`${key}: chapter_ref "${ch}" is neither SCnn nor in new-chapters.csv`);
      if (ps.some((p) => s(p['chapter_ref']) !== ch)) stops.push(`${key}: its local ids disagree on the chapter`);
      topics.push([key, lids.join(';'), '', name, ch, String(Math.min(...conceptClasses)), classes.join(';'),
        `Olympiad course map: ${course} (${lids.join(' + ')}; import:science-concepts, Sambit 24 Dec 2026)`]);
    }
  }
  // existing topics: rows whose concept is the topic itself, plus concepts merged into it (one line per topic)
  for (const [lid, rs] of [...rowsOfConcept].filter(([l]) => /^ST[0-9]{4}$/.test(l))) {
    const e = exist.get(lid) ?? { lids: [], classes: new Set<number>() };
    e.lids.unshift(lid); rs.forEach((r) => e.classes.add(r.cls));
    exist.set(lid, e);
  }
  for (const [id, e] of [...exist].sort(([a], [b]) => a.localeCompare(b))) topics.push([id, e.lids.join(';'), id, '', '', '', [...e.classes].sort().join(';'), '']);
  const chapters = i.newChapters.map((c) => [s(c['chapter_ref']), s(c['name']), s(c['strand_id'])]);
  const summary = { rows: rows.length, new_topics: topics.filter((t) => !t[2]).length, existing_topics: topics.filter((t) => t[2]).length, chapters: chapters.length,
    chapter_role_extension: rows.filter((r) => r[5] === 'Extension').length, chapter_role_other: rows.filter((r) => r[5] !== 'Extension').length,
    core_true: rows.filter((r) => r[15] === 'true').length, core_false: rows.filter((r) => r[15] === 'false').length };
  return { chapters, topics, rows, stops, warnings, summary };
}

export const toCsv = (head: string[], rows: string[][]) =>
  [head, ...rows].map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\n') + '\n';
