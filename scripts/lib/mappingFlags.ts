// Review flags for the cross-group re-map (migration 0081, Sambit 21 Dec 2026). Pure functions (unit tested).
// R1 = the full-run loader files, R2 = the re-map files. A question is flagged when a model's primary in R2 differs from its
// primary in R1 (a different micro-concept, or a change between a micro-concept, a new skill and low confidence: the rule of
// the re-map report). The flag set is the UNION of the two models; each flag carries both models' primaries before and after.
// "Look first" (per model): that model's R2 primary sits in a concept from another batch group that the question lists, and the
// question has no secondary, or only low-rated ones, in its own concept.
import type { FileLink, LinksFile, LowConf, PlanQuestion } from './mapping.ts';

export const FLAG_REASON = 'xgroup_primary_changed';
export const FLAG_REASON_TEXT = 'cross-group re-map: primary changed';
export type Model = 'claude' | 'gemini';
const RANK = { high: 0, medium: 1, low: 2 } as const;

export interface QInfo { question_id: string; own_concept: string; group: number | null; tied_primary: string[]; secondary_concepts: string[] }
export interface Primary { kind: 'micro' | 'new_skill' | 'low_confidence'; key: string | null; label: string; display: string; secondary: { key: string; association: string }[] }

/** Each question's primary in one run's files (links + low confidence). */
export function primaries(links: Pick<LinksFile, 'links'>, low: LowConf[]): Map<string, Primary> {
  const out = new Map<string, Primary>();
  const byQ = new Map<string, FileLink[]>();
  for (const l of links.links) byQ.set(l.question_id, [...(byQ.get(l.question_id) ?? []), l]);
  for (const [q, ls] of byQ) {
    const p = ls.find((l) => l.role === 'primary');
    const secondary = ls.filter((l) => l.role === 'secondary' && l.key).map((l) => ({ key: l.key!, association: l.association }));
    if (!p || p.target_type === 'proposal') out.set(q, { kind: 'new_skill', key: null, label: 'new skill', display: `new skill ${p?.proposal_id ?? ''}`.trim(), secondary });
    else { const k = p.micro_id ?? p.key!; out.set(q, { kind: 'micro', key: k, label: k, display: k, secondary }); }
  }
  for (const r of low) {
    out.set(r.question_id, { kind: 'low_confidence', key: null, label: 'low confidence',
      display: `low confidence${r.tentative_primary ? ` (tentative ${r.tentative_primary})` : ''}`, secondary: [] });
  }
  return out;
}

/** The label of a plan question's primary, as primaries() gives it (the loader's cross-check of a flag file). */
export function planLabel(q: Pick<PlanQuestion, 'decision' | 'links'>): string {
  if (q.decision === 'low_confidence') return 'low confidence';
  const p = q.links.find((l) => l.role === 'primary');
  if (!p || p.target_kind === 'proposal') return 'new skill';
  return p.micro_id ?? p.key ?? '?';
}

/** Concepts the question lists (tied main or secondary) that sit in another batch group. */
export const listedOtherGroup = (q: QInfo, conceptGroup: Record<string, number>) =>
  [...new Set([...q.tied_primary, ...q.secondary_concepts].filter((c) => conceptGroup[c] != null && conceptGroup[c] !== q.group))];

export function ownSecondaryBest(p: Primary, own: string, conceptOf: (key: string) => string | null): 'high' | 'medium' | 'low' | 'none' {
  const as = p.secondary.filter((s) => conceptOf(s.key) === own).map((s) => s.association as keyof typeof RANK).filter((a) => a in RANK);
  if (!as.length) return 'none';
  return as.sort((a, b) => RANK[a] - RANK[b])[0]!;
}

export interface ModelDetail { r1_run: string; r2_run: string; r1_primary: string | null; r2_primary: string | null; r1_label: string; r2_label: string;
  r1_display: string; r2_display: string; changed: boolean; look_first: boolean; r2_primary_concept: string | null; own_secondary_best: string }
export interface Flag { question_id: string; reason: string; reason_text: string; changed_by: Model | 'both'; look_first: boolean; look_first_models: Model[];
  detail: { own_concept: string; listed_other_group: string[]; claude?: ModelDetail; gemini?: ModelDetail } }
export interface RunFiles { runLabel: string; prim: Map<string, Primary> }

