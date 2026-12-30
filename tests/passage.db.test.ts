// Passage model PR 1 (0064–0065, plan docs/plan-2026-12-10-q47-passage-model.md): passages, the question link, approval,
// re-check, retire guards, clone key, the save, the re-created bodies. Against THIS repo's local database (LOCAL_CMS_DB may
// name a private copy); every test runs in one transaction that is rolled back.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertLocal, LOCAL_SUPERUSER_URL } from '../scripts/local-bootstrap.ts';
import { wordCount } from '../shared/passage.ts';
import { MIGRATIONS, objectText, REDERIVED, rederive } from './lib/passage-rederive.ts';
import { WORD_CASES } from './lib/word-cases.ts';
import { passageTestSettings } from './passage-settings.ts';

assertLocal(LOCAL_SUPERUSER_URL);
const su = postgres(LOCAL_SUPERUSER_URL, { max: 1, onnotice: () => {} });
let adminId = '';
beforeAll(async () => { adminId = (await su`select value #>> '{}' as v from cms.cms_config where key = 'admin_user_id'`)[0]!.v; });
afterAll(async () => { await su.end(); });

type Tx = postgres.TransactionSql;
class Done extends Error {}
const asAdmin = async (tx: Tx) => { await tx.unsafe('set local role authenticated'); await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: adminId, role: 'authenticated' })}, true)`; };
const asOwner = async (tx: Tx) => { await tx.unsafe('reset role'); };
async function inRollback(fn: (tx: Tx) => Promise<void>) {
  await su.begin(async (tx) => { await passageTestSettings(tx); await asAdmin(tx); await fn(tx); throw new Done(); }).catch((e) => { if (!(e instanceof Done)) throw e; });
}
const fails = (tx: Tx, q: (sp: Tx) => Promise<unknown>, re: RegExp) => expect(tx.savepoint(q as never)).rejects.toThrow(re);
/** the deferred link rule, checked now (as it would be at commit) */
const linkCheckNow = (sp: Tx) => sp`set constraints cms.cms_passage_link_check immediate`;

const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
const passage = (o: Record<string, unknown> = {}) => ({ mode: 'create', class: 1, passage_type: 'story', title: 'The Lost Kite',
  text: words(45), reading_level: 2, familiarity: 'Everyday', ...o });
const savePassage = async (tx: Tx, p: unknown) => (await tx`select cms.cms_save_passage(${tx.json(p as never)}) as r`)[0]!.r;
const pStatus = (tx: Tx, p: unknown) => tx`select cms.cms_set_passage_status(${tx.json(p as never)}) as r`;
/** the Mac check's result (0066: approval needs a recorded clear / flagged result on the current version) */
const clearPassageOriginality = async (tx: Tx, pid: string) => {
  await asOwner(tx);
  await tx`select cms.cms_record_passage_originality(jsonb_build_object('version_id', v.version_id, 'result', 'clear', 'similarity', 0, 'longest_run', 2, 'tool', 'test'))
             from cms.cms_passage_versions v join cms.cms_passages p on p.passage_id = v.passage_id and v.version_no = p.current_version where p.passage_id = ${pid}`;
  await asAdmin(tx);
};
/** a passage, Needs review → approved (originality cleared as the Mac check will do in PR 2) */
async function approvedPassage(tx: Tx, o: Record<string, unknown> = {}) {
  const r = await savePassage(tx, passage(o));
  await clearPassageOriginality(tx, r.passage_id);
  await pStatus(tx, { passage_id: r.passage_id, version_no: 1, action: 'approve' });
  return r.passage_id as string;
}

const concept = (id: string) => ({ concept_id: id, topic_id: id.slice(0, 6), name: `Test ${id}`, rule: 'Our rule.', examples: 'ex', class: 1, classes: [1, 2],
  frequency: 'Common', is_exception: false, secondary_topic_ids: [], source_note: null, review_note: null, check_notes: null, notes: null, aliases: [],
  regional_flag: false, regional_note: null, regional_item_rule: null, regional_other_forms: [], misconceptions: ['First belief'], content_hash: `h-${id}` });
const seedConcepts = (tx: Tx) => tx`select cms.cms_import_grammar_concepts(${tx.json({ by_label: 'test', concepts: [concept('GT0049-C92')] } as never)})`;
const mcq = (o: Record<string, unknown> = {}) => ({ mode: 'create', topic_id: 'GT0049', level: 1, text: 'Who planted the tree?', format: 'MCQ-3',
  options: [{ text: 'Ravi', correct: true }, { text: 'Mina' }, { text: 'Asha' }], question_level: 1, item_type_id: 'IT1',
  reading: 2, steps: 1, inhibition: 1, visual: 0, irrelevant_info: false, is_pure_fact: false, hidden_idea: false, setting_familiarity: 'Everyday',
  concepts: [{ concept_id: 'GT0049-C92', involvement: 1.0 }], hints: [], solution_1: 'The passage says Ravi planted it.', duration_s: 30, ...o });
const saveQ = async (tx: Tx, p: unknown) => (await tx`select cms.cms_save_english_question(${tx.json(p as never)}) as r`)[0]!.r as { question_id: string; version_no: number };
/** an English question made in the CMS, then put on a passage as an import will do (owner, before it is ever approved) */
async function passageQuestion(tx: Tx, pid: string, level = 'literal', o: Record<string, unknown> = {}) {
  const { question_id } = await saveQ(tx, mcq(o));
  await asOwner(tx);
  await tx`update cms.cms_questions set passage_id = ${pid} where question_id = ${question_id}`;
  await tx`update cms.cms_question_versions set item_type_id = 'IT12', comprehension_level = ${level}, originality_pending = false where question_id = ${question_id}`;
  await asAdmin(tx);
  return question_id;
}
const approveQ = (tx: Tx, qid: string, vno = 1) => tx`select cms.cms_set_status(${qid}, ${vno}, 'approve', 'test')`;
const blockers = async (tx: Tx, qid: string) => (await tx`select reason from cms.cms_approval_blockers where question_id = ${qid}`).map((r) => r.reason as string);
const ready = async (tx: Tx, pid: string) => (await tx`select question_id from cms.cms_passage_ready_questions where passage_id = ${pid} order by 1`).map((r) => r.question_id as string);

describe('word count (0064)', () => {
  it('SQL cms_word_count = TypeScript wordCount on every case', async () => {
    for (const [t, n] of WORD_CASES) {
      const [r] = await su`select cms.cms_word_count(${t}) as n`;
      expect([t, r!.n]).toEqual([t, n]);
      expect(wordCount(t)).toBe(n);
    }
  });
  it('the stored count is always the database\'s; line breaks are kept exactly', async () => {
    await inRollback(async (tx) => {
      const text = 'Line one of the poem\nline two\n\nA new stanza starts here\n  indented line';
      const r = await savePassage(tx, passage({ passage_type: 'poem', text }));
      const [v] = await tx`select text, word_count from cms.cms_passage_versions where passage_id = ${r.passage_id}`;
      expect(v!.text).toBe(text);
      expect(v!.word_count).toBe(wordCount(text));
      await asOwner(tx);
      await tx`update cms.cms_passage_versions set word_count = 999 where passage_id = ${r.passage_id}`;
      expect((await tx`select word_count from cms.cms_passage_versions where passage_id = ${r.passage_id}`)[0]!.word_count).toBe(wordCount(text));
    });
  });
});

describe('passage IDs (0064): PSG-0001…, registry kind passage, never reused, dry runs take none', () => {
  it('mints after every stored passage and registry row; records each as used; a dry run writes nothing and can never commit', async () => {
    const top = async (tx: Tx) => Number((await tx`select greatest(coalesce((select max(substring(passage_id from 5)::int) from cms.cms_passages), 0),
                                                            coalesce((select max(last_no) from cms.cms_key_reservations where kind = 'passage'), 0)) as n`)[0]!.n);
    await inRollback(async (tx) => {
      const n0 = await top(tx);
      const a = await savePassage(tx, passage());
      expect(a.passage_id).toBe(`PSG-${String(n0 + 1).padStart(4, '0')}`);
      const [reg] = await tx`select kind, prefix, first_no, last_no, status from cms.cms_key_reservations where kind = 'passage' and note = ${a.passage_id}`;
      expect(reg).toEqual({ kind: 'passage', prefix: 'PSG', first_no: n0 + 1, last_no: n0 + 1, status: 'used' });
      // a number held only in the registry (e.g. a passage of a rolled-back run) is never given again
      await asOwner(tx);
      await tx`insert into cms.cms_key_reservations (kind, prefix, first_no, last_no, purpose, status, reserved_by) values ('passage', 'PSG', ${n0 + 5}, ${n0 + 5}, 'test', 'used', 'test')`;
      await asAdmin(tx);
      expect((await savePassage(tx, passage())).passage_id).toBe(`PSG-${String(n0 + 6).padStart(4, '0')}`);
      // dry run: the next number, no registry row
      await tx`select set_config('cms.dry_run', 'on', true)`;
      const d = await savePassage(tx, passage());
      expect(d.passage_id).toBe(`PSG-${String(n0 + 7).padStart(4, '0')}`);
      expect((await tx`select count(*)::int n from cms.cms_key_reservations where kind = 'passage' and note = ${d.passage_id}`)[0]!.n).toBe(0);
    });
    await expect(su.begin(async (tx) => { await asAdmin(tx); await tx`select set_config('cms.dry_run', 'on', true)`; await savePassage(tx, passage()); }))
      .rejects.toThrow(/dry run can't be committed/);
  });
  it('passages are never deleted (no DELETE grant, no delete path)', async () => {
    const [g] = await su`select has_table_privilege('authenticated', 'cms.cms_passages', 'delete') d1, has_table_privilege('authenticated', 'cms.cms_passage_versions', 'delete') d2`;
    expect(g).toEqual({ d1: false, d2: false });
  });
});

describe('passage save, status, settings (0064)', () => {
  it('create: Needs review, originality pending, audited; edit in place; edit of an approved passage = a new version; class never changes', async () => {
    await inRollback(async (tx) => {
      const r = await savePassage(tx, passage());
      expect(r).toMatchObject({ version_no: 1, mode: 'create', word_count: 45, originality_pending: true });
      const pid = r.passage_id as string;
      expect((await tx`select status from cms.cms_passage_versions where passage_id = ${pid}`)[0]!.status).toBe('in_review');
      await clearPassageOriginality(tx, pid);
      // in place: only the reading level changes → originality stays clear
      expect((await savePassage(tx, passage({ mode: 'edit', passage_id: pid, base_version_no: 1, reading_level: 3 }))).originality_pending).toBe(false);
      // in place: the text changes → originality pending again
      expect((await savePassage(tx, passage({ mode: 'edit', passage_id: pid, base_version_no: 1, text: words(46) }))).originality_pending).toBe(true);
      await clearPassageOriginality(tx, pid);
      await pStatus(tx, { passage_id: pid, version_no: 1, action: 'approve' });
      const e = await savePassage(tx, passage({ mode: 'edit', passage_id: pid, base_version_no: 1, title: 'The Lost Kite (2)', text: words(46) }));
      expect(e).toMatchObject({ version_no: 2, mode: 'new_version', originality_pending: true });
      expect((await tx`select current_version, approved_version from cms.cms_passages where passage_id = ${pid}`)[0]).toEqual({ current_version: 2, approved_version: 1 });
      expect((await tx`select status from cms.cms_passage_versions where passage_id = ${pid} and version_no = 2`)[0]!.status).toBe('in_review');
      await fails(tx, (sp) => savePassage(sp, passage({ mode: 'edit', passage_id: pid, base_version_no: 1 })), /changed since you opened it/);
      await fails(tx, (sp) => savePassage(sp, passage({ mode: 'edit', passage_id: pid, base_version_no: 2, class: 3 })), /class never changes/);
      const audit = await tx`select action, field_diff from cms.cms_reviews where target = 'passage' and target_id like ${pid + ' v%'} and action <> 'originality_check' order by review_id`;
      expect(audit.map((a) => a.action)).toEqual(['create', 'edit_draft', 'edit_draft', 'approve', 'new_version']);
      expect(audit[4]!.field_diff.title).toEqual({ before: 'The Lost Kite', after: 'The Lost Kite (2)' });
      await fails(tx, (sp) => savePassage(sp, passage({ passage_type: 'novel' })), /Passage type "novel"/);
      await fails(tx, (sp) => savePassage(sp, passage({ text: '  ' })), /text is empty/);
      await fails(tx, (sp) => savePassage(sp, passage({ data_blocks: [{ kind: 'table', columns: ['a', 'b'], rows: [['1']] }] })), /one cell per column/);
      const own = await savePassage(tx, { ...passage(), source: 'book' });   // the save never takes a source: always our own writing
      expect((await tx`select source from cms.cms_passage_versions where passage_id = ${own.passage_id}`)[0]!.source).toBe('own');
      await asOwner(tx);
      await fails(tx, (sp) => sp`update cms.cms_passage_versions set source = 'book' where passage_id = ${own.passage_id}`, /check constraint/);
      await asAdmin(tx);
    });
  });
  it('approval needs originality, picture, reading level, familiarity, and a reason outside the word range (from the settings)', async () => {
    await inRollback(async (tx) => {
      const a = await savePassage(tx, passage({ text: words(30) }));   // Class 1 story: 40–60
      await fails(tx, (sp) => pStatus(sp, { passage_id: a.passage_id, version_no: 1, action: 'approve' }), /has no originality result|originality check is pending/);   // 0066: the gate (no recorded result) comes first
      await clearPassageOriginality(tx, a.passage_id);
      await fails(tx, (sp) => pStatus(sp, { passage_id: a.passage_id, version_no: 1, action: 'approve' }), /30 words, outside 40–60 words for Class 1/);
      await pStatus(tx, { passage_id: a.passage_id, version_no: 1, action: 'approve', length_override_reason: 'short fable on purpose' });
      expect((await tx`select approved_version from cms.cms_passages where passage_id = ${a.passage_id}`)[0]!.approved_version).toBe(1);
      // a poem uses the poem row (Class 1: 20–60)
      const poem = await savePassage(tx, passage({ passage_type: 'poem', text: words(30) }));
      await clearPassageOriginality(tx, poem.passage_id);
      await pStatus(tx, { passage_id: poem.passage_id, version_no: 1, action: 'approve' });
      const b = await savePassage(tx, passage({ reading_level: null, familiarity: null, picture_needed: true, image_brief: { kind: 'picture' } }));
      await clearPassageOriginality(tx, b.passage_id);
      await fails(tx, (sp) => pStatus(sp, { passage_id: b.passage_id, version_no: 1, action: 'approve' }), /picture is pending/);
      await asOwner(tx); await tx`update cms.cms_passage_versions set image_status = 'has_image' where passage_id = ${b.passage_id}`; await asAdmin(tx);
      await fails(tx, (sp) => pStatus(sp, { passage_id: b.passage_id, version_no: 1, action: 'approve' }), /reading level/);
      await fails(tx, (sp) => pStatus(sp, { passage_id: b.passage_id, version_no: 1, action: 'reject' }), /needs a reason/);
      await pStatus(tx, { passage_id: b.passage_id, version_no: 1, action: 'reject', reason: 'too plain' });
      // the settings drive the range; a change is audited; a bad value is refused
      const c = await savePassage(tx, passage({ text: words(30) }));
      await clearPassageOriginality(tx, c.passage_id);
      const lim = (await tx`select value from cms.cms_config where key = 'passage_word_limits'`)[0]!.value;
      expect(lim.IN.default['6']).toEqual([200, 300]);
      lim.IN.default['1'] = [25, 60];
      expect((await tx`select cms.cms_save_passage_settings(${tx.json({ key: 'passage_word_limits', value: lim, reason: 'test' } as never)}) as r`)[0]!.r).toEqual({ key: 'passage_word_limits', changed: true });
      await pStatus(tx, { passage_id: c.passage_id, version_no: 1, action: 'approve' });
      expect((await tx`select field_diff from cms.cms_reviews where target_table = 'cms_config' and target_id = 'passage_word_limits' order by review_id desc limit 1`)[0]!.field_diff.value.after.IN.default['1']).toEqual([25, 60]);
      await fails(tx, (sp) => sp`select cms.cms_save_passage_settings(${sp.json({ key: 'passage_word_limits', value: { IN: { default: { 1: [60, 40] } } } } as never)})`, /Bad range at IN.default.1/);
      await fails(tx, (sp) => sp`select cms.cms_save_passage_settings(${sp.json({ key: 'passage_question_counts', value: { IN: { 1: [2, 3] } } } as never)})`, /every class 1–6/);
      await fails(tx, (sp) => sp`select cms.cms_save_passage_settings(${sp.json({ key: 'similarity_threshold', value: {} } as never)})`, /not a passage setting/);
      const qc = (await tx`select value from cms.cms_config where key = 'passage_question_counts'`)[0]!.value;
      expect([qc.IN['1'], qc.IN['2'], qc.IN['3'], qc.IN['6']]).toEqual([[2, 3], [2, 3], [3, 5], [3, 5]]);
    });
  });
  it('the question-mix topics are a setting (passage_mix_topics): vocabulary GT0217, GT0219; main idea GT0198–GT0200; changed only with a valid value, audited', async () => {
    await inRollback(async (tx) => {
      expect((await tx`select value from cms.cms_config where key = 'passage_mix_topics'`)[0]!.value)
        .toEqual({ vocabulary: ['GT0217', 'GT0219'], main_idea: ['GT0198', 'GT0199', 'GT0200'] });
      const set = (sp: Tx, value: unknown) => sp`select cms.cms_save_passage_settings(${sp.json({ key: 'passage_mix_topics', value, reason: 'test' } as never)}) as r`;
      const [a, b] = (await tx`select topic_id from cms.cms_topics where topic_id like 'GT%' and status = 'active' order by topic_id limit 2`).map((r) => r.topic_id as string);
      expect((await set(tx, { vocabulary: [a], main_idea: [b] }))[0]!.r).toEqual({ key: 'passage_mix_topics', changed: true });
      expect((await tx`select field_diff from cms.cms_reviews where target_table = 'cms_config' and target_id = 'passage_mix_topics' order by review_id desc limit 1`)[0]!.field_diff.value.after)
        .toEqual({ vocabulary: [a], main_idea: [b] });
      await fails(tx, (sp) => set(sp, { vocabulary: ['GT9999'], main_idea: [b] }), /Not an active topic: GT9999/);
      await fails(tx, (sp) => set(sp, { vocabulary: [a], main_idea: [a] }), /both the vocabulary and the main idea list/);
      await fails(tx, (sp) => set(sp, { vocabulary: [a] }), /"vocabulary": \[topic IDs\], "main_idea"/);
      await fails(tx, (sp) => set(sp, { vocabulary: [a], main_idea: [b], extra: [] }), /"vocabulary": \[topic IDs\], "main_idea"/);
    });
  });
  it('only the admin', async () => {
    await inRollback(async (tx) => {
      await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: '00000000-0000-0000-0000-000000000001', role: 'authenticated' })}, true)`;
      await fails(tx, (sp) => savePassage(sp, passage()), /Only the CMS admin/);
      await fails(tx, (sp) => sp`select cms.cms_save_passage_settings('{"key":"passage_word_limits","value":{}}'::jsonb)`, /Only the CMS admin/);
      expect((await tx`select count(*)::int n from cms.cms_passages`)[0]!.n).toBe(0);   // RLS: nothing visible
    });
  });
});

