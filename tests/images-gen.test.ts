// Images phase 1 (Sambit 18 Dec 2026): the CMS side of the shared image module, without a database.
import { describe, expect, it } from 'vitest';
import { groupJob, loadStyle, resultProblems, type ModuleResult } from '../scripts/lib/images.ts';
import { estimateImages, IMAGE_MODELS } from '../shared/image-cost.ts';

const style = loadStyle();
const res = (over: Partial<ModuleResult['images'][number]> = {}): ModuleResult => ({
  target: { kind: 'group', group_pk: 7, label: 'g7' }, job_id: null, run_id: 'r', image_model: IMAGE_MODELS.cheap, scope: 'question',
  descriptions: { question: 'made-up', options: {} }, result: 'auto_checked', reason: null, attempts: 1, cost_usd: 0.04, checks: [],
  images: [{ attempt_no: 1, slot: 'question', option_key: null, image_path: `figures/gen/g7/${'a'.repeat(16)}-q.png`, width: 1024, height: 640, sha256: 'a'.repeat(64),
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
    expect(resultProblems(res({ width: 1376, height: 768 }), style).join()).toMatch(/expected 1024×640/);
    expect(resultProblems(res({ style_sha: 'b'.repeat(64) }), style).join()).toMatch(/style/);
    expect(resultProblems({ ...res(), result: 'error' }, style).join()).toMatch(/not auto_checked or failed/);
  });
  it('the estimate: pictures × price + one check; worst case doubles it (one redraw)', () => {
    expect(estimateImages(0)).toMatchObject({ usd: 0, worst_usd: 0 });
    expect(estimateImages(1)).toMatchObject({ usd: 0.044, worst_usd: 0.088 });
    expect(estimateImages(5, IMAGE_MODELS.pro).usd).toBeCloseTo(5 * 0.165 + 0.01, 3);
  });
});
