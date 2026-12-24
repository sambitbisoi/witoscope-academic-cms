// Science concept import (session B, Sambit 24 Dec 2026; db/migrations/0085_science_concept_import.sql): new Science topics
// ("concepts") and content rows ("micro-concepts") from three CSVs, IDs as given. Our own wording only; no book material.
//   chapters.csv  chapter_ref (NEWCH-…), name, strand_id                          new CMS chapters (the CMS numbers them SCnn)
//   topics.csv    topic_key, local_ids, existing_topic_id, name, chapter_ref, home_class, classes, notes
//                 existing_topic_id set: no topic is made; `classes` not yet linked become PROPOSED links (as import:science)
//                 existing_topic_id empty: a new topic; its ST ID comes from the frozen map (topic_key → ST####)
//   rows.csv      row_id, proposed_id, topic_key, row_class, type, chapter_role, content, why_it_matters, diagram_description,
//                 picture_question, question_use, safety, confidence, notes, misconceptions, core (true | false | empty; stored as a DRAFT tag, 0085)
// The frozen map (topic_key → topic_id, chapter_ref → chapter_id) is written by the first --check and never changes after:
// a write refuses when any of its IDs is no longer free (or no longer the next block the CMS would reserve).
// Writes: chapters, topics (+ class links) and order through cms_save_curriculum / cms_save_order as the admin; proposed links
// and content rows inserted as cms_owner (as import:science), source 'Claude-added', originality not checked; one cms_imports
// row and one cms_reviews row per inserted row. Never updates or deletes. Re-running writes nothing.
import { createHash } from 'node:crypto';
import type postgres from 'postgres';
import type { Sql } from './db.ts';
import { parseCsv } from './updates.ts';

type Tx = Sql | postgres.TransactionSql;
export const BY_LABEL = 'import:science-concepts';
export const LINK_SOURCE = 'CMS';
export const PROPOSAL_SOURCE = 'Science concept import';
export const FILES = { chapters: 'chapters.csv', topics: 'topics.csv', rows: 'rows.csv' } as const;
export const MAP_FILE = 'science-concepts-id-map.csv';
export const COLS = {
  chapters: ['chapter_ref', 'name', 'strand_id'],
  topics: ['topic_key', 'local_ids', 'existing_topic_id', 'name', 'chapter_ref', 'home_class', 'classes', 'notes'],
  rows: ['row_id', 'proposed_id', 'topic_key', 'row_class', 'type', 'chapter_role', 'content', 'why_it_matters', 'diagram_description',
    'picture_question', 'question_use', 'safety', 'confidence', 'notes', 'misconceptions', 'core'],
};
export const ROW_TYPES = ['Fact', 'Concept', 'How it works', 'Experiment', 'Scenario-Case', 'Diagram', 'Vocabulary'] as const;
export const CHAPTER_ROLES = ['Core', 'Extension', 'Preview'] as const;
export const QUESTION_USES = ['OK', 'Misconception only', 'No questions'] as const;
export const ROW_ID = /^C([1-6])-([0-9A-Z]{2,4})-([0-9]{3})$/;
const CHAPTER_REF = /^NEWCH-[0-9A-Z]+$/;

export interface ChapterIn { line: number; chapter_ref: string; name: string; strand_id: string }
export interface TopicIn { line: number; topic_key: string; local_ids: string[]; existing_topic_id: string | null; name: string; chapter_ref: string;
  home_class: number; classes: number[]; notes: string | null }
export interface RowIn { line: number; row_id: string; proposed_id: string; topic_key: string; row_class: number; type: string; chapter_role: string;
  content: string; why_it_matters: string | null; diagram_description: string | null; picture_question: boolean; question_use: string;
  safety: string | null; confidence: string | null; notes: string | null; core: boolean | null }
export interface Inputs { chapters: ChapterIn[]; topics: TopicIn[]; rows: RowIn[]; hashes: Record<string, string>; stops: string[]; warnings: string[] }
export interface Expect { chapters?: number; new_topics?: number; rows?: number }

const nul = (s: string | undefined) => (s && s.trim() !== '' ? s.trim() : null);
const classList = (s: string) => s.split(/[;,]/).map((x) => x.trim()).filter(Boolean).map(Number);

