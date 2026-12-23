// 0083: class levels recalculated only for what changed (fixes 1–3 of CMS-updates/2026-12-22-origin-phase1/perf/findings.md).
// Needs a local copy WITH real-shaped data, 0082, the back-fill and 0083 (e.g. LOCAL_CMS_DB=cms_lv_test).
// Every test is ONE rolled-back transaction; deferred triggers are fired inside it with SET CONSTRAINTS ALL IMMEDIATE (= COMMIT).
// After each change: the stored levels equal the fresh full calculation (cms_micro_class_levels_fresh), the stored
// contributions equal a fresh build from the links view, and the shape keys equal cms_shape_key_fresh.
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertLocal, LOCAL_SUPERUSER_URL } from '../scripts/local-bootstrap.ts';

assertLocal(LOCAL_SUPERUSER_URL);
const su = postgres(LOCAL_SUPERUSER_URL, { max: 1, onnotice: () => {} });
let has83 = false;
beforeAll(async () => {
  has83 = (await su`select count(*)::int as n from information_schema.tables where table_schema = 'cms' and table_name = 'cms_levels_contrib'`)[0]!.n === 1;
});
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
const state = async (tx: Tx) => (await tx`select dirty_txid, recalc_at, last_result from cms.cms_levels_state`)[0]!;
/** levels, contributions and shape keys off a fresh full calculation, and rows left in the dirty list */
async function off(tx: Tx) {
  const [r] = await tx`
    with f as (select question_id, key, class, min(origin) as origin, bool_or(strong) as strong, bool_or(not strong) as weak from cms.cms_micro_level_links group by 1, 2, 3)
    select (select count(*)::int from cms.cms_micro_class_levels_fresh f full join (select * from cms.cms_micro_class_levels where in_scope) s using (key, class)
             where s.key is null or f.key is null or (f.calc_value, f.n_dav, f.n_ncert, f.n_low, f.via_concept) is distinct from (s.calc_value, s.n_dav, s.n_ncert, s.n_low, s.via_concept)) as levels,
           (select count(*)::int from f full join cms.cms_levels_contrib c using (question_id, key, class)
             where c.question_id is null or f.question_id is null or (f.origin, f.strong, f.weak) is distinct from (c.origin, c.strong, c.weak)) as contrib,
           (select count(*)::int from cms.cms_questions q left join cms.cms_shape_key_fresh f using (question_id) where q.shape_key is distinct from f.shape_key) as shape,
           (select count(*)::int from cms.cms_levels_dirty) as dirty`;
  return r as { levels: number; contrib: number; shape: number; dirty: number };
}
const clean = { levels: 0, contrib: 0, shape: 0, dirty: 0 };

