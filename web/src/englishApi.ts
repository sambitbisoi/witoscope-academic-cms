// English E4 (plan docs/plan-2026-11-28-english-grammar.md §5): what the English screens read and write.
// Writes go only through cms_save_english_question / cms_save_item_type (0056) and the shared cms_set_status.
import { all, type QuestionRow } from './api';
import { supabase } from './supabase';
import { aliasCandidates } from './englishLogic';

const must = <T>(r: { data: T | null; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
};
const none = Promise.resolve({ data: [], error: null });

export interface ItemType { item_type_id: string; name: string; example: string | null; note: string | null; status: string; sort: number }
export const itemTypes = async () => must<ItemType[]>(await supabase.from('cms_item_types').select('item_type_id, name, example, note, status, sort').order('sort'));

export interface GrammarConcept {
  concept_id: string; topic_id: string | null; name: string; class: number; classes: number[] | null; status: string; rule: string | null; examples: string | null;
  frequency: string | null; is_exception: boolean | null; secondary_topic_ids: string[] | null; source_note: string | null; review_note: string | null;
  check_notes: string | null; notes: string | null; aliases: string[] | null; regional_flag: boolean; regional_note: string | null;
  regional_item_rule: string | null; regional_other_forms: string[] | null;
}
const CONCEPT_COLS = 'concept_id, topic_id, name, class, classes, status, rule, examples, frequency, is_exception, secondary_topic_ids, source_note, review_note, check_notes, notes, aliases, regional_flag, regional_note, regional_item_rule, regional_other_forms';
export interface Item { misconception_id: string; concept_id: string; item_no: number; description: string; status: string }

export async function conceptsByIds(ids: string[]): Promise<Map<string, GrammarConcept>> {
  const u = [...new Set(ids.filter(Boolean))];
  if (!u.length) return new Map();
  return new Map(must<GrammarConcept[]>(await supabase.from('cms_concepts').select(CONCEPT_COLS).in('concept_id', u)).map((c) => [c.concept_id, c]));
}
export async function itemsOf(conceptIds: string[]): Promise<Item[]> {
  const u = [...new Set(conceptIds.filter(Boolean))];
  if (!u.length) return [];
  return must<Item[]>(await supabase.from('cms_misconceptions').select('misconception_id, concept_id, item_no, description, status').in('concept_id', u).order('concept_id').order('item_no'));
}
/** The concept picker: this topic's concepts first, then a search over every Grammar concept (ID, name or old NEW-xx alias). */
export async function topicConcepts(topicId: string) {
  return must<GrammarConcept[]>(await supabase.from('cms_concepts').select(CONCEPT_COLS).eq('topic_id', topicId).neq('status', 'retired').order('concept_id'));
}
/** Q43: the topic's retired concepts (kept, never deleted; restored from the Concepts tab in Edit mode). */
export async function retiredConcepts(topicId: string) {
  return must<GrammarConcept[]>(await supabase.from('cms_concepts').select(CONCEPT_COLS).eq('topic_id', topicId).eq('status', 'retired').order('concept_id'));
}
export async function findConcepts(text: string): Promise<GrammarConcept[]> {
  const s = text.trim().replace(/[,()*%]/g, ' ').trim();
  if (s.length < 2) return [];
  const al = aliasCandidates(s);
  const [byText, byAlias] = await Promise.all([
    supabase.from('cms_concepts').select(CONCEPT_COLS).eq('subject', 'grammar').neq('status', 'retired').or(`concept_id.ilike.*${s}*,name.ilike.*${s}*`).order('concept_id').limit(20),
    al.length ? supabase.from('cms_concepts').select(CONCEPT_COLS).overlaps('aliases', al).order('concept_id').limit(20) : none,
  ]);
  const out = new Map<string, GrammarConcept>();
  for (const c of [...must<GrammarConcept[]>(byAlias), ...must<GrammarConcept[]>(byText)]) out.set(c.concept_id, c);
  return [...out.values()];
}

// ---------------------------------------------------------------- the topic's English questions
export type EnglishRow = QuestionRow & { question_level: number | null; item_type_id: string | null; markers: number | null;
  run_code: string | null; regional_item_rule: string | null; misconception_id: string | null; warnings: string[]; concepts: { concept_id: string; involvement: number }[]; flagged: boolean;
  /** Q47 (0061) */ twin_group_id: string | null; is_extra: boolean };
export async function englishTopicData(topicId: string) {
  const questions = await all<QuestionRow & { question_level: number | null; item_type_id: string | null; markers: number | null; twin_group_id: string | null; is_extra: boolean }>((a, b) =>
    supabase.from('cms_question_list').select('*').eq('topic_id', topicId).order('question_id').range(a, b));
  const vids = questions.map((q) => q.version_id);
  const [vers, warns, vcs, concepts, types] = await Promise.all([
    vids.length ? supabase.from('cms_question_versions').select('version_id, run_id, regional_item_rule, misconception_id').in('version_id', vids) : none,
    vids.length ? supabase.from('cms_english_warnings').select('version_id, code').in('version_id', vids) : none,
    vids.length ? supabase.from('cms_version_concepts').select('version_id, concept_id, involvement').in('version_id', vids) : none,
    topicConcepts(topicId),
    itemTypes(),
  ]);
  const v = must<{ version_id: number; run_id: number | null; regional_item_rule: string | null; misconception_id: string | null }[]>(vers);
  const runIds = [...new Set(v.map((x) => x.run_id).filter((x): x is number => x !== null))];
  const runs = runIds.length ? must<{ run_id: number; run_code: string | null }[]>(await supabase.from('cms_generation_runs').select('run_id, run_code').in('run_id', runIds)) : [];
  const vc = must<{ version_id: number; concept_id: string; involvement: number }[]>(vcs);
  const extra = await conceptsByIds(vc.map((x) => x.concept_id).filter((id) => !concepts.some((c) => c.concept_id === id)));
  const allConcepts = new Map([...concepts.map((c) => [c.concept_id, c] as const), ...extra]);
  const w = must<{ version_id: number; code: string }[]>(warns);
  const rows: EnglishRow[] = questions.map((q) => {
    const x = v.find((y) => y.version_id === q.version_id);
    const cs = vc.filter((y) => y.version_id === q.version_id).map((y) => ({ concept_id: y.concept_id, involvement: Number(y.involvement) }));
    return { ...q, run_code: runs.find((r) => r.run_id === x?.run_id)?.run_code ?? null, regional_item_rule: x?.regional_item_rule ?? null, misconception_id: x?.misconception_id ?? null,
      warnings: w.filter((y) => y.version_id === q.version_id).map((y) => y.code), concepts: cs, flagged: cs.some((c) => allConcepts.get(c.concept_id)?.regional_flag) };
  });
  // clean reading view (Q42): each concept's numbered items for "▸ more"; Q43: retired concepts (restore in Edit mode)
  const [items, retired] = await Promise.all([itemsOf(concepts.map((c) => c.concept_id)), retiredConcepts(topicId)]);
  return { questions: rows, concepts: allConcepts, topicConcepts: concepts, itemTypes: types, items, retired };
}

// ---------------------------------------------------------------- one version (detail)
export interface EnglishVersionInfo {
  derived: { load: number | null; load_driver: string | null; trap_level: number; markers: number; marker_list: string[]; steps_band: number | null; clone_key: string | null; central_concepts: string | null } | null;
  level: { level_1_5: number | null; level_label: string | null; tier: string | null } | null;
  warnings: { code: string; message: string; detail: string | null }[];
  concepts: Map<string, GrammarConcept>; items: Item[]; itemType: ItemType | null; runCode: string | null;
  /** Q47: the question's twin group, every member (this one included) */
  twins: { question_id: string; text: string; status: string; question_level: number | null; is_extra: boolean; retired_at: string | null }[];
}
export async function englishVersionInfo(versionId: number, conceptIds: string[], itemTypeId: string | null, runId: number | null, twinGroup: string | null = null): Promise<EnglishVersionInfo> {
  const [derived, level, warnings, concepts, items, it, run, tw] = await Promise.all([
    supabase.from('cms_english_derived').select('load, load_driver, trap_level, markers, marker_list, steps_band, clone_key, central_concepts').eq('version_id', versionId).maybeSingle(),
    supabase.from('cms_question_level').select('level_1_5, level_label, tier').eq('version_id', versionId).maybeSingle(),
    supabase.from('cms_english_warnings').select('code, message, detail').eq('version_id', versionId),
    conceptsByIds(conceptIds),
    itemsOf(conceptIds),
    itemTypeId ? supabase.from('cms_item_types').select('item_type_id, name, example, note, status, sort').eq('item_type_id', itemTypeId).maybeSingle() : Promise.resolve({ data: null, error: null }),
    runId ? supabase.from('cms_generation_runs').select('run_code').eq('run_id', runId).maybeSingle() : Promise.resolve({ data: null, error: null }),
    twinGroup ? supabase.from('cms_question_list').select('question_id, text, status, question_level, is_extra, retired_at').eq('twin_group_id', twinGroup).order('is_extra').order('question_id').limit(50)
      : Promise.resolve({ data: [], error: null }),
  ]);
  return { derived: must(derived), level: must(level), warnings: must(warnings), concepts, items, itemType: must<ItemType | null>(it), runCode: (must<{ run_code: string | null } | null>(run))?.run_code ?? null,
    twins: must<EnglishVersionInfo['twins']>(tw) ?? [] };
}

// ---------------------------------------------------------------- the concept page
export async function conceptPage(conceptId: string) {
  const c = must<(GrammarConcept & { subject: string }) | null>(await supabase.from('cms_concepts').select(`${CONCEPT_COLS}, subject`).eq('concept_id', conceptId).maybeSingle());
  if (!c) return null;
  const [items, topic, secondary, links] = await Promise.all([
    itemsOf([conceptId]),
    c.topic_id ? supabase.from('cms_topics').select('topic_id, name, class, chapter_id').eq('topic_id', c.topic_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    c.secondary_topic_ids?.length ? supabase.from('cms_topics').select('topic_id, name, class, chapter_id').in('topic_id', c.secondary_topic_ids) : none,
    supabase.from('cms_version_concepts').select('version_id, involvement').eq('concept_id', conceptId),
  ]);
  const l = must<{ version_id: number; involvement: number }[]>(links);
  const qs = l.length ? await all<QuestionRow & { question_level: number | null; item_type_id: string | null }>((a, b) => supabase.from('cms_question_list').select('*').in('version_id', l.map((x) => x.version_id)).order('question_id').range(a, b)) : [];
  return {
    concept: c, items, topic: must<{ topic_id: string; name: string; class: number; chapter_id: string } | null>(topic),
    secondary: must<{ topic_id: string; name: string; class: number; chapter_id: string }[]>(secondary),
    questions: qs.map((q) => ({ ...q, involvement: Number(l.find((x) => x.version_id === q.version_id)?.involvement ?? 0) })),
  };
}

// ---------------------------------------------------------------- saves
export interface EnglishSave {
  mode: 'create' | 'edit' | 'typo_fix'; question_id?: string; base_version_no?: number; topic_id: string; level: number; reason?: string | null;
  setting_id: string | null; text: string; format: string; options: { text: string; correct: boolean }[]; correct: string | null; accepted: string[];
  word_tiles: string[] | null; correction: string | null; question_level: number | null; item_type_id: string | null;
  reading: number | null; steps: number | null; inhibition: number | null; visual: number | null; irrelevant_info: boolean | null; is_pure_fact: boolean | null; hidden_idea: boolean | null;
  setting_familiarity: string | null; word_set_id: string | null; regional_item_rule?: string | null; misconception_id: string | null; duration_s: number | null;
  picture_needed: boolean; figure_description: string | null; author_notes: string | null;
  concepts: { concept_id: string; involvement: number }[];
  wrong: { position?: number; value?: string; tag: string; misconception_id?: string | null; target_concept_id?: string | null; why?: string | null }[];
  hints: string[]; solution_1: string;
}
export async function saveEnglish(p: EnglishSave): Promise<{ question_id: string; version_no: number; mode: string; attributes_pending: boolean }> {
  return must(await supabase.rpc('cms_save_english_question', { p }));
}
export async function saveItemType(p: { action: 'create' | 'edit' | 'retire' | 'restore'; item_type_id?: string; name?: string; example?: string; reason?: string }) {
  return must(await supabase.rpc('cms_save_item_type', { p }));
}
export async function settingsList() {
  return must<{ setting_id: string; name: string; subject: string; status: string }[]>(await supabase.from('cms_settings').select('setting_id, name, subject, status').neq('status', 'retired').order('name'));
}

/** Q43 (0058): add / edit / retire / restore an English concept with its misconception items (admin; audited before → after). */
export interface ConceptSave {
  action: 'create' | 'edit' | 'retire' | 'restore'; concept_id?: string; topic_id?: string; reason?: string | null;
  name?: string; rule?: string; examples?: string | null; class?: number; classes?: number[]; frequency?: string | null; is_exception?: boolean | null;
  secondary_topic_ids?: string[]; source_note?: string | null; check_notes?: string | null; notes?: string | null; aliases?: string[];
  regional_flag?: boolean; regional_item_rule?: string | null; regional_note?: string | null; regional_other_forms?: string[];
  items?: { item_no?: number; text: string; status: 'active' | 'retired' }[];
}
export async function saveGrammarConcept(p: ConceptSave): Promise<{ concept_id: string; result: string }> {
  return must(await supabase.rpc('cms_save_grammar_concept', { p }));
}
