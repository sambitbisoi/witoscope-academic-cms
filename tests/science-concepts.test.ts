// Science concept import (0085): file checks of scripts/lib/science-concepts.ts and the builder scripts/lib/science-concepts-build.ts.
// Synthetic rows in our own words; no database.
import { describe, expect, it } from 'vitest';
import { build, HEAD, type Rec, toCsv } from '../scripts/lib/science-concepts-build.ts';
import { mapToCsv, parseInputs, parseMap } from '../scripts/lib/science-concepts.ts';

const csv = (h: string[], rows: string[][]) => toCsv(h, rows);
const ROW = (o: Partial<Record<string, string>> = {}) => HEAD.rows.map((k) => o[k] ?? ({ row_id: 'C2-DWE-101', proposed_id: 'NEW-1', topic_key: 'NEWC-A', row_class: '2', type: 'Fact',
  chapter_role: 'Core', content: 'Wind can turn a paper windmill.', picture_question: 'false', question_use: 'OK', confidence: 'high', core: 'true' } as Record<string, string>)[k] ?? '');
function files(o: { rows?: string[][]; topics?: string[][]; chapters?: string[][] } = {}) {
  return {
    chapters: csv(HEAD.chapters, o.chapters ?? [['NEWCH-X', 'Travel and Messages', 'science-ENV']]),
    topics: csv(HEAD.topics, o.topics ?? [['NEWC-A', 'NEWC-A;NEWC-B', '', 'Ways we send messages', 'NEWCH-X', '2', '2;3', ''], ['ST0044', 'ST0044', 'ST0044', '', '', '', '1', '']]),
    rows: csv(HEAD.rows, o.rows ?? [ROW(), ROW({ row_id: 'C3-05-201', proposed_id: 'NEW-2', row_class: '3' }), ROW({ row_id: 'C1-DWA-050', proposed_id: 'NEW-3', topic_key: 'ST0044', row_class: '1' })]),
  };
}

