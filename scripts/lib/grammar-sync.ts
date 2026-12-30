// English (Grammar) E1 / E1b: the curriculum sync from the Grammar sheet (plan docs/plan-2026-11-28-english-grammar.md §2).
//
// E1 (r30) synced Topic map rows 2–194. E1b (r31, Sambit 28 Nov 2026) adds the Reading strand (GC42–GC48, RD-xx) and the new
// Functional English strand (GC49, FE-xx) from the rows after 194; rows 2–194 are only re-checked: any difference from the
// CMS is reported and never written (opts.recheckThroughRow). Writes go through the CMS's own audited functions:
// cms_create_strand (0055), cms_save_curriculum (chapters: created in ID order, the CMS numbers them; topics: create with a
// registry-reserved ID, rename, home class, class links) and cms_save_order (strand, chapter and topic order per class).
// Nothing is deleted; strands, chapters and topics are never removed.
import { readFileSync } from 'node:fs';
import type { Sql } from './db.ts';
import { readWorkbook, type Cell } from './xlsx.ts';

export const SHEET_REVISION = 'r31';
export const byLabel = (rev = SHEET_REVISION) => `grammar:sync ${rev}`;
export const linkSource = (rev = SHEET_REVISION) => `Grammar sheet ${rev}`;
export const NEW_LINK_EVIDENCE = 'Grammar sync (Sambit 28 Nov 2026): class tick on the Grammar sheet';
export const LAST_TOPIC_ROW = 194;   // E1's rows; from E1b on they are re-checked only
/** New strands' codes (E1b, inferred by Claude 28 Nov: the sheet names strands but gives no codes). */
export const NEW_STRAND_CODES: Record<string, string> = { Reading: 'RDG', 'Functional English': 'FEN' };
/** A sheet key that the mapping file turns into a GT ID (E1: NEW-xx; E1b: RD-xx, FE-xx). */
export const SHEET_KEY = /^(NEW|RD|FE)-\d+$/;

export interface SheetTopic {
  row: number; chapter_id: string; chapter: string; sheet_id: string; name: string; home: number; ticks: number[];
  ixl: string; ncert: string; dav: string; sub_skills: string; notes: string; strand: string;
}
const s = (c: Cell | undefined) => (c === null || c === undefined ? '' : String(c).trim());

export interface SheetChapter { row: number; chapter_id: string; strand: string; name: string; scope: string }

/** Every Topic map row (by header name), and the Chapters tab. Refuses a Reading / Functional English row in rows 2–194. */
export async function readSheetTopics(path: string): Promise<{ topics: SheetTopic[]; chapters: SheetChapter[]; sha256: string }> {
  const w = await readWorkbook(path);
  const rows = w.sheets.get('Topic map');
  if (!rows) throw new Error(`${path}: no "Topic map" tab`);
  const need = ['Chapter ID', 'Chapter', 'Topic ID', 'Topic', 'Home class', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'IXL classes', 'NCERT classes', 'DAV classes', 'Sub-skills', 'Notes', 'Strand'];
  const have = new Set(rows.flatMap((r) => Object.keys(r.values)));
  const missing = need.filter((h) => !have.has(h) && !['IXL classes', 'NCERT classes', 'DAV classes', 'Sub-skills', 'Notes'].includes(h));
  if (missing.length) throw new Error(`Topic map: missing column(s) ${missing.join(', ')}`);
  const topics: SheetTopic[] = [];
  for (const r of rows) {
    const v = (h: string) => s(r.values[h]);
    const id = v('Topic ID');
    if (!id && !v('Topic')) continue;
    if (r.row <= LAST_TOPIC_ROW && (/^(RD|FE)-/.test(id) || /^GC4[2-9]$/.test(v('Chapter ID')))) throw new Error(`Topic map row ${r.row} (${id}) is a Reading / Functional English row inside rows 2–${LAST_TOPIC_ROW}: refused`);
    const ticks = [1, 2, 3, 4, 5, 6].filter((c) => v(`C${c}`) === '✓');
    topics.push({ row: r.row, chapter_id: v('Chapter ID'), chapter: v('Chapter'), sheet_id: id, name: v('Topic'), home: Number(v('Home class')), ticks,
      ixl: v('IXL classes'), ncert: v('NCERT classes'), dav: v('DAV classes'), sub_skills: v('Sub-skills'), notes: v('Notes'), strand: v('Strand') });
  }
  const chapters: SheetChapter[] = (w.sheets.get('Chapters') ?? []).filter((r) => s(r.values['Chapter ID']))
    .map((r) => ({ row: r.row, chapter_id: s(r.values['Chapter ID']), strand: s(r.values['Strand']), name: s(r.values['Chapter']), scope: s(r.values['Scope (what belongs here)']) }));
  return { topics, chapters, sha256: w.sha256 };
}

