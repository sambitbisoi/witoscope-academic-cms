// Micro-concept discovery (build step 5, Sambit 16 Dec 2026): the export for the Mac scripts, the run folder they write,
// the loader's checks (the merge-prompt script checks again, plus the database checks) and the add-only write into
// cms_discovery_runs / cms_discovery_items / cms_discovery_groups. The samples stay in the items' jsonb: no question is
// imported. The run folder layout (written by ~/WitoScope/ContentResearch/Math/micro-concepts/pipeline):
//   run.json                       run_id, subject, scope {chapters, concepts}, models, prompt_versions, spend, created_*
//   export.json                    the concept export the run used
//   discovery/claude.json, gemini.json   {model, model_id, status, concepts: [{concept_id, micro_concepts, speed_traps}], flags}
//   merge/<concept_id>.json        {concept_id, groups, trap_groups, review_notes, checks: {ok, failures}}
//   dupcheck/dupcheck.json         (step 6) {status, prompt, pairs: [{kind, a, b, reason, suggested_owner}], rejected, checks}
// Step 6 (0073): the duplicate flags go into cms_discovery_groups.dup_of (both groups of a pair get one entry each; NULL when
// the run had no duplicate check), and run.json "supersedes" marks that earlier run superseded (no group of it changes).
// Step 6 design v1.5 (Sambit, 16 Dec 2026 night): the discovery models write NO name and NO type (items may have neither;
// pass-1 items carry is_base_skill and a compact sample); the merge (merge-prompt.md v3) names and types every group. The
// name and type are read from the merge output (chosen.name / chosen.type, else the group's own name / type), never from
// the model items, and are checked here (a name of at most 12 words, a valid type, exactly one base skill per concept).
// Step 6 design v1.6 / merge v4 (Sambit, 17 Dec 2026): pass-1 items carry statement, example, needs_picture, ceiling (+reason)
// and combines (no sample, no failure). The merge returns grouping, "use" (the item whose text is kept), name, type and the
// matches; the Mac script copies statement, example, ceiling, ceiling_reason, combines and needs_picture from the "use" item
// into chosen. Here: "use" must be one of the group's items and chosen must equal that item on each copied field. Runs
// without "use" (v1.5) are still checked the old way (each chosen field equals some grouped item). The example stays with
// the group (chosen jsonb); Accept does not copy it into the micro-concept. 0074 adds the written question per group
// (cms_discovery_groups.question, loaded later by npm run discovery:load-questions; this loader never writes it).
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type postgres from 'postgres';
import { withOptionPictures } from '../../shared/option-pictures.ts';

type Tx = postgres.Sql | postgres.TransactionSql;
export const BY_LABEL = 'discovery:load';
export const MICRO_TYPES = ['base_skill', 'misconception', 'hidden_rule', 'question_pattern', 'slip', 'shortcut'] as const;
export const CEILINGS = ['Simple', 'Medium', 'Complex', 'Achiever'] as const;
export const SOURCES = ['both', 'claude_only', 'gemini_only'] as const;
const MICRO_COPIED = ['statement', 'failure', 'ceiling'] as const;   // merge v3 (no "use"): copied exactly from a grouped item (name and type are the merge's own)
const MICRO_COPIED_V4 = ['statement', 'example', 'ceiling', 'ceiling_reason', 'combines', 'needs_picture'] as const;   // merge v4: copied by the script from the "use" item
const NAME_HARD_MAX = 16;   // Sambit 17 Dec: a merge name over 12 words is only a flag; the load stops above 16 words
const TRAP_TEXT = ['scenario', 'clue', 'lengthy_way', 'quick_way', 'holds_when', 'example', 'rule'] as const;

// ---------------------------------------------------------------- export
export interface ExportConcept { concept_id: string; name: string; class: number; description: string | null; includes: string | null; excludes: string | null;
  topic_id: string; chapter_id: string; chapter_name: string; strand: string | null; topic_max_class: number | null; code: string | null }
export interface ExistingMicro { concept_id: string; micro_id: string; name: string; statement: string | null; type: string; status: string }
export function classRange(c: { class: number; topic_max_class: number | null }) {
  const low = c.class;
  return { low, high: Math.min(6, Math.max(low, c.topic_max_class ?? low)) };
}
export function buildExport(o: { subject: string; chapters: string[]; requested: string[]; concepts: ExportConcept[]; existing: ExistingMicro[]; host: string }) {
  const local = o.host === '127.0.0.1' || o.host === 'localhost';
  const existing: Record<string, { micro_id: string; name: string; statement: string | null; type: string; status: string }[]> = {};
  for (const c of o.concepts) existing[c.concept_id] = [];
  for (const m of o.existing) existing[m.concept_id]!.push({ micro_id: m.micro_id, name: m.name, statement: m.statement, type: m.type, status: m.status });
  return {
    kind: 'discovery_export', version: 1, exported_at: new Date().toISOString(), source: local ? 'local' : 'real', subject: o.subject,
    chapters: o.chapters, requested: o.requested,
    class_range_basis: 'low = concept class; high = highest class linked to its topic (cms_topic_classes), capped at 6 (inferred)',
    concepts: o.concepts.map((c) => {
      const r = classRange(c);
      return { concept_id: c.concept_id, code: c.code, name: c.name, class: c.class, class_low: r.low, class_high: r.high, description: c.description,
        includes: c.includes, excludes: c.excludes, topic_id: c.topic_id, chapter_id: c.chapter_id, chapter_name: c.chapter_name, strand: c.strand };
    }),
    existing,
  };
}

// ---------------------------------------------------------------- run folder
export interface RunFile { run_id: string; subject: string; scope: { chapters: string[]; concepts: string[] }; models: Record<string, string>;
  allow_multi_base?: string[];   // concepts that may keep more than one base-skill group (Sambit 17 Dec)
  prompt_versions: Record<string, { version: string; sha256: string }>; spend?: Record<string, number>; created_at?: string; created_by?: string;
  supersedes?: string | null }
export interface ModelAnswer { model: 'claude' | 'gemini'; model_id?: string; status: string;
  concepts: { concept_id: string; micro_concepts: Record<string, unknown>[]; speed_traps: Record<string, unknown>[] }[];
  flags?: Record<string, { kind: string; index: number | null; flag: string }[]> }
