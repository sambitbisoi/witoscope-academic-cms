// Micro-concepts, build step 3 (Sambit, 16 Dec 2026): the add-only import of a micro-concept set (first: the Fractions pilot).
// Three CSVs from ~/WitoScope/ContentResearch/Math/micro-concepts/ (our own wording; no book material):
//   micro_concepts.csv    local_ref, concept_id, concept_name, name, statement, type, failure_description, origin, status, notes
//   question_links.csv    cms_id, local_ref, role, confidence, source, is_sample, note
//   catalogue_links.csv   misconception_id, local_ref (the dominant micro-concept), questions, kind, other_micro_concepts ("F02.0:1; F05.3:2")
// Inserts only into cms_micro_concepts (IDs from cms_mint_micro_concept, in file order), cms_question_micro_concepts and
// cms_micro_concept_misconceptions, plus one cms_imports row and one cms_reviews 'create' row per inserted row. Never updates or
// deletes. Idempotent: a local_ref / link already in the CMS is skipped (and must match the file, else the run stops).
import { createHash } from 'node:crypto';
import type postgres from 'postgres';
import type { Sql } from './db.ts';
import { parseCsv } from './updates.ts';

type Tx = Sql | postgres.TransactionSql;
export const MICRO_TYPES = ['base_skill', 'misconception', 'hidden_rule', 'question_pattern', 'shortcut', 'slip', 'rule', 'exception', 'usage'] as const;
/** 0086: English (subject grammar) adds the types rule / exception / usage, the role "additional" and confidence "low".
 *  English rule: a question has exactly 1 primary, at most 1 secondary, any number of additional (the database checks it too). */
export type Subject = 'math' | 'grammar';
export const SUBJECTS: Subject[] = ['math', 'grammar'];
const QUESTION_ID: Record<Subject, RegExp> = { math: /^MQ[0-9]{6}$/, grammar: /^GQ[0-9]{6}$/ };
const SUBJECT_TYPES: Record<Subject, readonly string[]> = {
  math: ['base_skill', 'misconception', 'hidden_rule', 'question_pattern', 'shortcut', 'slip'],
  grammar: ['base_skill', 'misconception', 'rule', 'exception', 'usage'],
};
const SUBJECT_ROLES: Record<Subject, readonly string[]> = { math: ['primary', 'secondary'], grammar: ['primary', 'secondary', 'additional'] };
const SUBJECT_CONFIDENCE: Record<Subject, readonly string[]> = { math: ['high', 'medium'], grammar: ['high', 'medium', 'low'] };
const SUBJECT_NAME: Record<Subject, string> = { math: 'Math', grammar: 'English' };
export const BY_LABEL = 'import:micro-concepts';
export const FILES = { micro: 'micro_concepts.csv', links: 'question_links.csv', catalogue: 'catalogue_links.csv' } as const;
const COLS = {
  micro: ['local_ref', 'concept_id', 'concept_name', 'name', 'statement', 'type', 'failure_description', 'origin', 'status', 'notes'],
  links: ['cms_id', 'local_ref', 'role', 'confidence', 'source', 'is_sample', 'note'],
  catalogue: ['misconception_id', 'local_ref', 'questions', 'kind', 'other_micro_concepts'],
};

/** What Sambit's brief says the Fractions pilot holds (16 Dec 2026). A different count stops the run. */
export interface Expect { micro: number; base: number; failure: number; concepts: number; links: number; primary: number; secondary: number; catalogue: number }
export const PILOT_EXPECT: Expect = { micro: 201, base: 41, failure: 160, concepts: 41, links: 507, primary: 397, secondary: 110, catalogue: 23 };

export interface MicroRow { line: number; local_ref: string; concept_id: string; concept_name: string; name: string; statement: string; type: string;
  failure_description: string | null; origin: string | null; status: string; notes: string | null }
export interface LinkRow { line: number; question_id: string; local_ref: string; role: 'primary' | 'secondary' | 'additional'; confidence: 'high' | 'medium' | 'low' | null;
  source: 'ai' | 'manual'; is_sample: boolean; note: string | null }
