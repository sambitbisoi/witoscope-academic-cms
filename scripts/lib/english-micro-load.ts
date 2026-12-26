// English micro-concepts load (0086; Sambit's brief of 25–26 Dec 2026): turn the offline English run into load-ready files.
// Pure functions (no database): read the run folder, draft the new concepts, build the micro-concept CSV, the generation packs
// and the question links, and swap placeholder IDs once the CMS has given the real ones. Our own content only (no book text).
//
// Inputs (run folder, e.g. ~/WitoScope/english-gen-2026-12-25-topup):
//   master/GC*/<concept>.json   concept + micro_concepts (the workbook's active rows after the run's review, Functional English
//                               included) + workbook_samples (the sample MCQ of each micro-concept)
//   final/new_questions.jsonl   run 1 + run 2 questions;  final/excluded.csv  ids not to load
//   final/mappings.csv          question → micro-concept links (existing GQ, workbook samples WS-…, new questions)
//   final/proposed_micro_concepts.csv  the run's proposals (<concept>-Pnn);  final/proposed_concepts.csv  (header only today)
//   final/flags.csv             review flags per question (LEVEL_REVIEW, WRONG_CONCEPT, …) → pack warnings
// Placeholders: NEW-xx (concept), NEW-xx-Mnn (micro-concept of a new concept), NEW-xx-Mn (its misconception item), and the run's
// question ids (GT…-Tnnn / -Nnnn / WS-…). The real IDs come from the CMS: concepts from cms_save_grammar_concept, questions
// from gen:import. swapConcepts / swapQuestions rewrite the files then.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ImageBrief } from '../../shared/image-brief.ts';
import type { EnglishPackQuestion, Pack, WrongTagEn } from './gen-pack.ts';
import { parseCsv } from './updates.ts';

// ---------------------------------------------------------------- input shapes
export interface MasterMicro { local_ref: string; concept_id: string; type: string; rule: string; statement: string; how_tested?: string | null; classes?: number[]; review_status?: string | null }
export interface MasterConcept {
  concept_id: string; name: string; rule: string | null; examples: string | null; class: number; classes: number[]; topic_id: string; topic_name: string;
  topic_classes: number[]; chapter_id: string; status: string; frequency: string | null; is_exception: boolean | null; regional_flag: boolean;
  regional_item_rule: string | null; misconceptions: { id: string; item_no: number; text: string; status: string }[]; is_new: boolean | null;
}
export interface WorkbookSample { question_id: string; format: string; stem: string; options: { pos: number; text: string; correct: boolean }[]; answer: string;
  solution: string; question_level: number | null; level: number | null; concepts: { concept_id: string; involvement: number }[]; preset_primary: string }
export interface RunOption { text: string; correct: boolean; tag?: { type: string; item?: string } }
export interface RunQuestion {
  id: string; level_class: number; topic_id: string; concepts: { concept_id: string; involvement: number }[]; item_type: string | null; format_kind?: string | null;
  question_level: number; format: string; stem: string; options: RunOption[]; misconception_targeted: string | null;
  drivers: { reading?: number | null; steps?: number | null; inhibition?: number | null; visual?: number | null; irrelevant_info?: boolean | null; is_pure_fact?: boolean | null; hidden_idea?: boolean | null };
  setting: unknown; setting_familiarity: string | null; regional_item_rule: string | null; word_set_id: string | null; hints: string[] | null; solution_1: string;
  expected_duration_s: number | null; micro_concepts: { primary: string; secondary: string | null; additional: string[] }; source: string; chapter_id: string;
  figure_needed?: boolean; figure_brief?: ImageBrief; figure_description?: string; ux_note?: string; level_review?: unknown; relevelled?: unknown;
}
export interface MappingRow { question_id: string; micro_local_ref: string; role: string; confidence: string; source: string; flag: string }
export interface ProposalRow { local_ref: string; concept_id: string; rule: string; plain_statement: string; type: string; classes: string; source: string; why: string; question_ids: string }
export interface FlagRow { flag: string; id: string; concept_id: string; value: string; detail: string }
export interface WorkbookMicroRow { local_ref: string; concept_id: string; name: string; type: string; mapping_type: string | null; olympiad_sub_skill: string | null;
  review_note: string | null; review_status: string | null; added_by: string | null; how_tested: string | null }

