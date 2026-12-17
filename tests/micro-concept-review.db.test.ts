// Micro-concepts build step 4 (0071): approve / reject / retire a micro-concept (approving approves its primary questions
// through cms_approve_questions), flag a question link, the tree views. Local DB; every test is ONE rolled-back
// transaction. Made-up micro-concepts (our own words) on local Math questions.
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect } from '../scripts/lib/db.ts';
import { assertLocal, LOCAL_CMS_READER_URL, LOCAL_SUPERUSER_URL } from '../scripts/local-bootstrap.ts';

assertLocal(LOCAL_SUPERUSER_URL);
const su = postgres(LOCAL_SUPERUSER_URL, { max: 1, onnotice: () => {} });
const reader = connect(LOCAL_CMS_READER_URL);
let adminId = '';
let A = '', B = '', MIS = '', MIS2 = '', MIS3 = '';
let QA: string[] = [], QB: string[] = [];
beforeAll(async () => {
  adminId = (await su`select value #>> '{}' as id from cms.cms_config where key = 'admin_user_id'`)[0]!.id;
  const rows = await su`select vc.concept_id, array_agg(distinct q.question_id order by q.question_id) as qs
      from cms.cms_version_concepts vc join cms.cms_question_versions v on v.version_id = vc.version_id
      join cms.cms_questions q on q.question_id = v.question_id and q.current_version = v.version_no
     where vc.involvement = 1.0 and q.subject = 'math' and q.bank = 'production' and q.retired_at is null
     group by vc.concept_id having count(distinct q.question_id) >= 6 order by vc.concept_id limit 2`;
  [A, B] = rows.map((r) => r.concept_id as string) as [string, string];
  [QA, QB] = rows.map((r) => (r.qs as string[]).slice(0, 6)) as [string[], string[]];
  [MIS, MIS2, MIS3] = (await su`select misconception_id as id from cms.cms_misconceptions order by misconception_id limit 3`).map((r) => r.id as string) as [string, string, string];
});
afterAll(async () => { await Promise.all([su.end(), reader.end()]); });

