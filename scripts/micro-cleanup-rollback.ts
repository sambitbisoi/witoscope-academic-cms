// Roll back the Math micro-concept clean-up (scripts/micro-cleanup.ts) from the backup taken just before it.
//
//   npx tsx scripts/micro-cleanup-rollback.ts --before-db <local db> [--out <folder>] [--dry-run] [--confirm-real]
//
// --before-db: a LOCAL database restored from the backup taken right before the clean-up (e.g. restore.sh <dump> cms_micro_before).
// Target: the LOCAL database (LOCAL_CMS_DB) or the real project (--env-file=.env.real … --confirm-real).
// Only the tables the clean-up writes are compared, and only the rows that differ are put back; anything else written since
// (other tables, other rows) is left alone. Nothing is deleted except the misconception links the clean-up added:
//   cms_question_mapping_links   links the clean-up added → marked removed; links it marked removed → live again; link state
//                                columns (state, reason, resolved MCR) back to the backup
//   cms_discovery_groups         status / decision / note / result MCR / review edits back (rejected groups → pending again)
//   cms_micro_concepts           name / status / approval back (retired MCRs → their status before)
//   cms_question_micro_concepts  hand links re-pointed back to their MCR
//   cms_micro_concept_misconceptions  rows the clean-up added → deleted (listed in the audit row)
//   cms_micro_class_levels       hand values (manual_*) back; the calculated values recalculate at commit
//   cms_questions                level back; cms_question_versions tier back
// One audit row per table (target catalogue, action edit_catalogue, by 'micro clean-up rollback') listing what was put back.
// A re-run finds nothing to change.
import type postgres from 'postgres';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { assertCmsOwner, connect, takeLease, targetUrl } from './lib/db.ts';
import { LOCAL_CMS_OWNER_PASSWORD } from './local-bootstrap.ts';

type Tx = postgres.TransactionSql;
const args = process.argv.slice(2);
const opt = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const beforeDb = opt('--before-db'); const outDir = resolve(opt('--out') ?? '.');
if (!beforeDb || !/^cms_[a-z0-9_]+$/.test(beforeDb)) { console.error('give --before-db <local database restored from the backup>'); process.exit(1); }
const dry = args.includes('--dry-run');
const url = targetUrl(); const host = new URL(url).hostname;
const target = host === '127.0.0.1' || host === 'localhost' ? `local ${new URL(url).pathname.slice(1)}` : 'REAL';
if (target === 'REAL' && !dry && !args.includes('--confirm-real')) { console.error('Real project: add --confirm-real (after a --dry-run).'); process.exit(1); }
if (target === `local ${beforeDb}`) { console.error('the target is the backup copy itself'); process.exit(1); }
const BY = 'micro clean-up rollback';

const bsql = connect(`postgres://cms_owner:${LOCAL_CMS_OWNER_PASSWORD}@127.0.0.1:55422/${beforeDb}`);
const sql = connect(url);
await assertCmsOwner(sql);
const key = (r: Record<string, unknown>, cols: string[]) => cols.map((c) => String(r[c])).join('|');
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
async function both(q: (s: typeof sql) => Promise<Record<string, unknown>[]>) { return { b: await q(bsql), a: await q(sql) }; }

