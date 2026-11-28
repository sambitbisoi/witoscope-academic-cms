// English E2: Grammar concept rows → import payloads (pure).
import { describe, expect, it } from 'vitest';
import { buildPayloads, parseOtherForms, splitItems, type SheetConcept } from '../scripts/lib/grammar-concepts.ts';

const row = (id: string, extra: Partial<SheetConcept> = {}): SheetConcept => ({ row: 2, id, topic: id.slice(0, id.lastIndexOf('-')), topicName: 't', name: 'A concept', rule: 'Our rule.',
  examples: 'ex', first: '3', classes: '3, 4', frequency: 'Common', exception: 'N', regional: '', misconceptions: 'One belief', secondary: '', source: 'IXL G3 A.1', review: 'Proposed',
  check: '', notes: '', ...extra });

describe('parseOtherForms (column K)', () => {
  it('reads the forms after "US:", leaves out forms the UK/India side shares, suffixes and descriptions', () => {
    expect(parseOtherForms('UK/India: colour, centre, travelled, programme; US: color, center, traveled, program')).toEqual({ forms: ['color', 'center', 'traveled', 'program'], parsed: true });
    expect(parseOtherForms('UK/India: get – got – got; US: got – gotten. UK/India: learnt, spelt; US: -ed (both accepted in UK)')).toEqual({ forms: ['gotten'], parsed: true });
    expect(parseOtherForms('UK/India: trousers, spectacles. US: pants, eyeglasses/glasses.').forms).toEqual(['pants', 'eyeglasses', 'glasses']);
    expect(parseOtherForms('UK/India: singular or plural verb (The team is / are). US: singular only (The team is).')).toEqual({ forms: [], parsed: false });
    expect(parseOtherForms('UK: Mr, Mrs, Dr (no full stop); India: both seen; US: Mr., Mrs., Dr.').forms).toEqual(['mr.', 'mrs.', 'dr.']);
    expect(parseOtherForms('UK/India: -ise (organise, realise); US: -ize. Both accepted in UK.').forms).toEqual(['organize', 'realize']);
    expect(parseOtherForms('UK: at the weekend; US: on the weekend. US often drops on (see you Monday). Dates: UK/India 15 August, US August 15.').forms).toEqual(['on the weekend']);
    expect(parseOtherForms('US: meow. Answer key: mew').forms).toEqual(['meow']);
    expect(parseOtherForms('Avoid subway (UK/India: underpass; US: underground railway)').forms).toEqual(['underground railway']);
    expect(parseOtherForms('UK prefers further; US uses farther for distance')).toEqual({ forms: [], parsed: false });
    expect(parseOtherForms('Older English calls ships "she"')).toEqual({ forms: [], parsed: true });
  });
});

describe('buildPayloads', () => {
  const regional = new Map([['GT0167-C01', { rule: 'teach_uk_never_us_wrong' as const, list: 'K' }], ['GT0018-C02', { rule: 'accept_both' as const, list: 'Q' }]]);
  it('maps NEW-xx IDs (old ID kept as an alias), splits two misconceptions, takes the regional rule from the review', () => {
    const b = buildPayloads([
      row('NEW-06-C02', { topic: 'NEW-06', misconceptions: 'Belief one; belief two', secondary: 'GT0049, NEW-01', notes: 'never test that with a single right answer' }),
      row('GT0167-C01', { regional: 'UK/India: colour; US: color' }),
      row('GT0018-C02', { notes: 'England calls it a subordinate clause; India uses both terms' }),
    ], new Map([['NEW-06', 'GT0191'], ['NEW-06-C02', 'GT0191-C02'], ['NEW-01', 'GT0186']]), regional);
    expect(b.problems).toEqual([]);
    const [a, c, d] = b.payloads;
    expect(a).toMatchObject({ concept_id: 'GT0191-C02', topic_id: 'GT0191', aliases: ['NEW-06-C02'], misconceptions: ['Belief one', 'belief two'], secondary_topic_ids: ['GT0049', 'GT0186'],
      regional_flag: false, regional_item_rule: null, notes: 'never test that with a single right answer', class: 3, classes: [3, 4] });
    expect(c).toMatchObject({ regional_flag: true, regional_item_rule: 'teach_uk_never_us_wrong', regional_other_forms: ['color'], regional_note: 'UK/India: colour; US: color' });
    expect(d).toMatchObject({ regional_flag: true, regional_item_rule: 'accept_both', regional_note: 'England calls it a subordinate clause; India uses both terms' });
    expect(b.twoItem).toEqual([{ concept_id: 'GT0191-C02', items: 2 }]);
    expect(b.regionalFromNotes).toEqual(['GT0018-C02']);
    expect(a!.content_hash).toMatch(/^[0-9a-f]{64}$/);
  });
  it('refuses bad rows and unreviewed regional notes', () => {
    const b = buildPayloads([row('GT0001-C01', { first: '5' }), row('GT0002-C01', { regional: 'US: x' }), row('BAD'), row('GT0003-C01', { misconceptions: '' })], new Map(), new Map());
    expect(b.problems).toEqual([
      'row 2: GT0001-C01 is first taught in 5, which is not one of its classes 3, 4',
      'row 2: GT0002-C01 has column K filled but is not flagged in the regional review',
      'row 2: concept ID "BAD" is not GTxxxx-Cnn / NEW-xx-Cnn',
      'row 2: GT0003-C01 has no misconception',
    ]);
    expect(splitItems('a; b;  ;c')).toEqual(['a', 'b', 'c']);
  });
});
