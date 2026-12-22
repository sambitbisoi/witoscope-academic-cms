// Build phase 1 (0082): origin and lineage, Generate similar clones, origin corrections passed to clones, class levels (one-click
// save, recalculation at commit, manual values kept and carried), the triggers staying quiet for Science, and Math only (Science / English refused or skipped).
// Needs a local copy WITH real-shaped data, 0082 and the back-fill (e.g. LOCAL_CMS_DB=cms_origin_test, a copy of cms_origin_scratch).
// Every test is ONE rolled-back transaction; deferred triggers are fired inside it with SET CONSTRAINTS ALL IMMEDIATE while the
// role is still authenticated, which is what happens at COMMIT when the browser saves.
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadBundle } from '../scripts/lib/bundle.ts';
import { assertLocal, LOCAL_SUPERUSER_URL } from '../scripts/local-bootstrap.ts';
import { questionFromDb } from '../shared/fromDb.ts';
import { rowsFor } from '../shared/save.ts';
import type { DerivedConfig } from '../shared/types.ts';
import { structureHash } from '../shared/version.ts';

assertLocal(LOCAL_SUPERUSER_URL);
const su = postgres(LOCAL_SUPERUSER_URL, { max: 1, onnotice: () => {} });
let adminId = '';
let cfg: DerivedConfig;
let parent = '';           // a live Math book clone (NCERT, modelled_on)
let has82 = false;
beforeAll(async () => {
  has82 = (await su`select count(*)::int as n from information_schema.columns where table_schema = 'cms' and table_name = 'cms_questions' and column_name = 'origin'`)[0]!.n === 1;
  if (!has82) return;
  adminId = (await su`select value #>> '{}' as id from cms.cms_config where key = 'admin_user_id'`)[0]!.id;
  cfg = Object.fromEntries((await su`select key, value from cms.cms_config where key in ('multistep_bands','difficulty_points','load_thresholds')`).map((r) => [r.key, r.value])) as DerivedConfig;
  parent = (await su`select question_id from cms.cms_questions where subject = 'math' and bank = 'production' and retired_at is null and made_how = 'ai_clone'
                      and origin = 'ncert' and twin_group_id is null and book_page is not null order by question_id limit 1`)[0]?.question_id ?? '';
});
afterAll(async () => { await su.end(); });