/** docs/grammar/new-id-mapping-*.csv: topic rows old_id → new_id. */
export function readTopicMapping(path: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const line of readFileSync(path, 'utf8').split('\n').slice(1)) {
    const [kind, oldId, newId] = line.split(',');
    if (kind === 'topic' && oldId && newId) m.set(oldId, newId);
  }
  return m;
}

// ---------------------------------------------------------------- the CMS side
export interface DbLink { class: number; source: string; evidence: string | null }
export interface DbTopic { topic_id: string; chapter_id: string; class: number; name: string; status: string; topic_kind: string; links: DbLink[] }
export interface DbState {
  topics: Map<string, DbTopic>; chapters: Set<string>; order: Map<string, string[]>; reservedGT: [number, number][];
  /** E1b: chapter → strand, strand name → ID, strand order per class, chapter order per (class, strand). */
  chapterStrand?: Map<string, string>; strands?: Map<string, string>; strandOrder?: Map<number, string[]>; chapterOrder?: Map<string, string[]>;
}
export const orderKey = (cls: number, chapter: string) => `${cls}|${chapter}`;

export async function readDbState(sql: Sql): Promise<DbState> {
  const topics = await sql<DbTopic[]>`select t.topic_id, t.chapter_id, t.class, t.name, t.status, t.topic_kind,
      coalesce((select jsonb_agg(jsonb_build_object('class', c.class, 'source', c.source, 'evidence', c.evidence) order by c.class)
                  from cms.cms_topic_classes c where c.topic_id = t.topic_id), '[]') as links
    from cms.cms_topics t join cms.cms_chapters ch on ch.chapter_id = t.chapter_id where ch.subject = 'grammar'`;
  const chapters = await sql<{ chapter_id: string }[]>`select chapter_id from cms.cms_chapters where subject = 'grammar'`;
  // the sequenced core order per (class, chapter), as the CMS shows it: ordered rows first, then unordered core topics by ID
  const ord = await sql<{ class: number; chapter_id: string; ids: string[] }[]>`
    select t.class, t.chapter_id,
           array_agg(t.topic_id order by (o.position is null), o.position, t.topic_id) as ids
      from cms.cms_topics t join cms.cms_chapters ch on ch.chapter_id = t.chapter_id
      left join cms.cms_topic_order o on o.topic_id = t.topic_id and o.class = t.class and o.chapter_id = t.chapter_id
     where ch.subject = 'grammar' and t.topic_kind = 'normal'
     group by t.class, t.chapter_id`;
  const rsv = await sql<{ first_no: number; last_no: number }[]>`select first_no, last_no from cms.cms_key_reservations where kind = 'topic' and prefix = 'GT' and status = 'reserved'`;
  const chs = await sql<{ chapter_id: string; strand_id: string }[]>`select chapter_id, strand_id from cms.cms_chapters where subject = 'grammar'`;
  const strands = await sql<{ strand_id: string; name: string }[]>`select strand_id, name from cms.cms_strands where subject = 'grammar'`;
  const so = await sql<{ class: number; ids: string[] }[]>`select class, array_agg(strand_id order by position, strand_id) ids from cms.cms_strand_order where subject = 'grammar' group by class`;
  const co = await sql<{ class: number; strand_id: string; ids: string[] }[]>`select o.class, o.strand_id, array_agg(o.chapter_id order by o.position, o.chapter_id) ids
    from cms.cms_chapter_order o join cms.cms_chapters c on c.chapter_id = o.chapter_id and c.strand_id = o.strand_id where c.subject = 'grammar' group by o.class, o.strand_id`;
  return {
    topics: new Map(topics.map((t) => [t.topic_id, { ...t, class: Number(t.class), links: (t.links as unknown as DbLink[]).map((l) => ({ ...l, class: Number(l.class) })) }])),
    chapters: new Set(chapters.map((c) => c.chapter_id)),
    chapterStrand: new Map(chs.map((c) => [c.chapter_id, c.strand_id])),
    strands: new Map(strands.map((x) => [x.name, x.strand_id])),
    strandOrder: new Map(so.map((o) => [Number(o.class), o.ids])),
    chapterOrder: new Map(co.map((o) => [orderKey(Number(o.class), o.strand_id), o.ids])),
    order: new Map(ord.map((o) => [orderKey(Number(o.class), o.chapter_id), o.ids])),
    reservedGT: rsv.map((r) => [Number(r.first_no), Number(r.last_no)]),
  };
}

