// Q46 (Sambit, 30 Nov 2026): import the English gold set as gold questions (bank gold, never publishable), IDs GE<class>-NNN as
// given, Approved, one audit row each (as Math gold: created_from seed, cms_gold_meta.use). Mapping: scripts/lib/english-gold.ts.
//
//   npm run import:english-gold -- --file ~/WitoScope/ContentResearch/English/Generation/docs/english-gold-set-v0.3.json [--dry-run] [--confirm-real]
//   Real project: npx tsx --env-file=.env.real scripts/import-english-gold.ts --file … --dry-run, then --confirm-real.
//
// One transaction (48 questions), under the work lease. Re-runnable: a question already in the CMS with the same content is
// unchanged; one whose content differs is reported and left as it is (a change to gold is decided by hand, not by a re-run).
// Refuses the whole file if any question has a problem (file or database: concept, item, item type, setting, topic).
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { assertCmsOwner, connect, takeLease, targetUrl, type Lease, type Sql } from './lib/db.ts';
import { mapGold, type GoldRecord, type GoldSet } from './lib/english-gold.ts';

const args = process.argv.slice(2);
const opt = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] ?? null : null; };
const file = opt('--file');
if (!file) { console.error('usage: npm run import:english-gold -- --file <english-gold-set.json> [--dry-run] [--confirm-real]'); process.exit(1); }
const path = resolve(file.replace(/^~/, homedir()));
const dryRun = args.includes('--dry-run');
const url = targetUrl(), host = new URL(url).hostname;
const target = host === '127.0.0.1' || host === 'localhost' ? (new URL(url).pathname === '/cms_rehearsal' ? 'rehearsal' : 'local') : 'real';
if (target === 'real' && !dryRun && !args.includes('--confirm-real')) { console.error('Refused: a real-project import needs a dry run first, then --confirm-real.'); process.exit(1); }
export const BY_LABEL = 'gold importer';
class DryRollback extends Error {}

const raw = readFileSync(path);
const set = JSON.parse(raw.toString('utf8')) as GoldSet;
const sha = createHash('sha256').update(raw).digest('hex');
const m = mapGold(set);
console.log(`import:english-gold ${path.replace(homedir(), '~')} (sha ${sha.slice(0, 12)}) → ${target}${dryRun ? ' (dry run)' : ''}`);
console.log(`file: ${set.set} · ${set.date} · ${set.questions.length} questions · status "${set.status}"`);
if (m.unmapped.length) console.log(`  not mapped (kept in the file only): ${m.unmapped.join(', ')}`);
if (m.reordered.length) console.log(`  True/False put in the CMS order True, False: ${m.reordered.join(', ')}`);
if (m.problems.length) { for (const x of m.problems) console.log(`  ✗ ${x}`); console.error(`Refused: ${m.problems.length} problem(s) in the file; nothing written.`); process.exit(1); }

/** Database checks: every reference exists and is usable; the topic and its chapter come from the central concept. */
async function placement(s: Sql, recs: GoldRecord[]) {
  const problems: string[] = [];
  const concepts = new Map((await s`select concept_id, topic_id, status, subject from cms.cms_concepts where concept_id = any(${[...new Set(recs.flatMap((r) => r.concepts.map((c) => c.concept_id)))]})`)
    .map((r) => [r.concept_id as string, r]));
  const items = new Map((await s`select misconception_id, status from cms.cms_misconceptions where misconception_id = any(${[...new Set(recs.flatMap((r) => [r.misconception_id, ...r.wrong.map((w) => w.misconception_id)]).filter((x): x is string => !!x))]})`)
    .map((r) => [r.misconception_id as string, r.status as string]));
  const types = new Map((await s`select item_type_id, status from cms.cms_item_types`).map((r) => [r.item_type_id as string, r.status as string]));
  const settings = new Map((await s`select setting_id, status from cms.cms_settings`).map((r) => [r.setting_id as string, r.status as string]));
  const topics = new Map((await s`select t.topic_id, t.class, t.status, t.chapter_id, ch.subject from cms.cms_topics t join cms.cms_chapters ch using (chapter_id) where t.topic_id like 'GT%'`)
    .map((r) => [r.topic_id as string, r]));
  const links = new Set((await s`select topic_id || '|' || class as k from cms.cms_topic_all_classes where topic_id like 'GT%'`).map((r) => r.k as string));
  const placed = recs.map((r) => {
    for (const c of r.concepts) {
      const k = concepts.get(c.concept_id);
      if (!k || k.subject !== 'grammar') problems.push(`${r.question_id}: concept ${c.concept_id} is not a Grammar concept in the CMS`);
      else if (k.status === 'retired') problems.push(`${r.question_id}: concept ${c.concept_id} is retired`);
    }
    for (const mid of [r.misconception_id, ...r.wrong.map((w) => w.misconception_id)].filter((x): x is string => !!x)) {
      if (!items.has(mid)) problems.push(`${r.question_id}: misconception item ${mid} is not in the CMS`);
      else if (items.get(mid) !== 'active') problems.push(`${r.question_id}: misconception item ${mid} is ${items.get(mid)}`);
    }
    if (r.item_type_id && types.get(r.item_type_id) !== 'active') problems.push(`${r.question_id}: item type ${r.item_type_id} is not an active item type`);
    if (r.setting_id && (!settings.has(r.setting_id) || settings.get(r.setting_id) === 'retired')) problems.push(`${r.question_id}: setting ${r.setting_id} is not in the CMS (or retired)`);
    const topicId = concepts.get(r.central)?.topic_id as string | undefined;
    const t = topicId ? topics.get(topicId) : undefined;
    if (!t) problems.push(`${r.question_id}: the central concept's topic ${topicId ?? '?'} is not an English topic`);
    else if (t.status !== 'active') problems.push(`${r.question_id}: topic ${topicId} is ${t.status}`);
    return { r, topic_id: topicId ?? '', chapter_id: (t?.chapter_id as string) ?? '', home_class: Number(t?.class ?? 0), linked: links.has(`${topicId}|${r.level}`) };
  });
  return { placed, problems: [...new Set(problems)] };
}

