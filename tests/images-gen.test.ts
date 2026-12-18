// Images phase 1 (Sambit 18 Dec 2026): the CMS side of the shared image module, without a database.
import { describe, expect, it } from 'vitest';
import { groupJob, loadStyle, onePerPicture, recordInput, resultProblems, unitChanges, type ModuleResult } from '../scripts/lib/images.ts';
import { pictureBlock } from '../web/src/discoveryLogic.ts';
import { estimateImages, IMAGE_MODELS } from '../shared/image-cost.ts';

const style = loadStyle();
const res = (over: Partial<ModuleResult['images'][number]> = {}): ModuleResult => ({
  target: { kind: 'group', group_pk: 7, label: 'g7' }, job_id: null, run_id: 'r', image_model: IMAGE_MODELS.cheap, scope: 'question',
  descriptions: { question: 'made-up', options: {} }, result: 'auto_checked', reason: null, attempts: 1, cost_usd: 0.04, checks: [],
  images: [{ attempt_no: 1, slot: 'question', option_key: null, image_path: `figures/gen/g7/${'a'.repeat(16)}-q.png`, width: 1024, height: 576, sha256: 'a'.repeat(64),
    model: IMAGE_MODELS.cheap, prompt_sha: 'p', description: 'made-up', style_version: style.version, style_sha: style.sha, cost_usd: 0.034, final: true, check_state: 'auto_checked', ...over }],
});

describe('images phase 1 (no database)', () => {
  it('the style file is versioned and its sha is the file sha256', () => {
    expect(style.version).toBe('math-v1');
    expect(style.sha).toMatch(/^[0-9a-f]{64}$/);
    expect(style.block).toHaveProperty('palette');
  });
  it('a group job: options sorted, the key, the label; never the wrong-option tags', () => {
    const j = groupJob({ group_pk: 12, question: { stem: 'S', options: { B: 'two', A: 'one' }, correct: 'B', needs_picture: true, picture_description: 'x' } },
      { style, descriptions: { question: 'x', options: {} } });
    expect(j).toMatchObject({ target: { kind: 'group', group_pk: 12, label: 'g12' }, key: 'B', scope: 'all', options: [{ key: 'A', text: 'one' }, { key: 'B', text: 'two' }] });
    expect(JSON.stringify(j)).not.toContain('wrong_tags');
  });
  it('result checks: key shape and target, canvas size, style sha, sha256, result', () => {
    expect(resultProblems(res(), style)).toEqual([]);
    expect(resultProblems(res({ image_path: 'figures/gen/g8/aaaaaaaaaaaaaaaa-q.png' }), style).join()).toMatch(/bad key/);
    expect(resultProblems(res({ image_path: 'figures/MQ1-v1.png' }), style).join()).toMatch(/bad key/);
    expect(resultProblems(res({ width: 1376, height: 768 }), style).join()).toMatch(/expected 1024×576/);
    expect(resultProblems(res({ style_sha: 'b'.repeat(64) }), style).join()).toMatch(/style/);
    expect(resultProblems({ ...res(), result: 'error' }, style).join()).toMatch(/not auto_checked or failed/);
  });
  it('the estimate: pictures × price + one check; worst case doubles it (one redraw)', () => {
    expect(estimateImages(0)).toMatchObject({ usd: 0, worst_usd: 0 });
    expect(estimateImages(1)).toMatchObject({ usd: 0.079, worst_usd: 0.158 });
    expect(estimateImages(5, IMAGE_MODELS.pro).usd).toBeCloseTo(5 * 0.14 + 0.01, 3);
  });
  it('one group unit may write only the picture tables, insert reviews and update its group (the per-unit guard; the whole-schema fingerprint runs once per load)', () => {
    const allowed = ['cms_version_images', 'cms_image_jobs', 'cms_reviews', 'cms_discovery_groups'];
    expect(unitChanges([{ relname: 'cms_version_images', ins: 2, upd: 1, del: 0 }, { relname: 'cms_reviews', ins: 1, upd: 0, del: 0 }, { relname: 'cms_questions', ins: 0, upd: 0, del: 0 }], allowed)).toEqual([]);
    expect(unitChanges([{ relname: 'cms_questions', ins: 0, upd: 1, del: 0 }], allowed)).toEqual(['cms_questions: 0 inserted, 1 updated, 0 deleted']);
    expect(unitChanges([{ relname: 'cms_reviews', ins: 1, upd: 0, del: 1 }], allowed).join()).toMatch(/cms_reviews: 0 updated, 1 deleted/);
  });
  it('Accept waits for approved pictures when the shown question needs one (as the 0078 trigger)', () => {
    const q = { stem: 'S', options: { A: 'a', B: 'b', C: 'c', D: 'd' }, correct: 'A', wrong_tags: {}, needs_picture: true };
    expect(pictureBlock({ question: q, review_edits: null, image_status: null })).toBe('picture needed: none yet');
    expect(pictureBlock({ question: q, review_edits: null, image_status: 'auto_checked' })).toMatch(/not approved/);
    expect(pictureBlock({ question: q, review_edits: null, image_status: 'image_failed' })).toMatch(/failed/);
    expect(pictureBlock({ question: q, review_edits: null, image_status: 'has_image' })).toBeNull();
    expect(pictureBlock({ question: { ...q, needs_picture: false }, review_edits: null, image_status: null })).toBeNull();
    expect(pictureBlock({ question: q, review_edits: { question: { ...q, needs_picture: false } }, image_status: null })).toBeNull();
    expect(pictureBlock({ question: null, review_edits: null, image_status: null })).toBeNull();
  });
  it('a byte-identical redraw is recorded once (the earlier row takes the final check state)', () => {
    const r = res({ final: false, check_state: 'failed' });
    r.images.push({ ...r.images[0]!, attempt_no: 2, final: true, check_state: 'failed' });
    r.images.push({ ...r.images[0]!, attempt_no: 2, slot: 'option', option_key: 'A', image_path: `figures/gen/g7/${'b'.repeat(16)}-opt-A.png`, final: true, check_state: 'failed' });
    const one = onePerPicture(r.images);
    expect(one.map((i) => [i.attempt_no, i.slot, i.final, i.check_state])).toEqual([[1, 'question', true, 'failed'], [2, 'option', true, 'failed']]);
    expect(recordInput(r, { by_label: 't', origin: 'batch' }).images).toHaveLength(2);
    expect(onePerPicture(res().images)).toHaveLength(1);
  });
});
