// Passage model PR 3: reads (views 0067, tables 0064–0066) and writes (the audited admin functions of 0064–0066 only).
import { all } from './api';
import { approveQuestions } from './reviewApi';
import { setStatus } from './editApi';
import type { DataBlock, PassageFilter } from './passageLogic';
import { supabase } from './supabase';

const must = <T>(r: { data: unknown; error: { message: string } | null }): T => { if (r.error) throw new Error(r.error.message); return r.data as T; };
const rpc = async <T>(fn: string, args: Record<string, unknown>) => { const { data, error } = await supabase.rpc(fn, args); if (error) throw new Error(error.message); return data as T; };

export interface PassageRow {
  passage_id: string; class: number; locale: string; current_version: number; approved_version: number | null; retired_at: string | null;
  version_id: number; status: string; passage_type: string; title: string; word_count: number; reading_level: number | null; familiarity: string | null;
  setting_id: string | null; topic_note: string | null; image_status: string | null; originality_pending: boolean; created_from: string; length_override_reason: string | null;
  word_range: number[] | null; originality_result: string | null; originality_similarity: number | null; originality_longest_run: number | null; originality_closest_ref: string | null;
  run_code: string | null; questions_live: number; questions_approved: number; questions_recheck: number;
}
/** The filtered passage list (all rows; passages are few), oldest first, plus the values each filter can take. */
export async function passageList(f: PassageFilter): Promise<{ rows: PassageRow[]; runs: string[] }> {
  const rows = await all<PassageRow>((a, b) => {
    let q = supabase.from('cms_passage_list').select('*');
    if (f.run) q = q.eq('run_code', f.run);
    if (f.type) q = q.eq('passage_type', f.type);
    if (f.cls) q = q.eq('class', Number(f.cls));
    if (f.status === 'retired') q = q.not('retired_at', 'is', null);
    else { q = q.is('retired_at', null); if (f.status) q = q.eq('status', f.status); }
    return q.order('passage_id').range(a, b);
  });
  const runs = must<{ run_code: string | null }[]>(await supabase.from('cms_passage_list').select('run_code').not('run_code', 'is', null));
  return { rows, runs: [...new Set(runs.map((r) => r.run_code!))].sort().reverse() };
}
export async function passageRow(id: string): Promise<PassageRow | null> {
  return must<PassageRow | null>(await supabase.from('cms_passage_list').select('*').eq('passage_id', id).maybeSingle());
}
export interface PassageVersion { version_id: number; version_no: number; status: string; passage_type: string; title: string; text: string; data_blocks: DataBlock[];
  word_count: number; reading_level: number | null; setting_id: string | null; topic_note: string | null; familiarity: string | null; image_status: string | null;
  image_brief: Record<string, unknown> | null; image_path: string | null; length_override_reason: string | null; originality_pending: boolean }
export async function passageVersion(id: string, versionNo: number): Promise<PassageVersion> {
  return must<PassageVersion>(await supabase.from('cms_passage_versions').select('*').eq('passage_id', id).eq('version_no', versionNo).single());
}
export interface PassageQuestion { question_id: string; passage_id: string; topic_id: string; class: number; level: number | null; current_version: number; approved_version: number | null;
  retired_at: string | null; version_id: number; status: string; text: string; format: string; correct: string | null; item_type_id: string | null; comprehension_level: string | null;
  question_level: number | null; attributes_pending: boolean; originality_pending: boolean; image_status: string | null; needs_recheck: boolean;
  options: { position: number; text: string; is_correct: boolean }[]; solution: string | null }
/** A passage's questions (current versions, live first), with options and Solution 1. */
export async function passageQuestions(id: string): Promise<PassageQuestion[]> {
  const qs = must<Omit<PassageQuestion, 'options' | 'solution'>[]>(await supabase.from('cms_passage_question_list').select('*').eq('passage_id', id).order('question_id'));
  if (!qs.length) return [];
  const vids = qs.map((q) => q.version_id);
  const [opts, sols] = await Promise.all([
    supabase.from('cms_version_options').select('version_id, position, text, is_correct').in('version_id', vids).eq('part_label', '').order('position'),
    supabase.from('cms_version_solutions').select('version_id, text').in('version_id', vids).eq('slot', 1),
  ]);
  const o = must<{ version_id: number; position: number; text: string; is_correct: boolean }[]>(opts), s = must<{ version_id: number; text: string }[]>(sols);
  const order = (l: string | null) => ['literal', 'inferential', 'evaluative'].indexOf(l ?? '');
  return qs.map((q) => ({ ...q, options: o.filter((x) => x.version_id === q.version_id), solution: s.find((x) => x.version_id === q.version_id)?.text ?? null }))
    .sort((a, b) => Number(!!a.retired_at) - Number(!!b.retired_at) || order(a.comprehension_level) - order(b.comprehension_level) || a.question_id.localeCompare(b.question_id));
}
export interface Setting { setting_id: string; name: string }
export async function settingsList(): Promise<Setting[]> {
  return must<Setting[]>(await supabase.from('cms_settings').select('setting_id, name').neq('status', 'retired').order('name'));
}
export async function passageSettings(): Promise<Record<string, unknown>> {
  const rows = must<{ key: string; value: unknown }[]>(await supabase.from('cms_config').select('key, value')
    .in('key', ['passage_word_limits', 'passage_question_counts', 'passage_mix_topics', 'passage_originality']));
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

// ---------------------------------------------------------------- writes (audited functions)
export const setPassageStatus = (p: { passage_id: string; version_no: number; action: 'approve' | 'reject' | 'submit' | 'withdraw'; reason?: string | null; length_override_reason?: string | null }) =>
  rpc<{ status: string }>('cms_set_passage_status', { p });
export const savePassage = (p: Record<string, unknown>) => rpc<{ passage_id: string; version_no: number; mode: string; word_count: number }>('cms_save_passage', { p });
export const recheck = (passage_id: string, question_ids: string[] | null, reason?: string) =>
  rpc<{ rechecked: string[] }>('cms_passage_recheck', { p: { passage_id, ...(question_ids ? { question_ids } : {}), ...(reason ? { reason } : {}) } });
export const retirePassage = (p: { passage_id: string; retire: boolean; reason: string; confirm?: boolean }) => rpc<{ questions_retired: string[] }>('cms_retire_passage', { p });
export const savePassageSetting = (key: string, value: unknown, reason: string) => rpc<{ changed: boolean }>('cms_save_passage_settings', { p: { key, value, reason } });
export const approveQuestion = (id: string, versionNo: number) => setStatus(id, versionNo, 'approve', null);
export const rejectQuestion = (id: string, versionNo: number, reason: string) => setStatus(id, versionNo, 'reject', reason);
export const approveAll = (ids: string[]) => approveQuestions(ids, 'approved with its passage');
