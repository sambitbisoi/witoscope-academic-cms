// Micro-concepts build step 5 (16 Dec 2026): pure logic of the Discovery review screen (filters, labels, route, samples).

export type DiscTab = 'micro' | 'traps';
export interface DiscRoute { run: string | null; concept: string | null; tab: DiscTab }
export function parseDiscRoute(qs: URLSearchParams): DiscRoute {
  const ok = (x: string | null, re: RegExp) => (x && re.test(x) ? x : null);
  return { run: ok(qs.get('run'), /^[A-Za-z0-9][A-Za-z0-9._-]{2,80}$/), concept: ok(qs.get('concept'), /^[A-Za-z0-9-]{2,40}$/), tab: qs.get('tab') === 'traps' ? 'traps' : 'micro' };
}
export function discHash(r: Partial<DiscRoute>) {
  const p = new URLSearchParams();
  if (r.run) p.set('run', r.run);
  if (r.concept) p.set('concept', r.concept);
  if (r.tab === 'traps') p.set('tab', 'traps');
  const s = p.toString();
  return `#/micro-concepts/discovery${s ? `?${s}` : ''}`;
}

export type Source = 'both' | 'claude_only' | 'gemini_only';
export const SOURCE_LABEL: Record<Source, string> = { both: 'Both', claude_only: 'Claude only', gemini_only: 'Gemini only' };
export const GROUP_STATUS_LABEL: Record<string, string> = { pending: 'Pending', accepted: 'Accepted', accepted_existing: 'Accepted as existing', rejected: 'Rejected' };
export const MAX_MICRO = 12;

export interface DiscRun { run_id: string; subject: string; scope: { chapters: string[]; concepts: string[] }; models: Record<string, string | null>;
  prompt_versions: Record<string, { version: string; sha256: string }>; status: string; spend_usd: number | null; created_at: string; created_by: string }
export interface DiscConcept { run_id: string; concept_id: string; concept_name: string; concept_class: number; n_groups: number; n_both: number; n_claude_only: number;
  n_gemini_only: number; n_pending: number; n_existing_match: number; n_possible_match: number; n_traps: number; n_traps_pending: number; n_micro_in_cms: number; review_notes: string[] }
export interface Sample { format?: string; stem?: string; options?: (string | number)[]; correct?: string | number; accepted_answers?: (string | number)[]; solution?: string;
  wrong_answers?: { value: string | number; from_failure: string }[]; needs_picture?: boolean; picture_description?: string }
export interface DiscItem { item_id: number; concept_id: string; model: 'claude' | 'gemini'; kind: 'micro_concept' | 'speed_trap'; idx: number; payload: Record<string, unknown> & { sample?: Sample }; flags: string[] }
export interface DiscGroup { group_pk: number; run_id: string; concept_id: string; kind: 'micro_concept' | 'speed_trap'; group_id: string; source: Source;
  chosen: Record<string, unknown>; items: { list: 'A' | 'B'; model: 'claude' | 'gemini'; index: number; item_id: number }[]; item_ids: number[];
  possible_match: { group_id: string; reason?: string }[]; existing_match_micro_id: string | null; existing_match: { confidence?: string; reason?: string } | null;
  related_micro_id: string | null; link_strength: 'mapped' | 'partial' | null; reason: string | null; status: string; edited: Record<string, unknown> | null;
  decided_at: string | null; note: string | null; result_micro_id: string | null; result_spt_id: string | null }

export interface DiscFilters { source: string; type: string; ceiling: string; pending: boolean; possible: boolean; existing: boolean }
export const NO_DISC_FILTERS: DiscFilters = { source: '', type: '', ceiling: '', pending: false, possible: false, existing: false };
export const anyDiscFilter = (f: DiscFilters) => !!(f.source || f.type || f.ceiling || f.pending || f.possible || f.existing);
export function groupMatches(g: DiscGroup, f: DiscFilters): boolean {
  if (f.source && g.source !== f.source) return false;
  if (f.pending && g.status !== 'pending') return false;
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
