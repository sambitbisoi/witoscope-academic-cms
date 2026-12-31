// 0091 (Sambit, 29 Dec 2026): a Science question's class = the class of its primary content row, automatically.
// Local DB; every test runs in ONE transaction that is rolled back. Synthetic rows (our own words) on topic ST0325 / chapter
// SC48 (home class 6), as the other Science tests.
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect } from '../scripts/lib/db.ts';
import { assertLocal, LOCAL_CMS_OWNER_URL, LOCAL_SUPERUSER_URL } from '../scripts/local-bootstrap.ts';
import { runScience } from '../scripts/lib/science-import.ts';
import type { Master, MasterQuestion, MasterRow } from '../scripts/lib/science-master.ts';
import { SCIENCE_REPORT_SCHEMA, type ScienceReport } from '../scripts/lib/science-originality.ts';
import { scienceClassMismatches } from '../scripts/lib/science-class.ts';

assertLocal(LOCAL_SUPERUSER_URL);
const su = postgres(LOCAL_SUPERUSER_URL, { max: 1, onnotice: () => {} });
const owner = connect(LOCAL_CMS_OWNER_URL);
let adminId = '';
beforeAll(async () => { adminId = (await su`select value #>> '{}' as id from cms.cms_config where key = 'admin_user_id'`)[0]!.id; });
afterAll(async () => { await su.end(); await owner.end(); });

