// English E1: the Q41 sync planner (pure).
import { describe, expect, it } from 'vitest';
import { orderKey, planSync, type DbState, type DbTopic, type SheetChapter, type SheetTopic } from '../scripts/lib/grammar-sync.ts';

const T = (id: string, ch: string, cls: number, links: number[], name = id): DbTopic => ({ topic_id: id, chapter_id: ch, class: cls, name, status: 'active', topic_kind: 'normal',
  links: links.map((c) => ({ class: c, source: 'NCERT', evidence: null })) });
const S = (row: number, id: string, ch: string, home: number, ticks: number[], name = id): SheetTopic => ({ row, chapter_id: ch, chapter: '', sheet_id: id, name, home, ticks,
  ixl: '', ncert: '', dav: '', sub_skills: '', notes: '', strand: '' });
const db = (topics: DbTopic[], order: Record<string, string[]> = {}, reserved: [number, number][] = [[186, 194]]): DbState => ({
  topics: new Map(topics.map((t) => [t.topic_id, t])), chapters: new Set(['GC01', 'GC02']), order: new Map(Object.entries(order)), reservedGT: reserved });

describe('planSync', () => {
  const base = [T('GT0001', 'GC01', 1, [1, 2]), T('GT0002', 'GC01', 1, [1]), T('GT0003', 'GC01', 2, [2])];
  it('nothing to do when the sheet equals the CMS', () => {
    const p = planSync([S(2, 'GT0001', 'GC01', 1, [1, 2]), S(3, 'GT0002', 'GC01', 1, [1]), S(4, 'GT0003', 'GC01', 2, [2])], db(base), new Map(), 3);
    expect(p.problems).toEqual([]); expect(p.counts).toMatchObject({ unchanged: 3, created: 0, order_lists: 0 });
  });
  it('rename, home class (placed after its sheet neighbour in the new home class), class links; a removed tick removes that link only', () => {
    const p = planSync([S(2, 'GT0001', 'GC01', 1, [1, 2], 'New name'), S(3, 'GT0003', 'GC01', 1, [1, 2]), S(4, 'GT0002', 'GC01', 1, [1])],
      db(base, { [orderKey(1, 'GC01')]: ['GT0001', 'GT0002'], [orderKey(2, 'GC01')]: ['GT0003'] }), new Map(), 3);
    expect(p.problems).toEqual([]);
    expect(p.topics.find((x) => x.topic_id === 'GT0001')!.changes).toEqual(['rename "GT0001" → "New name"']);
    expect(p.topics.find((x) => x.topic_id === 'GT0003')!.changes).toEqual(['home class 2 → 1', 'classes 2 → 1,2']);
    expect(p.order).toEqual([{ class: 1, chapter_id: 'GC01', before: ['GT0001', 'GT0002'], after: ['GT0001', 'GT0003', 'GT0002'], placed: ['GT0003'] }]);
    const q = planSync([S(2, 'GT0001', 'GC01', 1, [1]), S(3, 'GT0002', 'GC01', 1, [1]), S(4, 'GT0003', 'GC01', 2, [2])], db(base), new Map(), 3);
    expect((q.topics[0]!.fields.classes as { class: number; source: string }[])).toEqual([{ class: 1, source: 'NCERT', evidence: null }]);   // kept with its evidence
  });
  it('a NEW topic needs a mapped, reserved ID; it goes first if nothing above it in its chapter is in the list', () => {
    const sheet = [S(2, 'NEW-01', 'GC01', 1, [1]), S(3, 'GT0001', 'GC01', 1, [1, 2]), S(4, 'GT0002', 'GC01', 1, [1]), S(5, 'GT0003', 'GC01', 2, [2])];
    expect(planSync(sheet, db(base), new Map(), 4).problems).toEqual(['row 2: NEW-01 has no GT ID in the mapping file']);
    expect(planSync(sheet, db(base, {}, []), new Map([['NEW-01', 'GT0186']]), 4).problems[0]).toMatch(/not in an open GT reservation/);
    const p = planSync(sheet, db(base, { [orderKey(1, 'GC01')]: ['GT0001', 'GT0002'] }), new Map([['NEW-01', 'GT0186']]), 4);
    expect(p.problems).toEqual([]);
    expect(p.order[0]!.after).toEqual(['GT0186', 'GT0001', 'GT0002']);
    expect(p.topics[0]!.fields).toMatchObject({ topic_id: 'GT0186', chapter_id: 'GC01', class: 1, classes: [{ class: 1, source: 'Grammar sheet r31' }] });
  });
  it('refuses: a wrong count, an unknown chapter, a home class not ticked, a CMS topic missing from the sheet, a chapter move', () => {
    const p = planSync([S(2, 'GT0001', 'GC09', 1, [2]), S(3, 'GT0002', 'GC02', 1, [1])], db(base), new Map(), 3);
    expect(p.problems).toEqual([
      'the sheet has 2 topics in rows 2–194; expected 3',
      'row 2: chapter GC09 is not a Grammar chapter in the CMS (new chapters are not part of Q41)',
      'row 2: GT0001 is not ticked for its home class 1',
      'row 2: GT0001 is in GC01 in the CMS, GC09 in the sheet (chapter moves are not part of Q41)',
      'row 3: GT0002 is in GC01 in the CMS, GC02 in the sheet (chapter moves are not part of Q41)',
      'GT0003 is active in the CMS but not in the sheet (the sync removes no topic)',
    ]);
  });

  describe('E1b: rows after the re-check line add strands, chapters and topics; rows up to it are re-checked only', () => {
    const e1b = (extra: Partial<DbState> = {}): DbState => ({ ...db(base, { [orderKey(1, 'GC01')]: ['GT0001', 'GT0002'] }, [[195, 197]]),
      chapterStrand: new Map([['GC01', 'grammar-SEN'], ['GC02', 'grammar-SEN']]), strands: new Map([['Sentences', 'grammar-SEN']]),
      strandOrder: new Map([[1, ['grammar-SEN']], [2, ['grammar-SEN']]]), chapterOrder: new Map(), ...extra });
    const old = [S(2, 'GT0001', 'GC01', 1, [1, 2]), S(3, 'GT0002', 'GC01', 1, [1]), S(4, 'GT0003', 'GC01', 2, [2])].map((t) => ({ ...t, strand: 'Sentences' }));
    const R = (row: number, id: string, ch: string, home: number, ticks: number[]) => ({ ...S(row, id, ch, home, ticks), strand: 'Reading' });
    const chs: SheetChapter[] = [{ row: 2, chapter_id: 'GC03', strand: 'Reading', name: 'Reading: A', scope: '' }, { row: 3, chapter_id: 'GC04', strand: 'Reading', name: 'Reading: B', scope: 'b' }];
    const map = new Map([['RD-01', 'GT0195'], ['RD-02', 'GT0196'], ['RD-03', 'GT0197']]);
    const sheet = [...old, R(10, 'RD-01', 'GC03', 1, [1, 2]), R(11, 'RD-02', 'GC04', 2, [2]), R(12, 'RD-03', 'GC03', 1, [1])];
    it('plans the strand (code from NEW_STRAND_CODES), chapters in ID order, topics with reserved IDs, and order at all three levels', () => {
      const p = planSync(sheet, e1b(), map, 6, { revision: 'r31', recheckThroughRow: 4, chapters: chs });
      expect(p.problems).toEqual([]);
      expect(p.strands).toEqual([{ strand_id: 'grammar-RDG', code: 'RDG', name: 'Reading', sort: 2 }]);
      expect(p.chapters.map((c) => [c.chapter_id, c.strand_id, c.scope])).toEqual([['GC03', 'grammar-RDG', null], ['GC04', 'grammar-RDG', 'b']]);
      expect(p.counts).toMatchObject({ created: 3, unchanged: 3, strands_created: 1, chapters_created: 2, recheck_differences: 0 });
      expect(p.outline).toEqual([
        { level: 'strand', class: 1, parent_id: null, before: ['grammar-SEN'], after: ['grammar-SEN', 'grammar-RDG'] },
        { level: 'chapter', class: 1, parent_id: 'grammar-RDG', before: [], after: ['GC03'] },
        { level: 'strand', class: 2, parent_id: null, before: ['grammar-SEN'], after: ['grammar-SEN', 'grammar-RDG'] },
        { level: 'chapter', class: 2, parent_id: 'grammar-RDG', before: [], after: ['GC04'] },
      ]);
      expect(p.order.map((o) => [o.class, o.chapter_id, o.after])).toEqual([[1, 'GC03', ['GT0195', 'GT0197']], [2, 'GC04', ['GT0196']]]);
      expect(p.topics.find((t) => t.topic_id === 'GT0195')!.fields).toMatchObject({ chapter_id: 'GC03', class: 1, classes: [{ class: 1, source: 'Grammar sheet r31' }, { class: 2, source: 'Grammar sheet r31' }] });
    });
    it('a difference in the re-check rows is reported and never planned as a write', () => {
      const s2 = sheet.map((t) => (t.sheet_id === 'GT0002' ? { ...t, name: 'Changed', ticks: [1, 3] } : t));
      const p = planSync(s2, e1b(), map, 6, { recheckThroughRow: 4, chapters: chs });
      expect(p.problems).toEqual([]);
      expect(p.recheck).toEqual([{ row: 3, topic_id: 'GT0002', changes: ['rename "GT0002" → "Changed"', 'classes 1 → 1,3'] }]);
      expect(p.topics.find((t) => t.topic_id === 'GT0002')!.action).toBe('unchanged');
      expect(p.counts).toMatchObject({ renamed: 0, class_links: 0, recheck_differences: 1 });
    });
    it('refuses: a gap in chapter numbers, a chapter not on the Chapters tab, a strand with no code, a strand mismatch, a new row inside the re-check rows', () => {
      const gap = planSync(sheet.map((t) => (t.chapter_id === 'GC04' ? { ...t, chapter_id: 'GC05' } : t)), e1b(), map, 6,
        { recheckThroughRow: 4, chapters: [chs[0]!, { ...chs[1]!, chapter_id: 'GC05' }] });
      expect(gap.problems).toEqual(['chapter GC05: the CMS gives the next chapter the number GC04; the sheet\'s new chapters must follow on with no gap']);
      expect(planSync(sheet, e1b(), map, 6, { recheckThroughRow: 4, chapters: [chs[0]!] }).problems).toEqual(['chapter GC04 is not a Grammar chapter in the CMS and not on the Chapters tab', 'row 11: chapter GC04 is not a Grammar chapter in the CMS']);
      expect(planSync(sheet, e1b(), map, 6, { recheckThroughRow: 4, chapters: chs.map((c) => ({ ...c, strand: 'Poetry' })) }).problems).toContain('strand "Poetry" (GC03) is new and has no code in NEW_STRAND_CODES');
      expect(planSync(sheet.map((t) => (t.sheet_id === 'GT0001' ? { ...t, strand: 'Reading' } : t)), e1b(), map, 6, { recheckThroughRow: 4, chapters: chs }).problems)
        .toEqual(['row 2: GT0001 is in strand "Reading" on the sheet; chapter GC01 is in grammar-SEN in the CMS']);
      expect(planSync(sheet, e1b(), map, 6, { recheckThroughRow: 11, chapters: chs }).problems).toContain('row 10: GT0195 (RD-01) is not in the CMS; rows 2–11 are re-checked only');
    });
  });
});