export interface CatLink { line: number; misconception_id: string; local_ref: string; kind: 'dominant' | 'other' }
export interface Inputs { micro: MicroRow[]; links: LinkRow[]; catLinks: CatLink[]; catalogueRows: number; columns: Record<keyof typeof FILES, string[]>;
  hashes: Record<string, string>; stops: string[]; warnings: string[]; subject: Subject }

const nul = (s: string | undefined) => (s && s.trim() !== '' ? s.trim() : null);

/** File-only checks (no database). Anything in `stops` means: do not import. */
export function parseInputs(t: { micro: string; links: string; catalogue: string }, expect: Expect | null = PILOT_EXPECT, subject: Subject = 'math'): Inputs {
  const stops: string[] = [], warnings: string[] = [];
  const csv = { micro: parseCsv(t.micro), links: parseCsv(t.links), catalogue: parseCsv(t.catalogue) };
  for (const k of ['micro', 'links', 'catalogue'] as const) {
    const missing = COLS[k].filter((c) => !csv[k].header.includes(c));
    if (missing.length) stops.push(`${FILES[k]}: missing column(s) ${missing.join(', ')}`);
  }
  const hashes = Object.fromEntries((['micro', 'links', 'catalogue'] as const).map((k) => [FILES[k], createHash('sha256').update(t[k]).digest('hex')]));
  const columns = { micro: csv.micro.header, links: csv.links.header, catalogue: csv.catalogue.header };
  if (stops.length) return { micro: [], links: [], catLinks: [], catalogueRows: 0, columns, hashes, stops, warnings, subject };

  // ---- micro_concepts.csv
  const micro: MicroRow[] = csv.micro.rows.map(({ line, values: v }) => ({ line, local_ref: v.local_ref!, concept_id: v.concept_id!, concept_name: v.concept_name!,
    name: v.name!, statement: v.statement!, type: v.type!, failure_description: nul(v.failure_description), origin: nul(v.origin), status: v.status!, notes: nul(v.notes) }));
  const refs = new Map<string, MicroRow>();
  const conceptName = new Map<string, string>();
  for (const r of micro) {
    const at = `${FILES.micro} line ${r.line}`;
    if (!r.local_ref) stops.push(`${at}: empty local_ref`);
    else if (refs.has(r.local_ref)) stops.push(`${at}: local_ref ${r.local_ref} appears twice`);
    else refs.set(r.local_ref, r);
    if (!r.concept_id) stops.push(`${at}: empty concept_id`);
    if (!r.name) stops.push(`${at} (${r.local_ref}): empty name`);
    if (!r.statement) stops.push(`${at} (${r.local_ref}): empty statement`);
    if (!SUBJECT_TYPES[subject].includes(r.type)) stops.push(`${at} (${r.local_ref}): type "${r.type}" is not one of ${SUBJECT_TYPES[subject].join(', ')}`);
    if (r.status !== 'proposed') warnings.push(`${at} (${r.local_ref}): status "${r.status}" in the file; it imports as proposed`);
    const prev = conceptName.get(r.concept_id);
    if (prev !== undefined && prev !== r.concept_name) stops.push(`${at}: concept ${r.concept_id} is named "${r.concept_name}" here and "${prev}" above`);
    conceptName.set(r.concept_id, r.concept_name);
  }
  for (const c of conceptName.keys()) {
    const n = micro.filter((r) => r.concept_id === c && r.type === 'base_skill').length;
    if (n !== 1) stops.push(`concept ${c} has ${n} base_skill rows (exactly 1 needed)`);
  }

  // ---- question_links.csv
  const links: LinkRow[] = [];
  const pairs = new Set<string>();
  for (const { line, values: v } of csv.links.rows) {
    const at = `${FILES.links} line ${line}`;
    const r = { line, question_id: v.cms_id!, local_ref: v.local_ref!, role: v.role as LinkRow['role'], confidence: (nul(v.confidence) as LinkRow['confidence']),
      source: v.source as LinkRow['source'], is_sample: v.is_sample === 'true', note: nul(v.note) };
    if (!QUESTION_ID[subject].test(r.question_id)) stops.push(`${at}: cms_id "${r.question_id}" is not a ${SUBJECT_NAME[subject]} question ID`);
    if (!refs.has(r.local_ref)) stops.push(`${at}: local_ref ${r.local_ref} is not in ${FILES.micro}`);
    if (!SUBJECT_ROLES[subject].includes(r.role)) stops.push(`${at}: role "${v.role}"`);
    if (r.confidence !== null && !SUBJECT_CONFIDENCE[subject].includes(r.confidence)) stops.push(`${at}: confidence "${v.confidence}"`);
    if (!['ai', 'manual'].includes(r.source)) stops.push(`${at}: source "${v.source}"`);
    if (!['true', 'false'].includes(v.is_sample ?? '')) stops.push(`${at}: is_sample "${v.is_sample}"`);
    const key = `${r.question_id}|${r.local_ref}`;
    if (pairs.has(key)) stops.push(`${at}: ${r.question_id} → ${r.local_ref} appears twice`);
    pairs.add(key);
    links.push(r);
  }
  const questions = [...new Set(links.map((l) => l.question_id))];
  // counted once per question (a 26,000-link English set made the earlier per-question filter quadratic)
  const perQ = new Map<string, { primary: number; secondary: number }>();
  for (const l of links) { const c = perQ.get(l.question_id) ?? { primary: 0, secondary: 0 }; if (l.role === 'primary') c.primary++; if (l.role === 'secondary') c.secondary++; perQ.set(l.question_id, c); }
  for (const q of questions) {
    const n = perQ.get(q)!.primary;
    if (n !== 1) stops.push(`question ${q} has ${n} primary links (exactly 1 needed)`);
    if (subject === 'grammar' && perQ.get(q)!.secondary > 1) stops.push(`question ${q} has ${perQ.get(q)!.secondary} secondary links (at most 1; use "additional" for the others)`);
  }

  // ---- catalogue_links.csv
  const catLinks: CatLink[] = [];
  const seenMis = new Set<string>();
  for (const { line, values: v } of csv.catalogue.rows) {
    const at = `${FILES.catalogue} line ${line}`;
    const mid = v.misconception_id!;
    if (seenMis.has(mid)) stops.push(`${at}: misconception ${mid} appears twice`);
    seenMis.add(mid);
    if (v.kind !== 'dominant') stops.push(`${at}: kind "${v.kind}" (only "dominant" rows are expected)`);
    const others = (v.other_micro_concepts ?? '').split(';').map((s) => s.trim()).filter(Boolean).map((s) => s.split(':')[0]!.trim());
    for (const [ref, kind] of [[v.local_ref!, 'dominant'], ...others.map((o) => [o, 'other'])] as [string, CatLink['kind']][]) {
      if (!refs.has(ref)) stops.push(`${at}: ${kind} micro-concept ${ref} is not in ${FILES.micro}`);
      if (catLinks.some((c) => c.misconception_id === mid && c.local_ref === ref)) stops.push(`${at}: ${mid} → ${ref} listed twice`);
      catLinks.push({ line, misconception_id: mid, local_ref: ref, kind });
    }
  }

  if (expect) {
    const got: Expect = { micro: micro.length, base: micro.filter((r) => r.type === 'base_skill').length, failure: micro.filter((r) => r.type !== 'base_skill').length,
      concepts: conceptName.size, links: links.length, primary: links.filter((l) => l.role === 'primary').length,
      secondary: links.filter((l) => l.role === 'secondary').length, catalogue: csv.catalogue.rows.length };
    for (const k of Object.keys(expect) as (keyof Expect)[]) if (got[k] !== expect[k]) stops.push(`count ${k}: ${got[k]} in the files, ${expect[k]} expected`);
    if (got.primary !== questions.length) stops.push(`${questions.length} questions but ${got.primary} primary links`);
  }
  return { micro, links, catLinks, catalogueRows: csv.catalogue.rows.length, columns, hashes, stops, warnings, subject };
}

