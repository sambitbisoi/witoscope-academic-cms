// Images phase 1 (Sambit 18 Dec 2026, Route B): pictures of a discovery group. Reads through cms_image_panel and writes only
// through the audited admin functions of 0078 (descriptions, queue / cancel a job, approve / reject a picture). Pictures are
// shown through the signed-link route (/api/files/sign); the drawing itself runs on the Mac (npm run images:worker).
import { supabase } from './supabase';

const rpc = async <T>(fn: string, args: Record<string, unknown>) => {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
};

export type Slot = 'question' | 'option';
export interface PanelMedia { slot: Slot; option_key: string | null; description: string; alt_text: string | null; updated_at: string }
export interface PanelImage { image_id: number; slot: Slot; option_key: string | null; state: 'current' | 'previous'; check_state: string; image_path: string;
  width: number | null; height: number | null; model: string | null; description: string | null; style_version: string | null; attempt_no: number | null;
  job_id: number | null; cost_usd: number | null; note: string | null; created_at: string;
  // 0080: how the picture was drawn (null on pictures from before 0080: Gemini)
  source?: string | null; method?: 'code' | 'gemini' | null; classification?: 'geometric' | 'representative' | null; classification_reason?: string | null;
  spec?: Record<string, unknown> | null; spec_sha?: string | null; route_note?: string | null }
export interface PanelCheck { check_id: number; job_id: number; attempt_no: number; verdict: 'pass' | 'fail'; confusing: boolean;
  issues: { code: string; where: string; detail: string }[]; picked: string | null; key: string | null; match: boolean; reason: string | null; model: string;
  image_ids: number[]; created_at: string }
export interface PanelJob { job_id: number; scope: 'all' | 'question' | 'options'; option_keys: string[] | null; status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  result: string | null; reason: string | null; origin: 'button' | 'batch'; image_model: string | null; method?: ImageMethod | null; kept?: number; attempts: number; estimate_usd: number | null;
  cost_usd: number | null; created_at: string; started_at: string | null; finished_at: string | null; lease_by: string | null }
export interface ImagePanel { group_pk: number; image_status: string | null; media: PanelMedia[]; images: PanelImage[]; checks: PanelCheck[]; jobs: PanelJob[];
  worker: { worker_id: string; heartbeat_at: string; alive: boolean } | null }

export type MediaEdit = { question?: { description: string; alt_text: string | null } | null; options?: { key: string; description: string; alt_text: string | null }[]; remove?: string[] };

export const imagePanel = (group: number) => rpc<ImagePanel>('cms_image_panel', { p_group: group });
export const saveMedia = (group: number, m: MediaEdit, note?: string) => rpc<{ changed: boolean; image_status: string | null }>('cms_image_save_media', { p: { group_pk: group, ...m, note: note?.trim() || null } });
export type ImageMethod = 'auto' | 'code' | 'gemini';
export const queueJob = (group: number, o: { scope: 'all' | 'question' | 'options'; option_keys?: string[]; image_model?: string | null; method?: ImageMethod; estimate_usd: number } & MediaEdit, note?: string) =>
  rpc<{ job_id: number; image_status: string }>('cms_image_queue', { p: { group_pk: group, ...o, note: note?.trim() || null } });
export const cancelJob = (job: number, note?: string) => rpc<unknown>('cms_image_cancel', { p_job: job, p_note: note?.trim() || null });
export const approveImage = (image: number, note?: string) => rpc<unknown>('cms_image_approve', { p_image: image, p_note: note?.trim() || null });
export const rejectImage = (image: number, note: string) => rpc<unknown>('cms_image_reject', { p_image: image, p_note: note.trim() });
/** 0079 (Sambit 18 Dec 2026): an earlier picture becomes the current one of its slot (audited). */
export const restoreImage = (image: number, note?: string) => rpc<{ changed: boolean; image_status: string | null }>('cms_image_restore', { p_image: image, p_note: note?.trim() || null });
