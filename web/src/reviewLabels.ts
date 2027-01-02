// Review screen "i" pop-ups: readable names for stored columns. Every non-empty stored value is shown; a column without an entry
// here is shown with its name made readable (underscores → spaces), so a new column is never hidden.
import type { Subject } from '../../shared/review.ts';

const L: Record<string, string> = {
  // question
  question_id: 'Question ID', bank: 'Bank', subject: 'Subject', file_key: 'File key', chapter_id: 'CMS chapter', topic_id: 'CMS topic', topic: 'CMS topic',
  class: 'Class field (topic home class)', class_override: 'Class override', level: 'Level (class written for)', placement_note: 'Placement note',
  typical_set_id: 'Typical set', pattern_id: 'Pattern', clone_batch_id: 'Clone batch', locale: 'Locale', current_version: 'Current version',
  approved_version: 'Approved version', created_at: 'Created', retired_at: 'Retired', setting_id: 'Setting', setting_confidence: 'Setting confidence',
  setting_note: 'Setting note', source_qid: 'Source ID', twin_group_id: 'Twin group', is_extra: 'Extra twin', passage_id: 'Passage',
  passage_position: 'Position in passage set', origin: 'Origin', made_how: 'Made how', book_citations: 'Book citations', book_class: 'Book class',
  book_page: 'Book page', parent_question_id: 'Cloned from (question)', parent_source_kind: 'Based on (kind)', parent_source_ref: 'Based on (book item ref)',
  origin_by_hand: 'Origin set by hand', shape_key: 'Same-shape key', primary_item: 'Primary micro-concept / row',
  // version
  version_no: 'Version', version_id: 'Version row', status: 'Status', text: 'Question text', figure_description: 'Picture description',
  image_status: 'Picture status', image_path: 'Picture file', image_alt: 'Picture alt text', image_brief: 'Picture brief', format: 'Format',
  display_format: 'Display format', correct: 'Correct answer', accepted: 'Accepted answers', duration_s: 'Time (s)', math_difficulty: 'Math difficulty',
  is_pure_fact: 'Pure fact', reading: 'Reading', has_irrelevant_info: 'Irrelevant info', steps: 'Steps', working_memory: 'Working memory',
  inhibition: 'Inhibition', visual: 'Visual', strategy: 'Strategy', strategy_type: 'Strategy type', strategy_type_2: 'Strategy type 2',
  strategy_other_note: 'Strategy note', insight_id: 'Insight', proposed_insight: 'Proposed insight', trick_ref: 'Trick', multistep_band: 'Multi-step band',
  load: 'Load', load_driver: 'Load driver', style: 'Style', tier: 'Tier', trap_level: 'Trap level', is_isolating: 'Isolating',
  difficulty_points: 'Difficulty points', tagging_why: 'Tagging reasons', tagged_by: 'Tagged by', tagging_summary: 'Tagging summary',
  author_notes: 'Author notes', created_from: 'Created from', import_id: 'Import', run_id: 'Generation run', edited_at: 'Edited',
  attributes_pending: 'Attributes pending', originality_pending: 'Originality pending', level_tier: 'Level tier',
  misconception_targeted: 'Misconception targeted', safety_note: 'Safety note', confidence: 'Confidence', misconception_row_id: 'Misconception row',
  misconception_item_no: 'Misconception item', science_question_type: 'Science question type (1–5)', setting_familiarity: 'Setting familiarity',
  has_hidden_idea: 'Hidden idea', has_experiment: 'Experiment', question_level: 'Question level (1–5)', item_type_id: 'Item type', word_set_id: 'Word set',
  regional_item_rule: 'Regional rule', misconception_id: 'Misconception', word_tiles: 'Word tiles', correction: 'Correction',
  comprehension_level: 'Comprehension level', passage_version_checked: 'Passage version checked',
  // micro-concept / group / content row
  micro_id: 'Micro-concept ID', concept_id: 'Concept', concept_name: 'Concept name', concept_class: 'Concept class', name: 'Name', type: 'Type',
  failure_description: 'Failure description', statement: 'Statement', ceiling_complexity: 'Ceiling complexity', ceiling_reason: 'Ceiling reason',
  local_ref: 'Local ref', notes: 'Notes', updated_at: 'Updated', approved_at: 'Approved', approved_by: 'Approved by', group_pk: 'Group number',
  group_id: 'Group ID', chosen: 'Chosen wording', final: 'Final wording', review_edits: 'Sambit\'s edits', existing_match_micro_id: 'Recorded equal to',
  result_micro_id: 'Became', reason: 'Reason', note: 'Note', dup_of: 'Possible duplicate of', item_id: 'ID', kind: 'Kind', live: 'Usable', replaced_by: 'Now',
  row_id: 'Row ID', row_class: 'Row class', chapter_role: 'Chapter role', content: 'Content', why_it_matters: 'Why it matters', misconceptions: 'Misconceptions',
  diagram_description: 'Diagram', picture_question: 'Picture question', question_use: 'Question use', safety: 'Safety', source: 'Source',
  found_in: 'Found in', time_sensitive: 'Time sensitive', accuracy_flag: 'Accuracy flag', book: 'Book', book_chapter_no: 'Book chapter',
  book_chapter_title: 'Book chapter title', appears_in: 'Appears in', sort: 'Sort', in_master: 'In master', core: 'Core', core_status: 'Core status',
  classes: 'Classes',
};

export const attrLabel = (k: string) => L[k] ?? k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

export function attrValue(k: string, v: unknown): string {
  if (k === 'book_citations' && Array.isArray(v)) return v.map((c: { publisher?: string; class?: number; page_from?: number; page_to?: number; ref_id?: string }) =>
    [c.publisher, c.class ? `class ${c.class}` : null, c.page_from != null ? `p. ${c.page_from}${c.page_to != null && c.page_to !== c.page_from ? `–${c.page_to}` : ''}` : null, c.ref_id ? `(${c.ref_id})` : null].filter(Boolean).join(' ')).join('; ');
  if (v === true) return 'Yes';
  if (v === false) return 'No';
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v)) return new Date(v).toLocaleString();
  if (Array.isArray(v) && v.every((x) => typeof x !== 'object')) return v.join(' · ');
  if (typeof v === 'object' && v !== null) return JSON.stringify(v);
  return String(v);
}

/** Internal bookkeeping that means nothing on screen. */
const HIDDEN = new Set(['content_hash']);
export const hiddenFor = (_s: Subject, k: string) => HIDDEN.has(k);
