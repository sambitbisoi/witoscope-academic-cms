// English E5: a question set written in a chat thread (e.g. docs/grammar/ux-sample-pack.json) → generation-pack/1 (subject
// grammar). Our own content only. Every field of the chat format is mapped; anything that has no place in the pack is listed
// in `unmapped` (it stays in the source file only). Nothing touches the database.
//
//   chat field                         pack field
//   id                                 local_id
//   level_class                        class and level (the class it is written for)
//   topic_id, concepts, item_type, question_level, format, hints, solution_1, setting_familiarity, regional_item_rule, word_set_id
//                                      the same names (setting "SET023" → {setting_id}; null → bare)
//   stem                               text
//   options [{text, correct, tag}]     options[] + answer (A–D) + wrong_option_tags [{option, tag, concept_id, item_no}]
//                                      (tag.item "GT0049-C02-M1" → concept_id GT0049-C02, item_no 1)
//   answer (text formats), accepted    correct, accepted[]
//   tiles / sentence_words, correction word_tiles, correction
//   misconception_targeted "…-M1"      misconception {concept_id, item_no}
//   drivers {…, is_pure_fact, hidden_idea}  drivers {reading, steps, inhibition, visual, irrelevant_info} + is_pure_fact + hidden_idea
//   expected_duration_s                duration_s
//   ux_note                            author_notes (shown to the reviewer)
//   (no originality check: chat)       originality "not_checked" (Route A: stays pending, so approval is blocked until the Mac sweep)
import type { EnglishPackQuestion, Pack, WrongTagEn } from '../gen-pack.ts';

interface ChatOption { text: string; correct?: boolean; tag?: { type: string; item?: string; concept_id?: string } | null }
interface ChatQuestion {
  id: string; level_class: number; topic_id: string; concepts: { concept_id: string; involvement: number }[]; item_type?: string | null; question_level?: number | null;
  format: EnglishPackQuestion['format']; stem: string; options?: ChatOption[]; answer?: string; accepted?: string[]; tiles?: string[]; sentence_words?: string[]; correction?: string;
  misconception_targeted?: string | null; drivers?: Record<string, number | boolean | null>; setting?: string | null; setting_familiarity?: string | null;
  regional_item_rule?: EnglishPackQuestion['regional_item_rule']; word_set_id?: string | null; hints?: string[]; solution_1: string; expected_duration_s?: number | null; ux_note?: string;
}
export interface ChatPack { pack?: string; purpose?: string; subject: string; locale?: string; notes?: string[]; questions: ChatQuestion[] }

const KNOWN = new Set(['id', 'level_class', 'topic_id', 'concepts', 'item_type', 'question_level', 'format', 'stem', 'options', 'answer', 'accepted', 'tiles', 'sentence_words',
  'correction', 'misconception_targeted', 'drivers', 'setting', 'setting_familiarity', 'regional_item_rule', 'word_set_id', 'hints', 'solution_1', 'expected_duration_s', 'ux_note']);
const DRIVERS = new Set(['reading', 'steps', 'inhibition', 'visual', 'irrelevant_info', 'is_pure_fact', 'hidden_idea']);
const itemRef = (id: string | null | undefined) => {
  const m = id ? /^(GT\d{4}-C\d{2})-M(\d+)$/.exec(id) : null;
  return m ? { concept_id: m[1]!, item_no: Number(m[2]) } : null;
};

