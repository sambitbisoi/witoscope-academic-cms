// Images phase 1 (Sambit 18 Dec 2026): the CMS side of the shared image module, without a database.
import { describe, expect, it } from 'vitest';
import { groupJob, loadStyle, STYLE_FILE, onePerPicture, recordDescriptions, recordInput, resultProblems, unitChanges, type ModuleResult } from '../scripts/lib/images.ts';
import { drawnBy, pictureBlock } from '../web/src/discoveryLogic.ts';
import { estimateImages, IMAGE_MODELS, TEXT_USD } from '../shared/image-cost.ts';

const style = loadStyle();
const res = (over: Partial<ModuleResult['images'][number]> = {}): ModuleResult => ({
  target: { kind: 'group', group_pk: 7, label: 'g7' }, job_id: null, run_id: 'r', image_model: IMAGE_MODELS.cheap, scope: 'question',
  descriptions: { question: 'made-up', options: {} }, result: 'auto_checked', reason: null, attempts: 1, cost_usd: 0.04, checks: [],
  images: [{ attempt_no: 1, slot: 'question', option_key: null, image_path: `figures/gen/g7/${'a'.repeat(16)}-q.png`, width: 1024, height: 576, sha256: 'a'.repeat(64),
    model: IMAGE_MODELS.cheap, prompt_sha: 'p', description: 'made-up', style_version: style.version, style_sha: style.sha, cost_usd: 0.034, final: true, check_state: 'auto_checked', ...over }],
});

describe('images phase 1 (no database)', () => {
  it('the style file is versioned and its sha is the file sha256', () => {
    expect(style.version).toBe('math-v2');
    expect(style.sha).toMatch(/^[0-9a-f]{64}$/);
    expect(style.block).toHaveProperty('palette');
  });
  it('style v2 (Sambit 18 Dec 2026): the default; people neutral and only when needed; v1 still loads with the same palette', () => {
    const v1 = loadStyle(STYLE_FILE.replace('image-style.v2.json', 'image-style.v1.json'));
    expect(v1.version).toBe('math-v1');
    expect(style.block.palette).toEqual(v1.block.palette);
    const people = String((style.block as Record<string, unknown>).people);
    expect(people).toMatch(/only when the question needs/);
    expect(people).toMatch(/no saris, kurtas, bindis, turbans/);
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

  // 0080 (Sambit 18 Dec 2026): geometric pictures by script
  const code = { method: 'code' as const, source: 'svg_render' as const, classification: 'geometric' as const, classification_reason: 'only a strip',
    spec: { template: 'strip', strips: [{ parts: 8, shaded: [1, 2, 3, 4] }] }, spec_sha: 'e'.repeat(64), model: 'svg-render/geo-v1' };
  it('0080 result checks: a code picture needs source svg_render, a spec with a template and its sha; a Gemini one has no spec', () => {
    expect(resultProblems(res(code), style)).toEqual([]);
    expect(resultProblems(res({ ...code, source: 'generated' }), style).join()).toMatch(/source is generated/);
    expect(resultProblems(res({ ...code, spec: null }), style).join()).toMatch(/without a spec/);
    expect(resultProblems(res({ ...code, spec_sha: null }), style).join()).toMatch(/spec sha256/);
    expect(resultProblems(res({ method: 'gemini', spec: { template: 'grid' } }), style).join()).toMatch(/Gemini picture with a spec/);
    expect(resultProblems(res({ method: 'gemini', source: 'generated' }), style)).toEqual([]);
  });
  it('0080 record input: the method of a batch job and each picture\'s route reach the database; the local path does not', () => {
    const r = recordInput({ ...res({ ...code, local_path: '/Users/x/out/png/a.png' }), method: 'auto' }, { by_label: 't', origin: 'batch' });
    expect(r).toMatchObject({ origin: 'batch', method: 'auto' });
    expect(r.images[0]).toMatchObject({ method: 'code', source: 'svg_render', spec_sha: 'e'.repeat(64), classification: 'geometric' });
    expect(r.images[0]).not.toHaveProperty('local_path');
    expect(recordInput(res(), { by_label: 't', origin: 'button' })).not.toHaveProperty('method');
  });
  it('0080 jobs carry the method (default auto) and the attempts setting', () => {
    const q = { stem: 'S', options: { A: 'one' }, correct: 'A', needs_picture: true, picture_description: 'x' };
    expect(groupJob({ group_pk: 1, question: q }, { style, descriptions: { question: 'x', options: {} } }).method).toBe('auto');
    expect(groupJob({ group_pk: 1, question: q }, { style, descriptions: { question: 'x', options: {} }, method: 'gemini', attempts: 1 })).toMatchObject({ method: 'gemini', attempts: 1 });
  });
  it('0080 record descriptions: the question picture, plus option pictures only for real options when the record gives them', () => {
    const q = { stem: 'S', options: { A: '1', B: '2' }, correct: 'A', needs_picture: true, picture_description: ' four circles ' };
    expect(recordDescriptions(q)).toEqual({ question: 'four circles', options: {} });
    expect(recordDescriptions({ ...q, option_pictures: { A: 'a circle in 6 parts', B: ' ', C: 'no such option', a: 'lower case' } }))
      .toEqual({ question: 'four circles', options: { A: 'a circle in 6 parts' } });
  });
  it('0080 estimate: code costs only the text calls; auto is an upper bound; attempts 1 has no redraw', () => {
    expect(estimateImages(2, IMAGE_MODELS.cheap, 'code').method).toBe('code');
    expect(estimateImages(2, IMAGE_MODELS.cheap, 'code').usd).toBeCloseTo(2 * TEXT_USD + 0.01, 3);
    expect(estimateImages(1, IMAGE_MODELS.cheap, 'auto').usd).toBeCloseTo(0.069 + TEXT_USD + 0.01, 3);
    expect(estimateImages(1, IMAGE_MODELS.cheap, 'gemini', 1).worst_usd).toBe(estimateImages(1).usd);
  });
  it('0080 the screen says how a picture was drawn', () => {
    expect(drawnBy({ method: 'code', spec: { template: 'grid' } })).toBe('Drawn by code (grid)');
    expect(drawnBy({ method: 'gemini', classification: 'representative' })).toBe('Drawn by Gemini — classified representative');
    expect(drawnBy({ method: 'gemini', classification: 'geometric', route_note: 'no_template: needs cups' })).toBe('Drawn by Gemini — no_template: needs cups');
    expect(drawnBy({ method: null })).toBe('Drawn by Gemini');
  });
});

