// School question → micro-concept mapping (migration 0081, Sambit 20 Dec 2026, Part A): the loader's plan.
// Input folder (on the Mac, written by tools/build_full.py links_file): loader/links-<model>.json (one record per link:
// run id, question id + version, original concept, decision, move kind, new concept, confidence, reason, role,
// association, key + key_hash, target), loader/low-confidence-<model>.json (no links: tentative ones only),
// snapshots/{library,question}-snapshot.json, data/concept_group.json (concept → v4 batch group).
// Pure functions here (unit tested); the database side is cms.cms_mapping_load_batch (0081). linkState mirrors
// cms.cms_mapping_link_state so a read-only dry run (cms_reader) reports what the load would write.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type postgres from 'postgres';

// The model id of a run, read from the meta.json of each runs/<model>-G<n> folder and from runs/driver-<model>.json (keys
// model_name, model_id, or a "model" that is more than the family name). null when the files do not say (Sambit 20 Dec 2026:
// never from report.md).
export function readModelName(dir: string, model: string): string | null {
  const runs = join(dir, 'runs');
  if (!existsSync(runs)) return null;
  const files = readdirSync(runs).filter((f) => f.startsWith(`${model}-G`)).map((f) => join(runs, f, 'meta.json')).concat(join(runs, `driver-${model}.json`));
  const found = new Set<string>();
  for (const f of files) {
    if (!existsSync(f)) continue;
    let j: Record<string, unknown>;
    try { j = JSON.parse(readFileSync(f, 'utf8')); } catch { continue; }
    for (const k of ['model_name', 'model_id', 'model']) {
      const v = j[k];
      if (typeof v === 'string' && v.trim() && v.trim().toLowerCase() !== model.toLowerCase()) found.add(v.trim());
    }
  }
  return found.size === 1 ? [...found][0]! : null;
}
export const textHash = (name: string | null | undefined, statement: string | null | undefined) =>
  createHash('sha256').update(`${name ?? ''}\n${statement ?? ''}`, 'utf8').digest('hex').slice(0, 16);
export const fileSha = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

export type Decision = 'own_concept' | 'moved' | 'new_skill' | 'low_confidence';
export type MoveKind = 'existing_secondary_concept' | 'within_group' | 'another_group';
export type Assoc = 'high' | 'medium' | 'low';
export type State = 'staged' | 'resolved' | 'review';

export interface FileLink { run_id: string; question_id: string; question_version: number; original_concept_id: string; decision: string;
  move_kind: string | null; new_concept_id: string | null; confidence: string; reason: string; multi_skill?: boolean; role: 'primary' | 'secondary';
  association: string; target_type: 'micro_concept' | 'discovery_group' | 'proposal'; key?: string; key_hash?: string; micro_id?: string;
  group_pk?: string | number; discovery_run_id?: string; concept_id?: string; group_id?: string; proposal_id?: string }
export interface FileProposal { run_id: string; proposal_id: string; title: string; statement: string; type: string; home_concept_id: string;
  questions: string[]; closest_existing?: Record<string, unknown> }
export interface LowConf { run_id: string; question_id: string; question_version: number; original_concept_id: string; decision: string;
  move_kind: string | null; new_concept_id: string | null; confidence: string; reason: string;
  tentative_primary: string | null; tentative_secondary: { key: string; association: string }[] }
export interface LinksFile { run_id: string; model: string; prompt: string; library_snapshot: string; question_snapshot: string; links: FileLink[]; proposals: FileProposal[] }

export interface PlanLink { role: 'primary' | 'secondary'; association: Assoc; position: number; target_kind: 'micro' | 'discovery_group' | 'proposal';
  micro_id: string | null; key: string | null; key_hash: string | null; group_pk: number | null; proposal_id: string | null; target_batch_group: number | null }
export interface PlanQuestion { question_id: string; question_version: number; batch_group: number | null; original_concept_id: string | null;
  decision: Decision; move_kind: MoveKind | null; via_dedupe: boolean; new_concept_id: string | null; confidence: Assoc; reason: string | null;
  tentative: { primary: string | null; secondary: { key: string; association: string }[] } | null; flags: string[]; links: PlanLink[] }

