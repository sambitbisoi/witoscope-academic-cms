// 0092 Review screen + display mapping, against a LOCAL copy of real data (LOCAL_CMS_DB=<copy>, e.g. a restored backup with 0092).
// Expected values come from plain SQL on the same copy; every write happens in a transaction that is rolled back.
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertLocal, LOCAL_SUPERUSER_URL } from '../scripts/local-bootstrap.ts';

assertLocal(LOCAL_SUPERUSER_URL);
const su = postgres(LOCAL_SUPERUSER_URL, { max: 1, onnotice: () => {} });
class RollBack extends Error {}
let ADMIN = '';
let has0092 = false;
let hasData = false;

/** Run fn as `authenticated` with the given user, then roll back. */
async function as<T>(uid: string, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  let out!: T;
  await su.begin(async (tx) => {
    await tx.unsafe(`set local role authenticated`);
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: uid, role: 'authenticated' })}, true)`;
    out = await fn(tx);
    throw new RollBack();
  }).catch((e) => { if (!(e instanceof RollBack)) throw e; });
  return out;
}
/** An expected error inside the test transaction: run it in a savepoint so the transaction goes on; returns the message. */
const fails = (tx: postgres.TransactionSql, text: string, params: unknown[] = []) =>
  tx.savepoint((sp) => sp.unsafe(text, params as never[])).then(() => null, (e: Error) => e.message);
const j = async <T>(tx: postgres.TransactionSql, text: string, params: unknown[] = []) => ((await tx.unsafe(text, params as never[]))[0] as unknown as { j: T }).j;

beforeAll(async () => {
  has0092 = (await su`select 1 from cms.cms_schema_migrations where file_name = '0092_review_screen.sql'`).length > 0;
  const [c] = await su`select value #>> '{}' as uid from cms.cms_config where key = 'admin_user_id'`;
  ADMIN = c?.uid ?? '';
  hasData = has0092 && ((await su`select count(*)::int as n from cms.cms_micro_concepts m join cms.cms_concepts c using (concept_id) where c.subject = 'grammar'`)[0]!.n > 0);
});
afterAll(async () => { await su.end(); });

const needData = () => { if (!hasData) console.warn('review-screen.db: skipped (needs a copy of real data with 0092)'); return hasData; };

