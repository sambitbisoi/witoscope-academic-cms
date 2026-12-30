// Math micro-concept clean-up (Sambit, 30 Dec 2026): apply cleanup-actions.json with the CMS's own actions.
//
//   npx tsx scripts/micro-cleanup.ts --file <cleanup-actions.json> --out <folder> [--check] [--confirm-real]
//
// Target: this repo's LOCAL database (LOCAL_CMS_DB picks a copy, e.g. cms_micro_r1), or the real project with
// `npx tsx --env-file=.env.real scripts/micro-cleanup.ts … --confirm-real`. --check reads only (what would be done, mismatches).
// Order, each unit its own transaction on a fresh connection (retried once), every unit idempotent (a re-run changes nothing):
//   1 retire_without_target  refuse (stop) when either still has a question link; else retire (group: cms_reject_discovery_group,
//                            MCR: cms_set_micro_concept_status 'retired')
//   2 merges                 cms_micro_merge(from, into) (0088: every link of every run + hand links), then retire `from` as in 1
//   3 rewords                group: cms_edit_discovery_group {name}; MCR made by an accepted group: the same on that group;
//                            other MCR: cms_micro_rename (0088)
//   4 class_removals         cms_set_class_level(key, class, 'none') for every in-scope key of the concept in the removed classes;
//                            questions whose PRIMARY micro-concept (active mapping or hand) is of that concept and whose class
//                            (level, else class override, else class) is a removed class get Level = move_questions_to_class
//                            through import:updates (question_levels.csv; audited; it re-judges their tiers)
//   keep_separate_overrides_duplicates_tab: checked never to be merged.
// Rows that do not match the database (an ID missing, retired, decided) are skipped and listed; the rest go on.
import type postgres from 'postgres';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { assertCmsOwner, connect, freshConnections, takeLease, targetUrl, type Sql } from './lib/db.ts';
import { runUpdates } from './import-updates.ts';

interface Merge { from: string; into: string; why?: string[] }
interface Actions {
  merges: Merge[]; retire_without_target: { id: string; text?: string }[]; rewords: { id: string; new_wording: string; old: string }[];
  class_removals: { concept_id: string; concept: string; remove_from_class: number; also_remove_from_classes?: number[]; move_questions_to_class: number | null; note?: string }[];
  keep_separate_overrides_duplicates_tab: string[];
}
const args = process.argv.slice(2);
const opt = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const file = opt('--file'), outDir = opt('--out');
if (!file || !outDir) { console.error('give --file <cleanup-actions.json> --out <folder>'); process.exit(1); }
const check = args.includes('--check');
const url = targetUrl(); const host = new URL(url).hostname;
const target = host === '127.0.0.1' || host === 'localhost' ? `local ${new URL(url).pathname.slice(1)}` : 'REAL';
if (target === 'REAL' && !check && !args.includes('--confirm-real')) { console.error('Real project: add --confirm-real (after the rehearsal and Sambit\'s go).'); process.exit(1); }
const A = JSON.parse(readFileSync(resolve(file), 'utf8')) as Actions;
mkdirSync(resolve(outDir), { recursive: true });
const stamp = new Date().toISOString().slice(0, 16).replace(/[:T-]/g, '');
const logPath = join(resolve(outDir), `micro-cleanup-${check ? 'check' : 'apply'}-${stamp}.json`);
const BY = 'micro clean-up (Sambit 30 Dec 2026)';
const NOTE = 'Math micro-concept clean-up, Sambit 30 Dec 2026 (cleanup-actions.json rev ' + ((A as unknown as { from_sheet_revision?: number }).from_sheet_revision ?? '?') + ')';
const log: Record<string, unknown> = { target, file: resolve(file), started: new Date().toISOString(), check };
const save = () => writeFileSync(logPath, JSON.stringify(log, null, 1));
const say = (s: string) => console.log(s);

