// 0084: cms_clone_import — a clone records its parent and twin group (cms_lineage_clone), copies the parent's mappings and
// links (pending-group links stay staged), and is not counted in class levels.
// Needs a local copy WITH real-shaped data, 0082, the back-fill, 0083 and 0084 (e.g. LOCAL_CMS_DB=cms_lv6_b copy).
// Every test is ONE rolled-back transaction; deferred triggers fire with SET CONSTRAINTS ALL IMMEDIATE (= COMMIT).
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertLocal, LOCAL_SUPERUSER_URL } from '../scripts/local-bootstrap.ts';

assertLocal(LOCAL_SUPERUSER_URL);
const su = postgres(LOCAL_SUPERUSER_URL, { max: 1, onnotice: () => {} });
let has84 = false;
let adminId = '';
beforeAll(async () => {
  has84 = (await su`select count(*)::int as n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'cms' and p.proname = 'cms_clone_resync'`)[0]!.n === 1;
  adminId = (await su`select value #>> '{}' as id from cms.cms_config where key = 'admin_user_id'`)[0]!.id;
});
/** run fn as the CMS admin from the browser (role authenticated), then back to the owner */
async function asAdmin<T>(tx: Tx, fn: () => Promise<T>): Promise<T> {
  await tx.unsafe('set local role authenticated');
  await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: adminId, role: 'authenticated' })}, true)`;
  try { return await fn(); } finally { await tx.unsafe('reset role'); }
}
type PlanRow = { clone_id: string; run_label: string | null; change: string; detail: string };
const plan = async (tx: Tx, ids: string[]) => (await tx`select * from cms.cms_clone_sync_plan(${ids}::text[])`) as unknown as PlanRow[];
afterAll(async () => { await su.end(); });

class Done extends Error {}
type Tx = postgres.TransactionSql;
async function rolledBack(fn: (tx: Tx, commitNow: () => Promise<void>) => Promise<void>) {
  await su.begin(async (tx) => {
    const commitNow = async () => { await tx.unsafe('set constraints all immediate'); await tx.unsafe('set constraints all deferred'); };
    await fn(tx, commitNow);
    throw new Done();
  }).catch((e) => { if (!(e instanceof Done)) throw e; });
}
/** a new draft question copied from `src` (same topic, version body and book refs), as the chapter importer would leave it */
async function newQuestion(tx: Tx, id: string, src: string) {
  const [s] = await tx`select q.subject, v.version_id from cms.cms_questions q join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version where q.question_id = ${src}`;
  await tx`insert into cms.cms_questions (question_id, bank, subject, file_key, chapter_id, current_version, topic_id, class, typical_set_id, clone_batch_id, locale)
           select ${id}, 'production', subject, ${'MC99-' + id.slice(-4)}, chapter_id, 1, topic_id, class, typical_set_id, clone_batch_id, locale from cms.cms_questions where question_id = ${src}`;
  const cols = (await tx`select string_agg(quote_ident(column_name), ', ' order by ordinal_position) as c from information_schema.columns
                         where table_schema = 'cms' and table_name = 'cms_question_versions' and is_identity = 'NO' and is_generated = 'NEVER'
                           and column_name not in ('question_id', 'version_id', 'version_no', 'status', 'created_from')`)[0]!.c as string;
  const [v] = await tx.unsafe(`insert into cms.cms_question_versions (question_id, version_no, status, created_from, ${cols})
                               select $2, 1, 'draft', 'import', ${cols} from cms.cms_question_versions where version_id = $1 returning version_id`, [s!.version_id, id]);
  await tx`insert into cms.cms_version_source_refs (version_id, ref_id, relation) select ${v!.version_id}, ref_id, relation from cms.cms_version_source_refs where version_id = ${s!.version_id}`;
}
/** a Math NCERT parent with an active mapping that has a staged (pending-group) link, and that counts in class levels */
async function parentWithStaged(tx: Tx) {
  const [p] = await tx`select m.question_id from cms.cms_question_mappings m join cms.cms_question_mapping_links l on l.mapping_id = m.mapping_id and l.removed_at is null and l.state = 'staged'
                         join cms.cms_questions q on q.question_id = m.question_id and q.subject = 'math' and q.origin = 'ncert' and q.bank = 'production'
                                                  and q.retired_at is null and q.parent_question_id is null
                        where m.is_active and exists (select 1 from cms.cms_levels_contrib c where c.question_id = m.question_id)
                        order by m.question_id limit 1`;
  return p!.question_id as string;
}
const levelsMd5 = async (tx: Tx) => (await tx`select md5(string_agg(format('%s|%s|%s|%s|%s', key, class, calc_value, n_ncert, n_dav), ',' order by key, class)) as h from cms.cms_micro_class_levels`)[0]!.h;

describe('clone import (0084)', () => {
  it('records the parent and twin group and copies every mapping and live link; pending-group links stay staged', async () => {
    if (!has84) return;
    await rolledBack(async (tx, commitNow) => {
      const parent = await parentWithStaged(tx);
      await newQuestion(tx, 'MQ999801', parent);
      await commitNow();
      const r = (await tx`select cms.cms_clone_import('MQ999801', ${parent}, 'test', null) as r`)[0]!.r;
      await commitNow();
      const [q] = await tx`select c.parent_question_id, c.origin, c.made_how, c.book_citations = p.book_citations as same_cite,
                                  c.twin_group_id as tg, p.twin_group_id as ptg
                             from cms.cms_questions c join cms.cms_questions p on p.question_id = ${parent} where c.question_id = 'MQ999801'`;
      expect(q).toMatchObject({ parent_question_id: parent, origin: 'ncert', made_how: 'ai_clone', same_cite: true });
      expect(q!.tg).not.toBeNull();
      expect(q!.tg).toBe(q!.ptg);
      const [m] = await tx`
        select (select count(*)::int from cms.cms_question_mappings where question_id = ${parent}) as parent_maps,
               (select count(*)::int from cms.cms_question_mappings where question_id = 'MQ999801') as child_maps,
               (select count(*)::int from cms.cms_question_mappings c join cms.cms_question_mappings p on p.mapping_id = c.copied_from
                 where c.question_id = 'MQ999801' and p.question_id = ${parent} and c.run_id = p.run_id and c.is_active = p.is_active and c.review_status = p.review_status
                   and c.flags ? 'copied_from_parent'
                   and (select array_agg((l.role, l.association, l.target_kind, l.micro_id, l.group_pk, l.state)::text order by l.position) from cms.cms_question_mapping_links l where l.mapping_id = c.mapping_id and l.removed_at is null)
                       is not distinct from
                       (select array_agg((l.role, l.association, l.target_kind, l.micro_id, l.group_pk, l.state)::text order by l.position) from cms.cms_question_mapping_links l where l.mapping_id = p.mapping_id and l.removed_at is null)) as same,
               (select count(*)::int from cms.cms_question_mapping_links l join cms.cms_question_mappings c on c.mapping_id = l.mapping_id where c.question_id = 'MQ999801' and l.state = 'staged') as staged,
               (select count(*)::int from cms.cms_reviews where target_id = 'MQ999801' and action = 'mapping_load') as audit`;
      expect(m!.child_maps).toBe(m!.parent_maps);
      expect(m!.same).toBe(m!.parent_maps);
      expect(m!.staged).toBeGreaterThan(0);
      expect(r).toMatchObject({ mappings: m!.parent_maps, staged: m!.staged });
      expect(m!.audit).toBe(1);
      // a second call copies nothing more
      const r2 = (await tx`select cms.cms_clone_import('MQ999801', ${parent}, 'test', null) as r`)[0]!.r;
      expect(r2).toMatchObject({ mappings: 0, links: 0 });
    });
  });

  it('a clone is not counted in class levels (no contributions; levels unchanged)', async () => {
    if (!has84) return;
    await rolledBack(async (tx, commitNow) => {
      const parent = await parentWithStaged(tx);
      const before = await levelsMd5(tx);
      await newQuestion(tx, 'MQ999802', parent);
      await tx`select cms.cms_clone_import('MQ999802', ${parent}, 'test', null)`;
      await commitNow();
      expect((await tx`select count(*)::int as n from cms.cms_levels_contrib where question_id = 'MQ999802'`)[0]!.n).toBe(0);
      expect((await tx`select count(*)::int as n from cms.cms_micro_level_links where question_id = 'MQ999802'`)[0]!.n).toBe(0);
      expect(await levelsMd5(tx)).toBe(before);
      expect((await tx`select count(*)::int as n from cms.cms_levels_dirty`)[0]!.n).toBe(0);
    });
  });

  it('refuses a Science parent and an unknown parent, and is closed to the browser roles', async () => {
    if (!has84) return;
    const parent = await rolledBackValue(async (tx) => parentWithStaged(tx));
    await rolledBack(async (tx) => {
      const [sci] = await tx`select question_id from cms.cms_questions where subject = 'science' and bank = 'production' and retired_at is null order by question_id limit 1`;
      await newQuestion(tx, 'MQ999803', parent);
      await tx`savepoint a`;
      await expect(tx`select cms.cms_clone_import('MQ999803', ${sci!.question_id}, 'test', null)`).rejects.toThrow();
      await tx`rollback to savepoint a`;
      await expect(tx`select cms.cms_clone_import('MQ999803', 'MQ999999', 'test', null)`).rejects.toThrow();
    });
    const [g] = await su`select has_function_privilege('authenticated', 'cms.cms_clone_import(text, text, text, bigint)', 'execute') as auth,
                                has_function_privilege('anon', 'cms.cms_clone_import(text, text, text, bigint)', 'execute') as anon`;
    expect(g).toEqual({ auth: false, anon: false });
  });
});

describe('clone re-sync (0084)', () => {
  it('a clone with lineage only gets every parent mapping; a second run finds nothing; the plan is readable by cms_reader', async () => {
    if (!has84) return;
    await rolledBack(async (tx, commitNow) => {
      const parent = await parentWithStaged(tx);
      await newQuestion(tx, 'MQ999811', parent);
      await tx`select cms.cms_lineage_clone('MQ999811', ${parent}, 'test')`;
      const n = (await tx`select count(*)::int as n from cms.cms_question_mappings where question_id = ${parent}`)[0]!.n;
      const p1 = await plan(tx, ['MQ999811']);
      expect(p1.filter((r) => r.change === 'add_mapping')).toHaveLength(n);
      const [g] = await tx`select has_function_privilege('cms_reader', 'cms.cms_clone_sync_plan(text[])', 'execute') as plan,
                                  has_function_privilege('cms_reader', 'cms.cms_clone_resync(text[], text)', 'execute') as apply`;
      expect(g).toEqual({ plan: true, apply: false });   // the dry run needs only cms_reader (run as cms_reader in the rehearsal)
      const r = (await tx`select cms.cms_clone_resync(${['MQ999811']}::text[], 'test') as r`)[0]!.r;
      expect(r).toMatchObject({ clones_changed: 1, mappings_added: n });
      await commitNow();
      expect((await plan(tx, ['MQ999811'])).filter((x) => x.change !== 'kept')).toEqual([]);
      expect((await tx`select count(*)::int as n from cms.cms_levels_contrib where question_id = 'MQ999811'`)[0]!.n).toBe(0);
    });
  });

  it('brings a parent\'s later review and active choice to its clones, but never overwrites a decision made for a clone', async () => {
    if (!has84) return;
    await rolledBack(async (tx, commitNow) => {
      const [p] = await tx`select m.question_id, (select r.run_label from cms.cms_question_mappings x join cms.cms_mapping_runs r on r.run_id = x.run_id
                                                   where x.question_id = m.question_id and not x.is_active order by x.run_id limit 1) as other,
                                  (select r.run_label from cms.cms_question_mappings x join cms.cms_mapping_runs r on r.run_id = x.run_id
                                    where x.question_id = m.question_id and x.is_active) as act
                             from cms.cms_question_mappings m
                             join cms.cms_questions q on q.question_id = m.question_id and q.subject = 'math' and q.retired_at is null and q.parent_question_id is null
                            where m.is_active and m.review_status = 'to_review'
                              and exists (select 1 from cms.cms_question_mappings x where x.question_id = m.question_id and not x.is_active
                                           and exists (select 1 from cms.cms_question_mapping_links l where l.mapping_id = x.mapping_id and l.removed_at is null and l.role = 'primary'))
                            order by m.question_id limit 1`;
      for (const id of ['MQ999821', 'MQ999822']) { await newQuestion(tx, id, p!.question_id); await tx`select cms.cms_clone_import(${id}, ${p!.question_id}, 'test', null)`; }
      await commitNow();
      // decided for clone 2: its current active mapping accepted
      await asAdmin(tx, () => tx`select cms.cms_mapping_decide(${tx.json([{ question_id: 'MQ999822', action: 'accept', run: p!.act }] as never)}, 'test: decided for the clone')`);
      // the parent accepts its other run
      await asAdmin(tx, () => tx`select cms.cms_mapping_decide(${tx.json([{ question_id: p!.question_id, action: 'accept', run: p!.other }] as never)}, 'test: parent')`);
      await commitNow();
      const pl = await plan(tx, ['MQ999821', 'MQ999822']);
      expect(pl.filter((r) => r.clone_id === 'MQ999821').map((r) => r.change).sort()).toEqual(['active', 'mapping_fields']);
      expect(pl.find((r) => r.clone_id === 'MQ999822' && r.change === 'kept' && r.detail.startsWith('active mapping chosen'))).toBeDefined();
      await tx`select cms.cms_clone_resync(${['MQ999821', 'MQ999822']}::text[], 'test')`;
      await commitNow();
      const act = async (id: string) => (await tx`select r.run_label, m.review_status from cms.cms_question_mappings m join cms.cms_mapping_runs r on r.run_id = m.run_id
                                                  where m.question_id = ${id} and m.is_active`)[0];
      expect(await act('MQ999821')).toEqual({ run_label: p!.other, review_status: 'accepted' });
      expect(await act('MQ999822')).toEqual({ run_label: p!.act, review_status: 'accepted' });   // the clone's own decision stands
      expect((await plan(tx, ['MQ999821', 'MQ999822'])).filter((x) => x.change !== 'kept')).toEqual([]);
    });
  });
});

async function rolledBackValue<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  let out!: T;
  await rolledBack(async (tx) => { out = await fn(tx); });
  return out;
}