export interface RunInput {
  concepts: MasterConcept[]; micro: MasterMicro[]; samples: WorkbookSample[]; questions: RunQuestion[]; mappings: MappingRow[]; proposals: ProposalRow[];
  proposedConcepts: Record<string, string>[]; excluded: Map<string, string>; flags: FlagRow[]; hashes: Record<string, string>;
}

const sha = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
const csvRows = (text: string) => parseCsv(text).rows.map((r) => r.values);

/** Read the run folder (master per-concept files + final/). */
export function readRun(runDir: string): RunInput {
  const hashes: Record<string, string> = {};
  const read = (rel: string) => { const t = readFileSync(join(runDir, rel), 'utf8'); hashes[rel] = sha(t); return t; };
  const concepts: MasterConcept[] = [], micro: MasterMicro[] = [], samples: WorkbookSample[] = [];
  const masterDir = join(runDir, 'master');
  for (const ch of readdirSync(masterDir).filter((d) => /^GC\d+$/.test(d)).sort()) {
    for (const f of readdirSync(join(masterDir, ch)).filter((x) => x.endsWith('.json')).sort()) {
      const d = JSON.parse(read(join('master', ch, f))) as { concept: MasterConcept; micro_concepts: MasterMicro[]; workbook_samples: WorkbookSample[] };
      concepts.push(d.concept); micro.push(...d.micro_concepts); samples.push(...(d.workbook_samples ?? []));
    }
  }
  const questions = read('final/new_questions.jsonl').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l) as RunQuestion);
  const mappings = csvRows(read('final/mappings.csv')) as unknown as MappingRow[];
  const proposals = csvRows(read('final/proposed_micro_concepts.csv')) as unknown as ProposalRow[];
  const proposedConcepts = existsSync(join(runDir, 'final/proposed_concepts.csv')) ? csvRows(read('final/proposed_concepts.csv')) : [];
  const excluded = new Map(csvRows(read('final/excluded.csv')).map((r) => [r.id!, r.reason ?? '']));
  const flags = csvRows(read('final/flags.csv')) as unknown as FlagRow[];
  return { concepts, micro, samples, questions, mappings, proposals, proposedConcepts, excluded, flags, hashes };
}

// ---------------------------------------------------------------- IDs and placeholders
export const NEW_CONCEPT = /^NEW-\d{2}$/;
export const isNewConcept = (id: string) => NEW_CONCEPT.test(id);
/** The concept a micro-concept ref belongs to: GT0001-C01-M01 → GT0001-C01, NEW-03-M02 → NEW-03, GT0001-C03-P01 → GT0001-C03. */
export const refConcept = (ref: string) => ref.replace(/-[MP]\d+$/, '');
/** Misconception item ref "GT0001-C01-M1" → {concept_id, item_no}. */
export function itemRef(s: string): { concept_id: string; item_no: number } | null {
  const m = /^(.+)-M(\d+)$/.exec(s);
  return m ? { concept_id: m[1]!, item_no: Number(m[2]) } : null;
}
export const TYPE_MAP: Record<string, string> = { Base: 'base_skill', Rule: 'rule', Exception: 'exception', Usage: 'usage', Misconception: 'misconception' };
const LETTERS = ['A', 'B', 'C', 'D'] as const;
const TAGS: WrongTagEn[] = ['misconception', 'concept_error', 'shortcut', 'partial', 'lost_step', 'used_irrelevant', 'misread', 'unit_slip', 'implausible', 'l1_interference'];

// ---------------------------------------------------------------- 9a. new concepts (rule + at least 1 misconception item)
export interface NewConcept {
  placeholder: string; topic_id: string; topic_name: string; name: string; rule: string; examples: string | null; class: number; classes: number[];
  frequency: string | null; is_exception: boolean; items: { text: string; drafted_from: string }[]; check_notes: string; rule_from: string; source: string;
}
/** 9a: each new concept (NEW-xx from the master files, and any row of proposed_concepts.csv) with a drafted rule and misconception
 *  item: the rule from its Base micro-concept's plain statement; the item from its Misconception micro-concept, else from the most
 *  common wrong option in its questions. Marked "drafted from micro-concepts". */