export interface GroupRef { list: 'A' | 'B'; index: number }
export interface MergeGroup { group_id: string; source: string; chosen: Record<string, unknown>; items: GroupRef[]; use?: GroupRef; possible_match?: { group_id: string; reason: string }[];
  existing_match?: { micro_id: string; confidence: string; reason: string } | null; reason?: string; name?: string; type?: string }
export interface MergeTrapGroup { group_id: string; source: string; chosen: Record<string, unknown>; items: GroupRef[]; related_micro_id: string | null; link_strength: string | null;
  reason?: string; possible_match?: { group_id: string; reason: string }[] }
/** The text of a micro-concept group as it is stored: the merge's chosen text plus the merge-assigned name and type. */
export const groupChosen = (g: MergeGroup) => ({ ...g.chosen, name: g.chosen?.name ?? g.name ?? null, type: g.chosen?.type ?? g.type ?? null });
const words = (s: unknown) => (typeof s === 'string' ? s.trim().split(/\s+/).filter(Boolean).length : 0);
export interface MergeFile { concept_id: string; groups: MergeGroup[]; trap_groups: MergeTrapGroup[]; review_notes?: string[]; checks?: { ok: boolean; failures: string[] } }
export type GroupKind = 'micro_concept' | 'speed_trap';
export interface DupRef { concept_id: string; group_id: string }
export interface DupPair { kind: GroupKind; a: DupRef; b: DupRef; reason: string; suggested_owner: string }
export interface DupFile { run_id?: string; status: string; prompt?: { version: string; sha256: string }; pairs: DupPair[]; rejected?: unknown[]; checks?: { ok: boolean; failures: string[] } }
export interface DupEntry { group_id: string; concept_id: string; reason: string; suggested_owner: string; group_pk?: number }
export interface RunInput { dir: string; run: RunFile; answers: Partial<Record<'claude' | 'gemini', ModelAnswer>>; merges: MergeFile[]; dupcheck: DupFile | null;
  hash: string; stops: string[]; warnings: string[]; dropped?: DroppedEntry[] }
/** merge v5 (Sambit 18 Dec 2026): single-source Simple/Medium micro-concept groups that the merge dropped because other groups
 *  of the concept already cover them. They are in merge-dropped.json only: never loaded (their items are not inserted) and
 *  never shown; the loader only checks that each dropped item is a real item that is in no kept group. */
export interface DroppedEntry { concept_id: string; group_id: string; items: { list: 'A' | 'B'; index: number }[]; covered_by?: string; reason?: string }

const readJson = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const LIST_MODEL = { A: 'claude', B: 'gemini' } as const;

/** Reads a run folder and runs every check that needs no database. stops = reasons not to load. */
export function readRun(dir: string): RunInput {
  const stops: string[] = [], warnings: string[] = [];
  const h = createHash('sha256');
  const rd = (p: string) => { const t = readFileSync(join(dir, p), 'utf8'); h.update(p).update(t); return JSON.parse(t); };
  if (!existsSync(join(dir, 'run.json'))) throw new Error(`${dir}: no run.json`);
  const run = rd('run.json') as RunFile;
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{2,80}$/.test(run.run_id ?? '')) stops.push(`run.json: bad run_id "${run.run_id}"`);
  if (!run.scope?.concepts?.length) stops.push('run.json: scope.concepts is empty');
  const answers: RunInput['answers'] = {};
  for (const m of ['claude', 'gemini'] as const) {
    const p = `discovery/${m}.json`;
    if (!existsSync(join(dir, p))) { stops.push(`${p} is missing`); continue; }
    const a = rd(p) as ModelAnswer;
    if (a.status !== 'ok') stops.push(`${p}: status ${a.status} (only a run whose answers passed the checks is loaded)`);
    answers[m] = a;
  }
  const merges: MergeFile[] = [];   // merge/<concept_id>.json only; set-aside copies (*.superseded-…, *.failed-…) are not read
  const mdir = join(dir, 'merge');
  const files = existsSync(mdir) ? readdirSync(mdir).filter((f) => /^[^.]+\.json$/.test(f)).sort() : [];
  for (const f of files) merges.push(rd(`merge/${f}`) as MergeFile);
  let dropped: DroppedEntry[] = [];
  if (existsSync(join(dir, 'merge-dropped.json'))) {
    const d = rd('merge-dropped.json') as { run_id?: string; dropped?: DroppedEntry[] };
    if (d.run_id !== run.run_id) stops.push(`merge-dropped.json: run_id ${d.run_id} is not ${run.run_id}`);
    dropped = Array.isArray(d.dropped) ? d.dropped : [];
    if (!Array.isArray(d.dropped)) stops.push('merge-dropped.json: "dropped" is not a list');
  }
  for (const c of run.scope?.concepts ?? []) {
    const m = merges.find((x) => x.concept_id === c);
    if (!m) { stops.push(`merge/${c}.json is missing`); continue; }
    if (m.checks && !m.checks.ok) stops.push(`merge/${c}.json failed its script checks: ${m.checks.failures.join('; ')}`);
    const dc = dropped.filter((d) => d.concept_id === c);
    for (const s of mergeChecks(m, answers, { multiBaseOk: (run.allow_multi_base ?? []).includes(c), dropped: dc })) stops.push(`merge/${c}.json: ${s}`);
  }
  for (const d of dropped) if (!(run.scope?.concepts ?? []).includes(d.concept_id)) stops.push(`merge-dropped.json: ${d.concept_id} ${d.group_id} is not in the run's scope`);
  if (dropped.length) warnings.push(`merge-dropped.json: ${dropped.length} group(s) dropped by merge v5 (their items are not loaded)`);
  for (const m of merges) if (!(run.scope?.concepts ?? []).includes(m.concept_id)) warnings.push(`merge/${m.concept_id}.json is not in the run's scope (ignored)`);
  const inScope = merges.filter((m) => (run.scope?.concepts ?? []).includes(m.concept_id));
  let dupcheck: DupFile | null = null;
  if (existsSync(join(dir, 'dupcheck/dupcheck.json'))) {
    dupcheck = rd('dupcheck/dupcheck.json') as DupFile;
    if (dupcheck.status !== 'ok') stops.push(`dupcheck/dupcheck.json: status ${dupcheck.status} (redo the duplicate check first)`);
    for (const s of dupChecks(dupcheck, inScope)) stops.push(`dupcheck/dupcheck.json: ${s}`);
    if (dupcheck.rejected?.length) warnings.push(`dupcheck/dupcheck.json: ${dupcheck.rejected.length} pair(s) rejected by the script checks (not loaded)`);
  } else if (run.prompt_versions?.dupcheck) stops.push('dupcheck/dupcheck.json is missing (the run has a duplicate-check step; run dupcheck.py first)');
  else warnings.push('no duplicate check in this run: dup_of stays empty (NULL)');
  if (run.supersedes != null && (typeof run.supersedes !== 'string' || run.supersedes === run.run_id)) stops.push(`run.json: bad "supersedes" ${JSON.stringify(run.supersedes)}`);
  return { dir, run, answers, merges: inScope, dupcheck, hash: h.digest('hex'), stops, warnings, dropped };
}

