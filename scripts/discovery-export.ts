// npm run discovery:export-concepts — the concept list for a micro-concept discovery run (build step 5, Sambit 16 Dec 2026).
//   npx tsx [--env-file=.env.real.reader] scripts/discovery-export.ts --subject math (--chapters MC18[,MC19] | --concepts F07,F16|G4-FRC-C1,…) [--out <file.json>]
// Read-only: connects as cms_reader (locally the local cms_reader when no URL is given) inside a READ ONLY transaction.
// Writes JSON for the Mac discovery scripts (they never touch the database): per concept id, name, class, class range,
// description, includes, excludes, chapter and strand; and the micro-concepts already in the CMS per concept (micro_id,
// name, statement, type, status). Retired micro-concepts are left out.
// --concepts takes concept IDs or workbook codes (F07 = the concept whose micro-concepts have local_ref F07.n).
// Class range (inferred, Sambit to confirm): low = the concept's class; high = the highest class its topic is linked to
// (cms_topic_classes), never below low and never above 6.
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { LOCAL_CMS_READER_URL } from './local-bootstrap.ts';
import { assertRole, connect } from './lib/db.ts';
import { buildExport, type ExportConcept } from './lib/discovery.ts';

const args = process.argv.slice(2);
const opt = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] ?? null : null);
const list = (s: string | null) => (s ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const subject = opt('--subject') ?? 'math';
const chapters = list(opt('--chapters')), wanted = list(opt('--concepts'));
if (!['math', 'science', 'english'].includes(subject) || (!chapters.length && !wanted.length)) {
  console.error('usage: npm run discovery:export-concepts -- --subject math (--chapters MC18[,…] | --concepts F07,F16|<concept ids>) [--out <file.json>]');
  process.exit(1);
}
const sql = connect(process.env.CMS_DATABASE_URL ?? LOCAL_CMS_READER_URL);
let code = 0;
try {
  await assertRole(sql, ['cms_reader']);
  const out = await sql.begin(async (tx) => {
    await tx`set transaction read only`;
    const codes = wanted.filter((w) => /^[A-Z][0-9]{2}$/.test(w));
    const byCode = codes.length ? await tx`select distinct split_part(local_ref, '.', 1) as code, concept_id from cms.cms_micro_concepts
                                            where split_part(local_ref, '.', 1) = any(${codes})` : [];
    const missingCodes = codes.filter((c) => !byCode.some((r) => r.code === c));
    if (missingCodes.length) throw new Error(`no concept has micro-concepts with these codes: ${missingCodes.join(', ')}`);
    const ids = [...wanted.filter((w) => !codes.includes(w)), ...byCode.map((r) => r.concept_id as string)];
    const concepts = await tx<ExportConcept[]>`
      select c.concept_id, c.name, c.class, c.description, c.includes, c.excludes, c.topic_id, t.chapter_id, ch.name as chapter_name, s.name as strand,
             (select max(tc.class) from cms.cms_topic_classes tc where tc.topic_id = c.topic_id)::int as topic_max_class,
             (select split_part(min(m.local_ref), '.', 1) from cms.cms_micro_concepts m where m.concept_id = c.concept_id and m.local_ref is not null) as code
        from cms.cms_concepts c
        join cms.cms_topics t on t.topic_id = c.topic_id
        join cms.cms_chapters ch on ch.chapter_id = t.chapter_id
        left join cms.cms_strands s on s.strand_id = ch.strand_id
       where c.subject = ${subject} and c.status <> 'retired'
         and (${chapters.length ? tx`t.chapter_id = any(${chapters})` : tx`false`} or c.concept_id = any(${ids}))
       order by t.chapter_id, c.class, c.concept_id`;
    const missing = ids.filter((i) => !concepts.some((c) => c.concept_id === i));
    if (missing.length) throw new Error(`not found (or retired, or not ${subject}): ${missing.join(', ')}`);
    const existing = concepts.length ? await tx`select concept_id, micro_id, name, statement, type, status from cms.cms_micro_concepts
        where concept_id = any(${concepts.map((c) => c.concept_id)}) and status <> 'retired' order by concept_id, micro_id` : [];
    return buildExport({ subject, chapters, requested: wanted, concepts, existing: existing as never, host: new URL(process.env.CMS_DATABASE_URL ?? LOCAL_CMS_READER_URL).hostname });
  });
  const tag = (chapters.length ? chapters : wanted).join('-');
  const file = opt('--out') ?? join(homedir(), 'WitoScope/ContentResearch/Math/micro-concepts/phase2/exports', `concepts-${out.exported_at.slice(0, 10)}-${tag}.json`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(out, null, 1) + '\n');
  console.log(`discovery export (${out.source}, read-only): ${out.concepts.length} concepts in ${new Set(out.concepts.map((c) => c.chapter_id)).size} chapter(s); `
    + `${Object.values(out.existing).reduce((a, x) => a + x.length, 0)} existing micro-concepts`);
  for (const c of out.concepts) console.log(`  ${c.code ?? '   '} ${c.concept_id} C${c.class} (range ${c.class_low}–${c.class_high}) ${c.name}: ${out.existing[c.concept_id]?.length ?? 0} existing`);
  console.log(`→ ${file}`);
} catch (e) { console.error(`discovery export failed: ${(e as Error).message}`); code = 1; }
finally { await sql.end(); }
process.exit(code);
