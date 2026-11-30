// English E2 (0054): the Grammar concept import against THIS repo's local database (rolled back).
import postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import { connect } from '../scripts/lib/db.ts';
import { assertLocal, LOCAL_CMS_GEN_WRITER_URL, LOCAL_CMS_OWNER_URL } from '../scripts/local-bootstrap.ts';

assertLocal(LOCAL_CMS_OWNER_URL);
const sql = connect(LOCAL_CMS_OWNER_URL), writer = connect(LOCAL_CMS_GEN_WRITER_URL);
afterAll(async () => { await Promise.all([sql.end(), writer.end()]); });
class Done extends Error {}
async function inRollback(fn: (tx: postgres.TransactionSql) => Promise<void>, conn: postgres.Sql = sql) {
  await conn.begin(async (tx) => { await fn(tx); throw new Done(); }).catch((e) => { if (!(e instanceof Done)) throw e; });
}
const fails = (tx: postgres.TransactionSql, q: (sp: postgres.TransactionSql) => Promise<unknown>) => tx.savepoint(q as never);
const c = (id: string, extra: Record<string, unknown> = {}) => ({ concept_id: id, topic_id: id.slice(0, 6), name: `Test ${id}`, rule: 'Our rule.', examples: 'ex', class: 3, classes: [3, 4],
  frequency: 'Common', is_exception: false, secondary_topic_ids: ['GT0001'], source_note: 'IXL G3 A.1', review_note: 'Proposed', check_notes: null, notes: null, aliases: [],
  regional_flag: false, regional_note: null, regional_item_rule: null, regional_other_forms: [], misconceptions: ['First belief', 'Second belief'], content_hash: `h-${id}`, ...extra });
const imp = async (tx: postgres.TransactionSql, concepts: unknown[]) => (await tx`select cms.cms_import_grammar_concepts(${tx.json({ by_label: 'test', concepts } as never)}) as r`)[0]!.r.concepts as { concept_id: string; result: string }[];

