// Build phase 1 (Sambit, 22 Dec 2026): fill question origin and lineage (0082) from the book refs and content rows, with the
// rules of the view cms_origin_derived (as in the origin report of 22 Dec; "guessed" → unknown).
//
//   npm run origin:backfill -- --dry-run            read-only: what would be filled, by subject × origin × how made (cms_reader is enough)
//   npm run origin:backfill                         local: fill every Math question whose origin is still empty
// MATH ONLY (Sambit, 22 Dec 2026): Science and English have no micro-concepts; their origin is deferred and their rows are never
// touched (the database function skips them too). The run stops loudly if any Science / English row has an origin field set.
//   npx tsx --env-file=.env.real scripts/origin-backfill.ts --dry-run, then --confirm-real   (real; under the work lease)
//   --refresh   also re-derive filled questions (not set by hand, not clones); each change is audited (origin_set)
//
// Units of --batch questions (default 1,000), each its own transaction on a fresh connection (the real pooler drops long
// transactions). Idempotent: a re-run fills only what is still empty. Each Math unit recalculates the class levels at commit.
// At the end: cms_config.origin_backfill = {at, counts} and one audit row (origin_backfill). Report: .local-import/ (IDs only).
import { mkdirSync, writeFileSync } from 'node:fs';
import { analyzeTables } from './lib/analyze.ts';
import { join } from 'node:path';
import { assertCmsOwner, connect, freshConnections, takeLease, targetUrl, urlRole, type Lease } from './lib/db.ts';

const args = process.argv.slice(2);
const opt = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] ?? null : null; };
const dryRun = args.includes('--dry-run');
const refresh = args.includes('--refresh');
const batch = Number(opt('--batch') ?? 1000);
const url = targetUrl(), host = new URL(url).hostname;
const target = host === '127.0.0.1' || host === 'localhost' ? `local (${new URL(url).pathname.slice(1)})` : 'real';
if (target === 'real' && !dryRun && !args.includes('--confirm-real')) { console.error('Refused: a real-project back-fill needs a dry run first, then --confirm-real.'); process.exit(1); }

type Row = { subject: string; bank: string; live: boolean; origin: string; made_how: string; n: number };
const summarySql = (filledOnly: boolean) => `
  select q.subject, q.bank, q.retired_at is null as live, ${filledOnly ? 'q.origin' : 'coalesce(q.origin, d.origin)'} as origin,
         ${filledOnly ? 'q.made_how' : 'coalesce(q.made_how, d.made_how)'} as made_how, count(*)::int as n
    from cms.cms_questions q join cms.cms_origin_derived d on d.question_id = q.question_id
   where q.subject = 'math'
   group by 1, 2, 3, 4, 5 order by 1, 2, 3 desc, 4, 5`;
const extraSql = `
  select count(*) filter (where q.origin is null)::int as empty,
         count(*) filter (where q.origin is null and d.book_page is not null)::int as would_page,
         count(*) filter (where q.origin is null and d.parent_source_ref is not null)::int as with_source_item,
         count(*) filter (where q.origin_by_hand)::int as by_hand, count(*) filter (where q.parent_question_id is not null)::int as clones
    from cms.cms_questions q join cms.cms_origin_derived d on d.question_id = q.question_id
   where q.subject = 'math'`;
// Science and English rows: must stay untouched (Math-only scope); counted before and after as a guard
const otherSql = `select count(*)::int as n, count(*) filter (where origin is not null or made_how is not null or book_citations <> '[]' or book_class is not null
    or book_page is not null or parent_question_id is not null or parent_source_ref is not null or origin_by_hand or shape_key is not null)::int as set
  from cms.cms_questions where subject <> 'math'`;
const print = (title: string, rows: Row[]) => {
  console.log(title);
  for (const r of rows) console.log(`  ${r.subject.padEnd(8)} ${r.bank.padEnd(10)} ${(r.live ? 'live' : 'retired').padEnd(8)} ${String(r.origin).padEnd(8)} ${String(r.made_how).padEnd(13)} ${String(r.n).padStart(6)}`);
};