/** File-only checks (no database). Anything in `stops` means: do not import. */
export function parseInputs(t: { chapters: string; topics: string; rows: string }, expect: Expect | null = null): Inputs {
  const stops: string[] = [], warnings: string[] = [];
  const csv = { chapters: parseCsv(t.chapters), topics: parseCsv(t.topics), rows: parseCsv(t.rows) };
  for (const k of ['chapters', 'topics', 'rows'] as const) {
    const missing = COLS[k].filter((c) => !csv[k].header.includes(c));
    if (missing.length) stops.push(`${FILES[k]}: missing column(s) ${missing.join(', ')}`);
  }
  const hashes = Object.fromEntries((['chapters', 'topics', 'rows'] as const).map((k) => [FILES[k], createHash('sha256').update(t[k]).digest('hex')]));
  if (stops.length) return { chapters: [], topics: [], rows: [], hashes, stops, warnings };

  // ---- chapters.csv
  const chapters: ChapterIn[] = csv.chapters.rows.map(({ line, values: v }) => ({ line, chapter_ref: (v.chapter_ref ?? '').trim(), name: (v.name ?? '').trim(), strand_id: (v.strand_id ?? '').trim() }));
  const chapterRefs = new Set<string>();
  for (const c of chapters) {
    const at = `${FILES.chapters} line ${c.line}`;
    if (!CHAPTER_REF.test(c.chapter_ref)) stops.push(`${at}: chapter_ref "${c.chapter_ref}" is not NEWCH-…`);
    else if (chapterRefs.has(c.chapter_ref)) stops.push(`${at}: chapter_ref ${c.chapter_ref} appears twice`);
    chapterRefs.add(c.chapter_ref);
    if (!c.name) stops.push(`${at}: empty name`);
    if (!c.strand_id) stops.push(`${at}: empty strand_id`);
  }
  const chapterNames = chapters.map((c) => c.name.toLowerCase());
  if (new Set(chapterNames).size !== chapterNames.length) stops.push(`${FILES.chapters}: two new chapters have the same name`);

  // ---- topics.csv
  const topics: TopicIn[] = [];
  const keys = new Set<string>(), locals = new Set<string>(), existing = new Set<string>();
  for (const { line, values: v } of csv.topics.rows) {
    const at = `${FILES.topics} line ${line}`;
    const x: TopicIn = { line, topic_key: (v.topic_key ?? '').trim(), local_ids: (v.local_ids ?? '').split(';').map((s) => s.trim()).filter(Boolean),
      existing_topic_id: nul(v.existing_topic_id), name: (v.name ?? '').trim(), chapter_ref: (v.chapter_ref ?? '').trim(),
      home_class: Number(v.home_class), classes: classList(v.classes ?? ''), notes: nul(v.notes) };
    if (!x.topic_key) stops.push(`${at}: empty topic_key`);
    else if (keys.has(x.topic_key)) stops.push(`${at}: topic_key ${x.topic_key} appears twice`);
    keys.add(x.topic_key);
    if (!x.local_ids.length) stops.push(`${at} (${x.topic_key}): no local_ids`);
    for (const l of x.local_ids) { if (locals.has(l)) stops.push(`${at}: local id ${l} is on two topics`); locals.add(l); }
    if (x.classes.some((c) => !Number.isInteger(c) || c < 1 || c > 6)) stops.push(`${at} (${x.topic_key}): classes "${v.classes}" must be 1–6`);
    if (new Set(x.classes).size !== x.classes.length) stops.push(`${at} (${x.topic_key}): a class is listed twice`);
    if (x.existing_topic_id) {
      if (!/^ST[0-9]{4}$/.test(x.existing_topic_id)) stops.push(`${at}: existing_topic_id "${x.existing_topic_id}" is not a Science topic ID`);
      if (existing.has(x.existing_topic_id)) stops.push(`${at}: existing topic ${x.existing_topic_id} is on two lines`);
      existing.add(x.existing_topic_id);
    } else {
      if (!x.name) stops.push(`${at} (${x.topic_key}): a new topic needs a name`);
      if (!/^SC[0-9]{2}$/.test(x.chapter_ref) && !chapterRefs.has(x.chapter_ref)) stops.push(`${at} (${x.topic_key}): chapter "${x.chapter_ref}" is neither SCnn nor a chapter_ref of ${FILES.chapters}`);
      if (!(x.home_class >= 1 && x.home_class <= 6)) stops.push(`${at} (${x.topic_key}): home_class "${v.home_class}" must be 1–6`);
      if (!x.classes.includes(x.home_class)) stops.push(`${at} (${x.topic_key}): classes must include the home class ${x.home_class}`);
    }
    topics.push(x);
  }
  const newNames = topics.filter((x) => !x.existing_topic_id).map((x) => x.name.toLowerCase());
  for (const n of new Set(newNames)) if (newNames.filter((m) => m === n).length > 1) stops.push(`${FILES.topics}: two new topics are named "${n}"`);
  for (const c of chapters) if (!topics.some((x) => !x.existing_topic_id && x.chapter_ref === c.chapter_ref)) stops.push(`${FILES.chapters}: chapter ${c.chapter_ref} has no topic`);

  // ---- rows.csv
  const rows: RowIn[] = [];
  const ids = new Set<string>(), props = new Set<string>();
  const topicByKey = new Map(topics.map((x) => [x.topic_key, x]));
  for (const { line, values: v } of csv.rows.rows) {
    const at = `${FILES.rows} line ${line}`;
    const r: RowIn = { line, row_id: (v.row_id ?? '').trim(), proposed_id: (v.proposed_id ?? '').trim(), topic_key: (v.topic_key ?? '').trim(),
      row_class: Number(v.row_class), type: (v.type ?? '').trim(), chapter_role: (v.chapter_role ?? '').trim(), content: (v.content ?? '').trim(),
      why_it_matters: nul(v.why_it_matters), diagram_description: nul(v.diagram_description), picture_question: v.picture_question === 'true',
      question_use: (v.question_use ?? '').trim(), safety: nul(v.safety), confidence: nul(v.confidence), notes: nul(v.notes),
      core: v.core === 'true' ? true : v.core === 'false' ? false : null };
    if (!['true', 'false', ''].includes((v.core ?? '').trim())) stops.push(`${at} (${r.row_id}): core "${v.core}" (true / false / empty)`);
    const m = ROW_ID.exec(r.row_id);
    if (!m) stops.push(`${at}: row_id "${r.row_id}" is not C<class>-<code>-<nnn>`);
    else if (Number(m[1]) !== r.row_class) stops.push(`${at} (${r.row_id}): row_class ${v.row_class} does not match the ID's class C${m[1]}`);
    if (ids.has(r.row_id)) stops.push(`${at}: row_id ${r.row_id} appears twice`);
    ids.add(r.row_id);
    if (!r.proposed_id) stops.push(`${at} (${r.row_id}): empty proposed_id`);
    else if (props.has(r.proposed_id)) stops.push(`${at}: proposed_id ${r.proposed_id} appears twice`);
    props.add(r.proposed_id);
    if (!topicByKey.has(r.topic_key)) stops.push(`${at} (${r.row_id}): topic_key "${r.topic_key}" is not in ${FILES.topics}`);
    if (!(ROW_TYPES as readonly string[]).includes(r.type)) stops.push(`${at} (${r.row_id}): type "${r.type}" is not one of ${ROW_TYPES.join(', ')}`);
    if (!(CHAPTER_ROLES as readonly string[]).includes(r.chapter_role)) stops.push(`${at} (${r.row_id}): chapter_role "${r.chapter_role}" is not one of ${CHAPTER_ROLES.join(', ')}`);
    if (!(QUESTION_USES as readonly string[]).includes(r.question_use)) stops.push(`${at} (${r.row_id}): question_use "${r.question_use}" is not one of ${QUESTION_USES.join(', ')}`);
    if (r.confidence !== null && !['high', 'medium', 'low'].includes(r.confidence)) stops.push(`${at} (${r.row_id}): confidence "${r.confidence}"`);
    if (!['true', 'false'].includes(v.picture_question ?? '')) stops.push(`${at} (${r.row_id}): picture_question "${v.picture_question}" (true / false)`);
    if (!r.content) stops.push(`${at} (${r.row_id}): empty content`);
    if (nul(v.misconceptions)) stops.push(`${at} (${r.row_id}): misconceptions are not imported by this tool (add them in the CMS)`);
    const tp = topicByKey.get(r.topic_key);
    if (tp && !tp.existing_topic_id && !tp.classes.includes(r.row_class)) stops.push(`${at} (${r.row_id}): row class ${r.row_class} is not in ${r.topic_key}'s classes (${tp.classes.join(', ')})`);
    rows.push(r);
  }
  for (const x of topics) if (!rows.some((r) => r.topic_key === x.topic_key)) stops.push(`${FILES.topics} line ${x.line}: ${x.topic_key} has no rows`);

  if (expect) {
    const got = { chapters: chapters.length, new_topics: topics.filter((x) => !x.existing_topic_id).length, rows: rows.length };
    for (const k of Object.keys(expect) as (keyof Expect)[]) if (expect[k] !== undefined && got[k] !== expect[k]) stops.push(`count ${k}: ${got[k]} in the files, ${expect[k]} expected`);
  }
  return { chapters, topics, rows, hashes, stops, warnings };
}