// ---------------------------------------------------------------- the plan (pure)
export interface TopicPlan {
  topic_id: string; sheet_id: string; row: number; action: 'create' | 'update' | 'unchanged';
  fields: Record<string, unknown>; changes: string[];
}
export interface OrderPlan { class: number; chapter_id: string; before: string[]; after: string[]; placed: string[] }
export interface StrandPlan { strand_id: string; code: string; name: string; sort: number }
export interface ChapterPlan { chapter_id: string; strand_id: string; strand: string; name: string; scope: string | null; sort: number }
/** Strand order (parent null) or chapter order within a strand, for one class. */
export interface OutlineOrder { level: 'strand' | 'chapter'; class: number; parent_id: string | null; before: string[]; after: string[] }
export interface SyncPlan {
  topics: TopicPlan[]; order: OrderPlan[]; problems: string[]; counts: Record<string, number>;
  strands: StrandPlan[]; chapters: ChapterPlan[]; outline: OutlineOrder[];
  /** rows up to opts.recheckThroughRow that differ from the CMS: reported, never written */
  recheck: { row: number; topic_id: string; changes: string[] }[];
}
export interface PlanOpts {
  revision?: string;
  /** E1b: rows up to here are re-checked only (any difference is reported and left alone) */
  recheckThroughRow?: number;
  /** E1b: chapters the sync may create (from the Chapters tab), in the sheet's strands */
  chapters?: SheetChapter[];
  /** codes for strands the sheet names but the CMS does not have yet (default NEW_STRAND_CODES; tests pass their own) */
  strandCodes?: Record<string, string>;
}

const sourceFor = (t: SheetTopic, cls: number, rev: string) => {
  const has = (v: string) => { if (!v) return false; for (const part of v.split(/[,;]\s*/)) { const m = /^(\d)(?:\s*[–-]\s*(\d))?$/.exec(part.trim()); if (m && cls >= Number(m[1]) && cls <= Number(m[2] ?? m[1])) return true; } return false; };
  const src = [has(t.ncert) ? 'NCERT' : '', has(t.dav) ? 'DAV' : '', has(t.ixl) ? 'IXL' : ''].filter(Boolean);
  return src.length ? `${linkSource(rev)}; ${src.join('; ')}` : linkSource(rev);
};

