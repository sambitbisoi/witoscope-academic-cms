// npm run mapping:load — load a question → micro-concept mapping run (migration 0081; Sambit 20 Dec 2026, Part A).
//   npm run mapping:load -- --run claude|gemini --links <file> [--review-flags <file>] [--group G15] [--dir <folder>] [--dry-run (default) | --write [--confirm-real]]
//                           [--active | --inactive] [--model-name <id>] [--report <json>]
//   --dry-run (default)  READS ONLY (works as cms_reader, in a READ ONLY transaction): checks the files, then the library keys,
//                        their text hashes and the question versions against the database, and reports what the load would
//                        write. Writes nothing.
//   --write              writes, as cms_owner, under the work lease, one transaction per batch group (fresh connection each,
//                        as the real pooler needs). Any database that is not this repo's local container also needs
//                        --confirm-real. Add-only: a question already mapped in the run is left alone (a re-run writes nothing).
//   --active/--inactive  default: claude active (the mapping in use), gemini inactive (a second opinion). A question that
//                        already has an active mapping keeps it.
//   --model-name <id>    the run's model id, set by hand (e.g. claude-sonnet-5-5); stored with model_name_source 'by_hand'.
//                        Without it the id is read from runs/*/meta.json and the driver files ('run_files'), else left empty.
//                        A run that exists with no id gets it (audited); a different id is refused.
//   --group G15          only the questions whose own concept is in batch group 15 (data/concept_group.json, v4 groups).
//   --links <file>       REQUIRED (no fallback to the R1 files; Sambit 21 Dec 2026): the run's links file by path, named links-<model>…json (Sambit 21 Dec 2026: the re-map files loader/links-<model>-r2.json); its
//                        low-confidence file is read from beside it; snapshots and data/ from --dir (default: the folder above loader/).
//   --review-flags <file>  the review flags made by npm run mapping:flags (cross-group re-map: primary changed). Checked against this
//                        run's files (R2 run id and each flagged question's primary), printed (per model, union, look first, and that no
//                        flagged question has a stale version or changed text) and stored add-only, keyed by question.
// Low-confidence questions are stored as "to review" with their tentative links and get no links. Each written unit's
// counts are compared with the dry-run plan; a difference stops the run (exit 3).
import { execFileSync } from 'node:child_process';
import { analyzeTables } from './lib/analyze.ts';
import { writeFileSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { assertRole, connect, freshConnections, type Lease, takeLease, targetUrl, urlRole } from './lib/db.ts';
import { buildPlan, type DryReport, dryRun, fileProblems, fileSha, groupOf, linksArgProblem, loadWorld, modelIdAction, type PlanQuestion, payload, questionIssues, readInput } from './lib/mapping.ts';
import { type FlagFile, flagFileProblems, flagPayload, type Model } from './lib/mappingFlags.ts';

const args = process.argv.slice(2);
const opt = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] ?? null : null);
const model = opt('--run');
const linksArg = opt('--links') ? resolve(opt('--links')!) : null;
const dir = linksArg ? resolve(opt('--dir') ?? dirname(dirname(linksArg))) : '';
const flagsArg = opt('--review-flags') ? resolve(opt('--review-flags')!) : null;
const write = args.includes('--write'), confirmReal = args.includes('--confirm-real');
const groupArg = opt('--group'), group = groupArg ? groupOf(groupArg) : null;
const host = new URL(targetUrl()).hostname, local = host === '127.0.0.1' || host === 'localhost';
if (!model || !['claude', 'gemini'].includes(model)) { console.error('usage: npm run mapping:load -- --run claude|gemini --links <links-<model>…json> [--review-flags <file>] [--group G15] [--write [--confirm-real]]'); process.exit(1); }
{ const lp = linksArgProblem(linksArg, model); if (lp) { console.error(lp); process.exit(1); } }
if (groupArg && group == null) { console.error(`--group ${groupArg}: give a batch group such as G15`); process.exit(1); }
if (args.includes('--dry-run') && write) { console.error('Give --dry-run or --write, not both.'); process.exit(1); }
if (write && !local && !confirmReal) { console.error(`Refusing to write to ${host} without --confirm-real.`); process.exit(1); }
const active = args.includes('--active') ? true : args.includes('--inactive') ? false : model === 'claude';

