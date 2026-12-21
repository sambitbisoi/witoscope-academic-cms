// Mapping tab (0081 Part B, Sambit 20 Dec 2026): pure logic for the question → micro-concept mapping review.
// One row per mapped question from cms_mapping_overview: Claude's and Gemini's mapping side by side, and the active one.

export interface MapRow {
  question_id: string; class: number; image_status: string | null; has_picture: boolean; stem: string | null; book: string | null;
  batch_group: number | null; concept_id: string | null; concept_name: string | null;
  c_mapping_id: number | null; c_run: string | null; c_decision: string | null; c_move_kind: string | null; c_confidence: string | null; c_reason: string | null;
  c_primary: string | null; c_primary_name: string | null; c_primary_type: string | null; c_primary_concept: string | null; c_primary_assoc: string | null; c_n_secondary: number | null;
  g_mapping_id: number | null; g_run: string | null; g_decision: string | null; g_move_kind: string | null; g_confidence: string | null; g_reason: string | null;
  g_primary: string | null; g_primary_name: string | null; g_primary_type: string | null; g_primary_concept: string | null; g_primary_assoc: string | null; g_n_secondary: number | null;
  match_primary: 'none' | 'same_micro' | 'same_concept' | 'different_concept';
  sec_common: number; sec_total: number; other_group: boolean;
  active_model: 'claude' | 'gemini' | null; active_run: string | null; active_mapping_id: number | null;
  decision: string | null; move_kind: string | null; confidence: string | null; review_status: string; reviewed_at: string | null; flags: string[];
  active_primary_type: string | null; n_secondary: number; multi_skill: boolean; n_review_links: number; n_staged_links: number; n_resolved_links: number; via_existing: boolean;
  /** review flag (Sambit 21 Dec 2026: cross-group re-map, primary changed); null when the question has none */
  flag_reason?: string | null; flag_reason_text?: string | null; flag_status?: 'open' | 'resolved' | null; flag_changed_by?: 'claude' | 'gemini' | 'both' | null;
  flag_look_first?: boolean; flag_look_first_models?: string[]; flag_detail?: FlagDetail | null; flag_resolved_how?: string | null; flag_resolved_at?: string | null;
}

export interface FlagModelDetail { r1_run: string; r2_run: string; r1_primary: string | null; r2_primary: string | null; r1_display: string; r2_display: string;
  changed: boolean; look_first: boolean; own_secondary_best: string }
export interface FlagDetail { own_concept: string; listed_other_group: string[]; claude?: FlagModelDetail; gemini?: FlagModelDetail }
export const FLAG_HOW: Record<string, string> = { accept_claude: 'accepted Claude', accept_gemini: 'accepted Gemini', edit: 'edited', keep: 'looks fine, kept' };

/** "Before the re-map: Claude X, Gemini Y; after: Claude X2, Gemini Y2" (names when known, else the key / low confidence / new skill). */
export function beforeAfterLine(d: FlagDetail | null | undefined, name: (key: string) => string | null = () => null): string | null {
  if (!d) return null;
  const one = (m: FlagModelDetail | undefined, w: 'r1' | 'r2') => {
    if (!m) return 'not mapped';
    const k = w === 'r1' ? m.r1_primary : m.r2_primary;
    const disp = w === 'r1' ? m.r1_display : m.r2_display;
    return k ? `${name(k) ?? k}${name(k) ? ` (${k})` : ''}` : disp;
  };
  const side = (w: 'r1' | 'r2') => `Claude ${one(d.claude, w)}, Gemini ${one(d.gemini, w)}`;
  return `Before the re-map: ${side('r1')}; after: ${side('r2')}`;
}
/** Which model changed, in words. */
export const changedByText = (c: MapRow['flag_changed_by']) => (c === 'both' ? 'both models' : c === 'claude' ? 'Claude' : c === 'gemini' ? 'Gemini' : '—');

export interface LinkRow {
  link_id: number; mapping_id: number; question_id: string; run_id: number; run_label: string; model: 'claude' | 'gemini'; is_active: boolean;
  role: 'primary' | 'secondary'; association: 'high' | 'medium' | 'low'; position: number; target_kind: 'micro' | 'discovery_group' | 'proposal';
  micro_id: string | null; discovery_key: string | null; group_pk: number | null; proposal_pk: number | null; proposal_id: string | null;
  discovery_group_pk: number | null; discovery_run_id: string | null; target_batch_group: number | null; resolved_micro_id: string | null;
  resolved_via: 'direct' | 'existing' | null; state: 'staged' | 'resolved' | 'review'; state_reason: string | null; source: 'model' | 'reviewer';
  ident: string; target_name: string | null; target_type: string | null; target_concept_id: string | null; target_concept_name: string | null; target_status: string | null;
}