export function draftNewConcepts(run: RunInput): { concepts: NewConcept[]; problems: string[] } {
  const problems: string[] = [];
  const out: NewConcept[] = [];
  const news = run.concepts.filter((c) => isNewConcept(c.concept_id)).sort((a, b) => a.concept_id.localeCompare(b.concept_id));
  for (const c of news) {
    const ms = run.micro.filter((m) => m.concept_id === c.concept_id);
    const base = ms.find((m) => m.type === 'Base');
    if (!base) { problems.push(`${c.concept_id}: no Base micro-concept to draft the rule from`); continue; }
    const mis = ms.filter((m) => m.type === 'Misconception');
    let items: NewConcept['items'];
    if (mis.length) items = mis.map((m) => ({ text: m.statement || m.rule, drafted_from: `misconception micro-concept ${m.local_ref}` }));
    else {
      // the most common wrong option text in its questions (central concept); ties → the first in id order
      const qs = run.questions.filter((q) => !run.excluded.has(q.id) && q.concepts.some((x) => x.concept_id === c.concept_id && Number(x.involvement) === 1)).sort((a, b) => a.id.localeCompare(b.id));
      const count = new Map<string, { n: number; first: string }>();
      for (const q of qs) for (const o of q.options) if (!o.correct) { const k = o.text.trim(); const e = count.get(k); if (e) e.n++; else count.set(k, { n: 1, first: q.id }); }
      const best = [...count.entries()].sort((a, b) => b[1].n - a[1].n || a[1].first.localeCompare(b[1].first))[0];
      if (!best) { problems.push(`${c.concept_id}: no Misconception micro-concept and no question to draft a misconception item from`); continue; }
      items = [{ text: `Chooses "${best[0]}" (a wrong option seen in ${best[1].n} of its question${best[1].n === 1 ? '' : 's'}, e.g. ${best[1].first}).`,
                 drafted_from: `most common wrong option in its ${qs.length} questions (${best[1].n}×)` }];
    }
    const classes = [...new Set(c.classes)].sort((a, b) => a - b);
    out.push({ placeholder: c.concept_id, topic_id: c.topic_id, topic_name: c.topic_name, name: c.name.trim(), rule: base.statement.trim(), examples: null,
      class: Math.min(...classes), classes, frequency: c.frequency ?? null, is_exception: false, items,
      check_notes: `Drafted from micro-concepts (English micro-concepts load, 26 Dec 2026): rule from ${base.local_ref}; item from ${items[0]!.drafted_from}. Review.`,
      rule_from: base.local_ref, source: c.status });
  }
  for (const r of run.proposedConcepts) problems.push(`proposed_concepts.csv row ${r.concept_id ?? '?'}: proposed concepts in this file are not handled yet (the file is header-only today)`);
  return { concepts: out, problems };
}

// ---------------------------------------------------------------- 9b. micro-concepts
export interface MicroOut { local_ref: string; concept_id: string; concept_name: string; name: string; statement: string; type: string;
  failure_description: string; origin: string; status: string; notes: string; source: 'workbook' | 'functional_english' | 'proposal' }
/** 9b: every micro-concept of the load: the master rows (workbook active rows after review + Functional English) and the run's
 *  proposals. Exactly one Base per concept: a proposal typed Base on a concept that has its Base already is loaded as "rule"
 *  (flagged in notes). conceptName gives the CMS name of an existing concept (the import checks it); new concepts use the master name. */