export interface MappingInput { dir: string; linksFile: string; model: string; modelName: string | null; modelNameSource: 'run_files' | 'by_hand' | null; runLabel: string; prompt: string; links: LinksFile; low: LowConf[];
  conceptGroup: Record<string, number>; libGroup: Record<string, number | null>; snapshotVersion: Record<string, number>;
  librarySnapshot: { file: string; sha256: string; taken?: string }; questionSnapshot: { file: string; sha256: string; taken?: string } }

export function normDecision(d: string): Decision {
  const x = d.trim().toLowerCase();
  if (x === 'own concept') return 'own_concept';
  if (x === 'moved') return 'moved';
  if (x === 'proposed new' || x === 'new skill') return 'new_skill';
  if (x === 'low confidence' || x === 'no answer') return 'low_confidence';
  throw new Error(`unknown decision "${d}"`);
}
export function normMove(k: string | null | undefined): { move_kind: MoveKind | null; via_dedupe: boolean } {
  if (!k) return { move_kind: null, via_dedupe: false };
  const x = k.toLowerCase();
  const via_dedupe = x.includes('via dedupe');
  if (x.startsWith('to existing secondary concept')) return { move_kind: 'existing_secondary_concept', via_dedupe };
  if (x.startsWith('within the group')) return { move_kind: 'within_group', via_dedupe };
  if (x.startsWith('to another group')) return { move_kind: 'another_group', via_dedupe };
  throw new Error(`unknown move kind "${k}"`);
}
const assoc = (a: string): Assoc => { if (a === 'high' || a === 'medium' || a === 'low') return a; throw new Error(`unknown association "${a}"`); };
export const groupOf = (s: string | undefined | null) => { const m = /^G?(\d+)$/i.exec(String(s ?? '').trim()); return m ? Number(m[1]) : null; };

/** The model id of a run: --model-name (set by hand, Sambit 20 Dec 2026) wins over the run files; null when neither says. */
export function modelId(byHand: string | null | undefined, fromFiles: string | null): { modelName: string | null; modelNameSource: 'run_files' | 'by_hand' | null } {
  const h = byHand?.trim();
  if (h) {
    if (!/^[a-z0-9][a-z0-9._-]{1,60}$/i.test(h)) throw new Error(`--model-name "${h}" is not a model id (letters, digits, . _ -)`);
    return { modelName: h, modelNameSource: 'by_hand' };
  }
  return fromFiles ? { modelName: fromFiles, modelNameSource: 'run_files' } : { modelName: null, modelNameSource: null };
}

/** The low-confidence file that goes with a links file: same folder, links-<x>.json → low-confidence-<x>.json. */
export const lowFileOf = (linksFile: string) => join(dirname(linksFile), basename(linksFile).replace(/^links-/, 'low-confidence-'));

/** The run's files: <dir>/loader/links-<model>.json, or a links file given by path (--links; Sambit 21 Dec 2026: the re-map files
 *  links-<model>-r2.json), with its low-confidence file beside it. Snapshots and data/ are read from dir. */
/** The loader's --links rule (Sambit 21 Dec 2026): the links file is required and given by path (no fallback to the R1 files of
 *  2026-12-20-mapping-full); it must exist and be named for the run's model (links-<model>…json). Returns the problem, or null. */
export function linksArgProblem(links: string | null, model: string, exists: (p: string) => boolean = existsSync): string | null {
  if (!links) return `--links <file> is required: the run's links file by path, e.g. --links ~/WitoScope/CMS-updates/2026-12-20-mapping-xgroup/loader/links-${model}-r2.json (there is no default).`;
  if (!exists(links)) return `--links ${links}: no such file.`;
  if (!new RegExp(`^links-${model}[-.].*\\.json$|^links-${model}\\.json$`).test(basename(links))) return `--links ${links}: the file name must start with links-${model} for --run ${model}.`;
  return null;
}