export const DECISION_LABEL: Record<string, string> = { own_concept: 'Own concept', moved: 'Moved to another concept', new_skill: 'New skill proposed', low_confidence: 'Low confidence' };
export const MOVE_LABEL: Record<string, string> = { existing_secondary_concept: 'to an existing secondary concept', within_group: 'within the batch group', another_group: 'to another batch group' };
export const REVIEW_LABEL: Record<string, string> = { to_review: 'To review', accepted: 'Accepted', changed: 'Changed', needs_another_look: 'Needs another look' };
export const STATE_LABEL: Record<string, string> = { staged: 'Waiting for Discovery', resolved: 'Linked', review: 'To review' };
export const MATCH_LABEL: Record<MapRow['match_primary'], string> = {
  same_micro: 'Same micro-concept', same_concept: 'Same concept', different_concept: 'Different concept', none: 'No primary',
};

/** Ready-made lists (shown with counts). All but "models differ" and "other group" read the active mapping. */
export const LISTS = [
  ['xgroup', 'Cross-group re-map review'],
  ['moved', 'Moved to another concept'],
  ['new_skill', 'New skill proposed'],
  ['low', 'Low confidence'],
  ['differ', 'Models differ'],
  ['other_group', 'Concept from another batch group'],
  ['base', 'Base skill as primary'],
  ['via_existing', 'Via existing (light check)'],
  ['links_review', 'Links to review'],
  ['look', 'Needs another look'],
] as const;
export type ListKey = (typeof LISTS)[number][0];

export function inList(r: MapRow, l: ListKey): boolean {
  switch (l) {
    case 'xgroup': return r.flag_status === 'open';
    case 'moved': return r.decision === 'moved';
    case 'new_skill': return r.decision === 'new_skill';
    case 'low': return r.decision === 'low_confidence' || r.confidence === 'low';
    case 'differ': return !!r.c_mapping_id && !!r.g_mapping_id && r.match_primary !== 'same_micro';
    case 'other_group': return r.other_group;
    case 'base': return r.active_primary_type === 'base_skill';
    case 'via_existing': return r.via_existing;
    case 'links_review': return r.n_review_links > 0;
    case 'look': return r.review_status === 'needs_another_look';
  }
}

export interface MapFilters {
  list: ListKey | null; group: string; concept: string; cls: string; book: string; pic: '' | 'yes' | 'no'; status: string; q: string;
  /** review flag: '' any, 'open', 'look_first' (open and look first), 'resolved', 'any_flag' */
  flag?: '' | 'open' | 'look_first' | 'resolved' | 'any_flag';
}
export const NO_FILTERS: MapFilters = { list: null, group: '', concept: '', cls: '', book: '', pic: '', status: '', q: '', flag: '' };
export const FLAG_FILTERS: [NonNullable<MapFilters['flag']>, string][] = [['', 'Any'], ['any_flag', 'Flagged'], ['open', 'Flag open'], ['look_first', 'Look first'], ['resolved', 'Flag resolved']];

export interface MapRoute extends MapFilters { sel: string | null }

const LIST_KEYS = LISTS.map((x) => x[0]) as string[];
export function parseMapRoute(qs: URLSearchParams): MapRoute {
  const ok = (x: string | null, re: RegExp) => (x && re.test(x) ? x : '');
  const list = qs.get('list');
  const pic = qs.get('pic');
  return {
    list: list && LIST_KEYS.includes(list) ? (list as ListKey) : null,
    group: ok(qs.get('group'), /^[0-9]{1,3}$/), concept: ok(qs.get('concept'), /^[A-Za-z0-9-]{2,40}$/), cls: ok(qs.get('cls'), /^[1-6]$/),
    book: ok(qs.get('book'), /^[A-Za-z0-9 +&.-]{1,40}$/), pic: pic === 'yes' || pic === 'no' ? pic : '',
    status: ok(qs.get('status'), /^(to_review|accepted|changed|needs_another_look)$/), q: (qs.get('q') ?? '').slice(0, 80),
    flag: ok(qs.get('flag'), /^(open|look_first|resolved|any_flag)$/) as MapFilters['flag'],
    sel: ok(qs.get('sel'), /^[A-Za-z0-9-]{2,40}$/) || null,
  };
}
export function mapHash(r: Partial<MapRoute>): string {
  const p = new URLSearchParams();
  if (r.list) p.set('list', r.list);
  for (const k of ['group', 'concept', 'cls', 'book', 'pic', 'status', 'flag', 'q'] as const) if (r[k]) p.set(k, String(r[k]));
  if (r.sel) p.set('sel', r.sel);
  const s = p.toString();
  return `#/micro-concepts/mapping${s ? `?${s}` : ''}`;
}