describe('cms_import_grammar_concepts (0054)', () => {
  it('adds a concept Approved with its numbered items Approved; same = unchanged; Q45: an existing concept is never written, its differences are reported', async () => {
    await inRollback(async (tx) => {
      expect(await imp(tx, [c('GT0049-C91', { aliases: ['NEW-99-C01'], regional_flag: true, regional_item_rule: 'teach_uk_never_us_wrong', regional_note: 'US: color', regional_other_forms: ['color'] })]))
        .toEqual([{ concept_id: 'GT0049-C91', result: 'added' }]);
      const [row] = await tx`select subject, status, class, classes, aliases, regional_flag, regional_item_rule, regional_other_forms from cms.cms_concepts where concept_id = 'GT0049-C91'`;
      expect(row).toEqual({ subject: 'grammar', status: 'active', class: 3, classes: [3, 4], aliases: ['NEW-99-C01'], regional_flag: true, regional_item_rule: 'teach_uk_never_us_wrong', regional_other_forms: ['color'] });
      expect(await tx`select misconception_id, item_no, status from cms.cms_misconceptions where concept_id = 'GT0049-C91' order by item_no`)
        .toEqual([{ misconception_id: 'GT0049-C91-M1', item_no: 1, status: 'active' }, { misconception_id: 'GT0049-C91-M2', item_no: 2, status: 'active' }]);
      expect((await tx`select concept_id from cms.cms_concepts where aliases @> array['NEW-99-C01']`)[0]!.concept_id).toBe('GT0049-C91');   // searchable by the old ID
      expect(await imp(tx, [c('GT0049-C91', { aliases: ['NEW-99-C01'], regional_flag: true, regional_item_rule: 'teach_uk_never_us_wrong', regional_note: 'US: color', regional_other_forms: ['color'] })]))
        .toEqual([{ concept_id: 'GT0049-C91', result: 'unchanged' }]);
      // Q45 (0062): the CMS is master. A changed sheet row is reported, never written
      expect(await imp(tx, [c('GT0049-C91', { rule: 'A better rule.', misconceptions: ['First belief'], content_hash: 'h2' })]))
        .toEqual([{ concept_id: 'GT0049-C91', result: 'differs', fields: ['aliases', 'misconception_items', 'regional_flag', 'regional_item_rule', 'regional_note', 'regional_other_forms', 'rule'], sheet_changed: true }]);
      expect((await tx`select rule from cms.cms_concepts where concept_id = 'GT0049-C91'`)[0]!.rule).toBe('Our rule.');
      expect(await tx`select item_no, status from cms.cms_misconceptions where concept_id = 'GT0049-C91' order by item_no`).toEqual([{ item_no: 1, status: 'active' }, { item_no: 2, status: 'active' }]);
      // an edit made in the CMS stays, and the same sheet row reports it as edited in the CMS (sheet_changed false)
      const same = c('GT0049-C91', { aliases: ['NEW-99-C01'], regional_flag: true, regional_item_rule: 'teach_uk_never_us_wrong', regional_note: 'US: color', regional_other_forms: ['color'] });
      await tx`update cms.cms_concepts set name = 'Edited in the CMS' where concept_id = 'GT0049-C91'`;
      await tx`update cms.cms_misconceptions set status = 'retired' where misconception_id = 'GT0049-C91-M2'`;
      expect(await imp(tx, [same])).toEqual([{ concept_id: 'GT0049-C91', result: 'differs', fields: ['misconception_items', 'name'], sheet_changed: false }]);
      expect((await tx`select name from cms.cms_concepts where concept_id = 'GT0049-C91'`)[0]!.name).toBe('Edited in the CMS');
      expect((await tx`select status from cms.cms_misconceptions where misconception_id = 'GT0049-C91-M2'`)[0]!.status).toBe('retired');
      // a retired concept is never restored by the sheet
      await tx`update cms.cms_concepts set status = 'retired', name = ${'Test GT0049-C91'} where concept_id = 'GT0049-C91'`;
      await tx`update cms.cms_misconceptions set status = 'active' where misconception_id = 'GT0049-C91-M2'`;
      expect(await imp(tx, [same])).toEqual([{ concept_id: 'GT0049-C91', result: 'differs', fields: ['status'], sheet_changed: false }]);
      expect((await tx`select status from cms.cms_concepts where concept_id = 'GT0049-C91'`)[0]!.status).toBe('retired');
      // only the add is audited (the sheet writes nothing else)
      const audit = await tx`select action, by_label, field_diff from cms.cms_reviews where target_table = 'cms_concepts' and target_id = 'GT0049-C91' order by review_id`;
      expect(audit.map((a) => [a.action, a.by_label])).toEqual([['grammar_concept', 'test']]);
      expect(audit[0]!.field_diff.before).toBeNull();
    });
  });
  it('refuses: a bad ID, an ID not under its topic, an unknown topic or secondary topic, no rule, no misconception, a flag without a rule, more than 25', async () => {
    await inRollback(async (tx) => {
      const bad = async (x: unknown, re: RegExp) => expect(fails(tx, (sp) => sp`select cms.cms_import_grammar_concepts(${sp.json({ concepts: [x] } as never)})`)).rejects.toThrow(re);
      await bad(c('GT0049-X1'), /GTxxxx-Cnn/);
      await bad({ ...c('GT0049-C92'), topic_id: 'GT0050' }, /does not start with its topic/);
      await bad(c('GT9998-C01'), /not an active Grammar topic/);
      await bad(c('GT0049-C93', { secondary_topic_ids: ['GT9999'] }), /secondary topic/);
      await bad(c('GT0049-C94', { rule: '' }), /name and a rule/);
      await bad(c('GT0049-C95', { misconceptions: [] }), /at least one misconception/);
      await bad(c('GT0049-C96', { regional_flag: true }), /regional_rule/);
      await expect(fails(tx, (sp) => sp`select cms.cms_import_grammar_concepts(${sp.json({ concepts: Array.from({ length: 26 }, (_, i) => c(`GT0049-C${10 + i}`)) } as never)})`)).rejects.toThrow(/At most 25/);
      // a Math concept still needs the Math form, and a GT ID can only be Grammar
      await expect(fails(tx, (sp) => sp`insert into cms.cms_concepts (concept_id, subject, class, name) values ('GT0049-C97', 'math', 3, 'x')`)).rejects.toThrow(/grammar_id/);
      await expect(fails(tx, (sp) => sp`insert into cms.cms_concepts (concept_id, subject, class, name) values ('G3-FRC-C999', 'math', 3, 'x')`)).resolves.toBeDefined();
    });
  });
  it('cms_gen_writer may not import concepts', async () => {
    await inRollback(async (tx) => {
      await expect(fails(tx, (sp) => sp`select cms.cms_import_grammar_concepts('{"concepts":[]}'::jsonb)`)).rejects.toThrow(/permission denied/);
    }, writer);
  });
});
