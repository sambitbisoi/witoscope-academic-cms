// 0069: Math in the generation-pack import, without a database: the pack schema's Math profile, the cross-field checks,
// and the shared module that gives the version fingerprint and the derived values (shared/math-pack.ts).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contentHash, dbItem, mathProblems, packProblems, type MathPackQuestion, type Pack } from '../scripts/lib/gen-pack.ts';
import { derive } from '../shared/derive.ts';
import { mathBundle, mathDerived, mathQuestion, mathStructureHash } from '../shared/math-pack.ts';
import type { DerivedConfig } from '../shared/types.ts';
import { structureHash } from '../shared/version.ts';

const FIXTURE = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'math-fractions-pack.json'), 'utf8')) as Pack;
const fx = (edit: (qs: MathPackQuestion[]) => void = () => {}): Pack => { const p = structuredClone(FIXTURE); edit(p.questions as MathPackQuestion[]); return p; };
const q = (lid: string) => (structuredClone(FIXTURE).questions as MathPackQuestion[]).find((x) => x.local_id === lid)!;
const cfg: DerivedConfig = { multistep_bands: [{ min: 1, max: 1, band: 1 }, { min: 2, max: 3, band: 2 }, { min: 4, max: null, band: 3 }],
  difficulty_points: { Simple: 1, Medium: 2, Complex: 3 }, load_thresholds: { high: 3, very_high: 4 } };

describe('Math packs: schema and checks (0069)', () => {
  it('the synthetic Fractions pack is valid: every Math format, typed answers, tags, micro-concepts, a brief', () => {
    expect(packProblems(FIXTURE)).toEqual([]);
    expect(FIXTURE.questions.map((x) => x.format)).toEqual(['MCQ-4', 'MCQ-3', 'True/False', 'Typed-fraction', 'Typed-number', 'Typed-time']);
  });
  it('the schema refuses Science-only fields, unknown formats, a missing signature field and a bad micro-concept ID', () => {
    expect(packProblems(fx((qs) => { (qs[0] as unknown as Record<string, unknown>).linked_rows = []; }))).toEqual(['FRAC-01: unknown field "linked_rows"']);
    expect(packProblems(fx((qs) => { qs[0]!.format = 'Multi-part' as never; }))[0]).toMatch(/^FRAC-01: format /);
    expect(packProblems(fx((qs) => { delete (qs[1] as Partial<MathPackQuestion>).working_memory; }))).toEqual(['FRAC-02: missing "working_memory"']);
    expect(packProblems(fx((qs) => { qs[0]!.micro_concepts = { primary: 'MC-1' }; }))[0]).toMatch(/^FRAC-01: micro_concepts\.primary /);
    expect(packProblems(fx((qs) => { qs[0]!.wrong_option_tags![0] = { option: 'B', tag: 'misconception' }; }))).toEqual(['FRAC-01: wrong_option_tags.0 missing "misconception_id"']);
    expect(packProblems(fx((qs) => { qs[3]!.format = 'Typed-decimal'; qs[3]!.correct = '0.5'; }))).toEqual([]);
  });
  it('cross-field checks: options vs typed answers, Typed-time, central concept, tags, micro-concepts', () => {
    expect(mathProblems({ ...q('FRAC-01'), answer: 'D', options: ['1/2', '2/4', '3/6'] })).toEqual(['FRAC-01: MCQ-4 needs 4 options, it has 3', 'FRAC-01: answer D is not one of its options', "FRAC-01: the correct option D can't be tagged", 'FRAC-01: option D is not an option']);
    expect(mathProblems({ ...q('FRAC-03'), options: ['Yes', 'No'] })).toEqual(['FRAC-03: True/False options must be "True", "False"']);
    expect(mathProblems({ ...q('FRAC-01'), wrong_option_tags: [{ option: 'A', tag: 'partial' }] })).toEqual(["FRAC-01: the correct option A can't be tagged"]);
    expect(mathProblems({ ...q('FRAC-04'), options: ['5/10'], correct: null })).toEqual(['FRAC-04: a Typed-fraction question has no options', 'FRAC-04: a Typed-fraction question needs "correct" (the answer)']);
    expect(mathProblems({ ...q('FRAC-06'), correct: '09:45' })[0]).toMatch(/Typed-time answer "09:45" must be stored as 9:45/);
    expect(mathProblems({ ...q('FRAC-05'), wrong_answers: [{ value: '3', tag: 'misread' }] })).toEqual(['FRAC-05: the correct answer "3" is also tagged as wrong']);
    expect(mathProblems({ ...q('FRAC-04'), concepts: [{ concept_id: 'G4-FRC-C1', involvement: 0.5 }] })).toEqual(['FRAC-04: needs at least one concept at involvement 1.0 (central)']);
    expect(mathProblems({ ...q('FRAC-01'), micro_concepts: { primary: 'MCR-9901', secondary: ['MCR-9901', 'MCR-9902', 'MCR-9902'] } }))
      .toEqual(['FRAC-01: micro-concept MCR-9901 is both primary and secondary', 'FRAC-01: a secondary micro-concept is listed twice']);
    expect(mathProblems({ ...q('FRAC-03'), sample: true })).toEqual(['FRAC-03: "sample" needs micro_concepts (it is a sample of its primary micro-concept)']);
  });
  it('route B still refuses a Math question whose originality was not checked on the Mac', () => {
    expect(packProblems(fx((qs) => { qs[2]!.originality = 'not_checked'; }))).toEqual(['route B checks originality on the Mac before writing; not checked: FRAC-03']);
  });
});

