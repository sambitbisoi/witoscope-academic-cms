// Micro-concepts build step 5 (16 Dec 2026): reads for the Discovery review screen (0072 tables and view, RLS: admin only)
// and the four audited actions. Nothing else is written from here. Step 6 (0073): superseded runs, duplicate flags (read only).
import { supabase } from './supabase';
import { all } from './api';
import type { DiscConcept, DiscGroup, DiscItem, DiscRun } from './discoveryLogic';

const must = <T>(r: { data: T | null; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
};

export const discRuns = async () =>
  must<DiscRun[]>(await supabase.from('cms_discovery_runs').select('run_id, subject, scope, models, prompt_versions, status, spend_usd, created_at, created_by, superseded_by, superseded_at').order('created_at', { ascending: false }));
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
export const acceptGroup = (group: number, edited: Record<string, string>) => rpc('cms_accept_discovery_group', { p_group: group, p_edited: Object.keys(edited).length ? edited : null });
export const acceptExisting = (group: number, microId: string, note: string) => rpc('cms_accept_discovery_group_existing', { p_group: group, p_micro_id: microId, p_note: note.trim() || null });
export const rejectGroup = (group: number, note: string) => rpc('cms_reject_discovery_group', { p_group: group, p_note: note.trim() || null });
export const acceptTrap = (group: number, edited: Record<string, string>) => rpc('cms_accept_trap_group', { p_group: group, p_edited: Object.keys(edited).length ? edited : null });
