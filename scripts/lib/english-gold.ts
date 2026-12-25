// Q46 (Sambit, 30 Nov 2026): the English gold set (english-gold-set-v0.3.json, 48 questions, approved by Sambit 29 Nov 2026)
// → gold questions in the CMS. Our own content (written for the set; no book material). Pure mapping, no database.
//
//   gold field                     CMS
//   id  GE<class>-NNN              question_id (kept as given; never reused)
//   cls                            cms_questions.level (the class it is written for); cms_questions.class = the topic's home class,
//                                  as the English pack writer does
//   level 1–5                      version question_level (1 Simple · 2 Medium · 3 Complex · 4 Achiever · 5 Super Achiever)
//   concepts [[id, involvement]]   cms_version_concepts; the topic = the central (1.0) concept's topic
//   item_type                      item_type_id
//   format                         format (MCQ-3 / MCQ-4 / True/False / Typed-word / Reorder-words / Spot-the-error)
//   stem                           text
//   options [{text, correct, tag}] cms_version_options (True/False put in the CMS order True, False) + correct = the correct
//                                  option's text; tag → cms_version_wrong_answers (misconception: item; concept_error: the
//                                  central concept when the tag names none)
//   answer / accepted              correct (text formats) / accepted[]
//   tiles / correction             word_tiles / correction (Reorder-words, Spot-the-error)
//   misconception "…-M1"           misconception_id
//   reading, steps, inhibition, visual        the same columns
//   irrelevant, pure_fact, hidden  Y/N        has_irrelevant_info, is_pure_fact, has_hidden_idea
//   setting "SET…" / null          cms_questions.setting_id
//   familiarity                    setting_familiarity
//   regional_rule                  regional_item_rule
//   word_set                       word_set_id
//   hints[]                        cms_version_hints 1…n
//   solution                       Solution 1
//   duration (s)                   duration_s
//   use "Prompt example" / "Test only"   cms_gold_meta.use prompt_example / test_only
//   note                           author_notes (shown in the question view)
//   added "v0.3"                   cms_gold_meta.review_notes "added in v0.3"
// Status Approved (gold is the reviewed reference set, as Math gold), bank gold (never publishable), created_from seed, no
// file key, locale IN, originality not pending (our own reference set, as Math gold).
import { createHash } from 'node:crypto';

export interface GoldOption { text: string; correct?: boolean; tag?: { type: string; item?: string | null } | null }
export interface GoldQuestion {
  id: string; cls: number; level: number; concepts: [string, number][]; item_type: string | null; format: string; stem: string;
  options: GoldOption[] | null; answer: string | null; accepted: string[] | null; tiles: string[] | null; correction: string | null;
  misconception: string | null; reading: number | null; steps: number | null; inhibition: number | null; visual: number | null;
  irrelevant: string | null; pure_fact: string | null; hidden: string | null; setting: string | null; familiarity: string | null;
  regional_rule: string | null; word_set: string | null; hints: string[] | null; solution: string; duration: number | null;
  use: string; note: string | null; added?: string;
}
export interface GoldSet { set: string; date: string; status: string; questions: GoldQuestion[] }

export interface GoldWrong { position: number; value: string; tag: string; misconception_id: string | null; target_concept_id: string | null }
export interface GoldRecord {
  question_id: string; level: number; question_level: number; central: string; concepts: { concept_id: string; involvement: number }[];
  item_type_id: string | null; format: string; text: string; options: { position: number; text: string; is_correct: boolean }[];
  correct: string; accepted: string[]; word_tiles: string[] | null; correction: string | null; misconception_id: string | null;
  reading: number | null; steps: number | null; inhibition: number | null; visual: number | null;
  has_irrelevant_info: boolean | null; is_pure_fact: boolean | null; has_hidden_idea: boolean | null;
  setting_id: string | null; setting_familiarity: string | null; regional_item_rule: string | null; word_set_id: string | null;
  hints: string[]; solution_1: string; duration_s: number | null; use: 'prompt_example' | 'test_only'; author_notes: string | null;
  review_notes: string | null; wrong: GoldWrong[]; content_hash: string;
}

const KNOWN = new Set(['id', 'cls', 'level', 'concepts', 'item_type', 'format', 'stem', 'options', 'answer', 'accepted', 'tiles', 'correction', 'misconception',
  'reading', 'steps', 'inhibition', 'visual', 'irrelevant', 'pure_fact', 'hidden', 'setting', 'familiarity', 'regional_rule', 'word_set', 'hints', 'solution',
  'duration', 'use', 'note', 'added']);