const inp = readInput(dir, model, { modelName: opt('--model-name'), linksFile: linksArg });
const report: Record<string, unknown> = { target: local ? 'local' : 'REAL', mode: write ? 'write' : 'dry_run', run: inp.runLabel, model_name: inp.modelName, model_name_source: inp.modelNameSource, group: group ? `G${group}` : 'all', dir, at: new Date().toISOString() };
const saveReport = () => { const p = opt('--report'); if (p) writeFileSync(p, JSON.stringify(report, null, 1)); };
const problems = fileProblems(inp);
console.log(`mapping load → ${local ? 'local' : 'REAL'} (${write ? 'WRITE' : 'DRY RUN, reads only'}) run ${inp.runLabel} (${active ? 'active' : 'inactive'}), ${group ? `group G${group}` : 'all groups'}; model id: ${inp.modelName ? `${inp.modelName} (${inp.modelNameSource === 'by_hand' ? 'set by hand with --model-name' : 'read from the run files'})` : '(not in runs/*/meta.json or the driver file, no --model-name: left empty)'}`);
if (problems.length) { console.log(`STOP: the files fail ${problems.length} check(s):`); for (const p of problems.slice(0, 30)) console.log(`  ✗ ${p}`); report.stops = problems; saveReport(); process.exit(2); }
const plan: ReturnType<typeof buildPlan> & { flags?: ReturnType<typeof flagPayload>; flagsSource?: unknown } = buildPlan(inp, { group });
// review flags (Sambit 21 Dec 2026): checked against the whole run, stored for the questions of this load
let flagQids = new Set<string>();
if (flagsArg) {
  const ff = JSON.parse(readFileSync(flagsArg, 'utf8')) as FlagFile;
  const full = new Map(buildPlan(inp, {}).questions.map((q) => [q.question_id, q]));
  const fp = flagFileProblems(ff, model as Model, inp.runLabel, full);
  if (fp.length) { console.log(`STOP: the review-flag file fails ${fp.length} check(s):`); for (const p of fp.slice(0, 30)) console.log(`  ✗ ${p}`); report.stops = fp; saveReport(); process.exit(2); }
  const inPlan = new Set(plan.questions.map((q) => q.question_id));
  const mine = ff.flags.filter((f) => inPlan.has(f.question_id));
  plan.flags = flagPayload(mine);
  plan.flagsSource = { file: flagsArg, sha256: fileSha(flagsArg), r1: ff.r1, r2: ff.r2 };
  flagQids = new Set(mine.map((f) => f.question_id));
  console.log(`review flags (${ff.reason_text}) from ${flagsArg}: flagged Claude ${ff.counts.claude}, Gemini ${ff.counts.gemini}, union ${ff.counts.union}; `
    + `look first: Claude ${ff.counts.look_first.claude}, Gemini ${ff.counts.look_first.gemini}; this run (${model}): ${ff.counts[model as Model]} changed, `
    + `${ff.flags.filter((f) => f.look_first_models.includes(model as Model)).length} look first; checked against this run's files: ok${group ? `; ${mine.length} in group G${group}` : ''}`);
  report.review_flags = { file: flagsArg, counts: ff.counts, in_load: mine.length };
}

type Sql = ReturnType<typeof connect>;
const world = (sql: Sql, qids: string[]) => loadWorld(sql, inp, qids, active);
const say = (r: DryReport, verb: string) => {
  console.log(`${verb}: ${r.mappings_new} question mapping(s) (${r.low_confidence} low confidence, no links), ${r.links_new} link(s): `
    + `${r.staged} staged, ${r.resolved} resolved${r.resolved_existing ? ` (${r.resolved_existing} via existing)` : ''}, ${r.review} to review; ${r.proposals_new} proposal(s)${r.discovery_groups_new ? ` (${r.discovery_groups_new} into Discovery)` : ''}; `
    + `${r.activated} active, ${r.left_inactive} inactive`);
  console.log(`  already loaded: ${r.mappings_existing} mapping(s), ${r.proposals_existing} proposal(s); flagged: ${r.flag_version} stale version, ${r.flag_text} text changed, `
    + `${r.flag_over_secondary} over the secondary setting, ${r.duplicate_dropped} with a duplicate link dropped${r.flags_new || r.flags_existing ? `; review flags ${r.flags_new} new, ${r.flags_existing} already stored` : ''}`);
  if (Object.keys(r.review_reasons).length) console.log(`  review reasons: ${Object.entries(r.review_reasons).map(([k, v]) => `${k}: ${v}`).join('; ')}`);
  if (r.missing_questions.length) console.log(`  ✗ ${r.missing_questions.length} question(s) not in the CMS: ${r.missing_questions.slice(0, 10).join(', ')}`);
};
const sum = (a: DryReport, b: DryReport): DryReport => {
  const out = { ...a } as Record<string, unknown>;
  for (const [k, v] of Object.entries(b)) {
    if (typeof v === 'number') out[k] = (a[k as keyof DryReport] as number) + v;
    else if (Array.isArray(v)) out[k] = [...(a[k as keyof DryReport] as string[]), ...v];
    else { const o = { ...(a[k as keyof DryReport] as Record<string, number>) }; for (const [kk, vv] of Object.entries(v as Record<string, number>)) o[kk] = (o[kk] ?? 0) + vv; out[k] = o; }
  }
  return out as unknown as DryReport;
};