export function computeFlags(r1: Record<Model, RunFiles>, r2: Record<Model, RunFiles>, questions: Map<string, QInfo>, conceptGroup: Record<string, number>,
  conceptOf: (key: string) => string | null): { flags: Flag[]; changed: Record<Model, number>; lookFirst: Record<Model, number>; missing: string[] } {
  const models: Model[] = ['claude', 'gemini'];
  const qids = [...new Set(models.flatMap((m) => [...r2[m].prim.keys()]))].sort();
  const flags: Flag[] = [];
  const changed = { claude: 0, gemini: 0 }, lookFirst = { claude: 0, gemini: 0 };
  const missing: string[] = [];
  for (const qid of qids) {
    const q = questions.get(qid);
    const det: Partial<Record<Model, ModelDetail>> = {};
    for (const m of models) {
      const a = r1[m].prim.get(qid), b = r2[m].prim.get(qid);
      if (!a || !b) { if (a || b) missing.push(`${qid} (${m}: in ${a ? 'R1' : 'R2'} only)`); continue; }
      const ch = a.label !== b.label;
      const listed = q ? listedOtherGroup(q, conceptGroup) : [];
      const pc = b.key ? conceptOf(b.key) : null;
      const best = q ? ownSecondaryBest(b, q.own_concept, conceptOf) : 'none';
      const lf = ch && !!pc && listed.includes(pc) && (best === 'none' || best === 'low');
      det[m] = { r1_run: r1[m].runLabel, r2_run: r2[m].runLabel, r1_primary: a.key, r2_primary: b.key, r1_label: a.label, r2_label: b.label,
        r1_display: a.display, r2_display: b.display, changed: ch, look_first: lf, r2_primary_concept: pc, own_secondary_best: best };
    }
    const by = models.filter((m) => det[m]?.changed);
    if (!by.length) continue;
    if (!q) { missing.push(`${qid} (not in data/questions.json)`); continue; }
    for (const m of by) changed[m]++;
    const lfm = models.filter((m) => det[m]?.look_first);
    for (const m of lfm) lookFirst[m]++;
    flags.push({ question_id: qid, reason: FLAG_REASON, reason_text: FLAG_REASON_TEXT, changed_by: by.length === 2 ? 'both' : by[0]!, look_first: lfm.length > 0,
      look_first_models: lfm, detail: { own_concept: q.own_concept, listed_other_group: listedOtherGroup(q, conceptGroup), ...det } });
  }
  return { flags, changed, lookFirst, missing };
}

export interface FlagFile { kind: string; reason: string; reason_text: string; r1: Record<Model, { file: string; sha256: string; run_id: string }>;
  r2: Record<Model, { file: string; sha256: string; run_id: string }>; counts: { claude: number; gemini: number; union: number; look_first: Record<Model, number> }; flags: Flag[] }

export function flagCounts(flags: Flag[]) {
  const n = (m: Model) => flags.filter((f) => f.detail[m]?.changed).length;
  const lf = (m: Model) => flags.filter((f) => f.look_first_models.includes(m)).length;
  return { claude: n('claude'), gemini: n('gemini'), union: flags.length, look_first: { claude: lf('claude'), gemini: lf('gemini') } };
}

/** A flag file checked against the run being loaded: right kind, counts agree, and for this model every flag's R2 run and primary
 *  equal this run's files (so a flag file made from other files is refused). */
export function flagFileProblems(ff: FlagFile, model: Model, runLabel: string, plan: Map<string, Pick<PlanQuestion, 'decision' | 'links'>>): string[] {
  const out: string[] = [];
  if (ff.kind !== FLAG_REASON) out.push(`flag file kind is ${ff.kind}, expected ${FLAG_REASON}`);
  if (ff.r2?.[model]?.run_id !== runLabel) out.push(`the flag file was made from R2 run ${ff.r2?.[model]?.run_id ?? '?'}, this load is ${runLabel}`);
  const c = flagCounts(ff.flags);
  if (JSON.stringify(c) !== JSON.stringify(ff.counts)) out.push(`the flag file's counts (${JSON.stringify(ff.counts)}) do not match its flags (${JSON.stringify(c)})`);
  const seen = new Set<string>();
  for (const f of ff.flags) {
    if (seen.has(f.question_id)) out.push(`${f.question_id}: flagged twice`);
    seen.add(f.question_id);
    if (f.reason !== FLAG_REASON) out.push(`${f.question_id}: unknown flag reason ${f.reason}`);
    const d = f.detail[model];
    const q = plan.get(f.question_id);
    if (!q) { out.push(`${f.question_id}: flagged, but not in this run's files`); continue; }
    if (!d) { out.push(`${f.question_id}: no ${model} detail in the flag`); continue; }
    if (d.r2_run !== runLabel) out.push(`${f.question_id}: flag made from ${d.r2_run}, not ${runLabel}`);
    if (d.r2_label !== planLabel(q)) out.push(`${f.question_id}: the flag says the ${model} R2 primary is ${d.r2_label}, the file has ${planLabel(q)}`);
  }
  return out;
}

/** The rows cms_mapping_load_batch stores (p.review_flags). */
export const flagPayload = (flags: Flag[]) => flags.map((f) => ({ question_id: f.question_id, reason: f.reason, reason_text: f.reason_text, changed_by: f.changed_by,
  look_first: f.look_first, look_first_models: f.look_first_models, detail: f.detail }));