export interface DbCheck { stops: string[]; warnings: string[]; table: { check: string; result: string; ok: boolean }[];
  /** primary micro-concept of another concept than the question's main concept (involvement 1.0); outside_all: not any of its concepts */
  crossConcept: { question_id: string; local_ref: string; micro_concept_concept: string; main_concepts: string[]; question_concepts: string[]; outside_all: boolean }[];
  skipped: { micro: string[]; links: number; catLinks: number } }

/** Read-only checks against the CMS (works before 0070: it never reads the statement column). */
export async function checkAgainstDb(tx: Tx, inp: Inputs): Promise<DbCheck> {
  const stops: string[] = [], warnings: string[] = [], table: DbCheck['table'] = [];
  const row = (check: string, bad: string[], okText: string) => { table.push({ check, result: bad.length ? bad.slice(0, 8).join('; ') + (bad.length > 8 ? ` … (+${bad.length - 8})` : '') : okText, ok: !bad.length }); stops.push(...bad.map((b) => `${check}: ${b}`)); };

  const conceptIds = [...new Set(inp.micro.map((r) => r.concept_id))];
  const concepts = new Map((await tx`select concept_id, name, subject, status from cms.cms_concepts where concept_id = any(${conceptIds})`).map((c) => [c.concept_id as string, c]));
  row('concept_id exists in the CMS', conceptIds.filter((c) => !concepts.has(c)), `${conceptIds.length}/${conceptIds.length}`);
  const nameDiff = conceptIds.filter((c) => concepts.has(c)).flatMap((c) => {
    const f = inp.micro.find((r) => r.concept_id === c)!.concept_name, db = String(concepts.get(c)!.name);
    return f === db ? [] : [`${c}: file "${f}" ≠ CMS "${db}"`];
  });
  row('concept name equals the CMS', nameDiff, `${concepts.size}/${conceptIds.length} found, all equal`);
  row(`concept subject is ${inp.subject}`, [...concepts.values()].filter((c) => c.subject !== inp.subject).map((c) => `${c.concept_id} is ${c.subject}`), `all ${inp.subject}`);
  const retiredConcepts = [...concepts.values()].filter((c) => c.status === 'retired').map((c) => c.concept_id as string);
  if (retiredConcepts.length) warnings.push(`retired concepts: ${retiredConcepts.join(', ')}`);

  const qids = [...new Set(inp.links.map((l) => l.question_id))];
  const qs = new Map((await tx`select q.question_id, q.subject, q.retired_at, coalesce(array_agg(distinct vc.concept_id) filter (where vc.concept_id is not null), '{}') as concepts,
      coalesce(array_agg(distinct vc.concept_id) filter (where vc.involvement = 1.0), '{}') as main_concepts
      from cms.cms_questions q left join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version
      left join cms.cms_version_concepts vc on vc.version_id = v.version_id
     where q.question_id = any(${qids}) group by q.question_id, q.subject, q.retired_at`).map((q) => [q.question_id as string, q]));
  row('cms_id exists in the CMS', qids.filter((q) => !qs.has(q)), `${qids.length}/${qids.length}`);
  row(`question subject is ${inp.subject}`, [...qs.values()].filter((q) => q.subject !== inp.subject).map((q) => `${q.question_id} is ${q.subject}`), `all ${inp.subject}`);
  const retiredQ = [...qs.values()].filter((q) => q.retired_at).map((q) => q.question_id as string);
  if (retiredQ.length) warnings.push(`${retiredQ.length} linked question(s) are retired: ${retiredQ.join(', ')}`);

  const mids = [...new Set(inp.catLinks.map((c) => c.misconception_id))];
  const mis = new Set((await tx`select misconception_id from cms.cms_misconceptions where misconception_id = any(${mids})`).map((m) => m.misconception_id as string));
  row('misconception_id exists in the CMS', mids.filter((m) => !mis.has(m)), `${mids.length}/${mids.length}`);

  // already in the CMS (a re-run): must be the same rows, else stop
  const existing = await tx`select micro_id, local_ref, concept_id, name, type from cms.cms_micro_concepts where local_ref = any(${inp.micro.map((r) => r.local_ref)})`;
  const differ = existing.flatMap((e) => { const f = inp.micro.find((r) => r.local_ref === e.local_ref)!;
    return f.concept_id === e.concept_id && f.name === e.name && f.type === e.type ? [] : [`${e.local_ref} (${e.micro_id}) differs from the file`]; });
  row('micro-concepts already in the CMS match the file', differ, existing.length ? `${existing.length} already there, all equal (skipped)` : 'none there yet');
  const baseClash = await tx`select concept_id, micro_id, local_ref from cms.cms_micro_concepts where type = 'base_skill' and status <> 'retired' and concept_id = any(${conceptIds})
                              and (local_ref is null or not (local_ref = any(${inp.micro.filter((r) => r.type === 'base_skill').map((r) => r.local_ref)})))`;
  row('no other base_skill for these concepts in the CMS', baseClash.map((b) => `${b.concept_id} already has ${b.micro_id}`), 'none');
  const exLinks = await tx`select l.question_id, l.role, k.local_ref, k.micro_id from cms.cms_question_micro_concepts l join cms.cms_micro_concepts k using (micro_id) where l.question_id = any(${qids})`;
  const filePrimary = new Set(inp.links.filter((l) => l.role === 'primary').map((l) => `${l.question_id}|${l.local_ref}`));
  const primClash = exLinks.filter((e) => e.role === 'primary' && !filePrimary.has(`${e.question_id}|${e.local_ref}`))
    .map((e) => `${e.question_id} already has primary ${e.micro_id} (${e.local_ref ?? 'no local_ref'})`);
  row('no question already has another primary link', primClash, 'none');
  const exCat = await tx`select m.misconception_id, k.local_ref from cms.cms_micro_concept_misconceptions m join cms.cms_micro_concepts k using (micro_id) where m.misconception_id = any(${mids})`;
  const linkKey = new Set(exLinks.map((e) => `${e.question_id}|${e.local_ref}`)), catKey = new Set(exCat.map((e) => `${e.misconception_id}|${e.local_ref}`));

  // cross-concept: the primary micro-concept's concept is not the question's main concept (involvement 1.0 on the current version).
  // A review warning only, never a stop (Sambit, 16 Dec 2026). outside_all: not even one of its other concepts.
  const refConcept = new Map(inp.micro.map((r) => [r.local_ref, r.concept_id]));
  const crossConcept = inp.links.filter((l) => l.role === 'primary' && qs.has(l.question_id)
      && !(qs.get(l.question_id)!.main_concepts as string[]).includes(refConcept.get(l.local_ref)!))
    .map((l) => { const q = qs.get(l.question_id)!, c = refConcept.get(l.local_ref)!;
      return { question_id: l.question_id, local_ref: l.local_ref, micro_concept_concept: c, main_concepts: q.main_concepts as string[],
               question_concepts: q.concepts as string[], outside_all: !(q.concepts as string[]).includes(c) }; });
  return { stops, warnings, table, crossConcept,
    skipped: { micro: existing.map((e) => e.local_ref as string), links: inp.links.filter((l) => linkKey.has(`${l.question_id}|${l.local_ref}`)).length,
               catLinks: inp.catLinks.filter((c) => catKey.has(`${c.misconception_id}|${c.local_ref}`)).length } };
}