export function readInput(dir: string, model: string, o: { modelName?: string | null; linksFile?: string | null } = {}): MappingInput {
  const J = (p: string) => JSON.parse(readFileSync(p.startsWith('/') ? p : join(dir, p), 'utf8'));
  const linksFile = o.linksFile ?? join(dir, `loader/links-${model}.json`);
  const links = J(linksFile) as LinksFile;
  const low = J(lowFileOf(linksFile)) as LowConf[];
  const conceptGroup = J('data/concept_group.json') as Record<string, number>;
  const lib = J(links.library_snapshot) as { taken?: string; items: { key: string; group: number | null }[] };
  const qs = J(links.question_snapshot) as { taken?: string; questions: { question_id: string; current_version: number }[] };
  return { dir, linksFile, model, ...modelId(o.modelName, readModelName(dir, model)), runLabel: links.run_id, prompt: links.prompt, links, low, conceptGroup,
    libGroup: Object.fromEntries(lib.items.map((i) => [i.key, i.group ?? null])),
    snapshotVersion: Object.fromEntries(qs.questions.map((q) => [q.question_id, q.current_version])),
    librarySnapshot: { file: links.library_snapshot, sha256: fileSha(join(dir, links.library_snapshot)), taken: lib.taken },
    questionSnapshot: { file: links.question_snapshot, sha256: fileSha(join(dir, links.question_snapshot)), taken: qs.taken } };
}

/** File checks that stop a load: one run id, every record of a question agrees, one primary per question, known values. */
export function fileProblems(inp: MappingInput): string[] {
  const out: string[] = [];
  const runIds = new Set([...inp.links.links.map((l) => l.run_id), ...inp.low.map((l) => l.run_id), ...inp.links.proposals.map((p) => p.run_id)]);
  if (runIds.size !== 1 || !runIds.has(inp.runLabel)) out.push(`run ids in the files: ${[...runIds].join(', ')} (expected only ${inp.runLabel})`);
  if (!/^MAP-\d{4}-\d{2}-\d{2}-[a-z0-9][a-z0-9-]{1,40}$/.test(inp.runLabel)) out.push(`run label ${inp.runLabel} is not MAP-YYYY-MM-DD-<name>`);
  const byQ = new Map<string, FileLink[]>();
  for (const l of inp.links.links) byQ.set(l.question_id, [...(byQ.get(l.question_id) ?? []), l]);
  const props = new Set(inp.links.proposals.map((p) => p.proposal_id));
  for (const [q, ls] of byQ) {
    if (ls.filter((l) => l.role === 'primary').length !== 1) out.push(`${q}: ${ls.filter((l) => l.role === 'primary').length} primaries`);
    for (const k of ['question_version', 'decision', 'move_kind', 'confidence', 'reason', 'original_concept_id'] as const) {
      if (new Set(ls.map((l) => JSON.stringify(l[k]))).size > 1) out.push(`${q}: records disagree on ${k}`);
    }
    for (const l of ls) {
      try { normDecision(l.decision); normMove(l.move_kind); assoc(l.association); } catch (e) { out.push(`${q}: ${(e as Error).message}`); }
      if (l.target_type === 'proposal' && !props.has(l.proposal_id ?? '')) out.push(`${q}: proposal ${l.proposal_id} is not in the file`);
      if (l.target_type !== 'proposal' && !/^[0-9a-f]{16}$/.test(l.key_hash ?? '')) out.push(`${q}: link ${l.key} has no key hash`);
      if (l.target_type === 'discovery_group' && !(Number(l.group_pk) > 0)) out.push(`${q}: link ${l.key} has no group_pk`);
    }
  }
  for (const r of inp.low) {
    if (byQ.has(r.question_id)) out.push(`${r.question_id}: both linked and low confidence`);
    try { if (normDecision(r.decision) !== 'low_confidence') out.push(`${r.question_id}: in the low-confidence file with decision ${r.decision}`); } catch (e) { out.push((e as Error).message); }
  }
  return out;
}

