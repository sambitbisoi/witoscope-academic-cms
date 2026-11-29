// English E5: turn a chat-thread English question set into a generation pack (Mac only; our own content only).
//   npm run gen:pack-english -- docs/grammar/ux-sample-pack.json --source-run UX-TEST [--out <file>]
// Writes the pack (default: .local-import/<source run>/generation-pack.json), lists the fields it could not map and any
// problem. Nothing touches the database. Then: npm run gen:import -- --pack <that file> --mode steady [--dry-run]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { chatToPack, type ChatPack } from './lib/gen-adapters/english-chat.ts';
import { packProblems } from './lib/gen-pack.ts';

const args = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] ?? null : null; };
const src = args.find((a, i) => !a.startsWith('--') && !['--source-run', '--out', '--rule-version'].includes(args[i - 1] ?? ''));
const sourceRun = opt('--source-run');
if (!src || !sourceRun) { console.error('usage: npm run gen:pack-english -- <chat pack.json> --source-run <label> [--out <file>] [--rule-version v11]'); process.exit(1); }
const path = resolve(src.replace(/^~/, homedir()));
const out = resolve(opt('--out') ?? join(import.meta.dirname, '..', '.local-import', sourceRun, 'generation-pack.json'));
const { pack, unmapped, problems } = chatToPack(JSON.parse(readFileSync(path, 'utf8')) as ChatPack, { sourceRun, ruleVersion: opt('--rule-version') });
const all = [...problems, ...packProblems(pack, dirname(out))];
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(pack, null, 1) + '\n');
console.log(`gen:pack-english ${path.replace(homedir(), '~')} → ${out.replace(homedir(), '~')} · ${pack.questions.length} questions · run ${sourceRun} (grammar, route A, originality not checked)`);
console.log(`fields not mapped: ${unmapped.length ? unmapped.join('; ') : 'none'}`);
for (const p of all) console.log(`  ✗ ${p}`);
if (all.length) { console.error(`${all.length} problem(s): fix the source before importing.`); process.exit(1); }
console.log('pack ok');
