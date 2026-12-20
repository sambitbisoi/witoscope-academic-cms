import { withOptionPictures } from '../../shared/option-pictures.ts';
// Micro-concepts build step 5 (16 Dec 2026): pure logic of the Discovery review screen (filters, labels, route, samples).
// Step 6 (0073): the possible-duplicate flags (dup_of), their filter and jump link, and superseded runs hidden by default.
// Step 6 design v1.6 (17 Dec 2026): items carry a worked example (no sample); the merge picks one item ("use") whose text the
// group keeps. examplesOf gives each model's example side by side; 0074 adds the written question per accepted group.

export type DiscTab = 'micro' | 'traps';
/** group: the group_pk to scroll to (the possible-duplicate jump link); only in the hash when set. */
export interface DiscRoute { run: string | null; concept: string | null; tab: DiscTab; group?: number | null }
export function parseDiscRoute(qs: URLSearchParams): DiscRoute {
  const ok = (x: string | null, re: RegExp) => (x && re.test(x) ? x : null);
  const r: DiscRoute = { run: ok(qs.get('run'), /^[A-Za-z0-9][A-Za-z0-9._-]{2,80}$/), concept: ok(qs.get('concept'), /^[A-Za-z0-9-]{2,40}$/), tab: qs.get('tab') === 'traps' ? 'traps' : 'micro' };
  const g = ok(qs.get('group'), /^[1-9][0-9]{0,15}$/);
  if (g) r.group = Number(g);
  return r;
}
export function discHash(r: Partial<DiscRoute>) {
  const p = new URLSearchParams();
  if (r.run) p.set('run', r.run);
  if (r.concept) p.set('concept', r.concept);
  if (r.tab === 'traps') p.set('tab', 'traps');
  if (r.group) p.set('group', String(r.group));
  const s = p.toString();
  return `#/micro-concepts/discovery${s ? `?${s}` : ''}`;
}

export type Source = 'both' | 'claude_only' | 'gemini_only';
export const SOURCE_LABEL: Record<Source, string> = { both: 'Both', claude_only: 'Claude only', gemini_only: 'Gemini only' };
export const GROUP_STATUS_LABEL: Record<string, string> = { pending: 'Pending', accepted: 'Accepted', accepted_existing: 'Accepted as existing', rejected: 'Rejected' };
export const MAX_MICRO = 12;

export interface DiscRun { run_id: string; subject: string; scope: { chapters: string[]; concepts: string[] }; models: Record<string, string | null>;
  prompt_versions: Record<string, { version: string; sha256: string }>; status: string; spend_usd: number | null; created_at: string; created_by: string;
  superseded_by?: string | null; superseded_at?: string | null;
  /** 0081: 'mapping' = the proposals a mapping run made while mapping school questions to micro-concepts */
  origin?: 'discovery' | 'mapping' }
export interface DiscConcept { run_id: string; concept_id: string; concept_name: string; concept_class: number; n_groups: number; n_both: number; n_claude_only: number;
  n_gemini_only: number; n_pending: number; n_existing_match: number; n_possible_match: number; n_traps: number; n_traps_pending: number; n_micro_in_cms: number; review_notes: string[];
  n_dup?: number; n_traps_dup?: number;
  /** 0075 */
  n_accepted?: number; n_rejected?: number; n_no_record?: number; n_problem?: number }
/** A model's sample question. v1.5 (compact): options {A: …, D: …}, correct = a letter, wrong_tags {letter: short tag}.
 *  Earlier runs: options as a list, wrong_answers with the failure behind each value, a solution. */
export interface Sample { format?: string; stem?: string; options?: (string | number)[] | Record<string, string | number>; correct?: string | number;
  accepted_answers?: (string | number)[]; solution?: string; wrong_answers?: { value: string | number; from_failure: string }[]; wrong_tags?: Record<string, string>;
  needs_picture?: boolean; picture_description?: string }
