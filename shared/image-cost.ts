// Estimated cost of drawing and checking pictures (images phase 1, Sambit 18 Dec 2026). Used by the Regenerate dialog and
// by images:plan. LISTED Vertex prices (pricing page read 18 Dec 2026, Standard tier, global endpoint), as image_prices in
// ~/WitoScope/ContentResearch/_shared/images/config.json: a 1K picture = 1,120 output image tokens = $0.067 (Flash Image),
// $0.134 (Pro Image), $0.034 (Flash-Lite Image), plus the prompt and reference input (and Pro's ~245 thinking tokens at the
// text price), rounded up below. The real cost comes from the run ledger after the call.

export const IMAGE_MODELS = {
  cheap: 'gemini-3.1-flash-image',
  pro: 'gemini-3-pro-image',
} as const;

/** USD per picture (listed output price per 1K picture + input, rounded up). */
export const DRAW_USD: Record<string, number> = {
  'gemini-3.1-flash-lite-image': 0.036,
  'gemini-3.1-flash-image': 0.069,
  'gemini-3-pro-image': 0.14,
};
/** USD per blind check of one question (Gemini 3.8 Flash at the listed $0.75 / $3.75 per 1M tokens; a rounded-up allowance). */
export const CHECK_USD = 0.01;

/** The code route's text calls per picture (0080, Sambit 18 Dec 2026): the classifier (method auto) and the spec writer, once or
 *  twice (a mismatch). Gemini 3.8 Flash; the pilot's 26 descriptions cost $0.0012-0.0026 each (18 Dec 2026); rounded up. */
export const TEXT_USD = 0.004;

export type ImageMethod = 'auto' | 'code' | 'gemini';
export type ImageEstimate = { pictures: number; usd: number; worst_usd: number; model: string; method: ImageMethod };

/** One attempt = every picture once + one check; the worst case adds the one automatic redraw of every picture (attempts 2).
 *  gemini: image-model pictures. code: text calls only (the picture is drawn on the Mac). auto: an upper bound, as if every
 *  picture went to Gemini after the classifier (a geometric picture costs only the text calls). */
export function estimateImages(pictures: number, model: string = IMAGE_MODELS.cheap, method: ImageMethod = 'gemini', attempts = 2): ImageEstimate {
  const draw = DRAW_USD[model] ?? DRAW_USD[IMAGE_MODELS.pro]!;
  const per = method === 'code' ? TEXT_USD : method === 'auto' ? draw + TEXT_USD : draw;
  const one = pictures > 0 ? pictures * per + CHECK_USD : 0;
  return { pictures, model, method, usd: round(one), worst_usd: round(attempts >= 2 ? 2 * one : one) };
}

const round = (x: number) => Math.round(x * 1000) / 1000;
export const usd = (x: number) => `$${x < 0.1 ? x.toFixed(3) : x.toFixed(2)}`;
