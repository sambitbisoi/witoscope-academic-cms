// Q47: twin groups and extras from the English session's notes and table (scripts/lib/english-twins.ts), the pack's twin step
// (twinItems) and the Questions tab filter (englishLogic). No database.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { parseGroupsTable, parseTwinNote, resolveTwins, type TwinRow } from '../scripts/lib/english-twins.ts';
import { contentHash, twinItems, type EnglishPackQuestion, type Planned } from '../scripts/lib/gen-pack.ts';
import { byTwinGroup, englishFilter, NO_ENGLISH_FILTER, twinSizes } from '../web/src/englishLogic.ts';

describe('notes and the twin-group table', () => {
  it('reads twin group, extra sibling and clone key from a note', () => {
    expect(parseTwinNote('Gemini wrote · Tags fixed. · extra (sibling PILOT02-C6-006) · twin group TG-PILOT02-C6-09 · clone key GT0085-C02|L4|IT1'))
      .toEqual({ twin: 'TG-PILOT02-C6-09', extraOf: 'PILOT02-C6-006', cloneKey: 'GT0085-C02|L4|IT1' });
    expect(parseTwinNote('Everything right.')).toEqual({ twin: null, extraOf: null, cloneKey: null });
    expect(parseTwinNote(null).twin).toBeNull();
  });
  it('reads the draft table (question ID before its local_id in brackets)', () => {
    const t = parseGroupsTable('| Twin group | Members |\n|---|---|\n| TG-PILOT02-C6-01 | GQ000029 (GQ000029), GQ000177 (PILOT02-C6-031) |\n| TG-PILOT02-C6-03 | GQ000155 (PILOT02-C6-009), GQ000158 (x), GQ000222 (y) |\n');
    expect(Object.fromEntries(t)).toEqual({ GQ000029: 'TG-PILOT02-C6-01', GQ000177: 'TG-PILOT02-C6-01', GQ000155: 'TG-PILOT02-C6-03', GQ000158: 'TG-PILOT02-C6-03', GQ000222: 'TG-PILOT02-C6-03' });
  });
  it('the real draft (on the Mac): 21 groups', () => {
    const f = `${homedir()}/WitoScope/ContentResearch/English/Generation/runs/EXTRAS02-C6/CMS-QUEUE-english-twin-clone.md`;
    if (!existsSync(f)) return;
    const t = parseGroupsTable(readFileSync(f, 'utf8'));
    expect(new Set(t.values()).size).toBe(21);
    expect(t.get('GQ000029')).toBe('TG-PILOT02-C6-01');
  });
});

describe('back-fill resolution', () => {
  const row = (id: string, o: Partial<TwinRow> = {}): TwinRow => ({ question_id: id, twin_group_id: null, is_extra: false, author_notes: null, clone_key: null, run_code: 'GR0143', local_id: id.toLowerCase(), ...o });
  it('notes + table; an extra with no group takes its sibling\'s; table-only members (no note) join', () => {
    const rows = [row('GQ1', { author_notes: 'twin group TG-A', local_id: 'p-1' }), row('GQ2', { author_notes: 'extra (sibling p-1)', run_code: 'GR0144' }),
      row('GQ3', { run_code: 'GR0141' }), row('GQ4')];
    const r = resolveTwins(rows, new Map([['GQ3', 'TG-A']]));
    expect(r.items).toEqual([{ question_id: 'GQ1', twin_group_id: 'TG-A', is_extra: false }, { question_id: 'GQ2', twin_group_id: 'TG-A', is_extra: true }, { question_id: 'GQ3', twin_group_id: 'TG-A', is_extra: false }]);
    expect(r.perRun).toEqual({ GR0143: { members: 1, extras: 0 }, GR0144: { members: 1, extras: 1 }, GR0141: { members: 1, extras: 0 } });
    expect(r.conflicts).toEqual([]);
  });
  it('conflicts are left out: two groups, an orphan extra, already in another group, a table ID that is not a question', () => {
    const rows = [row('GQ1', { author_notes: 'twin group TG-A' }), row('GQ2', { author_notes: 'extra (sibling nobody)' }), row('GQ3', { twin_group_id: 'TG-OLD', author_notes: 'twin group TG-B' })];
    const r = resolveTwins(rows, new Map([['GQ1', 'TG-Z'], ['GQ9', 'TG-A']]));
    expect(r.items).toEqual([]);
    expect(r.conflicts).toEqual(['GQ1: named by two twin groups (TG-A in its notes, TG-Z in the table)', 'GQ2: an extra (sibling nobody) with no twin group, and its sibling\'s group is unknown',
      'GQ3: already in TG-OLD; the notes / table say TG-B', 'GQ9: in the table (TG-A), but not a current English question']);
  });
  it('--runs limits whose notes are read; clone keys in the notes that differ from the CMS are listed', () => {
    const rows = [row('GQ1', { author_notes: 'twin group TG-A · clone key GT1|L3|IT1', clone_key: 'GT1|L4|IT1', run_code: 'GR0145' }), row('GQ2', { author_notes: 'twin group TG-B' })];
    const r = resolveTwins(rows, new Map(), ['GR0143']);
    expect(r.items.map((x) => x.question_id)).toEqual(['GQ2']);
    expect(resolveTwins(rows, new Map()).cloneKeyDiffers).toEqual(['GQ1: notes GT1|L3|IT1, CMS GT1|L4|IT1']);
  });
});

