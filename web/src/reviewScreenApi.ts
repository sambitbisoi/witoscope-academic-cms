// Review screen + display mapping (0092). One light call per thing shown: the chapter drop-down, one chapter, one item's questions, the "i" pop-ups
// (loaded only on click), search, the upload preview and save. Browsing only: nothing is approved or rejected here.
import type { Card, Subject } from '../../shared/review.ts';
import { supabase } from './supabase';

const rpc = async <T>(fn: string, args: Record<string, unknown>): Promise<T> => {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
};

export interface Upload { upload_id: number; file_name: string | null; created_at: string; n_rows: number }
export interface Chapters { subject: Subject; class: number; upload: Upload | null;
  chapters: { no: number; name: string; n_topics: number; n_items: number }[]; item_chapter: number | null }
/** One item of the left list (a mapping row, or an Unplaced item). */
export interface ListItem { item_id: string; name: string | null; status: string | null; kind: string | null; live: boolean; replaced_by: string | null;
  description: string | null; attrs: Record<string, string | number | boolean> | null; n: number; open: number }
export interface ChapterRow extends ListItem { position: number; chapter: string; topic: string; n_adv: number }
export interface Chapter { subject: Subject; class: number; chapter: number; n_chapters: number; rows: ChapterRow[] }
export interface Unplaced { subject: Subject; class: number; no_primary: number; items: ListItem[] }

export const reviewChapters = (subject: Subject, cls: number, item?: string | null) =>
  rpc<Chapters>('cms_review_chapters', { p_subject: subject, p_class: cls, p_item: item ?? null });
export const reviewChapter = (subject: Subject, cls: number, chapter: number) =>
  rpc<Chapter>('cms_review_chapter', { p_subject: subject, p_class: cls, p_chapter: chapter });
/** The Achiever view: the chapter's L4 + L5 questions of the class, in left-list order, paged. */
export const reviewChapterAdvanced = (subject: Subject, cls: number, chapter: number, offset = 0, limit = 100) =>
  rpc<{ total: number; order: { question_id: string; item_id: string }[]; questions: Card[] }>('cms_review_chapter_advanced',
    { p_subject: subject, p_class: cls, p_chapter: chapter, p_offset: offset, p_limit: limit });
export const reviewUnplaced = (subject: Subject, cls: number) => rpc<Unplaced>('cms_review_unplaced', { p_subject: subject, p_class: cls });
/** item null = questions with no primary (paged). */
export const itemQuestions = (subject: Subject, item: string | null, cls: number, offset = 0, limit = 500) =>
  rpc<{ total: number; questions: Card[] }>('cms_review_item_questions', { p_subject: subject, p_item: item, p_class: cls, p_offset: offset, p_limit: limit });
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
