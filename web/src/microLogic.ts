// Micro-concepts build step 4 (Sambit, 16 Dec 2026): pure helpers for the micro-concept tree (no React, no network).
// Unit-tested in tests/micro-tree.test.ts.

export const BANDS = ['Simple', 'Medium', 'Complex', 'Achiever'] as const;
export type Band = (typeof BANDS)[number];
/** Target per micro-concept: 2+ questions in each band, 5 to 10 in total. */
export const BAND_MIN = 2, TOTAL_MIN = 5, TOTAL_MAX = 10;

export interface MicroStats {
  micro_id: string; concept_id: string; name: string; statement: string | null; type: string; status: string;
  failure_description: string | null; origin: string | null; notes: string | null; local_ref: string | null; ceiling_complexity: string | null;
  approved_at: string | null; concept_name: string; concept_class: number; subject: string;
  n_primary: number; n_secondary: number; n_simple: number; n_medium: number; n_complex: number; n_achiever: number; n_band_total: number;
  n_flagged: number; n_cross: number; n_primary_approved: number; n_misconceptions: number;
  /** 0081: the split of the counts above (hand links / the active mapping run's resolved links) and the staged links waiting on a group */
  links?: LinkCounts;
}
/** 0081 (cms_micro_concept_tree_stats): n_primary / n_secondary are the combined counts; waiting = active-run links STAGED on a
 *  pending discovery group recorded as equal to this MCR (they become links when that group is accepted). */
export interface LinkCounts { n_primary: number; n_secondary: number; n_primary_hand: number; n_secondary_hand: number; n_primary_mapping: number; n_secondary_mapping: number;
  n_primary_waiting?: number; n_secondary_waiting?: number }

/** "12 primary · 30 secondary" (hand + mapping), the source split when the mapping adds any, and what waits on a group. */
export function linkCountText(m: Pick<MicroStats, 'n_primary' | 'n_secondary' | 'links'>): { main: string; split: string | null; waiting: string | null } {
  const l = m.links;
  if (!l) return { main: `${m.n_primary} primary · ${m.n_secondary} secondary`, split: null, waiting: null };
  const split = l.n_primary_mapping || l.n_secondary_mapping
    ? `hand ${l.n_primary_hand} + ${l.n_secondary_hand} · mapping ${l.n_primary_mapping} + ${l.n_secondary_mapping}` : null;
  const pw = l.n_primary_waiting ?? 0, sw = l.n_secondary_waiting ?? 0;
  const waiting = pw || sw ? `waiting on a Discovery group: ${pw} + ${sw}` : null;
  return { main: `${l.n_primary} primary · ${l.n_secondary} secondary`, split, waiting };
}

/** The concept row: "N questions", with the split when the mapping adds any, and the questions waiting on its Discovery groups. */
export function conceptQuestionText(c: { n_questions: number; n_questions_hand?: number; n_questions_mapping?: number; n_waiting?: number }): { main: string; split: string | null; waiting: string | null } {
  const main = `${c.n_questions} question${c.n_questions === 1 ? '' : 's'}`;
  const split = c.n_questions_mapping ? `hand ${c.n_questions_hand ?? 0} · mapping ${c.n_questions_mapping}` : null;
  const waiting = c.n_waiting ? `${c.n_waiting} waiting on Discovery groups` : null;
  return { main, split, waiting };
}

export const TYPE_LABEL: Record<string, string> = {
  base_skill: 'Base skill', misconception: 'Misconception', hidden_rule: 'Hidden rule', question_pattern: 'Question pattern', shortcut: 'Shortcut', slip: 'Slip',
};
/** 0086: every type a micro-concept can have (Math above + English rule / exception / usage), for the Micro-concepts screen.
 *  TYPE_LABEL stays the Math list: the Discovery and Mapping editors (Math pipelines) choose from it. */
export const MICRO_TYPE_LABEL: Record<string, string> = { ...TYPE_LABEL, rule: 'Rule', exception: 'Exception', usage: 'Usage' };
/** 0086: a question's link role (English adds "additional": any number besides 1 primary and at most 1 secondary). */
export const ROLE_LABEL: Record<string, string> = { primary: 'Primary', secondary: 'Secondary', additional: 'Additional' };
export const MICRO_STATUS_LABEL: Record<string, string> = { proposed: 'Proposed', draft: 'Draft', active: 'Approved (active)', retired: 'Rejected / retired' };

export function bandCounts(s: Pick<MicroStats, 'n_simple' | 'n_medium' | 'n_complex' | 'n_achiever'>): Record<Band, number> {
  return { Simple: s.n_simple, Medium: s.n_medium, Complex: s.n_complex, Achiever: s.n_achiever };
}
/** The gap strip: each band short of 2, and the total against 5 to 10. */
export function gaps(s: Pick<MicroStats, 'n_simple' | 'n_medium' | 'n_complex' | 'n_achiever' | 'n_band_total'>) {
  const c = bandCounts(s);
  const shortBands = BANDS.filter((b) => c[b] < BAND_MIN);
  const total = s.n_band_total;
  return { counts: c, shortBands, total, totalShort: total < TOTAL_MIN, totalOver: total > TOTAL_MAX, shortfall: shortBands.length > 0 || total < TOTAL_MIN };
}

