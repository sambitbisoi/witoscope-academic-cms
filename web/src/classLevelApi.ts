// Class levels tab (build phase 1): reads the security_invoker views and the one-click save cms_set_class_level (audited).
import { supabase } from './supabase';
import { all } from './api';
import type { LevelRow, LevelValue } from './classLevelLogic';

const must = <T>(r: { data: T | null; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
};

export const levelRows = () =>
  all<LevelRow>((a, b) => supabase.from('cms_micro_class_level_rows').select('*').order('concept_id').order('key').range(a, b));

export const levelRow = async (key: string) =>
  must<LevelRow | null>(await supabase.from('cms_micro_class_level_rows').select('*').eq('key', key).maybeSingle());

/** Save one cell at once (agreed exception to the explicit-Save rule). value null = Auto (back to the calculated value). */
export const setLevel = async (key: string, cls: number, value: LevelValue | null) =>
  must<{ manual_value: LevelValue | null; calc_value: LevelValue }>(await supabase.rpc('cms_set_class_level', { p_key: key, p_class: cls, p_value: value ?? 'auto', p_note: null }));

export interface LinkedQuestion { key: string; class: number; question_id: string; origin: 'ncert' | 'dav'; role: string; association: string; source: string; strong: boolean }
export const linkedQuestions = async (key: string) =>
  must<LinkedQuestion[]>(await supabase.from('cms_micro_level_links').select('*').eq('key', key).order('class').order('question_id'));

export const lastRecalc = async () =>
  must<{ recalc_at: string | null; last_result: Record<string, number> | null } | null>(await supabase.from('cms_levels_state').select('recalc_at, last_result').maybeSingle());