const listOf = (answers: RunInput['answers'], conceptId: string, list: 'A' | 'B', kind: 'micro_concepts' | 'speed_traps') =>
  (answers[LIST_MODEL[list]]?.concepts.find((c) => c.concept_id === conceptId)?.[kind] ?? []) as Record<string, unknown>[];

/** The merge-prompt script checks: every item in exactly one group, chosen text copied from a grouped item, a valid source;
 *  every micro-concept group named (at most 12 words) and typed by the merge, with exactly one base skill per concept. */
export function mergeChecks(m: MergeFile, answers: RunInput['answers'], o: { multiBaseOk?: boolean; dropped?: DroppedEntry[] } = {}): string[] {
  const out: string[] = [];
  const one = (kind: 'micro_concepts' | 'speed_traps', groups: (MergeGroup | MergeTrapGroup)[], fields: readonly string[], label: string) => {
    const seen = new Map<string, string>();
    if (kind === 'micro_concepts') {   // merge v5: a dropped entry's items count as placed (each item in one group or one dropped entry)
      for (const d of o.dropped ?? []) {
        if (!Array.isArray(d.items) || !d.items.length) { out.push(`dropped ${d.group_id} has no items`); continue; }
        if ((m.groups ?? []).some((g) => g.group_id === d.group_id)) out.push(`dropped ${d.group_id}: the same id is also a kept group`);
        for (const i of d.items) {
          const items = listOf(answers, m.concept_id, i.list, kind);
          if (!(i.list in LIST_MODEL) || !Number.isInteger(i.index) || i.index < 0 || i.index >= items.length) { out.push(`dropped ${d.group_id}: item ${i.list}${i.index} does not exist (invented)`); continue; }
          const k = `${i.list}${i.index}`;
          if (seen.has(k)) out.push(`item ${k} is in ${seen.get(k)} and ${d.group_id}`);
          seen.set(k, `dropped ${d.group_id}`);
        }
      }
    }
    const ids = new Set<string>();
    for (const g of groups) {
      if (ids.has(g.group_id)) out.push(`${label} ${g.group_id} appears twice`);
      ids.add(g.group_id);
      if (!SOURCES.includes(g.source as never)) out.push(`${label} ${g.group_id}: unknown source "${g.source}"`);
      if (!Array.isArray(g.items) || !g.items.length) { out.push(`${label} ${g.group_id} has no items`); continue; }
      const lists = new Set(g.items.map((i) => i.list));
      const want = lists.size === 2 ? 'both' : lists.has('A') ? 'claude_only' : 'gemini_only';
      if (g.source !== want) out.push(`${label} ${g.group_id}: source ${g.source} but items from ${[...lists].join('+')}`);
      for (const i of g.items) {
        const items = listOf(answers, m.concept_id, i.list, kind);
        if (!(i.list in LIST_MODEL) || !Number.isInteger(i.index) || i.index < 0 || i.index >= items.length) { out.push(`${label} ${g.group_id}: item ${i.list}${i.index} does not exist (invented)`); continue; }
        const k = `${i.list}${i.index}`;
        if (seen.has(k)) out.push(`item ${k} is in ${seen.get(k)} and ${g.group_id}`);
        seen.set(k, g.group_id);
      }
      let grouped = g.items.map((i) => listOf(answers, m.concept_id, i.list, kind)[i.index]).filter(Boolean) as Record<string, unknown>[];
      const use = (g as MergeGroup).use;
      if (use) {   // merge v4: the text comes from the "use" item only
        if (!g.items.some((i) => i.list === use.list && i.index === use.index)) { out.push(`${label} ${g.group_id}: "use" ${use.list}${use.index} is not one of the group's items`); continue; }
        grouped = [listOf(answers, m.concept_id, use.list, kind)[use.index]].filter(Boolean) as Record<string, unknown>[];
      }
      for (const f of use ? MICRO_COPIED_V4 : fields) {
        const v = g.chosen?.[f];
        if (v === undefined || v === null || v === '') continue;
        if (!grouped.some((it) => JSON.stringify(it[f]) === JSON.stringify(v))) out.push(`${label} ${g.group_id}: chosen ${f} is not copied from ${use ? `the "use" item ${use.list}${use.index}` : 'a grouped item'}`);
      }
    }
    for (const list of ['A', 'B'] as const) {
      listOf(answers, m.concept_id, list, kind).forEach((_, i) => { if (!seen.has(`${list}${i}`)) out.push(`${label === 'group' ? 'micro-concept' : 'speed trap'} ${list}${i} is in no group (dropped)`); });
    }
  };
  one('micro_concepts', m.groups ?? [], MICRO_COPIED, 'group');
  one('speed_traps', m.trap_groups ?? [], TRAP_TEXT, 'trap group');
  for (const g of m.groups ?? []) {
    const c = groupChosen(g);
    const t = c.type as string;
    if (!MICRO_TYPES.includes(t as never)) out.push(`group ${g.group_id}: unknown type "${t}"`);
    if (!String(c.name ?? '').trim()) out.push(`group ${g.group_id}: no name`);
    else if (words(c.name) > NAME_HARD_MAX) out.push(`group ${g.group_id}: name has ${words(c.name)} words (more than ${NAME_HARD_MAX})`);   // 13–16 words: a flag on the Mac, editable before Accept (Sambit 17 Dec)
    const ce = g.chosen?.ceiling as string | undefined;
    if (ce && !CEILINGS.includes(ce as never)) out.push(`group ${g.group_id}: unknown ceiling "${ce}"`);
    for (const p of g.possible_match ?? []) if (!(m.groups ?? []).some((x) => x.group_id === p.group_id)) out.push(`group ${g.group_id}: possible match ${p.group_id} does not exist`);
  }
  const nBase = (m.groups ?? []).filter((g) => groupChosen(g).type === 'base_skill').length;
  // run.json allow_multi_base (Sambit 17 Dec, F32/F36): more than one base-skill group is allowed there (he picks one at Accept;
  // the accept function refuses a second base skill per concept); zero always stops
  if ((m.groups ?? []).length && (nBase === 0 || (nBase > 1 && !o.multiBaseOk))) out.push(`${nBase} base_skill groups (exactly one is required)`);
  for (const g of m.trap_groups ?? []) {
    for (const p of g.possible_match ?? []) if (!(m.trap_groups ?? []).some((x) => x.group_id === p.group_id)) out.push(`trap group ${g.group_id}: possible match ${p.group_id} does not exist`);
    if (g.link_strength && !['mapped', 'partial'].includes(g.link_strength)) out.push(`trap group ${g.group_id}: unknown link_strength "${g.link_strength}"`);
    if (g.link_strength && !g.related_micro_id) out.push(`trap group ${g.group_id}: link_strength without related_micro_id`);
  }
  return out;
}