describe('parseInputs', () => {
  it('accepts good files', () => {
    const r = parseInputs(files(), { chapters: 1, new_topics: 1, rows: 3 });
    expect(r.stops).toEqual([]);
    expect(r.topics[0]!.classes).toEqual([2, 3]);
    expect(r.rows[0]!.picture_question).toBe(false);
    expect(r.rows[0]!.core).toBe(true);
    expect(parseInputs(files({ rows: [ROW({ core: '' }), ROW({ row_id: 'C3-05-201', proposed_id: 'NEW-2', row_class: '3', core: 'false' }), ROW({ row_id: 'C1-DWA-050', proposed_id: 'NEW-3', topic_key: 'ST0044', row_class: '1', core: 'yes' })] })).stops.join()).toMatch(/core "yes"/);
  });
  it('stops on a bad or clashing row ID, a class that does not match the ID, unknown topic and bad values', () => {
    const r = parseInputs(files({ rows: [ROW({ row_id: 'NEW-C1-ANI-01' }), ROW({ row_id: 'C3-05-201', proposed_id: 'NEW-2' }), ROW({ row_id: 'C3-05-201', proposed_id: 'NEW-3', row_class: '3' }),
      ROW({ row_id: 'C2-DWE-102', proposed_id: 'NEW-4', topic_key: 'NOPE' }), ROW({ row_id: 'C2-DWE-103', proposed_id: 'NEW-5', chapter_role: 'Stretch', type: 'Safety' }),
      ROW({ row_id: 'C2-DWE-104', proposed_id: 'NEW-6', misconceptions: 'Wind is air.' })] }));
    const t = r.stops.join('\n');
    expect(t).toMatch(/row_id "NEW-C1-ANI-01" is not C<class>-<code>-<nnn>/);
    expect(t).toMatch(/row_class 2 does not match the ID's class C3/);
    expect(t).toMatch(/row_id C3-05-201 appears twice/);
    expect(t).toMatch(/topic_key "NOPE"/);
    expect(t).toMatch(/chapter_role "Stretch"/);
    expect(t).toMatch(/type "Safety"/);
    expect(t).toMatch(/misconceptions are not imported/);
    expect(t).toMatch(/ST0044 has no rows/);
  });
  it('stops when a row class is not one of its new topic\'s classes, a topic has no home class, or a chapter has no topic', () => {
    const r = parseInputs(files({ topics: [['NEWC-A', 'NEWC-A', '', 'Ways we send messages', 'NEWCH-X', '2', '2', ''], ['NEWC-C', 'NEWC-C', '', 'Other', 'SC16', '4', '3', ''], ['ST0044', 'ST0044', 'ST0044', '', '', '', '1', '']],
      rows: [ROW(), ROW({ row_id: 'C3-05-201', proposed_id: 'NEW-2', row_class: '3' }), ROW({ row_id: 'C1-DWA-050', proposed_id: 'NEW-3', topic_key: 'ST0044', row_class: '1' }), ROW({ row_id: 'C3-05-202', proposed_id: 'NEW-4', topic_key: 'NEWC-C', row_class: '3' })] }));
    const t = r.stops.join('\n');
    expect(t).toMatch(/row class 3 is not in NEWC-A's classes/);
    expect(t).toMatch(/classes must include the home class 4/);
    const r2 = parseInputs(files({ chapters: [['NEWCH-X', 'Travel and Messages', 'science-ENV'], ['NEWCH-Y', 'Empty', 'science-HUM']] }));
    expect(r2.stops.join('\n')).toMatch(/chapter NEWCH-Y has no topic/);
  });
  it('stops on a count that differs from --expect', () => {
    expect(parseInputs(files(), { rows: 245 }).stops.join()).toMatch(/count rows: 3 in the files, 245 expected/);
  });
  it('the frozen map round-trips and refuses a NEWC id as a topic ID', () => {
    const m = [{ kind: 'chapter' as const, key: 'NEWCH-X', id: 'SC59', name: 'Travel, and "Messages"', local_ids: '', chapter: 'science-ENV' },
      { kind: 'topic' as const, key: 'NEWC-A', id: 'ST0352', name: 'Ways we send messages', local_ids: 'NEWC-A;NEWC-B', chapter: 'SC59' }];
    expect(parseMap(mapToCsv(m))).toEqual({ map: m, stops: [] });
    expect(parseMap(mapToCsv([{ ...m[1]!, id: 'NEWC-C1-01' }])).stops.join()).toMatch(/is not ST####/);
  });
});

// ---------------------------------------------------------------- builder
const content = (id: string, o: Rec = {}): Rec => ({ 'Row ID': id, 'Row class': id[1]!, Type: 'Fact', 'Chapter role': 'Extension', Content: `Text of ${id}.`, Source: 'Claude-added',
  'Question use': 'OK', Confidence: 'high', 'Picture question possible (Y/N)': 'N', Notes: `Claude-added: approved proposed micro-concept`, ...o });
const micro = (pid: string, concept: string, rid: string, o: Rec = {}): Rec => ({ Status: 'Proposed - not in CMS yet', 'Micro-concept id': pid, 'Concept id': concept,
  'Micro-concept': `Text of ${rid}.`, Type: 'Fact', Level: 'Core', Class: rid[1]!, ...o });
function input(o: Partial<Parameters<typeof build>[0]> = {}): Parameters<typeof build>[0] {
  return {
    idMap: [{ 'Proposed id': 'NEW-1', 'New row id': 'C2-DTR-012', 'Proposed concept': 'NEWC-C2-02' }, { 'Proposed id': 'NEW-2', 'New row id': 'C3-05-070', 'Proposed concept': 'NEWC-C3-05' },
      { 'Proposed id': 'NEW-3', 'New row id': 'C1-DWA-010', 'Proposed concept': 'NEWC-C1-07' }, { 'Proposed id': 'NEW-4', 'New row id': 'C2-DWE-020', 'Proposed concept': 'ST0044' }],
    concepts: [{ 'Concept id': 'NEWC-C2-02', 'Concept name': 'Ways we send messages', Class: 2, 'Course chapter id': 'S2-08', 'Course chapter': 'Transport and Communication' },
      { 'Concept id': 'NEWC-C3-05', 'Concept name': 'Ways we send messages', Class: 3, 'Course chapter id': 'S3-05', 'Course chapter': 'Transport, Communication and Safety Rules' },
      { 'Concept id': 'NEWC-C1-07', 'Concept name': 'Air around us', Class: 1, 'Course chapter id': 'S1-06', 'Course chapter': 'Air and Water' }],
    micro: [micro('NEW-1', 'NEWC-C2-02', 'C2-DTR-012'), micro('NEW-2', 'NEWC-C3-05', 'C3-05-070', { Level: 'Stretch' }), micro('NEW-3', 'NEWC-C1-07', 'C1-DWA-010'), micro('NEW-4', 'ST0044', 'C2-DWE-020'),
      { Status: 'Existing', 'Micro-concept id': 'C2-DWE-001' }],
    content: [{ file: 'a.xlsx', row: content('C2-DTR-012') }, { file: 'a.xlsx', row: content('C3-05-070') }, { file: 'b.xlsx', row: content('C3-05-070') },
      { file: 'b.xlsx', row: content('C1-DWA-010', { 'Picture question possible (Y/N)': 'Y' }) }, { file: 'c.xlsx', row: content('C2-DWE-020') }],
    placement: [{ local_id: 'NEWC-C2-02', topic_key: 'NEWC-C2-02', chapter_ref: 'NEWCH-TC', existing_topic_id: '' }, { local_id: 'NEWC-C3-05', topic_key: 'NEWC-C2-02', chapter_ref: 'NEWCH-TC', existing_topic_id: '' },
      { local_id: 'NEWC-C1-07', topic_key: 'ST0044', chapter_ref: '', existing_topic_id: 'ST0044' }],
    newChapters: [{ chapter_ref: 'NEWCH-TC', name: 'Transport and Communication', strand_id: 'science-ENV' }],
    ...o,
  };
}

describe('build', () => {
  it('merges two concepts into one topic (classes 2 and 3), merges a concept into an existing topic, keeps row IDs as given', () => {
    const r = build(input());
    expect(r.stops).toEqual([]);
    const merged = r.topics.find((t) => t[0] === 'NEWC-C2-02')!;
    expect(merged.slice(0, 7)).toEqual(['NEWC-C2-02', 'NEWC-C2-02;NEWC-C3-05', '', 'Ways we send messages', 'NEWCH-TC', '2', '2;3']);
    expect(r.topics.find((t) => t[0] === 'ST0044')!.slice(0, 3)).toEqual(['ST0044', 'ST0044;NEWC-C1-07', 'ST0044']);
    expect(r.topics.find((t) => t[0] === 'ST0044')![6]).toBe('1;2');
    expect(r.topics).toHaveLength(2);
    expect(r.rows.map((x) => [x[0], x[1], x[2], x[5], x[9], x[15]])).toEqual([['C2-DTR-012', 'NEW-1', 'NEWC-C2-02', 'Extension', 'false', 'true'], ['C3-05-070', 'NEW-2', 'NEWC-C2-02', 'Extension', 'false', 'false'],
      ['C1-DWA-010', 'NEW-3', 'ST0044', 'Extension', 'true', 'true'], ['C2-DWE-020', 'NEW-4', 'ST0044', 'Extension', 'false', 'true']]);
    expect(r.summary).toMatchObject({ chapter_role_extension: 4, core_true: 3, core_false: 1 });
  });
  it('keeps chapter_role from the chapter files and sets core only from Core / Stretch', () => {
    const bad = input({ micro: [micro('NEW-1', 'NEWC-C2-02', 'C2-DTR-012', { Level: 'Hard' }), ...input().micro.slice(1)] });
    expect(build(bad).stops.join()).toMatch(/Level "Hard" is neither Core nor Stretch/);
  });
  it('stops when the workbook text differs from the chapter file, a row is missing, or one row differs between two files', () => {
    const r = build(input({ micro: [micro('NEW-1', 'NEWC-C2-02', 'C2-DTR-012', { 'Micro-concept': 'Other words.' }), ...input().micro.slice(1)],
      content: [...input().content.filter((c) => c.row['Row ID'] !== 'C2-DWE-020'), { file: 'z.xlsx', row: content('C3-05-070', { Content: 'Changed.' }) }] }));
    const t = r.stops.join('\n');
    expect(t).toMatch(/NEW-1 \(C2-DTR-012\): the workbook's text differs/);
    expect(t).toMatch(/row C2-DWE-020 is in no chapter file/);
    expect(t).toMatch(/C3-05-070 differs between a.xlsx and z.xlsx/);
  });
  it('stops on a concept without placement and on a chapter that is neither SCnn nor new', () => {
    const r = build(input({ placement: [{ local_id: 'NEWC-C2-02', topic_key: 'NEWC-C2-02', chapter_ref: 'NEWCH-ZZ', existing_topic_id: '' }, input().placement[2]!] }));
    const t = r.stops.join('\n');
    expect(t).toMatch(/concept NEWC-C3-05 is not in placement.csv/);
    expect(t).toMatch(/chapter_ref "NEWCH-ZZ" is neither/);
  });
});