// ---------------------------------------------------------------- what differs (read only)
const plan: Record<string, unknown> = {};
// links: compare every link row (ids are permanent): new rows, rows whose removal or state differs
const LC = ['removed_at', 'removed_by', 'state', 'state_reason', 'resolved_micro_id', 'resolved_via', 'state_at'];
const links = await both((s) => s`select link_id, removed_at, removed_by, state, state_reason, resolved_micro_id, resolved_via, state_at from cms.cms_question_mapping_links`);
const lb = new Map(links.b.map((r) => [String(r.link_id), r]));
const newLinks = links.a.filter((r) => !lb.has(String(r.link_id)) && r.removed_at === null).map((r) => Number(r.link_id));
const linkBack = links.a.filter((r) => lb.has(String(r.link_id)) && LC.some((c) => !same(r[c], lb.get(String(r.link_id))![c]))).map((r) => lb.get(String(r.link_id))!);
plan.links = { new_to_remove: newLinks.length, put_back: linkBack.length };
// groups
const GC = ['status', 'decided_by', 'decided_at', 'note', 'result_micro_id', 'review_edits'];
const groups = await both((s) => s`select group_pk, status, decided_by, decided_at, note, result_micro_id, review_edits from cms.cms_discovery_groups`);
const gb = new Map(groups.b.map((r) => [String(r.group_pk), r]));
const groupBack = groups.a.filter((r) => gb.has(String(r.group_pk)) && GC.some((c) => !same(r[c], gb.get(String(r.group_pk))![c]))).map((r) => ({ before: gb.get(String(r.group_pk))!, now: r }));
plan.groups = groupBack.length;
// micro-concepts
const MC = ['name', 'statement', 'type', 'status', 'updated_at', 'approved_at', 'approved_by'];
const micros = await both((s) => s`select micro_id, name, statement, type, status, updated_at, approved_at, approved_by from cms.cms_micro_concepts`);
const mb = new Map(micros.b.map((r) => [String(r.micro_id), r]));
const microBack = micros.a.filter((r) => mb.has(String(r.micro_id)) && MC.some((c) => !same(r[c], mb.get(String(r.micro_id))![c]))).map((r) => ({ before: mb.get(String(r.micro_id))!, now: r }));
plan.micro_concepts = microBack.length;
// hand links: rows only in one side, paired by question and role
const hand = await both((s) => s`select question_id, micro_id, role from cms.cms_question_micro_concepts`);
const hb = new Set(hand.b.map((r) => key(r, ['question_id', 'micro_id']))), ha = new Set(hand.a.map((r) => key(r, ['question_id', 'micro_id'])));
const onlyB = hand.b.filter((r) => !ha.has(key(r, ['question_id', 'micro_id']))), onlyA = hand.a.filter((r) => !hb.has(key(r, ['question_id', 'micro_id'])));
const handBack = onlyA.map((r) => ({ question_id: r.question_id as string, now: r.micro_id as string, back: onlyB.find((x) => x.question_id === r.question_id && x.role === r.role)?.micro_id as string | undefined }));
if (handBack.some((h) => !h.back)) throw new Error(`hand links without a pair in the backup: ${handBack.filter((h) => !h.back).map((h) => h.question_id).join(', ')}`);
plan.hand_links = handBack.length;
// misconception links added
const mis = await both((s) => s`select micro_id, misconception_id from cms.cms_micro_concept_misconceptions`);
const misB = new Set(mis.b.map((r) => key(r, ['micro_id', 'misconception_id'])));
const misAdded = mis.a.filter((r) => !misB.has(key(r, ['micro_id', 'misconception_id'])));
plan.misconception_links_added = misAdded.length;
// class levels: hand values
const CL = ['manual_value', 'manual_by', 'manual_at', 'manual_note'];
const lv = await both((s) => s`select key, class, manual_value, manual_by, manual_at, manual_note from cms.cms_micro_class_levels`);
const lvb = new Map(lv.b.map((r) => [key(r, ['key', 'class']), r]));
const lvBack = lv.a.filter((r) => CL.some((c) => !same(r[c], lvb.get(key(r, ['key', 'class']))?.[c] ?? null)))
  .map((r) => ({ key: r.key as string, class: Number(r.class), before: lvb.get(key(r, ['key', 'class'])) ?? { manual_value: null, manual_by: null, manual_at: null, manual_note: null } }));