/** The duplicate-check script checks again: each pair's groups exist in the merge files of the run (same kind), are under
 *  different concepts, the suggested owner is one of the two, and a reason is given. */
export function dupChecks(d: DupFile, merges: MergeFile[]): string[] {
  const out: string[] = [];
  const has = (kind: GroupKind, r: DupRef | undefined) => {
    const m = merges.find((x) => x.concept_id === r?.concept_id);
    return !!m && (kind === 'micro_concept' ? m.groups ?? [] : m.trap_groups ?? []).some((g) => g.group_id === r?.group_id);
  };
  if (!Array.isArray(d.pairs)) return ['pairs is not a list'];
  d.pairs.forEach((p, i) => {
    const tag = `pair ${i + 1} (${p.a?.concept_id} ${p.a?.group_id} / ${p.b?.concept_id} ${p.b?.group_id})`;
    if (p.kind !== 'micro_concept' && p.kind !== 'speed_trap') { out.push(`${tag}: unknown kind "${p.kind}"`); return; }
    for (const r of [p.a, p.b]) if (!has(p.kind, r)) out.push(`${tag}: ${r?.concept_id} ${r?.group_id} is not a ${p.kind.replace('_', '-')} group of this run`);
    if (p.a?.concept_id === p.b?.concept_id) out.push(`${tag}: both groups are under the same concept`);
    if (p.suggested_owner !== p.a?.concept_id && p.suggested_owner !== p.b?.concept_id) out.push(`${tag}: suggested_owner ${p.suggested_owner} is neither concept`);
    if (!p.reason?.trim()) out.push(`${tag}: no reason`);
  });
  return out;
}

/** Per group (concept|kind|group_id): the other groups it may duplicate. Every group of the run gets a list (maybe empty). */
export function dupOf(inp: RunInput): Map<string, DupEntry[]> | null {
  if (!inp.dupcheck) return null;
  const out = new Map<string, DupEntry[]>();
  for (const m of inp.merges) {
    for (const g of m.groups ?? []) out.set(`${m.concept_id}|micro_concept|${g.group_id}`, []);
    for (const g of m.trap_groups ?? []) out.set(`${m.concept_id}|speed_trap|${g.group_id}`, []);
  }
  for (const p of inp.dupcheck.pairs) {
    for (const [x, y] of [[p.a, p.b], [p.b, p.a]] as const) {
      const list = out.get(`${x.concept_id}|${p.kind}|${x.group_id}`);
      if (list && !list.some((e) => e.concept_id === y.concept_id && e.group_id === y.group_id))
        list.push({ group_id: y.group_id, concept_id: y.concept_id, reason: p.reason.trim(), suggested_owner: p.suggested_owner });
    }
  }
  return out;
}

/** Checks against the CMS: concepts exist; existing_match and related ids are micro-concepts of that concept. */
export async function checkRunAgainstDb(tx: Tx, inp: RunInput): Promise<{ stops: string[]; skipped: boolean }> {
  const stops: string[] = [];
  const concepts = inp.run.scope.concepts;
  const found = new Set((await tx`select concept_id from cms.cms_concepts where concept_id = any(${concepts})`).map((r) => r.concept_id as string));
  for (const c of concepts) if (!found.has(c)) stops.push(`concept ${c} is not in the CMS`);
  const ids = [...new Set(inp.merges.flatMap((m) => [...(m.groups ?? []).map((g) => g.existing_match?.micro_id), ...(m.trap_groups ?? []).map((g) => g.related_micro_id)]).filter(Boolean) as string[])];
  const micro = new Map((ids.length ? await tx`select micro_id, concept_id, status from cms.cms_micro_concepts where micro_id = any(${ids})` : [])
    .map((r) => [r.micro_id as string, r as unknown as { concept_id: string; status: string }]));
  for (const m of inp.merges) {
    for (const g of m.groups ?? []) {
      const id = g.existing_match?.micro_id;
      if (!id) continue;
      const x = micro.get(id);
      if (!x) stops.push(`${m.concept_id} ${g.group_id}: existing_match ${id} is not in the CMS`);
      else if (x.concept_id !== m.concept_id) stops.push(`${m.concept_id} ${g.group_id}: existing_match ${id} belongs to ${x.concept_id}`);
    }
    for (const g of m.trap_groups ?? []) {
      if (!g.related_micro_id) continue;
      const x = micro.get(g.related_micro_id);
      if (!x) stops.push(`${m.concept_id} ${g.group_id}: related_micro_id ${g.related_micro_id} is not in the CMS`);
    }
  }
  const [r] = await tx`select run_id from cms.cms_discovery_runs where run_id = ${inp.run.run_id}`;
  const old = inp.run.supersedes;
  if (old) {
    const [o] = await tx`select run_id, status, superseded_by from cms.cms_discovery_runs where run_id = ${old}`;
    if (!o) stops.push(`supersedes ${old}: no such run in the CMS`);
    else if (o.status === 'superseded' && o.superseded_by !== inp.run.run_id) stops.push(`supersedes ${old}: already superseded by ${o.superseded_by}`);
    else if (o.status === 'closed') stops.push(`supersedes ${old}: that run is closed`);
  }
  return { stops, skipped: !!r };
}