/** The plan for every question of the files (optionally one batch group), in question order. */
export function buildPlan(inp: MappingInput, o: { group?: number | null } = {}): { questions: PlanQuestion[]; proposals: FileProposal[] } {
  const byQ = new Map<string, FileLink[]>();
  for (const l of inp.links.links) byQ.set(l.question_id, [...(byQ.get(l.question_id) ?? []), l]);
  const propById = new Map(inp.links.proposals.map((p) => [p.proposal_id, p]));
  const questions: PlanQuestion[] = [];
  const inGroup = (concept: string) => o.group == null || inp.conceptGroup[concept] === o.group;
  for (const [qid, ls] of byQ) {
    const h = ls[0]!;
    if (!inGroup(h.original_concept_id)) continue;
    const mv = normMove(h.move_kind);
    const flags: string[] = [];
    const seen = new Set<string>();
    const links: PlanLink[] = [];
    const ordered = [...ls.filter((l) => l.role === 'primary'), ...ls.filter((l) => l.role === 'secondary')];
    for (const l of ordered) {
      const tk = l.target_type === 'micro_concept' ? 'micro' : l.target_type;
      const ident = tk === 'micro' ? `m:${l.micro_id ?? l.key}` : tk === 'discovery_group' ? `g:${l.group_pk}` : `p:${l.proposal_id}`;
      if (seen.has(ident)) { flags.push(`duplicate_target_dropped: ${l.key ?? l.proposal_id} (${l.role}, ${l.association})`); continue; }
      seen.add(ident);
      const p = tk === 'proposal' ? propById.get(l.proposal_id!) : undefined;
      links.push({ role: l.role, association: assoc(l.association), position: l.role === 'primary' ? 0 : links.filter((x) => x.role === 'secondary').length + 1,
        target_kind: tk, micro_id: tk === 'micro' ? (l.micro_id ?? l.key!) : null, key: tk === 'proposal' ? null : (l.key ?? null),
        key_hash: tk === 'proposal' ? textHash(p!.title, p!.statement) : (l.key_hash ?? null),
        group_pk: tk === 'discovery_group' ? Number(l.group_pk) : null, proposal_id: tk === 'proposal' ? l.proposal_id! : null,
        target_batch_group: tk === 'proposal' ? null : (inp.libGroup[l.key ?? ''] ?? null) });
    }
    questions.push({ question_id: qid, question_version: h.question_version, batch_group: inp.conceptGroup[h.original_concept_id] ?? null,
      original_concept_id: h.original_concept_id ?? null, decision: normDecision(h.decision), move_kind: mv.move_kind, via_dedupe: mv.via_dedupe,
      new_concept_id: h.new_concept_id ?? null, confidence: assoc(h.confidence), reason: h.reason ?? null, tentative: null, flags, links });
  }
  for (const r of inp.low) {
    if (!inGroup(r.original_concept_id)) continue;
    const mv = normMove(r.move_kind);
    questions.push({ question_id: r.question_id, question_version: r.question_version, batch_group: inp.conceptGroup[r.original_concept_id] ?? null,
      original_concept_id: r.original_concept_id ?? null, decision: 'low_confidence', move_kind: mv.move_kind, via_dedupe: mv.via_dedupe,
      new_concept_id: r.new_concept_id ?? null, confidence: assoc(r.confidence), reason: r.reason ?? null,
      tentative: { primary: r.tentative_primary ?? null, secondary: r.tentative_secondary ?? [] }, flags: [], links: [] });
  }
  questions.sort((a, b) => a.question_id.localeCompare(b.question_id));
  const used = new Set(questions.flatMap((q) => q.links.filter((l) => l.proposal_id).map((l) => l.proposal_id!)));
  return { questions, proposals: inp.links.proposals.filter((p) => used.has(p.proposal_id)) };
}

// ---------------------------------------------------------------- the state of a link (mirror of cms.cms_mapping_link_state)
export interface TargetRow { target_kind: 'micro' | 'discovery_group'; key: string; group_pk: number | null; status: string; micro_id: string | null; text_hash: string; run_superseded: boolean }
export interface QuestionRow { question_id: string; current_version: number | null; retired: boolean }
export interface World { question(id: string): QuestionRow | undefined; micro(id: string): TargetRow | undefined; group(pk: number): TargetRow | undefined;
  /** an existing proposal's discovery group (undefined: not stored yet) */ proposalGroup(proposalId: string): number | null | undefined; runActive: boolean }