export interface SampleOption { letter: string; text: string; correct: boolean; tag: string | null }
/** The options of a sample in one compact shape (letter, text, correct, the tag of a wrong option), for both formats. */
export function sampleOptions(s: Sample | null): SampleOption[] {
  if (!s?.options) return [];
  const pairs: [string, string][] = Array.isArray(s.options)
    ? s.options.map((o, i) => [String.fromCharCode(65 + i), String(o).replace(/^[A-D]\)\s*/, '')])
    : Object.entries(s.options).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, String(v)]);
  const corr = String(s.correct ?? '').trim();
  return pairs.map(([letter, text]) => {
    const correct = corr === letter || corr === text;
    const old = (s.wrong_answers ?? []).find((w) => String(w.value) === letter || String(w.value) === text);
    return { letter, text, correct, tag: correct ? null : s.wrong_tags?.[letter] ?? old?.from_failure ?? null };
  });
}
export interface DiscItem { item_id: number; concept_id: string; model: 'claude' | 'gemini'; kind: 'micro_concept' | 'speed_trap'; idx: number; payload: Record<string, unknown> & { sample?: Sample }; flags: string[] }
export interface DiscGroup { group_pk: number; run_id: string; concept_id: string; kind: 'micro_concept' | 'speed_trap'; group_id: string; source: Source;
  chosen: Record<string, unknown>; items: { list: 'A' | 'B'; model: 'claude' | 'gemini'; index: number; item_id: number }[]; item_ids: number[];
  possible_match: { group_id: string; reason?: string }[]; existing_match_micro_id: string | null; existing_match: { confidence?: string; reason?: string } | null;
  related_micro_id: string | null; link_strength: 'mapped' | 'partial' | null; reason: string | null; status: string; edited: Record<string, unknown> | null;
  decided_at: string | null; note: string | null; result_micro_id: string | null; result_spt_id: string | null;
  /** 0078 images phase 1: the group's picture state (null = no picture asked for) */
  image_status?: string | null;
  /** 0073: NULL = the run had no duplicate check; [] = checked, no flag */
  dup_of?: DupFlag[] | null;
  /** 0074 / 0075: the question written with the merged record (any group not rejected); NULL / absent = none yet */
  question?: GroupQuestion | null;
  /** 0075: the merged record as the model wrote it (never edited) and Sambit's edits over it */
  final?: GroupFinal | null; review_edits?: Record<string, unknown> | null }
/** 0075: the merged record (record-prompt.md / trap-record-prompt.md v1). */
export interface GroupFinal { name?: string; statement?: string; example?: string; scenario?: string; clue?: string; lengthy_way?: string; quick_way?: string; holds_when?: string; rule?: string;
  note?: string; problem?: string; flags?: string[]; model?: string; prompt_version?: string; written_at?: string }
/** 0074: a group's written question (questions-prompt.md v1): options A to D, the correct letter, a tag on every wrong option. */
export interface GroupQuestion { stem: string; options: Record<string, string>; correct: string; wrong_tags: Record<string, string>; needs_picture?: boolean;
  picture_description?: string; option_pictures?: Record<string, string>; quick_check?: string; problem?: string; flags?: string[]; model?: string; prompt_version?: string; written_at?: string }
export interface DupFlag { group_pk: number | null; group_id: string; concept_id: string; reason: string; suggested_owner: string }