export interface LoadResult { inserted: { runs: number; items: number; groups: number; reviews: number; imports: number };
  skipped: { items: number; groups: number }; importId: number | null;
  /** dup_of set (groups of this run, flagged ones = non-empty list); superseded = the earlier run marked superseded */
  dup: { set: number; flagged: number; pairs: number }; superseded: string | null }

/** The add-only write inside the caller's transaction. Re-running writes nothing (no audit rows either). */
/** merge v5: the keys (concept|model|kind|idx) of the items of dropped groups; they are not inserted. */
export function droppedItemKeys(dropped: DroppedEntry[] | undefined): Set<string> {
  return new Set((dropped ?? []).flatMap((d) => (d.items ?? []).map((i) => `${d.concept_id}|${LIST_MODEL[i.list]}|micro_concept|${i.index}`)));
}

export async function writeRun(tx: Tx, inp: RunInput, o: { gitCommit: string | null; reason: string }): Promise<LoadResult> {
  const res: LoadResult = { inserted: { runs: 0, items: 0, groups: 0, reviews: 0, imports: 0 }, skipped: { items: 0, groups: 0 }, importId: null,
    dup: { set: 0, flagged: 0, pairs: inp.dupcheck?.pairs.length ?? 0 }, superseded: null };
  const runId = inp.run.run_id;
  const items: { concept_id: string; model: string; kind: string; idx: number; payload: unknown; flags: unknown }[] = [];
  for (const m of ['claude', 'gemini'] as const) {
    const a = inp.answers[m]!;
    for (const c of a.concepts.filter((x) => inp.run.scope.concepts.includes(x.concept_id))) {
      const fl = a.flags?.[c.concept_id] ?? [];
      c.micro_concepts.forEach((p, i) => items.push({ concept_id: c.concept_id, model: m, kind: 'micro_concept', idx: i, payload: p,
        flags: fl.filter((f) => (f.kind === 'micro' && f.index === i) || f.kind === 'concept').map((f) => f.flag) }));
      c.speed_traps.forEach((p, i) => items.push({ concept_id: c.concept_id, model: m, kind: 'speed_trap', idx: i, payload: p,
        flags: fl.filter((f) => f.kind === 'trap' && f.index === i).map((f) => f.flag) }));
    }
  }
  const exRun = (await tx`select run_id from cms.cms_discovery_runs where run_id = ${runId}`).length > 0;
  const exItems = new Set((await tx`select concept_id || '|' || model || '|' || kind || '|' || idx as k from cms.cms_discovery_items where run_id = ${runId}`).map((r) => r.k as string));
  const exGroups = new Set((await tx`select concept_id || '|' || kind || '|' || group_id as k from cms.cms_discovery_groups where run_id = ${runId}`).map((r) => r.k as string));
  const dropKeys = droppedItemKeys(inp.dropped);
  const newItems = items.filter((i) => !exItems.has(`${i.concept_id}|${i.model}|${i.kind}|${i.idx}`) && !dropKeys.has(`${i.concept_id}|${i.model}|${i.kind}|${i.idx}`));
  const allGroups = inp.merges.flatMap((m) => [
    ...(m.groups ?? []).map((g) => ({ concept_id: m.concept_id, kind: 'micro_concept', g })),
    ...(m.trap_groups ?? []).map((g) => ({ concept_id: m.concept_id, kind: 'speed_trap', g })),
  ]);
  const newGroups = allGroups.filter((x) => !exGroups.has(`${x.concept_id}|${x.kind}|${x.g.group_id}`));
  res.skipped = { items: items.length - dropKeys.size - newItems.length, groups: allGroups.length - newGroups.length };
  const dups = dupOf(inp);
  const dupPending = !!dups && exRun && (await tx`select count(*)::int n from cms.cms_discovery_groups where run_id = ${runId} and dup_of is null`)[0]!.n > 0;
  const old = inp.run.supersedes ?? null;
  const supPending = !!old && (await tx`select 1 from cms.cms_discovery_runs where run_id = ${old} and status = 'loaded'`).length > 0;
  if (exRun && !newItems.length && !newGroups.length && !dupPending && !supPending) return res;

  const counts = { concepts: inp.run.scope.concepts.length, items: newItems.length, groups: newGroups.length, skipped: res.skipped,
    by_source: Object.fromEntries(SOURCES.map((s) => [s, newGroups.filter((x) => x.kind === 'micro_concept' && x.g.source === s).length])),
    traps: newGroups.filter((x) => x.kind === 'speed_trap').length, dup_pairs: res.dup.pairs, supersedes: old,
    ...(inp.dropped?.length ? { merge_dropped: inp.dropped.length } : {}) };
  const [imp] = await tx`insert into cms.cms_imports (kind, file_path, git_commit, file_hash, options, finished_at, result, counts)
    values ('discovery', ${inp.dir}, ${o.gitCommit}, ${inp.hash}, ${tx.json({ run_id: runId, what: o.reason } as never)}, now(), 'ok', ${tx.json(counts as never)}) returning import_id`;
  res.importId = Number(imp!.import_id); res.inserted.imports = 1;
  if (!exRun) {
    const notes = Object.fromEntries(inp.merges.map((m) => [m.concept_id, m.review_notes ?? []]));
    const spend = inp.run.spend ?? null;
    await tx`insert into cms.cms_discovery_runs (run_id, subject, scope, models, prompt_versions, spend_usd, spend, review_notes, import_id, created_by)
      values (${runId}, ${inp.run.subject}, ${tx.json(inp.run.scope as never)}, ${tx.json(inp.run.models as never)}, ${tx.json(inp.run.prompt_versions as never)},
              ${spend?.total ?? null}, ${spend ? tx.json(spend as never) : null}, ${tx.json(notes as never)}, ${res.importId}, ${inp.run.created_by ?? BY_LABEL})`;
    res.inserted.runs = 1;
  }
  if (newItems.length) {
    const ins = await tx`insert into cms.cms_discovery_items (run_id, concept_id, model, kind, idx, payload, flags)
      select ${runId}, x.concept_id, x.model, x.kind, x.idx, x.payload, x.flags
        from jsonb_to_recordset(${tx.json(newItems as never)}) as x(concept_id text, model text, kind text, idx int, payload jsonb, flags jsonb)
      on conflict (run_id, concept_id, model, kind, idx) do nothing returning item_id`;
    res.inserted.items = ins.length;
  }
  const itemIds = new Map((await tx`select item_id, concept_id, model, kind, idx from cms.cms_discovery_items where run_id = ${runId}`)
    .map((r) => [`${r.concept_id}|${r.model}|${r.kind}|${r.idx}`, Number(r.item_id)]));
  const rows = newGroups.map(({ concept_id, kind, g }) => {
    const refs = g.items.map((i) => ({ list: i.list, index: i.index, model: LIST_MODEL[i.list], item_id: itemIds.get(`${concept_id}|${LIST_MODEL[i.list]}|${kind}|${i.index}`)! }));
    const mg = g as MergeGroup, tg = g as MergeTrapGroup;
    return { concept_id, kind, group_id: g.group_id, source: g.source, chosen: kind === 'micro_concept' ? groupChosen(mg) : g.chosen, items: refs, item_ids: refs.map((r) => r.item_id),
      possible_match: (kind === 'micro_concept' ? mg.possible_match : tg.possible_match) ?? [],
      existing_match_micro_id: kind === 'micro_concept' ? mg.existing_match?.micro_id ?? null : null,
      existing_match: kind === 'micro_concept' && mg.existing_match ? { confidence: mg.existing_match.confidence, reason: mg.existing_match.reason } : null,
      related_micro_id: kind === 'speed_trap' ? tg.related_micro_id ?? null : null, link_strength: kind === 'speed_trap' ? tg.link_strength ?? null : null,
      reason: g.reason ?? null };
  });
  if (rows.some((r) => r.item_ids.some((x) => !x))) throw new Error('a group refers to an item that was not stored');
  const insG = rows.length ? await tx`insert into cms.cms_discovery_groups (run_id, concept_id, kind, group_id, source, chosen, items, item_ids, possible_match,
        existing_match_micro_id, existing_match, related_micro_id, link_strength, reason)
      select ${runId}, x.concept_id, x.kind, x.group_id, x.source, x.chosen, x.items, array(select jsonb_array_elements_text(x.item_ids)::bigint), x.possible_match,
             x.existing_match_micro_id, x.existing_match, x.related_micro_id, x.link_strength, x.reason
        from jsonb_to_recordset(${tx.json(rows as never)}) as x(concept_id text, kind text, group_id text, source text, chosen jsonb, items jsonb, item_ids jsonb,
             possible_match jsonb, existing_match_micro_id text, existing_match jsonb, related_micro_id text, link_strength text, reason text)
      on conflict (run_id, concept_id, kind, group_id) do nothing returning group_pk, concept_id, kind, group_id, source` : [];
  res.inserted.groups = insG.length;
  const audit = [
    ...(res.inserted.runs ? [{ t: 'cms_discovery_runs', id: runId, d: { after: { run_id: runId, scope: inp.run.scope, models: inp.run.models, prompt_versions: inp.run.prompt_versions } } }] : []),
    ...insG.map((g) => ({ t: 'cms_discovery_groups', id: `${runId} · ${g.concept_id} · ${g.group_id}`, d: { after: { kind: g.kind, source: g.source, status: 'pending' } } })),
  ];
  const insA = audit.length ? await tx`insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_label, import_id)
    select 'catalogue', x.t, x.id, 'create', ${o.reason}, x.d, ${BY_LABEL}, ${res.importId}
      from jsonb_to_recordset(${tx.json(audit as never)}) as x(t text, id text, d jsonb) returning review_id` : [];
  res.inserted.reviews = insA.length;

  // duplicate flags (0073): only where dup_of is still NULL, so a re-run changes nothing; the other group's pk is added for the screen
  if (dups) {
    const pk = new Map((await tx`select group_pk, concept_id, kind, group_id, dup_of is null as open from cms.cms_discovery_groups where run_id = ${runId}`)
      .map((r) => [`${r.concept_id}|${r.kind}|${r.group_id}`, { pk: Number(r.group_pk), open: r.open as boolean }]));
    const newKeys = new Set(newGroups.map((x) => `${x.concept_id}|${x.kind}|${x.g.group_id}`));
    const upd = [...dups].filter(([k]) => pk.get(k)?.open).map(([k, list]) => {
      const kind = k.split('|')[1]!;
      return { group_pk: pk.get(k)!.pk, key: k, fresh: newKeys.has(k),
        dup_of: list.map((e) => ({ group_pk: pk.get(`${e.concept_id}|${kind}|${e.group_id}`)?.pk ?? null, ...e })) };
    });
    if (upd.some((u) => u.dup_of.some((e) => e.group_pk == null))) throw new Error('a duplicate flag refers to a group that was not stored');
    if (upd.length) {
      await tx`update cms.cms_discovery_groups g set dup_of = x.dup_of
        from jsonb_to_recordset(${tx.json(upd.map(({ group_pk, dup_of }) => ({ group_pk, dup_of })) as never)}) as x(group_pk bigint, dup_of jsonb)
        where g.group_pk = x.group_pk and g.dup_of is null`;
      // groups loaded earlier get their own audit row; new groups were just audited as created
      const late = upd.filter((u) => !u.fresh);
      if (late.length) {
        const a = await tx`insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_label, import_id)
          select 'catalogue', 'cms_discovery_groups', x.id, 'edit_catalogue', ${o.reason}, x.d, ${BY_LABEL}, ${res.importId}
            from jsonb_to_recordset(${tx.json(late.map((u) => ({ id: `${runId} · ${u.key.split('|')[0]} · ${u.key.split('|')[2]}`,
              d: { dup_of: { before: null, after: u.dup_of } } })) as never)}) as x(id text, d jsonb) returning review_id`;
        res.inserted.reviews += a.length;
      }
    }
    res.dup.set = upd.length;
    res.dup.flagged = upd.filter((u) => u.dup_of.length > 0).length;
  }

  // the earlier run this one replaces (0073): status only; none of its groups or items is touched
  if (supPending) {
    const s = await tx`update cms.cms_discovery_runs set status = 'superseded', superseded_by = ${runId}, superseded_at = now()
      where run_id = ${old} and status = 'loaded' returning run_id`;
    if (s.length) {
      await tx`insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_label, import_id)
        values ('catalogue', 'cms_discovery_runs', ${old}, 'edit_catalogue', ${o.reason},
                ${tx.json({ status: { before: 'loaded', after: 'superseded' }, superseded_by: runId } as never)}, ${BY_LABEL}, ${res.importId})`;
      res.inserted.reviews += 1;
      res.superseded = old;
    }
  }
  return res;
}

