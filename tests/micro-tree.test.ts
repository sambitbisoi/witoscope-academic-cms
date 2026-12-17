// Micro-concepts build step 4: the pure helpers of the micro-concept tree (web/src/microLogic.ts) and its route.
import { describe, expect, it } from 'vitest';
import { cascadeSummary, gaps, microHash, microMatches, NO_MICRO_FILTERS, parseMicroSel, shortSkipReason, sortMicros, type CascadeResult, type MicroStats } from '../web/src/microLogic.ts';
import { parseRoute } from '../web/src/logic.ts';

const m = (o: Partial<MicroStats>): MicroStats => ({ micro_id: 'MCR-0001', concept_id: 'C1', name: 'Plain case', statement: 'Compare the area, not the perimeter.', type: 'misconception', status: 'proposed',
  failure_description: null, origin: null, notes: null, local_ref: null, ceiling_complexity: null, approved_at: null, concept_name: 'Area', concept_class: 4, subject: 'math',
  n_primary: 0, n_secondary: 0, n_simple: 0, n_medium: 0, n_complex: 0, n_achiever: 0, n_band_total: 0, n_flagged: 0, n_cross: 0, n_primary_approved: 0, n_misconceptions: 0, ...o });

describe('gap strip', () => {
  it('flags each band below 2 and a total below 5; over 10 is a warning, not a shortfall', () => {
    expect(gaps(m({ n_simple: 2, n_medium: 2, n_complex: 2, n_achiever: 2, n_band_total: 8 }))).toMatchObject({ shortBands: [], shortfall: false, totalShort: false, totalOver: false });
    expect(gaps(m({ n_simple: 3, n_medium: 1, n_complex: 2, n_achiever: 0, n_band_total: 6 }))).toMatchObject({ shortBands: ['Medium', 'Achiever'], shortfall: true });
    expect(gaps(m({ n_simple: 2, n_medium: 2, n_complex: 2, n_achiever: 2, n_band_total: 4 })).shortfall).toBe(true);
    expect(gaps(m({ n_simple: 5, n_medium: 3, n_complex: 2, n_achiever: 2, n_band_total: 12 }))).toMatchObject({ shortfall: false, totalOver: true });
  });
});

describe('tree order and filters', () => {
  it('base skill first, retired last, then by ID', () => {
    const xs = [m({ micro_id: 'MCR-0012' }), m({ micro_id: 'MCR-0011', status: 'retired' }), m({ micro_id: 'MCR-0013', type: 'base_skill' }), m({ micro_id: 'MCR-0010' })];
    expect(sortMicros(xs).map((x) => x.micro_id)).toEqual(['MCR-0013', 'MCR-0010', 'MCR-0012', 'MCR-0011']);
  });
  it('matches each filter', () => {
    const x = m({ n_primary: 0, n_flagged: 1, n_cross: 0 });
    expect(microMatches(x, NO_MICRO_FILTERS)).toBe(true);
    expect(microMatches(x, { ...NO_MICRO_FILTERS, noQuestions: true })).toBe(true);
    expect(microMatches(m({ n_primary: 1 }), { ...NO_MICRO_FILTERS, noQuestions: true })).toBe(false);
    expect(microMatches(x, { ...NO_MICRO_FILTERS, flagged: true })).toBe(true);
    expect(microMatches(x, { ...NO_MICRO_FILTERS, cross: true })).toBe(false);
    expect(microMatches(x, { ...NO_MICRO_FILTERS, shortfall: true })).toBe(true);
    expect(microMatches(x, { ...NO_MICRO_FILTERS, text: 'PERIMETER' })).toBe(true);
    expect(microMatches(x, { ...NO_MICRO_FILTERS, text: 'volume' })).toBe(false);
    expect(microMatches(x, { ...NO_MICRO_FILTERS, type: 'base_skill' })).toBe(false);
    expect(microMatches(x, { ...NO_MICRO_FILTERS, status: 'proposed', concept: 'C1' })).toBe(true);
  });
});

describe('route and pane selection', () => {
  it('parses #/micro-concepts with a micro-concept or a question open', () => {
    expect(parseRoute('#/micro-concepts')).toEqual({ name: 'micro', sel: null });
    expect(parseRoute('#/micro-concepts?sel=micro%3AMCR-0005')).toEqual({ name: 'micro', sel: { kind: 'micro', id: 'MCR-0005' } });
    expect(parseRoute(microHash({ kind: 'q', id: 'MQ005717', micro: 'MCR-0190' }))).toEqual({ name: 'micro', sel: { kind: 'q', id: 'MQ005717', micro: 'MCR-0190' } });
    expect(parseMicroSel('micro:XX')).toBeNull();
    expect(parseMicroSel('q:MQ1@MCR-0001')).toBeNull();
  });
});

describe('result summary', () => {
  const r = (o: Partial<CascadeResult>): CascadeResult => ({ micro_id: 'MCR-0001', status_before: 'proposed', status: 'active', decision: 'approve', changed: true,
    approved: [], already: [], skipped: [], misconceptions: { approved: [], already: [], skipped: [] }, ...o });
  it('says what was approved and skipped', () => {
    expect(cascadeSummary(r({ approved: [{ question_id: 'a' }, { question_id: 'b' }], skipped: [{ question_id: 'c', reason: 'flagged: x' }], misconceptions: { approved: ['M1'], already: [], skipped: [] } })))
      .toBe('Approved MCR-0001: 2 questions approved, 1 skipped, 1 misconception approved.');
    expect(cascadeSummary(r({ decision: 'reapprove', changed: false, already: [{ question_id: 'a' }] }))).toBe('MCR-0001 was already approved; nothing changed.');
    expect(cascadeSummary(r({ decision: 'reject', status: 'retired' }))).toBe('Rejected MCR-0001. Its questions were not changed.');
    expect(shortSkipReason("v1 of MQ000001 can't be approved yet: its originality check is pending (run it).")).toBe('its originality check is pending (run it)');
  });
});