export interface ImportResult { inserted: { micro: number; links: number; catLinks: number; reviews: number; registry: number; imports: number };
  skipped: { micro: number; links: number; catLinks: number }; idMap: { local_ref: string; micro_id: string; new: boolean }[]; importId: number | null }

/** The add-only write, inside the caller's transaction. In a dry run (cms.dry_run on) the mint records nothing and the caller rolls back. */
export async function writeImport(tx: Tx, inp: Inputs, o: { dryRun: boolean; gitCommit: string | null; reason: string }): Promise<ImportResult> {
  if (o.dryRun) await tx`select set_config('cms.dry_run', 'on', true)`;
  const before = new Map((await tx`select local_ref, micro_id from cms.cms_micro_concepts where local_ref = any(${inp.micro.map((r) => r.local_ref)})`)
    .map((r) => [r.local_ref as string, r.micro_id as string]));
  const newMicro = inp.micro.filter((r) => !before.has(r.local_ref));
  const refOfAll = (ids: Map<string, string>) => (ref: string) => ids.get(ref)!;

  // planned link rows (needs the IDs, so the link plan is made after minting; the counts of new micro rows are known now)
  const exLinks = new Set((await tx`select l.question_id || '|' || l.micro_id as k from cms.cms_question_micro_concepts l
                                     where l.question_id = any(${[...new Set(inp.links.map((l) => l.question_id))]})`).map((r) => r.k as string));
  const exCat = new Set((await tx`select misconception_id || '|' || micro_id as k from cms.cms_micro_concept_misconceptions
                                   where misconception_id = any(${[...new Set(inp.catLinks.map((c) => c.misconception_id))]})`).map((r) => r.k as string));
  const preIds = refOfAll(before);
  const plannedLinks = inp.links.filter((l) => !(before.has(l.local_ref) && exLinks.has(`${l.question_id}|${preIds(l.local_ref)}`)));
  const plannedCat = inp.catLinks.filter((c) => !(before.has(c.local_ref) && exCat.has(`${c.misconception_id}|${preIds(c.local_ref)}`)));
  const result: ImportResult = { inserted: { micro: 0, links: 0, catLinks: 0, reviews: 0, registry: 0, imports: 0 },
    skipped: { micro: before.size, links: inp.links.length - plannedLinks.length, catLinks: inp.catLinks.length - plannedCat.length }, idMap: [], importId: null };
  if (!newMicro.length && !plannedLinks.length && !plannedCat.length) {
    result.idMap = inp.micro.map((r) => ({ local_ref: r.local_ref, micro_id: before.get(r.local_ref)!, new: false }));
    return result;   // a re-run: nothing to write, no audit rows
  }

  const counts = { micro_concepts: newMicro.length, question_links: plannedLinks.length, catalogue_links: plannedCat.length,
    skipped: result.skipped, files: inp.hashes };
  const fileHash = createHash('sha256').update(Object.values(inp.hashes).join('')).digest('hex');
  const [imp] = await tx`insert into cms.cms_imports (kind, file_path, git_commit, file_hash, options, finished_at, result, counts)
    values ('micro_concepts', ${`${FILES.micro} + ${FILES.links} + ${FILES.catalogue}`}, ${o.gitCommit}, ${fileHash},
            ${tx.json({ dry_run: o.dryRun, what: o.reason, subject: inp.subject } as never)}, now(), 'ok', ${tx.json(counts as never)}) returning import_id`;
  const importId = Number(imp!.import_id);
  result.importId = importId; result.inserted.imports = 1;
  const regBefore = Number((await tx`select count(*)::int n from cms.cms_key_reservations where kind = 'micro_concept'`)[0]!.n);

  // mint + insert, one statement per row, pipelined in file order (the server runs them in order, so the numbers follow the file)
  const minted = await Promise.all(newMicro.map((r) => tx`
    insert into cms.cms_micro_concepts (micro_id, concept_id, name, statement, type, failure_description, origin, status, local_ref, notes)
    values (cms.cms_mint_micro_concept(${`${r.local_ref} ${r.name}`}, ${BY_LABEL}), ${r.concept_id}, ${r.name}, ${r.statement}, ${r.type},
            ${r.failure_description}, ${r.origin}, 'proposed', ${r.local_ref}, ${r.notes})
    returning micro_id, local_ref`));
  const ids = new Map(before);
  const nums: number[] = [];
  for (const [i, m] of minted.entries()) {
    const got = m[0]!;
    if (got.local_ref !== newMicro[i]!.local_ref) throw new Error(`mint order: row ${i} came back as ${got.local_ref}`);
    ids.set(got.local_ref as string, got.micro_id as string); nums.push(Number(String(got.micro_id).slice(4)));
  }
  if (nums.some((n, i) => i > 0 && n !== nums[i - 1]! + 1)) throw new Error(`minted IDs are not consecutive in file order: ${nums.join(',')}`);
  result.inserted.micro = minted.length;
  const id = refOfAll(ids);

  const linkRows = plannedLinks.map((l) => ({ question_id: l.question_id, micro_id: id(l.local_ref), role: l.role, confidence: l.confidence, source: l.source,
    is_sample: l.is_sample, note: l.note }));
  const insLinks = linkRows.length ? await tx`insert into cms.cms_question_micro_concepts (question_id, micro_id, role, confidence, source, reviewed, is_sample, note)
    select x.question_id, x.micro_id, x.role, x.confidence, x.source, false, x.is_sample, x.note
      from jsonb_to_recordset(${tx.json(linkRows as never)}) as x(question_id text, micro_id text, role text, confidence text, source text, is_sample boolean, note text)
     where not exists (select 1 from cms.cms_question_micro_concepts e where e.question_id = x.question_id and e.micro_id = x.micro_id)
    returning question_id, micro_id` : [];
  if (insLinks.length !== linkRows.length) throw new Error(`question links: ${insLinks.length} inserted, ${linkRows.length} planned`);
  result.inserted.links = insLinks.length;
  const catRows = plannedCat.map((c) => ({ misconception_id: c.misconception_id, micro_id: id(c.local_ref), kind: c.kind }));
  const insCat = catRows.length ? await tx`insert into cms.cms_micro_concept_misconceptions (micro_id, misconception_id)
    select x.micro_id, x.misconception_id from jsonb_to_recordset(${tx.json(catRows as never)}) as x(micro_id text, misconception_id text)
     where not exists (select 1 from cms.cms_micro_concept_misconceptions e where e.micro_id = x.micro_id and e.misconception_id = x.misconception_id)
    returning micro_id` : [];
  if (insCat.length !== catRows.length) throw new Error(`catalogue links: ${insCat.length} inserted, ${catRows.length} planned`);
  result.inserted.catLinks = insCat.length;

  // audit: one 'create' row per inserted row (target 'catalogue', as other catalogue rows)
  const audit = [
    ...newMicro.map((r) => ({ t: 'cms_micro_concepts', id: id(r.local_ref), d: { after: { local_ref: r.local_ref, concept_id: r.concept_id, name: r.name, type: r.type, status: 'proposed' } } })),
    ...linkRows.map((l) => ({ t: 'cms_question_micro_concepts', id: `${l.question_id}/${l.micro_id}`, d: { after: { role: l.role, confidence: l.confidence, source: l.source, is_sample: l.is_sample, reviewed: false } } })),
    ...catRows.map((c) => ({ t: 'cms_micro_concept_misconceptions', id: `${c.micro_id}/${c.misconception_id}`, d: { after: { kind: c.kind } } })),
  ];
  const insAud = await tx`insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_label, import_id)
    select 'catalogue', x.t, x.id, 'create', ${o.reason}, x.d, ${BY_LABEL}, ${importId}
      from jsonb_to_recordset(${tx.json(audit as never)}) as x(t text, id text, d jsonb) returning review_id`;
  result.inserted.reviews = insAud.length;
  result.inserted.registry = Number((await tx`select count(*)::int n from cms.cms_key_reservations where kind = 'micro_concept'`)[0]!.n) - regBefore;
  if (result.inserted.registry !== (o.dryRun ? 0 : newMicro.length)) throw new Error(`registry rows: ${result.inserted.registry} added, ${o.dryRun ? 0 : newMicro.length} expected`);
  result.idMap = inp.micro.map((r) => ({ local_ref: r.local_ref, micro_id: id(r.local_ref), new: !before.has(r.local_ref) }));
  return result;
}

/** Questions per micro-concept (primary + secondary links) over the whole file; zeroPrimary: no question has it as primary. */
export function distribution(inp: Inputs) {
  const per = new Map(inp.micro.map((r) => [r.local_ref, 0]));
  for (const l of inp.links) per.set(l.local_ref, (per.get(l.local_ref) ?? 0) + 1);
  const v = [...per.values()].sort((a, b) => a - b);
  const median = v.length % 2 ? v[(v.length - 1) / 2]! : (v[v.length / 2 - 1]! + v[v.length / 2]!) / 2;
  const zero = inp.micro.filter((r) => per.get(r.local_ref) === 0);
  const withPrimary = new Set(inp.links.filter((l) => l.role === 'primary').map((l) => l.local_ref));
  const zeroPrimary = inp.micro.filter((r) => !withPrimary.has(r.local_ref));
  const pick = (a: MicroRow[]) => a.map((r) => ({ local_ref: r.local_ref, type: r.type }));
  return { min: v[0] ?? 0, median, max: v[v.length - 1] ?? 0, zero: pick(zero), zeroPrimary: pick(zeroPrimary) };
}
