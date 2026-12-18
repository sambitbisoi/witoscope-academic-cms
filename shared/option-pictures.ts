// A discovery question's option-picture descriptions (record prompts of 18 Dec 2026: option_pictures {A..D}): only A..D, only
// options that exist, only non-empty text (trimmed). Used by the records and questions loaders, the screen's question edit
// and images:plan / images:seed (through recordDescriptions), so the field is never dropped on the way into the CMS.
export const OPTION_LETTERS = ['A', 'B', 'C', 'D'] as const;

export function cleanOptionPictures(raw: unknown, options: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const opts = options && typeof options === 'object' ? (options as Record<string, unknown>) : {};
  const out: Record<string, string> = {};
  for (const k of OPTION_LETTERS) {
    const v = (raw as Record<string, unknown>)[k];
    if (k in opts && typeof v === 'string' && v.trim()) out[k] = v.trim();
  }
  return out;
}

/** {option_pictures} when there are any, else {} (questions without option pictures keep their old shape). */
export const withOptionPictures = (raw: unknown, options: unknown) => {
  const op = cleanOptionPictures(raw, options);
  return Object.keys(op).length ? { option_pictures: op } : {};
};