export interface DiscFilters { source: string; type: string; ceiling: string; pending: boolean; possible: boolean; existing: boolean; dup: boolean; noRecord: boolean; problem: boolean }
export const NO_DISC_FILTERS: DiscFilters = { source: '', type: '', ceiling: '', pending: false, possible: false, existing: false, dup: false, noRecord: false, problem: false };
export const anyDiscFilter = (f: DiscFilters) => !!(f.source || f.type || f.ceiling || f.pending || f.possible || f.existing || f.dup || f.noRecord || f.problem);
export const dupFlags = (g: Pick<DiscGroup, 'dup_of'>): DupFlag[] => (Array.isArray(g.dup_of) ? g.dup_of : []);
export function groupMatches(g: DiscGroup, f: DiscFilters): boolean {
  if (f.source && g.source !== f.source) return false;
  if (f.pending && g.status !== 'pending') return false;
  if (f.dup && dupFlags(g).length === 0) return false;     // possible duplicate: micro-concept and speed-trap groups alike
  if (f.noRecord && g.final) return false;                 // 0075: no merged record yet
  if (f.problem && !problemOf(g).length) return false;     // 0075: a record note or a problem
  if (g.kind === 'speed_trap') return true;   // type, ceiling, possible / existing match are micro-concept filters only (the trap link is never a filter)
  if (f.type && g.chosen.type !== f.type) return false;
  if (f.ceiling && g.chosen.ceiling !== f.ceiling) return false;
  if (f.possible && !(g.possible_match?.length > 0)) return false;
  if (f.existing && !g.existing_match_micro_id) return false;
  return true;
}
/** G1, G2, … G10 in number order; the base skill first. */
export function sortGroups(gs: DiscGroup[]): DiscGroup[] {
  const n = (g: DiscGroup) => Number(g.group_id.replace(/\D/g, '')) || 0;
  return [...gs].sort((a, b) => Number(b.chosen.type === 'base_skill') - Number(a.chosen.type === 'base_skill') || n(a) - n(b) || a.group_id.localeCompare(b.group_id));
}
export const over12 = (cs: DiscConcept[]) => cs.filter((c) => c.n_groups > MAX_MICRO);

/** The samples of a group's items, Claude's first (side by side when both models have one). */
export function samplesOf(g: DiscGroup, items: DiscItem[]): { model: 'claude' | 'gemini'; idx: number; sample: Sample | null; flags: string[] }[] {
  const by = new Map(items.map((i) => [i.item_id, i]));
  return g.item_ids.map((id) => by.get(id)).filter((x): x is DiscItem => !!x)
    .sort((a, b) => Number(a.model === 'gemini') - Number(b.model === 'gemini') || a.idx - b.idx)
    .map((i) => ({ model: i.model, idx: i.idx, sample: (i.payload.sample as Sample) ?? null, flags: i.flags ?? [] }));
}
/** v1.6: each model's worked example for the group (Claude's first); used = the item the merge chose ("use"), whose text the group keeps. */
export interface ExampleRow { model: 'claude' | 'gemini'; idx: number; example: string; needs_picture: boolean; flags: string[]; used: boolean }
export function examplesOf(g: DiscGroup, items: DiscItem[]): ExampleRow[] {
  const by = new Map(items.map((i) => [i.item_id, i]));
  const from = g.chosen.from as string | undefined, useIdx = g.chosen.use_index as number | undefined;
  return g.items.map((r) => ({ r, i: by.get(r.item_id) })).filter((x): x is { r: DiscGroup['items'][number]; i: DiscItem } => !!x.i && typeof x.i.payload.example === 'string')
    .sort((a, b) => Number(a.i.model === 'gemini') - Number(b.i.model === 'gemini') || a.i.idx - b.i.idx)
    .map(({ r, i }) => ({ model: i.model, idx: i.idx, example: String(i.payload.example), needs_picture: i.payload.needs_picture === true, flags: i.flags ?? [],
      used: from != null ? r.list === from && r.index === useIdx : String(i.payload.example) === String(g.chosen.example ?? '') }));
}
/** The question's options with the correct one marked and the tag of each wrong one. */
export const questionOptions = (q: GroupQuestion | null | undefined): SampleOption[] =>
  q ? sampleOptions({ options: q.options, correct: q.correct, wrong_tags: q.wrong_tags }) : [];
/** v1.5: the discovery models wrote no name and no type, so the group's name and type come from the merge. */
/** Step 10 (record prompt v2, Sambit 18 Dec 2026): the micro-concept example is written as "Question: … Answer: … Right way: …
 *  Common wrong way: …" ("Watch for: …" for a base skill). Returns the four parts in that order, or null for any other shape
 *  (older records, edited text): the card then shows the example as one paragraph, as before. */
