// English micro-concepts load: the converter's rules (scripts/lib/english-micro-load.ts), on small made-up inputs.
import { describe, expect, it } from 'vitest';
import { applyEnrichedSamples, buildLinks, buildMicro, draftNewConcepts, enrichedSampleToPack, packParts, refConcept, runQuestionToPack, sampleItemType, swapId, swapPackQuestion, toCsv,
  type MasterConcept, type QuestionNote, type RunInput, type RunQuestion } from '../scripts/lib/english-micro-load.ts';
import { packProblems } from '../scripts/lib/gen-pack.ts';

const concept = (id: string, topic: string, x: Partial<MasterConcept> = {}): MasterConcept => ({
  concept_id: id, name: `Concept ${id}`, rule: null, examples: null, class: 3, classes: [3, 4], topic_id: topic, topic_name: `Topic ${topic}`, topic_classes: [3],
  chapter_id: 'GC01', status: 'active', frequency: null, is_exception: null, regional_flag: false, regional_item_rule: null, misconceptions: [], is_new: null, ...x });
const q = (id: string, cid: string, x: Partial<RunQuestion> = {}): RunQuestion => ({
  id, level_class: 3, topic_id: cid.slice(0, 6), concepts: [{ concept_id: cid, involvement: 1 }], item_type: 'IT1', question_level: 2, format: 'MCQ-4',
  stem: 'Choose the right word: She ___ to school.', options: [{ text: 'go', correct: false, tag: { type: 'concept_error' } }, { text: 'goes', correct: true },
    { text: 'going', correct: false, tag: { type: 'misconception', item: `${cid}-M1` } }, { text: 'gone', correct: false, tag: { type: 'partial' } }],
  misconception_targeted: null, drivers: { reading: 1, steps: 1, inhibition: 1, visual: 0, irrelevant_info: false, is_pure_fact: false, hidden_idea: false },
  setting: null, setting_familiarity: 'Bare', regional_item_rule: null, word_set_id: null, hints: ['Who does it?'], solution_1: 'She is one person, so "goes".',
  expected_duration_s: 30, micro_concepts: { primary: `${cid}-M01`, secondary: null, additional: [] }, source: 'run2', chapter_id: 'GC01', ...x });
const run = (x: Partial<RunInput>): RunInput => ({ concepts: [], micro: [], samples: [], questions: [], mappings: [], proposals: [], proposedConcepts: [], excluded: new Map(), flags: [], hashes: {}, ...x });

describe('new concepts (9a)', () => {
  it('rule from the Base plain statement; item from the Misconception micro-concept, else the most common wrong option', () => {
    const r = run({
      concepts: [concept('NEW-01', 'GT0003', { classes: [2, 1] }), concept('NEW-02', 'GT0144')],
      micro: [{ local_ref: 'NEW-01-M01', concept_id: 'NEW-01', type: 'Base', rule: 'r1', statement: ' Say who and what. ' },
        { local_ref: 'NEW-02-M01', concept_id: 'NEW-02', type: 'Base', rule: 'r2', statement: 'Fixed verb + noun.' },
        { local_ref: 'NEW-02-M02', concept_id: 'NEW-02', type: 'Misconception', rule: 'm', statement: 'Swaps the fixed verb.' }],
      questions: [q('N1', 'NEW-01'), q('N2', 'NEW-01', { options: [{ text: 'go', correct: false }, { text: 'goes', correct: true }, { text: 'went', correct: false }, { text: 'gone', correct: false }] })],
    });
    const { concepts, problems } = draftNewConcepts(r);
    expect(problems).toEqual([]);
    const [a, b] = concepts;
    expect(a).toMatchObject({ placeholder: 'NEW-01', rule: 'Say who and what.', class: 1, classes: [1, 2] });
    expect(a!.items[0]!.text).toBe('Chooses "go" (a wrong option seen in 2 of its questions, e.g. N1).');
    expect(a!.check_notes).toMatch(/^Drafted from micro-concepts/);
    expect(b!.items).toEqual([{ text: 'Swaps the fixed verb.', drafted_from: 'misconception micro-concept NEW-02-M02' }]);
  });
  it('a concept without a Base is a problem', () => {
    expect(draftNewConcepts(run({ concepts: [concept('NEW-03', 'GT0001')] })).problems[0]).toMatch(/no Base/);
  });
});

