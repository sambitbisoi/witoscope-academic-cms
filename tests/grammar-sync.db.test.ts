// English E1 (0053): topic / Grammar-concept reservations, reserved topic IDs in cms_save_curriculum, home class, audit
// label, and the sync against THIS repo's local database (rolled back).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, type Sql } from '../scripts/lib/db.ts';
import { applyChapter, applyOrder, applyOutline, applyStrand, applyTopic, planSync, readDbState, type SheetTopic } from '../scripts/lib/grammar-sync.ts';
import { assertLocal, LOCAL_CMS_GEN_WRITER_URL, LOCAL_CMS_OWNER_URL } from '../scripts/local-bootstrap.ts';

assertLocal(LOCAL_CMS_OWNER_URL);
const sql = connect(LOCAL_CMS_OWNER_URL);
let admin = '';
beforeAll(async () => { admin = (await sql`select value #>> '{}' as v from cms.cms_config where key = 'admin_user_id'`)[0]!.v; });
afterAll(async () => { await sql.end(); });
class Done extends Error {}
async function inRollback(fn: (tx: postgres.TransactionSql) => Promise<void>) {
  await sql.begin(async (tx) => { await fn(tx); throw new Done(); }).catch((e) => { if (!(e instanceof Done)) throw e; });
}
const fails = (tx: postgres.TransactionSql, q: (sp: postgres.TransactionSql) => Promise<unknown>) => tx.savepoint(q as never);
const asAdmin = (tx: postgres.TransactionSql) => tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: admin, role: 'authenticated' })}, true)`;
const reserve = async (tx: postgres.TransactionSql, p: Record<string, unknown>) => (await tx`select cms.cms_reserve_keys(${tx.json({ purpose: 'test', ...p } as never)}) as r`)[0]!.r;
const save = async (tx: postgres.TransactionSql, p: Record<string, unknown>) => (await tx`select cms.cms_save_curriculum(${tx.json(p as never)}) as r`)[0]!.r;
// the highest GT number stored or reserved (the next reservation starts after it)
const maxGT = async (tx: postgres.TransactionSql) => Number((await tx`select greatest((select max(substr(topic_id, 3)::int) from cms.cms_topics where topic_id ~ '^GT[0-9]{4}$'),
  (select max(last_no) from cms.cms_key_reservations where kind = 'topic' and prefix = 'GT')) as n`)[0]!.n);
const gt = (n: number) => `GT${String(n).padStart(4, '0')}`;

describe('0053 registry kinds', () => {
  it('topic IDs: next after every stored or reserved one; never reused; prefix GT/MT/ST only', async () => {
    await inRollback(async (tx) => {
      const top = await maxGT(tx);
      const a = await reserve(tx, { kind: 'topic', prefix: 'GT', count: 9 });
      expect([a.first, a.last, a.count]).toEqual([gt(top + 1), gt(top + 9), 9]);
      const b = await reserve(tx, { kind: 'topic', prefix: 'GT', count: 2 });
      expect(b.first).toBe(gt(top + 10));
      await expect(fails(tx, (sp) => sp`select cms.cms_reserve_keys('{"kind":"topic","prefix":"XT","count":1,"purpose":"x"}'::jsonb)`)).rejects.toThrow(/GT, MT or ST/);
      await expect(fails(tx, (sp) => sp`select cms.cms_reserve_keys('{"kind":"topic","prefix":"GT","count":101,"purpose":"x"}'::jsonb)`)).rejects.toThrow(/1 to 100/);
    });
  });
  it('Grammar concept numbers: per Grammar topic, C01–C99; refused for a non-Grammar topic', async () => {
    await inRollback(async (tx) => {
      // the next number comes after every stored or reserved one of the topic (real has Grammar concepts since E2)
      const [{ n }] = await tx`select greatest(
          (select max(substr(concept_id, 9)::int) from cms.cms_concepts where concept_id ~ '^GT0049-C[0-9]{2}$'),
          (select max(last_no) from cms.cms_key_reservations where kind = 'grammar_concept' and prefix = 'GT0049'), 0)::int as n` as unknown as [{ n: number }];
      const c = (k: number) => `GT0049-C${String(k).padStart(2, '0')}`;
      const r = await reserve(tx, { kind: 'grammar_concept', prefix: 'GT0049', count: 3 });
      expect([r.first, r.last]).toEqual([c(n + 1), c(n + 3)]);
      expect((await reserve(tx, { kind: 'grammar_concept', prefix: 'GT0049', count: 1 })).first).toBe(c(n + 4));
      const [{ mt }] = await tx`select min(topic_id) as mt from cms.cms_topics where topic_id like 'MT%'` as unknown as [{ mt: string }];
      await expect(fails(tx, (sp) => sp`select cms.cms_reserve_keys(${sp.json({ kind: 'grammar_concept', prefix: mt.replace('MT', 'GT').slice(0, 2) + '9999', count: 1, purpose: 'x' } as never)})`)).rejects.toThrow(/per Grammar topic/);
    });
  });
});

describe('0053 cms_save_curriculum', () => {
  it('create takes a reserved topic ID (and closes the reservation once all exist); refuses an unreserved one; plain create skips reserved numbers', async () => {
    await inRollback(async (tx) => {
      await asAdmin(tx);
      const top = await maxGT(tx);
      const r = await reserve(tx, { kind: 'topic', prefix: 'GT', count: 2 });
      const f = (id?: string) => ({ kind: 'topic', action: 'create', fields: { ...(id ? { topic_id: id } : {}), chapter_id: 'GC28', class: 3, name: `Test topic ${id ?? 'plain'}`,
        classes: [{ class: 3, source: 'test' }] }, by_label: 'test label' });
      await expect(fails(tx, (sp) => sp`select cms.cms_save_curriculum(${sp.json(f(gt(top + 5)) as never)})`)).rejects.toThrow(/not in an open GT reservation/);
      expect((await save(tx, f(gt(top + 2)))).id).toBe(gt(top + 2));
      expect((await tx`select status from cms.cms_key_reservations where reservation_id = ${r.reservation_id}`)[0]!.status).toBe('reserved');
      expect((await save(tx, f(gt(top + 1)))).id).toBe(gt(top + 1));
      expect((await tx`select status from cms.cms_key_reservations where reservation_id = ${r.reservation_id}`)[0]!.status).toBe('used');
      await expect(fails(tx, (sp) => sp`select cms.cms_save_curriculum(${sp.json(f(gt(top + 1)) as never)})`)).rejects.toThrow(/not in an open GT reservation|already exists/);
      await reserve(tx, { kind: 'topic', prefix: 'GT', count: 3 });   // GT top+3 … top+5 held: a plain create jumps past them
      expect((await save(tx, f())).id).toBe(gt(top + 6));
      const [a] = await tx`select by_label from cms.cms_reviews where target_table = 'cms_topics' and target_id = ${gt(top + 2)} order by review_id desc limit 1`;
      expect(a!.by_label).toBe('test label');
    });
  });
  it('update changes the home class (audited before → after); an Achievers row keeps its class; without by_label the audit says Sambit', async () => {
    await inRollback(async (tx) => {
      await asAdmin(tx);
      // a class it does not have yet, so the update really changes something (and is audited)
      const was = Number((await tx`select class from cms.cms_topics where topic_id = 'GT0026'`)[0]!.class), to = was === 3 ? 4 : 3;
      await save(tx, { kind: 'topic', action: 'update', id: 'GT0026', fields: { class: to }, reason: 'test' });
      expect((await tx`select class from cms.cms_topics where topic_id = 'GT0026'`)[0]!.class).toBe(to);
      const [a] = await tx`select by_label, field_diff from cms.cms_reviews where target_table = 'cms_topics' and target_id = 'GT0026' order by review_id desc limit 1`;
      expect(a!.by_label).toBe('Sambit');
      expect(JSON.stringify(a!.field_diff)).toContain('"class"');
      await expect(fails(tx, (sp) => sp`select cms.cms_save_curriculum('{"kind":"topic","action":"update","id":"GT0026","fields":{"class":7}}'::jsonb)`)).rejects.toThrow(/1–6/);
      const [ach] = await tx`select topic_id from cms.cms_topics where topic_kind = 'achievers' limit 1`;
      if (ach) await expect(fails(tx, (sp) => sp`select cms.cms_save_curriculum(${sp.json({ kind: 'topic', action: 'update', id: ach.topic_id, fields: { class: 2 } } as never)})`)).rejects.toThrow(/Achievers row keeps/);
    });
  });
  it('0053 re-created cms_save_curriculum with only the planned edits (body re-derived from 0052)', async () => {
    const dir = join(import.meta.dirname, '..', 'db', 'migrations');
    const body = (file: string) => new RegExp('create (?:or replace )?function cms\\.cms_save_curriculum\\([^]*?\\bas \\$function\\$([^]*?)\\$function\\$;', 'i').exec(readFileSync(join(dir, file), 'utf8'))![1]!;
    const live = (await sql`select prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'cms' and p.proname = 'cms_save_curriculum'`)[0]!.prosrc as string;
    expect(live).toBe(body('0053_registry_topics.sql'));
    const back = live
      .replace(/ {8}if coalesce\(btrim\(f ->> 'topic_id'\), ''\) <> '' then[^]*? {8}else\n {10}(select coalesce\(max\(substr\(x\.topic_id, 3\)::int\), 0\) \+ 1 into n[^\n]*\n) {10}n := cms\.cms_next_free_in[^\n]*\n {10}(rid := pre[^\n]*\n) {8}end if;\n/, (_m, a: string, b: string) => `        ${a}        ${b}`)
      .replace(/ {6}if pre is not null then perform cms\.cms_close_used_topic_reservations\(pre\); end if;[^\n]*\n/, '')
      .replace(/ {8}class = case when f \? 'class' then \(f ->> 'class'\)::int else x\.class end,[^\n]*\n/, '')
      .replace(/ {6}if f \? 'class' and [^\n]*\n {6}if f \? 'class' and [^\n]*\n/, '')
      .replace(/coalesce\(nullif\(btrim\(p ->> 'by_label'\), ''\), 'Sambit'\)\);[^\n]*/, "'Sambit');");
    expect(back).toBe(body('0052_key_registry.sql'));
  });
});

describe('grammar:sync against the local catalogue', () => {
  it('a sheet equal to the CMS is all unchanged; a rename, a home class, a class tick and a reserved NEW topic are planned, applied, and then unchanged', async () => {
    await inRollback(async (tx) => {
      const m0 = Number((await tx`select coalesce(max(review_id), 0)::bigint as m from cms.cms_reviews`)[0]!.m);   // audit rows from here on are this test's
      const db = await readDbState(tx as unknown as Sql);
      const active = [...db.topics.values()].filter((t) => t.status === 'active' && t.topic_kind === 'normal').sort((a, b) => a.topic_id.localeCompare(b.topic_id));
      const sheet: SheetTopic[] = active.map((t, i) => ({ row: i + 2, chapter_id: t.chapter_id, chapter: '', sheet_id: t.topic_id, name: t.name, home: t.class,
        ticks: t.links.map((l) => l.class).sort(), ixl: '', ncert: '', dav: '', sub_skills: '', notes: '', strand: '' }));
      const same = planSync(sheet, db, new Map(), sheet.length);
      expect(same.problems).toEqual([]);
      expect(same.counts.unchanged).toBe(sheet.length);
      const top = await maxGT(tx);
      await reserve(tx, { kind: 'topic', prefix: 'GT', count: 1 });
      // a topic missing a class gets it as its new home and its tick (GT0026 was the case before real linked it to all six)
      const moved = sheet.find((t) => t.sheet_id !== 'GT0062' && t.chapter_id.startsWith('GC') && t.ticks.length < 6)!;
      const newHome = [1, 2, 3, 4, 5, 6].find((c) => !moved.ticks.includes(c))!;
      const s2 = sheet.map((t) => t.sheet_id === 'GT0062' ? { ...t, name: 'Renamed in test' } : t.sheet_id === moved.sheet_id ? { ...t, home: newHome, ticks: [...new Set([newHome, ...t.ticks])].sort() } : t);
      const i28 = s2.findIndex((t) => t.chapter_id === 'GC28');
      s2.splice(i28 + 1, 0, { row: 9999, chapter_id: 'GC28', chapter: '', sheet_id: 'NEW-01', name: 'Test new topic', home: 3, ticks: [2, 3, 4], ixl: '', ncert: '3–4', dav: '', sub_skills: 's', notes: 'n', strand: '' });
      const plan = planSync(s2, await readDbState(tx as unknown as Sql), new Map([['NEW-01', gt(top + 1)]]), s2.length);
      expect(plan.problems).toEqual([]);
      expect(plan.counts).toMatchObject({ created: 1, renamed: 1, home_class: 1, class_links: 1 });
      const created = plan.topics.find((p) => p.action === 'create')!;
      expect((created.fields.classes as { class: number; source: string }[]).map((l) => `${l.class}:${l.source}`)).toEqual(['2:Grammar sheet r31', '3:Grammar sheet r31; NCERT', '4:Grammar sheet r31; NCERT']);
      for (const p of plan.topics) await applyTopic(tx as unknown as Sql, admin, p);
      for (const o of plan.order) await applyOrder(tx as unknown as Sql, admin, o);
      const again = planSync(s2, await readDbState(tx as unknown as Sql), new Map([['NEW-01', gt(top + 1)]]), s2.length);
      expect(again.problems).toEqual([]);
      expect(again.counts).toMatchObject({ created: 0, renamed: 0, home_class: 0, class_links: 0, order_lists: 0, unchanged: s2.length });
      const labels = await tx`select distinct by_label from cms.cms_reviews where review_id > ${m0} and target_table = 'cms_topics' and target_id in ${tx([gt(top + 1), 'GT0062', moved.sheet_id])}`;
      expect(labels.map((l) => l.by_label)).toEqual(['grammar:sync r31']);
    });
  });
});

describe('0055 cms_create_strand + the E1b sync (new strand, chapters, topics, order at three levels)', () => {
  const strand = async (tx: postgres.TransactionSql, p: Record<string, unknown>) => (await tx`select cms.cms_create_strand(${tx.json(p as never)}) as r`)[0]!.r;
  it('admin only; creates <subject>-<code>, audited; refuses an existing ID or name and a bad code; cms_gen_writer may not call it', async () => {
    await inRollback(async (tx) => {
      await expect(fails(tx, (sp) => strand(sp, { subject: 'grammar', code: 'TST', name: 'Test strand' }))).rejects.toThrow(/Only the CMS admin/);
      await asAdmin(tx);
      expect(await strand(tx, { subject: 'grammar', code: 'tst', name: 'Test strand', by_label: 'test' })).toEqual({ kind: 'strand', id: 'grammar-TST', action: 'create', changed: true });
      const [row] = await tx`select subject, code, name, sort from cms.cms_strands where strand_id = 'grammar-TST'`;
      expect(row).toEqual({ subject: 'grammar', code: 'TST', name: 'Test strand', sort: Number((await tx`select max(sort) m from cms.cms_strands where subject = 'grammar' and strand_id <> 'grammar-TST'`)[0]!.m) + 1 });
      const [a] = await tx`select action, target, by_label, field_diff from cms.cms_reviews where target_table = 'cms_strands' and target_id = 'grammar-TST'`;
      expect([a!.action, a!.target, a!.by_label, a!.field_diff.name]).toEqual(['create', 'catalogue', 'test', { before: null, after: 'Test strand' }]);
      await expect(fails(tx, (sp) => strand(sp, { subject: 'grammar', code: 'TST', name: 'Other' }))).rejects.toThrow(/already exists/);
      await expect(fails(tx, (sp) => strand(sp, { subject: 'grammar', code: 'TSU', name: 'test STRAND' }))).rejects.toThrow(/already exists/);
      await expect(fails(tx, (sp) => strand(sp, { subject: 'grammar', code: 'T1', name: 'X' }))).rejects.toThrow(/2–4 capital letters/);
      await expect(fails(tx, (sp) => strand(sp, { subject: 'grammar', code: 'TSV', name: ' ' }))).rejects.toThrow(/needs a name/);
    });
    const w = connect(LOCAL_CMS_GEN_WRITER_URL);
    try { await expect(w`select cms.cms_create_strand('{}'::jsonb)`).rejects.toThrow(/permission denied/); } finally { await w.end(); }
  });
  it('a sheet = the CMS + a new strand with two new chapters and three reserved topics: planned, applied, then all unchanged; a re-check difference is never written', async () => {
    // a strand the CMS does not have (real has Reading and Functional English since E1b), with its own code
    const NEW_STRAND = 'Test sync strand';
    await inRollback(async (tx) => {
      const m0 = Number((await tx`select coalesce(max(review_id), 0)::bigint as m from cms.cms_reviews`)[0]!.m);   // audit rows from here on are this test's
      const db = await readDbState(tx as unknown as Sql);
      const strandName = new Map([...db.strands!].map(([n, id]) => [id, n]));
      const active = [...db.topics.values()].filter((t) => t.status === 'active' && t.topic_kind === 'normal').sort((a, b) => a.topic_id.localeCompare(b.topic_id));
      const old: SheetTopic[] = active.map((t, i) => ({ row: i + 2, chapter_id: t.chapter_id, chapter: '', sheet_id: t.topic_id, name: t.name, home: t.class,
        ticks: t.links.map((l) => l.class).sort(), ixl: '', ncert: '', dav: '', sub_skills: '', notes: '', strand: strandName.get(db.chapterStrand!.get(t.chapter_id)!)! }));
      const last = old.length + 1, nextCh = Math.max(...[...db.chapters].map((c) => Number(c.slice(2)))) + 1;
      const ch1 = `GC${nextCh}`, ch2 = `GC${nextCh + 1}`;
      const top = await maxGT(tx);
      await reserve(tx, { kind: 'topic', prefix: 'GT', count: 3 });
      const map = new Map([['RD-01', gt(top + 1)], ['RD-02', gt(top + 2)], ['RD-03', gt(top + 3)]]);
      const R = (row: number, id: string, ch: string, home: number, ticks: number[]): SheetTopic => ({ row, chapter_id: ch, chapter: '', sheet_id: id, name: `Test ${id}`, home, ticks,
        ixl: '', ncert: '', dav: '', sub_skills: '', notes: '', strand: NEW_STRAND });
      const sheet = [...old.map((t, i) => (i === 0 ? { ...t, name: 'Changed on the sheet' } : t)),
        R(last + 1, 'RD-01', ch1, 1, [1, 2]), R(last + 2, 'RD-02', ch2, 2, [2, 3]), R(last + 3, 'RD-03', ch1, 1, [1])];
      const chapters = [{ row: 1, chapter_id: ch1, strand: NEW_STRAND, name: 'Test strand: test A', scope: '' }, { row: 2, chapter_id: ch2, strand: NEW_STRAND, name: 'Test strand: test B', scope: 'B' }];
      const opts = { revision: 'r31', recheckThroughRow: last, chapters, strandCodes: { [NEW_STRAND]: 'TSZ' } };
      const plan = planSync(sheet, await readDbState(tx as unknown as Sql), map, sheet.length, opts);   // after the reservation
      expect(plan.problems).toEqual([]);
      expect(plan.recheck).toEqual([{ row: 2, topic_id: old[0]!.sheet_id, changes: [`rename "${old[0]!.name}" → "Changed on the sheet"`] }]);
      expect(plan.counts).toMatchObject({ strands_created: 1, chapters_created: 2, created: 3, renamed: 0, home_class: 0, class_links: 0, recheck_differences: 1 });
      for (const x of plan.strands) await applyStrand(tx as unknown as Sql, admin, x, 'r31');
      for (const c of plan.chapters) await applyChapter(tx as unknown as Sql, admin, c, 'r31');
      for (const p of plan.topics) await applyTopic(tx as unknown as Sql, admin, p, 'r31');
      for (const o of plan.outline) await applyOutline(tx as unknown as Sql, admin, o);
      for (const o of plan.order) await applyOrder(tx as unknown as Sql, admin, o);
      const again = planSync(sheet, await readDbState(tx as unknown as Sql), map, sheet.length, opts);
      expect(again.problems).toEqual([]);
      expect(again.counts).toMatchObject({ strands_created: 0, chapters_created: 0, created: 0, order_lists: 0, outline_lists: 0, recheck_differences: 1, unchanged: sheet.length });
      expect((await tx`select name from cms.cms_topics where topic_id = ${old[0]!.sheet_id}`)[0]!.name).toBe(old[0]!.name);   // never written
      expect(await tx`select chapter_id, strand_id, scope from cms.cms_chapters where chapter_id in ${tx([ch1, ch2])} order by 1`)
        .toEqual([{ chapter_id: ch1, strand_id: 'grammar-TSZ', scope: null }, { chapter_id: ch2, strand_id: 'grammar-TSZ', scope: 'B' }]);
      expect((await tx`select array_agg(strand_id order by position) a from cms.cms_strand_order where subject = 'grammar' and class = 2`)[0]!.a.at(-1)).toBe('grammar-TSZ');
      expect(await tx`select class, chapter_id from cms.cms_chapter_order where strand_id = 'grammar-TSZ' order by 1, 2`).toEqual([{ class: 1, chapter_id: ch1 }, { class: 2, chapter_id: ch2 }]);
      expect(await tx`select topic_id, position from cms.cms_topic_order where chapter_id = ${ch1} and class = 1 order by position`).toEqual([{ topic_id: gt(top + 1), position: 1 }, { topic_id: gt(top + 3), position: 2 }]);
      expect(await tx`select class, source from cms.cms_topic_classes where topic_id = ${gt(top + 2)} order by class`).toEqual([{ class: 2, source: 'Grammar sheet r31' }, { class: 3, source: 'Grammar sheet r31' }]);
      const audit = await tx`select target_table, action, count(*)::int n from cms.cms_reviews where review_id > ${m0} and by_label = 'grammar:sync r31' group by 1, 2 order by 1, 2`;
      expect(audit).toEqual([{ target_table: 'cms_chapters', action: 'create', n: 2 }, { target_table: 'cms_strands', action: 'create', n: 1 }, { target_table: 'cms_topics', action: 'create', n: 3 }]);
      expect((await tx`select status from cms.cms_key_reservations where kind = 'topic' and prefix = 'GT' and first_no = ${top + 1}`)[0]!.status).toBe('used');
    });
  });
});