export const readRunJson = readJson;

// ---------------------------------------------------------------- question step (0074; design v1.6, Sambit 17 Dec 2026)
// questions.py writes runs/<run id>/questions/questions.json after Sambit's review, for accepted groups only:
//   {run_id, status, prompt: {version, sha256}, model, questions: [{group_pk, group_id, concept_id, question: {stem, options,
//    correct, wrong_tags, needs_picture, picture_description, problem}, flags, call}], missing, failures, call_flags}
// npm run discovery:load-questions stores each question in cms_discovery_groups.question, only where it is still NULL, the
// group is an accepted micro-concept group of that run and its group id and concept match. Re-running writes nothing.
export const QUESTIONS_BY_LABEL = 'discovery:load-questions';
export const LETTERS = ['A', 'B', 'C', 'D'] as const;
export interface QuestionBody { stem: string; options: Record<string, string>; correct: string; wrong_tags: Record<string, string>;
  needs_picture?: boolean; picture_description?: string; option_pictures?: Record<string, string>; problem?: string }
export interface QuestionRow { group_pk: number; group_id: string; concept_id: string; question: QuestionBody; flags?: string[]; call?: string }
export interface QuestionsFile { run_id: string; status: string; prompt: { version: string; sha256: string }; model: string; at?: string; questions: QuestionRow[] }
export interface QuestionsInput { file: string; data: QuestionsFile; hash: string; stops: string[]; warnings: string[] }

