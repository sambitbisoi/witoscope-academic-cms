// Review page fix (Sambit, 30 Nov 2026): ?run= sets the Run filter; status, subject, run and flag are filtered in the
// database before the page limit (0059); the selects count with every other filter applied; "showing X of N".
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { countsBy, NO_FILTER, pageCount, REVIEW_PAGE, rowPasses, runOptions, showingText, totalOf, type CountRow } from '../web/src/reviewLogic.ts';

const row = (status: string, subject: string, run: string | null, n: number, extra: Partial<CountRow> = {}): CountRow =>
  ({ status, subject, run_code: run, created_from: 'generated', attributes_pending: false, originality_pending: false, image_pending: false, n, ...extra });
// the real queue on 30 Nov in miniature: 4,944 Science rows (oldest), then English runs
const rows = [row('in_review', 'science', null, 134), row('in_review', 'science', 'GR0139', 4810), row('in_review', 'grammar', 'GR0140', 12),
  row('in_review', 'grammar', 'GR0143', 86, { originality_pending: true }), row('rejected', 'grammar', 'GR0143', 2), row('in_review', 'grammar', 'GR0144', 18)];

describe('review filter (counts from cms_review_queue_counts)', () => {
  it('a run deep in the queue is counted, whatever its position (the old read stopped at 1000)', () => {
    expect(totalOf(rows, NO_FILTER)).toBe(5062);
    expect(totalOf(rows, { ...NO_FILTER, run: 'GR0143' })).toBe(88);
    expect(totalOf(rows, { ...NO_FILTER, run: 'GR0143', status: 'in_review' })).toBe(86);
  });
  it('each select counts with the other filters applied, not its own', () => {
    const f = { ...NO_FILTER, run: 'GR0143' };
    expect(Object.fromEntries(countsBy(rows, f, 'status'))).toEqual({ in_review: 86, rejected: 2 });
    expect(Object.fromEntries(countsBy(rows, f, 'subject'))).toEqual({ grammar: 88 });
    expect(Object.fromEntries(countsBy(rows, { ...NO_FILTER, subject: 'grammar' }, 'run'))).toEqual({ GR0140: 12, GR0143: 88, GR0144: 18 });
    expect(totalOf(rows, { ...NO_FILTER, flag: 'originality' })).toBe(86);
    expect(rowPasses(rows[3]!, { ...NO_FILTER, run: 'GR0140' }, 'run')).toBe(true);
  });
  it('the run in the link is an option even with nothing left in the queue; newest run first', () => {
    expect(runOptions(new Map([['GR0140', 12], ['GR0144', 18]]), 'GR0143')).toEqual([['GR0144', 18], ['GR0143', 0], ['GR0140', 12]]);
    expect(runOptions(new Map([['GR0143', 86]]), 'GR0143')).toEqual([['GR0143', 86]]);
  });
  it('"showing X of N" and pages', () => {
    expect(showingText(0, 86, 86)).toBe('Showing all 86');
    expect(showingText(0, REVIEW_PAGE, 5098)).toBe('Showing 1–200 of 5,098');
    expect(showingText(25, 98, 5098)).toBe('Showing 5,001–5,098 of 5,098');
    expect(showingText(0, 0, 0)).toBe('');
    expect(pageCount(5098)).toBe(26);
    expect(pageCount(0)).toBe(1);
  });
});

describe('review page wiring', () => {
  const rq = readFileSync(new URL('../web/src/ReviewQueue.tsx', import.meta.url), 'utf8');
  const api = readFileSync(new URL('../web/src/editApi.ts', import.meta.url), 'utf8');
  it('?run= is the Run filter; filters go to the database with the page range; no 1000-row read', () => {
    expect(rq).toContain("useState<string>(initialRun?.toUpperCase() ?? '')");
    expect(api).toContain("q = q.eq('run_code', f.run)");
    expect(api).toContain("q = q.eq('subject', f.subject)");
    expect(api).toContain("select('*', { count: 'exact' })");
    expect(api).not.toMatch(/cms_review_queue'\)\.select\('\*'\)[^;]*limit\(1000\)/);
    expect(rq).toContain('showingText(');
    expect(rq).not.toContain('runOfQuestions');
  });
});
