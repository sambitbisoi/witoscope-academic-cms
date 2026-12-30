// Science concept import (0085): checks and write against THIS repo's local database as cms_owner; every test is one rolled-back
// transaction (0085 is applied inside it when missing). Files are synthetic (our own words), built around a local Science topic.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { diffFingerprints, fingerprint, maxId } from '../scripts/lib/fingerprint.ts';
import { HEAD, toCsv } from '../scripts/lib/science-concepts-build.ts';
import { checkAgainstDb, type MapEntry, parseInputs, writeImport } from '../scripts/lib/science-concepts.ts';
import { assertLocal, LOCAL_CMS_OWNER_URL } from '../scripts/local-bootstrap.ts';

assertLocal(LOCAL_CMS_OWNER_URL);
const sql = postgres(LOCAL_CMS_OWNER_URL, { max: 1, onnotice: () => {} });
type Tx = postgres.TransactionSql;
class Done extends Error {}
const M0085 = readFileSync(join(import.meta.dirname, '..', 'db', 'migrations', '0085_science_concept_import.sql'), 'utf8');
const inRollback = (fn: (tx: Tx) => Promise<void>) => sql.begin(async (tx) => {
  const [k] = await tx`select pg_get_constraintdef(oid) d from pg_constraint where conname = 'cms_imports_kind_check'`;
  if (!String(k?.d ?? '').includes('science_concepts')) await tx.unsafe(M0085);
  await fn(tx); throw new Done();
}).catch((e) => { if (!(e instanceof Done)) throw e; });
const S = (tx: Tx) => tx as never;

/** a local Science topic with rows of its home class under one prefix, a class it is not linked to, and the next row number */
let T: { topic_id: string; class: number; chapter_id: string; strand_id: string; prefix: string; next: number; unlinked: number; anyRow: string };
beforeAll(async () => {
  const [r] = await sql`select t.topic_id, t.class, t.chapter_id, c.strand_id, regexp_replace(min(r.row_id), '[0-9]{3}$', '') as prefix, min(r.row_id) as any_row,
      (select min(k) from generate_series(1, 6) k where not exists (select 1 from cms.cms_topic_classes x where x.topic_id = t.topic_id and x.class = k)
          and not exists (select 1 from cms.cms_topic_class_proposals x where x.topic_id = t.topic_id and x.class = k)) as unlinked
    from cms.cms_topics t join cms.cms_chapters c using (chapter_id) join cms.cms_content_rows r on r.topic_id = t.topic_id and r.row_class = t.class
   where c.subject = 'science' and t.status = 'active' and t.topic_kind = 'normal' and r.row_id ~ '^C[1-6]-[A-Z0-9]{2,4}-[0-9]{3}$'
   group by t.topic_id, t.class, t.chapter_id, c.strand_id having count(*) >= 2 order by t.topic_id limit 1`;
  const [m] = await sql`select max(substring(row_id from '([0-9]{3})$')::int) as m from cms.cms_content_rows where row_id like ${r!.prefix + '%'}`;
  // a free number below the highest used for some prefix of this class (numbers are never reused, so it must be refused)
  const [g] = await sql`select p, (select min(k) from generate_series(1, mx) k where not exists (select 1 from cms.cms_content_rows c where c.row_id = p || lpad(k::text, 3, '0'))) as k
    from (select regexp_replace(row_id, '[0-9]{3}$', '') p, max(substring(row_id from '([0-9]{3})$')::int) mx from cms.cms_content_rows where row_id like ${r!.prefix.slice(0, 3) + '%'} group by 1) x
   where exists (select 1 from generate_series(1, mx) k where not exists (select 1 from cms.cms_content_rows c where c.row_id = p || lpad(k::text, 3, '0'))) order by p limit 1`;
  T = { topic_id: r!.topic_id, class: r!.class, chapter_id: r!.chapter_id, strand_id: r!.strand_id, prefix: r!.prefix, next: Number(m!.m) + 1, unlinked: r!.unlinked, anyRow: r!.any_row };
  gapId = g ? `${g.p}${String(g.k).padStart(3, '0')}` : null;
  if (!T.unlinked || T.next > 990) throw new Error('local data does not fit this test');
});
afterAll(async () => { await sql.end(); });