async function write(s: Sql, importId: number, p: Awaited<ReturnType<typeof placement>>['placed'][number]) {
  const r = p.r;
  const [ex] = await s`select q.question_id, q.bank, v.content_hash from cms.cms_questions q
                        join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version where q.question_id = ${r.question_id}`;
  if (ex) return ex.bank === 'gold' && ex.content_hash === r.content_hash ? 'unchanged' : 'differs';
  await s`insert into cms.cms_questions ${s({ question_id: r.question_id, bank: 'gold', subject: 'grammar', file_key: null, chapter_id: p.chapter_id, topic_id: p.topic_id,
    class: p.home_class, level: r.level, locale: 'IN', current_version: 1, approved_version: 1, setting_id: r.setting_id } as never)}`;
  const [v] = await s`insert into cms.cms_question_versions ${s({
    question_id: r.question_id, version_no: 1, status: 'approved', topic_id: p.topic_id, text: r.text, format: r.format, correct: r.correct, accepted: r.accepted,
    word_tiles: r.word_tiles, correction: r.correction, question_level: r.question_level, item_type_id: r.item_type_id,
    reading: r.reading, steps: r.steps, inhibition: r.inhibition, visual: r.visual, has_irrelevant_info: r.has_irrelevant_info, is_pure_fact: r.is_pure_fact,
    has_hidden_idea: r.has_hidden_idea, setting_familiarity: r.setting_familiarity, word_set_id: r.word_set_id, regional_item_rule: r.regional_item_rule,
    misconception_id: r.misconception_id, duration_s: r.duration_s, author_notes: r.author_notes, content_hash: r.content_hash, created_from: 'seed',
    import_id: importId, attributes_pending: true, originality_pending: false } as never)} returning version_id, attributes_pending`;
  const vid = v!.version_id;
  for (const o of r.options) await s`insert into cms.cms_version_options (version_id, part_label, position, text, is_correct) values (${vid}, '', ${o.position}, ${o.text}, ${o.is_correct})`;
  for (const c of r.concepts) await s`insert into cms.cms_version_concepts (version_id, part_label, concept_id, involvement) values (${vid}, '', ${c.concept_id}, ${c.involvement})`;
  await s`insert into cms.cms_version_solutions (version_id, slot, text) values (${vid}, 1, ${r.solution_1})`;
  for (const [i, h] of r.hints.entries()) await s`insert into cms.cms_version_hints (version_id, level, text) values (${vid}, ${i + 1}, ${h})`;
  for (const w of r.wrong) await s`insert into cms.cms_version_wrong_answers (version_id, part_label, value, option_position, tag, misconception_id, target_concept_id)
                                    values (${vid}, '', ${w.value}, ${w.position}, ${w.tag}, ${w.misconception_id}, ${w.target_concept_id})`;
  await s`insert into cms.cms_gold_meta (question_id, use, review_verdict, review_notes) values (${r.question_id}, ${r.use}, ${`approved by Sambit 29 Nov 2026 (${set.set})`}, ${r.review_notes})`;
  await s`insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_label, import_id)
          values ('question_version', 'cms_question_versions', ${`${r.question_id} v1`}, 'create', ${`${set.set}: gold, approved by Sambit 29 Nov 2026`},
                  ${s.json({ status: { before: null, after: 'approved' }, bank: 'gold', origin: 'gold set', use: r.use, file: basename(path) } as never)}, ${BY_LABEL}, ${importId})`;
  return v!.attributes_pending ? 'added (attributes pending)' : 'added';
}