// ---------------------------------------------------------------- the frozen ID map
export interface MapEntry { kind: 'topic' | 'chapter'; key: string; id: string; name: string; local_ids: string; chapter: string }
const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
export function mapToCsv(m: MapEntry[]): string {
  return 'kind,key,id,name,local_ids,chapter\n' + m.map((e) => [e.kind, e.key, e.id, e.name, e.local_ids, e.chapter].map(q).join(',')).join('\n') + '\n';
}
export function parseMap(text: string): { map: MapEntry[]; stops: string[] } {
  const c = parseCsv(text), stops: string[] = [];
  const need = ['kind', 'key', 'id', 'name', 'local_ids', 'chapter'].filter((h) => !c.header.includes(h));
  if (need.length) return { map: [], stops: [`${MAP_FILE}: missing column(s) ${need.join(', ')}`] };
  const map = c.rows.map(({ values: v }) => ({ kind: v.kind as MapEntry['kind'], key: v.key!, id: v.id!, name: v.name!, local_ids: v.local_ids!, chapter: v.chapter! }));
  for (const e of map) {
    if (e.kind === 'topic' && !/^ST[0-9]{4}$/.test(e.id)) stops.push(`${MAP_FILE}: ${e.key} → "${e.id}" is not ST####`);
    if (e.kind === 'chapter' && !/^SC[0-9]{2}$/.test(e.id)) stops.push(`${MAP_FILE}: ${e.key} → "${e.id}" is not SCnn`);
    if (!['topic', 'chapter'].includes(e.kind)) stops.push(`${MAP_FILE}: kind "${e.kind}"`);
  }
  for (const k of ['key', 'id'] as const) { const s = map.map((e) => e[k]); if (new Set(s).size !== s.length) stops.push(`${MAP_FILE}: a ${k} appears twice`); }
  return { map, stops };
}

const num = (id: string) => Number(id.slice(2));
const st = (n: number) => `ST${String(n).padStart(4, '0')}`;
const sc = (n: number) => `SC${String(n).padStart(2, '0')}`;

// ---------------------------------------------------------------- checks against the CMS (read-only)
export interface Plan {
  /** the IDs the CMS would give now (file order): new chapters, then new topics in one contiguous ST block */
  fresh: MapEntry[];
  /** the IDs this run uses: the frozen map when given, else `fresh` */
  ids: MapEntry[];
  /** 'reserve': the import reserves the block itself; 'reserved': an open reservation already holds every ID */
  topicBlock: { mode: 'reserve' | 'reserved'; first: string; last: string; count: number } | null;
  /** existing topics: links to propose (class not linked and not yet proposed) and links already there */
  proposals: { topic_id: string; class: number; role: 'lower' | 'higher'; rows: string[]; reason: string }[];
  linkedAlready: { topic_id: string; class: number; how: 'active' | 'proposed' }[];
  /** rows already in the CMS and equal to the file (a re-run): skipped */
  skippedRows: string[];
  /** topics / chapters of the map that already exist and equal the file (a re-run): skipped */
  skippedTopics: string[]; skippedChapters: string[];
  admin: string | null;
}
export interface DbCheck { stops: string[]; warnings: string[]; table: { check: string; result: string; ok: boolean }[]; plan: Plan }