let gapId: string | null = null;
const id = (n: number) => `${T.prefix}${String(n).padStart(3, '0')}`;
function files(o: { rowIds?: string[]; chapterName?: string } = {}) {
  const c = String(T.class);
  const ids = o.rowIds ?? [id(T.next), id(T.next + 1), id(T.next + 2), id(T.next + 3)];
  const row = (rid: string, pid: string, key: string, text: string) => HEAD.rows.map((k) => ({ row_id: rid, proposed_id: pid, topic_key: key, row_class: c, type: 'Fact', chapter_role: 'Core',
    content: text, picture_question: 'false', question_use: 'OK', confidence: 'high', notes: `test ${pid}`, core: pid === 'NEW-T-02' ? 'false' : pid === 'NEW-T-03' ? '' : 'true' } as Record<string, string>)[k] ?? '');
  return parseInputs({
    chapters: toCsv(HEAD.chapters, [['NEWCH-T', o.chapterName ?? 'Test chapter for the concept import', T.strand_id]]),
    topics: toCsv(HEAD.topics, [['NEWC-T1', 'NEWC-T1;NEWC-T9', '', 'Test topic one', 'NEWCH-T', c, c, 'test'], ['NEWC-T2', 'NEWC-T2', '', 'Test topic two', T.chapter_id, c, c, ''],
      [T.topic_id, `${T.topic_id};NEWC-T3`, T.topic_id, '', '', '', `${c};${T.unlinked}`, '']]),
    rows: toCsv(HEAD.rows, [row(ids[0]!, 'NEW-T-01', 'NEWC-T1', 'A bicycle has two wheels and pedals.'), row(ids[1]!, 'NEW-T-02', 'NEWC-T1', 'A letter needs a stamp before it is posted.'),
      row(ids[2]!, 'NEW-T-03', 'NEWC-T2', 'A helmet protects the head when cycling.'), row(ids[3]!, 'NEW-T-04', T.topic_id, 'A kite rises when the wind is strong.')]),
  });
}
const opts = { dryRun: false, gitCommit: 'test', reason: 'test import' };
const ALLOWED = ['cms_chapters', 'cms_topics', 'cms_topic_classes', 'cms_topic_order', 'cms_chapter_order', 'cms_topic_class_proposals', 'cms_content_rows', 'cms_key_reservations', 'cms_work_lease'];