export function exampleParts(text: string): { label: string; text: string }[] | null {
  const m = /^\s*Question:\s*([\s\S]+?)\s*Answer:\s*([\s\S]+?)\s*Right way:\s*([\s\S]+?)\s*(Common wrong way|Watch for):\s*([\s\S]+?)\s*$/.exec(text ?? '');
  if (!m || [m[1], m[2], m[3], m[5]].some((x) => !x!.trim())) return null;
  return [{ label: 'Question', text: m[1]! }, { label: 'Answer', text: m[2]! }, { label: 'Right way', text: m[3]! }, { label: m[4]!, text: m[5]! }];
}
/** The title comes from the merged record (record v2) unless Sambit edited it: then "name and type by the merge" is not shown. */
export const titleFromRecord = (g: Pick<DiscGroup, 'final' | 'review_edits'>): boolean =>
  !('name' in (g.review_edits ?? {})) && nonEmpty((g.final as Record<string, unknown> | null)?.name);
export function namedByMerge(g: DiscGroup, items: DiscItem[]): boolean {
  const own = items.filter((i) => g.item_ids.includes(i.item_id));
  return own.length > 0 && own.every((i) => !('name' in i.payload) && !('type' in i.payload));
}
export function trapItemsOf(g: DiscGroup, items: DiscItem[]) {
  const by = new Map(items.map((i) => [i.item_id, i]));
  return g.item_ids.map((id) => by.get(id)).filter((x): x is DiscItem => !!x).sort((a, b) => Number(a.model === 'gemini') - Number(b.model === 'gemini'));
}
/** The trap's suggested micro-concept link as small info text (never reviewed, never a filter). */
export const linkText = (g: Pick<DiscGroup, 'related_micro_id' | 'link_strength'>) =>
  !g.related_micro_id ? null : g.link_strength === 'partial' ? `partial to ${g.related_micro_id}` : `mapped to ${g.related_micro_id}`;
export function outcomeText(g: DiscGroup): string | null {
  if (g.status === 'accepted') return g.kind === 'speed_trap' ? `Accepted as ${g.result_spt_id}` : `Accepted as ${g.result_micro_id}`;
  if (g.status === 'accepted_existing') return `Accepted as existing ${g.result_micro_id}`;
  if (g.status === 'rejected') return `Rejected${g.note ? `: ${g.note}` : ''}${g.kind === 'speed_trap' ? (g.result_spt_id ? ` · ${g.result_spt_id} retired` : '')
    : g.result_micro_id ? ` · ${g.result_micro_id} retired` : ''}`;
  return null;
}
/** The edits to send: only fields that differ from the chosen text (trimmed). */
export function editsOf(chosen: Record<string, unknown>, draft: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(draft)) if (v.trim() !== String(chosen[k] ?? '').trim()) out[k] = v.trim();
  return out;
}
export const wordCount = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);
export interface BulkResult { ok: { group_id: string; id: string; existing?: boolean }[]; failed: { group_id: string; error: string }[]; skipped?: { group_id: string; why: string[] }[] }

/** The runs shown in the run picker and list: superseded runs only when asked for (the open run is always kept). */
export function visibleRuns(runs: DiscRun[], showSuperseded: boolean, current: string | null): DiscRun[] {
  return runs.filter((r) => showSuperseded || r.status !== 'superseded' || r.run_id === current);
}
export const RUN_STATUS_LABEL: Record<string, string> = { loaded: 'Loaded', closed: 'Closed', superseded: 'Superseded' };
/** "Possible duplicate of <concept> · <group name> (G3). Suggested owner: <concept>" pieces, with the names looked up. */
export function dupText(f: DupFlag, conceptName: (id: string) => string | undefined, groupName: (pk: number | null) => string | undefined) {
  const concept = conceptName(f.concept_id) ?? f.concept_id;
  return { concept, group: groupName(f.group_pk) ?? f.group_id, owner: conceptName(f.suggested_owner) ?? f.suggested_owner,
    ownerIsOther: f.suggested_owner === f.concept_id };
}

