// Clean reading view (Sambit, 29 Nov 2026; docs/design/cms-clean-reading-view.md): Read / Edit, folds and pins, and a
// guard that the question pane still shows every section it showed before (nothing removed, only folded).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { chipsOf, countLine, detailsLine, foldOpen, parseMode, reviewText, togglePin } from '../web/src/viewLogic.ts';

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
    for (const t of ['Attributes (English)', 'Concepts tested', 'Misconception targeted', 'Review warnings', 'Generation run', 'Clone key', 'Twin group', 'Regional item rule', 'Expected duration']) {   // Q47: Clone group → Clone key
      expect(en, t).toContain(t);
    }
  });
});

describe('middle pane (§3)', () => {
  it('filters: only active ones become chips, in order, each with its own clear', () => {
    let cleared = '';
    const c = chipsOf([{ key: 'a', label: 'Status: Draft', active: true, clear: () => { cleared = 'a'; } }, { key: 'b', label: 'Bank: Gold', active: false, clear: () => {} }, false, null,
      { key: 'c', label: 'Level 3', active: true, clear: () => { cleared = 'c'; } }]);
    expect(c.map((x) => x.label)).toEqual(['Status: Draft', 'Level 3']);
    c[1]!.clear();
    expect(cleared).toBe('c');
  });
  it('row count: "3 Qs · Simple 3"; levels without questions are left out; 0 stays visible', () => {
    expect(countLine(3, { Simple: 3, Medium: 0, Complex: 0 })).toBe('3 Qs · Simple 3');
    expect(countLine(1, { Simple: 0, Medium: 1, Complex: 0 })).toBe('1 Q · Medium 1');
    expect(countLine(0, { Simple: 0, Medium: 0, Complex: 0 })).toBe('0 Qs');
    expect(countLine(2)).toBe('2 Qs');
  });
  it('Topic details line: review status (missing = Not started) and only the parts with a value', () => {
    expect(reviewText(undefined)).toBe('review: Not started');
    expect(reviewText({ status: 'in_progress', note: 'C3 half done' })).toBe('review: In progress · C3 half done');
    expect(reviewText({ status: 'done', note: null })).toBe('review: Done');
    expect(detailsLine(['Chapter MC18', null, 'Class 3', false, '', undefined, 'review: Done'])).toBe('Chapter MC18 · Class 3 · review: Done');
  });
});

describe('middle pane: every action is still reachable, in Edit mode (nothing removed)', () => {
  const ws = readFileSync(new URL('../web/src/Workspace.tsx', import.meta.url), 'utf8');
  const sci = readFileSync(new URL('../web/src/Science.tsx', import.meta.url), 'utf8');
  it('Math: topic toolbar, row actions, proposals', () => {
    for (const t of ['Edit topic', '+ Question type', '+ Pattern', '+ Concept', '+ Add question', 'Bulk upload (Excel)', 'Fill gaps', 'InlineDecide', 'ProposedChip', 'ReviewControl',
      'Expand all', 'Collapse all', 'Prerequisites:', 'Sub-skills:', 'clone group', 'Difficulty: all', 'Status: all', 'Bank: all', 'FLAG_FILTERS', 'Concept class', 'Question Level', 'Setting: all']) expect(ws, t).toContain(t);
    expect(ws).toMatch(/toolbar=\{<>/); // the toolbar only renders in Edit mode (TopicHead)
  });
  it('Science: row actions, proposals, filters, summary', () => {
    for (const t of ['+ Add question', 'Edit row', 'Restore row…', 'RowPrimaries', 'Confirm all', 'ItemDecide', '+ Add content row', 'ImageRunBar', 'TopicClassDecide', 'InfoPop',
      'Type: any', 'Tier: any', 'Markers: any', 'PFILTERS', 'Main row needs a look', 'Show\'} retired', 'RowDetail', 'RowTags', 'Why it matters', 'Common misconceptions', 'Also taught in', 'Citation', 'Notes']) expect(sci, t).toContain(t.replace("\\'", "'"));
  });
});