describe('import:science-concepts against the local CMS', () => {
  it('checks pass and the plan gives the next chapter and one contiguous ST block', async () => {
    await inRollback(async (tx) => {
      const inp = files();
      expect(inp.stops).toEqual([]);
      const db = await checkAgainstDb(S(tx), inp, null);
      expect(db.stops).toEqual([]);
      const [x] = await tx`select (select max(substr(chapter_id, 3)::int) from cms.cms_chapters where chapter_id like 'SC%') sc,
        greatest((select max(substr(topic_id, 3)::int) from cms.cms_topics where topic_id ~ '^ST[0-9]{4}$'), (select coalesce(max(last_no), 0) from cms.cms_key_reservations where kind = 'topic' and prefix = 'ST')) st`;
      expect(db.plan.fresh.map((e) => e.id)).toEqual([`SC${Number(x!.sc) + 1}`, `ST${String(Number(x!.st) + 1).padStart(4, '0')}`, `ST${String(Number(x!.st) + 2).padStart(4, '0')}`]);
      expect(db.plan.topicBlock).toMatchObject({ mode: 'reserve', count: 2 });
      expect(db.plan.proposals).toEqual([expect.objectContaining({ topic_id: T.topic_id, class: T.unlinked })]);
    });
  });

  it('writes chapters, topics, links, order, a proposal and rows with the frozen IDs, audited; nothing else changes; a re-run writes nothing', async () => {
    await inRollback(async (tx) => {
      const inp = files();
      const first = await checkAgainstDb(S(tx), inp, null);
      const frozen: MapEntry[] = first.plan.fresh;
      const before = await fingerprint(S(tx));
      const upTo = { cms_reviews: { col: 'review_id', max: await maxId(S(tx), 'cms_reviews', 'review_id') }, cms_imports: { col: 'import_id', max: await maxId(S(tx), 'cms_imports', 'import_id') } };
      const db = await checkAgainstDb(S(tx), inp, frozen);
      expect(db.stops).toEqual([]);
      const r = await writeImport(S(tx), inp, db.plan, opts);
      expect(r.inserted).toMatchObject({ chapters: 1, topics: 2, topic_links: 2, proposals: 1, rows: 4, imports: 1, reservations: 1 });
      expect(diffFingerprints(before, await fingerprint(S(tx), { upTo }), ALLOWED)).toEqual([]);
      const [sc, t1, t2] = frozen.map((e) => e.id);
      const topics = await tx`select topic_id, chapter_id, class, name from cms.cms_topics where topic_id = any(${[t1!, t2!]}) order by topic_id`;
      expect(topics.map((t) => [t.topic_id, t.chapter_id, t.class, t.name])).toEqual([[t1, sc, T.class, 'Test topic one'], [t2, T.chapter_id, T.class, 'Test topic two']]);
      const rows = await tx`select row_id, topic_id, chapter_id, source, originality_result, import_id, content_hash, core, core_status from cms.cms_content_rows where row_id = any(${inp.rows.map((x) => x.row_id)}) order by row_id`;
      expect(rows.map((x) => [x.topic_id, x.chapter_id, x.source, x.originality_result, Number(x.import_id)])).toEqual([[t1, sc, 'Claude-added', null, r.importId], [t1, sc, 'Claude-added', null, r.importId],
        [t2, T.chapter_id, 'Claude-added', null, r.importId], [T.topic_id, T.chapter_id, 'Claude-added', null, r.importId]]);
      expect(rows.every((x) => /^[0-9a-f]{64}$/.test(x.content_hash))).toBe(true);
      const core = new Map(rows.map((x) => [x.row_id, [x.core, x.core_status]]));
      expect(inp.rows.map((x) => core.get(x.row_id))).toEqual([[true, 'draft'], [false, 'draft'], [null, null], [true, 'draft']]);
      const [imp] = await tx`select counts -> 'created' c from cms.cms_imports where import_id = ${r.importId}`;
      expect(imp!.c).toEqual({ chapters: [sc], topics: [t1, t2], rows: inp.rows.map((x) => x.row_id), proposals: [`${T.topic_id}|${T.unlinked}`] });
      const [a] = await tx`select (select count(*)::int from cms.cms_reviews where import_id = ${r.importId} and target_table = 'cms_content_rows' and action = 'create') rows_audited,
        (select count(*)::int from cms.cms_reviews where by_label = 'import:science-concepts' and target_table = 'cms_topics' and action = 'create' and target_id = any(${[t1!, t2!]})) topics_audited,
        (select count(*)::int from cms.cms_topic_order where topic_id = any(${[t1!, t2!]})) ordered,
        (select count(*)::int from cms.cms_chapter_order where chapter_id = ${sc!}) chapter_ordered,
        (select status from cms.cms_topic_class_proposals where topic_id = ${T.topic_id} and class = ${T.unlinked}) proposal,
        (select status from cms.cms_key_reservations where kind = 'topic' and prefix = 'ST' and first_no = ${Number(t1!.slice(2))}) reservation`;
      expect(a).toEqual({ rows_audited: 4, topics_audited: 2, ordered: 2, chapter_ordered: 1, proposal: 'proposed', reservation: 'used' });
      // re-run
      const again = await checkAgainstDb(S(tx), inp, frozen);
      expect(again.stops).toEqual([]);
      expect(again.plan).toMatchObject({ skippedRows: inp.rows.map((x) => x.row_id), skippedTopics: [t1, t2], skippedChapters: [sc], proposals: [] });
      const r2 = await writeImport(S(tx), inp, again.plan, opts);
      expect(r2.inserted).toMatchObject({ chapters: 0, topics: 0, rows: 0, imports: 0, reviews: 0 });
    });
  }, 180_000);   // fingerprints of every cms table before and after: ~40 s on a copy of real

  it('refuses when a frozen topic ID is taken or no longer the next block', async () => {
    await inRollback(async (tx) => {
      const inp = files();
      const frozen = (await checkAgainstDb(S(tx), inp, null)).plan.fresh;
      // someone creates a topic in between: the CMS would now give the next number to them
      await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: (await tx`select value #>> '{}' v from cms.cms_config where key = 'admin_user_id'`)[0]!.v, role: 'authenticated' })}, true)`;
      await tx`select cms.cms_save_curriculum(${tx.json({ kind: 'topic', action: 'create', fields: { chapter_id: T.chapter_id, class: T.class, name: 'Someone else\'s topic' } } as never)})`;
      const db = await checkAgainstDb(S(tx), inp, frozen);
      expect(db.stops.join('\n')).toMatch(/frozen IDs are free.*is already "Someone else's topic"/);
      // an ID below the block: also a clash
      const shifted = frozen.map((e) => (e.kind === 'topic' ? { ...e, id: `ST${String(Number(e.id.slice(2)) + 5).padStart(4, '0')}` } : e));
      expect((await checkAgainstDb(S(tx), inp, shifted)).stops.join('\n')).toMatch(/neither held by an open ST reservation nor the next free block/);
    });
  });

  it('accepts topic IDs held by an open reservation (reserved beforehand with npm run keys)', async () => {
    await inRollback(async (tx) => {
      const inp = files();
      await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: (await tx`select value #>> '{}' v from cms.cms_config where key = 'admin_user_id'`)[0]!.v, role: 'authenticated' })}, true)`;
      const [res] = await tx`select cms.cms_reserve_keys(${tx.json({ kind: 'topic', prefix: 'ST', count: 2, purpose: 'test: science concepts' } as never)}) r`;
      const r = res!.r as { first: string; last: string };
      const fresh = (await checkAgainstDb(S(tx), inp, null)).plan.fresh;
      const frozen = fresh.map((e) => (e.kind === 'topic' ? { ...e, id: e.key === 'NEWC-T1' ? r.first : r.last } : e));
      const db = await checkAgainstDb(S(tx), inp, frozen);
      expect(db.stops).toEqual([]);
      expect(db.plan.topicBlock).toMatchObject({ mode: 'reserved', first: r.first, last: r.last });
      expect((await writeImport(S(tx), inp, db.plan, opts)).inserted).toMatchObject({ topics: 2, reservations: 0 });
    });
  });

  it('refuses row IDs that exist, sit below the highest used, use an unknown code, and a chapter name already used', async () => {
    await inRollback(async (tx) => {
      const [ch] = await tx`select name from cms.cms_chapters where chapter_id = ${T.chapter_id}`;
      const inp = files({ rowIds: [T.anyRow, gapId ?? id(T.next + 5), `C${T.class}-QQ9-001`, id(T.next)], chapterName: String(ch!.name) });
      expect(inp.stops).toEqual([]);
      const t = (await checkAgainstDb(S(tx), inp, null)).stops.join('\n');
      expect(t).toMatch(new RegExp(`${T.anyRow} already exists`));
      if (gapId) expect(t).toMatch(new RegExp(`${gapId} \\(highest used`));
      expect(t).toMatch(/QQ9-… has no rows in the CMS/);
      expect(t).toMatch(/chapter names are new/);
    });
  });

  it('a new chapter\'s strand can be changed later on the chapter form (cms_save_curriculum update), then ordered in its new strand', async () => {
    await inRollback(async (tx) => {
      const inp = files();
      const frozen = (await checkAgainstDb(S(tx), inp, null)).plan.fresh;
      const db = await checkAgainstDb(S(tx), inp, frozen);
      await writeImport(S(tx), inp, db.plan, opts);
      const sc = frozen[0]!.id;
      const [other] = await tx`select strand_id from cms.cms_strands where subject = 'science' and strand_id <> ${T.strand_id} order by strand_id limit 1`;
      // db.plan.admin is set: the import used it; the chapter form saves the same way
      await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: db.plan.admin, role: 'authenticated' })}, true)`;
      await tx`select cms.cms_save_curriculum(${tx.json({ kind: 'chapter', action: 'update', id: sc, fields: { strand_id: other!.strand_id }, reason: 'test: move strand' } as never)})`;
      const [c] = await tx`select strand_id from cms.cms_chapters where chapter_id = ${sc}`;
      expect(c!.strand_id).toBe(other!.strand_id);
      const [a] = await tx`select count(*)::int n from cms.cms_reviews where target_table = 'cms_chapters' and target_id = ${sc} and action <> 'create' and field_diff ? 'strand_id'`;
      expect(a!.n).toBe(1);
      const old = (await tx`select o.chapter_id from cms.cms_chapter_order o join cms.cms_chapters h on h.chapter_id = o.chapter_id and h.strand_id = o.strand_id
                             where o.class = ${T.class} and o.strand_id = ${other!.strand_id} order by o.position`).map((x) => x.chapter_id as string);
      expect(old).not.toContain(sc);   // its old order row points to the old strand: it is unordered in the new strand until reordered
      await tx`select cms.cms_save_order(${tx.json({ subject: 'science', class: T.class, lists: [{ level: 'chapter', parent_id: other!.strand_id, ids: [...old, sc] }] } as never)})`;
      const [o] = await tx`select strand_id, position from cms.cms_chapter_order where chapter_id = ${sc} and class = ${T.class}`;
      expect(o).toEqual({ strand_id: other!.strand_id, position: old.length + 1 });
    });
  });
});