export function buildMicro(run: RunInput, wb: Map<string, WorkbookMicroRow>, conceptName: (id: string) => string | null): { rows: MicroOut[]; problems: string[]; flagged: string[] } {
  const problems: string[] = [], flagged: string[] = [];
  const byConcept = new Map(run.concepts.map((c) => [c.concept_id, c]));
  const nameOf = (id: string) => (isNewConcept(id) ? byConcept.get(id)?.name.trim() : conceptName(id)) ?? null;
  const rows: MicroOut[] = [];
  const fe = new Set(run.concepts.filter((c) => c.chapter_id === 'GC49').map((c) => c.concept_id));
  for (const m of run.micro) {
    const t = TYPE_MAP[m.type];
    if (!t) { problems.push(`${m.local_ref}: type "${m.type}" is not Base / Rule / Exception / Usage / Misconception`); continue; }
    const name = nameOf(m.concept_id);
    if (!name) { problems.push(`${m.local_ref}: concept ${m.concept_id} is not in the CMS`); continue; }
    const w = wb.get(m.local_ref);
    const notes = [m.review_status && `Review: ${m.review_status}`, w?.review_note && `Review note: ${w.review_note}`, (m.how_tested ?? w?.how_tested) && `How the question tests it: ${m.how_tested ?? w?.how_tested}`,
      w?.olympiad_sub_skill && `Olympiad sub-skill: ${w.olympiad_sub_skill}`, w?.mapping_type && `Mapping type: ${w.mapping_type}`].filter(Boolean).join(' · ');
    const isFe = fe.has(m.concept_id);
    rows.push({ local_ref: m.local_ref, concept_id: m.concept_id, concept_name: name, name: m.rule.trim(), statement: m.statement.trim(), type: t, failure_description: '',
      origin: isFe ? 'Functional English review (English run 2, 25 Dec 2026)' : `English workbook (Olympiad review, 24 Dec 2026)${w?.added_by ? `; added by ${w.added_by}` : ''}`,
      status: 'proposed', notes, source: isFe ? 'functional_english' : 'workbook' });
  }
  const bases = new Set(rows.filter((r) => r.type === 'base_skill').map((r) => r.concept_id));
  for (const p of run.proposals) {
    let t = TYPE_MAP[p.type];
    if (!t) { problems.push(`${p.local_ref}: type "${p.type}"`); continue; }
    const name = nameOf(p.concept_id);
    if (!name) { problems.push(`${p.local_ref}: concept ${p.concept_id} is not in the CMS`); continue; }
    let note = `Proposed by the English run (${p.source}): ${p.why}`;
    if (t === 'base_skill' && bases.has(p.concept_id)) {
      t = 'rule'; note = `Proposed as Base by the run; loaded as Rule because ${p.concept_id} keeps its Base (decide which is the Base). ${note}`;
      flagged.push(p.local_ref);
    }
    if (t === 'base_skill') bases.add(p.concept_id);
    rows.push({ local_ref: p.local_ref, concept_id: p.concept_id, concept_name: name, name: p.rule.trim(), statement: p.plain_statement.trim(), type: t, failure_description: '',
      origin: `English run proposal (${p.source}, 25 Dec 2026)`, status: 'proposed', notes: note, source: 'proposal' });
  }
  const seen = new Set<string>();
  for (const r of rows) { if (seen.has(r.local_ref)) problems.push(`${r.local_ref} appears twice`); seen.add(r.local_ref); }
  for (const c of new Set(rows.map((r) => r.concept_id))) {
    const n = rows.filter((r) => r.concept_id === c && r.type === 'base_skill').length;
    if (n !== 1) problems.push(`concept ${c} has ${n} Base micro-concepts (exactly 1 needed)`);
  }
  return { rows, problems, flagged };
}