const FORMATS = new Set(['MCQ-4', 'MCQ-3', 'True/False', 'Typed-text', 'Typed-word', 'Typed-sentence', 'Reorder-words', 'Spot-the-error']);
const TAGS = new Set(['misconception', 'concept_error', 'shortcut', 'partial', 'lost_step', 'used_irrelevant', 'misread', 'unit_slip', 'implausible', 'l1_interference']);
const yn = (v: string | null, f: string, id: string, problems: string[]) => {
  if (v === null || v === undefined) return null;
  if (v === 'Y') return true;
  if (v === 'N') return false;
  problems.push(`${id}: ${f} is "${v}", not Y or N`); return null;
};
const stable = (v: unknown): string => Array.isArray(v) ? `[${v.map(stable).join(',')}]`
  : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(',')}}` : JSON.stringify(v ?? null);

export function mapGold(set: GoldSet): { records: GoldRecord[]; problems: string[]; unmapped: string[]; reordered: string[] } {
  const problems: string[] = [], unmapped: string[] = [], reordered: string[] = [];
  const seen = new Set<string>();
  const records = set.questions.map((g) => {
    const id = g.id;
    for (const k of Object.keys(g)) if (!KNOWN.has(k)) unmapped.push(`${id}.${k}`);
    const m = /^GE([1-6])-(\d{3})$/.exec(id ?? '');
    if (!m) problems.push(`${id}: the ID is not GE<class>-NNN`);
    else if (Number(m[1]) !== g.cls) problems.push(`${id}: the ID says class ${m[1]}, cls is ${g.cls}`);
    if (seen.has(id)) problems.push(`${id}: the ID is used twice`); seen.add(id);
    if (!(g.cls >= 1 && g.cls <= 6)) problems.push(`${id}: cls ${g.cls} is not a class 1–6`);
    if (!(g.level >= 1 && g.level <= 5)) problems.push(`${id}: level ${g.level} is not a question level 1–5`);
    if (!FORMATS.has(g.format)) problems.push(`${id}: format ${g.format} is not an English format`);
    const concepts = (g.concepts ?? []).map(([concept_id, involvement]) => ({ concept_id, involvement }));
    if (!concepts.length) problems.push(`${id}: no concepts`);
    if (concepts.some((c) => ![1, 0.5, 0.2].includes(c.involvement))) problems.push(`${id}: involvement is 1.0, 0.5 or 0.2`);
    if (new Set(concepts.map((c) => c.concept_id)).size !== concepts.length) problems.push(`${id}: a concept is listed twice`);
    const central = concepts.filter((c) => c.involvement === 1).map((c) => c.concept_id).sort()[0] ?? '';
    if (!central) problems.push(`${id}: no central (1.0) concept`);
    const tested = new Set(concepts.map((c) => c.concept_id));
    const conceptOfItem = (item: string) => /^(GT\d{4}-C\d{2})-M\d+$/.exec(item)?.[1] ?? null;

    // options: True/False in the CMS order True, False (the tag moves with its option)
    let opts = [...(g.options ?? [])];
    if (g.format === 'True/False') {
      const t = opts.find((o) => o.text.trim() === 'True'), f = opts.find((o) => o.text.trim() === 'False');
      if (opts.length !== 2 || !t || !f) problems.push(`${id}: True/False options must be "True" and "False"`);
      else if (opts[0] !== t) { opts = [t, f]; reordered.push(id); }
    }
    const optionFormat = ['MCQ-4', 'MCQ-3', 'True/False'].includes(g.format);
    const need = g.format === 'MCQ-4' ? 4 : g.format === 'MCQ-3' ? 3 : g.format === 'True/False' ? 2 : 0;
    if (optionFormat && opts.length !== need) problems.push(`${id}: ${g.format} needs ${need} options, it has ${opts.length}`);
    if (!optionFormat && opts.length) problems.push(`${id}: a ${g.format} question has no options`);
    if (optionFormat && opts.filter((o) => o.correct).length !== 1) problems.push(`${id}: exactly one option must be correct`);
    if (new Set(opts.map((o) => o.text.trim())).size !== opts.length) problems.push(`${id}: two options are the same`);   // 0086: exact text (case and punctuation count)
    const options = opts.map((o, i) => ({ position: i + 1, text: o.text.trim(), is_correct: !!o.correct }));
    const correct = optionFormat ? (opts.find((o) => o.correct)?.text.trim() ?? '') : (g.answer ?? '').trim();
    if (!correct) problems.push(`${id}: the correct answer is missing`);
    if (optionFormat && g.answer) problems.push(`${id}: an option question has a text answer too`);

    const wrong: GoldWrong[] = [];
    opts.forEach((o, i) => {
      if (!o.tag) return;
      if (o.correct) { problems.push(`${id}: the correct option is tagged`); return; }
      if (!TAGS.has(o.tag.type)) { problems.push(`${id}: tag "${o.tag.type}" is not one of the 10 tags`); return; }
      const item = o.tag.item ?? null;
      if (o.tag.type === 'misconception') {
        if (!item || !conceptOfItem(item)) problems.push(`${id}: option ${'ABCD'[i]} misconception "${item}" is not <concept>-M<n>`);
        else if (!tested.has(conceptOfItem(item)!)) problems.push(`${id}: option ${'ABCD'[i]} misconception ${item} is not an item of a tested concept`);
      }
      wrong.push({ position: i + 1, value: o.text.trim(), tag: o.tag.type, misconception_id: o.tag.type === 'misconception' ? item : null,
        target_concept_id: o.tag.type === 'concept_error' ? (item && tested.has(item) ? item : central) : null });
    });
    if (g.misconception) {
      if (!conceptOfItem(g.misconception)) problems.push(`${id}: misconception "${g.misconception}" is not <concept>-M<n>`);
      else if (!tested.has(conceptOfItem(g.misconception)!)) problems.push(`${id}: misconception ${g.misconception} is not an item of a tested concept`);
    }
    const tiles = g.tiles ?? null;
    if (g.format === 'Reorder-words' && (tiles?.length ?? 0) < 2) problems.push(`${id}: Reorder-words needs 2 or more tiles`);
    if (g.format === 'Spot-the-error') {
      if ((tiles?.length ?? 0) < 2) problems.push(`${id}: Spot-the-error needs the sentence's words`);
      else if (!tiles!.includes(correct)) problems.push(`${id}: the wrong word "${correct}" is not one of the sentence's words`);
      if (!(g.correction ?? '').trim()) problems.push(`${id}: Spot-the-error needs the correction`);
    }
    if (!g.solution?.trim()) problems.push(`${id}: the solution is empty`);
    if ((g.hints ?? []).length > 3) problems.push(`${id}: at most 3 hints`);
    if (g.word_set && !/^WS-[A-Za-z0-9._-]{1,40}$/.test(g.word_set)) problems.push(`${id}: word set "${g.word_set}" is not WS-…`);
    if (g.regional_rule && !['accept_both', 'never_test', 'teach_uk_never_us_wrong'].includes(g.regional_rule)) problems.push(`${id}: regional rule "${g.regional_rule}" is unknown`);
    if (g.familiarity && !['Bare', 'Everyday', 'Less familiar', 'Rare'].includes(g.familiarity)) problems.push(`${id}: familiarity "${g.familiarity}" is unknown`);
    const use = g.use === 'Prompt example' ? 'prompt_example' : g.use === 'Test only' ? 'test_only' : null;
    if (!use) problems.push(`${id}: use "${g.use}" is not Prompt example or Test only`);

    const rec: Omit<GoldRecord, 'content_hash'> = {
      question_id: id, level: g.cls, question_level: g.level, central, concepts, item_type_id: g.item_type ?? null, format: g.format, text: g.stem.trim(), options,
      correct, accepted: (g.accepted ?? []).map((a) => a.trim()).filter(Boolean),
      word_tiles: ['Reorder-words', 'Spot-the-error'].includes(g.format) ? tiles : null,
      correction: g.format === 'Spot-the-error' ? (g.correction ?? '').trim() : null, misconception_id: g.misconception ?? null,
      reading: g.reading, steps: g.steps, inhibition: g.inhibition, visual: g.visual,
      has_irrelevant_info: yn(g.irrelevant, 'irrelevant', id, problems), is_pure_fact: yn(g.pure_fact, 'pure_fact', id, problems), has_hidden_idea: yn(g.hidden, 'hidden', id, problems),
      setting_id: g.setting ?? null, setting_familiarity: g.familiarity ?? null, regional_item_rule: g.regional_rule ?? null, word_set_id: g.word_set ?? null,
      hints: (g.hints ?? []).map((h) => h.trim()).filter(Boolean), solution_1: (g.solution ?? '').trim(), duration_s: g.duration ?? null,
      use: (use ?? 'test_only') as GoldRecord['use'], author_notes: g.note?.trim() || null, review_notes: g.added ? `added in ${g.added}` : null, wrong,
    };
    return { ...rec, content_hash: createHash('sha256').update(stable(rec)).digest('hex') };
  });
  return { records, problems, unmapped, reordered };
}