describe('question link (0065)', () => {
  it('IT12 ⇔ passage and a comprehension level, checked at commit; English only; the passage never moves', async () => {
    await inRollback(async (tx) => {
      await seedConcepts(tx);
      const pid = await approvedPassage(tx);
      const qid = await passageQuestion(tx, pid);
      await tx.savepoint(linkCheckNow);   // a well-formed passage question passes
      await asOwner(tx);
      await fails(tx, async (sp) => { await sp`update cms.cms_question_versions set comprehension_level = null where question_id = ${qid}`; await linkCheckNow(sp); }, /needs its comprehension level/);
      await fails(tx, async (sp) => { await sp`update cms.cms_question_versions set item_type_id = 'IT1' where question_id = ${qid}`; await linkCheckNow(sp); }, /must be IT12/);
      await asAdmin(tx);
      const other = (await saveQ(tx, mcq())).question_id;
      await asOwner(tx);
      await fails(tx, async (sp) => { await sp`update cms.cms_question_versions set item_type_id = 'IT12' where question_id = ${other}`; await linkCheckNow(sp); }, /needs its passage/);
      await fails(tx, async (sp) => { await sp`update cms.cms_question_versions set comprehension_level = 'literal' where question_id = ${other}`; await linkCheckNow(sp); }, /has no passage, so it has no comprehension level/);
      const p2 = await (async () => { await asAdmin(tx); const x = await approvedPassage(tx); await asOwner(tx); return x; })();
      await fails(tx, (sp) => sp`update cms.cms_questions set passage_id = ${p2} where question_id = ${qid}`, /passage never changes/);
      await fails(tx, (sp) => sp`update cms.cms_questions set passage_id = null where question_id = ${qid}`, /passage never changes/);
      const [m] = await tx`select question_id from cms.cms_questions where subject = 'math' and approved_version is null limit 1`;
      await fails(tx, (sp) => sp`update cms.cms_questions set passage_id = ${pid} where question_id = ${m!.question_id}`, /cms_questions_passage_english/);
      await fails(tx, (sp) => sp`update cms.cms_question_versions set comprehension_level = 'literal' where question_id = ${m!.question_id}`, /English-only/);
    });
  });

  it('a passage question is approved only on an approved, current passage, with Reading ≥ the passage\'s; then it is ready', async () => {
    await inRollback(async (tx) => {
      await seedConcepts(tx);
      const draft = await savePassage(tx, passage({ reading_level: 3 }));
      const pid = draft.passage_id as string;
      const qid = await passageQuestion(tx, pid);   // Reading 2
      expect(await blockers(tx, qid)).toEqual(['english_passage_not_approved']);   // the Reading floor is the APPROVED passage version's
      await fails(tx, (sp) => approveQ(sp, qid), /passage PSG-\d{4} is not approved yet/);
      await clearPassageOriginality(tx, pid);
      await pStatus(tx, { passage_id: pid, version_no: 1, action: 'approve' });
      await fails(tx, (sp) => approveQ(sp, qid), /Reading \(2\) is lower than its passage's reading level \(3\)/);
      await saveQ(tx, { ...mcq({ reading: 3 }), mode: 'edit', question_id: qid, base_version_no: 1, item_type_id: 'IT12' });
      expect((await tx`select comprehension_level from cms.cms_question_versions where question_id = ${qid}`)[0]!.comprehension_level).toBe('literal');   // absent = kept
      expect(await blockers(tx, qid)).toEqual([]);
      await approveQ(tx, qid);
      expect((await tx`select passage_version_checked from cms.cms_question_versions where question_id = ${qid}`)[0]!.passage_version_checked).toBe(1);
      expect(await ready(tx, pid)).toEqual([qid]);
      const [row] = await tx`select passage_text, passage_title, comprehension_level from cms.cms_passage_ready_questions where question_id = ${qid}`;
      expect(row).toMatchObject({ passage_title: 'The Lost Kite', comprehension_level: 'literal' });
      // clone key adds the passage
      expect((await tx`select clone_key from cms.cms_question_list where question_id = ${qid}`)[0]!.clone_key).toBe(`GT0049-C92|L1|IT12|${pid}`);
    });
  });

  it('a new passage version: questions stay ready while it is open, leave the ready list once it is approved, come back with "Still right"', async () => {
    await inRollback(async (tx) => {
      await seedConcepts(tx);
      const pid = await approvedPassage(tx);
      const q1 = await passageQuestion(tx, pid, 'literal'), q2 = await passageQuestion(tx, pid, 'inferential'), q3 = await passageQuestion(tx, pid, 'evaluative');
      await approveQ(tx, q1); await approveQ(tx, q2);
      expect(await ready(tx, pid)).toEqual([q1, q2].sort());
      await savePassage(tx, passage({ mode: 'edit', passage_id: pid, base_version_no: 1, text: words(50) }));
      expect(await ready(tx, pid)).toEqual([q1, q2].sort());   // v2 open: v1 and its questions stay ready
      expect(await blockers(tx, q3)).toContain('english_passage_open_version');
      await fails(tx, (sp) => approveQ(sp, q3), /has a newer version \(v2\) open/);
      await clearPassageOriginality(tx, pid);
      await pStatus(tx, { passage_id: pid, version_no: 2, action: 'approve' });
      expect(await ready(tx, pid)).toEqual([]);
      expect((await tx`select question_id from cms.cms_passage_questions_to_recheck where passage_id = ${pid} order by 1`).map((r) => r.question_id)).toEqual([q1, q2].sort());
      const one = (await tx`select cms.cms_passage_recheck(${tx.json({ passage_id: pid, question_ids: [q1] } as never)}) as r`)[0]!.r;
      expect(one.rechecked).toEqual([q1]);
      expect(await ready(tx, pid)).toEqual([q1]);
      await fails(tx, (sp) => sp`select cms.cms_passage_recheck(${sp.json({ passage_id: pid, question_ids: ['GQ999999'] } as never)})`, /Not a question of passage/);
      const all = (await tx`select cms.cms_passage_recheck(${tx.json({ passage_id: pid } as never)}) as r`)[0]!.r;
      expect(all.rechecked).toEqual([q2]);
      expect(await ready(tx, pid)).toEqual([q1, q2].sort());
      const audit = await tx`select target_id, field_diff from cms.cms_reviews where action = 'passage_recheck' order by review_id desc limit 2`;
      expect(audit.map((a) => a.field_diff.passage_version_checked)).toEqual([{ before: 1, after: 2 }, { before: 1, after: 2 }]);
      await approveQ(tx, q3);   // v2 is approved and current now
      expect((await tx`select passage_version_checked from cms.cms_question_versions where question_id = ${q3}`)[0]!.passage_version_checked).toBe(2);
    });
  });

  it('retire: refused while an approved question uses the passage (any path); unapproved questions go with it after a confirm; no restore onto a retired passage', async () => {
    await inRollback(async (tx) => {
      await seedConcepts(tx);
      const pid = await approvedPassage(tx);
      const q1 = await passageQuestion(tx, pid), q2 = await passageQuestion(tx, pid, 'inferential');
      await approveQ(tx, q1);
      const retire = (sp: Tx, o: Record<string, unknown> = {}) => sp`select cms.cms_retire_passage(${sp.json({ passage_id: pid, retire: true, reason: 'test', ...o } as never)}) as r`;
      await fails(tx, (sp) => retire(sp), /approved questions use it/);
      await asOwner(tx);
      await fails(tx, (sp) => sp`update cms.cms_passages set retired_at = now() where passage_id = ${pid}`, /approved questions use it/);
      await asAdmin(tx);
      await tx`select cms.cms_retire(${q1}, true, 'test')`;
      await fails(tx, (sp) => retire(sp), /not approved \(.*\); they are retired with it. Confirm/);
      const r = (await retire(tx, { confirm: true }))[0]!.r;
      expect(r.questions_retired).toEqual([q2]);
      await fails(tx, (sp) => sp`select cms.cms_retire(${q1}, false, 'back')`, /passage PSG-\d{4} is retired/);
      await fails(tx, (sp) => approveQ(sp, q2), /retired/);
      await tx`select cms.cms_retire_passage(${tx.json({ passage_id: pid, retire: false, reason: 'back' } as never)})`;
      await tx`select cms.cms_retire(${q1}, false, 'back')`;
      expect((await tx`select action from cms.cms_reviews where target = 'passage' and target_id = ${pid} order by review_id`).map((x) => x.action)).toEqual(['retire', 'restore']);
    });
  });

  it('the English save keeps the comprehension level (absent), sets it, copies it to a new version; a typo fix can\'t change it', async () => {
    await inRollback(async (tx) => {
      await seedConcepts(tx);
      const pid = await approvedPassage(tx);
      const qid = await passageQuestion(tx, pid);
      await saveQ(tx, { ...mcq(), mode: 'edit', question_id: qid, base_version_no: 1, item_type_id: 'IT12', comprehension_level: 'inferential' });
      expect((await tx`select comprehension_level from cms.cms_question_versions where question_id = ${qid}`)[0]!.comprehension_level).toBe('inferential');
      await fails(tx, (sp) => saveQ(sp, { ...mcq(), mode: 'edit', question_id: qid, base_version_no: 1, item_type_id: 'IT12', comprehension_level: 'critical' }), /literal, inferential or evaluative/);
      await approveQ(tx, qid);
      const nv = await saveQ(tx, { ...mcq({ text: 'Who planted the tree first?' }), mode: 'edit', question_id: qid, base_version_no: 1, item_type_id: 'IT12' });
      expect(nv.version_no).toBe(2);
      expect((await tx`select comprehension_level, passage_version_checked from cms.cms_question_versions where question_id = ${qid} and version_no = 2`)[0])
        .toEqual({ comprehension_level: 'inferential', passage_version_checked: null });
      const [d] = await tx`select field_diff from cms.cms_reviews where target_id = ${qid + ' v1'} and action = 'edit_draft' order by review_id desc limit 1`;
      expect(d!.field_diff.comprehension_level).toEqual({ before: 'literal', after: 'inferential' });
      await tx.savepoint(linkCheckNow);
    });
  });
});

describe('re-created bodies (0065)', () => {
  it('each is its previous migration text with only the planned substitutions', () => {
    const t = readFileSync(join(MIGRATIONS, '0065_passage_questions.sql'), 'utf8');
    for (const [file, name, subs] of REDERIVED) {
      const now = objectText('0065_passage_questions.sql', name);
      expect(now, name).toBe(rederive(file, name, subs).replace(/;\n$/, ';\n'));
      expect(t.split(`cms.${name}`).length - 1, `${name} re-created once`).toBeGreaterThanOrEqual(1);
    }
  });
  it('no other migration after the source re-created them in between (0056 / 0061 are the live bodies before 0065)', () => {
    const later = (from: string) => readFileSync(join(MIGRATIONS, '0062_english_concepts_cms_master.sql'), 'utf8') + readFileSync(join(MIGRATIONS, '0063_english_originality_na.sql'), 'utf8')
      + (from < '0061' ? readFileSync(join(MIGRATIONS, '0061_english_twins.sql'), 'utf8') + readFileSync(join(MIGRATIONS, '0057_english_packs.sql'), 'utf8')
         + readFileSync(join(MIGRATIONS, '0058_grammar_concept_edit.sql'), 'utf8') + readFileSync(join(MIGRATIONS, '0059_review_queue_run.sql'), 'utf8')
         + readFileSync(join(MIGRATIONS, '0060_english_gold_ids.sql'), 'utf8') : '');
    for (const [file, name] of REDERIVED) expect(new RegExp(`create (or replace )?(function|view) cms\\.${name}\\b`).test(later(file)), name).toBe(false);
  });
  it('the live functions equal the 0065 text (as applied; 0086 re-creates cms_save_english_question)', async () => {
    for (const [, name] of REDERIVED.filter(([, n]) => n !== 'cms_english_derived')) {
      const [r] = await su`select prosrc from pg_proc where proname = ${name} and pronamespace = 'cms'::regnamespace`;
      const from = name === 'cms_save_english_question' ? '0086_english_micro_concepts.sql' : '0065_passage_questions.sql';
      const body = /\bas \$\$([^]*?)\n\$\$;/.exec(objectText(from, name))![1]!;
      expect(r!.prosrc.trim(), name).toBe(body.trim());
    }
  });
});