// ---------------------------------------------------------------- 9c. questions → English generation-pack questions
export interface QuestionNote { id: string; note: string }
const DURATIONS = [30, 60, 90, 120];
/** One run question as a pack question (placeholders kept: NEW-xx concepts and items are swapped later). */
export function runQuestionToPack(q: RunQuestion, flags: FlagRow[], notes: QuestionNote[]): EnglishPackQuestion {
  const correct = q.options.findIndex((o) => o.correct);
  const tested = new Set(q.concepts.map((c) => c.concept_id));
  const tags: NonNullable<EnglishPackQuestion['wrong_option_tags']> = [];
  q.options.forEach((o, i) => {
    if (o.correct || !o.tag?.type) return;
    const tag = o.tag.type as WrongTagEn;
    if (!TAGS.includes(tag)) { notes.push({ id: q.id, note: `option ${LETTERS[i]} tag "${o.tag.type}" dropped (not one of the 10 tags)` }); return; }
    if (tag === 'misconception') {
      const it = o.tag.item ? itemRef(o.tag.item) : null;
      if (!it || !tested.has(it.concept_id)) { notes.push({ id: q.id, note: `option ${LETTERS[i]} misconception ${o.tag.item ?? '(none)'} is not an item of a tested concept; tag dropped` }); return; }
      tags.push({ option: LETTERS[i]!, tag, concept_id: it.concept_id, item_no: it.item_no });
    } else tags.push({ option: LETTERS[i]!, tag });
  });
  let misconception: EnglishPackQuestion['misconception'] = null;
  if (q.misconception_targeted) {
    const it = itemRef(q.misconception_targeted);
    if (it && tested.has(it.concept_id)) misconception = it;
    else notes.push({ id: q.id, note: `misconception targeted ${q.misconception_targeted} is not an item of a tested concept; left out` });
  }
  // 0–3 scale (DB check and pack schema); 77 run-2 items carry 4 → 3, noted (decision D13)
  let inhibition = q.drivers.inhibition ?? null;
  if (inhibition !== null && inhibition > 3) { notes.push({ id: q.id, note: `inhibition ${inhibition} is above the 0–3 scale; set to 3` }); inhibition = 3; }
  let duration = q.expected_duration_s ?? null;
  if (duration !== null && !DURATIONS.includes(duration)) { notes.push({ id: q.id, note: `expected duration ${duration} s is not 30/60/90/120; set to ${DURATIONS.find((d) => d >= duration!) ?? 120}` }); duration = DURATIONS.find((d) => d >= duration!) ?? 120; }
  const warnings = flags.filter((f) => f.id === q.id).map((f) => ({ kind: f.flag.toLowerCase(), reason: [f.value, f.detail].filter(Boolean).join(': ') }));
  const authorNotes = [`English run ${q.source} (25 Dec 2026), id ${q.id}`, q.format_kind && `format ${q.format_kind}`, q.ux_note].filter(Boolean).join(' · ');
  const out: EnglishPackQuestion = {
    local_id: q.id, subject: 'grammar', topic_id: q.topic_id, class: q.level_class, level: q.level_class, format: 'MCQ-4', text: q.stem.trim(),
    options: q.options.map((o) => o.text), answer: LETTERS[correct]!, concepts: q.concepts.map((c) => ({ concept_id: c.concept_id, involvement: Number(c.involvement) })),
    item_type: q.item_type ?? null, question_level: q.question_level, misconception, wrong_option_tags: tags,
    drivers: { reading: q.drivers.reading ?? null, steps: q.drivers.steps ?? null, inhibition, visual: q.drivers.visual ?? null, irrelevant_info: q.drivers.irrelevant_info ?? null },
    is_pure_fact: q.drivers.is_pure_fact ?? null, hidden_idea: q.drivers.hidden_idea ?? null, setting_familiarity: (q.setting_familiarity as EnglishPackQuestion['setting_familiarity']) ?? null,
    hints: (q.hints ?? []).filter((h) => h.trim()).slice(0, 3), solution_1: q.solution_1.trim(), duration_s: duration, author_notes: authorNotes,
    passed: true, warnings, originality: 'not_checked',
  };
  if (q.regional_item_rule) out.regional_item_rule = q.regional_item_rule as EnglishPackQuestion['regional_item_rule'];   // absent = copied from a flagged concept
  if (q.word_set_id) out.word_set_id = q.word_set_id;
  if (q.figure_needed || q.figure_brief) {
    out.figure_needed = true;
    if (q.figure_brief) out.figure_brief = q.figure_brief;
    if (q.figure_description) out.figure_description = q.figure_description;
  }
  if ((q.hints ?? []).length > 3) notes.push({ id: q.id, note: `${q.hints!.length} hints; the first 3 kept` });
  return out;
}

/** A workbook sample MCQ (WS-…) as a pack question: the sample of its micro-concept. Attributes are left for review (pending). */
/** The item type a workbook sample gets (D23, guessed): the most common among the run questions whose primary micro-concept is the
 *  sample's, else among its concept's central run questions, else IT1 (Choose the correct form). Ties → the lower item type ID. */