export function planSync(sheet: SheetTopic[], db: DbState, mapping: Map<string, string>, expectTopics = 193, opts: PlanOpts = {}): SyncPlan {
  const problems: string[] = [];
  const rev = opts.revision ?? SHEET_REVISION, recheckTo = opts.recheckThroughRow ?? 0;
  if (sheet.length !== expectTopics) problems.push(`the sheet has ${sheet.length} topics${recheckTo ? '' : ` in rows 2–${LAST_TOPIC_ROW}`}; expected ${expectTopics}`);
  const seen = new Set<string>();
  const plans: TopicPlan[] = [];
  const idOf = (t: SheetTopic) => (SHEET_KEY.test(t.sheet_id) ? mapping.get(t.sheet_id) ?? null : t.sheet_id);

  // E1b: new strands and chapters (only those the sheet's new rows use; created in chapter-ID order, so the CMS's own numbering gives the sheet's IDs)
  const strands: StrandPlan[] = [], chapters: ChapterPlan[] = [];
  const strandId = (name: string) => db.strands?.get(name) ?? strands.find((x) => x.name === name)?.strand_id ?? null;
  const newChapterIds = recheckTo ? [...new Set(sheet.filter((t) => t.row > recheckTo && !db.chapters.has(t.chapter_id)).map((t) => t.chapter_id))].sort() : [];
  let nextNo = Math.max(0, ...[...db.chapters].map((c) => Number(c.slice(2)))) + 1, strandSort = (db.strands?.size ?? 0) + 1;
  for (const chId of newChapterIds) {
    const c = opts.chapters?.find((x) => x.chapter_id === chId);
    if (!c) { problems.push(`chapter ${chId} is not a Grammar chapter in the CMS and not on the Chapters tab`); continue; }
    if (Number(chId.slice(2)) !== nextNo) problems.push(`chapter ${chId}: the CMS gives the next chapter the number GC${String(nextNo).padStart(2, '0')}; the sheet's new chapters must follow on with no gap`);
    nextNo = Number(chId.slice(2)) + 1;
    if (!c.name || !c.strand) problems.push(`Chapters tab row ${c.row}: ${chId} needs a name and a strand`);
    for (const t of sheet.filter((x) => x.chapter_id === chId)) if (t.strand !== c.strand) problems.push(`row ${t.row}: ${t.sheet_id} is in strand "${t.strand}", its chapter ${chId} in "${c.strand}"`);
    if (!strandId(c.strand)) {
      const code = (opts.strandCodes ?? NEW_STRAND_CODES)[c.strand];
      if (!code) problems.push(`strand "${c.strand}" (${chId}) is new and has no code in NEW_STRAND_CODES`);
      else strands.push({ strand_id: `grammar-${code}`, code, name: c.strand, sort: strandSort++ });
    }
    chapters.push({ chapter_id: chId, strand_id: strandId(c.strand) ?? '', strand: c.strand, name: c.name, scope: c.scope || null, sort: Number(chId.slice(2)) });
  }
  const recheck: SyncPlan['recheck'] = [];
  for (const t of sheet) {
    const id = idOf(t);
    if (!id) { problems.push(`row ${t.row}: ${t.sheet_id} has no GT ID in the mapping file`); continue; }
    if (seen.has(id)) problems.push(`row ${t.row}: ${id} appears twice`); seen.add(id);
    const newChapter = chapters.some((c) => c.chapter_id === t.chapter_id);
    if (!db.chapters.has(t.chapter_id) && !newChapter) problems.push(`row ${t.row}: chapter ${t.chapter_id} is not a Grammar chapter in the CMS${recheckTo ? '' : ' (new chapters are not part of Q41)'}`);
    else if (db.chapters.has(t.chapter_id) && db.chapterStrand && db.strands && t.strand && db.strands.get(t.strand) !== db.chapterStrand.get(t.chapter_id))
      problems.push(`row ${t.row}: ${t.sheet_id} is in strand "${t.strand}" on the sheet; chapter ${t.chapter_id} is in ${db.chapterStrand.get(t.chapter_id)} in the CMS`);
    if (!(t.home >= 1 && t.home <= 6)) problems.push(`row ${t.row}: home class "${t.home}"`);
    if (!t.ticks.includes(t.home)) problems.push(`row ${t.row}: ${id} is not ticked for its home class ${t.home}`);
    if (!t.name) problems.push(`row ${t.row}: no topic name`);
    const cur = db.topics.get(id);
    const desiredLinks = t.ticks.map((c) => cur?.links.find((l) => l.class === c) ?? { class: c, source: sourceFor(t, c, rev), evidence: NEW_LINK_EVIDENCE });
    if (!cur) {
      if (!SHEET_KEY.test(t.sheet_id)) { problems.push(`row ${t.row}: ${id} is not in the CMS`); continue; }
      if (t.row <= recheckTo) { problems.push(`row ${t.row}: ${id} (${t.sheet_id}) is not in the CMS; rows 2–${recheckTo} are re-checked only`); continue; }
      const n = Number(id.slice(2));
      if (!db.reservedGT.some(([a, z]) => n >= a && n <= z)) problems.push(`row ${t.row}: ${id} (${t.sheet_id}) is not in an open GT reservation; reserve first (npm run keys -- reserve --kind topic --prefix GT --count <n> --purpose "…")`);
      const flags: Record<string, string> = {}; if (t.ixl) flags.ixl = t.ixl; if (t.ncert) flags.ncert = t.ncert; if (t.dav) flags.dav = t.dav;
      plans.push({ topic_id: id, sheet_id: t.sheet_id, row: t.row, action: 'create', changes: [`create in ${t.chapter_id}, home ${t.home}, classes ${t.ticks.join(',')}`],
        fields: { topic_id: id, chapter_id: t.chapter_id, class: t.home, name: t.name, sub_skills: t.sub_skills || null, notes: t.notes || null,
          source_flags: flags, taught_in_school: !!(t.ncert || t.dav), classes: desiredLinks } });
      continue;
    }
    if (cur.status !== 'active') problems.push(`row ${t.row}: ${id} is ${cur.status} in the CMS`);
    if (cur.chapter_id !== t.chapter_id) problems.push(`row ${t.row}: ${id} is in ${cur.chapter_id} in the CMS, ${t.chapter_id} in the sheet (chapter moves are not part of Q41)`);
    const fields: Record<string, unknown> = {}; const changes: string[] = [];
    if (cur.name !== t.name) { fields.name = t.name; changes.push(`rename "${cur.name}" → "${t.name}"`); }
    if (cur.class !== t.home) { fields.class = t.home; changes.push(`home class ${cur.class} → ${t.home}`); }
    const have = cur.links.map((l) => l.class).sort(), want = [...t.ticks].sort();
    if (have.join() !== want.join()) { fields.classes = desiredLinks; changes.push(`classes ${have.join(',')} → ${want.join(',')}`); }
    if (changes.length && t.row <= recheckTo) { recheck.push({ row: t.row, topic_id: id, changes }); plans.push({ topic_id: id, sheet_id: t.sheet_id, row: t.row, action: 'unchanged', fields: {}, changes: [] }); continue; }
    plans.push({ topic_id: id, sheet_id: t.sheet_id, row: t.row, action: changes.length ? 'update' : 'unchanged', fields, changes });
  }
  for (const id of db.topics.keys()) if (!seen.has(id) && db.topics.get(id)!.status === 'active' && db.topics.get(id)!.topic_kind === 'normal')
    problems.push(`${id} is active in the CMS but not in the sheet (the sync removes no topic)`);

  // order: every new or re-homed topic goes right after the topic above it in the sheet, in its home class and chapter
  const homeOf = new Map(plans.map((p) => [p.topic_id, Number(p.fields.class ?? db.topics.get(p.topic_id)?.class)]));
  const placed = plans.filter((p) => p.action === 'create' || p.fields.class !== undefined);
  const lists = new Map<string, OrderPlan>();
  const sheetIds = sheet.map(idOf);
  for (const p of placed) {
    const cls = homeOf.get(p.topic_id)!, ch = sheet.find((t) => t.row === p.row)!.chapter_id, key = orderKey(cls, ch);
    if (!lists.has(key)) {
      const cur = (db.order.get(key) ?? []).filter((x) => x !== p.topic_id && !placed.some((q) => q.topic_id === x));
      lists.set(key, { class: cls, chapter_id: ch, before: db.order.get(key) ?? [], after: cur, placed: [] });
    }
    const l = lists.get(key)!;
    // after the nearest sheet row above it in the same chapter whose topic is already in this list; otherwise first
    let at = -1;
    for (let i = sheetIds.indexOf(p.topic_id) - 1; i >= 0; i--) {
      if (sheet[i]!.chapter_id !== ch) continue;
      const k = l.after.indexOf(sheetIds[i]!); if (k >= 0) { at = k; break; }
    }
    l.after.splice(at + 1, 0, p.topic_id);
    l.placed.push(p.topic_id);
  }
  const order = [...lists.values()].filter((l) => l.before.join() !== l.after.join());

  // E1b: a new strand / chapter goes last in each class where it has a core (home-class) topic, in sheet (chapter ID) order
  const outline: OutlineOrder[] = [];
  const coreClasses = (pred: (t: SheetTopic) => boolean) => new Set(sheet.filter(pred).map((t) => t.home));
  for (const cls of [1, 2, 3, 4, 5, 6]) {
    const add = strands.filter((x) => coreClasses((t) => chapters.some((c) => c.chapter_id === t.chapter_id && c.strand === x.name)).has(cls)).map((x) => x.strand_id);
    const before = db.strandOrder?.get(cls) ?? [];
    if (add.length) outline.push({ level: 'strand', class: cls, parent_id: null, before, after: [...before.filter((x) => !add.includes(x)), ...add] });
    for (const sid of [...new Set(chapters.map((c) => c.strand_id))]) {
      const addCh = chapters.filter((c) => c.strand_id === sid && coreClasses((t) => t.chapter_id === c.chapter_id).has(cls)).map((c) => c.chapter_id);
      const b = db.chapterOrder?.get(orderKey(cls, sid)) ?? [];
      if (addCh.length) outline.push({ level: 'chapter', class: cls, parent_id: sid, before: b, after: [...b.filter((x) => !addCh.includes(x)), ...addCh] });
    }
  }
  const counts = {
    created: plans.filter((p) => p.action === 'create').length,
    renamed: plans.filter((p) => p.fields.name !== undefined && p.action === 'update').length,
    home_class: plans.filter((p) => p.fields.class !== undefined && p.action === 'update').length,
    class_links: plans.filter((p) => p.fields.classes !== undefined && p.action === 'update').length,
    unchanged: plans.filter((p) => p.action === 'unchanged').length,
    order_lists: order.length,
    strands_created: strands.length,
    chapters_created: chapters.length,
    outline_lists: outline.length,
    recheck_differences: recheck.length,
  };
  return { topics: plans, order, problems, counts, strands, chapters, outline, recheck };
}