describe('Math packs: fingerprint and derived values (shared/math-pack.ts)', () => {
  it('the version fingerprint is the chapter structure fingerprint of the stored rows; wording does not change it, numbers and topic do', () => {
    const a = q('FRAC-05');
    expect(mathStructureHash(a)).toBe(structureHash(mathQuestion(a), 'MT0332'));
    expect(mathStructureHash({ ...a, text: '1/3 = ?/9. What number goes in the box?' })).toBe(mathStructureHash(a));
    expect(mathStructureHash({ ...a, correct: '4' })).not.toBe(mathStructureHash(a));
    expect(mathStructureHash(a, 'MT0330')).not.toBe(mathStructureHash(a));
    // a brief counts as a figure description (cms_gen_set_briefs writes its text later); trailing spaces are trimmed as SQL btrim does
    expect(mathBundle(q('FRAC-01')).version.figure_description).toMatch(/^Shown: A bar cut/);
    expect(mathStructureHash({ ...a, solution_1: `${a.solution_1}  ` })).toBe(mathStructureHash(a));
  });
  it('derived values are derive() of that question, tier against the Level', () => {
    const a = q('FRAC-05');
    expect(mathDerived(a, cfg, () => 4)).toEqual(derive(mathQuestion(a), 4, () => 4, cfg));
    expect(mathDerived(a, cfg, () => 4)).toMatchObject({ tier: 'Achiever', multistep_band: 2, load: 2, trap_level: 1, difficulty_points: 2, is_isolating: true, style: 'one-liner' });
    expect(mathDerived({ ...a, strategy: 0, level: 3 }, cfg, () => 4).tier).toBe('Super Achiever');   // a concept above the Level
    expect(mathDerived(q('FRAC-01'), cfg, () => 4).trap_level).toBe(2);
  });
  it('dbItem: the figure as its R2 key, the structure fingerprint for its topic and the derived values; the pack hash is separate', () => {
    const p = fx((qs) => { qs[0]!.figure = { file: 'f.png', sha256: 'c'.repeat(64) }; });
    const a = p.questions[0] as MathPackQuestion;
    const it = dbItem(p, a, 'GR0999', { cfg, conceptClass: new Map([['G4-FRC-C1', 4]]) });
    expect(it).toMatchObject({ figure: { key: 'figures/GR0999-FRAC-01.png', sha256: 'c'.repeat(64) }, structure_topic: 'MT0332', derived: { tier: 'School', trap_level: 2 } });
    expect(it.structure_hash).toBe(mathStructureHash({ ...a, figure: { key: 'figures/GR0999-FRAC-01.png', sha256: 'c'.repeat(64) } }));
    expect(it.structure_hash).not.toBe(contentHash(a));
    expect(() => dbItem(p, a, 'GR0999')).toThrow(/needs the derived-value settings/);
  });
});