// ---------------------------------------------------------------- step 8 (0075): merged record, question, edits, bulk
export const MICRO_EDIT_KEYS = ['name', 'type', 'statement', 'example'] as const;
export const TRAP_EDIT_KEYS = ['scenario', 'clue', 'lengthy_way', 'quick_way', 'holds_when', 'example', 'rule'] as const;
const nonEmpty = (v: unknown) => v != null && String(v).trim() !== '';
/** What the screen shows for a field: Sambit's edit, else the merged record, else the merge text. Same rule as
 *  cms_discovery_current (0077): the record v2 title (final.name) is used for the name; the type always comes from the merge. */
export function currentText(g: Pick<DiscGroup, 'chosen' | 'final' | 'review_edits'>, k: string): string {
  const re = g.review_edits ?? {};
  if (k in re) return String(re[k] ?? '');
  if (k !== 'type' && g.final && nonEmpty((g.final as Record<string, unknown>)[k])) return String((g.final as Record<string, unknown>)[k]);
  return String(g.chosen[k] ?? '');
}
export function currentQuestion(g: Pick<DiscGroup, 'question' | 'review_edits'>): GroupQuestion | null {
  const re = g.review_edits ?? {};
  return 'question' in re ? (re.question as GroupQuestion | null) : g.question ?? null;
}
/** Why Accept is blocked by pictures (Sambit 18 Dec 2026; the same rule as 0078's trigger): the question the screen shows needs a
 *  picture and its pictures are not all approved. Null = not blocked. Reject and Edit stay possible. */
export function pictureBlock(g: Pick<DiscGroup, 'question' | 'review_edits' | 'image_status'>): string | null {
  const q = currentQuestion(g);
  if (!q || q.needs_picture !== true || g.image_status === 'has_image') return null;
  const s = g.image_status ?? 'needs_image';
  return s === 'needs_image' ? 'picture needed: none yet' : s === 'generating' ? 'pictures being generated'
    : s === 'to_check' ? 'pictures not checked yet' : s === 'auto_checked' ? 'pictures auto-checked, not approved yet' : 'pictures failed their check';
}
/** The record's note and the problem (record or question): the "Has problem or note" filter and the bulk skip. */
export function problemOf(g: Pick<DiscGroup, 'final' | 'question'>): string[] {
  const out: string[] = [];
  if (nonEmpty(g.final?.note)) out.push(`Note: ${g.final!.note!.trim()}`);
  const p = [g.final?.problem, g.question?.problem].find(nonEmpty);
  if (p) out.push(`Problem: ${String(p).trim()}`);
  return out;
}
/** A HIGH existing match: the main button is "Accept as existing" (a plain Accept would hit "already has a base skill"). */
export const highExisting = (g: Pick<DiscGroup, 'kind' | 'existing_match_micro_id' | 'existing_match'>) =>
  g.kind === 'micro_concept' && !!g.existing_match_micro_id && g.existing_match?.confidence === 'high';