// ---------------------------------------------------------------- apply (one topic per unit; then the order lists)
export interface ApplyResult { topic_id: string; action: string; result: string }
const asAdmin = (sql: Sql, adminId: string) => sql`select set_config('request.jwt.claims', ${JSON.stringify({ sub: adminId, role: 'authenticated' })}, true)`;
export async function applyStrand(sql: Sql, adminId: string, x: StrandPlan, rev = SHEET_REVISION): Promise<void> {
  await asAdmin(sql, adminId);
  const [r] = await sql`select cms.cms_create_strand(${sql.json({ subject: 'grammar', code: x.code, name: x.name, sort: x.sort, reason: `strand "${x.name}" from the Grammar sheet ${rev}`, by_label: byLabel(rev) } as never)}) as r`;
  if ((r!.r as { id: string }).id !== x.strand_id) throw new Error(`created strand ${(r!.r as { id: string }).id}, expected ${x.strand_id}`);
}
export async function applyChapter(sql: Sql, adminId: string, c: ChapterPlan, rev = SHEET_REVISION): Promise<void> {
  await asAdmin(sql, adminId);
  const [r] = await sql`select cms.cms_save_curriculum(${sql.json({ kind: 'chapter', action: 'create', fields: { subject: 'grammar', strand_id: c.strand_id, name: c.name, scope: c.scope, sort: c.sort },
    reason: `${c.chapter_id} "${c.name}" (strand ${c.strand}) from the Grammar sheet ${rev}`, by_label: byLabel(rev) } as never)}) as r`;
  if ((r!.r as { id: string }).id !== c.chapter_id) throw new Error(`the CMS numbered the chapter ${(r!.r as { id: string }).id}, expected ${c.chapter_id}`);
}
export async function applyOutline(sql: Sql, adminId: string, o: OutlineOrder): Promise<void> {
  await asAdmin(sql, adminId);
  await sql`select cms.cms_save_order(${sql.json({ subject: 'grammar', class: o.class, lists: [{ level: o.level, parent_id: o.parent_id, ids: o.after }] } as never)})`;
}
export async function applyTopic(sql: Sql, adminId: string, p: TopicPlan, rev = SHEET_REVISION): Promise<ApplyResult> {
  if (p.action === 'unchanged') return { topic_id: p.topic_id, action: 'unchanged', result: 'unchanged' };
  await asAdmin(sql, adminId);
  const payload = p.action === 'create'
    ? { kind: 'topic', action: 'create', fields: p.fields, reason: `${p.sheet_id} from the Grammar sheet ${rev} (row ${p.row})`, by_label: byLabel(rev) }
    : { kind: 'topic', action: 'update', id: p.topic_id, fields: p.fields, reason: `${p.changes.join('; ')} (Grammar sheet ${rev}, row ${p.row})`, by_label: byLabel(rev) };
  const [r] = await sql`select cms.cms_save_curriculum(${sql.json(payload as never)}) as r`;
  const got = (r!.r as { id?: string }).id;
  if (p.action === 'create' && got && got !== p.topic_id) throw new Error(`created ${got}, expected ${p.topic_id}`);
  return { topic_id: p.topic_id, action: p.action, result: p.changes.join('; ') };
}
export async function applyOrder(sql: Sql, adminId: string, o: OrderPlan): Promise<void> {
  await asAdmin(sql, adminId);
  await sql`select cms.cms_save_order(${sql.json({ subject: 'grammar', class: o.class, lists: [{ level: 'topic', parent_id: o.chapter_id, ids: o.after }] } as never)})`;
}