export interface LinkState { state: State; reason: string | null; resolved_micro_id: string | null; via?: 'direct' | 'existing' }

export function linkState(l: PlanLink, q: { question_id: string; question_version: number }, w: World): LinkState {
  const R = (reason: string): LinkState => ({ state: 'review', reason, resolved_micro_id: null });
  const qr = w.question(q.question_id);
  if (qr?.retired) return R('question retired');
  if (qr?.current_version !== q.question_version) return R(`question version changed (mapped v${q.question_version}, now v${qr?.current_version ?? null})`);
  if (l.target_kind === 'micro') {
    const m = w.micro(l.micro_id!);
    if (!m) return R('micro-concept not found');
    if (m.status === 'retired') return R(`${l.micro_id} is retired`);
    if (m.text_hash !== l.key_hash) return R(`${l.micro_id} text changed since mapping`);
    return { state: 'resolved', reason: null, resolved_micro_id: l.micro_id, via: 'direct' };
  }
  let gpk = l.group_pk;
  if (l.target_kind === 'proposal') {
    const pg = w.proposalGroup(l.proposal_id!);
    if (pg === undefined) return { state: 'staged', reason: null, resolved_micro_id: null };   // new: a pending group of the same text (active run) or none
    if (pg === null) return { state: 'staged', reason: null, resolved_micro_id: null };
    gpk = pg;
  }
  const g = w.group(gpk!);
  if (!g) return R(`discovery group ${gpk} not found`);
  if (l.target_kind === 'discovery_group' && g.key !== l.key) return R(`key ${l.key} does not match group ${gpk} (${g.key})`);
  if (g.status === 'rejected') return R('discovery group rejected');
  if (g.status === 'pending') {
    if (g.run_superseded) return R('discovery run superseded');
    if (l.key_hash && g.text_hash !== l.key_hash) return R('discovery group text changed since mapping');
    return { state: 'staged', reason: null, resolved_micro_id: null };
  }
  const m = g.micro_id ? w.micro(g.micro_id) : undefined;
  if (!m || m.status === 'retired') return R(`group accepted, but ${g.micro_id ?? '?'} is missing or retired`);
  if (g.status === 'accepted_existing') return { state: 'resolved', reason: null, resolved_micro_id: g.micro_id, via: 'existing' };   // Sambit chose the MCR
  if (!l.key_hash || m.text_hash !== l.key_hash) return R(`group accepted as ${g.micro_id} with a changed text`);
  return { state: 'resolved', reason: null, resolved_micro_id: g.micro_id, via: 'direct' };
}
/** What the load does with the run's model id: nothing, set it (the run exists without one), or stop (it has another). */
export function modelIdAction(runExists: boolean, stored: string | null, given: string | null): 'none' | 'set' | 'conflict' {
  if (!runExists || !given || stored === given) return 'none';
  return stored ? 'conflict' : 'set';
}
/** Review reasons grouped as the database groups them (numbers and ids → #). */
export const reasonKey = (r: string) => r.replace(/(MCR-[0-9]+|v[0-9]+|[0-9]+)/g, '#');

export interface DryReport { questions: number; mappings_existing: number; mappings_new: number; low_confidence: number; links_new: number;
  staged: number; resolved: number; resolved_existing: number; review: number; review_reasons: Record<string, number>; activated: number; left_inactive: number;
  flag_version: number; flag_text: number; flag_over_secondary: number; duplicate_dropped: number; proposals_new: number; proposals_existing: number;
  discovery_groups_new: number; missing_questions: string[]; snapshot_version_differs: number; by_target: Record<string, number>; by_association: Record<string, number>;
  flags_new: number; flags_existing: number }

