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

export interface MicroConceptRow { concept_id: string; name: string; class: number; subject: string; n_micro: number; n_micro_active: number; n_micro_retired: number; n_questions: number; n_primary_questions: number }
export const microConcepts = async () =>
  all<MicroConceptRow>((a, b) => supabase.from('cms_micro_concept_concepts').select('*').order('class').order('concept_id').range(a, b));

/** 0081: the combined link counts (hand + the active mapping run) of some micro-concepts. Best effort: none if the view is missing. */
async function withLinks(ms: MicroStats[]): Promise<MicroStats[]> {
  if (!ms.length) return ms;
  const r = await supabase.from('cms_micro_concept_link_counts').select('*').in('micro_id', ms.map((m) => m.micro_id));
  if (r.error) return ms;
  const by = new Map((r.data as (LinkCounts & { micro_id: string })[]).map((x) => [x.micro_id, x]));
  const zero: LinkCounts = { n_primary: 0, n_secondary: 0, n_primary_hand: 0, n_secondary_hand: 0, n_primary_mapping: 0, n_secondary_mapping: 0 };
  return ms.map((m) => ({ ...m, links: by.get(m.micro_id) ?? zero }));
}

/** The micro-concepts of one concept (on expand). */
export const microsOf = async (conceptId: string) =>
  withLinks(must<MicroStats[]>(await supabase.from('cms_micro_concept_stats').select('*').eq('concept_id', conceptId)));

export const microOne = async (microId: string) => {
  const m = must<MicroStats | null>(await supabase.from('cms_micro_concept_stats').select('*').eq('micro_id', microId).maybeSingle());
  return m ? (await withLinks([m]))[0] : null;
};

/** IDs (concept, micro-concept) that match the filters, applied in the database: only two short columns come back. */
export async function matchingMicros(f: MicroFilters): Promise<{ concept_id: string; micro_id: string }[]> {
  return all((a, b) => {
    let q = supabase.from('cms_micro_concept_stats').select('concept_id, micro_id');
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
  });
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