plan.class_levels = lvBack.length;
// question level and version tier
const ql = await both((s) => s`select question_id, level from cms.cms_questions where subject = 'math'`);
const qlb = new Map(ql.b.map((r) => [String(r.question_id), r.level]));
const levelBack = ql.a.filter((r) => qlb.has(String(r.question_id)) && !same(r.level, qlb.get(String(r.question_id)))).map((r) => ({ id: r.question_id as string, level: qlb.get(String(r.question_id)) as number | null, now: r.level }));
const vt = await both((s) => s`select v.version_id, v.tier from cms.cms_question_versions v join cms.cms_questions q on q.question_id = v.question_id where q.subject = 'math'`);
const vtb = new Map(vt.b.map((r) => [String(r.version_id), r.tier]));
const tierBack = vt.a.filter((r) => vtb.has(String(r.version_id)) && !same(r.tier, vtb.get(String(r.version_id)))).map((r) => ({ id: Number(r.version_id), tier: vtb.get(String(r.version_id)) as string | null }));
plan.question_levels = levelBack.length; plan.version_tiers = tierBack.length;
await bsql.end({ timeout: 5 });
console.log(`target: ${target}${dry ? ' (dry run: rolled back)' : ''} · backup copy ${beforeDb}`);
console.log(JSON.stringify(plan));
const total = newLinks.length + linkBack.length + groupBack.length + microBack.length + handBack.length + misAdded.length + lvBack.length + levelBack.length + tierBack.length;
if (!total) { console.log('nothing to put back'); await sql.end(); process.exit(0); }

