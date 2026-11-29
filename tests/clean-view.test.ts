// Clean reading view (Sambit, 29 Nov 2026; docs/design/cms-clean-reading-view.md): Read / Edit, folds and pins, and a
// guard that the question pane still shows every section it showed before (nothing removed, only folded).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { foldOpen, parseMode, togglePin } from '../web/src/viewLogic.ts';

describe('Read / Edit', () => {
  it('defaults to Read; only "edit" is Edit', () => {
    expect(parseMode(undefined)).toBe('read');
    expect(parseMode(null)).toBe('read');
    expect(parseMode('edit')).toBe('edit');
    expect(parseMode('EDIT')).toBe('read');
    expect(parseMode({})).toBe('read');
  });
});

describe('folds', () => {
  const f = (o: Partial<Parameters<typeof foldOpen>[0]>) => foldOpen({ pinned: false, expand: false, chosen: undefined, byDefault: false, ...o });
  it('closed by default, open when it opens by default (Solution 1)', () => {
    expect(f({})).toBe(false);
    expect(f({ byDefault: true })).toBe(true);
  });
  it('"Expand details by default" opens every fold, and the reader can still close one', () => {
    expect(f({ expand: true })).toBe(true);
    expect(f({ expand: true, chosen: false })).toBe(false);
  });
  it('a pinned fold is always open', () => {
    expect(f({ pinned: true, chosen: false })).toBe(true);
    expect(f({ pinned: true })).toBe(true);
  });
  it("the reader's choice wins over the default", () => {
    expect(f({ byDefault: true, chosen: false })).toBe(false);
    expect(f({ chosen: true })).toBe(true);
  });
});

describe('pins', () => {
  it('toggle adds and removes; a broken stored value starts afresh', () => {
    expect(togglePin([], 'solution')).toEqual(['solution']);
    expect(togglePin(['solution', 'hints'], 'solution')).toEqual(['hints']);
    expect(togglePin('oops', 'x')).toEqual(['x']);
    expect(togglePin([1, 'a', null], 'b')).toEqual(['a', 'b']);
  });
});

describe('question pane: nothing removed, only folded (§4)', () => {
  const qd = readFileSync(new URL('../web/src/QuestionDetail.tsx', import.meta.url), 'utf8');
  const en = readFileSync(new URL('../web/src/English.tsx', import.meta.url), 'utf8');
  it('the sections in spec order (Math)', () => {
    const order = ['title="Solution 1"', 'title="Hints"', 'title="Image"', 'title="Attributes"', 'title="Concepts & pattern"', '{sources}', '<WarningsFold', '{history}'];
    const math = qd.slice(qd.indexOf("<div className=\"preview\">"), qd.indexOf('function pendingCount'));
    const at = order.map((t) => math.indexOf(t));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });
  it('Solution 1 opens by default', () => {
    expect(qd.match(/<Fold id="solution" byDefault/g)).toHaveLength(2); // Math, Science
    expect(en).toContain('<Fold id="solution" byDefault');
  });
  it('every earlier block is still rendered somewhere', () => {
    for (const t of ['Signature — review', 'Derived', 'Placement', 'Clone group', 'Typical set', 'Pattern', 'Concepts · involvement', 'Tagging', 'Source refs (internal, never published)',
      'BookCheck', 'Gold set', 'Versions', 'Audit log', 'PendingBanners', 'imagePanelOf', 'Misconception targeted', 'Linked content', 'Taught in (citations)',
      'Review warnings', 'ScienceReview', 'Level / class and placement', 'Old tier (legacy)', 'safety_note', 'Generate similar', 'Needs review…', 'Reject…', 'Restore…']) {
      expect(qd, t).toContain(t);
    }
    for (const t of ['Attributes (English)', 'Concepts tested', 'Misconception targeted', 'Review warnings', 'Generation run', 'Clone group', 'Regional item rule', 'Expected duration']) {
      expect(en, t).toContain(t);
    }
  });
});
