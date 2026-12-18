// npm run discovery:batch-info — what the Mac batch runner needs to plan micro-concept discovery batches (step 9, Sambit
// 17 Dec 2026): every active chapter of a subject, its non-retired concepts with their class range, and the discovery runs
// (not superseded) that already cover each concept. scripts/lib/discovery.ts batchInfo().
//   npx tsx [--env-file=.env.real.reader] scripts/discovery-batch-info.ts [--subject math] --out <file.json>
// Read-only: connects as cms_reader (locally the local cms_reader when no URL is given) inside a READ ONLY transaction.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { LOCAL_CMS_READER_URL } from './local-bootstrap.ts';
import { assertRole, connect } from './lib/db.ts';
import { batchInfo } from './lib/discovery.ts';

const args = process.argv.slice(2);
const opt = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] ?? null : null);
const subject = opt('--subject') ?? 'math', file = opt('--out');
if (!['math', 'science', 'english'].includes(subject) || !file) {
  console.error('usage: npm run discovery:batch-info -- [--subject math] --out <file.json>');
  process.exit(1);
}
const url = process.env.CMS_DATABASE_URL ?? LOCAL_CMS_READER_URL;
const sql = connect(url);
let code = 0;
try {
  await assertRole(sql, ['cms_reader']);
  const out = await sql.begin(async (tx) => { await tx`set transaction read only`; return { ...(await batchInfo(tx, subject)), source: new URL(url).hostname }; });
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(out, null, 1) + '\n');
  const withRun = out.chapters.filter((c) => c.runs.length).length;
  console.log(`batch info (${out.source}, read-only): ${out.chapters.length} ${subject} chapter(s), ${out.chapters.reduce((a, c) => a + c.n_concepts, 0)} concepts; `
    + `${withRun} chapter(s) with a run already`);
  console.log(`→ ${file}`);
} catch (e) { console.error(`discovery batch-info failed: ${(e as Error).message}`); code = 1; }
finally { await sql.end(); }
process.exit(code);