class Done extends Error {}
type Tx = postgres.TransactionSql;
type H = { as: (uid?: string) => Promise<void>; owner: () => Promise<void>; commitNow: () => Promise<void> };
async function rolledBack(fn: (tx: Tx, h: H) => Promise<void>) {
  await su.begin(async (tx) => {
    const as = async (uid = adminId) => { await tx.unsafe('set local role authenticated'); await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: uid, role: 'authenticated' })}, true)`; };
    const owner = async () => { await tx.unsafe('reset role'); };
    const commitNow = async () => { await tx.unsafe('set constraints all immediate'); await tx.unsafe('set constraints all deferred'); };
    await fn(tx, { as, owner, commitNow });
    throw new Done();
  }).catch((e) => { if (!(e instanceof Done)) throw e; });
}
const fails = (tx: Tx, fn: (sp: Tx) => Promise<unknown>, re: RegExp) => expect(tx.savepoint((sp) => fn(sp as unknown as Tx))).rejects.toThrow(re);
const skip = () => !has82 || !parent;

/** a create payload copied from the parent (text changed), as Generate similar sends it, with the parent's book refs */
async function clonePayload(tx: Tx, of: string, text: string) {
  const [q] = await tx`select q.*, v.version_id from cms.cms_questions q join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version where q.question_id = ${of}`;
  const question = questionFromDb(await loadBundle(tx as never, Number(q!.version_id)));
  question.text = text;
  const rows = rowsFor(question, cfg, q!.class, () => q!.class);
  return { mode: 'create', base_version_no: null, content_hash: structureHash(question, question.topic_id), run_id: null,
    question: { subject: 'math', chapter_id: q!.chapter_id, class: q!.class, topic_id: question.topic_id, typical_set_id: question.typical_set_id,
      pattern_id: question.pattern_id ?? null, clone_batch_id: question.clone_batch_id, class_override: null, placement_note: null },
    version: { ...rows.version, tagged_by: 'ai' }, parts: rows.parts, options: rows.options, wrong_answers: rows.wrong_answers, concepts: rows.concepts,
    solutions: rows.solutions, hints: rows.hints, source_refs: rows.source_refs, reason: 'generated (test)', diff: { generated_from: of } };
}
const qrow = async (tx: Tx, id: string) => (await tx`select * from cms.cms_questions where question_id = ${id}`)[0]!;
const level = async (tx: Tx, key: string, cls: number) => (await tx`select * from cms.cms_micro_class_levels where key = ${key} and class = ${cls}`)[0]!;
const fresh = async (tx: Tx) => (await tx`select count(*)::int as n from cms.cms_micro_class_levels_fresh f left join cms.cms_micro_class_levels s using (key, class)
  where s.key is null or not s.in_scope or (f.calc_value, f.n_dav, f.n_ncert, f.n_low) is distinct from (s.calc_value, s.n_dav, s.n_ncert, s.n_low)`)[0]!.n as number;

describe('origin and lineage (0082)', () => {
  it('Generate similar: a clone keeps the book ref, records its parent and joins (or creates) the twin group', async () => {
    if (skip()) return;
    await rolledBack(async (tx, h) => {
      const p0 = await qrow(tx, parent);
      const pay1 = await clonePayload(tx, parent, 'Made-up clone one: 17 + 25 = ?');
      const pay2 = await clonePayload(tx, parent, 'Made-up clone two: 18 + 26 = ?');
      await h.as();
      const r1 = (await tx`select cms.cms_save_clone(${tx.json(pay1 as never)}, ${parent}) as r`)[0]!.r;
      const r2 = (await tx`select cms.cms_save_clone(${tx.json(pay2 as never)}, ${parent}) as r`)[0]!.r;
      await h.commitNow();   // the deferred fill and the recalculation fire as authenticated, as at COMMIT from the browser
      await h.owner();
      expect(r1.twin_group_id).toBe(`TG-${parent}`);
      for (const id of [r1.question_id, r2.question_id]) {
        const c = await qrow(tx, id);
        expect(c).toMatchObject({ parent_question_id: parent, made_how: 'ai_clone', origin: p0.origin, book_class: p0.book_class, book_page: p0.book_page,
          parent_source_ref: p0.parent_source_ref, twin_group_id: `TG-${parent}`, origin_by_hand: false });
        expect(c.book_citations).toEqual(p0.book_citations);
        const refs = await tx`select r.ref_id from cms.cms_version_source_refs r join cms.cms_question_versions v on v.version_id = r.version_id where v.question_id = ${id}`;
        expect(refs.map((x) => x.ref_id)).toEqual([p0.parent_source_ref]);
      }
      expect((await qrow(tx, parent)).twin_group_id).toBe(`TG-${parent}`);
      const audits = await tx`select target_id, action from cms.cms_reviews where action in ('twin_group', 'origin_set') and target_id in (${parent}, ${r1.question_id}, ${r2.question_id}) order by review_id`;
      expect(audits.map((a) => `${a.target_id === parent ? 'P' : 'C'}:${a.action}`)).toEqual(['P:twin_group', 'C:origin_set', 'C:origin_set']);
    });
  });

  it('only the admin can save a clone; the parent must exist', async () => {
    if (skip()) return;
    await rolledBack(async (tx, h) => {
      const pay = await clonePayload(tx, parent, 'Made-up clone: 1 + 1 = ?');
      await h.as('00000000-0000-4000-8000-0000000000ff');
      await fails(tx, (sp) => sp`select cms.cms_save_clone(${sp.json(pay as never)}, ${parent})`, /Only the CMS admin/);
      await h.as();
      await fails(tx, (sp) => sp`select cms.cms_save_clone(${sp.json(pay as never)}, 'MQ999999')`, /not in the CMS/);
    });
  });

  it('correcting a parent\'s book tag passes to its clones, except a clone corrected by hand', async () => {
    if (skip()) return;
    await rolledBack(async (tx, h) => {
      const pay1 = await clonePayload(tx, parent, 'Made-up clone A');
      const pay2 = await clonePayload(tx, parent, 'Made-up clone B');
      await h.as();
      const a = (await tx`select cms.cms_save_clone(${tx.json(pay1 as never)}, ${parent}) as r`)[0]!.r.question_id as string;
      const b = (await tx`select cms.cms_save_clone(${tx.json(pay2 as never)}, ${parent}) as r`)[0]!.r.question_id as string;
      await tx`select cms.cms_set_question_origin(${tx.json({ question_id: b, book_page: 3, reason: 'test: page checked by hand' } as never)})`;
      const p0 = await qrow(tx, parent);
      const res = (await tx`select cms.cms_set_question_origin(${tx.json({ question_id: parent, book_page: (p0.book_page as number) + 1, reason: 'test: page was off by one' } as never)}) as r`)[0]!.r;
      expect(res.clones_updated).toBe(1);
      await h.owner();
      expect((await qrow(tx, parent))).toMatchObject({ book_page: (p0.book_page as number) + 1, origin_by_hand: true });
      expect((await qrow(tx, a)).book_page).toBe((p0.book_page as number) + 1);
      expect((await qrow(tx, b)).book_page).toBe(3);
      const why = await tx`select reason from cms.cms_reviews where target_id = ${a} and action = 'origin_set' order by review_id desc limit 1`;
      expect(why[0]!.reason).toBe(`follows its parent ${parent}`);
      await h.as();
      await fails(tx, (sp) => sp`select cms.cms_set_question_origin(${sp.json({ question_id: a, book_citations: [{ source_id: 'X', text: 'book words' }] } as never)})`, /citations only/);
    });
  });

  it('a new question is filled at commit (a CMS-generated one with no book behind it is own / AI generated)', async () => {
    if (skip()) return;
    await rolledBack(async (tx, h) => {
      const pay = await clonePayload(tx, parent, 'Made-up fill draft');
      (pay as { source_refs: unknown[] }).source_refs = [];
      await h.as();
      const id = (await tx`select cms.cms_apply_save(${tx.json(pay as never)}) as r`)[0]!.r.question_id as string;
      expect((await qrow(tx, id)).origin).toBeNull();
      await h.commitNow();
      await h.owner();
      // cms_apply_save's create records created_from = generation: no book ref → own, AI generated
      expect(await qrow(tx, id)).toMatchObject({ origin: 'own', made_how: 'ai_generated', parent_question_id: null });
    });
  });

  it('twin groups: English and Math may carry one, Science may not; "extra" stays English only', async () => {
    if (skip()) return;
    await rolledBack(async (tx) => {
      const sci = (await tx`select question_id from cms.cms_questions where subject = 'science' limit 1`)[0]!.question_id;
      await fails(tx, (sp) => sp`update cms.cms_questions set twin_group_id = 'TG-TEST-1' where question_id = ${sci}`, /cms_questions_twins_english_math/);
      await tx`update cms.cms_questions set twin_group_id = 'TG-TEST-1' where question_id = ${parent}`;
      await fails(tx, (sp) => sp`update cms.cms_questions set is_extra = true where question_id = ${parent}`, /cms_questions_twins_english_math/);
    });
  });

  it('Math only: Science and English questions get no origin, no lineage and no correction', async () => {
    if (skip()) return;
    await rolledBack(async (tx, h) => {
      const ids = (await tx`(select question_id from cms.cms_questions where subject = 'science' limit 3) union all (select question_id from cms.cms_questions where subject = 'grammar' limit 3)`).map((r) => r.question_id as string);
      const r = (await tx`select cms.cms_origin_fill(${ids}::text[], true, 'test') as r`)[0]!.r;
      expect(r).toEqual({ filled: 0, changed: 0 });
      expect((await tx`select count(*)::int as n from cms.cms_questions where question_id = any (${ids}) and (origin is not null or made_how is not null or book_citations <> '[]' or origin_by_hand)`)[0]!.n).toBe(0);
      await h.as();
      await fails(tx, (sp) => sp`select cms.cms_set_question_origin(${sp.json({ question_id: ids[0], origin: 'ncert' } as never)})`, /Math questions only/);
      await fails(tx, (sp) => sp`select cms.cms_set_question_origin(${sp.json({ question_id: ids[3], origin: 'own' } as never)})`, /Math questions only/);
      const pay = await clonePayload(tx, parent, 'Science-parent draft');
      await fails(tx, (sp) => sp`select cms.cms_save_clone(${sp.json(pay as never)}, ${ids[0]!})`, /Math only/);
    });
  });
});

describe('class levels (0082)', () => {
  /** a micro-concept in scope that is "none" in class X, and a live NCERT/DAV question of book class X */
  async function pick(tx: Tx, kind: 'micro' | 'group' = 'micro') {
    const [c] = await tx`select l.key, l.class, l.group_pk from cms.cms_micro_class_levels l join cms.cms_micro_level_universe u on u.key = l.key
      where l.in_scope and l.kind = ${kind} and l.calc_value = 'none' and l.manual_value is null and coalesce(u.type, '') <> 'base_skill' order by l.key, l.class limit 1`;
    const [q] = await tx`select question_id, origin from cms.cms_questions where subject = 'math' and bank = 'production' and retired_at is null and origin in ('ncert', 'dav')
      and book_class = ${c!.class} and not exists (select 1 from cms.cms_question_micro_concepts h where h.question_id = cms_questions.question_id) order by question_id limit 1`;
    return { key: c!.key as string, cls: c!.class as number, group_pk: c!.group_pk as number | null, q: q!.question_id as string, origin: q!.origin as string };
  }

  it('a hand value saves at once, wins, is audited, survives recalculation; Auto clears it', async () => {
    if (skip()) return;
    await rolledBack(async (tx, h) => {
      const { key, cls } = await pick(tx);
      await h.as();
      await tx`select cms.cms_set_class_level(${key}, ${cls}, 'core', 'test: taught in class')`;
      const row = (await tx`select * from cms.cms_micro_class_level_rows where key = ${key}`)[0]!;
      expect(row[`v${cls}`]).toBe('core');
      expect(row[`c${cls}`]).toBe('none');
      expect(row.differs).toBe(true);
      await h.owner();
      await tx`select cms.cms_levels_mark()`;   // ask for a recalculation in this transaction
      await h.as(); await h.commitNow(); await h.owner();
      expect(await level(tx, key, cls)).toMatchObject({ manual_value: 'core', calc_value: 'none' });
      const a = await tx`select by_label, field_diff from cms.cms_reviews where action = 'class_level' and target_id = ${`${key} · C${cls}`} order by review_id`;
      expect(a.map((x) => x.field_diff.manual_value)).toEqual([{ before: null, after: 'core' }]);
      await h.as();
      await tx`select cms.cms_set_class_level(${key}, ${cls}, 'auto', null)`;
      await h.owner();
      expect((await level(tx, key, cls)).manual_value).toBeNull();
      await h.as();
      await fails(tx, (sp) => sp`select cms.cms_set_class_level(${key}, ${cls}, 'maybe', null)`, /core, noncore, none or auto/);
      await fails(tx, (sp) => sp`select cms.cms_set_class_level('G0', 1, 'core', null)`, /not a Math micro-concept in scope/);
      await h.as('00000000-0000-4000-8000-0000000000ff');
      await fails(tx, (sp) => sp`select cms.cms_set_class_level(${key}, ${cls}, 'core', null)`, /Only the CMS admin/);
    });
  });

  it('recalculates at commit after a hand mapping change and a retire: unrated secondary (= medium) → core, high primary → core, retired → back', async () => {
    if (skip()) return;
    await rolledBack(async (tx, h) => {
      const { key, cls, q, origin } = await pick(tx);
      const micro = key;
      // the hand mapping allows high / medium only; a secondary with no rating counts as medium
      await tx`insert into cms.cms_question_micro_concepts (question_id, micro_id, role, confidence, source) values (${q}, ${micro}, 'secondary', null, 'manual')`;
      await h.commitNow();
      expect(await level(tx, key, cls)).toMatchObject({ calc_value: 'core', n_low: 0, [origin === 'dav' ? 'n_dav' : 'n_ncert']: 1 });
      expect(await fresh(tx)).toBe(0);
      await tx`update cms.cms_question_micro_concepts set role = 'primary', confidence = 'high' where question_id = ${q} and micro_id = ${micro}`;
      await h.commitNow();
      expect(await level(tx, key, cls)).toMatchObject({ calc_value: 'core', [origin === 'dav' ? 'n_dav' : 'n_ncert']: 1 });
      expect(await fresh(tx)).toBe(0);
      await h.as();
      await tx`select cms.cms_retire(${q}, true, 'test retire')`;
      await h.commitNow(); await h.owner();
      expect((await level(tx, key, cls)).calc_value).toBe('none');
      expect(await fresh(tx)).toBe(0);
    });
  });

  it('a pending group accepted as an MCR goes out of scope and its hand values move to the MCR', async () => {
    if (skip()) return;
    await rolledBack(async (tx, h) => {
      const { key, cls, group_pk } = await pick(tx, 'group');
      await h.as();
      await tx`select cms.cms_set_class_level(${key}, ${cls}, 'noncore', 'test: hand value on a pending group')`;
      const res = (await tx`select cms.cms_accept_discovery_group(${group_pk}, null) as r`)[0]!.r;
      await h.commitNow(); await h.owner();
      expect((await level(tx, key, cls))).toMatchObject({ in_scope: false, manual_value: null });
      expect(await level(tx, res.micro_id, cls)).toMatchObject({ in_scope: true, manual_value: 'noncore' });
      expect((await level(tx, res.micro_id, cls)).manual_note).toMatch(/carried from group G/);
      expect(await fresh(tx)).toBe(0);
    });
  });

  it('stays quiet for Science and English writes (no recalculation asked)', async () => {
    if (skip()) return;
    await rolledBack(async (tx) => {
      const before = (await tx`select dirty_txid from cms.cms_levels_state`)[0]!.dirty_txid;
      await tx`update cms.cms_questions set placement_note = coalesce(placement_note, '') || ' ' where question_id in (select question_id from cms.cms_questions where subject in ('science', 'grammar') limit 50)`;
      await tx`update cms.cms_question_versions set author_notes = author_notes where question_id in (select question_id from cms.cms_questions where subject = 'science' limit 50)`;
      expect((await tx`select dirty_txid from cms.cms_levels_state`)[0]!.dirty_txid).toBe(before);
      await tx`update cms.cms_questions set placement_note = placement_note where question_id = ${parent}`;   // a Math row, but nothing that matters changed
      expect((await tx`select dirty_txid from cms.cms_levels_state`)[0]!.dirty_txid).toBe(before);
    });
  });
});
