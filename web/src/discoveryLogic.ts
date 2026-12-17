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
  superseded_by?: string | null; superseded_at?: string | null }
export interface DiscConcept { run_id: string; concept_id: string; concept_name: string; concept_class: number; n_groups: number; n_both: number; n_claude_only: number;
  n_gemini_only: number; n_pending: number; n_existing_match: number; n_possible_match: number; n_traps: number; n_traps_pending: number; n_micro_in_cms: number; review_notes: string[];
  n_dup?: number; n_traps_dup?: number }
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
  /** 0073: NULL = the run had no duplicate check; [] = checked, no flag */
  dup_of?: DupFlag[] | null;
  /** 0074: the question written after review (accepted groups only); NULL / absent = none yet */
  question?: GroupQuestion | null }
/** 0074: a group's written question (questions-prompt.md v1): options A to D, the correct letter, a tag on every wrong option. */
export interface GroupQuestion { stem: string; options: Record<string, string>; correct: string; wrong_tags: Record<string, string>; needs_picture?: boolean;
  picture_description?: string; problem?: string; flags?: string[]; model?: string; prompt_version?: string; written_at?: string }
export interface DupFlag { group_pk: number | null; group_id: string; concept_id: string; reason: string; suggested_owner: string }

export interface DiscFilters { source: string; type: string; ceiling: string; pending: boolean; possible: boolean; existing: boolean; dup: boolean }
export const NO_DISC_FILTERS: DiscFilters = { source: '', type: '', ceiling: '', pending: false, possible: false, existing: false, dup: false };
export const anyDiscFilter = (f: DiscFilters) => !!(f.source || f.type || f.ceiling || f.pending || f.possible || f.existing || f.dup);
export const dupFlags = (g: Pick<DiscGroup, 'dup_of'>): DupFlag[] => (Array.isArray(g.dup_of) ? g.dup_of : []);
export function groupMatches(g: DiscGroup, f: DiscFilters): boolean {
  if (f.source && g.source !== f.source) return false;
  if (f.pending && g.status !== 'pending') return false;
  if (f.dup && dupFlags(g).length === 0) return false;     // possible duplicate: micro-concept and speed-trap groups alike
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
  if (g.status === 'rejected') return `Rejected${g.note ? `: ${g.note}` : ''}`;
  return null;
}
/** The edits to send: only fields that differ from the chosen text (trimmed). */
export function editsOf(chosen: Record<string, unknown>, draft: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(draft)) if (v.trim() !== String(chosen[k] ?? '').trim()) out[k] = v.trim();
  return out;
}
export const wordCount = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);
export interface BulkResult { ok: { group_id: string; id: string }[]; failed: { group_id: string; error: string }[] }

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
