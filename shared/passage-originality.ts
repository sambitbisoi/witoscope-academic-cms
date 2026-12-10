// Passage originality (plan docs/plan-2026-12-10-q47-passage-model.md §4, Sambit 10 Dec 2026): a passage (our own writing)
// against our passage bank and the English reader PDFs on the Mac. Pure: the caller reads the sources; the result is numbers
// and a citation only, never source text. Thresholds come from cms_config passage_originality (guesses, to calibrate).

export interface OriginalityThresholds {
  prose: { shingle: number; near_copy_run: number; near_copy_share: number; flag_run: number; flag_share: number };
  poem: { near_copy_lines: number; flag_line_words: number };
}
export const DEFAULT_THRESHOLDS: OriginalityThresholds = {
  prose: { shingle: 5, near_copy_run: 15, near_copy_share: 0.25, flag_run: 8, flag_share: 0.10 },
  poem: { near_copy_lines: 2, flag_line_words: 5 },
};
export type PassageResult = 'clear' | 'flagged' | 'near_copy' | 'sources_missing';
/** One source: a citation (e.g. "NCERT aemr101 p.12", "PSG-0007", "pack R01-P002") and its text, held in memory only. */
export interface Source { ref: string; text: string }
export interface SourceMatch { ref: string; similarity: number; longest_run: number; identical_lines: number; consecutive_lines: number }
export interface PassageCheck {
  result: PassageResult; similarity: number; longest_run: number; identical_lines: number; closest_ref: string | null;
  checked: string[]; missing: string[]; /** what the result would be with every source read (for the report) */ found: Exclude<PassageResult, 'sources_missing'>;
}