/** The shape every stored question must have (also checked by db:verify). Returns the problems. */
export function questionShape(q: unknown): string[] {
  const out: string[] = [];
  const o = (q ?? {}) as Record<string, unknown>;
  if (typeof q !== 'object' || q === null || Array.isArray(q)) return ['not an object'];
  if (!String(o.stem ?? '').trim()) out.push('no stem');
  const opts = (o.options ?? {}) as Record<string, unknown>;
  const keys = Object.keys(opts).sort();
  if (keys.join() !== LETTERS.join() || LETTERS.some((k) => !String(opts[k] ?? '').trim())) out.push('needs exactly four options A to D');
  else if (new Set(LETTERS.map((k) => String(opts[k]).trim().toLowerCase())).size < 4) out.push('two options are the same');
  if (!LETTERS.includes(o.correct as never)) out.push(`correct must be a letter A to D (got ${JSON.stringify(o.correct)})`);
  else {
    const tags = (o.wrong_tags ?? {}) as Record<string, unknown>;
    const miss = LETTERS.filter((k) => k !== o.correct && !String(tags[k] ?? '').trim());
    if (miss.length) out.push(`no tag for wrong option(s) ${miss.join(', ')}`);
  }
  return out;
}

export function readQuestions(file: string, runId: string): QuestionsInput {
  const text = readFileSync(file, 'utf8');
  const data = JSON.parse(text) as QuestionsFile;
  const stops: string[] = [], warnings: string[] = [];
  if (data.run_id !== runId) stops.push(`${file}: run_id ${data.run_id} is not ${runId}`);
  if (!Array.isArray(data.questions)) stops.push(`${file}: no questions list`);
  if (!data.prompt?.version || !data.prompt?.sha256) stops.push(`${file}: no prompt version / sha256`);
  if (data.status !== 'ok') warnings.push(`${file}: status ${data.status} (some groups have no question yet; those stay without one)`);
  const seen = new Set<number>();
  for (const r of data.questions ?? []) {
    const k = `${r.concept_id}/${r.group_id} (group ${r.group_pk})`;
    if (!Number.isInteger(r.group_pk)) stops.push(`${k}: no group_pk`);
    if (seen.has(r.group_pk)) stops.push(`${k}: appears twice`);
    seen.add(r.group_pk);
    for (const p of questionShape(r.question)) stops.push(`${k}: ${p}`);
  }
  return { file, data, hash: createHash('sha256').update(text).digest('hex'), stops, warnings };
}

export interface QuestionsResult { set: number; skipped_has_question: number; reviews: number; importId: number | null; stops: string[] }