describe('0092 review screen', () => {
  it('reads are admin only (an app user gets 42501)', async () => {
    if (!needData()) return;
    for (const q of [`select cms.cms_review_chapters('math', 5)`, `select cms.cms_review_chapter('math', 5, 1)`, `select cms.cms_review_unplaced('math', 5)`]) {
      const err = await as('00000000-0000-0000-0000-0000000000aa', (tx) => tx.savepoint((sp) => sp.unsafe(q)).then(() => null, (e: { code: string }) => e.code));
      expect(err, q).toBe('42501');
    }
  });

  it('class filter: only questions of the selected class (level, else class)', async () => {
    if (!needData()) return;
    // an English micro-concept whose primary questions span two or more classes
    const [pick] = await su`select p.item_id from cms.cms_review_primary p where p.subject = 'grammar' and p.retired_at is null and p.item_id is not null
                             group by p.item_id having count(distinct p.class) >= 2 order by p.item_id limit 1`;
    const item = pick!.item_id as string;
    const byClass = await su`select p.class, count(*)::int as n from cms.cms_review_primary p join cms.cms_questions q using (question_id)
                              where p.item_id = ${item} and p.retired_at is null group by p.class order by p.class`;
    await as(ADMIN, async (tx) => {
      for (const bc of byClass) {
        const one = await j<{ total: number; questions: { class: number; question_id: string }[] }>(tx, `select cms.cms_review_item_questions('grammar', $1, $2) j`, [item, bc.class]);
        expect(one.total).toBe(bc.n);
        expect(one.questions.every((q) => q.class === bc.class)).toBe(true);
        const [chk] = await tx`select count(*)::int as bad from cms.cms_questions q where q.question_id = any(${one.questions.map((x) => x.question_id)}) and coalesce(q.level, q.class) <> ${bc.class}`;
        expect(chk!.bad).toBe(0);
      }
    });
  });

  it('the per-item lookup agrees with cms_review_primary (sample of Math, English and Science items)', async () => {
    if (!needData()) return;
    const items = await su`(select 'math' as s, item_id from cms.cms_review_primary where subject = 'math' and item_id is not null group by item_id order by count(*) desc limit 15)
                     union all (select 'math', item_id from cms.cms_review_primary where subject = 'math' and item_id like 'MCR-%' group by item_id limit 5)
                     union all (select 'grammar', item_id from cms.cms_review_primary where subject = 'grammar' and item_id is not null group by item_id limit 10)
                     union all (select 'science', item_id from cms.cms_review_primary where subject = 'science' and item_id is not null group by item_id limit 10)`;
    for (const it of items) {
      const [a] = await su`select coalesce(array_agg(question_id order by question_id), '{}') as ids from cms.cms_review_primary where subject = ${it.s} and item_id = ${it.item_id} and retired_at is null`;
      const [b] = await su`select cms.cms_review_item_ids(${it.s}, ${it.item_id}, null, true) as ids`;   // all classes: only the pop-up's per-class counts use this
      expect(b!.ids, `${it.s} ${it.item_id}`).toEqual(a!.ids);
    }
  });

  it('chapters: numbered by first appearance (names trimmed, case ignored); one chapter loads alone with counts; Unplaced lists what the mapping leaves out', async () => {
    if (!needData()) return;
    await as(ADMIN, async (tx) => {
      const top = await tx`select item_id, count(*)::int as n, count(*) filter (where v.status <> 'approved')::int as open
                             from cms.cms_review_primary p join cms.cms_questions q using (question_id)
                             join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version
                            where p.subject = 'grammar' and p.class = 3 and p.item_id is not null and p.retired_at is null
                            group by item_id order by count(*) desc, item_id limit 4`;
      const rows = [
        { row: 2, class: 3, chapter: 'Ch B', topic: 'T1', item: top[1]!.item_id },
        { row: 3, class: 3, chapter: 'Ch A', topic: 'T2', item: top[0]!.item_id },
        { row: 4, class: 3, chapter: ' ch b ', topic: 'T3', item: top[3]!.item_id },   // same chapter as row 2
      ];
      await tx`select cms.cms_display_map_save('grammar', 'test.xlsx', ${tx.json(rows)}, 'db test')`;
      const L = await j<{ chapters: { no: number; name: string; n_items: number; n_topics: number }[]; item_chapter: number | null }>(tx,
        `select cms.cms_review_chapters('grammar', 3, $1) j`, [top[0]!.item_id]);
      expect(L.chapters).toEqual([{ no: 1, name: 'Ch B', n_items: 2, n_topics: 2 }, { no: 2, name: 'Ch A', n_items: 1, n_topics: 1 }]);
      expect(L.item_chapter).toBe(2);
      const none = await j<{ item_chapter: number | null }>(tx, `select cms.cms_review_chapters('grammar', 3, $1) j`, [top[2]!.item_id]);
      expect(none.item_chapter).toBeNull();
      const C1 = await j<{ n_chapters: number; rows: { item_id: string; topic: string; n: number; open: number; description: string | null; attrs: Record<string, unknown> }[] }>(tx,
        `select cms.cms_review_chapter('grammar', 3, 1) j`);
      expect(C1.n_chapters).toBe(2);
      expect(C1.rows.map((r) => [r.item_id, r.topic, r.n, r.open])).toEqual([[top[1]!.item_id, 'T1', top[1]!.n, top[1]!.open], [top[3]!.item_id, 'T3', top[3]!.n, top[3]!.open]]);
      expect(C1.rows[0]!.attrs).toHaveProperty('concept');
      const C2 = await j<{ rows: { item_id: string }[] }>(tx, `select cms.cms_review_chapter('grammar', 3, 2) j`);
      expect(C2.rows.map((r) => r.item_id)).toEqual([top[0]!.item_id]);
      const U = await j<{ no_primary: number; items: { item_id: string; n: number }[] }>(tx, `select cms.cms_review_unplaced('grammar', 3) j`);
      expect(U.items.find((u) => u.item_id === top[2]!.item_id)?.n).toBe(top[2]!.n);
      expect(U.items.some((u) => [top[0], top[1], top[3]].some((t) => t!.item_id === u.item_id))).toBe(false);
      const [np] = await tx`select count(*)::int as n from cms.cms_review_primary where subject = 'grammar' and class = 3 and item_id is null and retired_at is null`;
      expect(U.no_primary).toBe(np!.n);
    });
  });

  it('Achiever view: per-item L4 + L5 counts; the chapter view lists exactly those questions, in list order, paged', async () => {
    if (!needData()) return;
    await as(ADMIN, async (tx) => {
      const ADV = `case q.subject when 'math' then v.tier in ('Achiever', 'Super Achiever') when 'grammar' then v.question_level in (4, 5) else v.science_question_type in (4, 5) end`;
      // three English items of class 5 with L4/L5 questions, mapped in one chapter in a chosen order
      const top = await tx.unsafe(`select p.item_id, count(*)::int as n from cms.cms_review_primary p join cms.cms_questions q using (question_id)
                                     join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version
                                    where p.subject = 'grammar' and p.class = 5 and p.retired_at is null and p.item_id is not null and coalesce(${ADV}, false)
                                    group by p.item_id order by count(*) desc, p.item_id limit 3`);
      const [none] = await tx.unsafe(`select p.item_id from cms.cms_review_primary p join cms.cms_questions q using (question_id)
                                        join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version
                                       where p.subject = 'grammar' and p.class = 5 and p.retired_at is null and p.item_id is not null
                                       group by p.item_id having bool_and(not coalesce(${ADV}, false)) order by p.item_id limit 1`);
      const order = [top[2]!.item_id, none!.item_id, top[0]!.item_id, top[1]!.item_id];
      await tx`select cms.cms_display_map_save('grammar', 'adv.xlsx', ${tx.json(order.map((item, k) => ({ row: k + 2, class: 5, chapter: 'Ch', topic: 'T', item })))}, 'db test')`;
      const C = await j<{ rows: { item_id: string; n_adv: number }[] }>(tx, `select cms.cms_review_chapter('grammar', 5, 1) j`);
      expect(C.rows.map((r) => r.n_adv)).toEqual([top[2]!.n, 0, top[0]!.n, top[1]!.n]);
      const total = top.reduce((a, t) => a + (t.n as number), 0);
      const A = await j<{ total: number; order: { question_id: string; item_id: string }[]; questions: { question_id: string; question_level: number }[] }>(tx,
        `select cms.cms_review_chapter_advanced('grammar', 5, 1, 0, 500) j`);
      expect(A.total).toBe(total);
      expect([...new Set(A.order.map((o) => o.item_id))]).toEqual([top[2]!.item_id, top[0]!.item_id, top[1]!.item_id]);   // list order; the item with none is skipped
      expect(A.questions.every((q) => q.question_level === 4 || q.question_level === 5)).toBe(true);
      expect(new Set(A.questions.map((q) => q.question_id))).toEqual(new Set(A.order.map((o) => o.question_id)));
      // paging: pages join up to the same order
      const p1 = await j<{ order: { question_id: string }[] }>(tx, `select cms.cms_review_chapter_advanced('grammar', 5, 1, 0, 5) j`);
      const p2 = await j<{ order: { question_id: string }[] }>(tx, `select cms.cms_review_chapter_advanced('grammar', 5, 1, 5, 5) j`);
      expect([...p1.order, ...p2.order].map((o) => o.question_id)).toEqual(A.order.slice(0, 10).map((o) => o.question_id));
      const err = await fails(tx, `set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000aa"}', true); select cms.cms_review_chapter_advanced('grammar', 5, 1)`);
      expect(err).toMatch(/Only the CMS admin/);
    });
  });

  it('upload checks: duplicates and bad rows block; unknown, other-subject and retired IDs are skipped and listed', async () => {
    if (!needData()) return;
    const [good] = await su`select item_id from cms.cms_review_items where subject = 'grammar' and live order by item_id limit 1`;
    const [good2] = await su`select item_id from cms.cms_review_items where subject = 'grammar' and live order by item_id offset 1 limit 1`;
    const [math] = await su`select item_id from cms.cms_review_items where subject = 'math' and live order by item_id limit 1`;
    const [retired] = await su`select item_id from cms.cms_review_items where subject = 'grammar' and not live limit 1`;
    const base = [
      { row: 2, class: 1, chapter: 'C', topic: 'T', item: good!.item_id },
      { row: 3, class: '2', chapter: 'C', topic: 'T', item: good!.item_id.toLowerCase() },      // same ID, other class: fine
      { row: 4, class: 1, chapter: 'C', topic: 'T', item: 'MCR-9999' },                       // unknown
      { row: 5, class: 1, chapter: 'C', topic: 'T', item: math!.item_id },                    // belongs to Math
      ...(retired ? [{ row: 6, class: 1, chapter: 'C', topic: 'T', item: retired.item_id }] : []),
    ];
    await as(ADMIN, async (tx) => {
      const ok = await j<{ can_save: boolean; n_ready: number; n_unknown: number; n_retired: number; problems: { row: number; state: string; note: string }[] }>(tx, `select cms.cms_display_map_check('grammar', $1::jsonb) j`, [base]);
      expect(ok.can_save).toBe(true);
      expect(ok.n_ready).toBe(2);
      expect(ok.n_unknown).toBe(2);
      expect(ok.problems.find((p) => p.row === 5)?.note).toBe('Belongs to Math');
      if (retired) expect(ok.n_retired).toBe(1);
      const bad = await j<{ can_save: boolean; n_duplicate: number; n_bad: number }>(tx, `select cms.cms_display_map_check('grammar', $1::jsonb) j`, [[
        ...base, { row: 7, class: 1, chapter: 'D', topic: 'U', item: good!.item_id }, { row: 8, class: 9, chapter: 'C', topic: 'T', item: good2!.item_id },
        { row: 9, class: 1, chapter: '', topic: 'T', item: good2!.item_id }]]);
      expect(bad).toMatchObject({ can_save: false, n_duplicate: 2, n_bad: 2 });
      const refused = await fails(tx, `select cms.cms_display_map_save('grammar', 'x', $1::jsonb, null)`, [[...base, { row: 7, class: 1, chapter: 'D', topic: 'U', item: good!.item_id }]]);
      expect(refused).toMatch(/Not saved: 2 duplicate/);
    });
  });

  it('save replaces the whole subject mapping: new upload current, old one kept, audited, skipped IDs stored', async () => {
    if (!needData()) return;
    const items = await su`select item_id from cms.cms_review_items where subject = 'grammar' and live order by item_id limit 3`;
    await as(ADMIN, async (tx) => {
      const r1 = await j<{ upload_id: number; n_rows: number }>(tx, `select cms.cms_display_map_save('grammar', 'one.xlsx', $1::jsonb, null) j`,
        [items.map((i, k) => ({ row: k + 2, class: 1, chapter: 'C', topic: 'T', item: i.item_id }))]);
      const r2 = await j<{ upload_id: number; n_rows: number; skipped: unknown[] }>(tx, `select cms.cms_display_map_save('grammar', 'two.xlsx', $1::jsonb, 'second') j`,
        [[{ row: 2, class: 4, chapter: 'C', topic: 'T', item: items[0]!.item_id }, { row: 3, class: 4, chapter: 'C', topic: 'T', item: 'MCR-9999' }]]);
      expect(r1.n_rows).toBe(3);
      expect(r2).toMatchObject({ n_rows: 1 });
      expect(r2.skipped).toHaveLength(1);
      const ups = await tx`select upload_id, is_current from cms.cms_display_map_uploads where upload_id in (${r1.upload_id}, ${r2.upload_id}) order by upload_id`;
      expect(ups.map((u) => u.is_current)).toEqual([false, true]);
      const [{ n }] = await tx`select count(*)::int as n from cms.cms_display_map_rows where upload_id = ${r1.upload_id}` as unknown as [{ n: number }];
      expect(n).toBe(3);   // history kept
      const [audit] = await tx`select field_diff from cms.cms_reviews where target_table = 'cms_display_map_uploads' and target_id = ${String(r2.upload_id)}`;
      expect(audit!.field_diff.mapping).toEqual({ before: { upload_id: r1.upload_id, n_rows: 3 }, after: { upload_id: r2.upload_id, n_rows: 1 } });
      const exp = await j<{ rows: { class: number; item: string }[] }>(tx, `select cms.cms_display_map_export('grammar') j`);
      expect(exp.rows).toEqual([expect.objectContaining({ class: 4, item: items[0]!.item_id })]);
    });
  });

  it('browsing only: the screen has no approve or reject function, and its reads change nothing', async () => {
    if (!needData()) return;
    const fns = await su`select p.proname, p.provolatile from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                          where n.nspname = 'cms' and p.proname like 'cms\\_review\\_%' and p.proname not like 'cms\\_review\\_queue%' order by 1`;
    expect(fns.map((f) => f.proname)).toEqual(['cms_review_cards', 'cms_review_chapter', 'cms_review_chapter_advanced', 'cms_review_chapters', 'cms_review_item_ids', 'cms_review_item_info',
      'cms_review_item_questions', 'cms_review_question_info', 'cms_review_search', 'cms_review_unplaced']);
    expect(fns.every((f) => f.provolatile === 's')).toBe(true);   // stable: no writes possible
  });

  it('search: question ID → its subject, class and primary; item ID → the item', async () => {
    if (!needData()) return;
    const [q] = await su`select p.question_id, p.subject, p.class, p.item_id from cms.cms_review_primary p where p.subject = 'math' and p.item_id is not null and p.retired_at is null limit 1`;
    await as(ADMIN, async (tx) => {
      const r = await j<{ questions: { question_id: string; subject: string; class: number; item_id: string }[] }>(tx, `select cms.cms_review_search($1) j`, [q!.question_id.toLowerCase()]);
      expect(r.questions).toEqual([expect.objectContaining({ question_id: q!.question_id, subject: q!.subject, class: q!.class, item_id: q!.item_id })]);
      const r2 = await j<{ items: { item_id: string }[] }>(tx, `select cms.cms_review_search($1) j`, [q!.item_id]);
      expect(r2.items.map((i) => i.item_id)).toContain(q!.item_id);
    });
  });
});
