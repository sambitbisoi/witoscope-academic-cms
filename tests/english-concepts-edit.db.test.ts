// English Q43 (0058): add / edit / retire English concepts in the CMS, against THIS repo's local database. Every test runs
// in one transaction that is rolled back.
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertLocal, LOCAL_SUPERUSER_URL } from '../scripts/local-bootstrap.ts';

assertLocal(LOCAL_SUPERUSER_URL);
const su = postgres(LOCAL_SUPERUSER_URL, { max: 1, onnotice: () => {} });
let adminId = '';
beforeAll(async () => { adminId = (await su`select value #>> '{}' as v from cms.cms_config where key = 'admin_user_id'`)[0]!.v; });
afterAll(async () => { await su.end(); });

type Tx = postgres.TransactionSql;
class Done extends Error {}
const asAdmin = async (tx: Tx, uid = adminId) => { await tx.unsafe('set local role authenticated'); await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: uid, role: 'authenticated' })}, true)`; };
const asOwner = async (tx: Tx) => { await tx.unsafe('reset role'); };
async function inRollback(fn: (tx: Tx) => Promise<void>) {
  await su.begin(async (tx) => { await asAdmin(tx); await fn(tx); throw new Done(); }).catch((e) => { if (!(e instanceof Done)) throw e; });
}
const fails = (tx: Tx, q: (sp: Tx) => Promise<unknown>, re: RegExp) => expect(tx.savepoint(q as never)).rejects.toThrow(re);

const TOPIC = 'GT0049';
const base = (o: Record<string, unknown> = {}) => ({ action: 'create', topic_id: TOPIC, name: 'Test concept', rule: 'Our own rule.', examples: 'our example', class: 2, classes: [2, 3],
  frequency: 'Common', is_exception: false, secondary_topic_ids: [], aliases: ['OLD-1'], regional_flag: false, regional_item_rule: null,
  items: [{ text: 'First belief', status: 'active' }, { text: 'Second belief', status: 'active' }], ...o });
const saveC = async (tx: Tx, p: unknown) => (await tx`select cms.cms_save_grammar_concept(${tx.json(p as never)}) as r`)[0]!.r as { concept_id: string; result: string };
const nextNo = async (tx: Tx) => Number((await tx`select greatest(
    coalesce((select max(substring(concept_id from '-C([0-9]{2})$')::int) from cms.cms_concepts where concept_id like ${TOPIC + '-C%'}), 0),
    coalesce((select max(last_no) from cms.cms_key_reservations where kind = 'grammar_concept' and prefix = ${TOPIC}), 0)) + 1 as n`)[0]!.n);
const items = async (tx: Tx, cid: string) => (await tx`select item_no, description, status from cms.cms_misconceptions where concept_id = ${cid} order by item_no`).map((r) => ({ ...r }));
const audits = async (tx: Tx, cid: string) => tx`select action, reason, field_diff, by_label from cms.cms_reviews where target_table = 'cms_concepts' and target_id = ${cid} order by review_id`;

describe('add an English concept (0058)', () => {
  it('gets the next registry number of its topic, is Approved (active), its items are M1…Mn, and the add is audited', async () => {
    await inRollback(async (tx) => {
      const n = await nextNo(tx);
      const r = await saveC(tx, base({ reason: 'test add' }));
      expect(r).toEqual({ concept_id: `${TOPIC}-C${String(n).padStart(2, '0')}`, result: 'added' });
      const c = (await tx`select subject, status, class, classes, topic_id, name, rule, aliases, regional_flag from cms.cms_concepts where concept_id = ${r.concept_id}`)[0]!;
      expect({ ...c }).toEqual({ subject: 'grammar', status: 'active', class: 2, classes: [2, 3], topic_id: TOPIC, name: 'Test concept', rule: 'Our own rule.', aliases: ['OLD-1'], regional_flag: false });
      expect(await items(tx, r.concept_id)).toEqual([{ item_no: 1, description: 'First belief', status: 'active' }, { item_no: 2, description: 'Second belief', status: 'active' }]);
      const a = await audits(tx, r.concept_id);
      expect(a).toHaveLength(1);
      expect(a[0]!.action).toBe('create');
      expect(a[0]!.reason).toBe('test add');
      expect(a[0]!.by_label).toBe('Sambit');
      expect(a[0]!.field_diff.before).toBeNull();
      expect(a[0]!.field_diff.after.misconceptions).toHaveLength(2);
    });
  });

  it('skips every number a pipeline reserved for the topic (open or closed), so it never collides or reuses one', async () => {
    await inRollback(async (tx) => {
      const n = await nextNo(tx);
      await asOwner(tx);
      await tx`insert into cms.cms_key_reservations (kind, prefix, first_no, last_no, purpose, reserved_by) values ('grammar_concept', ${TOPIC}, ${n}, ${n + 2}, 'test block', 'test')`;
      await asAdmin(tx);
      const r = await saveC(tx, base());
      expect(r.concept_id).toBe(`${TOPIC}-C${String(n + 3).padStart(2, '0')}`);
    });
  });

  it('refuses: not the admin, not an active Grammar topic, no name or rule, classes without the first taught class, no active item, a bad regional pair', async () => {
    await inRollback(async (tx) => {
      await asAdmin(tx, '00000000-0000-0000-0000-000000000001');
      await fails(tx, (sp) => saveC(sp, base()), /Only the CMS admin/);
      await asAdmin(tx);
      await fails(tx, (sp) => saveC(sp, base({ topic_id: 'MT0171' })), /GTxxxx/);
      await fails(tx, (sp) => saveC(sp, base({ topic_id: 'GT9999' })), /not an active English/);
      await fails(tx, (sp) => saveC(sp, base({ name: ' ' })), /name and a rule/);
      await fails(tx, (sp) => saveC(sp, base({ rule: '' })), /name and a rule/);
      await fails(tx, (sp) => saveC(sp, base({ class: 4, classes: [2, 3] })), /must include the first taught class/);
      await fails(tx, (sp) => saveC(sp, base({ items: [] })), /at least one active misconception item/);
      await fails(tx, (sp) => saveC(sp, base({ items: [{ text: 'only', status: 'retired' }] })), /at least one active misconception item/);
      await fails(tx, (sp) => saveC(sp, base({ regional_flag: true, regional_item_rule: null })), /regional flag needs its item rule/);
      await fails(tx, (sp) => saveC(sp, base({ secondary_topic_ids: ['GT9998'] })), /secondary topic is not a topic ID/);
    });
  });
});

describe('edit an English concept and its misconception items (0058)', () => {
  it('edits in place, adds the next item number (retired ones count: never reused), retires and restores items (never deletes), audited before → after', async () => {
    await inRollback(async (tx) => {
      const { concept_id: cid } = await saveC(tx, base());
      // retire #2, then add a new item: it is #3, not #2
      await saveC(tx, { ...base({ action: 'edit', concept_id: cid }), items: [{ item_no: 2, text: 'Second belief', status: 'retired' }] });
      await saveC(tx, { ...base({ action: 'edit', concept_id: cid, name: 'Renamed', regional_flag: true, regional_item_rule: 'accept_both', regional_note: 'UK / US', regional_other_forms: ['color'] }),
        items: [{ item_no: 1, text: 'First belief, reworded', status: 'active' }, { text: 'Third belief', status: 'active' }] });
      expect(await items(tx, cid)).toEqual([
        { item_no: 1, description: 'First belief, reworded', status: 'active' },
        { item_no: 2, description: 'Second belief', status: 'retired' },
        { item_no: 3, description: 'Third belief', status: 'active' },
      ]);
      const c = (await tx`select name, regional_flag, regional_item_rule, regional_other_forms, status from cms.cms_concepts where concept_id = ${cid}`)[0]!;
      expect({ ...c }).toEqual({ name: 'Renamed', regional_flag: true, regional_item_rule: 'accept_both', regional_other_forms: ['color'], status: 'active' });
      const a = await audits(tx, cid);
      expect(a.map((x) => x.action)).toEqual(['create', 'edit_catalogue', 'edit_catalogue']);
      expect(a[2]!.field_diff.before.name).toBe('Test concept');
      expect(a[2]!.field_diff.after.name).toBe('Renamed');
      // restoring #2 brings it back with the same number
      await saveC(tx, { ...base({ action: 'edit', concept_id: cid, name: 'Renamed', regional_flag: true, regional_item_rule: 'accept_both', regional_note: 'UK / US', regional_other_forms: ['color'] }),
        items: [{ item_no: 2, text: 'Second belief', status: 'active' }] });
      expect((await items(tx, cid)).map((i) => `${i.item_no}:${i.status}`)).toEqual(['1:active', '2:active', '3:active']);
      await fails(tx, (sp) => saveC(sp, { ...base({ action: 'edit', concept_id: cid }), items: [{ item_no: 9, text: 'x', status: 'active' }] }), /does not exist/);
      // an edit that changes nothing is not audited
      const before = (await audits(tx, cid)).length;
      const again = await saveC(tx, { ...base({ action: 'edit', concept_id: cid, name: 'Renamed', regional_flag: true, regional_item_rule: 'accept_both', regional_note: 'UK / US', regional_other_forms: ['color'] }), items: [] });
      expect(again.result).toBe('unchanged');
      expect((await audits(tx, cid)).length).toBe(before);
    });
  });

  it('an edit can never leave a concept without an active item; a proposed concept becomes Approved (active) on save', async () => {
    await inRollback(async (tx) => {
      const { concept_id: cid } = await saveC(tx, base());
      await fails(tx, (sp) => saveC(sp, { ...base({ action: 'edit', concept_id: cid }), items: [{ item_no: 1, text: 'First belief', status: 'retired' }, { item_no: 2, text: 'Second belief', status: 'retired' }] }),
        /at least one active misconception item/);
      await asOwner(tx);
      await tx`update cms.cms_concepts set status = 'proposed' where concept_id = ${cid}`;
      await asAdmin(tx);
      await saveC(tx, { ...base({ action: 'edit', concept_id: cid, notes: 'checked' }), items: [] });
      expect((await tx`select status from cms.cms_concepts where concept_id = ${cid}`)[0]!.status).toBe('active');
      await fails(tx, (sp) => saveC(sp, { action: 'edit', concept_id: 'G6-FRC-C1', name: 'x', rule: 'y', class: 6 }), /English concept G6-FRC-C1 does not exist/);
    });
  });
});

describe('retire an English concept (0058)', () => {
  const question = (cid: string, involvement: number, other = '') => ({
    mode: 'create', topic_id: TOPIC, level: 2, text: 'Which one is right?', format: 'MCQ-3', options: [{ text: 'right', correct: true }, { text: 'wrong' }, { text: 'also wrong' }],
    question_level: 1, item_type_id: 'IT1', reading: 1, steps: 1, inhibition: 1, visual: 0, irrelevant_info: false, is_pure_fact: false, hidden_idea: false, setting_familiarity: 'Bare',
    concepts: involvement === 1 ? [{ concept_id: cid, involvement: 1 }] : [{ concept_id: other, involvement: 1 }, { concept_id: cid, involvement }],
    misconception_id: null, wrong: [], hints: [], solution_1: 'Because.', duration_s: 30 });
  it('only when no open or approved question tests it as central (1.0); a secondary use or a retired question does not block; restore brings it back; both audited', async () => {
    await inRollback(async (tx) => {
      const { concept_id: cid } = await saveC(tx, base());
      const { concept_id: other } = await saveC(tx, base({ name: 'Another test concept' }));
      const qc = (await tx`select cms.cms_save_english_question(${tx.json(question(cid, 1) as never)}) as r`)[0]!.r.question_id as string;
      await tx`select cms.cms_save_english_question(${tx.json(question(cid, 0.5, other) as never)})`;
      await fails(tx, (sp) => saveC(sp, { action: 'retire', concept_id: cid }), /central \(1\.0\) concept of 1 open or approved question/);
      await tx`select cms.cms_retire(${qc}, true, 'test')`;
      const r = await saveC(tx, { action: 'retire', concept_id: cid, reason: 'merged' });
      expect(r.result).toBe('retired');
      expect((await tx`select status from cms.cms_concepts where concept_id = ${cid}`)[0]!.status).toBe('retired');
      expect((await items(tx, cid)).length).toBe(2); // nothing deleted
      // an edit of a retired concept keeps it retired
      await saveC(tx, { ...base({ action: 'edit', concept_id: cid, notes: 'still retired' }), items: [] });
      expect((await tx`select status from cms.cms_concepts where concept_id = ${cid}`)[0]!.status).toBe('retired');
      expect((await saveC(tx, { action: 'restore', concept_id: cid })).result).toBe('restored');
      expect((await tx`select status from cms.cms_concepts where concept_id = ${cid}`)[0]!.status).toBe('active');
      expect((await audits(tx, cid)).map((x) => x.action)).toEqual(['create', 'retire', 'edit_catalogue', 'restore']);
    });
  });
});