/** Per question: does any link go to review for a stale version or a changed text (the loader prints this for flagged questions). */
export function questionIssues(q: PlanQuestion, w: World): { stale: boolean; text: boolean; review: number } {
  let stale = false, text = false, review = 0;
  for (const l of q.links) {
    const s = linkState(l, q, w);
    if (s.state !== 'review') continue;
    review++;
    if (s.reason!.startsWith('question version changed')) stale = true;
    if (/text changed|text differs/.test(s.reason!)) text = true;
  }
  return { stale, text, review };
}

/** What cms_mapping_load_batch would write for these questions, from the database as it is (reads only). */
export function dryRun(plan: { questions: PlanQuestion[]; proposals: FileProposal[]; flags?: { question_id: string }[] }, w: World & {
  mapped(qid: string): boolean; activeElsewhere(qid: string): boolean; proposalExists(pid: string): boolean; snapshotVersion(qid: string): number | undefined;
  flagExists?(qid: string): boolean }, maxSecondary: number): DryReport {
  const r: DryReport = { questions: plan.questions.length, mappings_existing: 0, mappings_new: 0, low_confidence: 0, links_new: 0, staged: 0, resolved: 0, resolved_existing: 0, review: 0,
    review_reasons: {}, activated: 0, left_inactive: 0, flag_version: 0, flag_text: 0, flag_over_secondary: 0, duplicate_dropped: 0,
    proposals_new: 0, proposals_existing: 0, discovery_groups_new: 0, missing_questions: [], snapshot_version_differs: 0, by_target: {}, by_association: {},
    flags_new: 0, flags_existing: 0 };
  for (const f of plan.flags ?? []) { if (w.flagExists?.(f.question_id)) r.flags_existing++; else r.flags_new++; }
  for (const p of plan.proposals) { if (w.proposalExists(p.proposal_id)) r.proposals_existing++; else { r.proposals_new++; if (w.runActive) r.discovery_groups_new++; } }
  for (const q of plan.questions) {
    if (!w.question(q.question_id)) { r.missing_questions.push(q.question_id); continue; }
    if (w.snapshotVersion(q.question_id) !== undefined && w.snapshotVersion(q.question_id) !== q.question_version) r.snapshot_version_differs++;
    if (w.mapped(q.question_id)) { r.mappings_existing++; continue; }
    r.mappings_new++;
    if (q.decision === 'low_confidence') r.low_confidence++;
    if (w.runActive && !w.activeElsewhere(q.question_id)) r.activated++; else r.left_inactive++;
    if (q.links.filter((l) => l.role === 'secondary').length > maxSecondary) r.flag_over_secondary++;
    if (q.flags.some((f) => f.startsWith('duplicate_target_dropped'))) r.duplicate_dropped++;
    let stale = false, text = false;
    for (const l of q.links) {
      const s = linkState(l, q, w);
      r.links_new++; r[s.state]++;
      if (s.via === 'existing') r.resolved_existing++;
      r.by_target[l.target_kind] = (r.by_target[l.target_kind] ?? 0) + 1;
      r.by_association[`${l.role} ${l.association}`] = (r.by_association[`${l.role} ${l.association}`] ?? 0) + 1;
      if (s.state === 'review') {
        r.review_reasons[reasonKey(s.reason!)] = (r.review_reasons[reasonKey(s.reason!)] ?? 0) + 1;
        if (s.reason!.startsWith('question version changed')) stale = true;
        if (/text changed|text differs/.test(s.reason!)) text = true;
      }
    }
    if (stale) r.flag_version++;
    if (text) r.flag_text++;
  }
  return r;
}

/** The payload of one cms_mapping_load_batch call. */
export function payload(inp: MappingInput, plan: { questions: PlanQuestion[]; proposals: FileProposal[]; flags?: unknown[]; flagsSource?: unknown },
  o: { active: boolean; importId: number | null; by: string; maxSecondary: number; note?: string }) {
  return { run: { label: inp.runLabel, model: inp.model, model_name: inp.modelName, model_name_source: inp.modelNameSource, prompt_version: inp.prompt,
      library_snapshot: inp.librarySnapshot, question_snapshot: inp.questionSnapshot, active: o.active, note: o.note ?? null },
    import_id: o.importId, by: o.by, max_secondary: o.maxSecondary,
    proposals: plan.proposals.map((p) => ({ proposal_id: p.proposal_id, title: p.title, statement: p.statement, type: p.type, home_concept_id: p.home_concept_id,
      questions: p.questions, closest_existing: p.closest_existing ?? null })),
    questions: plan.questions, review_flags: plan.flags ?? [], review_flags_source: plan.flagsSource ?? null };
}