export const words = (t: string) => t.toLowerCase().replace(/[’‘]/g, "'").replace(/[^\p{L}\p{N}'\s]+/gu, ' ').split(/\s+/).map((w) => w.replace(/^'+|'+$/g, '')).filter(Boolean);
const lineKey = (l: string) => words(l).join(' ');

/** A source made ready once (word list, shingle index, lines), so many passages can be checked against it. */
export interface Prepared { ref: string; words: string[]; index: Map<string, number[]>; lines: Set<string>; pairs: Set<string> }
export function prepare(s: Source, th: OriginalityThresholds = DEFAULT_THRESHOLDS): Prepared {
  const w = words(s.text), k = th.prose.shingle, index = new Map<string, number[]>();
  for (let i = 0; i + k <= w.length; i++) { const key = w.slice(i, i + k).join(' '); const a = index.get(key); if (a) a.push(i); else index.set(key, [i]); }
  const ls = s.text.split(/\r?\n/).map(lineKey).filter(Boolean);
  return { ref: s.ref, words: w, index, lines: new Set(ls), pairs: new Set(ls.slice(0, -1).map((l, i) => `${l}\u0000${ls[i + 1]}`)) };
}

/** Longest run of identical words: start where a k-word shingle matches, then extend (word by word when the passage is shorter). */
function longestRun(pw: string[], src: Prepared, k: number): number {
  let best = 0;
  if (pw.length < k) {
    for (let i = 0; i < pw.length; i++) for (let j = 0; j < src.words.length; j++) { let n = 0; while (i + n < pw.length && j + n < src.words.length && pw[i + n] === src.words[j + n]) n++; if (n > best) best = n; }
    return best;
  }
  for (let i = 0; i + k <= pw.length; i++) {
    for (const j of src.index.get(pw.slice(i, i + k).join(' ')) ?? []) {
      let n = k; while (i + n < pw.length && j + n < src.words.length && pw[i + n] === src.words[j + n]) n++;
      if (n > best) best = n;
    }
  }
  return best;
}

export function matchSource(passage: string, isPoem: boolean, s: Source | Prepared, th: OriginalityThresholds = DEFAULT_THRESHOLDS): SourceMatch {
  const src = 'index' in s ? s : prepare(s, th), k = th.prose.shingle, pw = words(passage);
  let hit = 0;
  for (let i = 0; i + k <= pw.length; i++) if (src.index.has(pw.slice(i, i + k).join(' '))) hit++;
  const share = pw.length >= k ? hit / (pw.length - k + 1) : 0;
  let identical = 0, run = 0, consecutive = 0;
  if (isPoem) {
    // identical lines (word by word); a run of lines counts only when the pair is also consecutive in the source
    const pl = passage.split(/\r?\n/).map(lineKey).filter(Boolean);
    for (let i = 0; i < pl.length; i++) {
      const hitLine = src.lines.has(pl[i]!);
      if (hitLine && pl[i]!.split(' ').length >= th.poem.flag_line_words) identical++;
      run = hitLine && run > 0 && src.pairs.has(`${pl[i - 1]}\u0000${pl[i]}`) ? run + 1 : hitLine ? 1 : 0;
      consecutive = Math.max(consecutive, run);
    }
  }
  return { ref: src.ref, similarity: Math.round(share * 10000) / 10000, longest_run: longestRun(pw, src, k), identical_lines: identical, consecutive_lines: consecutive };
}

const RANK: Record<Exclude<PassageResult, 'sources_missing'>, number> = { clear: 0, flagged: 1, near_copy: 2 };
/** Prose: run of identical words or share of word runs. Poem (Sambit's rule: lines): 2 identical lines in a row = near-copy,
 *  1 identical line of 5+ words = flagged; plus the prose run rule (a long copied run is a copy in a poem too). The share rule
 *  is not used for poems: a short poem shares a high share of its few word runs with almost any verse. */
export function judge(m: SourceMatch, isPoem: boolean, th: OriginalityThresholds = DEFAULT_THRESHOLDS): Exclude<PassageResult, 'sources_missing'> {
  const run = m.longest_run >= th.prose.near_copy_run ? 'near_copy' : m.longest_run >= th.prose.flag_run ? 'flagged' : 'clear';
  if (isPoem) {
    const poem = m.consecutive_lines >= th.poem.near_copy_lines ? 'near_copy' : m.identical_lines >= 1 ? 'flagged' : 'clear';
    return RANK[poem] >= RANK[run] ? poem : run;
  }
  const share = m.similarity >= th.prose.near_copy_share ? 'near_copy' : m.similarity >= th.prose.flag_share ? 'flagged' : 'clear';
  return RANK[share] >= RANK[run] ? share : run;
}

/** A passage against every source. `missing` = sources that could not be read: then the result is never clear (or flagged):
 *  it is "sources missing" unless a near-copy was found in what was read. */
export function checkPassage(passage: string, isPoem: boolean, sources: (Source | Prepared)[], missing: string[], th: OriginalityThresholds = DEFAULT_THRESHOLDS): PassageCheck {
  let best: { m: SourceMatch; r: Exclude<PassageResult, 'sources_missing'> } | null = null;
  for (const s of sources) {
    const m = matchSource(passage, isPoem, s, th), r = judge(m, isPoem, th);
    if (!best || RANK[r] > RANK[best.r] || (RANK[r] === RANK[best.r] && (m.longest_run > best.m.longest_run || (m.longest_run === best.m.longest_run && m.similarity > best.m.similarity)))) best = { m, r };
  }
  const found = best?.r ?? 'clear';
  const result: PassageResult = found === 'near_copy' ? 'near_copy' : missing.length ? 'sources_missing' : found;
  return { result, found, similarity: best?.m.similarity ?? 0, longest_run: best?.m.longest_run ?? 0, identical_lines: best?.m.identical_lines ?? 0,
    closest_ref: best && (best.m.longest_run > 0 || best.m.similarity > 0) ? best.m.ref : null, checked: bookRefs(sources.map((s) => s.ref)), missing };
}

/** Sources read, as citations: one per book (page sources "NCERT aemr101 p.12" → "NCERT aemr101"), one per passage. */
export const bookRefs = (refs: string[]) => [...new Set(refs.map((r) => r.replace(/ p\.\d+(-\d+)?$/, '')))].sort();