/** The edits to send: fields whose value differs from what the screen shows now (strings trimmed; the question compared as JSON). */
export function editsFrom(g: Pick<DiscGroup, 'chosen' | 'final' | 'review_edits' | 'question'>, draft: Record<string, string>, q: GroupQuestion | null): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(draft)) if (v.trim() !== currentText(g, k).trim()) out[k] = v.trim();
  const cq = currentQuestion(g);
  if (q && JSON.stringify(normQ(q)) !== JSON.stringify(cq ? normQ(cq) : null)) out.question = normQ(q);
  return out;
}
/** The fields a question keeps when edited (the model's provenance stays in the original). */
export function normQ(q: GroupQuestion): GroupQuestion {
  const wrong = Object.fromEntries(['A', 'B', 'C', 'D'].filter((l) => l !== q.correct).map((l) => [l, String(q.wrong_tags?.[l] ?? '').trim()]));
  const out: GroupQuestion = { stem: String(q.stem ?? '').trim(), options: Object.fromEntries(['A', 'B', 'C', 'D'].map((l) => [l, String(q.options?.[l] ?? '').trim()])),
    correct: q.correct, wrong_tags: wrong, needs_picture: !!q.needs_picture, picture_description: String(q.picture_description ?? '').trim() };
  if (q.quick_check != null) out.quick_check = String(q.quick_check).trim();
  Object.assign(out, withOptionPictures(q.option_pictures, out.options));   // kept through an edit (18 Dec 2026)
  return out;
}
/** Problems that stop a question edit from being saved (the server checks the same). */
export function questionProblems(q: GroupQuestion | null): string[] {
  if (!q) return [];
  const out: string[] = [];
  if (!String(q.stem ?? '').trim()) out.push('a stem');
  const vals = ['A', 'B', 'C', 'D'].map((l) => String(q.options?.[l] ?? '').trim());
  if (vals.some((v) => !v)) out.push('four options');
  else if (new Set(vals.map((v) => v.toLowerCase())).size < 4) out.push('four different options');
  if (!['A', 'B', 'C', 'D'].includes(q.correct)) out.push('a correct letter');
  else if (['A', 'B', 'C', 'D'].some((l) => l !== q.correct && !String(q.wrong_tags?.[l] ?? '').trim())) out.push('a tag on each wrong option');
  return out;
}
/** The first sentence-ish part of an example, for the one-line view on the card. */
export const shortLine = (s: string, max = 160) => (s.length <= max ? s : `${s.slice(0, max).replace(/\s+\S*$/, '')} …`);

export interface BulkPlan { asNew: DiscGroup[]; asExisting: DiscGroup[]; skipped: { g: DiscGroup; why: string[] }[] }
/** "Accept selected": high existing matches → Accept as existing (text kept), the rest → Accept; skipped and listed: a duplicate flag,
 *  a medium or unsure existing match, a possible-match note, a record note or problem, a base-skill group of a concept that has
 *  two base-skill groups, and a question whose pictures are not approved yet. `concept` = every group of the concept (to count base-skill groups). */
export function bulkPlan(picked: DiscGroup[], concept: DiscGroup[]): BulkPlan {
  const plan: BulkPlan = { asNew: [], asExisting: [], skipped: [] };
  const bases = concept.filter((x) => x.kind === 'micro_concept' && x.status !== 'rejected' && currentText(x, 'type') === 'base_skill').length;
  for (const g of picked) {
    if (g.status !== 'pending' && g.status !== 'rejected') continue;
    const why: string[] = [];
    if (dupFlags(g).length) why.push('possible duplicate');
    if (g.kind === 'micro_concept' && g.existing_match_micro_id && !highExisting(g)) why.push(`${g.existing_match?.confidence ?? 'unsure'} existing match (${g.existing_match_micro_id})`);
    if (g.kind === 'micro_concept' && g.possible_match?.length) why.push('possible match');
    why.push(...problemOf(g).map((p) => (p.startsWith('Note') ? 'record note' : 'problem')));
    if (g.kind === 'micro_concept' && currentText(g, 'type') === 'base_skill' && bases > 1) why.push('the concept has two base-skill groups');
    const pic = pictureBlock(g);
    if (pic) why.push(pic);
    if (why.length) plan.skipped.push({ g, why: [...new Set(why)] });
    else if (highExisting(g)) plan.asExisting.push(g);
    else plan.asNew.push(g);
  }
  return plan;
}

/** How a group picture was drawn (0080, Sambit 18 Dec 2026): by code from a spec, or by Gemini (with the classifier's verdict
 *  and why a geometric one fell back). Pictures from before 0080 have no method: Gemini. */
export function drawnBy(im: { method?: 'code' | 'gemini' | null; classification?: 'geometric' | 'representative' | null;
  spec?: Record<string, unknown> | null; route_note?: string | null }): string {
  if (im.method === 'code') return `Drawn by code (${String(im.spec?.template ?? 'spec')})`;
  const why = im.route_note ? ` — ${im.route_note}` : im.classification === 'representative' ? ' — classified representative' : '';
  return `Drawn by Gemini${why}`;
}