// ---------------------------------------------------------------- what the database holds now (reads only; cms_reader is enough)
type Tx = postgres.Sql | postgres.TransactionSql;
export type DryWorld = World & Parameters<typeof dryRun>[1];
export async function loadWorld(sql: Tx, inp: Pick<MappingInput, 'runLabel' | 'model' | 'prompt' | 'librarySnapshot' | 'questionSnapshot' | 'snapshotVersion'>,
  qids: string[], active: boolean): Promise<{ w: DryWorld; maxSecondary: number; runExists: boolean; runModelName: string | null }> {
  const qs = await sql<QuestionRow[]>`select question_id, current_version, retired_at is not null as retired from cms.cms_questions where question_id = any (${qids})`;
  const targets = await sql<TargetRow[]>`select target_kind, key, group_pk::int as group_pk, status, micro_id, text_hash, run_superseded from cms.cms_mapping_targets`;
  const [run] = await sql<{ run_id: number; is_active: boolean; model: string; prompt_version: string; lib: string; qsn: string; model_name: string | null }[]>`
    select run_id::int, is_active, model, prompt_version, model_name, library_snapshot ->> 'sha256' as lib, question_snapshot ->> 'sha256' as qsn
      from cms.cms_mapping_runs where run_label = ${inp.runLabel}`;
  if (run && (run.model !== inp.model || run.prompt_version !== inp.prompt || run.lib !== inp.librarySnapshot.sha256 || run.qsn !== inp.questionSnapshot.sha256)) {
    throw new Error(`mapping run ${inp.runLabel} exists with another model, prompt or snapshot: give the new run its own label`);
  }
  const mapped = run ? new Set((await sql`select question_id from cms.cms_question_mappings where run_id = ${run.run_id}`).map((r) => r.question_id as string)) : new Set<string>();
  const activeElsewhere = new Set((await sql`select m.question_id from cms.cms_question_mappings m join cms.cms_mapping_runs r on r.run_id = m.run_id
      where m.is_active and r.run_label <> ${inp.runLabel} and m.question_id = any (${qids})`).map((r) => r.question_id as string));
  const props = run ? new Map((await sql`select proposal_id, group_pk::int as group_pk from cms.cms_mapping_proposals where run_id = ${run.run_id}`)
    .map((r) => [r.proposal_id as string, (r.group_pk as number | null) ?? null])) : new Map<string, number | null>();
  const [cfg] = await sql`select (value #>> '{}')::int as n from cms.cms_config where key = 'mapping_max_secondary'`;
  const flagged = new Set((await sql`select question_id from cms.cms_mapping_review_flags where question_id = any (${qids})`).map((r) => r.question_id as string));
  const Q = new Map(qs.map((q) => [q.question_id, q]));
  const M = new Map(targets.filter((t) => t.target_kind === 'micro').map((t) => [t.key, t]));
  const G = new Map(targets.filter((t) => t.target_kind === 'discovery_group').map((t) => [t.group_pk!, t]));
  const w: DryWorld = {
    question: (id) => Q.get(id), micro: (id) => M.get(id), group: (pk) => G.get(pk),
    proposalGroup: (pid) => (props.has(pid) ? props.get(pid)! : undefined), runActive: run ? run.is_active : active,
    mapped: (q) => mapped.has(q), activeElsewhere: (q) => activeElsewhere.has(q), proposalExists: (pid) => props.has(pid),
    snapshotVersion: (q) => inp.snapshotVersion[q], flagExists: (q) => flagged.has(q) };
  return { w, maxSecondary: Number(cfg?.n ?? 4), runExists: !!run, runModelName: run?.model_name ?? null };
}