const sql = connect();
let lease: Lease | null = null;
try {
  await assertCmsOwner(sql);
  lease = await takeLease({ kind: 'script', holder: `import:english-gold (pid ${process.pid})`, note: `English gold ${dryRun ? '(dry run)' : ''}` });
  const counts = async (s: Sql) => (await s<{ g: number; e: number }[]>`select (select count(*)::int from cms.cms_questions where bank = 'gold') g,
    (select count(*)::int from cms.cms_questions where bank = 'gold' and subject = 'grammar') e`)[0]!;
  const before = await counts(sql);
  const out: { id: string; result: string; topic_id: string; home_class: number; level: number; linked: boolean }[] = [];
  let after = before, blockers: unknown[] = [];
  let refused: string[] = [];
  await sql.begin(async (tx) => {
    const s = tx as unknown as Sql;
    const pl = await placement(s, m.records);
    if (pl.problems.length) { refused = pl.problems; throw new DryRollback(); }
    const [imp] = await s`insert into cms.cms_imports (kind, file_path, file_hash, options) values ('seed', ${basename(path)}, ${sha},
      ${s.json({ what: 'English gold set (Q46)', set: set.set, dry_run: dryRun } as never)}) returning import_id`;
    for (const p of pl.placed) out.push({ id: p.r.question_id, result: await write(s, Number(imp!.import_id), p), topic_id: p.topic_id, home_class: p.home_class, level: p.r.level, linked: p.linked });
    const tally = out.reduce((a: Record<string, number>, x) => (a[x.result] = (a[x.result] ?? 0) + 1, a), {});
    await s`update cms.cms_imports set finished_at = now(), result = 'ok', counts = ${s.json(tally as never)} where import_id = ${imp!.import_id}`;
    after = await counts(s);
    // what the production approval rules would say (gold is never checked by them; reported for information)
    blockers = await s`select b.* from cms.cms_approval_blockers b where b.question_id = any(${out.map((x) => x.id)})`.catch(() => []);
    if (dryRun) throw new DryRollback();
  }).catch((e) => { if (!(e instanceof DryRollback)) throw e; });
  if (refused.length) { for (const x of refused) console.log(`  ✗ ${x}`); console.error(`Refused: ${refused.length} problem(s) against the database; nothing written.`); process.exitCode = 1; }
  else {
    const tally = out.reduce((a: Record<string, number>, x) => (a[x.result] = (a[x.result] ?? 0) + 1, a), {});
    console.log(`${dryRun ? 'dry run (rolled back): ' : ''}${Object.entries(tally).map(([k, v]) => `${v} ${k}`).join(' · ')}`);
    console.log(`gold questions ${before.g} → ${after.g} (English ${before.e} → ${after.e})`);
    const off = out.filter((x) => x.home_class !== x.level);
    if (off.length) console.log(`  written for another class than the topic's home class (level ≠ class): ${off.map((x) => `${x.id} ${x.topic_id} home ${x.home_class} level ${x.level}${x.linked ? '' : ' (topic NOT linked to that class)'}`).join(' · ')}`);
    const diff = out.filter((x) => x.result === 'differs');
    if (diff.length) console.log(`  in the CMS with different content (left as it is): ${diff.map((x) => x.id).join(', ')}`);
    if ((blockers as unknown[]).length) console.log(`  production approval rules would list ${(blockers as unknown[]).length} blocker row(s) (gold is not checked by them)`);
    const dir = join(import.meta.dirname, '..', '.local-import'); mkdirSync(dir, { recursive: true });
    const rep = join(dir, `english-gold-${target}${dryRun ? '-dry-run' : ''}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '')}.json`);
    writeFileSync(rep, JSON.stringify({ target, dry_run: dryRun, file: basename(path), sha256: sha, set: set.set, before, after, reordered_true_false: m.reordered,
      questions: out, blockers }, null, 1) + '\n');
    console.log(`Report (IDs and counts only): ${rep}`);
  }
} catch (e) {
  console.error(`import:english-gold failed: ${(e as Error).message}`); process.exitCode = 1;
} finally {
  await lease?.release().catch(() => {});
  await sql.end();
}
