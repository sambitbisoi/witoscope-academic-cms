// npm run discovery:export-accepted — the accepted micro-concept groups of one discovery run, for the question step on the
// Mac (questions.py, questions-prompt.md v1; step 6 design v1.6, Sambit 17 Dec 2026). Run only after Sambit's review.
//   npx tsx [--env-file=.env.real.reader] scripts/discovery-export-accepted.ts --run <run id> [--out <file.json>]
// Read-only: connects as cms_reader (locally the local cms_reader when no URL is given) inside a READ ONLY transaction.
// Only groups with status 'accepted' (a new micro-concept was minted) are exported; name, type and statement come from the
// minted micro-concept (so Sambit's edits at Accept are used); the example, needs_picture and ceiling come from the group's
// chosen text (the example is not copied into the micro-concept). has_question = the group already has a question (the
// question step skips it). Ordered by chapter, topic, concept and group, so the question calls follow chapter and topic.
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { LOCAL_CMS_READER_URL } from './local-bootstrap.ts';
import { assertRole, connect } from './lib/db.ts';

const args = process.argv.slice(2);
const opt = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] ?? null : null);
const runId = opt('--run');
if (!runId) { console.error('usage: npm run discovery:export-accepted -- --run <run id> [--out <file.json>]'); process.exit(1); }
const url = process.env.CMS_DATABASE_URL ?? LOCAL_CMS_READER_URL;
const sql = connect(url);
let code = 0;
try {
  await assertRole(sql, ['cms_reader']);
  const out = await sql.begin(async (tx) => {
    await tx`set transaction read only`;
    const [run] = await tx`select run_id, status from cms.cms_discovery_runs where run_id = ${runId}`;
    if (!run) throw new Error(`no discovery run ${runId}`);
    const hasQ = (await tx`select 1 from information_schema.columns where table_schema = 'cms' and table_name = 'cms_discovery_groups' and column_name = 'question'`).length > 0;
    const groups = await tx`
      select g.group_pk::int as group_pk, g.group_id, g.concept_id, c.name as concept_name, c.class as concept_class, t.chapter_id, c.topic_id,
             g.status, g.result_micro_id as micro_id, m.name, m.type, m.statement,
             g.chosen ->> 'example' as example, coalesce((g.chosen ->> 'needs_picture')::boolean, false) as needs_picture,
             coalesce(m.ceiling_complexity, g.chosen ->> 'ceiling') as ceiling,
             ${hasQ ? tx`g.question is not null` : tx`false`} as has_question
        from cms.cms_discovery_groups g
        join cms.cms_concepts c on c.concept_id = g.concept_id
        join cms.cms_topics t on t.topic_id = c.topic_id
        join cms.cms_micro_concepts m on m.micro_id = g.result_micro_id
       where g.run_id = ${runId} and g.kind = 'micro_concept' and g.status = 'accepted'
       order by t.chapter_id, c.topic_id, g.concept_id, g.group_pk`;
    return { kind: 'discovery_accepted', run_id: runId, run_status: run.status, exported_at: new Date().toISOString(), source: new URL(url).hostname,
      question_column: hasQ, groups };
  });
  const file = opt('--out') ?? join(homedir(), 'WitoScope/ContentResearch/Math/micro-concepts/pipeline/exports', `accepted-${runId}-${out.exported_at.slice(0, 10)}.json`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(out, null, 1) + '\n');
  const todo = out.groups.filter((g) => !g.has_question).length;
  console.log(`accepted groups of ${runId} (${out.source}, read-only): ${out.groups.length} accepted, ${todo} without a question`
    + `${out.question_column ? '' : ' (no question column yet: migration 0074 not applied)'}`);
  console.log(`→ ${file}`);
} catch (e) { console.error(`discovery export-accepted failed: ${(e as Error).message}`); code = 1; }
finally { await sql.end(); }
process.exit(code);