class Done extends Error {}
type Tx = postgres.TransactionSql;
async function rolledBack(db: postgres.Sql, fn: (tx: Tx) => Promise<void>) {
  await db.begin(async (tx) => { await fn(tx); throw new Done(); }).catch((e) => { if (!(e instanceof Done)) throw e; });
}
const asAdmin = async (tx: Tx) => { await tx.unsafe('set local role authenticated'); await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: adminId, role: 'authenticated' })}, true)`; };
const asOwner = async (tx: Tx) => { await tx.unsafe('reset role'); };
const cls = async (tx: Tx, id: string) => (await tx`select class, class_override from cms.cms_questions where question_id = ${id}`)[0]!;
const classAudit = async (tx: Tx, id: string) => (await tx`select field_diff, by_label, reason from cms.cms_reviews
  where target_table = 'cms_questions' and target_id = ${id} and by_label = 'class from primary' order by review_id`)
  .map((a) => `${a.field_diff.class.before}→${a.field_diff.class.after} (${a.reason})`);

// ---------------------------------------------------------------- 1. import: topic home class 6, rows of class 4
const SRC = { source_id: 'DAV-zz-test-book', publisher: 'DAV' as const, kind: 'scanned_pdf' as const, title: 'DAV Class 6 – test book', class: 6, page_offset: -200, file: 'DAV/Source/Class 6/zz.pdf', shorts: ['ZZ'] };
const row = (id: string, cls: number): MasterRow => ({
  row_id: id, topic_id: 'ST0325', chapter_id: 'SC48', row_class: cls, type: 'Fact', chapter_role: 'Core', content: `Test content of ${id} in our own words.`,
  why_it_matters: null, misconceptions: 'A test belief.', diagram_description: null, picture_question: false, question_use: 'OK', safety: null, source: 'Book',
  found_in: 'DAV only', confidence: 'high', notes: null, time_sensitive: false, time_checked_year: null, accuracy_flag: false, master_file: 'Class4_ZZ_content',
  book: 'DAV Class 4', book_chapter_no: 4, book_chapter_title: 'Test', appears_in: 'DAV C4 test', sort: 1, topic_classes_mapped: null, topic_taught_in: null, revisit: null, also_in_rows: [],
  citations: [{ source_id: SRC.source_id, page_from: 203, page_to: 204, raw: 'ZZ pp.203–204' }], sheet_status: null, sheet: 2,
});
const question = (qid: string, rowId: string, rowClass: number, text = `Test question ${qid}?`): MasterQuestion => ({
  qid, topic_id: 'ST0325', row_class: rowClass, tier: 'L2', sheet_format: 'Scenario MCQ', format: 'MCQ-4', text, options: ['w', 'x', 'y', 'z'], correct: 'y',
  explanation: 'Because y.', misconception_targeted: null, picture_needed: false, figure_description: null, safety_note: null,
  confidence: 'high', notes: null, links: [{ row_id: rowId, role: 'direct' }], citations: [{ source_id: SRC.source_id, page_from: 203, page_to: 203, raw: 'DAV ZZ p.203' }], sheet: 2, hash: `hash-${qid}-${text}`,
});
const master = (rows: MasterRow[], questions: MasterQuestion[]): Master => ({ path: '/tmp/zz.xlsx', sha256: 'sha-test', rows, questions, books: [], sources: [SRC], problems: [] });
const clear = (key: string) => ({ key, result: 'clear' as const, similarity: 0.2, same_numbers: false, closest_ref: `${SRC.source_id} p3` });
const report = (m: Master): ScienceReport => ({
  file_schema: SCIENCE_REPORT_SCHEMA, tool: 'test', master_sha256: m.sha256, checked_at: new Date().toISOString(), threshold: 0.6, near_copy_threshold: 0.85, read: [], missing: [],
  rows: m.rows.map((r) => clear(r.row_id)), questions: m.questions.map((q) => clear(q.qid)),
});

describe('Science class = primary row class (0091)', () => {
  it('import: a pack whose topic home class (6) differs from the row class (4) gives class 4; a re-import keeps it; no audit for new questions', async () => {
    await rolledBack(owner, async (tx) => {
      const [t] = await tx`select class from cms.cms_topics where topic_id = 'ST0325'`;
      expect(t!.class).toBe(6);
      const m1 = master([row('C4-ZZ-001', 4)], [question('ZZ-Q101', 'C4-ZZ-001', 4)]);
      const a = await runScience(owner, m1, report(m1), { dryRun: false, target: 'local', inTx: tx });
      const id = a.questions.created[0]!;
      expect(await cls(tx, id)).toEqual({ class: 4, class_override: null });
      expect(await classAudit(tx, id)).toEqual([]);                       // created in this transaction: nothing to audit
      // the re-import of a changed, unedited draft writes "class = topic home" again: the class stays the row's
      const m2 = master([row('C4-ZZ-001', 4)], [question('ZZ-Q101', 'C4-ZZ-001', 4, 'Test question ZZ-Q101, reworded?')]);
      const b = await runScience(owner, m2, report(m2), { dryRun: false, target: 'local', inTx: tx });
      expect(b.questions.replaced).toEqual([id]);
      expect(await cls(tx, id)).toEqual({ class: 4, class_override: null });
      expect((await scienceClassMismatches(tx as never)).mismatches).toEqual([]);
    });
  });

  // ---------------------------------------------------------------- 2. primary change, new version, row class change
  const ROWS: [string, number][] = [['C6-ZX-001', 6], ['C4-ZX-002', 4], ['C6-ZX-003', 6]];
  async function setup(tx: Tx) {
    await asOwner(tx);
    for (const [i, [id, c]] of ROWS.entries()) {
      await tx`insert into cms.cms_content_rows (row_id, topic_id, chapter_id, row_class, type, chapter_role, content, misconceptions, question_use, source, sort, content_hash)
        values (${id}, 'ST0325', 'SC48', ${c}, 'Fact', 'Core', ${`Test content ${id}: a magnet pulls iron clips.`}, ${`Test belief ${i + 1}a.`}, 'OK', 'Claude-added', ${9200 + i}, 'x')`;
      await tx`insert into cms.cms_row_misconceptions (row_id, item_no, text, source) values (${id}, 1, ${`Test belief ${i + 1}a.`}, 'row split')`;
    }
    await asAdmin(tx);
    const [r] = await tx`select cms.cms_add_questions(${tx.json({ topic_id: 'ST0325', origin: 'manual', questions: [{ row: 1, text: 'Which one does a magnet pull?', format: 'MCQ-4',
      options: ['Wood', 'Iron nail', 'Glass', 'Paper'], correct: 'Iron nail', level: 6, picture_needed: false, solution: 'Iron nail. A magnet pulls iron.',
      content_rows: [{ row_id: 'C6-ZX-001', role: 'direct' }, { row_id: 'C4-ZX-002', role: 'direct' }, { row_id: 'C6-ZX-003', role: 'supporting' }] }] } as never)}) as r`;
    const id = (r!.r as { added: { question_id: string }[] }).added[0]!.question_id;
    await asOwner(tx);
    // old rows created "before this transaction" for the audit rule: the question's created_at is moved back
    await tx`update cms.cms_questions set created_at = now() - interval '1 day' where question_id = ${id}`;
    await tx`update cms.cms_question_content_rows l set rank_proposed = true from cms.cms_question_versions v where v.version_id = l.version_id and v.question_id = ${id} and l.rank = 'primary'`;
    return id;
  }
  const decide = (tx: Tx, p: Record<string, unknown>) => tx`select cms.cms_decide_primary(${tx.json({ version_no: 1, ...p } as never)})`;

  it('changing the primary to a row of another class moves the class (audited); confirm changes nothing; class_override is kept', async () => {
    await rolledBack(su, async (tx) => {
      const id = await setup(tx);
      expect(await cls(tx, id)).toEqual({ class: 6, class_override: null });   // primary C6-ZX-001
      await tx`update cms.cms_questions set class_override = 5 where question_id = ${id}`;
      await asAdmin(tx);
      await decide(tx, { question_id: id, decision: 'reject', row_id: 'C6-ZX-001' });   // no primary left: class stays
      expect((await cls(tx, id)).class).toBe(6);
      await decide(tx, { question_id: id, decision: 'change', row_id: 'C4-ZX-002' });
      expect(await cls(tx, id)).toEqual({ class: 4, class_override: 5 });
      await decide(tx, { question_id: id, decision: 'change', row_id: 'C6-ZX-001' });
      expect(await cls(tx, id)).toEqual({ class: 6, class_override: 5 });
      await asOwner(tx);
      expect(await classAudit(tx, id)).toEqual(['6→4 (class follows the primary content row C4-ZX-002)', '4→6 (class follows the primary content row C6-ZX-001)']);
    });
  });

  it('a direct write of class is held to the rule; a new current version follows its own primary; a row class change carries its questions', async () => {
    await rolledBack(su, async (tx) => {
      const id = await setup(tx);
      await tx`update cms.cms_questions set class = 2 where question_id = ${id}`;
      expect((await cls(tx, id)).class).toBe(6);
      // v2 with primary C4-ZX-002: links written before current_version moves (as an edit does) → class follows at the switch
      const [v1] = await tx`select v.* from cms.cms_question_versions v where v.question_id = ${id} and v.version_no = 1`;
      const { version_id: _drop, version_no: _no, ...cols } = v1 as Record<string, unknown>;
      await tx`update cms.cms_question_versions set status = 'rejected' where version_id = ${v1!.version_id}`;   // one open version at a time
      const [v2] = await tx`insert into cms.cms_question_versions ${tx({ ...cols, version_no: 2, status: 'draft' } as never)} returning version_id`;
      await tx`insert into cms.cms_question_content_rows (version_id, row_id, role, rank) values (${v2!.version_id}, 'C4-ZX-002', 'direct', 'primary'), (${v2!.version_id}, 'C6-ZX-001', 'direct', 'secondary')`;
      expect((await cls(tx, id)).class).toBe(6);                           // v2 not current yet
      await tx`update cms.cms_questions set current_version = 2 where question_id = ${id}`;
      expect((await cls(tx, id)).class).toBe(4);
      await tx`update cms.cms_content_rows set row_class = 3 where row_id = 'C4-ZX-002'`;
      expect((await cls(tx, id)).class).toBe(3);
      expect(await classAudit(tx, id)).toEqual(['6→4 (class follows the primary content row C4-ZX-002)', '4→3 (class follows the primary content row C4-ZX-002)']);
    });
  });

  it('Math and Grammar are unchanged: a class write sticks, nothing is audited', async () => {
    await rolledBack(owner, async (tx) => {
      for (const subject of ['math', 'grammar']) {
        const [q] = await tx`select question_id, class from cms.cms_questions where subject = ${subject} and bank = 'production' order by question_id limit 1`;
        const to = q!.class === 1 ? 2 : 1;
        await tx`update cms.cms_questions set class = ${to} where question_id = ${q!.question_id}`;
        expect((await cls(tx, q!.question_id)).class).toBe(to);
        expect(await classAudit(tx, q!.question_id)).toEqual([]);
      }
    });
  });
});