type Tx = postgres.TransactionSql;
const asAdmin = (tx: Tx, admin: string) => tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: admin, role: 'authenticated' })}, true)`;
const isGroup = (k: string) => /^G\d+$/.test(k);
const gpk = (k: string) => Number(k.slice(1));

/** state of a key: 'live' (in the universe), 'retired' (MCR retired / group rejected), or why it is not usable */
async function keyState(tx: Tx | Sql, k: string): Promise<{ state: string; concept_id?: string }> {
  if (isGroup(k)) {
    const [g] = await tx`select g.status, g.kind, g.concept_id, g.existing_match_micro_id, r.status as run_status, c.subject,
        exists (select 1 from cms.cms_micro_level_universe u where u.key = ${k}) as live
      from cms.cms_discovery_groups g join cms.cms_discovery_runs r on r.run_id = g.run_id join cms.cms_concepts c on c.concept_id = g.concept_id where g.group_pk = ${gpk(k)}`;
    if (!g) return { state: 'missing' };
    if (g.subject !== 'math') return { state: 'not Math' };
    if (g.kind !== 'micro_concept') return { state: 'not a micro-concept group' };
    if (g.status === 'rejected') return { state: 'retired', concept_id: g.concept_id };
    if (g.live) return { state: 'live', concept_id: g.concept_id };
    return { state: g.status !== 'pending' ? `group ${g.status}` : g.existing_match_micro_id ? `recorded equal to ${g.existing_match_micro_id}` : `run ${g.run_status}` };
  }
  const [m] = await tx`select m.status, m.concept_id, c.subject from cms.cms_micro_concepts m join cms.cms_concepts c on c.concept_id = m.concept_id where m.micro_id = ${k}`;
  if (!m) return { state: 'missing' };
  if (m.subject !== 'math') return { state: 'not Math' };
  return { state: m.status === 'retired' ? 'retired' : 'live', concept_id: m.concept_id };
}
/** live question links of a key: active mapping + hand (as the CMS counts), and links in inactive runs */
async function linkCount(tx: Tx | Sql, k: string) {
  const [a] = await tx`select count(*)::int as n from cms.cms_question_micro_idents where key = ${k}`;
  const [b] = await tx`select count(*)::int as n from cms.cms_question_mapping_links l join cms.cms_question_mappings m on m.mapping_id = l.mapping_id
      left join cms.cms_mapping_proposals p on p.proposal_pk = l.proposal_pk left join cms.cms_discovery_groups g on g.group_pk = coalesce(l.group_pk, p.group_pk)
     where l.removed_at is null and coalesce(l.resolved_micro_id, l.micro_id, case when g.status in ('accepted','accepted_existing') then g.result_micro_id end,
       case when g.status = 'pending' then g.existing_match_micro_id end, case when g.group_pk is not null then 'G' || g.group_pk end, 'P' || l.proposal_pk) = ${k}`;
  return { cms: a!.n as number, all_runs: b!.n as number };
}
/** Retire a key with the CMS's own actions. An MCR that an accepted discovery group created (or was accepted as) is retired
 *  through that group's Reject (it retires the MCR it created; for "accepted as existing" it only unlinks), so no accepted
 *  group is left pointing at a retired MCR (db:verify 0075); then the MCR itself if it is still live. */
async function retire(tx: Tx, k: string, note: string) {
  if (isGroup(k)) return (await tx`select cms.cms_reject_discovery_group(${gpk(k)}, ${note}) as r`)[0]!.r;
  const groups = [];
  for (const g of await tx`select group_pk from cms.cms_discovery_groups where result_micro_id = ${k} and status in ('accepted', 'accepted_existing') order by group_pk`)
    groups.push((await tx`select cms.cms_reject_discovery_group(${g.group_pk}, ${note}) as r`)[0]!.r);
  const [m] = await tx`select status from cms.cms_micro_concepts where micro_id = ${k}`;
  const own = m!.status === 'retired' ? null : (await tx`select cms.cms_set_micro_concept_status(${k}, 'retired', ${note}) as r`)[0]!.r;
  return { groups_rejected: groups, micro: own ?? 'retired by its group' };
}

const sql = connect(url);
await assertCmsOwner(sql);
const [cfg] = await sql`select value #>> '{}' as admin from cms.cms_config where key = 'admin_user_id'`;
const admin = cfg?.admin as string;
if (!admin) throw new Error('no admin_user_id in cms_config');
say(`target: ${target}${check ? ' (check only, nothing written)' : ''} · log ${logPath}`);