describe('pack: twin step', () => {
  const q = (lid: string, o: Partial<EnglishPackQuestion> = {}) => ({ local_id: lid, subject: 'grammar', concepts: [{ concept_id: 'GT1-C01', involvement: 1 }], question_level: 2, item_type: 'IT1', ...o }) as EnglishPackQuestion;
  const planned = (qs: EnglishPackQuestion[]): Planned[] => qs.map((x) => ({ q: x, hash: 'h', drop: null }));
  it('twin fields are not part of the content hash', () => {
    expect(contentHash(q('a', { twin_group: 'TG-1', extra_of: 'b', clone_key: 'k' }))).toBe(contentHash(q('a')));
  });
  it('an extra takes the kept sibling\'s group, else TG-<run>-<sibling>, and the kept sibling joins; not imported = left out', () => {
    const t = twinItems(planned([q('a', { twin_group: 'TG-1' }), q('a2', { extra_of: 'a' }), q('b'), q('b2', { extra_of: 'b', clone_key: 'GT1-C01|L3|IT1' }), q('c', { twin_group: 'TG-9' })]),
      [{ local_id: 'a', status: 'imported', question_id: 'GQ1' }, { local_id: 'a2', status: 'unchanged', question_id: 'GQ2' }, { local_id: 'b', status: 'imported', question_id: 'GQ3' },
       { local_id: 'b2', status: 'imported', question_id: 'GQ4' }, { local_id: 'c', status: 'held' }], 'RUN1');
    expect(t.items).toEqual([{ question_id: 'GQ1', twin_group_id: 'TG-1', is_extra: false }, { question_id: 'GQ2', twin_group_id: 'TG-1', is_extra: true },
      { question_id: 'GQ4', twin_group_id: 'TG-RUN1-b', is_extra: true }, { question_id: 'GQ3', twin_group_id: 'TG-RUN1-b', is_extra: false }]);
    expect(t.cloneKeyDiffers).toEqual(['b2']);
  });
});

describe('Questions tab: twins filter and grouping', () => {
  const r = (id: string, tg: string | null, extra = false) => ({ question_id: id, twin_group_id: tg, is_extra: extra, item_type_id: 'IT1', question_level: 1, tier: 'School', status: 'in_review',
    retired_at: null, run_code: null, flagged: false, warnings: [], concepts: [] });
  const rows = [r('GQ5', 'TG-2', true), r('GQ1', null), r('GQ4', 'TG-2'), r('GQ2', 'TG-1'), r('GQ3', 'TG-1', true)];
  it('filters: in a group, extras, none, one group', () => {
    const ids = (t: string) => englishFilter(rows, { ...NO_ENGLISH_FILTER, twins: t }).map((x) => x.question_id);
    expect(ids('grouped')).toEqual(['GQ5', 'GQ4', 'GQ2', 'GQ3']);
    expect(ids('extras')).toEqual(['GQ5', 'GQ3']);
    expect(ids('single')).toEqual(['GQ1']);
    expect(ids('TG-1')).toEqual(['GQ2', 'GQ3']);
    expect(ids('all')).toHaveLength(5);
  });
  it('twins sit together, the kept one before its extras; sizes per group', () => {
    expect(byTwinGroup(rows).map((x) => x.question_id)).toEqual(['GQ2', 'GQ3', 'GQ4', 'GQ5', 'GQ1']);
    expect(Object.fromEntries(twinSizes(rows))).toEqual({ 'TG-1': 2, 'TG-2': 2 });
  });
});