describe('micro-concepts (9b)', () => {
  it('exactly one Base per concept: a Base proposal on a concept with its Base is loaded as rule and flagged', () => {
    const r = run({
      concepts: [concept('GT0001-C01', 'GT0001')],
      micro: [{ local_ref: 'GT0001-C01-M01', concept_id: 'GT0001-C01', type: 'Base', rule: 'n', statement: 's' }],
      proposals: [{ local_ref: 'GT0001-C01-P01', concept_id: 'GT0001-C01', rule: 'p', plain_statement: 'ps', type: 'Base', classes: '3', source: 'run2', why: 'w', question_ids: '' }],
    });
    const out = buildMicro(r, new Map(), () => 'Concept GT0001-C01');
    expect(out.problems).toEqual([]);
    expect(out.flagged).toEqual(['GT0001-C01-P01']);
    expect(out.rows.map((x) => [x.local_ref, x.type, x.status])).toEqual([['GT0001-C01-M01', 'base_skill', 'proposed'], ['GT0001-C01-P01', 'rule', 'proposed']]);
  });
  it('an existing concept must be in the CMS; an unknown type is a problem', () => {
    const r = run({ concepts: [concept('GT0001-C01', 'GT0001')], micro: [{ local_ref: 'GT0001-C01-M01', concept_id: 'GT0001-C01', type: 'Base', rule: 'n', statement: 's' },
      { local_ref: 'GT0001-C01-M02', concept_id: 'GT0001-C01', type: 'Trick', rule: 'n', statement: 's' }] });
    const out = buildMicro(r, new Map(), () => null);
    expect(out.problems.join(' | ')).toMatch(/not in the CMS.*Trick|Trick.*not in the CMS/);
  });
});

describe('questions (9c)', () => {
  it('answer letter, tags of tested concepts only, inhibition 4 → 3 and duration 45 → 60 with notes; a valid pack question', () => {
    const notes: QuestionNote[] = [];
    const p = runQuestionToPack(q('T1', 'GT0001-C01', { expected_duration_s: 45, drivers: { reading: 1, steps: 1, inhibition: 4, visual: 0 },
      options: [{ text: 'go', correct: false, tag: { type: 'misconception', item: 'GT0999-C01-M1' } }, { text: 'goes', correct: true }, { text: 'going', correct: false, tag: { type: 'misconception', item: 'GT0001-C01-M2' } }, { text: 'gone', correct: false, tag: { type: 'oops' } }] }), [], notes);
    expect(p.answer).toBe('B');
    expect(p.wrong_option_tags).toEqual([{ option: 'C', tag: 'misconception', concept_id: 'GT0001-C01', item_no: 2 }]);
    expect(p.drivers!.inhibition).toBe(3);
    expect(p.duration_s).toBe(60);
    expect(notes.map((n) => n.note)).toEqual(expect.arrayContaining([expect.stringMatching(/GT0999-C01-M1 is not an item/), expect.stringMatching(/"oops" dropped/),
      'inhibition 4 is above the 0–3 scale; set to 3', 'expected duration 45 s is not 30/60/90/120; set to 60']));
    const [pack] = packParts([p], 500, 'EN-MICRO', 'v11');
    expect(pack!.run.source_run).toBe('EN-MICRO-P01');
    expect(packProblems(pack!)).toEqual([]);
  });
  it('picture questions keep their brief; placeholders are swapped later (NEW-01 → real)', () => {
    const brief = { shown: 'A boy reading', style: 'flat', must_not_show: 'text', layout: 'single' as const };
    const p = runQuestionToPack(q('N1', 'NEW-01', { figure_needed: true, figure_brief: brief as never, figure_description: 'A boy reads a book.',
      options: [{ text: 'a', correct: true }, { text: 'b', correct: false }, { text: 'c', correct: false }, { text: 'd', correct: false, tag: { type: 'misconception', item: 'NEW-01-M1' } }] }), [], []);
    expect(p).toMatchObject({ figure_needed: true, figure_brief: brief, figure_description: 'A boy reads a book.' });
    const s = swapPackQuestion(p, new Map([['NEW-01', 'GT0003-C04']]));
    expect(s.concepts[0]!.concept_id).toBe('GT0003-C04');
    expect(s.wrong_option_tags![0]).toMatchObject({ concept_id: 'GT0003-C04', item_no: 1 });
    expect(p.concepts[0]!.concept_id).toBe('NEW-01');
  });
  it('packs hold at most the part size', () => {
    const qs = Array.from({ length: 7 }, (_, i) => runQuestionToPack(q(`T${i}`, 'GT0001-C01'), [], []));
    expect(packParts(qs, 3, 'X', 'v11').map((p) => p.questions.length)).toEqual([3, 3, 1]);
  });
});

