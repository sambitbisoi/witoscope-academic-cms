// Micro-concepts build step 3: the file checks of the micro-concept import (no database). Synthetic rows, our own words.
import { describe, expect, it } from 'vitest';
import { distribution, parseInputs, PILOT_EXPECT } from '../scripts/lib/micro-concepts.ts';

const H = { micro: 'local_ref,concept_id,concept_name,name,statement,type,failure_description,origin,status,notes',
  links: 'cms_id,local_ref,role,confidence,source,is_sample,note', catalogue: 'misconception_id,local_ref,questions,kind,other_micro_concepts' };
const base = {
  micro: [H.micro,
    'X01.0,G3-FRC-C1,Halves,Plain case,"Split into two equal parts, then name one.",base_skill,No trap.,Added: base skill,proposed,',
    'X01.1,G3-FRC-C1,Halves,Unequal halves,Check that both parts are the same size.,misconception,Calls any split a half.,test,proposed,',
    'X02.0,G3-FRC-C2,Quarters,Plain case,Split into four equal parts.,base_skill,No trap.,Added: base skill,proposed,'].join('\n'),
  links: [H.links, 'MQ000001,X01.1,primary,high,ai,false,', 'MQ000001,X01.0,secondary,medium,ai,false,', 'MQ000002,X02.0,primary,,manual,true,"a, note"'].join('\n'),
  catalogue: [H.catalogue, 'G3-M-FRC1,X01.1,2,dominant,X01.0:1; X02.0:1'].join('\n'),
};
const p = (o: Partial<typeof base> = {}) => parseInputs({ ...base, ...o }, null);

describe('micro-concept import: file checks', () => {
  it('reads the three files; catalogue "other" refs become links', () => {
    const r = p();
    expect(r.stops).toEqual([]);
    expect(r.columns.catalogue).toEqual(['misconception_id', 'local_ref', 'questions', 'kind', 'other_micro_concepts']);
    expect(r.catLinks.map((c) => [c.local_ref, c.kind])).toEqual([['X01.1', 'dominant'], ['X01.0', 'other'], ['X02.0', 'other']]);
    expect(r.links[2]).toMatchObject({ confidence: null, source: 'manual', is_sample: true, note: 'a, note' });
    expect(r.micro[0]!.notes).toBeNull();
    expect(distribution(r)).toMatchObject({ min: 1, max: 1, zero: [], zeroPrimary: [{ local_ref: 'X01.0', type: 'base_skill' }] });
  });
  it('stops on a missing column, an empty statement, a duplicate local_ref and an unknown type', () => {
    expect(p({ catalogue: 'misconception_id,local_ref\nG3-M-FRC1,X01.1' }).stops.join()).toMatch(/missing column\(s\) questions, kind, other_micro_concepts/);
    expect(p({ micro: base.micro.replace('Check that both parts are the same size.', '') }).stops.join()).toMatch(/\(X01\.1\): empty statement/);
    expect(p({ micro: base.micro + '\nX01.1,G3-FRC-C1,Halves,Again,Say it.,slip,,,proposed,' }).stops.join()).toMatch(/X01\.1 appears twice/);
    expect(p({ micro: base.micro.replace(',misconception,', ',trap,') }).stops.join()).toMatch(/type "trap"/);
  });
  it('stops when a concept has no base skill or two', () => {
    expect(p({ micro: base.micro.replace('X02.0,G3-FRC-C2,Quarters,Plain case,Split into four equal parts.,base_skill', 'X02.0,G3-FRC-C2,Quarters,Plain case,Split into four equal parts.,slip') }).stops.join())
      .toMatch(/G3-FRC-C2 has 0 base_skill/);
    expect(p({ micro: base.micro.replace(',misconception,', ',base_skill,') }).stops.join()).toMatch(/G3-FRC-C1 has 2 base_skill/);
  });
  it('stops on a question without a primary, a second primary, an unknown local_ref, a concept named two ways', () => {
    expect(p({ links: [H.links, 'MQ000001,X01.1,secondary,high,ai,false,'].join('\n') }).stops.join()).toMatch(/MQ000001 has 0 primary/);
    expect(p({ links: base.links + '\nMQ000002,X01.1,primary,high,ai,false,' }).stops.join()).toMatch(/MQ000002 has 2 primary/);
    expect(p({ links: base.links + '\nMQ000003,X09.9,primary,high,ai,false,' }).stops.join()).toMatch(/X09\.9 is not in micro_concepts\.csv/);
    expect(p({ micro: base.micro.replace('X01.1,G3-FRC-C1,Halves', 'X01.1,G3-FRC-C1,Halfs') }).stops.join()).toMatch(/named "Halfs" here and "Halves" above/);
  });
  it('stops when the counts differ from the pilot expectations', () => {
    const r = parseInputs(base, PILOT_EXPECT);
    expect(r.stops.join('\n')).toMatch(/count micro: 3 in the files, 201 expected/);
  });
});
