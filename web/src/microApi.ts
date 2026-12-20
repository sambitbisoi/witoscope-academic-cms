// Micro-concepts build step 4: reads for the micro-concept tree (the 0071 security_invoker views) and the two audited
// actions (cms_set_micro_concept_status, cms_flag_question_micro_concept). Loaded per concept on expand.
import { supabase } from './supabase';
import { all } from './api';
import { safeSearch } from './logic';
import { SHORTFALL_OR, type CascadeResult, type LinkCounts, type MicroFilters, type MicroStats } from './microLogic';

const must = <T>(r: { data: T | null; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
};

export interface MicroConceptRow { concept_id: string; name: string; class: number; subject: string; n_micro: number; n_micro_active: number; n_micro_retired: number; n_questions: number; n_primary_questions: number;
  /** 0081 (cms_micro_concept_tree_concepts): n_questions counts hand + the active mapping run; the split and the questions waiting on Discovery groups */
  n_questions_hand?: number; n_questions_mapping?: number; n_waiting?: number; n_waiting_primary?: number }

// 0081 (Sambit 20 Dec 2026): the Tree reads the combined views (question links = hand + the active mapping run). Before the
// migration (a preview on a database without 0081) it falls back to the 0071 views: hand counts only.
const TREE_STATS = 'cms_micro_concept_tree_stats', HAND_STATS = 'cms_micro_concept_stats';
const TREE_CONCEPTS = 'cms_micro_concept_tree_concepts', HAND_CONCEPTS = 'cms_micro_concept_concepts';
let combined = true;
async function tryCombined<T>(fn: (stats: string, concepts: string) => Promise<T>): Promise<T> {
  if (combined) {
    try { return await fn(TREE_STATS, TREE_CONCEPTS); } catch (e) {
      if (!/cms_micro_concept_tree_(stats|concepts)/.test((e as Error).message)) throw e;
      combined = false;
    }
  }
  return fn(HAND_STATS, HAND_CONCEPTS);
}
export const microConcepts = () => tryCombined((_, concepts) =>
  all<MicroConceptRow>((a, b) => supabase.from(concepts).select('*').order('class').order('concept_id').range(a, b)));

type TreeRow = MicroStats & Partial<Omit<LinkCounts, 'n_primary' | 'n_secondary'>>;
/** the split and the waiting counts of a combined row, as MicroStats.links (none on the 0071 view) */
const withLinks = (ms: TreeRow[]): MicroStats[] => ms.map((m) => (m.n_primary_hand == null ? m : {
  ...m, links: { n_primary: m.n_primary, n_secondary: m.n_secondary, n_primary_hand: m.n_primary_hand, n_secondary_hand: m.n_secondary_hand ?? 0,
    n_primary_mapping: m.n_primary_mapping ?? 0, n_secondary_mapping: m.n_secondary_mapping ?? 0, n_primary_waiting: m.n_primary_waiting ?? 0, n_secondary_waiting: m.n_secondary_waiting ?? 0 } }));

/** The micro-concepts of one concept (on expand). */
export const microsOf = (conceptId: string) => tryCombined(async (stats) =>
  withLinks(must<TreeRow[]>(await supabase.from(stats).select('*').eq('concept_id', conceptId))));

export const microOne = (microId: string) => tryCombined(async (stats) => {
  const m = must<TreeRow | null>(await supabase.from(stats).select('*').eq('micro_id', microId).maybeSingle());
  return m ? withLinks([m])[0]! : null;
});

/** IDs (concept, micro-concept) that match the filters, applied in the database: only two short columns come back. */
export function matchingMicros(f: MicroFilters): Promise<{ concept_id: string; micro_id: string }[]> {
  return tryCombined((stats) => all<{ concept_id: string; micro_id: string }>((a, b) => {
    let q = supabase.from(stats).select('concept_id, micro_id');
    if (f.concept) q = q.eq('concept_id', f.concept);
    if (f.type) q = q.eq('type', f.type);
    if (f.status) q = q.eq('status', f.status);
    if (f.noQuestions) q = q.eq('n_primary', 0);
    if (f.flagged) q = q.gt('n_flagged', 0);
    if (f.cross) q = q.gt('n_cross', 0);
    if (f.shortfall) q = q.or(SHORTFALL_OR);
    const t = safeSearch(f.text);
    if (t) q = q.or(`name.ilike.*${t}*,statement.ilike.*${t}*,micro_id.ilike.*${t}*`);
    return q.order('micro_id').range(a, b);
  }));
}

export interface MicroQuestion {
  question_id: string; micro_id: string; concept_id: string; role: 'primary' | 'secondary'; confidence: string | null; source: string; reviewed: boolean; is_sample: boolean; note: string | null;
  flagged: boolean; flag_note: string | null; flagged_at: string | null; subject: string; bank: string; class: number; level: number | null; topic_id: string;
  retired_at: string | null; current_version: number; approved_version: number | null; version_no: number; status: string; stem: string; format: string | null;
  math_difficulty: string | null; load: number | null; tier: string | null; band: string | null; primary_micro_id: string | null; primary_concept_id: string | null;
  main_concepts: string[]; cross_concept: boolean; question_flagged: boolean; blockers: string[];
}
/** Approval blockers (cms_approval_blockers) of the questions shown, in one query. */
async function withBlockers(rows: Omit<MicroQuestion, 'blockers'>[]): Promise<MicroQuestion[]> {
  const ids = [...new Set(rows.map((r) => r.question_id))];
  const bs = ids.length ? must<{ question_id: string; reason: string }[]>(await supabase.from('cms_approval_blockers').select('question_id, reason').in('question_id', ids)) : [];
  const by = new Map<string, string[]>();
  for (const b of bs) by.set(b.question_id, [...(by.get(b.question_id) ?? []), b.reason].sort());
  return rows.map((r) => ({ ...r, blockers: by.get(r.question_id) ?? [] }));
}
export const microQuestions = async (microId: string) =>
  withBlockers(must(await supabase.from('cms_micro_concept_question_rows').select('*').eq('micro_id', microId).order('role').order('question_id')));
export const linksOfQuestion = async (questionId: string) =>
  withBlockers(must(await supabase.from('cms_micro_concept_question_rows').select('*').eq('question_id', questionId).order('role')));

export interface LinkedMisconception { misconception_id: string; description: string; status: string; concept_id: string }
export async function microMisconceptions(microId: string): Promise<LinkedMisconception[]> {
  const links = must<{ misconception_id: string }[]>(await supabase.from('cms_micro_concept_misconceptions').select('misconception_id').eq('micro_id', microId));
  if (!links.length) return [];
  return must<LinkedMisconception[]>(await supabase.from('cms_misconceptions').select('misconception_id, description, status, concept_id')
    .in('misconception_id', links.map((l) => l.misconception_id)).order('misconception_id'));
}

export async function setMicroStatus(microId: string, status: 'proposed' | 'draft' | 'active' | 'retired', note: string): Promise<CascadeResult> {
  const { data, error } = await supabase.rpc('cms_set_micro_concept_status', { p_micro_id: microId, p_status: status, p_note: note.trim() || null });
  if (error) throw new Error(error.message);
  return data as CascadeResult;
}
export async function flagQuestion(questionId: string, microId: string, flagged: boolean, note: string) {
  const { error } = await supabase.rpc('cms_flag_question_micro_concept', { p_question_id: questionId, p_micro_id: microId, p_flagged: flagged, p_note: note.trim() || null });
  if (error) throw new Error(error.message);
}