describe('class levels, incremental (0083)', () => {
  it('starts equal to a fresh full calculation', async () => {
    if (!has83) return;
    await rolledBack(async (tx) => { expect(await off(tx)).toEqual(clean); });
  });

  it('fix 1: a new, unmapped Math question asks for no recalculation (its origin fill at commit included)', async () => {
    if (!has83) return;
    await rolledBack(async (tx, commitNow) => {
      const before = await state(tx);
      const [src] = await tx`select q.question_id, v.version_id from cms.cms_questions q join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version
                              where q.subject = 'math' and q.origin = 'ncert' and q.bank = 'production' and q.retired_at is null order by q.question_id limit 1`;
      await tx`insert into cms.cms_questions (question_id, bank, subject, file_key, chapter_id, current_version, topic_id, class, typical_set_id, clone_batch_id, locale)
               select 'MQ999901', 'production', 'math', 'MC99-9901', chapter_id, 1, topic_id, class, typical_set_id, clone_batch_id, locale from cms.cms_questions where question_id = ${src!.question_id}`;
      const cols = (await tx`select string_agg(quote_ident(column_name), ', ' order by ordinal_position) as c from information_schema.columns
                             where table_schema = 'cms' and table_name = 'cms_question_versions' and is_identity = 'NO' and is_generated = 'NEVER'
                               and column_name not in ('question_id', 'version_id', 'version_no', 'status', 'created_from')`)[0]!.c as string;
      const [v] = await tx.unsafe(`insert into cms.cms_question_versions (question_id, version_no, status, created_from, ${cols})
                                   select 'MQ999901', 1, 'draft', 'import', ${cols} from cms.cms_question_versions where version_id = $1 returning version_id`, [src!.version_id]);
      await tx`insert into cms.cms_version_source_refs (version_id, ref_id, relation) select ${v!.version_id}, ref_id, relation from cms.cms_version_source_refs where version_id = ${src!.version_id}`;
      await commitNow();
      expect((await tx`select origin from cms.cms_questions where question_id = 'MQ999901'`)[0]!.origin).toBe('ncert');   // filled at commit
      expect((await state(tx)).dirty_txid).toBe(before.dirty_txid);                                                        // nothing asked
      expect(await off(tx)).toEqual(clean);
    });
  });

  it('fix 2: a mapping link change recalculates only that question and its micro-concepts, and equals a fresh full calculation', async () => {
    if (!has83) return;
    await rolledBack(async (tx, commitNow) => {
      const [l] = await tx`select l.link_id from cms.cms_question_mapping_links l join cms.cms_question_mappings m on m.mapping_id = l.mapping_id and m.is_active
                            join cms.cms_questions q on q.question_id = m.question_id and q.origin in ('ncert', 'dav')
                           where l.removed_at is null and l.role = 'secondary' and l.association = 'high' order by l.link_id limit 1`;
      await tx`update cms.cms_question_mapping_links set association = 'low' where link_id = ${l!.link_id}`;
      await commitNow();
      const r = (await state(tx)).last_result;
      expect(r).toMatchObject({ mode: 'part', questions: 1 });
      expect(r.keys).toBeGreaterThan(0);
      expect(r.keys).toBeLessThan(20);
      expect(await off(tx)).toEqual(clean);
      await tx`update cms.cms_question_mapping_links set removed_at = now(), removed_by = gen_random_uuid() where link_id = ${l!.link_id}`;
      await commitNow();
      expect(await off(tx)).toEqual(clean);
    });
  });

  it('a retire, an origin change and an attribute change are each recalculated for that question', async () => {
    if (!has83) return;
    await rolledBack(async (tx, commitNow) => {
      const [q] = await tx`select q.question_id from cms.cms_questions q where q.subject = 'math' and q.origin = 'dav' and q.retired_at is null and q.shape_key is not null order by q.question_id limit 1`;
      await tx`update cms.cms_questions set retired_at = now() where question_id = ${q!.question_id}`;
      await commitNow();
      expect((await state(tx)).last_result).toMatchObject({ mode: 'part', questions: 1 });
      expect(await off(tx)).toEqual(clean);
      await tx`update cms.cms_questions set retired_at = null, origin = 'ncert' where question_id = ${q!.question_id}`;
      await commitNow();
      expect(await off(tx)).toEqual(clean);
      await tx`update cms.cms_question_versions v set steps = coalesce(v.steps, 0) + 1 from cms.cms_questions q where q.question_id = ${q!.question_id} and v.question_id = q.question_id and v.version_no = q.current_version`;
      await commitNow();
      expect((await state(tx)).last_result.shape_keys).toBe(1);
      expect(await off(tx)).toEqual(clean);
    });
  });

  it('a discovery group recorded equal to an MCR moves its questions to the MCR (key-level change)', async () => {
    if (!has83) return;
    await rolledBack(async (tx, commitNow) => {
      const [g] = await tx`select g.group_pk, (select m.micro_id from cms.cms_micro_concepts m where m.concept_id = g.concept_id and m.status <> 'retired' order by m.micro_id limit 1) as mcr
                             from cms.cms_discovery_groups g join cms.cms_discovery_runs r on r.run_id = g.run_id
                            where g.kind = 'micro_concept' and g.status = 'pending' and g.existing_match_micro_id is null and r.status <> 'superseded'
                              and exists (select 1 from cms.cms_question_mapping_links l where l.group_pk = g.group_pk and l.removed_at is null)
                              and exists (select 1 from cms.cms_micro_concepts m where m.concept_id = g.concept_id and m.status <> 'retired')
                            order by g.group_pk limit 1`;
      await tx`update cms.cms_discovery_groups set existing_match_micro_id = ${g!.mcr} where group_pk = ${g!.group_pk}`;
      await commitNow();
      const r = (await state(tx)).last_result;
      expect(r.mode).toBe('part');
      expect(r.questions).toBeGreaterThan(0);
      expect((await tx`select in_scope from cms.cms_micro_class_levels where key = ${'G' + g!.group_pk} and class = 1`)[0]!.in_scope).toBe(false);
      expect(await off(tx)).toEqual(clean);
    });
  });

  it("a topic's other class recalculates only that topic's micro-concepts, with no question work", async () => {
    if (!has83) return;
    await rolledBack(async (tx, commitNow) => {
      const [t] = await tx`select t.topic_id, (select min(k) from generate_series(1, 6) k where k <> t.class and not exists (select 1 from cms.cms_topic_classes x where x.topic_id = t.topic_id and x.class = k)) as cls
                             from cms.cms_topics t where exists (select 1 from cms.cms_concepts c join cms.cms_micro_concepts m on m.concept_id = c.concept_id where c.topic_id = t.topic_id and c.subject = 'math')
                            order by t.topic_id limit 1`;
      await tx`insert into cms.cms_topic_classes (topic_id, class, source) values (${t!.topic_id}, ${t!.cls}, 'test')`;
      await commitNow();
      const r = (await state(tx)).last_result;
      expect(r).toMatchObject({ mode: 'part', questions: 0 });
      expect(r.keys).toBeGreaterThan(0);
      expect(await off(tx)).toEqual(clean);
    });
  });

  it("a mapping run's active flag asks for no recalculation", async () => {
    if (!has83) return;
    await rolledBack(async (tx) => {
      const before = await state(tx);
      await tx`update cms.cms_mapping_runs set note = coalesce(note, '') || ' ' where is_active`;
      expect((await state(tx)).dirty_txid).toBe(before.dirty_txid);
    });
  });

  it('more than 2,000 questions at once falls back to the full recalculation', async () => {
    if (!has83) return;
    await rolledBack(async (tx, commitNow) => {
      await tx`update cms.cms_questions set book_citations = book_citations || '[]'::jsonb, origin = case origin when 'ncert' then 'dav' else 'ncert' end
                where question_id in (select question_id from cms.cms_levels_contrib group by question_id order by question_id limit 2100)`;
      await commitNow();
      const r = (await state(tx)).last_result;
      expect(r.mode).toBe('full');
      expect(r.why_full).toMatch(/2100 questions/);
      expect(await off(tx)).toEqual(clean);
    });
  });
});