// ---------------------------------------------------------------- validation (read only): skip rows that do not match
const keep = new Set(A.keep_separate_overrides_duplicates_tab);
const skipped: { action: string; row: unknown; reason: string }[] = [];
const merges: Merge[] = [], retires: string[] = [], rewords: Actions['rewords'] = [];
const fromSeen = new Set<string>(); const intoSet = new Set(A.merges.map((m) => m.into));
for (const m of A.merges) {
  if (keep.has(m.from) || keep.has(m.into)) { skipped.push({ action: 'merge', row: m, reason: 'listed in keep_separate: must not be merged' }); continue; }
  if (fromSeen.has(m.from)) { skipped.push({ action: 'merge', row: m, reason: 'from listed twice' }); continue; }
  if (intoSet.has(m.from)) { skipped.push({ action: 'merge', row: m, reason: 'from is also a survivor (chain)' }); continue; }
  fromSeen.add(m.from);
  const f = await keyState(sql, m.from), i = await keyState(sql, m.into);
  if (i.state !== 'live') { skipped.push({ action: 'merge', row: m, reason: `into ${m.into}: ${i.state}` }); continue; }
  if (f.state === 'retired') {
    const lc = await linkCount(sql, m.from);
    if (lc.all_runs === 0) { merges.push(m); continue; }   // done before (re-run): the merge is a no-op
  }
  if (f.state !== 'live' && f.state !== 'retired') { skipped.push({ action: 'merge', row: m, reason: `from ${m.from}: ${f.state}` }); continue; }
  merges.push(m);
}
for (const r of A.retire_without_target) {
  const s = await keyState(sql, r.id);
  if (s.state !== 'live' && s.state !== 'retired') { skipped.push({ action: 'retire', row: r, reason: s.state }); continue; }
  const lc = await linkCount(sql, r.id);
  if (lc.all_runs > 0) { console.error(`STOP: ${r.id} (retire without a target) still has ${lc.cms} question link(s) in the CMS, ${lc.all_runs} in all runs.`); process.exit(4); }
  retires.push(r.id);
}
for (const r of A.rewords) {
  const s = await keyState(sql, r.id);
  if (s.state !== 'live') { skipped.push({ action: 'reword', row: r, reason: s.state }); continue; }
  rewords.push(r);
}
log.skipped = skipped; save();
say(`validated: merges ${merges.length}/${A.merges.length} · retire ${retires.length}/${A.retire_without_target.length} · rewords ${rewords.length}/${A.rewords.length} · skipped ${skipped.length}`);
for (const s of skipped) say(`  skip ${s.action}: ${JSON.stringify(s.row).slice(0, 120)} — ${s.reason}`);
await sql.end({ timeout: 5 });
if (check) { log.finished = new Date().toISOString(); save(); process.exit(0); }