/** Checks against the CMS and the write, inside the caller's transaction. With stops nothing is written. */
export async function writeQuestions(tx: Tx, inp: QuestionsInput, o: { gitCommit: string | null; reason: string; write: boolean }): Promise<QuestionsResult> {
  const res: QuestionsResult = { set: 0, skipped_has_question: 0, reviews: 0, importId: null, stops: [] };
  const runId = inp.data.run_id;
  const pks = inp.data.questions.map((r) => r.group_pk);
  const rows = pks.length ? await tx`select group_pk::int as group_pk, run_id, concept_id, kind, group_id, status, question is not null as has_q
      from cms.cms_discovery_groups where group_pk = any(${pks})` : [];
  const by = new Map(rows.map((r) => [Number(r.group_pk), r]));
  const todo: QuestionRow[] = [];
  for (const r of inp.data.questions) {
    const g = by.get(r.group_pk);
    const k = `${r.concept_id}/${r.group_id} (group ${r.group_pk})`;
    if (!g) { res.stops.push(`${k}: no such group`); continue; }
    if (g.run_id !== runId) res.stops.push(`${k}: belongs to run ${g.run_id}`);
    if (g.kind !== 'micro_concept') res.stops.push(`${k}: not a micro-concept group`);
    if (g.group_id !== r.group_id || g.concept_id !== r.concept_id) res.stops.push(`${k}: the CMS has ${g.concept_id}/${g.group_id}`);
    if (g.status !== 'accepted') res.stops.push(`${k}: status ${g.status} (only accepted groups get a question)`);
    if (g.has_q) { res.skipped_has_question += 1; continue; }
    todo.push(r);
  }
  if (res.stops.length || !o.write || !todo.length) return res;
  const at = inp.data.at ?? new Date().toISOString();
  const payload = todo.map((r) => ({ group_pk: r.group_pk, id: `${runId} · ${r.concept_id} · ${r.group_id}`,
    q: { stem: r.question.stem, options: r.question.options, correct: r.question.correct, wrong_tags: r.question.wrong_tags,
      needs_picture: !!r.question.needs_picture, picture_description: r.question.picture_description ?? '', ...withOptionPictures(r.question.option_pictures, r.question.options),
      problem: (r.question.problem ?? '').trim(),
      flags: r.flags ?? [], model: inp.data.model, prompt_version: inp.data.prompt.version, prompt_sha256: inp.data.prompt.sha256, written_at: at } }));
  const [imp] = await tx`insert into cms.cms_imports (kind, file_path, git_commit, file_hash, options, finished_at, result, counts)
    values ('discovery', ${inp.file}, ${o.gitCommit}, ${inp.hash}, ${tx.json({ run_id: runId, what: o.reason, step: 'questions' } as never)}, now(), 'ok',
            ${tx.json({ questions: todo.length, skipped_has_question: res.skipped_has_question, flagged: todo.filter((r) => r.flags?.length).length } as never)})
    returning import_id`;
  res.importId = Number(imp!.import_id);
  const upd = await tx`update cms.cms_discovery_groups g set question = x.q
      from jsonb_to_recordset(${tx.json(payload as never)}) as x(group_pk bigint, q jsonb)
     where g.group_pk = x.group_pk and g.question is null and g.status = 'accepted' and g.run_id = ${runId} returning g.group_pk::int as group_pk`;
  res.set = upd.length;
  const done = new Set(upd.map((r) => Number(r.group_pk)));
  const a = done.size ? await tx`insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_label, import_id)
      select 'catalogue', 'cms_discovery_groups', x.id, 'edit_catalogue', ${o.reason}, x.d, ${QUESTIONS_BY_LABEL}, ${res.importId}
        from jsonb_to_recordset(${tx.json(payload.filter((p) => done.has(p.group_pk)).map((p) => ({ id: p.id, d: { question: { before: null, after: p.q } } })) as never)})
             as x(id text, d jsonb) returning review_id` : [];
  res.reviews = a.length;
  return res;
}

// ---------------------------------------------------------------- batch info (step 9, Sambit 17 Dec 2026; read-only)
// For the Mac batch runner (pipeline/batch_run.py --plan / --list-chapters): every active chapter of a subject with its
// non-retired concepts (the same set discovery:export-concepts exports for --chapters), their class range (classRange, as
// the export), and per concept the discovery runs that are NOT superseded and name it in their scope (those chapters are
// refused, so a loaded run is never repeated). SELECT only; the caller runs it in a READ ONLY transaction as cms_reader.
export interface BatchInfoRun { run_id: string; status: string }
export interface BatchInfoConcept { concept_id: string; class: number; class_low: number; class_high: number; topic_id: string; runs: BatchInfoRun[] }
export interface BatchInfoChapter { chapter_id: string; name: string; strand: string | null; sort: number; n_concepts: number;
  class_low: number | null; class_high: number | null; concepts: BatchInfoConcept[]; runs: BatchInfoRun[] }
export async function batchInfo(tx: Tx, subject: string): Promise<{ kind: 'discovery_batch_info'; subject: string; exported_at: string; chapters: BatchInfoChapter[] }> {
  const prefix = subject === 'math' ? 'MC' : subject === 'science' ? 'SC' : 'GC';
  const chapters = await tx`select ch.chapter_id, ch.name, s.name as strand, ch.sort from cms.cms_chapters ch left join cms.cms_strands s on s.strand_id = ch.strand_id
     where ch.status = 'active' and left(ch.chapter_id, 2) = ${prefix} order by ch.sort, ch.chapter_id`;
  const concepts = await tx`select c.concept_id, c.class, c.topic_id, t.chapter_id,
         (select max(tc.class) from cms.cms_topic_classes tc where tc.topic_id = c.topic_id)::int as topic_max_class
       from cms.cms_concepts c join cms.cms_topics t on t.topic_id = c.topic_id
      where c.subject = ${subject} and c.status <> 'retired' order by t.chapter_id, c.class, c.concept_id`;
  const runs = await tx`select r.run_id, r.status, x.concept_id from cms.cms_discovery_runs r
       cross join lateral jsonb_array_elements_text(coalesce(r.scope -> 'concepts', '[]')) as x(concept_id)
      where r.status <> 'superseded' order by r.run_id`;
  const runsOf = new Map<string, BatchInfoRun[]>();
  for (const r of runs) {
    const l = runsOf.get(r.concept_id as string) ?? [];
    l.push({ run_id: r.run_id as string, status: r.status as string });
    runsOf.set(r.concept_id as string, l);
  }
  return {
    kind: 'discovery_batch_info', subject, exported_at: new Date().toISOString(),
    chapters: chapters.map((ch) => {
      const cs: BatchInfoConcept[] = concepts.filter((c) => c.chapter_id === ch.chapter_id).map((c) => {
        const r = classRange({ class: c.class as number, topic_max_class: c.topic_max_class as number | null });
        return { concept_id: c.concept_id as string, class: c.class as number, class_low: r.low, class_high: r.high, topic_id: c.topic_id as string,
          runs: runsOf.get(c.concept_id as string) ?? [] };
      });
      const rs = [...new Map(cs.flatMap((c) => c.runs).map((r) => [r.run_id, r])).values()];
      return { chapter_id: ch.chapter_id as string, name: ch.name as string, strand: (ch.strand as string | null) ?? null, sort: ch.sort as number,
        n_concepts: cs.length, class_low: cs.length ? Math.min(...cs.map((c) => c.class_low)) : null,
        class_high: cs.length ? Math.max(...cs.map((c) => c.class_high)) : null, concepts: cs, runs: rs };
    }),
  };
}
