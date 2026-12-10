// All Browse reads, typed. Everything goes through RLS as the signed-in admin;
// counts come from the security_invoker views in migration 0010.
import { classSel, rollUp, safeSearch, SUBJECTS, topicCeiling, type ListQuestion, type ReviewStatus, type RollUp, type Subject, type TopicStats, type VersionRow } from './logic';
import { supabase } from './supabase';
import { aliasCandidates } from './englishLogic';
import type { SeqOrders } from '../../shared/sequence.ts';

const must = <T>(r: { data: T | null; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
};
const prefixOf = (s: Subject) => `${SUBJECTS.find((x) => x.id === s)!.prefix}C`;

/** PostgREST returns at most 1,000 rows per request: read in pages. */
export async function all<T>(make: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await make(from, from + 999);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

// ---------------------------------------------------------------- Home
export interface HomeStats { subject: Subject; class: number; chapters: number; topics: number; questions: number; approved: number; draft: number;
  in_review: number; gold: number; topics_with_questions: number; topics_all_levels: number }
export const homeStats = async () => must<HomeStats[]>(await supabase.from('cms_home_stats').select('*'));

export interface Job { job_id: number; type: string; status: string; progress: number; started_at: string | null; finished_at: string | null; error: string | null }
export const activeJobs = async () =>
  must<Job[]>(await supabase.from('cms_jobs').select('*').in('status', ['queued', 'running']).order('job_id', { ascending: false }).limit(5));

export interface LastImport { import_id: number; kind: string; file_path: string; started_at: string; result: string | null; chapter_id: string | null }
export const lastImport = async () =>
  must<LastImport[]>(await supabase.from('cms_imports').select('import_id, kind, file_path, started_at, result, chapter_id').order('import_id', { ascending: false }).limit(1))[0] ?? null;

// ---------------------------------------------------------------- Workspace tree
export interface Chapter { chapter_id: string; name: string; strand_id: string; sort: number; display_code: string | null; status?: string }
export interface Topic { topic_id: string; chapter_id: string; class: number; seq: number | null; name: string; topic_kind: 'normal' | 'achievers';
  taught_in_school: boolean; source_flags: Record<string, string>; status: string; sub_skills: string | null }
export type ClassStats = TopicStats & { n_revision?: number; n_clone_groups?: number };
/** classes: every class the topic is in (its own + cms_topic_classes, D2). */
export type TopicWithStats = Topic & { stats?: ClassStats; classes: number[] };

/** The topics of a subject, with every class each is in (D2). Shared by Browse and the curriculum map. */
export async function topicsWithClasses(subject: Subject) {
  const pre = `${prefixOf(subject)}*`;
  const [topics, mapped] = await Promise.all([
    all<Topic>((a, b) => supabase.from('cms_topics').select('topic_id, chapter_id, class, seq, name, topic_kind, taught_in_school, source_flags, status, sub_skills')
      .like('chapter_id', pre).order('class').order('seq', { nullsFirst: false }).order('topic_id').range(a, b)),
    all<{ topic_id: string; class: number }>((a, b) => supabase.from('cms_topic_classes').select('topic_id, class').order('topic_id').order('class').range(a, b)),
  ]);
  const extra = new Map<string, number[]>();
  for (const m of mapped) extra.set(m.topic_id, [...(extra.get(m.topic_id) ?? []), m.class]);
  return topics.map((t) => ({ ...t, classes: [...new Set([t.class, ...(extra.get(t.topic_id) ?? [])])].sort((a, b) => a - b) }));
}

// ---------------------------------------------------------------- review status per topic (13 Nov 2026)
export interface TopicReview { topic_id: string; status: ReviewStatus; note: string | null; updated_at: string; updated_by: string | null }
/** Every topic's review status (a missing topic = not started). */
export async function topicReviews(): Promise<Map<string, TopicReview>> {
  const rows = await all<TopicReview>((a, b) => supabase.from('cms_topic_reviews').select('topic_id, status, note, updated_at, updated_by').order('topic_id').range(a, b));
  return new Map(rows.map((r) => [r.topic_id, r]));
}
export const reviewOf = (m: Map<string, TopicReview> | undefined, topicId: string): ReviewStatus => m?.get(topicId)?.status ?? 'not_started';
/** Home: review progress per subject and class, over each class's core topics (active, not Achievers). */
export async function reviewProgress(): Promise<{ subject: Subject; cls: number; r: RollUp }[]> {
  const [topics, reviews] = await Promise.all([
    all<{ topic_id: string; chapter_id: string; class: number; topic_kind: string; status: string }>((a, b) => supabase.from('cms_topics').select('topic_id, chapter_id, class, topic_kind, status').order('topic_id').range(a, b)),
    topicReviews(),
  ]);
  const out: { subject: Subject; cls: number; r: RollUp }[] = [];
  for (const sub of SUBJECTS) for (const cls of [1, 2, 3, 4, 5, 6]) {
    const ts = topics.filter((t) => t.chapter_id.startsWith(`${sub.prefix}C`) && t.class === cls);
    out.push({ subject: sub.id, cls, r: rollUp(ts.map((t) => ({ status: reviewOf(reviews, t.topic_id), core: true, active: t.status === 'active', achievers: t.topic_kind === 'achievers' }))) });
  }
  return out;
}

/**
 * The Browse tree. For one class (D3): the topics in that class (own or mapped) and their counts
 * under the display rule (questions whose level ≤ the class). For all classes: every topic once.
 */
/** Sequencing (13 Nov 2026): the stored per-class order of a subject's strands, chapters and topics. */
export async function seqOrders(subject: Subject): Promise<SeqOrders> {
  const pre = `${prefixOf(subject)}*`;
  const [strands, chapters, topics] = await Promise.all([
    all<SeqOrders['strands'][number]>((a, b) => supabase.from('cms_strand_order').select('class, strand_id, position').eq('subject', subject).order('class').order('position').range(a, b)),
    all<SeqOrders['chapters'][number]>((a, b) => supabase.from('cms_chapter_order').select('class, chapter_id, strand_id, position').like('chapter_id', pre).order('class').order('chapter_id').range(a, b)),
    all<SeqOrders['topics'][number]>((a, b) => supabase.from('cms_topic_order').select('class, topic_id, chapter_id, position').like('chapter_id', pre).order('class').order('topic_id').range(a, b)),
  ]);
  return { strands, chapters, topics };
}

export async function tree(subject: Subject, cls: string) {
  const pre = `${prefixOf(subject)}*`;
  // Q5 (15 Nov 2026): one class, several ("3,4") or all
  const sel = classSel(cls);
  const [chapters, topics, stats, strands] = await Promise.all([
    supabase.from('cms_chapters').select('chapter_id, name, strand_id, sort, display_code, status').eq('subject', subject).order('sort'),
    topicsWithClasses(subject),
    !sel.length ? all<ClassStats & { topic_id: string; class: number }>((a, b) => supabase.from('cms_topic_stats').select('*').like('chapter_id', pre).range(a, b))
      : all<ClassStats & { topic_id: string; class: number }>((a, b) => supabase.from('cms_topic_class_stats').select('*').like('chapter_id', pre).in('class', sel).order('topic_id').order('class').range(a, b)),
    supabase.from('cms_strands').select('strand_id, name, sort').eq('subject', subject).order('sort'),
  ]);
  const [reviews, orders] = await Promise.all([topicReviews(), seqOrders(subject)]);
  // one stats row per topic: for several classes, the row of the topic's ceiling class (the highest selected class it is in),
  // whose Level ≤ class rule already covers the lower selected classes, so nothing is counted twice
  const byTopic = new Map<string, Map<number, ClassStats>>();
  for (const s of stats) byTopic.set(s.topic_id, (byTopic.get(s.topic_id) ?? new Map()).set(sel.length ? s.class : 0, s));
  const statsOf = (t: { topic_id: string; classes: number[] }) => byTopic.get(t.topic_id)?.get(sel.length ? topicCeiling(t.classes, sel)! : 0);
  return {
    reviews, orders,
    chapters: must<Chapter[]>(chapters),
    strands: must<{ strand_id: string; name: string; sort: number }[]>(strands),
    topics: topics.filter((t) => !sel.length || t.classes.some((c) => sel.includes(c))).map((t) => ({ ...t, stats: statsOf(t) })) as TopicWithStats[],
  };
}

/**
 * Q1 (15 Nov 2026): the Level of every counted question (production, not retired; as the tree counts), per topic,
 * for the "+ N higher" split when "Show higher-level questions" is on. Read only; Levels are never changed.
 */
export async function questionLevels(subject: Subject): Promise<Map<string, number[]>> {
  const pre = `${prefixOf(subject)}*`;
  const rows = await all<{ topic_id: string; effective_level: number }>((a, b) => supabase.from('cms_question_list').select('topic_id, effective_level')
    .like('chapter_id', pre).eq('counted', true).order('question_id').range(a, b));
  const m = new Map<string, number[]>();
  for (const r of rows) m.set(r.topic_id, [...(m.get(r.topic_id) ?? []), r.effective_level]);
  return m;
}

// ---------------------------------------------------------------- Topic
export type QuestionRow = ListQuestion & { subject: string; file_key: string | null; chapter_id: string; topic_id: string; class: number;
  version_id: number; format: string; tier: string | null; gold_use: string | null; clone_batch_id: string | null;
  level: number | null; effective_level: number; setting_id: string | null; clone_key: string | null;
  created_from: string; attributes_pending: boolean; originality_pending: boolean; image_pending: boolean; upload_file: string | null; uploaded_at: string | null;
  /** Passage model (0065): the Reading passage an English question belongs to (Browse shows a PSG chip) */
  passage_id?: string | null };
export interface Setting { setting_id: string; name: string; description: string | null; theme: string | null; status: string }
export interface Prereq { prereq_topic_id: string; name: string | null; chapter_id: string | null; class: number | null }

/** D4: a topic's prerequisite topics (ID + name). */
export async function prereqsOf(topicId: string): Promise<Prereq[]> {
  const rows = must<{ prereq_topic_id: string }[]>(await supabase.from('cms_topic_prereqs').select('prereq_topic_id').eq('topic_id', topicId).order('prereq_topic_id'));
  if (!rows.length) return [];
  const t = must<{ topic_id: string; name: string; chapter_id: string; class: number }[]>(await supabase.from('cms_topics').select('topic_id, name, chapter_id, class').in('topic_id', rows.map((r) => r.prereq_topic_id)));
  return rows.map((r) => { const x = t.find((y) => y.topic_id === r.prereq_topic_id); return { prereq_topic_id: r.prereq_topic_id, name: x?.name ?? null, chapter_id: x?.chapter_id ?? null, class: x?.class ?? null }; });
}
export interface TypicalSet { typical_set_id: string; name: string; class: number; instruction_pattern: string | null; variant_note: string | null;
  parent_visible: boolean; status: string; topic_id: string | null }
export interface Pattern { pattern_id: string; name: string; typical_set_id: string; target_misconceptions: string[]; status: string }
export interface Concept { concept_id: string; name: string; class: number; type: string | null; status: string; topic_id: string | null; description: string | null }

export async function topicData(topicId: string) {
  const questions = await all<QuestionRow>((a, b) => supabase.from('cms_question_list').select('*').eq('topic_id', topicId).order('question_id').range(a, b));
  // Passage model (0065): English passage questions carry their passage (one query, English topics only)
  if (topicId.startsWith('GT') && questions.length) {
    const links = await all<{ question_id: string; passage_id: string }>((a, b) => supabase.from('cms_questions').select('question_id, passage_id')
      .eq('topic_id', topicId).not('passage_id', 'is', null).order('question_id').range(a, b));
    const byQ = new Map(links.map((l) => [l.question_id, l.passage_id]));
    for (const q of questions) q.passage_id = byQ.get(q.question_id) ?? null;
  }
  const settingIds = [...new Set(questions.map((q) => q.setting_id).filter((x): x is string => !!x))];
  const [settings, prereqs] = await Promise.all([
    settingIds.length ? supabase.from('cms_settings').select('setting_id, name, description, theme, status').in('setting_id', settingIds) : Promise.resolve({ data: [], error: null }),
    prereqsOf(topicId),
  ]);
  const setIds = [...new Set(questions.map((q) => q.typical_set_id).filter((x): x is string => !!x))];
  const [setsOwn, setsUsed, concepts, versionConcepts] = await Promise.all([
    supabase.from('cms_typical_sets').select('*').eq('topic_id', topicId).order('typical_set_id'),
    setIds.length ? supabase.from('cms_typical_sets').select('*').in('typical_set_id', setIds) : Promise.resolve({ data: [], error: null }),
    supabase.from('cms_concepts').select('concept_id, name, class, type, status, topic_id, description').eq('topic_id', topicId).order('concept_id'),
    questions.length
      ? supabase.from('cms_version_concepts').select('version_id, part_label, concept_id, involvement').in('version_id', questions.map((q) => q.version_id))
      : Promise.resolve({ data: [], error: null }),
  ]);
  const sets = new Map<string, TypicalSet>();
  for (const s of [...must<TypicalSet[]>(setsOwn), ...must<TypicalSet[]>(setsUsed)]) sets.set(s.typical_set_id, s);
  const allSetIds = [...sets.keys()];
  const [patterns, setConcepts] = await Promise.all([
    allSetIds.length ? supabase.from('cms_patterns').select('pattern_id, name, typical_set_id, target_misconceptions, status').in('typical_set_id', allSetIds) : Promise.resolve({ data: [], error: null }),
    allSetIds.length ? supabase.from('cms_typical_set_concepts').select('typical_set_id, concept_id, role').in('typical_set_id', allSetIds) : Promise.resolve({ data: [], error: null }),
  ]);
  const vc = must<{ version_id: number; part_label: string; concept_id: string; involvement: number }[]>(versionConcepts);
  // concepts used by these questions but defined on other topics
  const known = new Set(must<Concept[]>(concepts).map((c) => c.concept_id));
  const extraIds = [...new Set(vc.map((x) => x.concept_id).filter((c) => !known.has(c)))];
  const extra = extraIds.length ? must<Concept[]>(await supabase.from('cms_concepts').select('concept_id, name, class, type, status, topic_id, description').in('concept_id', extraIds)) : [];
  return {
    questions,
    sets: [...sets.values()],
    patterns: must<Pattern[]>(patterns),
    setConcepts: must<{ typical_set_id: string; concept_id: string; role: string }[]>(setConcepts),
    concepts: [...must<Concept[]>(concepts), ...extra],
    versionConcepts: vc,
    settings: new Map(must<Setting[]>(settings).map((x) => [x.setting_id, x])),
    prereqs,
  };
}

// ---------------------------------------------------------------- Question detail
export type Version = VersionRow & {
  version_id: number; question_id: string; version_no: number; status: string; text: string; figure_description: string | null; image_status: string | null;
  image_path: string | null; format: string; correct: string | null; accepted: string[]; duration_s: number | null; proposed_insight: Record<string, string> | null;
  trick_ref: string | null; tagging_why: Record<string, { why: string; confidence: string }> | null; tagged_by: string | null; tagging_summary: string | null;
  author_notes: string | null; content_hash: string; created_from: string; created_at: string; edited_at: string | null;
  topic_id: string | null; typical_set_id: string | null; pattern_id: string | null;
};

export async function questionDetail(questionId: string, versionNo: number | null) {
  const q = must<Record<string, unknown> | null>(await supabase.from('cms_questions').select('*').eq('question_id', questionId).maybeSingle());
  if (!q) return null;
  const versions = must<{ version_id: number; version_no: number; status: string; created_from: string; created_at: string; edited_at: string | null }[]>(
    await supabase.from('cms_question_versions').select('version_id, version_no, status, created_from, created_at, edited_at').eq('question_id', questionId).order('version_no', { ascending: false }));
  const wanted = versionNo ?? (q.current_version as number);
  const meta = versions.find((v) => v.version_no === wanted) ?? versions[0];
  if (!meta) return null;
  const vid = meta.version_id;
  const [version, parts, options, wrong, concepts, solutions, hints, refs, gold, reviews] = await Promise.all([
    supabase.from('cms_question_versions').select('*').eq('version_id', vid).single(),
    supabase.from('cms_version_parts').select('*').eq('version_id', vid).order('part_label'),
    supabase.from('cms_version_options').select('*').eq('version_id', vid).order('part_label').order('position'),
    supabase.from('cms_version_wrong_answers').select('*').eq('version_id', vid).order('wrong_answer_id'),
    supabase.from('cms_version_concepts').select('*').eq('version_id', vid),
    supabase.from('cms_version_solutions').select('*').eq('version_id', vid).order('slot'),
    supabase.from('cms_version_hints').select('*').eq('version_id', vid).order('level'),
    supabase.from('cms_version_source_refs').select('*').eq('version_id', vid),
    supabase.from('cms_gold_meta').select('*').eq('question_id', questionId).maybeSingle(),
    supabase.from('cms_reviews').select('review_id, target_id, action, reason, field_diff, by_label, at').or(`target_id.eq.${questionId},target_id.like.${questionId} v*`).order('review_id', { ascending: false }).limit(50),
  ]);
  const v = must<Version>(version);
  const wa = must<{ part_label: string; value: string; option_position: number | null; tag: string; misconception_id: string | null; target_concept_id: string | null; why: string | null; mc_row_id: string | null; mc_item_no: number | null }[]>(wrong);
  const vc = must<{ part_label: string; concept_id: string; involvement: number }[]>(concepts);
  const miscIds = [...new Set(wa.map((w) => w.misconception_id).filter((x): x is string => !!x))];
  const conceptIds = [...new Set([...vc.map((c) => c.concept_id), ...wa.map((w) => w.target_concept_id).filter((x): x is string => !!x)])];
  const [row, placements, topicClasses] = await Promise.all([
    supabase.from('cms_question_list').select('level, effective_level, setting_id, clone_key, created_from, attributes_pending, originality_pending, image_pending, upload_file, uploaded_at').eq('question_id', questionId).maybeSingle(),
    supabase.from('cms_question_classes').select('class, is_home').eq('question_id', questionId).order('class'),
    supabase.from('cms_topic_all_classes').select('class').eq('topic_id', q.topic_id as string),
  ]);
  const listRow = must<{ level: number | null; effective_level: number; setting_id: string | null; clone_key: string | null; created_from: string; attributes_pending: boolean; originality_pending: boolean; image_pending: boolean; upload_file: string | null; uploaded_at: string | null } | null>(row);
  const [clones, setting] = await Promise.all([
    listRow?.clone_key ? supabase.from('cms_question_list').select('question_id, file_key, status, retired_at').eq('clone_key', listRow.clone_key).order('question_id').limit(200) : Promise.resolve({ data: [], error: null }),
    listRow?.setting_id ? supabase.from('cms_settings').select('setting_id, name, description, theme, status').eq('setting_id', listRow.setting_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ]);
  const [miscs, conceptNames, insight, topic, set, pattern] = await Promise.all([
    miscIds.length ? supabase.from('cms_misconceptions').select('misconception_id, description, parent_description, status').in('misconception_id', miscIds) : Promise.resolve({ data: [], error: null }),
    conceptIds.length ? supabase.from('cms_concepts').select('concept_id, name, class, status').in('concept_id', conceptIds) : Promise.resolve({ data: [], error: null }),
    v.insight_id ? supabase.from('cms_insights').select('insight_id, name').eq('insight_id', v.insight_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    supabase.from('cms_topics').select('topic_id, name, class, chapter_id, cms_chapters(name)').eq('topic_id', (v.topic_id ?? q.topic_id) as string).maybeSingle(),
    (v.typical_set_id ?? q.typical_set_id) ? supabase.from('cms_typical_sets').select('typical_set_id, name, status').eq('typical_set_id', (v.typical_set_id ?? q.typical_set_id) as string).maybeSingle() : Promise.resolve({ data: null, error: null }),
    (v.pattern_id ?? q.pattern_id) ? supabase.from('cms_patterns').select('pattern_id, name, status').eq('pattern_id', (v.pattern_id ?? q.pattern_id) as string).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ]);
  return {
    question: q as { question_id: string; bank: string; subject: string; file_key: string | null; chapter_id: string; topic_id: string; class: number;
      class_override: number | null; placement_note: string | null; typical_set_id: string | null; pattern_id: string | null; clone_batch_id: string | null;
      current_version: number; approved_version: number | null; retired_at: string | null; created_at: string;
      level: number | null; setting_id: string | null; setting_confidence: string | null; setting_note: string | null },
    /** D3: the classes the question shows in (home = its level's class; the rest are revision). */
    placements: must<{ class: number; is_home: boolean }[]>(placements),
    topicClasses: [...new Set(must<{ class: number }[]>(topicClasses).map((x) => x.class))].sort((a, b) => a - b),
    effectiveLevel: listRow?.effective_level ?? (q.class as number),
    /** 13 Nov 2026: origin and pending flags of the current version (Manual / Uploaded; attributes, image, originality). */
    flags: listRow,
    /** D8c: the question's clone group (same pattern + signature + concepts), itself included. */
    clones: must<{ question_id: string; file_key: string | null; status: string; retired_at: string | null }[]>(clones),
    setting: must<Setting | null>(setting),
    version: v,
    versions,
    parts: must<{ part_label: string; text: string; format: string; correct: string; accepted: string[] }[]>(parts),
    options: must<{ part_label: string; position: number; text: string; is_correct: boolean }[]>(options),
    wrong: wa,
    concepts: vc,
    solutions: must<{ slot: number; text: string; type: string | null; strategy: string | null }[]>(solutions),
    hints: must<{ level: number; text: string }[]>(hints),
    refs: must<{ ref_id: string; relation: string }[]>(refs),
    gold: must<{ use: string; old_qid: string | null; final_reasoning: string | null; review_verdict: string | null; review_notes: string | null } | null>(gold),
    reviews: must<{ review_id: number; target_id: string; action: string; reason: string | null; field_diff: unknown; by_label: string; at: string }[]>(reviews),
    misconceptions: new Map(must<{ misconception_id: string; description: string; parent_description: string | null; status: string }[]>(miscs).map((m) => [m.misconception_id, m])),
    conceptNames: new Map(must<{ concept_id: string; name: string; class: number; status: string }[]>(conceptNames).map((c) => [c.concept_id, c])),
    insightName: (must<{ name: string } | null>(insight))?.name ?? null,
    topic: must<{ topic_id: string; name: string; class: number; chapter_id: string; cms_chapters: { name: string } | null } | null>(topic as never),
    set: must<{ typical_set_id: string; name: string; status: string } | null>(set),
    pattern: must<{ pattern_id: string; name: string; status: string } | null>(pattern),
  };
}
export type QuestionDetailData = NonNullable<Awaited<ReturnType<typeof questionDetail>>>;

/** Where a question lives, to open it from #/q/<id> or search. */
export async function locateQuestion(questionId: string) {
  return must<{ question_id: string; topic_id: string; class: number; chapter_id: string } | null>(
    await supabase.from('cms_questions').select('question_id, topic_id, class, chapter_id').eq('question_id', questionId).maybeSingle());
}

// ---------------------------------------------------------------- Search
export interface SearchHit { kind: 'topic' | 'set' | 'pattern' | 'concept' | 'question' | 'run'; id: string; label: string; topicId: string | null; chapterId: string | null; cls: number | null; questionId?: string }

export async function search(raw: string): Promise<SearchHit[]> {
  const s = safeSearch(raw);
  if (s.length < 2) return [];
  const like = `*${s}*`;
  // Q38 PR 4: a generation run code (GR0013) opens Review filtered to that run
  const runQ = /^gr\d{0,4}$/i.test(s) ? supabase.from('cms_generation_runs').select('run_code, source_run, subject, status').ilike('run_code', `${s}%`).not('run_code', 'is', null).order('run_code').limit(8) : null;
  const [topics, sets, patterns, concepts, aliased, questions, runsFound] = await Promise.all([
    supabase.from('cms_topics').select('topic_id, name, chapter_id, class').or(`topic_id.ilike.${like},name.ilike.${like}`).order('topic_kind', { ascending: false }).order('topic_id').limit(8),
    supabase.from('cms_typical_sets').select('typical_set_id, name, topic_id, chapter_id, class').or(`typical_set_id.ilike.${like},name.ilike.${like}`).limit(6),
    supabase.from('cms_patterns').select('pattern_id, name, topic_id').or(`pattern_id.ilike.${like},name.ilike.${like}`).limit(6),
    supabase.from('cms_concepts').select('concept_id, name, topic_id, class').or(`concept_id.ilike.${like},name.ilike.${like}`).limit(6),
    // English E4: old sheet IDs (NEW-01-C02, NEW-01) find the Grammar concept they became (aliases, 0054)
    aliasCandidates(s).length ? supabase.from('cms_concepts').select('concept_id, name, topic_id, class, aliases').overlaps('aliases', aliasCandidates(s)).limit(6) : Promise.resolve({ data: [], error: null }),
    supabase.from('cms_question_list').select('question_id, file_key, text, topic_id, chapter_id, class').or(`question_id.ilike.${like},file_key.ilike.${like}`).limit(8),
    runQ ?? Promise.resolve({ data: [], error: null }),
  ]);
  const hits: SearchHit[] = [];
  for (const r of must<{ run_code: string; source_run: string | null; subject: string | null; status: string }[]>(runsFound)) {
    hits.push({ kind: 'run', id: r.run_code, label: `${r.subject ?? ''} · ${r.source_run ?? ''} · ${r.status}`.replace(/^ · /, ''), topicId: null, chapterId: null, cls: null });
  }
  for (const t of must<{ topic_id: string; name: string; chapter_id: string; class: number }[]>(topics)) hits.push({ kind: 'topic', id: t.topic_id, label: t.name, topicId: t.topic_id, chapterId: t.chapter_id, cls: t.class });
  for (const t of must<{ typical_set_id: string; name: string; topic_id: string | null; chapter_id: string | null; class: number }[]>(sets)) hits.push({ kind: 'set', id: t.typical_set_id, label: t.name, topicId: t.topic_id, chapterId: t.chapter_id, cls: t.class });
  for (const t of must<{ pattern_id: string; name: string; topic_id: string }[]>(patterns)) hits.push({ kind: 'pattern', id: t.pattern_id, label: t.name, topicId: t.topic_id, chapterId: null, cls: null });
  for (const t of must<{ concept_id: string; name: string; topic_id: string | null; class: number; aliases: string[] }[]>(aliased)) hits.push({ kind: 'concept', id: t.concept_id, label: `${t.name} (was ${t.aliases.join(', ')})`, topicId: t.topic_id, chapterId: null, cls: t.class });
  for (const t of must<{ concept_id: string; name: string; topic_id: string | null; class: number }[]>(concepts)) if (!hits.some((h) => h.kind === 'concept' && h.id === t.concept_id)) hits.push({ kind: 'concept', id: t.concept_id, label: t.name, topicId: t.topic_id, chapterId: null, cls: t.class });
  for (const t of must<{ question_id: string; file_key: string | null; text: string; topic_id: string; chapter_id: string; class: number }[]>(questions)) {
    hits.push({ kind: 'question', id: t.question_id, label: `${t.file_key ? `${t.file_key} · ` : ''}${t.text}`, topicId: t.topic_id, chapterId: t.chapter_id, cls: t.class, questionId: t.question_id });
  }
  return hits;
}

/** Topic → chapter and class, for hits that only know the topic. */
export async function topicHome(topicId: string) {
  return must<{ topic_id: string; chapter_id: string; class: number } | null>(
    await supabase.from('cms_topics').select('topic_id, chapter_id, class').eq('topic_id', topicId).maybeSingle());
}

// ---------------------------------------------------------------- add / upload questions (13 Nov 2026)
export interface AddContext {
  sets: { typical_set_id: string; name: string; status: string }[]; patterns: { pattern_id: string; name: string; typical_set_id: string; status: string }[];
  concepts: { concept_id: string; name: string; status: string }[]; settings: { setting_id: string; name: string; status: string }[];
}
/** What the add form and the upload may refer to: this topic's typical sets, their patterns and concepts; every setting. */
export async function addContext(topicId: string): Promise<AddContext> {
  const [sets, concepts, settings] = await Promise.all([
    supabase.from('cms_typical_sets').select('typical_set_id, name, status').eq('topic_id', topicId).neq('status', 'retired').order('typical_set_id'),
    supabase.from('cms_concepts').select('concept_id, name, status').eq('topic_id', topicId).neq('status', 'retired').order('concept_id'),
    supabase.from('cms_settings').select('setting_id, name, status').neq('status', 'retired').order('name'),
  ]);
  const st = must<AddContext['sets']>(sets);
  const patterns = st.length ? must<AddContext['patterns']>(await supabase.from('cms_patterns').select('pattern_id, name, typical_set_id, status').in('typical_set_id', st.map((x) => x.typical_set_id)).neq('status', 'retired').order('pattern_id')) : [];
  return { sets: st, patterns, concepts: must<AddContext['concepts']>(concepts), settings: must<AddContext['settings']>(settings) };
}
/** Which of these citations are book items in the catalogue (they become source refs; others stay as a citation note). */
export async function knownSourceItems(ids: string[]): Promise<Set<string>> {
  const u = [...new Set(ids.filter(Boolean))];
  if (!u.length) return new Set();
  const rows = must<{ ref_id: string }[]>(await supabase.from('cms_source_items').select('ref_id').in('ref_id', u.slice(0, 500)));
  return new Set(rows.map((r) => r.ref_id));
}