describe('links (9d) and IDs', () => {
  it('excluded questions are dropped; 1 primary and at most 1 secondary; workbook sample primaries are samples', () => {
    const m = (question_id: string, micro_local_ref: string, role: string, source = 'run2') => ({ question_id, micro_local_ref, role, confidence: 'high', source, flag: '' });
    const r = run({ excluded: new Map([['T9', 'dup']]), mappings: [m('T1', 'A-M01', 'primary'), m('T1', 'A-M02', 'additional'), m('T9', 'A-M01', 'primary'),
      m('WS-A-M01', 'A-M01', 'primary', 'workbook sample'), m('T2', 'A-M01', 'secondary'), m('T2', 'A-M02', 'secondary')] });
    const { links, problems } = buildLinks(r);
    expect(links.map((l) => l.question_id)).not.toContain('T9');
    expect(links.find((l) => l.question_id === 'WS-A-M01')!.is_sample).toBe(true);
    expect(problems).toEqual(['T2: 0 primary links', 'T2: 2 secondary links']);
  });
  it('swapId changes only a leading NEW-xx and refuses an unknown one; refConcept; CSV quoting', () => {
    const map = new Map([['NEW-01', 'GT0003-C04']]);
    expect(swapId('NEW-01-M02', map)).toBe('GT0003-C04-M02');
    expect(swapId('GT0001-C01-M01', map)).toBe('GT0001-C01-M01');
    expect(() => swapId('NEW-02', map)).toThrow(/no real ID/);
    expect(refConcept('GT0001-C03-P01')).toBe('GT0001-C03');
    expect(toCsv(['a', 'b'], [{ a: 'x, "y"', b: null }])).toBe('a,b\n"x, ""y""",\n');
  });
});

describe('workbook samples (D23)', () => {
  it('get the most common item type of their micro-concept\'s run questions, else their concept\'s, else IT1', () => {
    const sample = (ref: string) => ({ question_id: `WS-${ref}`, format: 'MCQ-4', stem: 's', options: [], answer: 'A', solution: 'x', question_level: null, level: null,
      concepts: [{ concept_id: refConcept(ref), involvement: 1 }], preset_primary: ref });
    const r = run({ questions: [q('T1', 'GT0001-C01', { item_type: 'IT3' }), q('T2', 'GT0001-C01', { item_type: 'IT3' }), q('T3', 'GT0001-C01', { item_type: 'IT1' }),
      q('T4', 'GT0001-C01', { item_type: 'IT5', micro_concepts: { primary: 'GT0001-C01-M02', secondary: null, additional: [] } })] });
    expect(sampleItemType(sample('GT0001-C01-M01'), r)).toEqual({ item_type: 'IT3', from: 'the run questions of GT0001-C01-M01' });
    expect(sampleItemType(sample('GT0001-C01-M02'), r).item_type).toBe('IT5');
    expect(sampleItemType(sample('GT0001-C01-M09'), r)).toEqual({ item_type: 'IT3', from: 'the run questions of GT0001-C01' });
    expect(sampleItemType(sample('GT0002-C01-M01'), r).item_type).toBe('IT1');
  });
});

describe('enriched workbook samples (26 Dec 2026)', () => {
  const sample = (ref: string) => ({ question_id: `WS-${ref}`, format: 'MCQ-4', stem: 's', options: [], answer: 'A', solution: 'x', question_level: 2, level: 3,
    concepts: [{ concept_id: refConcept(ref), involvement: 1 }], preset_primary: ref });
  const m = (ref: string) => ({ question_id: `WS-${ref}`, micro_local_ref: ref, role: 'primary', confidence: 'high', source: 'workbook sample', flag: '' });
  const [a, b] = ['GT0001-C01-M01', 'GT0001-C01-M02'] as const;
  const base = run({ samples: [sample(a), sample(b)], mappings: [m(a), m(b)] });
  const e = (ref: string, x = {}) => ({ ...q(`WS-${ref}`, 'GT0001-C01'), source: 'workbook sample', micro_concepts: { primary: ref, secondary: null as string | null, additional: [] as string[] }, ...x });
  it('adds links and flags, drops dropped ones with their links, converts like a run question', () => {
    const out = applyEnrichedSamples(base, [e(a, { micro_concepts: { primary: a, secondary: b, additional: [] }, review: [{ flag: 'LEVEL_REVIEW', value: 'L2->L4', detail: 'd' }] }), { ...e(b), status: 'dropped' as const, drop_reason: 'two answers' }]);
    expect(out.problems).toEqual([]);
    expect(buildLinks(out.run).links.map((l) => [l.question_id, l.local_ref, l.role, l.is_sample])).toEqual([[`WS-${a}`, a, 'primary', true], [`WS-${a}`, b, 'secondary', false]]);
    const notes: QuestionNote[] = [], p = enrichedSampleToPack(out.live.get(`WS-${a}`)!, out.run.flags, notes);
    expect(p).toMatchObject({ item_type: 'IT1', duration_s: 30, drivers: { reading: 1, inhibition: 1 }, warnings: [{ kind: 'level_review' }] });
    expect(p.author_notes).toMatch(/^Workbook sample MCQ/);
    expect(base.excluded.size).toBe(0);
  });
  it('a missing sample, an unknown one and a changed primary are problems', () => {
    const out = applyEnrichedSamples(base, [e(a, { micro_concepts: { primary: b, secondary: null, additional: [] } }), e('GT0009-C01-M01')]);
    expect(out.problems).toHaveLength(3);
  });
});
