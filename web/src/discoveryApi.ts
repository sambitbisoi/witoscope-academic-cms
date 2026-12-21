// Micro-concepts build step 5 (16 Dec 2026): reads for the Discovery review screen (0072 tables and view, RLS: admin only)
// and the four audited actions. Nothing else is written from here. Step 6 (0073): superseded runs, duplicate flags (read only).
// Step 8 (0075): Edit, Accept as existing with the statement choice, and single-row reads to refresh one card in place.
import { supabase } from './supabase';
import { all } from './api';
import type { DiscConcept, DiscGroup, DiscItem, DiscRun } from './discoveryLogic';

const must = <T>(r: { data: T | null; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
};

export const discRuns = async () =>
  must<DiscRun[]>(await supabase.from('cms_discovery_runs').select('run_id, subject, scope, models, prompt_versions, status, spend_usd, created_at, created_by, superseded_by, superseded_at, origin').order('created_at', { ascending: false }));
export const discConcepts = async (run: string) =>
  must<DiscConcept[]>(await supabase.from('cms_discovery_concepts').select('*').eq('run_id', run).order('concept_class').order('concept_id'));
export const discGroups = async (run: string, concept: string) =>
  all<DiscGroup>((a, b) => supabase.from('cms_discovery_groups').select('*').eq('run_id', run).eq('concept_id', concept).order('group_pk').range(a, b));
export const discItems = async (run: string, concept: string) =>
  all<DiscItem>((a, b) => supabase.from('cms_discovery_items').select('item_id, concept_id, model, kind, idx, payload, flags').eq('run_id', run).eq('concept_id', concept).order('item_id').range(a, b));
/** The other groups a group's dup_of points to (names for the badge, concept for the jump link). */
export const discGroupsByPk = async (pks: number[]) =>
  pks.length ? must<Pick<DiscGroup, 'group_pk' | 'concept_id' | 'kind' | 'group_id' | 'chosen' | 'status'>[]>(
    await supabase.from('cms_discovery_groups').select('group_pk, concept_id, kind, group_id, chosen, status').in('group_pk', pks)) : [];
export interface ConceptMicro { micro_id: string; name: string; statement: string | null; type: string; status: string }
export const conceptMicros = async (concept: string) =>
  must<ConceptMicro[]>(await supabase.from('cms_micro_concepts').select('micro_id, name, statement, type, status').eq('concept_id', concept).neq('status', 'retired').order('micro_id'));

const rpc = async (fn: string, args: Record<string, unknown>) => {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as { changed: boolean; micro_id?: string; spt_id?: string; status: string };
};
export const acceptGroup = (group: number, edited: Record<string, unknown>) => rpc('cms_accept_discovery_group', { p_group: group, p_edited: Object.keys(edited).length ? edited : null });
/** 0075 / 0077: statement and name null = keep the existing micro-concept's text; otherwise that field is replaced (audited). */
export const acceptExisting = (group: number, microId: string, note: string, statement: string | null = null, name: string | null = null) =>
  rpc('cms_accept_discovery_group_existing', { p_group: group, p_micro_id: microId, p_note: note.trim() || null, p_statement: statement?.trim() || null,
    p_name: name?.trim() || null });
export const rejectGroup = (group: number, note: string) => rpc('cms_reject_discovery_group', { p_group: group, p_note: note.trim() || null });
export const acceptTrap = (group: number, edited: Record<string, unknown>) => rpc('cms_accept_trap_group', { p_group: group, p_edited: Object.keys(edited).length ? edited : null });
/** 0075: Edit (any status but rejected): the record, the question, and on an accepted group the MCR / SPT it created. */
export const editGroup = (group: number, edits: Record<string, unknown>, note: string) => rpc('cms_edit_discovery_group', { p_group: group, p_edits: edits, p_note: note.trim() || null });

// ---------------------------------------------------------------- 0075: refresh one card and one row of the left list (no full reload)
export const discGroup = async (pk: number) => must<DiscGroup[]>(await supabase.from('cms_discovery_groups').select('*').eq('group_pk', pk))[0] ?? null;
export const discConcept = async (run: string, concept: string) =>
  must<DiscConcept[]>(await supabase.from('cms_discovery_concepts').select('*').eq('run_id', run).eq('concept_id', concept))[0] ?? null;