/** Filters except the ready-made list (so list counts show what each list holds under the other filters). */
export function matchesFilters(r: MapRow, f: MapFilters): boolean {
  if (f.group && String(r.batch_group ?? '') !== f.group) return false;
  if (f.concept && r.concept_id !== f.concept && r.c_primary_concept !== f.concept && r.g_primary_concept !== f.concept) return false;
  if (f.cls && String(r.class) !== f.cls) return false;
  if (f.book && !(r.book ?? '').split(' + ').includes(f.book)) return false;
  if (f.pic === 'yes' && !r.has_picture) return false;
  if (f.pic === 'no' && r.has_picture) return false;
  if (f.status && r.review_status !== f.status) return false;
  if (f.flag === 'any_flag' && !r.flag_status) return false;
  if (f.flag === 'open' && r.flag_status !== 'open') return false;
  if (f.flag === 'look_first' && !(r.flag_status === 'open' && r.flag_look_first)) return false;
  if (f.flag === 'resolved' && r.flag_status !== 'resolved') return false;
  const t = f.q.trim().toLowerCase();
  if (t && !r.question_id.toLowerCase().includes(t) && !(r.stem ?? '').toLowerCase().includes(t)
    && !(r.c_primary_name ?? '').toLowerCase().includes(t) && !(r.g_primary_name ?? '').toLowerCase().includes(t)
    && !(r.c_primary ?? '').toLowerCase().includes(t) && !(r.g_primary ?? '').toLowerCase().includes(t)) return false;
  return true;
}

export function filterRows(rows: MapRow[], f: MapFilters): MapRow[] {
  const out = rows.filter((r) => matchesFilters(r, f) && (!f.list || inList(r, f.list)));
  // the re-map review list: "look first" questions first, then the rest (each in question order)
  return f.list === 'xgroup' ? [...out.filter((r) => r.flag_look_first), ...out.filter((r) => !r.flag_look_first)] : out;
}

export function listCounts(rows: MapRow[], f: MapFilters): Record<ListKey, number> {
  const out = Object.fromEntries(LISTS.map(([k]) => [k, 0])) as Record<ListKey, number>;
  for (const r of rows) if (matchesFilters(r, f)) for (const [k] of LISTS) if (inList(r, k)) out[k]++;
  return out;
}

/** "2 of 3 (67%)": distinct secondary micro-skills both models chose, of all distinct ones either chose. */
export function secondaryLabel(common: number, total: number): string {
  if (!total) return 'none';
  return `${common} of ${total} (${Math.round((100 * common) / total)}%)`;
}

export const matchClass = (m: MapRow['match_primary']) =>
  m === 'same_micro' ? 'mm-green' : m === 'same_concept' ? 'mm-yellow' : m === 'different_concept' ? 'mm-orange' : 'mm-grey';

/** The values a filter select offers, from the loaded rows. */
export function filterOptions(rows: MapRow[]) {
  const groups = [...new Set(rows.map((r) => r.batch_group).filter((x): x is number => x != null))].sort((a, b) => a - b);
  const books = [...new Set(rows.flatMap((r) => (r.book ?? '').split(' + ').filter(Boolean)))].sort();
  const classes = [...new Set(rows.map((r) => r.class))].sort((a, b) => a - b);
  const concepts = new Map<string, string>();
  for (const r of rows) if (r.concept_id) concepts.set(r.concept_id, r.concept_name ?? r.concept_id);
  return { groups, books, classes, concepts: [...concepts].sort((a, b) => a[1].localeCompare(b[1])) };
}