// ---------------------------------------------------------------- apply
const lease = await takeLease({ kind: 'script', holder: `micro clean-up (pid ${process.pid})`, note: 'Math micro-concept clean-up (merges, rewords, class removals)', minutes: 30 });
const run = freshConnections();
const t0 = Date.now();
const secs = () => `${Math.round((Date.now() - t0) / 1000)} s`;
try {
  // 1 retire without a target
  log.retire = await run('retire without target', (c) => c.begin(async (tx) => {
    await asAdmin(tx, admin);
    const out = [];
    for (const k of retires) {
      const s = await keyState(tx, k);
      if (s.state === 'retired') { out.push({ id: k, done: 'already' }); continue; }
      if ((await linkCount(tx, k)).all_runs > 0) throw new Error(`${k} has question links; stop`);
      out.push({ id: k, done: 'retired', r: await retire(tx, k, `${NOTE}: retired without a target`) });
    }
    return out;
  }));
  save(); say(`1 retire without target: ${JSON.stringify((log.retire as { id: string; done: string }[]).map((x) => `${x.id} ${x.done}`))} (${secs()})`);

  // 2 merges, 10 per unit
  const mres: unknown[] = [];
  for (let i = 0; i < merges.length; i += 10) {
    const unit = merges.slice(i, i + 10);
    const r = await run(`merges ${i + 1}–${i + unit.length}`, (c) => c.begin(async (tx) => {
      await tx`set local statement_timeout = '10min'`;
      await asAdmin(tx, admin);
      const out = [];
      for (const m of unit) {
        const note = `${NOTE}: merged ${m.from} into ${m.into}${m.why?.length ? ` (${m.why.join(', ')})` : ''}`;
        const res = (await tx`select cms.cms_micro_merge(${m.from}, ${m.into}, ${note}, ${BY}) as r`)[0]!.r;
        const s = await keyState(tx, m.from);
        const ret = s.state === 'retired' ? null : await retire(tx, m.from, note);
        out.push({ ...m, merge: res, retired: ret ? 'now' : 'already' });
      }
      return out;
    }));
    mres.push(...r);
    if ((i / 10) % 5 === 0 || i + 10 >= merges.length) say(`2 merges: ${Math.min(i + 10, merges.length)}/${merges.length} (${secs()})`);
  }
  log.merges = mres; save();

  // 3 rewords, 40 per unit
  const rres: unknown[] = [];
  for (let i = 0; i < rewords.length; i += 40) {
    const unit = rewords.slice(i, i + 40);
    const r = await run(`rewords ${i + 1}–${i + unit.length}`, (c) => c.begin(async (tx) => {
      await asAdmin(tx, admin);
      const out = [];
      for (const w of unit) {
        const note = `${NOTE}: reworded`;
        if (isGroup(w.id)) {
          out.push({ id: w.id, via: 'cms_edit_discovery_group', r: (await tx`select cms.cms_edit_discovery_group(${gpk(w.id)}, ${tx.json({ name: w.new_wording })}, ${note}) as r`)[0]!.r });
          continue;
        }
        const [g] = await tx`select group_pk from cms.cms_discovery_groups where result_micro_id = ${w.id} and status = 'accepted' limit 1`;
        if (g) out.push({ id: w.id, via: `cms_edit_discovery_group on G${g.group_pk}`, r: (await tx`select cms.cms_edit_discovery_group(${g.group_pk}, ${tx.json({ name: w.new_wording })}, ${note}) as r`)[0]!.r });
        else out.push({ id: w.id, via: 'cms_micro_rename', r: (await tx`select cms.cms_micro_rename(${w.id}, ${w.new_wording}, ${note}, ${BY}) as r`)[0]!.r });
      }
      return out;
    }));
    rres.push(...r);
  }
  log.rewords = rres; save(); say(`3 rewords: ${rres.length} (${secs()})`);

  // 4 class removals: class levels (none, manual) and the questions' Level
  const levelRows: { question_id: string; file_key: string; from: number; to: number; concept_id: string }[] = [];
  log.class_removals = await run('class removals', (c) => c.begin(async (tx) => {
    await asAdmin(tx, admin);
    const out = [];
    for (const cr of A.class_removals) {
      const classes = [cr.remove_from_class, ...(cr.also_remove_from_classes ?? [])];
      const keys = await tx`select l.key, l.class, l.manual_value, l.calc_value from cms.cms_micro_class_levels l
          join cms.cms_micro_level_universe u on u.key = l.key where u.concept_id = ${cr.concept_id} and l.in_scope and l.class in ${tx(classes)} order by l.key, l.class`;
      let set = 0, already = 0;
      for (const k of keys) {
        if (k.manual_value === 'none') { already++; continue; }
        await tx`select cms.cms_set_class_level(${k.key}, ${k.class}, 'none', ${`${NOTE}: ${cr.concept_id} is not taught in class ${k.class}`})`;
        set++;
      }
      const qs = await tx`select distinct q.question_id, q.file_key, coalesce(q.level, q.class_override, q.class) as cls
          from cms.cms_question_micro_idents i join cms.cms_micro_level_universe u on u.key = i.key
          join cms.cms_questions q on q.question_id = i.question_id and q.subject = 'math' and q.bank = 'production' and q.retired_at is null
         where i.role = 'primary' and u.concept_id = ${cr.concept_id} and coalesce(q.level, q.class_override, q.class) in ${tx(classes)} order by q.question_id`;
      if (cr.move_questions_to_class) for (const q of qs) levelRows.push({ question_id: q.question_id, file_key: q.file_key, from: Number(q.cls), to: cr.move_questions_to_class, concept_id: cr.concept_id });
      out.push({ concept_id: cr.concept_id, classes, keys: new Set(keys.map((k) => k.key)).size, levels_set_none: set, already_none: already,
                 questions_in_removed_classes: qs.length, move_to: cr.move_questions_to_class });
    }
    return out;
  }));
  save(); say(`4 class levels: ${JSON.stringify((log.class_removals as { concept_id: string; levels_set_none: number; questions_in_removed_classes: number }[]).map((x) => `${x.concept_id} none+${x.levels_set_none} q${x.questions_in_removed_classes}`))} (${secs()})`);
  const noKey = levelRows.filter((r) => !r.file_key);
  if (noKey.length) throw new Error(`questions without a file_key (import:updates works by file_key): ${noKey.map((r) => r.question_id).join(', ')}`);
  const dup = levelRows.filter((r, i) => levelRows.findIndex((x) => x.question_id === r.question_id) !== i && levelRows.find((x) => x.question_id === r.question_id)!.to !== r.to);
  if (dup.length) throw new Error(`a question would get two levels: ${dup.map((r) => r.question_id).join(', ')}`);
  const uniq = [...new Map(levelRows.map((r) => [r.question_id, r])).values()];
  log.level_moves = uniq; save();
  if (uniq.length) {
    const dir = join(resolve(outDir), `levels-${stamp}`); mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'question_levels.csv'), ['file_key,level,source_file,source_field', ...uniq.map((r) => `${r.file_key},${r.to},cleanup-actions.json,class_removals ${r.concept_id} (was ${r.from})`)].join('\n') + '\n');
    const s2 = connect(url);
    try { log.levels_import = await runUpdates(s2, dir, { only: ['question_levels.csv'], goLive: target === 'REAL', run: freshConnections() }); }
    finally { await s2.end({ timeout: 5 }); }
    save(); say(`4 question levels: ${uniq.length} question(s) → ${JSON.stringify((log.levels_import as { result: string; counts: unknown }[]).map((x) => [x.result, x.counts]))} (${secs()})`);
  } else say('4 question levels: none to move');
  log.finished = new Date().toISOString(); log.seconds = Math.round((Date.now() - t0) / 1000); save();
  say(`done in ${secs()}; log ${logPath}`);
} finally {
  await lease.release();
}
