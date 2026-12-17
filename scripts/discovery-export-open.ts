// npm run discovery:export-open — the groups of one discovery run that are NOT rejected (pending and accepted; micro-concepts
// and speed traps), with their items as the models wrote them, for the record step on the Mac (record.py, record-prompt.md v1
// and trap-record-prompt.md v1; step 8, Sambit 17 Dec 2026). scripts/lib/discovery-records.ts.
//   npx tsx [--env-file=.env.real.reader] scripts/discovery-export-open.ts --run <run id> [--out <file.json>]
// Read-only: connects as cms_reader (locally the local cms_reader when no URL is given) inside a READ ONLY transaction.
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { LOCAL_CMS_READER_URL } from './local-bootstrap.ts';
import { assertRole, connect } from './lib/db.ts';
import { exportOpenGroups } from './lib/discovery-records.ts';

const args = process.argv.slice(2);
const opt = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] ?? null : null);
const runId = opt('--run');
if (!runId) { console.error('usage: npm run discovery:export-open -- --run <run id> [--out <file.json>]'); process.exit(1); }
const url = process.env.CMS_DATABASE_URL ?? LOCAL_CMS_READER_URL;
const sql = connect(url);
let code = 0;
try {
  await assertRole(sql, ['cms_reader']);
  const out = await sql.begin(async (tx) => { await tx`set transaction read only`; return { ...(await exportOpenGroups(tx, runId)), source: new URL(url).hostname }; });
  const file = opt('--out') ?? join(homedir(), 'WitoScope/ContentResearch/Math/micro-concepts/pipeline/exports', `open-${runId}-${out.exported_at.slice(0, 16).replace(/[:T]/g, '')}.json`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(out, null, 1) + '\n');
  const n = (k: string, s?: string) => out.groups.filter((g) => g.kind === k && (!s || g.status === s || (s === 'accepted' && g.status === 'accepted_existing'))).length;
  console.log(`open groups of ${runId} (${out.source}, read-only): micro-concepts ${n('micro_concept')} (${n('micro_concept', 'pending')} pending, ${n('micro_concept', 'accepted')} accepted), `
    + `speed traps ${n('speed_trap')} (${n('speed_trap', 'pending')} pending, ${n('speed_trap', 'accepted')} accepted); ${out.n_rejected_skipped} rejected left out; `
    + `${out.groups.filter((g) => g.has_final).length} already have a record${out.final_column ? '' : ' (no final column yet: migration 0075 not applied)'}`);
  console.log(`→ ${file}`);
} catch (e) { console.error(`discovery export-open failed: ${(e as Error).message}`); code = 1; }
finally { await sql.end(); }
process.exit(code);