export function sampleItemType(s: WorkbookSample, run: RunInput): { item_type: string; from: string } {
  const pick = (qs: RunQuestion[]) => { const c = new Map<string, number>(); for (const q of qs) if (q.item_type) c.set(q.item_type, (c.get(q.item_type) ?? 0) + 1);
    return [...c.entries()].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0]?.[0] ?? null; };
  const live = run.questions.filter((q) => !run.excluded.has(q.id));
  const byMicro = pick(live.filter((q) => q.micro_concepts?.primary === s.preset_primary));
  if (byMicro) return { item_type: byMicro, from: `the run questions of ${s.preset_primary}` };
  const cid = refConcept(s.preset_primary);
  const byConcept = pick(live.filter((q) => q.concepts.some((c) => c.concept_id === cid && Number(c.involvement) === 1)));
  if (byConcept) return { item_type: byConcept, from: `the run questions of ${cid}` };
  return { item_type: 'IT1', from: 'the default (no run question of its micro-concept or concept)' };
}
export function sampleToPack(s: WorkbookSample, topicId: string, cls: number, flags: FlagRow[], it?: { item_type: string; from: string }): EnglishPackQuestion {
  const opts = [...s.options].sort((a, b) => a.pos - b.pos);
  const ans = opts.findIndex((o) => o.correct);
  return {
    local_id: s.question_id, subject: 'grammar', topic_id: topicId, class: cls, level: cls,
    format: 'MCQ-4', text: s.stem.trim(), options: opts.map((o) => o.text), answer: LETTERS[ans]!, concepts: s.concepts.map((c) => ({ concept_id: c.concept_id, involvement: Number(c.involvement) })),
    question_level: s.question_level ?? null, item_type: it?.item_type ?? null, hints: [], solution_1: s.solution.trim(),
    author_notes: `Workbook sample MCQ of ${s.preset_primary} (English Olympiad review workbook, 24 Dec 2026)${it ? ` · item type ${it.item_type} guessed from ${it.from}` : ''}`,
    passed: true, warnings: flags.filter((f) => f.id === s.question_id).map((f) => ({ kind: f.flag.toLowerCase(), reason: [f.value, f.detail].filter(Boolean).join(': ') })),
    originality: 'not_checked',
  };
}

/** An enriched workbook sample (26 Dec 2026): the run's question shape, id WS-…; dropped ones carry status + drop_reason.
 *  review = flags for the pack warnings (LEVEL_REVIEW, FIXED …). */
export interface EnrichedSample extends RunQuestion { status?: 'dropped'; drop_reason?: string; review?: { flag: string; value: string; detail: string }[] }
/** Put the enriched samples into the run: dropped ones are excluded (question and links), secondary / additional micro-concept links
 *  and flags are added. The primary link stays the one of mappings.csv (its own micro-concept). */
export function applyEnrichedSamples(run: RunInput, rows: EnrichedSample[]): { run: RunInput; live: Map<string, EnrichedSample>; problems: string[] } {
  const problems: string[] = [];
  const byId = new Map(rows.map((r) => [r.id, r]));
  if (byId.size !== rows.length) problems.push('enriched samples: an id is listed twice');
  const wanted = new Map(run.samples.filter((w) => !run.excluded.has(w.question_id)).map((w) => [w.question_id, w]));
  for (const id of wanted.keys()) if (!byId.has(id)) problems.push(`${id}: workbook sample is not in the enriched file`);
  for (const id of byId.keys()) if (!wanted.has(id)) problems.push(`${id}: enriched, but not a workbook sample of the load`);
  const live = new Map<string, EnrichedSample>(), excluded = new Map(run.excluded), mappings = [...run.mappings], flags = [...run.flags];
  for (const r of rows) {
    const w = wanted.get(r.id);
    if (!w) continue;
    if (r.status === 'dropped') { excluded.set(r.id, `workbook sample dropped: ${r.drop_reason ?? ''}`); continue; }
    if (r.micro_concepts.primary !== w.preset_primary) problems.push(`${r.id}: primary ${r.micro_concepts.primary} is not its own micro-concept ${w.preset_primary}`);
    live.set(r.id, r);
    const link = (ref: string, role: string) => mappings.push({ question_id: r.id, micro_local_ref: ref, role, confidence: '', source: 'workbook sample', flag: '' });
    if (r.micro_concepts.secondary) link(r.micro_concepts.secondary, 'secondary');
    for (const a of r.micro_concepts.additional ?? []) link(a, 'additional');
    for (const f of r.review ?? []) flags.push({ flag: f.flag, id: r.id, concept_id: r.concepts[0]!.concept_id, value: f.value, detail: f.detail });
  }
  return { run: { ...run, excluded, mappings, flags }, live, problems };
}
/** An enriched sample as a pack question: the same conversion as a run question, with the sample's own author note. */
export function enrichedSampleToPack(r: EnrichedSample, flags: FlagRow[], notes: QuestionNote[]): EnglishPackQuestion {
  return { ...runQuestionToPack(r, flags, notes),
    author_notes: [`Workbook sample MCQ of ${r.micro_concepts.primary} (English Olympiad review workbook, 24 Dec 2026), attributes added 26 Dec 2026, id ${r.id}`, r.format_kind && `format ${r.format_kind}`, r.ux_note].filter(Boolean).join(' · ') };
}

