// Mapping tab (0081 Part B): reads (security_invoker views) and the two audited screen actions (cms_mapping_decide, cms_mapping_edit).
// Neither action touches a question: they change only the mapping rows and write an audit row per question.
import { supabase } from './supabase';
import { all } from './api';
import type { LinkRow, MapRow, TargetRef } from './mappingLogic';

const must = <T>(r: { data: T | null; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
};

export const mappingRows = () =>
  all<MapRow>((a, b) => supabase.from('cms_mapping_overview').select('*').order('question_id').range(a, b));

export const mappingRow = async (questionId: string) =>
  must<MapRow | null>(await supabase.from('cms_mapping_overview').select('*').eq('question_id', questionId).maybeSingle());

export const mappingLinks = async (questionId: string) =>
  must<LinkRow[]>(await supabase.from('cms_mapping_link_rows').select('*').eq('question_id', questionId).order('run_id').order('position'));

export interface ProposalRow { proposal_pk: number; run_id: number; proposal_id: string; title: string; statement: string; type: string | null; home_concept_id: string | null;
  question_ids: string[]; closest_existing: { micro_id?: string; name?: string; why_not?: string } | null; group_pk: number | null }
export const proposalsByPk = async (pks: number[]) =>
  pks.length ? must<ProposalRow[]>(await supabase.from('cms_mapping_proposals').select('*').in('proposal_pk', pks)) : [];

export interface TargetOption { target_kind: 'micro' | 'discovery_group'; key: string; group_pk: number | null; discovery_run_id: string | null; concept_id: string;
  status: string; micro_id: string | null; name: string | null; type: string | null; run_superseded: boolean; equiv_micro_id: string | null }
/** What a reviewer can pick for one concept: its micro-concepts (not retired) and its Discovery groups (not rejected, run not superseded). */
export async function targetsOf(conceptId: string): Promise<TargetOption[]> {
  const rows = must<TargetOption[]>(await supabase.from('cms_mapping_targets').select('target_kind, key, group_pk, discovery_run_id, concept_id, status, micro_id, name, type, run_superseded, equiv_micro_id')
    .eq('concept_id', conceptId).order('target_kind', { ascending: false }).order('key'));
  return rows.filter((t) => (t.target_kind === 'micro' ? t.status !== 'retired' : t.status !== 'rejected' && !t.run_superseded && !t.equiv_micro_id));
}

export const mathConcepts = async () =>
  all<{ concept_id: string; name: string; class: number }>((a, b) => supabase.from('cms_concepts').select('concept_id, name, class').eq('subject', 'math').neq('status', 'retired').order('class').order('name').range(a, b));

export const maxSecondary = async () => {
  const r = must<{ value: unknown } | null>(await supabase.from('cms_config').select('value').eq('key', 'mapping_max_secondary').maybeSingle());
  return Number(r?.value ?? 4) || 4;
};

export async function decide(items: { question_id: string; action: 'accept' | 'look'; run?: string | null }[], note: string | null) {
  return must<{ accepted: number; needs_another_look: number; unchanged: number }>(await supabase.rpc('cms_mapping_decide', { p_items: items, p_note: note }));
}

export async function editMapping(questionId: string, runLabel: string | null, links: { role: string; association: string; target: TargetRef }[], note: string | null) {
  return must<Record<string, unknown>>(await supabase.rpc('cms_mapping_edit', { p_question_id: questionId, p_run_label: runLabel, p_links: links, p_note: note }));
}

/** "Looks fine, keep" (Sambit 21 Dec 2026): resolve the questions' open review flags; no mapping changes. Audited. */
export async function keepFlags(questionIds: string[], note: string | null) {
  return must<{ resolved: number; no_open_flag: number }>(await supabase.rpc('cms_mapping_flag_keep', { p_questions: questionIds, p_note: note }));
}

/** Names of micro-concepts / Discovery groups by key (for the before / after line of a re-map flag). */
export async function targetNames(keys: string[]): Promise<Record<string, string>> {
  if (!keys.length) return {};
  const rows = must<{ key: string; name: string | null }[]>(await supabase.from('cms_mapping_targets').select('key, name').in('key', keys));
  return Object.fromEntries(rows.filter((r) => r.name).map((r) => [r.key, r.name!]));
}