export async function checkAgainstDb(tx: Tx, inp: Inputs, frozen: MapEntry[] | null): Promise<DbCheck> {
  const stops: string[] = [], warnings: string[] = [], table: DbCheck['table'] = [];
  const row = (check: string, bad: string[], okText: string) => {
    table.push({ check, result: bad.length ? bad.slice(0, 8).join('; ') + (bad.length > 8 ? ` … (+${bad.length - 8})` : '') : okText, ok: !bad.length });
    stops.push(...bad.map((b) => `${check}: ${b}`));
  };
  const cfg = new Map((await tx`select key, value #>> '{}' as v from cms.cms_config where key in ('curriculum_owner', 'admin_user_id')`).map((r) => [r.key as string, r.v as string]));
  row('the CMS owns the curriculum (curriculum_owner = cms)', cfg.get('curriculum_owner') === 'cms' ? [] : [`curriculum_owner is "${cfg.get('curriculum_owner') ?? 'not set'}"`], 'cms');
  const admin = cfg.get('admin_user_id') ?? null;
  row('admin user is set', admin ? [] : ['cms_config.admin_user_id is not set'], 'set');

  // ---- strands and chapters
  const strands = new Set((await tx`select strand_id from cms.cms_strands where subject = 'science'`).map((r) => r.strand_id as string));
  row('new chapters: strand is a Science strand', inp.chapters.filter((c) => !strands.has(c.strand_id)).map((c) => `${c.chapter_ref}: ${c.strand_id}`), `${inp.chapters.length} ok`);
  const chapters = new Map((await tx`select chapter_id, name, subject, status, strand_id from cms.cms_chapters`).map((c) => [c.chapter_id as string, c]));
  const usedChapters = [...new Set(inp.topics.filter((x) => !x.existing_topic_id && /^SC/.test(x.chapter_ref)).map((x) => x.chapter_ref))];
  row('chapters used exist, are Science and active', usedChapters.flatMap((c) => { const ch = chapters.get(c);
    return !ch ? [`${c} does not exist`] : ch.subject !== 'science' ? [`${c} is ${ch.subject}`] : ch.status !== 'active' ? [`${c} is retired`] : []; }), `${usedChapters.length} ok`);

  // ---- topics
  const topics = new Map((await tx`select t.topic_id, t.name, t.class, t.status, t.chapter_id, c.subject from cms.cms_topics t join cms.cms_chapters c using (chapter_id)`).map((t) => [t.topic_id as string, t]));
  const ex = inp.topics.filter((x) => x.existing_topic_id);
  row('existing topics exist, are Science and active', ex.flatMap((x) => { const t = topics.get(x.existing_topic_id!);
    return !t ? [`${x.existing_topic_id} does not exist`] : t.subject !== 'science' ? [`${x.existing_topic_id} is ${t.subject}`] : t.status !== 'active' ? [`${x.existing_topic_id} is retired`] : []; }), `${ex.length} ok`);

  // ---- the IDs the CMS would give now
  const newTopics = inp.topics.filter((x) => !x.existing_topic_id);
  const scMax = Math.max(0, ...[...chapters.keys()].filter((c) => /^SC[0-9]{2}$/.test(c)).map(num));
  const stMax = Math.max(0, ...[...topics.keys()].filter((t) => /^ST[0-9]{4}$/.test(t)).map(num));
  const resv = await tx`select reservation_id, first_no, last_no, status, purpose from cms.cms_key_reservations where kind = 'topic' and prefix = 'ST'`;
  const resvMax = Math.max(0, ...resv.map((r) => Number(r.last_no)));
  const chapterOf = (x: TopicIn, idsOf: Map<string, string>) => (/^SC/.test(x.chapter_ref) ? x.chapter_ref : idsOf.get(x.chapter_ref) ?? x.chapter_ref);
  const fresh: MapEntry[] = [];
  const freshChapter = new Map(inp.chapters.map((c, i) => [c.chapter_ref, sc(scMax + 1 + i)]));
  for (const c of inp.chapters) fresh.push({ kind: 'chapter', key: c.chapter_ref, id: freshChapter.get(c.chapter_ref)!, name: c.name, local_ids: '', chapter: c.strand_id });
  const firstFree = Math.max(stMax, resvMax) + 1;
  newTopics.forEach((x, i) => fresh.push({ kind: 'topic', key: x.topic_key, id: st(firstFree + i), name: x.name, local_ids: x.local_ids.join(';'), chapter: chapterOf(x, freshChapter) }));
  if (scMax + inp.chapters.length > 99) stops.push('no chapter numbers left (SC99)');

  // ---- the frozen map: same keys as the file, every ID still free (or held for us)
  let ids = fresh, topicBlock: Plan['topicBlock'] = null;
  const skippedTopics: string[] = [], skippedChapters: string[] = [];
  if (frozen) {
    const want = new Set([...inp.chapters.map((c) => `chapter|${c.chapter_ref}`), ...newTopics.map((x) => `topic|${x.topic_key}`)]);
    const have = new Set(frozen.map((e) => `${e.kind}|${e.key}`));
    row('frozen map has exactly the file\'s new chapters and topics', [...[...want].filter((k) => !have.has(k)).map((k) => `${k} missing from the map`),
      ...[...have].filter((k) => !want.has(k)).map((k) => `${k} in the map, not in the files`)], `${frozen.length} entries`);
    const fileOrder = [...inp.chapters.map((c) => `chapter|${c.chapter_ref}`), ...newTopics.map((x) => `topic|${x.topic_key}`)];
    ids = fileOrder.map((k) => frozen.find((e) => `${e.kind}|${e.key}` === k)).filter((e): e is MapEntry => !!e);
    const nameOf = new Map([...inp.chapters.map((c) => [`chapter|${c.chapter_ref}`, c.name] as const), ...newTopics.map((x) => [`topic|${x.topic_key}`, x.name] as const)]);
    row('frozen map names equal the files', ids.filter((e) => nameOf.get(`${e.kind}|${e.key}`) !== e.name).map((e) => `${e.key}: map "${e.name}", file "${nameOf.get(`${e.kind}|${e.key}`)}"`), 'equal');
    // already there (a re-run): the same name and chapter → skipped; anything else at that ID is a clash
    const clash: string[] = [];
    for (const e of ids) {
      if (e.kind === 'chapter') {
        const c = chapters.get(e.id);
        if (c) { if (String(c.name) === e.name && c.subject === 'science') skippedChapters.push(e.id); else clash.push(`${e.id} is already "${c.name}"`); }
      } else {
        const t = topics.get(e.id);
        if (t) { if (String(t.name) === e.name && String(t.chapter_id) === e.chapter) skippedTopics.push(e.id); else clash.push(`${e.id} is already "${t.name}" (${t.chapter_id})`); }
      }
    }
    row('frozen IDs are free (or already this import\'s)', clash, `${ids.length - skippedTopics.length - skippedChapters.length} free, ${skippedTopics.length + skippedChapters.length} already imported`);
    // chapters: the CMS numbers them max + 1, so the frozen ones must be next
    const toMake = ids.filter((e) => e.kind === 'chapter' && !skippedChapters.includes(e.id));
    row('frozen chapter IDs are the next the CMS will give', toMake.map((e, i) => (num(e.id) === scMax + 1 + i ? null : `${e.key} → ${e.id}, the CMS would give ${sc(scMax + 1 + i)}`)).filter((x): x is string => !!x), 'next in line');
    // topics: either one open reservation holds all, or they are the next free block (the import reserves it)
    const tIds = ids.filter((e) => e.kind === 'topic' && !skippedTopics.includes(e.id)).map((e) => num(e.id));
    if (tIds.length) {
      const contiguous = tIds.every((n, i) => i === 0 || n === tIds[i - 1]! + 1);
      const held = resv.find((r) => r.status === 'reserved' && tIds.every((n) => n >= Number(r.first_no) && n <= Number(r.last_no)));
      if (held) topicBlock = { mode: 'reserved', first: st(tIds[0]!), last: st(tIds[tIds.length - 1]!), count: tIds.length };
      else if (contiguous && tIds[0] === firstFree) topicBlock = { mode: 'reserve', first: st(tIds[0]!), last: st(tIds[tIds.length - 1]!), count: tIds.length };
      row('frozen topic IDs can be taken', topicBlock ? [] : [`${st(tIds[0]!)}…${st(tIds[tIds.length - 1]!)} are neither held by an open ST reservation nor the next free block (it starts at ${st(firstFree)}): the IDs clash`],
        topicBlock ? (topicBlock.mode === 'reserved' ? `held by an open reservation` : `next free block, reserved by the import`) : '');
      if (tIds.length > 100) stops.push('more than 100 new topics (cms_reserve_keys takes 100 at a time)');
    }
  } else if (newTopics.length) {
    topicBlock = { mode: 'reserve', first: st(firstFree), last: st(firstFree + newTopics.length - 1), count: newTopics.length };
  }
  const idOf = new Map(ids.map((e) => [`${e.kind}|${e.key}`, e.id]));
  // a Science chapter with the same name is a clash, unless it is this import's own (a re-run with the frozen map)
  row('chapter names are new', inp.chapters.flatMap((c) => [...chapters.values()]
    .filter((x) => x.subject === 'science' && String(x.name).toLowerCase() === c.name.toLowerCase() && !(frozen && skippedChapters.includes(x.chapter_id) && idOf.get(`chapter|${c.chapter_ref}`) === x.chapter_id))
    .map((x) => `${c.chapter_ref} "${c.name}" = ${x.chapter_id}`)), 'no other Science chapter has these names');
  const nameClash = newTopics.flatMap((x) => { const id = idOf.get(`topic|${x.topic_key}`);
    return [...topics.values()].filter((t) => t.subject === 'science' && t.status === 'active' && t.topic_id !== id && String(t.name).toLowerCase() === x.name.toLowerCase())
      .map((t) => `${x.topic_key} "${x.name}" = ${t.topic_id}`); });
  if (nameClash.length) warnings.push(`new topics named like an existing Science topic: ${nameClash.join('; ')}`);

  // ---- rows
  const rowIds = inp.rows.map((r) => r.row_id);
  const exRows = new Map((await tx`select row_id, topic_id, row_class, type, chapter_role, content, source, core from cms.cms_content_rows where row_id = any(${rowIds})`).map((r) => [r.row_id as string, r]));
  const topicIdOfKey = (k: string) => { const x = inp.topics.find((t) => t.topic_key === k)!; return x.existing_topic_id ?? idOf.get(`topic|${k}`) ?? null; };
  const skippedRows: string[] = [], rowClash: string[] = [];
  for (const r of inp.rows) {
    const e = exRows.get(r.row_id);
    if (!e) continue;
    if (e.topic_id === topicIdOfKey(r.topic_key) && Number(e.row_class) === r.row_class && e.type === r.type && e.chapter_role === r.chapter_role && e.content === r.content && (e.core ?? null) === r.core) skippedRows.push(r.row_id);
    else rowClash.push(`${r.row_id} already exists (${e.topic_id}, "${String(e.content).slice(0, 40)}…")`);
  }
  row('row IDs are free (or already this import\'s, equal)', rowClash, `${inp.rows.length - skippedRows.length} free, ${skippedRows.length} already imported`);
  const prefixes = [...new Set(inp.rows.map((r) => r.row_id.replace(/[0-9]{3}$/, '')))];
  const pmax = new Map((await tx`select p, max(substring(row_id from '([0-9]{3})$')::int) as m from (select row_id, regexp_replace(row_id, '[0-9]{3}$', '') as p from cms.cms_content_rows) x
    where p = any(${prefixes}) group by p`).map((r) => [r.p as string, Number(r.m)]));
  row('each row ID\'s code is used by CMS rows of that class (or is CMS)', prefixes.filter((p) => !pmax.has(p) && !/-CMS-$/.test(p)).map((p) => `${p}… has no rows in the CMS`), `${prefixes.length} prefixes`);
  const low = inp.rows.filter((r) => !skippedRows.includes(r.row_id) && !exRows.has(r.row_id) && Number(r.row_id.slice(-3)) <= (pmax.get(r.row_id.replace(/[0-9]{3}$/, '')) ?? 0))
    .map((r) => `${r.row_id} (highest used ${r.row_id.replace(/[0-9]{3}$/, '')}${String(pmax.get(r.row_id.replace(/[0-9]{3}$/, ''))).padStart(3, '0')})`);
  row('row numbers are above the highest ever used for their prefix', low, 'all above');
  const gaps = prefixes.flatMap((p) => { const ns = inp.rows.filter((r) => r.row_id.startsWith(p)).map((r) => Number(r.row_id.slice(-3))).sort((a, b) => a - b);
    const from = (pmax.get(p) ?? 0) + 1; return ns.some((n, i) => n !== from + i) && !ns.every((n) => n <= (pmax.get(p) ?? 0)) ? [`${p}: ${ns.join(',')} after ${pmax.get(p) ?? 0}`] : []; });
  if (gaps.length) warnings.push(`row numbers leave gaps after the highest used (allowed; numbers are never reused): ${gaps.join('; ')}`);

  // ---- class links of EXISTING topics: a row class or a listed class without a link → proposed (never active)
  const exIds = ex.map((x) => x.existing_topic_id!);
  const links = new Set((await tx`select topic_id, class from cms.cms_topic_classes where topic_id = any(${exIds})`).map((l) => `${l.topic_id}|${l.class}`));
  const props = new Set((await tx`select topic_id, class from cms.cms_topic_class_proposals where topic_id = any(${exIds})`).map((l) => `${l.topic_id}|${l.class}`));
  const proposals: Plan['proposals'] = [], linkedAlready: Plan['linkedAlready'] = [];
  for (const x of ex) {
    const t = topics.get(x.existing_topic_id!);
    if (!t) continue;
    const rs = inp.rows.filter((r) => r.topic_key === x.topic_key);
    const want = [...new Set([...x.classes, ...rs.map((r) => r.row_class)])].filter((c) => c !== Number(t.class)).sort();
    for (const c of want) {
      const k = `${t.topic_id}|${c}`;
      if (links.has(k)) { linkedAlready.push({ topic_id: t.topic_id, class: c, how: 'active' }); continue; }
      if (props.has(k)) { linkedAlready.push({ topic_id: t.topic_id, class: c, how: 'proposed' }); continue; }
      const these = rs.filter((r) => r.row_class === c).map((r) => r.row_id);
      proposals.push({ topic_id: t.topic_id, class: c, role: Number(t.class) < c ? 'lower' : 'higher', rows: these,
        reason: x.classes.includes(c) ? `listed for ${x.local_ids.join(', ')}` : `content rows of class ${c}` });
    }
  }
  return { stops, warnings, table, plan: { fresh, ids, topicBlock, proposals, linkedAlready, skippedRows, skippedTopics, skippedChapters, admin } };
}