// ---------------------------------------------------------------- editing a mapping
export type TargetRef = { kind: 'micro'; micro_id: string } | { kind: 'discovery_group'; group_pk: number } | { kind: 'proposal'; proposal_pk: number };
/** mcr: the micro-concept the link is (an MCR, or a group / proposal already accepted as one); null for a pending group or proposal. */
export interface EditLink { role: 'primary' | 'secondary'; association: 'high' | 'medium' | 'low'; target: TargetRef; label: string; concept: string | null; mcr?: string | null }

export const targetOf = (l: LinkRow): TargetRef =>
  l.target_kind === 'micro' ? { kind: 'micro', micro_id: l.micro_id! }
    : l.target_kind === 'discovery_group' ? { kind: 'discovery_group', group_pk: l.group_pk! } : { kind: 'proposal', proposal_pk: l.proposal_pk! };
export const targetKey = (t: TargetRef) => (t.kind === 'micro' ? `m:${t.micro_id}` : t.kind === 'discovery_group' ? `g:${t.group_pk}` : `p:${t.proposal_pk}`);

const DECIDED = ['accepted', 'accepted_existing'];
/** The MCR a link is: resolved, named, or the one its group was accepted as (not a group only recorded as equal). */
export const linkMcr = (l: LinkRow): string | null =>
  l.resolved_micro_id ?? l.micro_id ?? (DECIDED.includes(l.target_status ?? '') && /^MCR-/.test(l.ident) ? l.ident : null);

export function editFrom(links: LinkRow[]): EditLink[] {
  return [...links].sort((a, b) => a.position - b.position)
    .map((l) => ({ role: l.role, association: l.association, target: targetOf(l), label: l.target_name ?? l.ident, concept: l.target_concept_id, mcr: linkMcr(l) }));
}

/** Why a target can't be added: already linked to the question (the same target, or the same MCR), as primary or secondary. null = it can. */
export function alreadyLinked(links: EditLink[], target: TargetRef, mcr: string | null): string | null {
  const k = targetKey(target);
  const hit = links.find((l) => targetKey(l.target) === k || (mcr != null && l.mcr === mcr));
  if (!hit) return null;
  const name = mcr ?? hit.label;
  return `${name} is already linked to this question as the ${hit.role}. A micro-concept can be linked only once.`;
}

/** What is wrong with an edit before it is saved (the database checks the same). */
export function editProblems(links: EditLink[], maxSecondary: number): string[] {
  const out: string[] = [];
  const nPrim = links.filter((l) => l.role === 'primary').length;
  if (nPrim !== 1) out.push('Choose exactly one primary micro-concept.');
  const keys = links.map((l) => targetKey(l.target));
  if (new Set(keys).size !== keys.length) out.push('A micro-concept can be listed only once.');
  const mcrs = links.map((l) => l.mcr).filter((m): m is string => !!m);
  for (const m of [...new Set(mcrs.filter((m, i) => mcrs.indexOf(m) !== i))]) out.push(`${m} is listed twice (as two links that are the same micro-concept): remove one.`);
  const nSec = links.length - nPrim;
  if (nSec > maxSecondary) out.push(`More than ${maxSecondary} secondaries (the setting); it saves, with a flag.`);
  return out;
}

export function editPayload(links: EditLink[]) {
  return [...links].sort((a, b) => (a.role === 'primary' ? 0 : 1) - (b.role === 'primary' ? 0 : 1))
    .map((l) => ({ role: l.role, association: l.association, target: l.target }));
}

/** True when the edit differs from the current links (role, rating, target or order of secondaries). */
export function editChanged(before: EditLink[], after: EditLink[]): boolean {
  const sig = (xs: EditLink[]) => JSON.stringify(editPayload(xs));
  return sig(before) !== sig(after);
}

/** A model's mapping can be accepted as it is when that model mapped the question and gave a primary. Claude low confidence: no
 *  primary, so Edit; Gemini can still be accepted when it has a primary (Sambit 20 Dec 2026: its second opinion helps exactly there). */
export function canAcceptRun(row: Pick<MapRow, 'c_run' | 'g_run'>, model: 'claude' | 'gemini', links: Pick<LinkRow, 'role'>[]): boolean {
  return !!(model === 'claude' ? row.c_run : row.g_run) && links.some((l) => l.role === 'primary');
}

export function nextInList(rows: MapRow[], sel: string | null): string | null {
  if (!rows.length) return null;
  const i = rows.findIndex((r) => r.question_id === sel);
  return i < 0 ? rows[0]?.question_id ?? null : rows[i + 1]?.question_id ?? null;
}