class NothingNew extends Error {}
let code = 0;
const qids = plan.questions.map((q) => q.question_id);
try {
  if (!write) {
    const sql = connect();
    try {
      await assertRole(sql, ['cms_owner', 'cms_reader']);
      const r = await sql.begin('read only', async (tx) => { const { w, maxSecondary, runExists, runModelName } = await world(tx as unknown as Sql, qids);
        const issues = { stale: 0, text: 0, review: 0 };
        for (const q of plan.questions) if (flagQids.has(q.question_id)) { const i = questionIssues(q, w); issues.stale += +i.stale; issues.text += +i.text; issues.review += +(i.review > 0); }
        return { r: dryRun(plan, w, maxSecondary), maxSecondary, mid: modelIdAction(runExists, runModelName, inp.modelName), runModelName, issues }; });
      say(r.r, `would write (setting mapping_max_secondary = ${r.maxSecondary})`);
      if (flagsArg) {
        const iss = r.issues;
        console.log(`  review flags: ${r.r.flags_new} new, ${r.r.flags_existing} already stored; flagged questions with a stale version: ${iss.stale}, `
          + `with a changed text: ${iss.text}, with any link to review: ${iss.review} (of ${flagQids.size})`);
        report.flag_issues = iss;
        if (iss.stale || iss.text) code = 2;
      }
      if (r.mid === 'set') console.log(`  would set the run's model id to ${inp.modelName} (${inp.modelNameSource?.replace('_', ' ')}); it has none`);
      if (r.mid === 'conflict') { console.log(`  ✗ the run has model id ${r.runModelName}; --model-name gives ${inp.modelName}: the load would stop`); code = 2; }
      report.result = r.r;
      if (r.r.missing_questions.length) code = 2;
    } finally { await sql.end(); }
  } else {
    if (urlRole() !== 'cms_owner') throw new Error('--write runs as cms_owner only');
    const sql = connect();
    let lease: Lease | null = null;
    try {
      await assertRole(sql, ['cms_owner']);
      lease = await takeLease({ kind: 'script', holder: `mapping:load (pid ${process.pid})`, note: `mapping ${inp.runLabel}${group ? ` G${group}` : ''}` });
      // nothing new (a re-run): write nothing, not even the cms_imports row (Sambit 20 Dec 2026)
      const { pre, mid } = await sql.begin('read only', async (tx) => { const { w, maxSecondary, runExists, runModelName } = await world(tx as unknown as Sql, qids);
        return { pre: dryRun(plan, w, maxSecondary), mid: modelIdAction(runExists, runModelName, inp.modelName) }; });
      if (mid === 'conflict') throw new Error(`run ${inp.runLabel} has another model id than --model-name ${inp.modelName}; nothing written`);
      if (pre.mappings_new === 0 && pre.proposals_new === 0 && pre.flags_new === 0) {
        if (mid === 'set') {
          // only the model id is new: set it (audited in cms_reviews), still no cms_imports row
          await sql.begin(async (tx) => { await tx`select cms.cms_mapping_load_batch(${tx.json(payload(inp, { questions: [], proposals: [] }, { active, importId: null, by: 'mapping:load', maxSecondary: 4 }) as never)})`; });
          console.log(`model id of ${inp.runLabel} set to ${inp.modelName} (${inp.modelNameSource?.replace('_', ' ')}); nothing else new`);
        }
        console.log(`nothing new: ${pre.mappings_existing} question mapping(s) and ${pre.proposals_existing} proposal(s) already loaded; nothing written (no cms_imports row)`);
        report.result = pre; report.model_id_set = mid === 'set';
        throw new NothingNew();
      }
      const gitCommit = (() => { try { return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return null; } })();
      const [imp] = await sql`insert into cms.cms_imports (kind, file_path, git_commit, file_hash, options)
        values ('mapping', ${inp.linksFile}, ${gitCommit}, ${inp.questionSnapshot.sha256},
                ${sql.json({ run: inp.runLabel, group: group ? `G${group}` : null, active, model_name: inp.modelName, model_name_source: inp.modelNameSource, library_snapshot: inp.librarySnapshot, question_snapshot: inp.questionSnapshot,
                             review_flags: plan.flagsSource ?? null } as never)})
        returning import_id`;
      const importId = Number(imp!.import_id);
      // units: one per batch group (questions without a group last)
      const units = new Map<string, PlanQuestion[]>();
      for (const q of plan.questions) { const k = q.batch_group ? `G${q.batch_group}` : 'no group'; units.set(k, [...(units.get(k) ?? []), q]); }
      const runUnit = freshConnections();
      let total: DryReport | null = null;
      const db: Record<string, number> = {};
      for (const [label, qs] of [...units].sort((a, b) => (groupOf(a[0]) ?? 999) - (groupOf(b[0]) ?? 999))) {
        const unitPids = new Set(qs.flatMap((q) => q.links.filter((l) => l.proposal_id).map((l) => l.proposal_id!)));
        const unitQ = new Set(qs.map((q) => q.question_id));
        const unitPlan = { questions: qs, proposals: plan.proposals.filter((p) => unitPids.has(p.proposal_id)),
          flags: (plan.flags ?? []).filter((f) => unitQ.has(f.question_id)), flagsSource: plan.flagsSource };
        const res = await runUnit(`mapping ${label}`, (s) => s.begin(async (tx) => {
          const { w, maxSecondary } = await world(tx as unknown as Sql, qs.map((q) => q.question_id));
          const expect = dryRun(unitPlan, w, maxSecondary);
          if (expect.missing_questions.length) throw new Error(`${label}: ${expect.missing_questions.length} question(s) not in the CMS (${expect.missing_questions.slice(0, 5).join(', ')})`);
          const [row] = await tx`select cms.cms_mapping_load_batch(${tx.json(payload(inp, unitPlan, { active, importId, by: 'mapping:load', maxSecondary }) as never)}) as r`;
          const got = row!.r as Record<string, number> & { review_reasons: Record<string, number> };
          const keys = ['mappings_new', 'mappings_existing', 'links_new', 'staged', 'resolved', 'review', 'activated', 'left_inactive', 'low_confidence',
            'proposals_new', 'proposals_existing', 'discovery_groups_new', 'flag_version', 'flag_text', 'flag_over_secondary', 'flags_new', 'flags_existing'] as const;
          const diff = keys.filter((k) => Number(got[k] ?? 0) !== Number(expect[k]));
          if (diff.length) throw new Error(`${label}: the load wrote other counts than the plan (${diff.map((k) => `${k} ${got[k]} vs ${expect[k]}`).join(', ')}); rolled back`);
          return { expect, got };
        }) as never) as { expect: DryReport; got: Record<string, number> };
        total = total ? sum(total, res.expect) : res.expect;
        for (const [k, v] of Object.entries(res.got)) if (typeof v === 'number') db[k] = (db[k] ?? 0) + v;
        console.log(`  ${label}: ${res.got.mappings_new} new, ${res.got.mappings_existing} already loaded, ${res.got.links_new} links (${res.got.staged} staged, ${res.got.resolved} resolved, ${res.got.review} review${res.got.merged ? `, ${res.got.merged} duplicate MCR link(s) merged` : ''})${res.got.flags_new ? `, ${res.got.flags_new} review flag(s)` : ''}`);
      }
      if (total) say(total, 'wrote');
      await analyzeTables(sql);   // fix 4 (22 Dec 2026): fresh statistics after a bulk load
      await sql`update cms.cms_imports set finished_at = now(), result = 'ok', counts = ${sql.json(db as never)} where import_id = ${importId}`;
      report.result = total; report.db = db; report.import_id = importId;
    } finally { await lease?.release().catch(() => {}); await sql.end(); }
  }
} catch (e) {
  if (!(e instanceof NothingNew)) { console.error(`mapping load failed: ${(e as Error).message}`); code = code || 1; report.error = (e as Error).message; }
}
saveReport();
process.exit(code);