// ---------------------------------------------------------------- the write (inside the caller's transaction)
export interface ImportResult {
  inserted: { chapters: number; topics: number; topic_links: number; proposals: number; rows: number; reviews: number; imports: number; reservations: number; order_lists: number };
  skipped: { chapters: number; topics: number; rows: number }; importId: number | null; rowMap: { proposed_id: string; row_id: string; topic_id: string }[];
}
const asAdmin = (tx: Tx, admin: string) => tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: admin, role: 'authenticated' })}, true)`;
const EDITABLE = ['row_class', 'type', 'chapter_role', 'content', 'why_it_matters', 'diagram_description', 'question_use', 'safety', 'also_in_rows', 'notes', 'picture_question', 'confidence', 'misconceptions'];

export async function writeImport(tx: Tx, inp: Inputs, plan: Plan, o: { dryRun: boolean; gitCommit: string | null; reason: string }): Promise<ImportResult> {
  if (!plan.admin) throw new Error('no admin user');
  const idOf = new Map(plan.ids.map((e) => [`${e.kind}|${e.key}`, e.id]));
  const newChapters = inp.chapters.filter((c) => !plan.skippedChapters.includes(idOf.get(`chapter|${c.chapter_ref}`)!));
  const newTopics = inp.topics.filter((x) => !x.existing_topic_id && !plan.skippedTopics.includes(idOf.get(`topic|${x.topic_key}`)!));
  const topicIdOf = (k: string) => { const x = inp.topics.find((t) => t.topic_key === k)!; return x.existing_topic_id ?? idOf.get(`topic|${k}`)!; };
  const chapterIdOf = (x: TopicIn) => (/^SC/.test(x.chapter_ref) ? x.chapter_ref : idOf.get(`chapter|${x.chapter_ref}`)!);
  const newRows = inp.rows.filter((r) => !plan.skippedRows.includes(r.row_id));
  const result: ImportResult = { inserted: { chapters: 0, topics: 0, topic_links: 0, proposals: 0, rows: 0, reviews: 0, imports: 0, reservations: 0, order_lists: 0 },
    skipped: { chapters: plan.skippedChapters.length, topics: plan.skippedTopics.length, rows: plan.skippedRows.length }, importId: null,
    rowMap: inp.rows.map((r) => ({ proposed_id: r.proposed_id, row_id: r.row_id, topic_id: topicIdOf(r.topic_key) })) };
  if (!newChapters.length && !newTopics.length && !newRows.length && !plan.proposals.length) return result;   // a re-run

  const reviewsBefore = Number((await tx`select coalesce(max(review_id), 0)::bigint m from cms.cms_reviews`)[0]!.m);
  const fileHash = createHash('sha256').update(Object.values(inp.hashes).join('')).digest('hex');
  const counts = { chapters: newChapters.length, topics: newTopics.length, rows: newRows.length, proposals: plan.proposals.length, skipped: result.skipped, files: inp.hashes };
  const [imp] = await tx`insert into cms.cms_imports (kind, file_path, git_commit, file_hash, options, finished_at, result, counts)
    values ('science_concepts', ${`${FILES.chapters} + ${FILES.topics} + ${FILES.rows}`}, ${o.gitCommit}, ${fileHash},
            ${tx.json({ dry_run: o.dryRun, what: o.reason } as never)}, now(), 'ok', ${tx.json(counts as never)}) returning import_id`;
  const importId = Number(imp!.import_id);
  result.importId = importId; result.inserted.imports = 1;
  await asAdmin(tx, plan.admin);

  // 1. topic IDs: reserve the block (or use the open reservation that holds it)
  if (newTopics.length && plan.topicBlock?.mode === 'reserve') {
    const [r] = await tx`select cms.cms_reserve_keys(${tx.json({ kind: 'topic', prefix: 'ST', count: newTopics.length, purpose: `${BY_LABEL}: ${o.reason}`, by: BY_LABEL } as never)}) as r`;
    const got = r!.r as { first: string; last: string };
    const want = newTopics.map((x) => idOf.get(`topic|${x.topic_key}`)!);
    if (got.first !== want[0] || got.last !== want[want.length - 1]) throw new Error(`topic IDs clash: the CMS reserved ${got.first}–${got.last}, the map has ${want[0]}–${want[want.length - 1]}`);
    result.inserted.reservations = 1;
  }
  // 2. chapters (the CMS numbers them; must be the frozen IDs)
  for (const c of newChapters) {
    const [r] = await tx`select cms.cms_save_curriculum(${tx.json({ kind: 'chapter', action: 'create', fields: { subject: 'science', strand_id: c.strand_id, name: c.name },
      reason: `${c.chapter_ref} "${c.name}": ${o.reason}`, by_label: BY_LABEL } as never)}) as r`;
    const got = (r!.r as { id: string }).id, want = idOf.get(`chapter|${c.chapter_ref}`)!;
    if (got !== want) throw new Error(`chapter IDs clash: the CMS numbered ${c.chapter_ref} ${got}, the map has ${want}`);
    result.inserted.chapters += 1;
  }
  // 3. topics with their class links (active, source CMS: new topics are made deliberately, as on the topic screen)
  for (const x of newTopics) {
    const id = idOf.get(`topic|${x.topic_key}`)!;
    const classes = x.classes.map((c) => ({ class: c, source: LINK_SOURCE, evidence: `${BY_LABEL}: ${c === x.home_class ? 'home class' : 'class of ' + x.local_ids.join(', ')}` }));
    const [r] = await tx`select cms.cms_save_curriculum(${tx.json({ kind: 'topic', action: 'create', fields: { topic_id: id, chapter_id: chapterIdOf(x), class: x.home_class, name: x.name,
      notes: x.notes ?? '', classes }, reason: `${x.local_ids.join(' + ')}: ${o.reason}`, by_label: BY_LABEL } as never)}) as r`;
    if ((r!.r as { id: string }).id !== id) throw new Error(`topic IDs clash: created ${(r!.r as { id: string }).id}, the map has ${id}`);
    result.inserted.topics += 1; result.inserted.topic_links += classes.length;
  }
  // 4. order: new chapters at the end of their strand, new topics at the end of their chapter, in each home class
  const chapterLists = new Map<string, { cls: number; strand: string; ids: string[] }>();
  for (const x of newTopics) {
    const ch = chapterIdOf(x), c = newChapters.find((n) => idOf.get(`chapter|${n.chapter_ref}`) === ch);
    if (!c) continue;
    const k = `${x.home_class}|${c.strand_id}`;
    const l = chapterLists.get(k) ?? { cls: x.home_class, strand: c.strand_id, ids: [] };
    if (!l.ids.includes(ch)) l.ids.push(ch);
    chapterLists.set(k, l);
  }
  for (const l of chapterLists.values()) {
    const old = (await tx`select o.chapter_id from cms.cms_chapter_order o join cms.cms_chapters c on c.chapter_id = o.chapter_id and c.strand_id = o.strand_id
                            where o.class = ${l.cls} and o.strand_id = ${l.strand} order by o.position, o.chapter_id`).map((r) => r.chapter_id as string);
    await tx`select cms.cms_save_order(${tx.json({ subject: 'science', class: l.cls, lists: [{ level: 'chapter', parent_id: l.strand, ids: [...old, ...l.ids.filter((i) => !old.includes(i))] }] } as never)})`;
    result.inserted.order_lists += 1;
  }
  const topicLists = new Map<string, { cls: number; chapter: string; ids: string[] }>();
  for (const x of newTopics) {
    const k = `${x.home_class}|${chapterIdOf(x)}`;
    const l = topicLists.get(k) ?? { cls: x.home_class, chapter: chapterIdOf(x), ids: [] };
    l.ids.push(idOf.get(`topic|${x.topic_key}`)!);
    topicLists.set(k, l);
  }
  for (const l of topicLists.values()) {
    const old = (await tx`select o.topic_id from cms.cms_topic_order o join cms.cms_topics t on t.topic_id = o.topic_id and t.chapter_id = o.chapter_id
                            where o.class = ${l.cls} and o.chapter_id = ${l.chapter} and t.class = ${l.cls} order by o.position, o.topic_id`).map((r) => r.topic_id as string);
    await tx`select cms.cms_save_order(${tx.json({ subject: 'science', class: l.cls, lists: [{ level: 'topic', parent_id: l.chapter, ids: [...old, ...l.ids.filter((i) => !old.includes(i))] }] } as never)})`;
    result.inserted.order_lists += 1;
  }
  // 5. PROPOSED links on existing topics (as import:science: never active from an import)
  for (const p of plan.proposals) {
    const evidence = `${p.reason}${p.rows.length ? ` (${p.rows.slice(0, 3).join(', ')}${p.rows.length > 3 ? ', …' : ''})` : ''}`;
    await tx`insert into cms.cms_topic_class_proposals (topic_id, class, source, evidence, suggested_role, import_id) values (${p.topic_id}, ${p.class}, ${PROPOSAL_SOURCE}, ${evidence}, ${p.role}, ${importId})`;
    await tx`insert into cms.cms_reviews (target, target_table, target_id, action, field_diff, by_label, import_id, reason)
      values ('catalogue', 'cms_topic_class_proposals', ${`${p.topic_id} · class ${p.class}`}, 'create', ${tx.json({ status: { before: null, after: 'proposed' }, role: p.role } as never)}, ${BY_LABEL}, ${importId}, ${o.reason})`;
    result.inserted.proposals += 1;
  }
  // 6. content rows, in file order (as cms_owner; same fields as "+ Add content row", source Claude-added, originality not checked)
  for (const r of newRows) {
    const topic = topicIdOf(r.topic_key);
    const prefix = r.row_id.replace(/[0-9]{3}$/, '');
    const [ins] = await tx`
      insert into cms.cms_content_rows (row_id, topic_id, chapter_id, row_class, type, chapter_role, content, why_it_matters, misconceptions, diagram_description,
          picture_question, question_use, safety, source, confidence, notes, master_file, book, book_chapter_no, book_chapter_title, sort, in_master, content_hash,
          also_in_rows, cms_edited_at, import_id, core, core_status)
      select ${r.row_id}, t.topic_id, t.chapter_id, ${r.row_class}, ${r.type}, ${r.chapter_role}, ${r.content}, ${r.why_it_matters}, null, ${r.diagram_description},
             ${r.picture_question}, ${r.question_use}, ${r.safety}, 'Claude-added', ${r.confidence}, ${r.notes}, null, s.book, s.book_chapter_no, s.book_chapter_title,
             (select coalesce(max(sort), 0) + 1 from cms.cms_content_rows), true, 'pending', '{}', now(), ${importId}, ${r.core}, ${r.core === null ? null : 'draft'}
        from cms.cms_topics t
        left join lateral (select c.book, c.book_chapter_no, c.book_chapter_title from cms.cms_content_rows c
                            where c.row_id like ${prefix + '%'} and ${!/-CMS-$/.test(prefix)} order by c.row_id desc limit 1) s on true
       where t.topic_id = ${topic}
      returning row_id`;
    if (!ins) throw new Error(`row ${r.row_id}: topic ${topic} not found`);
    const [a] = await tx`update cms.cms_content_rows c set content_hash = encode(sha256(convert_to(x.a::text, 'UTF8')), 'hex')
      from (select jsonb_object_agg(e.key, e.value) as a from cms.cms_content_rows r, jsonb_each(to_jsonb(r)) e where r.row_id = ${r.row_id} and e.key = any(${EDITABLE})) x
      where c.row_id = ${r.row_id} returning x.a`;
    const diff = Object.fromEntries(Object.entries(a!.a as Record<string, unknown>).filter(([, v]) => v !== null && !(Array.isArray(v) && !v.length)).map(([k, v]) => [k, { before: null, after: v }]));
    await tx`insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_label, import_id)
      values ('catalogue', 'cms_content_rows', ${r.row_id}, 'create', ${o.reason},
              ${tx.json({ ...diff, topic_id: { before: null, after: topic }, ...(r.core === null ? {} : { core: { before: null, after: r.core }, core_status: { before: null, after: 'draft' } }), proposed_id: r.proposed_id, source: 'Claude-added', originality: 'not checked (sweep later)' } as never)}, ${BY_LABEL}, ${importId})`;
    result.inserted.rows += 1;
  }
  // what this import created, on its cms_imports row (scripts/sql/rollback-science-concepts-import.sql reads it)
  await tx`update cms.cms_imports set counts = counts || ${tx.json({ created: { chapters: newChapters.map((c) => idOf.get(`chapter|${c.chapter_ref}`)!),
    topics: newTopics.map((x) => idOf.get(`topic|${x.topic_key}`)!), rows: newRows.map((r) => r.row_id),
    proposals: plan.proposals.map((p) => `${p.topic_id}|${p.class}`) } } as never)} where import_id = ${importId}`;
  // audit rows written by the CMS functions carry by_label = this import (cms_save_order's say 'Sambit'); ours also carry import_id
  result.inserted.reviews = Number((await tx`select count(*)::int n from cms.cms_reviews where review_id > ${reviewsBefore}`)[0]!.n);
  return result;
}
