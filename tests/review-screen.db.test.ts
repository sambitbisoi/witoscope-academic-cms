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
    const err = await as('00000000-0000-0000-0000-0000000000aa', (tx) => tx.savepoint((sp) => sp`select cms.cms_review_tree('math', 5)`).then(() => null, (e: { code: string }) => e.code));
    expect(err).toBe('42501');
  });

  it('class filter: default = only the class (level, else class); All classes = every class', async () => {
    if (!needData()) return;
    // an English micro-concept whose primary questions span two or more classes
    const [pick] = await su`select p.item_id from cms.cms_review_primary p where p.subject = 'grammar' and p.retired_at is null and p.item_id is not null
                             group by p.item_id having count(distinct p.class) >= 2 order by p.item_id limit 1`;
    const item = pick!.item_id as string;
    const byClass = await su`select p.class, count(*)::int as n from cms.cms_review_primary p join cms.cms_questions q using (question_id)
                              where p.item_id = ${item} and p.retired_at is null group by p.class order by p.class`;
    const cls = byClass[0]!.class as number;
    await as(ADMIN, async (tx) => {
      const one = await j<{ total: number; questions: { class: number; question_id: string }[] }>(tx, `select cms.cms_review_item_questions('grammar', $1, $2, false) j`, [item, cls]);
      expect(one.total).toBe(byClass[0]!.n);
      expect(one.questions.every((q) => q.class === cls)).toBe(true);
      const all = await j<{ total: number; questions: { class: number }[] }>(tx, `select cms.cms_review_item_questions('grammar', $1, $2, true) j`, [item, cls]);
      expect(all.total).toBe(byClass.reduce((a, r) => a + (r.n as number), 0));
      expect(new Set(all.questions.map((q) => q.class)).size).toBe(byClass.length);
      // the class is level, else class
      const [chk] = await tx`select count(*)::int as bad from cms.cms_questions q where q.question_id = any(${one.questions.map((x) => x.question_id)}) and coalesce(q.level, q.class) <> ${cls}`;
      expect(chk!.bad).toBe(0);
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
      const [b] = await su`select cms.cms_review_item_ids(${it.s}, ${it.item_id}, null, true) as ids`;
      expect(b!.ids, `${it.s} ${it.item_id}`).toEqual(a!.ids);
    }
  });

  it('tree: mapping rows in order with counts; Unplaced lists items of the class that the mapping leaves out', async () => {
    if (!needData()) return;
    await as(ADMIN, async (tx) => {
      // a two-row mapping for class 3: the two biggest English items of class 3, in reverse order
      const top = await tx`select item_id, count(*)::int as n from cms.cms_review_primary where subject = 'grammar' and class = 3 and item_id is not null and retired_at is null
                            group by item_id order by count(*) desc, item_id limit 3`;
      const rows = [
        { row: 2, class: 3, chapter: 'Ch B', topic: 'T1', item: top[1]!.item_id },
        { row: 3, class: 3, chapter: 'Ch A', topic: 'T2', item: top[0]!.item_id },
      ];
      await tx`select cms.cms_display_map_save('grammar', 'test.xlsx', ${tx.json(rows)}, 'db test')`;
      const t = await j<{ rows: { item_id: string; chapter: string; n_class: number }[]; unplaced: { items: { item_id: string }[] } }>(tx, `select cms.cms_review_tree('grammar', 3) j`);
      expect(t.rows.map((r) => [r.chapter, r.item_id, r.n_class])).toEqual([['Ch B', top[1]!.item_id, top[1]!.n], ['Ch A', top[0]!.item_id, top[0]!.n]]);
      expect(t.unplaced.items.some((u) => u.item_id === top[2]!.item_id)).toBe(true);
      expect(t.unplaced.items.some((u) => u.item_id === top[0]!.item_id)).toBe(false);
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

  it('approve scope: only the questions shown, of the selected class; other classes untouched; MCR active; audited', async () => {
    if (!needData()) return;
    const [pick] = await su`select p.item_id from cms.cms_review_primary p join cms.cms_micro_concepts m on m.micro_id = p.item_id and m.status = 'proposed'
                             join cms.cms_question_versions v on v.question_id = p.question_id
                             join cms.cms_questions q on q.question_id = p.question_id and v.version_no = q.current_version and v.status <> 'approved'
                             where p.subject = 'grammar' and p.retired_at is null group by p.item_id having count(distinct p.class) >= 2 order by p.item_id limit 1`;
    const item = pick!.item_id as string;
    const [{ cls }] = await su`select min(class) as cls from cms.cms_review_primary where item_id = ${item} and retired_at is null` as unknown as [{ cls: number }];
    await as(ADMIN, async (tx) => {
      const shown = await j<{ questions: { question_id: string; class: number }[] }>(tx, `select cms.cms_review_item_questions('grammar', $1, $2, false) j`, [item, cls]);
      const ids = shown.questions.map((q) => q.question_id);
      const [other] = await tx`select p.question_id from cms.cms_review_primary p where p.item_id = ${item} and p.class <> ${cls} and p.retired_at is null limit 1`;
      const before = await tx`select q.question_id, v.status from cms.cms_review_primary p join cms.cms_questions q using (question_id)
                              join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version where p.item_id = ${item} and p.class <> ${cls}`;
      // the other-class question is sent too (as if the screen were stale): it must be skipped, not approved
      const r = await j<{ approved: { question_id: string }[]; skipped: { question_id: string; reason: string }[]; status: string }>(tx,
        `select cms.cms_review_approve_item('grammar', $1, $2, false, $3::text[], 'db test') j`, [item, cls, [...ids, other!.question_id]]);
      expect(r.status).toBe('active');
      expect(r.approved.every((a) => ids.includes(a.question_id))).toBe(true);
      expect(r.skipped.find((s) => s.question_id === other!.question_id)?.reason).toMatch(/no longer in this list/);
      const after = await tx`select q.question_id, v.status from cms.cms_review_primary p join cms.cms_questions q using (question_id)
                             join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version where p.item_id = ${item} and p.class <> ${cls}`;
      expect(after).toEqual(before);
      const [m] = await tx`select status from cms.cms_micro_concepts where micro_id = ${item}`;
      expect(m!.status).toBe('active');
      const [a] = await tx`select field_diff from cms.cms_reviews where target_table = 'cms_micro_concepts' and target_id = ${item} order by review_id desc limit 1`;
      expect(a!.field_diff).toMatchObject({ decision: 'approve', via: 'review screen', scope: { class: cls, all_classes: false } });
      // blocked questions (picture pending) come back with the reason, the rest go on
      for (const s of r.skipped.filter((x) => x.question_id !== other!.question_id)) expect(s.reason).toBeTruthy();
    });
  });

  it('approve / reject refuse a pending discovery group', async () => {
    if (!needData()) return;
    const [g] = await su`select item_id from cms.cms_review_items where subject = 'math' and kind = 'group' and live limit 1`;
    await as(ADMIN, async (tx) => {
      const e1 = await fails(tx, `select cms.cms_review_approve_item('math', $1, 5, false, '{}'::text[], null)`, [g!.item_id]);
      const e2 = await fails(tx, `select cms.cms_review_reject_item('math', $1, null)`, [g!.item_id]);
      expect(e1).toMatch(/pending discovery group/);
      expect(e2).toMatch(/pending discovery group/);
    });
  });

  it('reject: refused when mapping links are resolved to the MCR (would change questions); English MCR retired with its links untouched', async () => {
    if (!needData()) return;
    const [m] = await su`select l.resolved_micro_id as id from cms.cms_question_mapping_links l join cms.cms_micro_concepts mc on mc.micro_id = l.resolved_micro_id and mc.status <> 'retired'
                          where l.removed_at is null group by 1 limit 1`;
    const [e] = await su`select m.micro_id as id from cms.cms_micro_concepts m join cms.cms_concepts c using (concept_id)
                          where c.subject = 'grammar' and m.status = 'proposed' and exists (select 1 from cms.cms_question_micro_concepts h where h.micro_id = m.micro_id) limit 1`;
    await as(ADMIN, async (tx) => {
      if (m) {
        const err = await fails(tx, `select cms.cms_review_reject_item('math', $1, null)`, [m.id]);
        expect(err).toMatch(/Not rejected: \d+ question link/);
      }
      const links = async () => tx`select question_id, role, confidence from cms.cms_question_micro_concepts where micro_id = ${e!.id} order by question_id`;
      const before = await links();
      const r = await j<{ status: string; questions_changed: number }>(tx, `select cms.cms_review_reject_item('grammar', $1, 'db test') j`, [e!.id]);
      expect(r).toMatchObject({ status: 'retired', questions_changed: 0 });
      expect(await links()).toEqual(before);
    });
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