/** Within a concept: the base skill first, then by type order, then by ID. */
// 0086: the English types (rule, exception, usage) come after the base skill; the Math types keep their order
const TYPE_ORDER = ['base_skill', 'rule', 'exception', 'usage', 'misconception', 'hidden_rule', 'question_pattern', 'shortcut', 'slip'];
export function sortMicros<T extends Pick<MicroStats, 'type' | 'micro_id' | 'status'>>(xs: T[]): T[] {
  return [...xs].sort((a, b) => (a.type === 'base_skill' ? 0 : 1) - (b.type === 'base_skill' ? 0 : 1)
    || (a.status === 'retired' ? 1 : 0) - (b.status === 'retired' ? 1 : 0)
    || a.micro_id.localeCompare(b.micro_id, 'en', { numeric: true }) || TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type));
}

export interface MicroFilters { concept: string; type: string; status: string; noQuestions: boolean; shortfall: boolean; flagged: boolean; cross: boolean; text: string }
export const NO_MICRO_FILTERS: MicroFilters = { concept: '', type: '', status: '', noQuestions: false, shortfall: false, flagged: false, cross: false, text: '' };
export const anyMicroFilter = (f: MicroFilters) => Object.entries(f).some(([k, v]) => (k === 'text' ? String(v).trim() !== '' : !!v));

/** The same filter in the browser (used for the rows of an expanded concept; the server applies it to find the concepts). */
export function microMatches(s: MicroStats, f: MicroFilters): boolean {
  if (f.concept && s.concept_id !== f.concept) return false;
  if (f.type && s.type !== f.type) return false;
  if (f.status && s.status !== f.status) return false;
  if (f.noQuestions && s.n_primary > 0) return false;
  if (f.shortfall && !gaps(s).shortfall) return false;
  if (f.flagged && s.n_flagged === 0) return false;
  if (f.cross && s.n_cross === 0) return false;
  const t = f.text.trim().toLowerCase();
  if (t && !`${s.name} ${s.statement ?? ''} ${s.micro_id}`.toLowerCase().includes(t)) return false;
  return true;
}

/** The PostgREST "or" filter for "shortfall in any band" (any band below 2, or fewer than 5 in all). */
export const SHORTFALL_OR = `n_simple.lt.${BAND_MIN},n_medium.lt.${BAND_MIN},n_complex.lt.${BAND_MIN},n_achiever.lt.${BAND_MIN},n_band_total.lt.${TOTAL_MIN}`;

/** Selected item in the pane: micro:MCR-0001 or q:MQ000001@MCR-0001 (the question as reached from that micro-concept). */
export type MicroSel = { kind: 'micro'; id: string } | { kind: 'q'; id: string; micro: string } | null;
export function parseMicroSel(x: string | null): MicroSel {
  if (!x) return null;
  let m = /^micro:(MCR-[0-9]{4,})$/.exec(x);
  if (m) return { kind: 'micro', id: m[1]! };
  m = /^q:([A-Z]{2}[0-9]{6})@(MCR-[0-9]{4,})$/.exec(x);
  if (m) return { kind: 'q', id: m[1]!, micro: m[2]! };
  return null;
}
export const microSelParam = (s: MicroSel) => (!s ? null : s.kind === 'micro' ? `micro:${s.id}` : `q:${s.id}@${s.micro}`);
export const microHash = (s: MicroSel) => { const p = microSelParam(s); return p ? `#/micro-concepts?sel=${encodeURIComponent(p)}` : '#/micro-concepts'; };

/** What the cascade did, in words, for the result dialog. */
export interface CascadeResult {
  micro_id: string; status_before: string; status: string; decision: string; changed: boolean;
  approved: { question_id: string }[]; already: { question_id: string }[]; skipped: { question_id: string; reason: string }[];
  misconceptions: { approved: string[]; already: string[]; skipped: { misconception_id: string; reason: string }[] };
}
export const shortSkipReason = (s: string) => s.replace(/^v\d+ of \S+ can't be approved yet: /, '').replace(/\.$/, '');
export function cascadeSummary(r: CascadeResult): string {
  if (r.decision === 'reapprove' && !r.changed) return `${r.micro_id} was already approved; nothing changed${r.skipped.length ? ` (${r.skipped.length} question${r.skipped.length === 1 ? '' : 's'} still skipped)` : ''}.`;
  const verb = r.decision === 'approve' ? 'Approved' : r.decision === 'reapprove' ? 'Approved again'
    : r.decision === 'reject' ? 'Rejected' : r.decision === 'retire' ? 'Retired' : r.decision === 'back_to_proposed' ? 'Back to proposed' : 'Set to draft';
  if (r.status !== 'active') return `${verb} ${r.micro_id}. Its questions were not changed.`;
  const n = (k: number, w: string) => `${k} ${w}${k === 1 ? '' : 's'}`;
  const parts = [`${n(r.approved.length, 'question')} approved`];
  if (r.already.length) parts.push(`${r.already.length} already approved`);
  if (r.skipped.length) parts.push(`${r.skipped.length} skipped`);
  if (r.misconceptions.approved.length) parts.push(`${n(r.misconceptions.approved.length, 'misconception')} approved`);
  return `${verb} ${r.micro_id}: ${parts.join(', ')}.`;
}
