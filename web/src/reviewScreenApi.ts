// Review screen + display mapping (0092). One light call per thing shown: the left list, one item's questions, the "i" pop-ups
// (loaded only on click), search, the upload preview and save, approve / reject of the micro-concept.
import type { Card, Subject } from '../../shared/review.ts';
import { supabase } from './supabase';

const rpc = async <T>(fn: string, args: Record<string, unknown>): Promise<T> => {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
};

export interface TreeRow { position: number; chapter: string; topic: string; item_id: string; name: string | null; status: string | null; kind: string | null;
  live: boolean; replaced_by: string | null; n_class: number; n_all: number; open_class: number; open_all: number }
export interface UnplacedItem { item_id: string; name: string | null; status: string | null; kind: string; live: boolean; replaced_by: string | null;
  n_class: number; n_all: number; open_class: number; open_all: number }
export interface Tree { subject: Subject; class: number; upload: { upload_id: number; file_name: string | null; created_at: string; n_rows: number } | null;
  rows: TreeRow[]; unplaced: { no_primary_class: number; no_primary_all: number; items: UnplacedItem[] } }

export const reviewTree = (subject: Subject, cls: number) => rpc<Tree>('cms_review_tree', { p_subject: subject, p_class: cls });
/** item null = questions with no primary (paged). */
export const itemQuestions = (subject: Subject, item: string | null, cls: number, all: boolean, offset = 0, limit = 500) =>
  rpc<{ total: number; questions: Card[] }>('cms_review_item_questions', { p_subject: subject, p_item: item, p_class: cls, p_all: all, p_offset: offset, p_limit: limit });
export const questionInfo = (id: string) => rpc<QuestionInfo | null>('cms_review_question_info', { p_question_id: id });
export const itemInfo = (subject: Subject, item: string) => rpc<ItemInfo>('cms_review_item_info', { p_subject: subject, p_item: item });
export const reviewSearch = (text: string) => rpc<SearchResult>('cms_review_search', { p_text: text });

export interface QuestionInfo {
  question: Record<string, unknown>; version: Record<string, unknown>; text: string; primary_item: string | null;
  options: Record<string, unknown>[] | null; parts: Record<string, unknown>[] | null;
  micro_links: { key: string; role: string; association: string | null; source: string; name: string | null; status: string | null }[] | null;
  content_rows: { row_id: string; role: string; rank: string; proposed: boolean; text: string }[] | null;
  topic: { topic_id: string; name: string; class: number } | null;
  parent: { question_id: string; origin: string | null; made_how: string | null; book_citations: Citation[]; parent_source_ref: string | null } | null;
  n_clones: number;
}
export interface Citation { publisher?: string; source_id?: string; class?: number; page_from?: number; page_to?: number; ref_id?: string }
export interface ItemInfo {
  item: Record<string, unknown> | null; attributes: Record<string, unknown> | null;
  concept: { concept_id: string; name: string; class: number; classes: string | null; topic_id: string } | null;
  topic: { topic_id: string; name: string; class: number } | null;
  mapping: { class: number; chapter: string; topic: string }[] | null;
  class_levels: { class: number; calc: string | null; manual: string | null; n_dav: number; n_ncert: number }[] | null;
  counts: { class: number; n: number; approved: number }[] | null;
}
export interface SearchResult {
  questions: { question_id: string; subject: Subject; class: number; retired: boolean; status: string; text: string; item_id: string | null; item_name: string | null; mapped: boolean }[];
  items: { subject: Subject; item_id: string; name: string | null; status: string; live: boolean; replaced_by: string | null; mapped_classes: number[]; concept_class: number | null }[];
}

export interface ApproveItemResult { item: string; status_before: string | null; status: string | null; approved: { question_id: string }[];
  already: { question_id: string }[]; skipped: { question_id: string; reason: string }[]; not_shown: number }
export const approveItem = (p: { subject: Subject; item: string; cls: number; all: boolean; questionIds: string[]; note?: string }) =>
  rpc<ApproveItemResult>('cms_review_approve_item', { p_subject: p.subject, p_item: p.item, p_class: p.cls, p_all: p.all, p_question_ids: p.questionIds, p_note: p.note?.trim() || null });
export const rejectItem = (p: { subject: Subject; item: string; note?: string }) =>
  rpc<{ item: string; status: string }>('cms_review_reject_item', { p_subject: p.subject, p_item: p.item, p_note: p.note?.trim() || null });

// ---------------------------------------------------------------- display mapping
export interface CheckProblem { row: number; class: number | null; chapter: string | null; topic: string | null; item: string | null;
  state: 'unknown' | 'retired' | 'duplicate' | 'bad'; note: string; name: string | null }
export interface MapCheck { subject: Subject; n_rows: number; n_ready: number; n_unknown: number; n_retired: number; n_duplicate: number; n_bad: number;
  can_save: boolean; problems: CheckProblem[]; n_missing: number; n_missing_questions: number; missing: { class: number; item: string; name: string | null; n: number }[] }
type Rows = { row: number; class: number | string | null; chapter: string | null; topic: string | null; item: string | null }[];
export const checkMapping = (subject: Subject, rows: Rows) => rpc<MapCheck>('cms_display_map_check', { p_subject: subject, p_rows: rows });
export const saveMapping = (subject: Subject, fileName: string, rows: Rows, note: string) =>
  rpc<{ upload_id: number; n_rows: number; skipped: unknown[] }>('cms_display_map_save', { p_subject: subject, p_file_name: fileName, p_rows: rows, p_note: note.trim() || null });
export const exportMapping = (subject: Subject) =>
  rpc<{ upload: { upload_id: number; file_name: string | null; created_at: string; n_rows: number; skipped: unknown[] } | null;
    rows: { class: number; chapter: string; topic: string; item: string; name: string | null; status: string | null }[] }>('cms_display_map_export', { p_subject: subject });