/** Split into packs of at most `size` questions, keeping each concept's questions together where possible (sorted by id). */
export function packParts(qs: EnglishPackQuestion[], size: number, runPrefix: string, ruleVersion: string): Pack[] {
  const parts: Pack[] = [];
  let cur: EnglishPackQuestion[] = [];
  const flush = () => { if (!cur.length) return; const n = String(parts.length + 1).padStart(2, '0');
    parts.push({ file_schema: 'generation-pack/1', run: { source_run: `${runPrefix}-P${n}`, subject: 'grammar', route: 'A', engine: 'english-gen offline run 25 Dec 2026 (english-micro-build)', rule_version: ruleVersion }, questions: cur }); cur = []; };
  for (const q of qs) { if (cur.length >= size) flush(); cur.push(q); }
  flush();
  return parts;
}

// ---------------------------------------------------------------- 9d. links
export interface LinkOut { question_id: string; local_ref: string; role: 'primary' | 'secondary' | 'additional'; confidence: string; source: 'ai'; is_sample: boolean; note: string }
export function buildLinks(run: RunInput): { links: LinkOut[]; problems: string[] } {
  const problems: string[] = [];
  const links = run.mappings.filter((m) => !run.excluded.has(m.question_id)).map((m): LinkOut => {
    if (!['primary', 'secondary', 'additional'].includes(m.role)) problems.push(`${m.question_id} → ${m.micro_local_ref}: role "${m.role}"`);
    if (m.confidence && !['high', 'medium', 'low'].includes(m.confidence)) problems.push(`${m.question_id} → ${m.micro_local_ref}: confidence "${m.confidence}"`);
    return { question_id: m.question_id, local_ref: m.micro_local_ref, role: m.role as LinkOut['role'], confidence: m.confidence, source: 'ai',
      is_sample: m.source === 'workbook sample' && m.role === 'primary', note: [`offline run: ${m.source}`, m.flag].filter(Boolean).join('; ') };
  });
  const per = new Map<string, { p: number; s: number }>();
  for (const l of links) { const c = per.get(l.question_id) ?? { p: 0, s: 0 }; if (l.role === 'primary') c.p++; if (l.role === 'secondary') c.s++; per.set(l.question_id, c); }
  for (const [q, c] of per) { if (c.p !== 1) problems.push(`${q}: ${c.p} primary links`); if (c.s > 1) problems.push(`${q}: ${c.s} secondary links`); }
  const pairs = new Set<string>();
  for (const l of links) { const k = `${l.question_id}|${l.local_ref}`; if (pairs.has(k)) problems.push(`${k} twice`); pairs.add(k); }
  return { links, problems };
}

// ---------------------------------------------------------------- CSV
export const csvCell = (v: unknown) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export const toCsv = (head: string[], rows: Record<string, unknown>[]) => [head.join(','), ...rows.map((r) => head.map((h) => csvCell(r[h])).join(','))].join('\n') + '\n';
export const MICRO_HEAD = ['local_ref', 'concept_id', 'concept_name', 'name', 'statement', 'type', 'failure_description', 'origin', 'status', 'notes'];
export const LINK_HEAD = ['cms_id', 'local_ref', 'role', 'confidence', 'source', 'is_sample', 'note'];
export const CAT_HEAD = ['misconception_id', 'local_ref', 'questions', 'kind', 'other_micro_concepts'];

// ---------------------------------------------------------------- 9e. placeholder swaps
/** NEW-01 → GT0003-C04 in a micro-concept ref, item ref or concept id (only at the start: NEW-01-M02 → GT0003-C04-M02). */
export function swapId(s: string, map: Map<string, string>): string {
  const m = /^(NEW-\d{2})(-.*)?$/.exec(s);
  if (!m) return s;
  const real = map.get(m[1]!);
  if (!real) throw new Error(`no real ID for ${m[1]} (needed by ${s})`);
  return real + (m[2] ?? '');
}
/** Swap the concept placeholders of one pack question. */
export function swapPackQuestion(q: EnglishPackQuestion, map: Map<string, string>): EnglishPackQuestion {
  return { ...q, concepts: q.concepts.map((c) => ({ ...c, concept_id: swapId(c.concept_id, map) })),
    misconception: q.misconception ? { ...q.misconception, concept_id: swapId(q.misconception.concept_id, map) } : q.misconception,
    wrong_option_tags: q.wrong_option_tags?.map((t) => (t.concept_id ? { ...t, concept_id: swapId(t.concept_id, map) } : t)) };
}
