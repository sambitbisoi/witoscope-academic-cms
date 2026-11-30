// English E3 (0056): the English question model against THIS repo's local database. Every test runs in one transaction
// that is rolled back (test concepts GT0049-C9x are imported inside it).
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect } from '../scripts/lib/db.ts';
import { assertLocal, LOCAL_CMS_OWNER_URL, LOCAL_SUPERUSER_URL } from '../scripts/local-bootstrap.ts';
import { englishDerive, englishWarnings } from '../shared/english.ts';
import { tierChanges } from '../scripts/lib/tier.ts';

assertLocal(LOCAL_SUPERUSER_URL);
const owner = connect(LOCAL_CMS_OWNER_URL);
const su = postgres(LOCAL_SUPERUSER_URL, { max: 1, onnotice: () => {} });
let adminId = '';
beforeAll(async () => { adminId = (await su`select value #>> '{}' as v from cms.cms_config where key = 'admin_user_id'`)[0]!.v; });
afterAll(async () => { await Promise.all([owner.end(), su.end()]); });

type Tx = postgres.TransactionSql;
class Done extends Error {}
const asAdmin = async (tx: Tx, uid = adminId) => { await tx.unsafe('set local role authenticated'); await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: uid, role: 'authenticated' })}, true)`; };
const asOwner = async (tx: Tx) => { await tx.unsafe('reset role'); };
async function inRollback(fn: (tx: Tx) => Promise<void>) {
  await su.begin(async (tx) => { await asAdmin(tx); await fn(tx); throw new Done(); }).catch((e) => { if (!(e instanceof Done)) throw e; });
}
const fails = (tx: Tx, q: (sp: Tx) => Promise<unknown>, re: RegExp) => expect(tx.savepoint(q as never)).rejects.toThrow(re);

const concept = (id: string, extra: Record<string, unknown> = {}) => ({ concept_id: id, topic_id: id.slice(0, 6), name: `Test ${id}`, rule: 'Our rule.', examples: 'ex', class: 1, classes: [1, 2],
  frequency: 'Common', is_exception: false, secondary_topic_ids: [], source_note: null, review_note: null, check_notes: null, notes: null, aliases: [],
  regional_flag: false, regional_note: null, regional_item_rule: null, regional_other_forms: [], misconceptions: ['First belief', 'Second belief'], content_hash: `h-${id}`, ...extra });
async function seedConcepts(tx: Tx) {
  await tx`select cms.cms_import_grammar_concepts(${tx.json({ by_label: 'test', concepts: [
    concept('GT0049-C91', { regional_flag: true, regional_item_rule: 'teach_uk_never_us_wrong', regional_note: 'UK: colour; US: color', regional_other_forms: ['color', 'toward'] }),
    concept('GT0049-C92'),
    concept('GT0049-C93', { regional_flag: true, regional_item_rule: 'never_test', regional_note: 'never test', regional_other_forms: [] }),
  ] } as never)})`;
}
const drivers = { reading: 1, steps: 1, inhibition: 1, visual: 0, irrelevant_info: false, is_pure_fact: false, hidden_idea: false, setting_familiarity: 'Bare' };
const mcq = (o: Record<string, unknown> = {}) => ({
  mode: 'create', topic_id: 'GT0049', level: 1, text: 'Which one is correct?', format: 'MCQ-3',
  options: [{ text: 'an apple', correct: true }, { text: 'a apple' }, { text: 'an mango' }],
  question_level: 1, item_type_id: 'IT1', ...drivers, concepts: [{ concept_id: 'GT0049-C92', involvement: 1.0 }],
  misconception_id: 'GT0049-C92-M1', wrong: [{ position: 2, tag: 'misconception', misconception_id: 'GT0049-C92-M1' }, { position: 3, tag: 'concept_error' }],
  hints: ['a or an?', 'Say the next word aloud.'], solution_1: 'Use an before a vowel sound.', duration_s: 30, ...o });
const save = async (tx: Tx, p: unknown) => (await tx`select cms.cms_save_english_question(${tx.json(p as never)}) as r`)[0]!.r as { question_id: string; version_no: number; mode: string; attributes_pending: boolean };
const ver = async (tx: Tx, qid: string) => (await tx`select v.* from cms.cms_question_versions v join cms.cms_questions q on q.question_id = v.question_id and v.version_no = q.current_version where q.question_id = ${qid}`)[0]!;
const approve = (tx: Tx, qid: string, vno: number) => tx`select cms.cms_set_status(${qid}, ${vno}, 'approve', 'test')`;
const clearOriginality = async (tx: Tx, qid: string) => { await asOwner(tx); await tx`update cms.cms_question_versions set originality_pending = false where question_id = ${qid}`; await asAdmin(tx); };

describe('item types (0056)', () => {
  it('IT1–IT13 are seeded (IT13 = Complete the dialogue / choose the right response); the admin adds, edits, retires and restores — audited, never deleted', async () => {
    await inRollback(async (tx) => {
      const ids = (await tx`select item_type_id, name, status from cms.cms_item_types order by sort`);
      expect(ids.map((r) => r.item_type_id)).toEqual(Array.from({ length: 13 }, (_, i) => `IT${i + 1}`));
      expect(ids[12]!.name).toBe('Complete the dialogue / choose the right response');
      expect(ids.every((r) => r.status === 'active')).toBe(true);
      const made = (await tx`select cms.cms_save_item_type('{"action":"create","name":"Test type","example":"x"}'::jsonb) as r`)[0]!.r;
      expect(made.item_type_id).toBe('IT14');
      await tx`select cms.cms_save_item_type('{"action":"edit","item_type_id":"IT14","name":"Test type 2"}'::jsonb)`;
      await tx`select cms.cms_save_item_type('{"action":"retire","item_type_id":"IT14"}'::jsonb)`;
      expect((await tx`select status, name from cms.cms_item_types where item_type_id = 'IT14'`)[0]).toEqual({ status: 'retired', name: 'Test type 2' });
      await tx`select cms.cms_save_item_type('{"action":"restore","item_type_id":"IT14"}'::jsonb)`;
      expect((await tx`select action from cms.cms_reviews where target_table = 'cms_item_types' and target_id = 'IT14' order by review_id`).map((r) => r.action))
        .toEqual(['create', 'edit_catalogue', 'retire', 'restore']);
      await fails(tx, (sp) => sp`select cms.cms_save_item_type('{"action":"delete","item_type_id":"IT14"}'::jsonb)`, /Unknown item type action/);
      await asAdmin(tx, '00000000-0000-0000-0000-000000000001');
      await fails(tx, (sp) => sp`select cms.cms_save_item_type('{"action":"create","name":"x"}'::jsonb)`, /Only the CMS admin/);
    });
  });
});

describe('English question save, level, tier and fields (0056)', () => {
  it('creates a GQ in Needs review with attributes and originality pending until set; level 4 → tier Achiever; labels per subject', async () => {
    await inRollback(async (tx) => {
      await seedConcepts(tx);
      const r = await save(tx, mcq({ question_level: 4 }));
      expect(r.question_id).toMatch(/^GQ\d{6}$/);
      const v = await ver(tx, r.question_id);
      expect({ status: v.status, created_from: v.created_from, originality_pending: v.originality_pending, attributes_pending: v.attributes_pending, tier: v.tier, question_level: v.question_level, item_type_id: v.item_type_id })
        .toEqual({ status: 'in_review', created_from: 'manual', originality_pending: true, attributes_pending: false, tier: 'Achiever', question_level: 4, item_type_id: 'IT1' });
      expect(v.science_question_type).toBeNull();
      expect((await tx`select level_1_5, level_label, tier from cms.cms_question_level where version_id = ${v.version_id}`)[0]).toEqual({ level_1_5: 4, level_label: 'Achiever', tier: 'Achiever' });
      const r2 = await save(tx, mcq({ question_level: 1, reading: null }));
      const v2 = await ver(tx, r2.question_id);
      expect(v2.attributes_pending).toBe(true);   // one driver missing: still pending
      expect((await tx`select level_label, tier from cms.cms_question_level where version_id = ${v2.version_id}`)[0]).toEqual({ level_label: 'Simple', tier: 'School' });
      const q = (await tx`select subject, file_key, level, class, locale from cms.cms_questions where question_id = ${r.question_id}`)[0]!;
      expect(q).toMatchObject({ subject: 'grammar', level: 1, class: 1, locale: 'IN' });
      expect(q.file_key).toMatch(/^GC13-5\d{3}$/);
      expect((await tx`select action, by_label from cms.cms_reviews where target_id = ${r.question_id + ' v1'}`)[0]).toEqual({ action: 'create', by_label: 'Sambit' });
    });
  });
  it('English-only fields are refused on Math and Science versions; Science-only ones on English; hidden idea and familiarity are shared', async () => {
    await inRollback(async (tx) => {
      await seedConcepts(tx);
      const r = await save(tx, mcq());
      await asOwner(tx);
      const math = (await tx`select v.version_id from cms.cms_question_versions v join cms.cms_questions q on q.question_id = v.question_id where q.subject = 'math' limit 1`)[0]!;
      await fails(tx, (sp) => sp`update cms.cms_question_versions set question_level = 2 where version_id = ${math.version_id}`, /English-only fields/);
      await fails(tx, (sp) => sp`update cms.cms_question_versions set item_type_id = 'IT1' where version_id = ${math.version_id}`, /English-only fields/);
      const sci = (await tx`select v.version_id from cms.cms_question_versions v join cms.cms_questions q on q.question_id = v.question_id where q.subject = 'science' limit 1`)[0];
      if (sci) await fails(tx, (sp) => sp`update cms.cms_question_versions set question_level = 2 where version_id = ${sci.version_id}`, /English-only fields/);
      const v = await ver(tx, r.question_id);
      await fails(tx, (sp) => sp`update cms.cms_question_versions set science_question_type = 2 where version_id = ${v.version_id}`, /Science-only/);
      await fails(tx, (sp) => sp`update cms.cms_question_versions set has_experiment = true where version_id = ${v.version_id}`, /Science-only/);
      await tx`update cms.cms_question_versions set has_hidden_idea = true, setting_familiarity = 'Everyday' where version_id = ${v.version_id}`;
      await fails(tx, (sp) => sp`update cms.cms_question_versions set has_hidden_idea = true where version_id = ${math.version_id}`, /Science-only/);
    });
  });
  it('refuses: no 1.0 concept, a bad involvement, a non-Grammar concept, a misconception not of a tested concept, a tag on the correct option, an unknown tag', async () => {
    await inRollback(async (tx) => {
      await seedConcepts(tx);
      const bad = (o: Record<string, unknown>, re: RegExp) => fails(tx, (sp) => sp`select cms.cms_save_english_question(${sp.json(mcq(o) as never)})`, re);
      await bad({ concepts: [{ concept_id: 'GT0049-C92', involvement: 0.5 }], misconception_id: null, wrong: [] }, /at least one concept must be tested at involvement 1\.0/i);
      await bad({ concepts: [{ concept_id: 'GT0049-C92', involvement: 0.7 }] }, /Involvement is 1\.0/);
      const math = (await tx`select concept_id from cms.cms_concepts where subject = 'math' limit 1`)[0]!.concept_id as string;
      await bad({ concepts: [{ concept_id: math, involvement: 1.0 }] }, /not a Grammar concept/);
      await bad({ misconception_id: 'GT0049-C91-M1' }, /must be an item of a tested concept/);
      await bad({ wrong: [{ position: 2, tag: 'misconception', misconception_id: 'GT0049-C91-M2' }] }, /must be an item of a tested concept/);
      await bad({ wrong: [{ position: 1, tag: 'misread' }] }, /correct answer; only wrong options/);
      await bad({ wrong: [{ position: 2, tag: 'guess' }] }, /not one of the 10 tags/);
      await bad({ wrong: [{ position: 2, tag: 'concept_error', target_concept_id: 'GT0049-C91' }] }, /concept error must name one of the tested concepts/);
      await bad({ topic_id: 'MT0001' }, /not an English topic|does not exist/);
      await bad({ format: 'Typed-number' }, /not an English format/);
      // l1_interference is a tag now; a concept error defaults to the central concept
      const r = await save(tx, mcq({ wrong: [{ position: 2, tag: 'l1_interference' }, { position: 3, tag: 'concept_error' }] }));
      const v = await ver(tx, r.question_id);
      expect(await tx`select option_position, tag, target_concept_id from cms.cms_version_wrong_answers where version_id = ${v.version_id} order by option_position`)
        .toEqual([{ option_position: 2, tag: 'l1_interference', target_concept_id: null }, { option_position: 3, tag: 'concept_error', target_concept_id: 'GT0049-C92' }]);
    });
  });
  it('formats: Typed-word with accepted forms; Reorder-words keeps its tiles; Spot-the-error needs the wrong word among the words and a correction', async () => {
    await inRollback(async (tx) => {
      await seedConcepts(tx);
      const typed = { options: [], wrong: [], format: 'Typed-word', correct: 'mew', accepted: ['mew', 'miaow', 'meow'], item_type_id: 'IT2' };
      const r = await save(tx, mcq(typed));
      expect((await ver(tx, r.question_id)).accepted).toEqual(['mew', 'miaow', 'meow']);
      const ro = await save(tx, mcq({ ...typed, format: 'Reorder-words', item_type_id: 'IT8', correct: 'Meena flies a kite.', accepted: [], word_tiles: ['kite', 'flies', 'Meena', 'a'] }));
      expect((await ver(tx, ro.question_id)).word_tiles).toEqual(['kite', 'flies', 'Meena', 'a']);
      await fails(tx, (sp) => sp`select cms.cms_save_english_question(${sp.json(mcq({ ...typed, format: 'Reorder-words', word_tiles: ['one'] }) as never)})`, /2 or more word tiles/);
      const st = { ...typed, format: 'Spot-the-error', item_type_id: 'IT4', correct: "it's", accepted: [], word_tiles: ['The', 'dog', 'wagged', "it's", 'tail.'], correction: 'its' };
      const s = await save(tx, mcq(st));
      expect((await ver(tx, s.question_id)).correction).toBe('its');
      await fails(tx, (sp) => sp`select cms.cms_save_english_question(${sp.json(mcq({ ...st, correct: 'cat' }) as never)})`, /must be one of the sentence's words/);
      await fails(tx, (sp) => sp`select cms.cms_save_english_question(${sp.json(mcq({ ...st, correction: '' }) as never)})`, /needs the correction/);
      await fails(tx, (sp) => sp`select cms.cms_save_english_question(${sp.json(mcq({ word_tiles: ['a', 'b'] }) as never)})`, /only for Reorder-words and Spot-the-error/);
      await fails(tx, (sp) => sp`select cms.cms_save_english_question(${sp.json(mcq({ word_set_id: 'set 1' }) as never)})`, /word_set_id/);
      // the screen sends lists it has no use for as JSON null (no word tiles on an MCQ): same as empty
      const nul = await save(tx, mcq({ word_tiles: null, accepted: null, hints: null }));
      expect((await ver(tx, nul.question_id)).word_tiles).toBeNull();
      const ws = await save(tx, mcq({ word_set_id: 'WS-C1-ANIMALS' }));
      expect((await ver(tx, ws.question_id)).word_set_id).toBe('WS-C1-ANIMALS');
    });
  });
  it('the regional item rule is copied from a flagged central concept when not given, and kept as given otherwise', async () => {
    await inRollback(async (tx) => {
      await seedConcepts(tx);
      const flagged = { concepts: [{ concept_id: 'GT0049-C91', involvement: 1.0 }], misconception_id: null, wrong: [] };
      expect((await ver(tx, (await save(tx, mcq(flagged))).question_id)).regional_item_rule).toBe('teach_uk_never_us_wrong');
      expect((await ver(tx, (await save(tx, mcq({ ...flagged, regional_item_rule: 'accept_both' }))).question_id)).regional_item_rule).toBe('accept_both');
      expect((await ver(tx, (await save(tx, mcq({ ...flagged, regional_item_rule: null }))).question_id)).regional_item_rule).toBeNull();
      expect((await ver(tx, (await save(tx, mcq())).question_id)).regional_item_rule).toBeNull();
    });
  });
});

describe('approval, versions and typo fixes (0056)', () => {
  it('blocks approval until level, item type, central concept and Solution 1 are there; the blockers view lists the English reasons', async () => {
    await inRollback(async (tx) => {
      await seedConcepts(tx);
      const r = await save(tx, mcq({ question_level: null, item_type_id: null, solution_1: '' }));
      await clearOriginality(tx, r.question_id);
      const codes = (await tx`select reason from cms.cms_approval_blockers where question_id = ${r.question_id}`).map((x) => x.reason).sort();
      expect(codes).toEqual(['english_item_type_missing', 'english_level_missing', 'english_solution1_empty']);
      await fails(tx, (sp) => approve(sp, r.question_id, 1), /question level is not set/);
      const r2 = await save(tx, mcq({ mode: 'edit', question_id: r.question_id, base_version_no: 1 }));
      expect(r2).toMatchObject({ version_no: 1, mode: 'edit_draft' });
      expect(await tx`select reason from cms.cms_approval_blockers where question_id = ${r.question_id}`).toEqual([]);
      await approve(tx, r.question_id, 1);
      expect((await ver(tx, r.question_id)).status).toBe('approved');
      // editing an approved question makes a new version (draft); originality carries over
      const r3 = await save(tx, mcq({ mode: 'edit', question_id: r.question_id, base_version_no: 1, question_level: 2 }));
      expect(r3).toMatchObject({ version_no: 2, mode: 'new_version' });
      const v2 = await ver(tx, r.question_id);
      expect({ status: v2.status, created_from: v2.created_from, originality_pending: v2.originality_pending, question_level: v2.question_level }).toEqual({ status: 'draft', created_from: 'edit', originality_pending: false, question_level: 2 });
      const diff = (await tx`select field_diff from cms.cms_reviews where target_id = ${r.question_id + ' v2'} and action = 'new_version'`)[0]!.field_diff;
      expect(diff.question_level).toEqual({ before: 1, after: 2 });
    });
  });
  it('blocks approval for: no central concept, a free-text misconception, a retired item type, missing Spot-the-error words', async () => {
    await inRollback(async (tx) => {
      await seedConcepts(tx);
      const r = await save(tx, mcq());
      await clearOriginality(tx, r.question_id);
      const v = await ver(tx, r.question_id);
      await asOwner(tx);
      await tx`update cms.cms_question_versions set misconception_targeted = 'free text' where version_id = ${v.version_id}`;
      await asAdmin(tx);
      await fails(tx, (sp) => approve(sp, r.question_id, 1), /misconception is free text/);
      await asOwner(tx);
      await tx`update cms.cms_question_versions set misconception_targeted = null where version_id = ${v.version_id}`;
      await tx`update cms.cms_version_concepts set involvement = 0.5 where version_id = ${v.version_id}`;
      await asAdmin(tx);
      await fails(tx, (sp) => approve(sp, r.question_id, 1), /central/);
      await asOwner(tx);
      await tx`update cms.cms_version_concepts set involvement = 1.0 where version_id = ${v.version_id}`;
      await asAdmin(tx);
      await tx`select cms.cms_save_item_type('{"action":"retire","item_type_id":"IT1"}'::jsonb)`;
      await fails(tx, (sp) => approve(sp, r.question_id, 1), /item type IT1 is retired/);
      await tx`select cms.cms_save_item_type('{"action":"restore","item_type_id":"IT1"}'::jsonb)`;
      await approve(tx, r.question_id, 1);
      // gold stays never publishable, whatever the subject (unchanged rule): no English gold IDs yet (E6)
    });
  });
  it('a typo fix keeps the version and refuses a structure change', async () => {
    await inRollback(async (tx) => {
      await seedConcepts(tx);
      const r = await save(tx, mcq());
      const before = (await ver(tx, r.question_id)).content_hash;
      await tx`select cms.cms_save_english_question(${tx.json({ mode: 'typo_fix', question_id: r.question_id, base_version_no: 1, text: 'Which one is right?', solution_1: 'Use "an" before a vowel sound.' } as never)})`;
      const v = await ver(tx, r.question_id);
      expect({ text: v.text, version_no: v.version_no, content_hash: v.content_hash }).toEqual({ text: 'Which one is right?', version_no: 1, content_hash: before });
      expect((await tx`select action from cms.cms_reviews where target_id = ${r.question_id + ' v1'} order by review_id`).map((x) => x.action)).toEqual(['create', 'typo_fix']);
    });
  });
});

describe('derived values and warnings: SQL = TS (0056)', () => {
  it('load, trap level, markers and clone group; the four warnings, on the same versions', async () => {
    await inRollback(async (tx) => {
      await seedConcepts(tx);
      const cases: Record<string, unknown>[] = [
        mcq(),                                                                                                  // plain
        mcq({ question_level: 2, hidden_idea: true, steps: 3, reading: 2 }),                                    // low-level hidden idea; steps band 2
        mcq({ question_level: 5, inhibition: 1 }),                                                              // level 5 plain
        mcq({ question_level: 5, inhibition: 3, hidden_idea: true, setting_familiarity: 'Rare', setting_id: 'SET001' }),
        mcq({ concepts: [{ concept_id: 'GT0049-C91', involvement: 1.0 }, { concept_id: 'GT0049-C92', involvement: 0.5 }], misconception_id: 'GT0049-C91-M1',   // regional: "color" as a wrong option
              options: [{ text: 'colour', correct: true }, { text: 'color' }, { text: 'colur' }], wrong: [{ position: 3, tag: 'misconception', misconception_id: 'GT0049-C91-M1' }] }),
        mcq({ concepts: [{ concept_id: 'GT0049-C91', involvement: 1.0 }], misconception_id: null, wrong: [{ position: 2, tag: 'shortcut' }],     // no regional warning
              options: [{ text: 'across', correct: true }, { text: 'along' }, { text: 'into' }] }),
        mcq({ concepts: [{ concept_id: 'GT0049-C93', involvement: 1.0 }], misconception_id: null, wrong: [] }),                                     // never test central
        mcq({ format: 'Typed-word', options: [], correct: 'colour', accepted: ['colour'], concepts: [{ concept_id: 'GT0049-C91', involvement: 1.0 }], misconception_id: null,
              wrong: [{ value: 'Color', tag: 'misread' }], item_type_id: 'IT2' }),                                                                 // typed wrong answer, any case
      ];
      const expected = [[], ['low_level_hidden_idea'], ['level5_plain'], [], ['regional_wrong_option'], [], ['never_test_central'], ['regional_wrong_option']];
      for (const [i, p] of cases.entries()) {
        const r = await save(tx, p);
        const v = await ver(tx, r.question_id);
        const d = (await tx`select * from cms.cms_english_derived where version_id = ${v.version_id}`)[0]!;
        const w = await tx`select code from cms.cms_english_warnings where version_id = ${v.version_id} order by code`;
        const concepts = await tx`select vc.concept_id, vc.involvement::float as involvement, c.regional_flag, c.regional_item_rule, c.regional_other_forms
                                    from cms.cms_version_concepts vc join cms.cms_concepts c on c.concept_id = vc.concept_id where vc.version_id = ${v.version_id}`;
        const wrongTags = (await tx`select tag from cms.cms_version_wrong_answers where version_id = ${v.version_id}`).map((x) => x.tag as string);
        const wrongOptions = (await tx`select text from cms.cms_version_options where version_id = ${v.version_id} and not is_correct
                                       union select value from cms.cms_version_wrong_answers where version_id = ${v.version_id} and option_position is null`).map((x) => x.text as string);
        const setting = (await tx`select setting_id from cms.cms_questions where question_id = ${r.question_id}`)[0]!.setting_id;
        const ts = englishDerive({ question_level: v.question_level, reading: v.reading, steps: v.steps, inhibition: v.inhibition, has_hidden_idea: v.has_hidden_idea,
          setting_familiarity: v.setting_familiarity, setting_id: setting, item_type_id: v.item_type_id, concepts: concepts as never, wrongTags });
        expect({ load: d.load, load_driver: d.load_driver, trap_level: d.trap_level, markers: d.markers, marker_list: d.marker_list, steps_band: d.steps_band, central: d.central_concepts })
          .toEqual({ load: ts.load, load_driver: ts.loadDriver, trap_level: ts.trapLevel, markers: ts.markers, marker_list: ts.markerList, steps_band: ts.stepsBand, central: ts.centralConcepts });
        expect(d.clone_key).toBe(ts.cloneGroup);   // 0061: the same text in SQL and TS
        const tsw = englishWarnings({ question_level: v.question_level, has_hidden_idea: v.has_hidden_idea, inhibition: v.inhibition, wrongOptions, concepts: concepts as never });
        expect(w.map((x) => x.code)).toEqual([...new Set(tsw.map((x) => x.code))].sort());
        expect(w.map((x) => x.code), `case ${i}`).toEqual(expected[i]);
      }
      // 0061 (Q47) clone key = primary concept + question level + item type: alike in those (another setting too) share it;
      // another item type or another level does not
      const a = await ver(tx, (await save(tx, mcq({ text: 'One' }))).question_id), b = await ver(tx, (await save(tx, mcq({ text: 'Two', steps: 2, setting_id: 'SET001' }))).question_id);
      const c = await ver(tx, (await save(tx, mcq({ text: 'Three', item_type_id: 'IT3' }))).question_id);
      const e = await ver(tx, (await save(tx, mcq({ text: 'Four', question_level: 2 }))).question_id);
      const key = async (vid: number) => (await tx`select clone_key from cms.cms_question_list where version_id = ${vid}`)[0]!.clone_key;
      expect(await key(a.version_id)).toBe(await key(b.version_id));
      expect(await key(a.version_id)).toMatch(/^GT0049-C\d{2}\|L1\|IT1$/);
      expect(await key(c.version_id)).not.toBe(await key(a.version_id));
      expect(await key(e.version_id)).not.toBe(await key(a.version_id));
      expect((await tx`select question_level, item_type_id, tier from cms.cms_question_list where version_id = ${a.version_id}`)[0]).toEqual({ question_level: 1, item_type_id: 'IT1', tier: 'School' });
    });
  });
});

describe('the Math tier rule leaves English alone (db:verify fix, 29 Nov)', () => {
  it('tierChanges never judges an English version: its tier comes from its question level', async () => {
    await inRollback(async (tx) => {
      await seedConcepts(tx);
      const r = await save(tx, mcq({ question_level: 5, hidden_idea: true, inhibition: 3 }));   // Super Achiever by level; the Math rule would say School
      expect((await ver(tx, r.question_id)).tier).toBe('Super Achiever');
      await tx.unsafe('reset role');
      expect(await tierChanges(tx as never, [r.question_id])).toEqual([]);
    });
  });
});

describe('Science and Math are untouched by 0056', () => {
  it('cms_question_list keeps every Math and Science value (clone key, markers, tier) and gives them null English columns', async () => {
    const rows = await owner`select subject, count(*)::int as n, count(question_level)::int as ql, count(item_type_id)::int as it from cms.cms_question_list where subject <> 'grammar' group by 1 order by 1`;
    for (const r of rows) expect({ ql: r.ql, it: r.it }).toEqual({ ql: 0, it: 0 });
    const diff = await owner`select count(*)::int as n from cms.cms_question_list l join cms.cms_science_derived sd on sd.version_id = l.version_id
                              where l.subject = 'science' and (l.clone_key is distinct from sd.clone_key or l.markers is distinct from sd.markers)`;
    expect(diff[0]!.n).toBe(0);
  });
});