class Done extends Error {}
type Tx = postgres.TransactionSql;
type H = { as: (uid?: string) => Promise<void>; owner: () => Promise<void> };
async function rolledBack(fn: (tx: Tx, h: H) => Promise<void>) {
  await su.begin(async (tx) => {
    const as = async (uid = adminId) => { await tx.unsafe('set local role authenticated'); await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: uid, role: 'authenticated' })}, true)`; };
    const owner = async () => { await tx.unsafe('reset role'); };
    await fn(tx, { as, owner });
    throw new Done();
  }).catch((e) => { if (!(e instanceof Done)) throw e; });
}
const fails = (tx: Tx, fn: (sp: Tx) => Promise<unknown>, re: RegExp) => expect(tx.savepoint((sp) => fn(sp as unknown as Tx))).rejects.toThrow(re);

const M1 = 'MCR-9901', M2 = 'MCR-9902', M3 = 'MCR-9903';
/** q1, q2 approvable (primary M1); q3 primary M1 but its originality check is pending; q4 primary M1, flagged;
 *  q5 secondary on M1, primary M3 (concept B); q6 primary M2. A proposed misconception linked to M1. */
async function setup(tx: Tx) {
  const [q1, q2, q3, q4, q5, q6] = QA as [string, string, string, string, string, string];
  await tx`insert into cms.cms_micro_concepts (micro_id, concept_id, name, statement, type) values
    (${M1}, ${A}, 'Plain case', 'Start from the basic idea, then check each step.', 'base_skill'),
    (${M2}, ${A}, 'Counts the wrong parts', 'Count only the parts the question asks about.', 'misconception'),
    (${M3}, ${B}, 'Plain case B', 'Use the basic method first.', 'base_skill')`;
  await tx`update cms.cms_question_versions v set status = 'draft', attributes_pending = false, originality_pending = (q.question_id = ${q3}),
      image_status = null, image_path = null, tier = case when q.question_id = ${q2} then 'Achiever' else 'School' end, math_difficulty = 'Simple'
    from cms.cms_questions q where q.question_id = v.question_id and v.version_no = q.current_version and q.question_id in ${tx(QA)}`;
  await tx`update cms.cms_questions set approved_version = null where question_id in ${tx(QA)}`;
  await tx`insert into cms.cms_question_micro_concepts (question_id, micro_id, role, confidence, flagged, flag_note) values
    (${q1}, ${M1}, 'primary', 'high', false, null), (${q2}, ${M1}, 'primary', 'medium', false, null), (${q3}, ${M1}, 'primary', 'high', false, null),
    (${q4}, ${M1}, 'primary', 'high', true, 'Answer looks wrong'), (${q5}, ${M3}, 'primary', 'high', false, null), (${q5}, ${M1}, 'secondary', 'medium', false, null),
    (${q6}, ${M2}, 'primary', 'high', false, null)`;
  await tx`update cms.cms_misconceptions set status = 'proposed' where misconception_id = ${MIS}`;
  await tx`update cms.cms_misconceptions set status = 'draft' where misconception_id = ${MIS2}`;
  await tx`update cms.cms_misconceptions set status = 'retired' where misconception_id = ${MIS3}`;
  await tx`insert into cms.cms_micro_concept_misconceptions (micro_id, misconception_id) values (${M1}, ${MIS}), (${M1}, ${MIS2}), (${M1}, ${MIS3})`;
  return { q1, q2, q3, q4, q5, q6 };
}
const status = async (tx: Tx, id: string) => (await tx`select v.status from cms.cms_questions q join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version where q.question_id = ${id}`)[0]!.status as string;
type Res = { decision: string; changed: boolean; approved: { question_id: string }[]; already: { question_id: string }[]; skipped: { question_id: string; reason: string }[];
  misconceptions: { approved: string[]; already: string[]; skipped: unknown[] } };
const setStatus = async (tx: Tx, id: string, s: string, note: string | null = null) => (await tx`select cms.cms_set_micro_concept_status(${id}, ${s}, ${note}) as r`)[0]!.r as Res;
const flag = (tx: Tx, q: string, m: string, f: boolean, note: string | null = null) => tx`select cms.cms_flag_question_micro_concept(${q}, ${m}, ${f}, ${note}) as r`;
const maxReview = async (tx: Tx) => Number((await tx`select coalesce(max(review_id), 0) as m from cms.cms_reviews`)[0]!.m);
const auditSince = async (tx: Tx, n: number) => await tx`select target, target_table, target_id, action, reason, by_label, field_diff from cms.cms_reviews where review_id > ${n} order by review_id`;
const ids = (xs: { question_id: string }[]) => xs.map((x) => x.question_id).sort();

describe('cms_set_micro_concept_status (0071)', () => {
  it('approving approves the primary questions that can be approved; skips blocked and flagged; secondary and other micro-concepts untouched; misconception approved; audited', async () => {
    await rolledBack(async (tx, h) => {
      const q = await setup(tx);
      const n = await maxReview(tx);
      await h.as();
      const r = await setStatus(tx, M1, 'active', 'looks right');
      expect(r.decision).toBe('approve');
      expect(ids(r.approved)).toEqual([q.q1, q.q2].sort());
      expect(r.skipped.map((s) => s.question_id).sort()).toEqual([q.q3, q.q4].sort());
      expect(r.skipped.find((s) => s.question_id === q.q3)!.reason).toMatch(/originality check is pending/);
      expect(r.skipped.find((s) => s.question_id === q.q4)!.reason).toBe('flagged: Answer looks wrong');
      expect(r.misconceptions.approved).toEqual([MIS, MIS2]);   // proposed and draft
      expect(r.misconceptions.skipped).toEqual([{ misconception_id: MIS3, reason: 'retired' }]);
      await h.owner();
      expect(await status(tx, q.q1)).toBe('approved');
      expect(await status(tx, q.q2)).toBe('approved');
      expect(await status(tx, q.q3)).toBe('draft');
      expect(await status(tx, q.q4)).toBe('draft');
      expect(await status(tx, q.q5)).toBe('draft');   // secondary on M1 never approves
      expect(await status(tx, q.q6)).toBe('draft');   // another micro-concept
      const [m] = await tx`select status, approved_at, approved_by from cms.cms_micro_concepts where micro_id = ${M1}`;
      expect(m!.status).toBe('active'); expect(m!.approved_at).not.toBeNull(); expect(m!.approved_by).toBe(adminId);
      expect((await tx`select misconception_id, status from cms.cms_misconceptions where misconception_id in (${MIS}, ${MIS2}, ${MIS3}) order by 1`).map((x) => x.status)).toEqual(['active', 'active', 'retired']);
      const audit = await auditSince(tx, n);
      const qa = audit.filter((a) => a.target === 'question_version');
      expect(qa.map((a) => a.target_id.split(' ')[0]).sort()).toEqual([q.q1, q.q2].sort());
      expect(qa.every((a) => a.action === 'approve' && a.by_label === `Sambit (micro-concept ${M1})` && a.reason === 'looks right')).toBe(true);
      const mc = audit.filter((a) => a.target_table === 'cms_micro_concepts');
      expect(mc).toHaveLength(1);
      expect(mc[0]!.field_diff).toMatchObject({ status: { before: 'proposed', after: 'active' }, decision: 'approve', misconceptions_approved: [MIS, MIS2] });
      expect((mc[0]!.field_diff.questions_approved as string[]).sort()).toEqual([q.q1, q.q2].sort());
      expect(audit.filter((a) => a.target_table === 'cms_misconceptions').map((a) => a.target_id)).toEqual([MIS, MIS2]);
    });
  });

  it('re-approving is a no-op (no change, no audit row); after a flag is cleared it approves only that question', async () => {
    await rolledBack(async (tx, h) => {
      const q = await setup(tx);
      await h.as();
      await setStatus(tx, M1, 'active');
      const n = await maxReview(tx);
      const r = await setStatus(tx, M1, 'active');
      expect(r).toMatchObject({ decision: 'reapprove', changed: false, approved: [] });
      expect(ids(r.already)).toEqual([q.q1, q.q2].sort());
      expect(r.misconceptions.already).toEqual([MIS, MIS2]);
      expect(await auditSince(tx, n)).toHaveLength(0);
      await flag(tx, q.q4, M1, false);
      const r2 = await setStatus(tx, M1, 'active');
      expect(r2).toMatchObject({ decision: 'reapprove', changed: true });
      expect(ids(r2.approved)).toEqual([q.q4]);
      const a = await auditSince(tx, n);
      expect(a.map((x) => x.target_table)).toEqual(['cms_question_micro_concepts', 'cms_question_versions', 'cms_micro_concepts']);
    });
  });

  it('a question flagged on ANY of its links is skipped', async () => {
    await rolledBack(async (tx, h) => {
      const q = await setup(tx);
      await h.as();
      await flag(tx, q.q5, M1, true, 'Wrong secondary link');   // flag on the secondary link of q5
      const r = await setStatus(tx, M3, 'active');
      expect(r.approved).toEqual([]);
      expect(r.skipped).toEqual([{ question_id: q.q5, reason: 'flagged: Wrong secondary link' }]);
    });
  });

  it('reject leaves questions untouched; retire keeps approved questions approved; back to proposed works; already-in-status is refused', async () => {
    await rolledBack(async (tx, h) => {
      const q = await setup(tx);
      await h.as();
      const before = await tx`select question_id, version_no, status from cms.cms_question_versions where question_id in ${tx(QA)} order by 1, 2`;
      const r = await setStatus(tx, M2, 'retired', 'not a real failure point');
      expect(r).toMatchObject({ decision: 'reject', approved: [], skipped: [] });
      expect(await tx`select question_id, version_no, status from cms.cms_question_versions where question_id in ${tx(QA)} order by 1, 2`).toEqual(before);
      expect((await tx`select count(*)::int as n from cms.cms_question_micro_concepts where micro_id = ${M2}`)[0]!.n).toBe(1);
      await fails(tx, (sp) => setStatus(sp, M2, 'retired'), /already retired/);
      expect((await setStatus(tx, M2, 'proposed')).decision).toBe('back_to_proposed');
      await setStatus(tx, M1, 'active');
      const ret = await setStatus(tx, M1, 'retired');
      expect(ret.decision).toBe('retire');
      expect(await status(tx, q.q1)).toBe('approved');
      await fails(tx, (sp) => setStatus(sp, M1, 'done'), /Unknown status/);
      await fails(tx, (sp) => setStatus(sp, 'MCR-0000', 'active'), /does not exist/);
    });
  });

  it('only the admin can act: another signed-in user and cms_reader are refused', async () => {
    await rolledBack(async (tx, h) => {
      const q = await setup(tx);
      await h.as('00000000-0000-0000-0000-000000000001');
      await fails(tx, (sp) => setStatus(sp, M1, 'active'), /Only the CMS admin/);
      await fails(tx, (sp) => flag(sp, q.q1, M1, true, 'x'), /Only the CMS admin/);
      await h.owner();
      const [p] = await tx`select has_function_privilege('cms_reader', 'cms.cms_set_micro_concept_status(text, text, text)', 'execute') as a,
        has_function_privilege('cms_reader', 'cms.cms_flag_question_micro_concept(text, text, boolean, text)', 'execute') as b,
        has_function_privilege('cms_gen_writer', 'cms.cms_set_micro_concept_status(text, text, text)', 'execute') as c,
        has_function_privilege('anon', 'cms.cms_set_micro_concept_status(text, text, text)', 'execute') as d,
        has_function_privilege('authenticated', 'cms.cms_set_micro_concept_status(text, text, text)', 'execute') as e`;
      expect(p).toEqual({ a: false, b: false, c: false, d: false, e: true });
    });
    // cms_reader (its own login): can browse the tree views, cannot act
    await expect(reader`select cms.cms_set_micro_concept_status('MCR-0001', 'active', null)`).rejects.toThrow(/permission denied/);
    await expect(reader`select cms.cms_flag_question_micro_concept('MQ000001', 'MCR-0001', true, 'x')`).rejects.toThrow(/permission denied/);
    for (const v of ['cms_micro_concept_stats', 'cms_micro_concept_question_rows', 'cms_micro_concept_concepts']) {
      expect((await reader.unsafe(`select count(*)::int as n from cms.${v}`))[0]!.n).toBeGreaterThanOrEqual(0);
    }
  });

  it('rolls back as a whole: a failure after the cascade leaves no question approved and no audit row', async () => {
    await rolledBack(async (tx, h) => {
      const q = await setup(tx);
      await tx.unsafe(`create function cms.cms_zz_fail() returns trigger language plpgsql set search_path = '' as $$ begin raise exception 'zz forced failure'; end; $$`);
      await tx.unsafe(`create trigger cms_zz_fail before update on cms.cms_micro_concepts for each row execute function cms.cms_zz_fail()`);
      const n = await maxReview(tx);
      await h.as();
      await fails(tx, (sp) => setStatus(sp, M1, 'active'), /zz forced failure/);
      await h.owner();
      expect(await status(tx, q.q1)).toBe('draft');
      expect((await tx`select status from cms.cms_misconceptions where misconception_id = ${MIS}`)[0]!.status).toBe('proposed');
      expect(await auditSince(tx, n)).toHaveLength(0);
    });
  });
});

describe('cms_flag_question_micro_concept (0071)', () => {
  it('flags with a note and clears; audited; refuses no note, repeats and unknown links', async () => {
    await rolledBack(async (tx, h) => {
      const q = await setup(tx);
      const n = await maxReview(tx);
      await h.as();
      await fails(tx, (sp) => flag(sp, q.q1, M1, true, '  '), /needs a note/);
      await flag(tx, q.q1, M1, true, 'Two answers fit');
      await fails(tx, (sp) => flag(sp, q.q1, M1, true, 'Two answers fit'), /already flagged/);
      await flag(tx, q.q1, M1, true, 'Two answers fit; check option C');   // a new note
      let [l] = await tx`select flagged, flag_note, flagged_at, flagged_by from cms.cms_question_micro_concepts where question_id = ${q.q1} and micro_id = ${M1}`;
      expect(l).toMatchObject({ flagged: true, flag_note: 'Two answers fit; check option C', flagged_by: adminId });
      await flag(tx, q.q1, M1, false);
      await fails(tx, (sp) => flag(sp, q.q1, M1, false), /is not flagged/);
      await fails(tx, (sp) => flag(sp, q.q6, M1, true, 'x'), /is not linked/);
      [l] = await tx`select flagged, flag_note, flagged_at, flagged_by from cms.cms_question_micro_concepts where question_id = ${q.q1} and micro_id = ${M1}`;
      expect(l).toEqual({ flagged: false, flag_note: null, flagged_at: null, flagged_by: null });
      const a = await auditSince(tx, n);
      expect(a.map((x) => [x.target_table, x.target_id, x.action, x.reason])).toEqual([
        ['cms_question_micro_concepts', `${q.q1} · ${M1}`, 'edit_catalogue', 'Two answers fit'],
        ['cms_question_micro_concepts', `${q.q1} · ${M1}`, 'edit_catalogue', 'Two answers fit; check option C'],
        ['cms_question_micro_concepts', `${q.q1} · ${M1}`, 'edit_catalogue', 'flag cleared']]);
      expect(a[2]!.field_diff).toEqual({ flagged: { before: true, after: false }, flag_note: { before: 'Two answers fit; check option C', after: null } });
      expect(await status(tx, q.q1)).toBe('draft');   // flagging never changes the question
    });
  });
});

describe('tree views (0071)', () => {
  it('stats: primary/secondary, gap-strip bands (school = primary only; Achiever = both), flagged, cross-concept; concept roll-up', async () => {
    await rolledBack(async (tx) => {
      const q = await setup(tx);
      // q5's primary is M3 (concept B), but q5's main concept is A: cross-concept
      const [s1] = await tx`select * from cms.cms_micro_concept_stats where micro_id = ${M1}`;
      expect(s1).toMatchObject({ n_primary: 4, n_secondary: 1, n_simple: 3, n_medium: 0, n_complex: 0, n_achiever: 1, n_band_total: 4, n_flagged: 1, n_cross: 1, n_misconceptions: 3, concept_id: A });
      const [s3] = await tx`select * from cms.cms_micro_concept_stats where micro_id = ${M3}`;
      expect(s3).toMatchObject({ n_primary: 1, n_secondary: 0, n_simple: 1, n_cross: 1 });
      const rows = await tx`select question_id, role, band, cross_concept, question_flagged, primary_micro_id from cms.cms_micro_concept_question_rows where micro_id = ${M1} order by question_id`;
      expect(rows.find((r) => r.question_id === q.q2)!.band).toBe('Achiever');
      expect((await tx`select reason from cms.cms_approval_blockers where question_id = ${q.q3}`).map((x) => x.reason)).toEqual(['originality_pending']);
      expect(rows.find((r) => r.question_id === q.q4)!.question_flagged).toBe(true);
      expect(rows.find((r) => r.question_id === q.q5)).toMatchObject({ role: 'secondary', cross_concept: true, primary_micro_id: M3 });
      const [c] = await tx`select * from cms.cms_micro_concept_concepts where concept_id = ${A}`;
      expect(c).toMatchObject({ n_micro: 2, n_micro_active: 0, n_questions: 6, n_primary_questions: 5 });
    });
  });
});