const sql = connect();
let lease: Lease | null = null;
const t0 = Date.now();
try {
  const before = (await sql.unsafe(summarySql(false))) as unknown as Row[];
  const [extra] = await sql.unsafe(extraSql);
  if (dryRun) {
    print(`origin:backfill → ${target} (dry run, read only as ${urlRole(url)}): origin and how made after the fill (filled values kept)`, before);
    const [oth] = await sql.unsafe(otherSql);
    console.log(`  Math empty now: ${extra!.empty} · would get a page: ${extra!.would_page}`
      + ` · with a book item ${extra!.with_source_item} · set by hand ${extra!.by_hand} · clones ${extra!.clones}`);
    console.log(`  Science + English: ${oth!.n} questions, ${oth!.set} with any origin field set (must be 0; they are not touched)`);
  } else {
    await assertCmsOwner(sql);
    lease = await takeLease({ kind: 'script', holder: `origin:backfill (pid ${process.pid})`, note: `question origin back-fill${refresh ? ' (refresh)' : ''}` });
    const ids = (await sql<{ question_id: string; subject: string }[]>`
      select question_id, subject from cms.cms_questions where subject = 'math' and (origin is null or ${refresh}) and not origin_by_hand and parent_question_id is null
       order by subject, question_id`);
    const run = freshConnections();
    const totals = { filled: 0, changed: 0, units: 0 };
    for (const subject of ['math']) {   // Math only (Sambit, 22 Dec 2026): Science and English are deferred
      const list = ids.filter((r) => r.subject === subject).map((r) => r.question_id);
      for (let i = 0; i < list.length; i += batch) {
        const unit = list.slice(i, i + batch);
        const tu = Date.now();
        const res = await run(`${subject} ${i + 1}–${i + unit.length}`, async (s) =>
          (await s`select cms.cms_origin_fill(${unit}::text[], ${refresh}, 'origin:backfill') as r`)[0]!.r as { filled: number; changed: number });
        totals.filled += res.filled; totals.changed += res.changed; totals.units++;
        console.log(`  ${subject} ${i + 1}–${i + unit.length}: ${res.filled} filled, ${res.changed} changed (${Date.now() - tu} ms)`);
        if (totals.units === 1) await analyzeTables(sql);   // fix 4: the new values change the statistics at once (22 Dec: stale stats → 27–99 s units)
      }
    }
    await analyzeTables(sql);
    const after = (await sql.unsafe(summarySql(true))) as unknown as Row[];
    const [oth] = await sql.unsafe(otherSql);
    if (oth!.set !== 0) throw new Error(`${oth!.set} Science / English questions have an origin field set; the back-fill is Math only. Stop and check.`);
    const counts = Object.fromEntries(after.map((r) => [`${r.subject}|${r.bank}|${r.live ? 'live' : 'retired'}|${r.origin}|${r.made_how}`, r.n]));
    await sql.begin(async (tx) => {
      await tx`insert into cms.cms_config (key, value) values ('origin_backfill', ${tx.json({ at: new Date().toISOString(), refresh, ...totals, counts } as never)})
               on conflict (key) do update set value = excluded.value`;
      await tx`insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_label)
               values ('question_version', 'cms_questions', 'origin-backfill', 'origin_backfill', ${`back-fill from book refs and content rows${refresh ? ' (refresh)' : ''}`},
                       ${tx.json({ ...totals, counts } as never)}, 'origin:backfill')`;
    });
    print(`origin:backfill → ${target}: ${totals.filled} filled, ${totals.changed} changed in ${totals.units} units (${((Date.now() - t0) / 1000).toFixed(1)} s)`, after);
    const [lv] = await sql`select last_result, recalc_at from cms.cms_levels_state`;
    console.log(`  class levels recalculated at ${lv!.recalc_at}: ${JSON.stringify(lv!.last_result)}`);
    const dir = join(import.meta.dirname, '..', '.local-import'); mkdirSync(dir, { recursive: true });
    const out = join(dir, `origin-backfill-${target.split(' ')[0]}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '')}.json`);
    writeFileSync(out, JSON.stringify({ target, refresh, totals, before, after }, null, 1) + '\n');
    console.log(`Report (counts only): ${out}`);
  }
} catch (e) {
  console.error(`origin:backfill failed: ${(e as Error).message}`); process.exitCode = 1;
} finally {
  await lease?.release().catch(() => {});
  await sql.end();
}