// ---------------------------------------------------------------- put back, one transaction (a few thousand rows at most)
const lease = await takeLease({ kind: 'script', holder: `micro clean-up rollback (pid ${process.pid})`, note: 'roll back the Math micro-concept clean-up', minutes: 30 });
class Dry extends Error {}
try {
  await sql.begin(async (tx: Tx) => {
    await tx`set local statement_timeout = '10min'`;
    const [cfg] = await tx`select value #>> '{}' as admin from cms.cms_config where key = 'admin_user_id'`;
    const audit = (table: string, id: string, diff: unknown) =>
      tx`insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_label)
         values ('catalogue', ${table}, ${id}, 'edit_catalogue', 'rollback of the Math micro-concept clean-up (Sambit 30 Dec 2026)', ${tx.json(diff as never)}, ${BY})`;
    // links: the added ones out of the way first (unique primary / position), then the old ones back
    if (newLinks.length) await tx`update cms.cms_question_mapping_links set removed_at = now(), removed_by = ${cfg!.admin} where link_id in ${tx(newLinks)} and removed_at is null`;
    for (let i = 0; i < linkBack.length; i += 1000) {
      const rows = linkBack.slice(i, i + 1000).map((r) => ({ id: Number(r.link_id), removed_at: r.removed_at, removed_by: r.removed_by, state: r.state, state_reason: r.state_reason,
        resolved_micro_id: r.resolved_micro_id, resolved_via: r.resolved_via, state_at: r.state_at }));
      await tx`update cms.cms_question_mapping_links l set removed_at = x.removed_at, removed_by = x.removed_by, state = x.state, state_reason = x.state_reason,
                 resolved_micro_id = x.resolved_micro_id, resolved_via = x.resolved_via, state_at = x.state_at
               from jsonb_to_recordset(${tx.json(rows as never)}) as x(id bigint, removed_at timestamptz, removed_by uuid, state text, state_reason text, resolved_micro_id text, resolved_via text, state_at timestamptz)
               where l.link_id = x.id`;
    }
    if (newLinks.length + linkBack.length) await audit('cms_question_mapping_links', 'micro clean-up', { added_links_removed: newLinks, links_put_back: linkBack.map((r) => Number(r.link_id)) });
    // micro-concepts before groups (an accepted group needs a live MCR)
    for (const m of microBack) {
      const b = m.before;
      await tx`update cms.cms_micro_concepts set name = ${b.name as string}, statement = ${b.statement as string}, type = ${b.type as string}, status = ${b.status as string},
                 updated_at = ${b.updated_at as Date}, approved_at = ${b.approved_at as Date}, approved_by = ${b.approved_by as string} where micro_id = ${b.micro_id as string}`;
      await audit('cms_micro_concepts', b.micro_id as string, Object.fromEntries(MC.filter((c) => !same(m.now[c], b[c])).map((c) => [c, { before: m.now[c], after: b[c] }])));
    }
    for (const g of groupBack) {
      const b = g.before;
      await tx`update cms.cms_discovery_groups set status = ${b.status as string}, decided_by = ${b.decided_by as string}, decided_at = ${b.decided_at as Date}, note = ${b.note as string},
                 result_micro_id = ${b.result_micro_id as string}, review_edits = ${b.review_edits === null ? null : tx.json(b.review_edits as never)} where group_pk = ${b.group_pk as number}`;
      await audit('cms_discovery_groups', `G${b.group_pk}`, Object.fromEntries(GC.filter((c) => !same(g.now[c], b[c])).map((c) => [c, { before: g.now[c], after: b[c] }])));
    }
    // the group trigger re-checks links when a status changes: put the link state columns back once more, as in the backup
    for (let i = 0; i < linkBack.length; i += 1000) {
      const rows = linkBack.slice(i, i + 1000).map((r) => ({ id: Number(r.link_id), state: r.state, state_reason: r.state_reason, resolved_micro_id: r.resolved_micro_id, resolved_via: r.resolved_via, state_at: r.state_at }));
      await tx`update cms.cms_question_mapping_links l set state = x.state, state_reason = x.state_reason, resolved_micro_id = x.resolved_micro_id, resolved_via = x.resolved_via, state_at = x.state_at
               from jsonb_to_recordset(${tx.json(rows as never)}) as x(id bigint, state text, state_reason text, resolved_micro_id text, resolved_via text, state_at timestamptz)
               where l.link_id = x.id and (l.state, l.resolved_micro_id) is distinct from (x.state, x.resolved_micro_id)`;
    }
    for (const h of handBack) {
      await tx`update cms.cms_question_micro_concepts set micro_id = ${h.back!}, updated_at = now() where question_id = ${h.question_id} and micro_id = ${h.now}`;
      await audit('cms_question_micro_concepts', h.question_id, { micro_id: { before: h.now, after: h.back } });
    }
    for (const r of misAdded) await tx`delete from cms.cms_micro_concept_misconceptions where micro_id = ${r.micro_id as string} and misconception_id = ${r.misconception_id as string}`;
    if (misAdded.length) await audit('cms_micro_concept_misconceptions', 'micro clean-up', { deleted_added_links: misAdded });
    for (const l of lvBack) {
      const b = l.before;
      await tx`update cms.cms_micro_class_levels set manual_value = ${b.manual_value as string}, manual_by = ${b.manual_by as string}, manual_at = ${b.manual_at as Date}, manual_note = ${b.manual_note as string}
               where key = ${l.key} and class = ${l.class}`;
    }
    if (lvBack.length) await audit('cms_micro_class_levels', 'micro clean-up', { manual_values_put_back: lvBack.map((l) => ({ key: l.key, class: l.class, manual_value: l.before.manual_value })) });
    for (const q of levelBack) await tx`update cms.cms_questions set level = ${q.level} where question_id = ${q.id}`;
    if (levelBack.length) await audit('cms_questions', 'micro clean-up', { level_put_back: levelBack });
    for (const t of tierBack) await tx`update cms.cms_question_versions set tier = ${t.tier} where version_id = ${t.id}`;
    if (tierBack.length) await audit('cms_question_versions', 'micro clean-up', { tier_put_back: tierBack });
    if (dry) throw new Dry();
  });
  console.log('put back.');
} catch (e) { if (!(e instanceof Dry)) throw e; console.log('dry run: rolled back, nothing written'); }
finally { await lease.release(); await sql.end({ timeout: 5 }); }
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, `micro-cleanup-rollback-${dry ? 'dry-' : ''}${new Date().toISOString().slice(0, 16).replace(/[:T-]/g, '')}.json`), JSON.stringify({ target, plan, newLinks, linkBack: linkBack.map((r) => r.link_id) }, null, 1));