export function chatToPack(chat: ChatPack, o: { sourceRun: string; engineVersion?: string; ruleVersion?: string | null }): { pack: Pack; unmapped: string[]; problems: string[] } {
  const unmapped: string[] = [], problems: string[] = [];
  if (chat.subject !== 'grammar') problems.push(`subject is ${chat.subject}, not grammar`);
  if (chat.locale && chat.locale !== 'IN') problems.push(`locale ${chat.locale}: every English question is IN`);
  for (const k of ['pack', 'purpose', 'notes'] as const) if (chat[k] !== undefined) unmapped.push(`pack.${k} (kept in the source file; the run has no note field)`);
  const questions: EnglishPackQuestion[] = chat.questions.map((c) => {
    for (const k of Object.keys(c)) if (!KNOWN.has(k)) unmapped.push(`${c.id}.${k}`);
    for (const k of Object.keys(c.drivers ?? {})) if (!DRIVERS.has(k)) unmapped.push(`${c.id}.drivers.${k}`);
    const opts = c.options ?? [];
    const optionFormat = opts.length > 0;
    const answer = optionFormat ? ('ABCD'[opts.findIndex((x) => x.correct)] as 'A' | 'B' | 'C' | 'D' | undefined) ?? null : null;
    if (optionFormat && opts.filter((x) => x.correct).length !== 1) problems.push(`${c.id}: exactly one option must be correct`);
    const tags = opts.flatMap((x, i) => {
      if (!x.tag || x.correct) return [];
      const ref = itemRef(x.tag.item);
      if (x.tag.type === 'misconception' && !ref) problems.push(`${c.id}: option ${'ABCD'[i]} misconception item "${x.tag.item}" is not <concept>-M<n>`);
      return [{ option: 'ABCD'[i] as 'A' | 'B' | 'C' | 'D', tag: x.tag.type as WrongTagEn, ...(ref ? ref : {}), ...(x.tag.type === 'concept_error' && x.tag.concept_id ? { target_concept_id: x.tag.concept_id } : {}) }];
    });
    const d = c.drivers ?? {};
    const mc = itemRef(c.misconception_targeted);
    if (c.misconception_targeted && !mc) problems.push(`${c.id}: misconception_targeted "${c.misconception_targeted}" is not <concept>-M<n>`);
    const q: EnglishPackQuestion = {
      local_id: c.id, subject: 'grammar', topic_id: c.topic_id, class: c.level_class, level: c.level_class, format: c.format, text: c.stem,
      ...(optionFormat ? { options: opts.map((x) => x.text), answer } : { correct: c.answer ?? null, accepted: c.accepted ?? [] }),
      ...(c.tiles ? { word_tiles: c.tiles } : c.sentence_words ? { word_tiles: c.sentence_words } : {}),
      ...(c.correction !== undefined ? { correction: c.correction } : {}),
      concepts: c.concepts, item_type: c.item_type ?? null, question_level: c.question_level ?? null, misconception: mc,
      ...(tags.length ? { wrong_option_tags: tags } : {}),
      drivers: { reading: (d.reading as number) ?? null, steps: (d.steps as number) ?? null, inhibition: (d.inhibition as number) ?? null, visual: (d.visual as number) ?? null,
        irrelevant_info: (d.irrelevant_info as boolean) ?? null },
      is_pure_fact: (d.is_pure_fact as boolean) ?? null, hidden_idea: (d.hidden_idea as boolean) ?? null,
      setting: c.setting ? { setting_id: c.setting } : null, setting_familiarity: c.setting_familiarity ?? null,
      ...('regional_item_rule' in c ? { regional_item_rule: c.regional_item_rule ?? null } : {}), word_set_id: c.word_set_id ?? null,
      hints: c.hints ?? [], solution_1: c.solution_1, duration_s: c.expected_duration_s ?? null, author_notes: c.ux_note ?? null,
      passed: true, warnings: [], originality: 'not_checked',
    };
    return q;
  });
  const pack: Pack = {
    file_schema: 'generation-pack/1',
    run: { source_run: o.sourceRun, subject: 'grammar', route: 'A', engine: 'chat-thread', engine_version: o.engineVersion ?? 'chat 1', rule_version: o.ruleVersion ?? null,
      topics: [...new Set(chat.questions.map((q) => q.topic_id))].sort() },
    questions,
  };
  return { pack, unmapped: [...new Set(unmapped)], problems };
}
