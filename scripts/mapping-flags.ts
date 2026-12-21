// npm run mapping:flags — the review flags of the cross-group re-map (migration 0081, Sambit 21 Dec 2026). Reads files only (no database).
//   npm run mapping:flags -- --r1 <full-run folder> --r2 <re-map folder> [--r2-name 'links-{model}-r2.json'] [--out <file>]
// R1: <r1>/loader/links-<model>.json + low-confidence-<model>.json. R2: <r2>/loader/<r2-name> + the low-confidence file of the same name.
// Question context from <r2>/data/questions.json (own concept, listed concepts, batch group), data/concept_group.json and
// snapshots/library-snapshot.json (key → concept). Writes the flag list (default <r2>/xgroup-review-flags.json); an existing file is
// never overwritten: the same content is "unchanged", another content stops (exit 2). The loader reads it with --review-flags.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileSha, type LinksFile, type LowConf } from './lib/mapping.ts';
import { computeFlags, FLAG_REASON, FLAG_REASON_TEXT, type FlagFile, type Model, primaries, type QInfo } from './lib/mappingFlags.ts';

const args = process.argv.slice(2);
const opt = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] ?? null : null);
const r1dir = resolve(opt('--r1') ?? join(homedir(), 'WitoScope/CMS-updates/2026-12-20-mapping-full'));
const r2dir = resolve(opt('--r2') ?? join(homedir(), 'WitoScope/CMS-updates/2026-12-20-mapping-xgroup'));
const r2name = opt('--r2-name') ?? 'links-{model}-r2.json';
const out = resolve(opt('--out') ?? join(r2dir, 'xgroup-review-flags.json'));
const J = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const models: Model[] = ['claude', 'gemini'];

const files = (dir: string, name: string, m: Model) => {
  const links = join(dir, 'loader', name.replace('{model}', m));
  const low = join(dir, 'loader', name.replace('{model}', m).replace(/^links-/, 'low-confidence-'));
  const lf = J(links) as LinksFile;
  return { links, low, lf, lc: J(low) as LowConf[] };
};
const r1: Record<string, ReturnType<typeof files>> = {}, r2: Record<string, ReturnType<typeof files>> = {};
for (const m of models) { r1[m] = files(r1dir, 'links-{model}.json', m); r2[m] = files(r2dir, r2name, m); }
const questions = new Map((J(join(r2dir, 'data/questions.json')) as QInfo[]).map((q) => [q.question_id, q]));
const conceptGroup = J(join(r2dir, 'data/concept_group.json')) as Record<string, number>;
const lib = new Map((J(join(r2dir, r2[models[0]!]!.lf.library_snapshot)).items as { key: string; concept_id: string }[]).map((i) => [i.key, i.concept_id]));
const res = computeFlags(
  { claude: { runLabel: r1.claude!.lf.run_id, prim: primaries(r1.claude!.lf, r1.claude!.lc) }, gemini: { runLabel: r1.gemini!.lf.run_id, prim: primaries(r1.gemini!.lf, r1.gemini!.lc) } },
  { claude: { runLabel: r2.claude!.lf.run_id, prim: primaries(r2.claude!.lf, r2.claude!.lc) }, gemini: { runLabel: r2.gemini!.lf.run_id, prim: primaries(r2.gemini!.lf, r2.gemini!.lc) } },
  questions, conceptGroup, (k) => lib.get(k) ?? null);
if (res.missing.length) { console.log(`STOP: ${res.missing.length} question(s) are in one file only: ${res.missing.slice(0, 10).join(', ')}`); process.exit(2); }
const ref = (f: ReturnType<typeof files>) => ({ file: f.links, sha256: fileSha(f.links), run_id: f.lf.run_id });
const ff: FlagFile = { kind: FLAG_REASON, reason: FLAG_REASON, reason_text: FLAG_REASON_TEXT,
  r1: { claude: ref(r1.claude!), gemini: ref(r1.gemini!) }, r2: { claude: ref(r2.claude!), gemini: ref(r2.gemini!) },
  counts: { ...res.changed, union: res.flags.length, look_first: res.lookFirst }, flags: res.flags };
console.log(`review flags (${FLAG_REASON_TEXT}): Claude ${res.changed.claude}, Gemini ${res.changed.gemini}, union ${res.flags.length} question(s); `
  + `look first: Claude ${res.lookFirst.claude}, Gemini ${res.lookFirst.gemini} (union ${res.flags.filter((f) => f.look_first).length}); `
  + `changed by both ${res.flags.filter((f) => f.changed_by === 'both').length}`);
const text = `${JSON.stringify(ff, null, 1)}\n`;
if (existsSync(out)) {
  if (readFileSync(out, 'utf8') === text) { console.log(`${out}: unchanged`); process.exit(0); }
  console.log(`STOP: ${out} exists with other content; not overwritten (give --out another file)`); process.exit(2);
}
writeFileSync(out, text, { flag: 'wx' });
console.log(`written ${out}`);
