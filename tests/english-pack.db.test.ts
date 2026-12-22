// English E5 (0057): English questions in the generation-pack import, against THIS repo's local database. Each test is one
// rolled-back transaction; test concepts GT0049-C9x are imported inside it (as the admin). Our own words only.
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, type Sql } from '../scripts/lib/db.ts';
import { assertLocal, LOCAL_CMS_OWNER_URL, LOCAL_SUPERUSER_URL } from '../scripts/local-bootstrap.ts';
import { chatToPack } from '../scripts/lib/gen-adapters/english-chat.ts';
import { packProblems, runPackImport, type EnglishPackQuestion, type FigureStore, type Pack } from '../scripts/lib/gen-pack.ts';

assertLocal(LOCAL_SUPERUSER_URL);
const owner = connect(LOCAL_CMS_OWNER_URL);
const su = postgres(LOCAL_SUPERUSER_URL, { max: 1, onnotice: () => {} });
let adminId = '';
beforeAll(async () => { adminId = (await su`select value #>> '{}' as v from cms.cms_config where key = 'admin_user_id'`)[0]!.v; });
afterAll(async () => { await Promise.all([owner.end(), su.end()]); });
type Tx = postgres.TransactionSql;
class Done extends Error {}
const asAdmin = async (tx: Tx) => { await tx.unsafe('set local role authenticated'); await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: adminId, role: 'authenticated' })}, true)`; };
async function inRollback(fn: (tx: Tx) => Promise<void>) {
  await su.begin(async (tx) => {
    await asAdmin(tx);
    await tx`select cms.cms_import_grammar_concepts(${tx.json({ by_label: 'test', concepts: [
      concept('GT0049-C91', { regional_flag: true, regional_item_rule: 'teach_uk_never_us_wrong', regional_note: 'UK: colour; US: color', regional_other_forms: ['color'] }),
      concept('GT0049-C92'),
    ] } as never)})`;
    await tx.unsafe('reset role');
    await tx`update cms.cms_config set value = value || '{"grammar": {"1": true, "2": true, "3": true, "4": true, "5": true, "6": true}}'::jsonb where key = 'gen_steady_state'`;
    await asAdmin(tx);
    await fn(tx); throw new Done();
  }).catch((e) => { if (!(e instanceof Done)) throw e; });
}
const concept = (id: string, extra: Record<string, unknown> = {}) => ({ concept_id: id, topic_id: id.slice(0, 6), name: `Test ${id}`, rule: 'Our rule.', examples: 'ex', class: 1, classes: [1, 2],
  frequency: 'Common', is_exception: false, secondary_topic_ids: [], source_note: null, review_note: null, check_notes: null, notes: null, aliases: [],
  regional_flag: false, regional_note: null, regional_item_rule: null, regional_other_forms: [], misconceptions: ['First belief', 'Second belief'], content_hash: `h-${id}`, ...extra });

const dir = mkdtempSync(join(tmpdir(), 'eng-pack-'));
const eq = (lid: string, extra: Partial<EnglishPackQuestion> = {}): EnglishPackQuestion => ({
  local_id: lid, subject: 'grammar', topic_id: 'GT0049', class: 1, level: 1, format: 'MCQ-3', text: `Which one is correct? (${lid})`,
  options: ['an apple', 'a apple', 'an mango'], answer: 'A', concepts: [{ concept_id: 'GT0049-C92', involvement: 1 }], item_type: 'IT1', question_level: 1,
  misconception: { concept_id: 'GT0049-C92', item_no: 1 }, wrong_option_tags: [{ option: 'B', tag: 'misconception', concept_id: 'GT0049-C92', item_no: 1 }, { option: 'C', tag: 'concept_error' }],
  drivers: { reading: 1, steps: 1, inhibition: 1, visual: 0, irrelevant_info: false }, is_pure_fact: false, hidden_idea: false, setting: null, setting_familiarity: 'Bare',
  word_set_id: null, hints: ['a or an?'], solution_1: 'Use an before a vowel sound.', duration_s: 30, passed: true, warnings: [], originality: 'not_checked', ...extra,
});
const pack = (questions: EnglishPackQuestion[], source_run = `ZZENG-${Math.random().toString(36).slice(2, 8)}`): Pack =>
  ({ file_schema: 'generation-pack/1', run: { source_run, subject: 'grammar', route: 'A', engine: 'test', rule_version: 'v11' }, questions });
class NoFigures implements FigureStore { async ensure(): Promise<'present'> { throw new Error('no figures in an English pack'); } }
const run = (tx: Tx, p: Pack) => {
  const path = join(dir, `${p.run.source_run}.json`);
  writeFileSync(path, JSON.stringify(p));
  return runPackImport({ packPath: path, pack: p, mode: 'steady', review: null, dryRun: false, batchSize: 3, figures: new NoFigures(), runUnit: async (_l, fn) => fn(tx as unknown as Sql) });
};

describe('English packs: validation (no database)', () => {
  it('the schema takes an English question; the cross-field checks catch the English mistakes', () => {
    expect(packProblems(pack([eq('E-01')]))).toEqual([]);
    expect(packProblems(pack([eq('E-01', { concepts: [{ concept_id: 'GT0049-C92', involvement: 0.5 }] })]))).toEqual(['E-01: needs at least one concept at involvement 1.0 (central)']);
    expect(packProblems(pack([eq('E-01', { wrong_option_tags: [{ option: 'A', tag: 'misread' }] })]))).toEqual(["E-01: the correct option A can't be tagged"]);
    expect(packProblems(pack([eq('E-01', { misconception: { concept_id: 'GT0049-C91', item_no: 1 } })]))[0]).toMatch(/not an item of a tested concept/);
    expect(packProblems(pack([eq('E-01', { format: 'Spot-the-error', options: [], answer: null, correct: 'cat', word_tiles: ['The', 'dog'], wrong_option_tags: [] })])))
      .toEqual(['E-01: Spot-the-error: the wrong word "cat" is not one of word_tiles', 'E-01: Spot-the-error needs the correction']);
    expect(packProblems(pack([eq('E-01', { item_type: 'X1' as never })]))[0]).toMatch(/item_type/);
  });
  it('the UX sample pack maps completely (only its three pack-level texts have no place) and is valid', () => {
    const chat = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'docs', 'grammar', 'ux-sample-pack.json'), 'utf8'));
    const { pack: p, unmapped, problems } = chatToPack(chat, { sourceRun: 'UX-TEST' });
    expect(problems).toEqual([]);
    expect(unmapped.map((u) => u.split(' ')[0])).toEqual(['pack.pack', 'pack.purpose', 'pack.notes']);
    expect(packProblems(p)).toEqual([]);
    expect(p.questions).toHaveLength(12);
    const ux10 = p.questions.find((q) => q.local_id === 'UX-10') as EnglishPackQuestion;
    expect({ answer: ux10.answer, options: ux10.options, rule: ux10.regional_item_rule, originality: ux10.originality }).toEqual({ answer: 'A', options: ['colour', 'color', 'colur', 'culour'], rule: 'teach_uk_never_us_wrong', originality: 'not_checked' });
    const ux08 = p.questions.find((q) => q.local_id === 'UX-08') as EnglishPackQuestion;
    expect({ correct: ux08.correct, tiles: ux08.word_tiles, correction: ux08.correction }).toEqual({ correct: "it's", tiles: ['The', 'dog', 'wagged', "it's", 'tail', 'happily.'], correction: 'its' });
  });
});

describe('English packs: import (local, rolled back)', () => {
  it('imports as Needs review with the English profile; holds out concept_missing, item_type_missing, misconception_missing; a re-run is unchanged', async () => {
    await inRollback(async (tx) => {
      const p = pack([
        eq('E-01', { regional_item_rule: undefined, concepts: [{ concept_id: 'GT0049-C91', involvement: 1 }, { concept_id: 'GT0049-C92', involvement: 0.5 }],
          options: ['colour', 'color', 'colur'], misconception: null, wrong_option_tags: [{ option: 'C', tag: 'l1_interference' }] }),
        eq('E-02', { concepts: [{ concept_id: 'GT0049-C99', involvement: 1 }], misconception: null, wrong_option_tags: [] }),
        eq('E-03', { item_type: 'IT99' }),
        eq('E-04', { misconception: { concept_id: 'GT0049-C92', item_no: 9 } }),
        eq('E-05', { format: 'Typed-word', options: [], answer: null, correct: 'mew', accepted: ['mew', 'miaow', 'meow'], wrong_option_tags: [], wrong_answers: [{ value: 'meaw', tag: 'misread' }] }),
        eq('E-06', { format: 'Reorder-words', options: [], answer: null, correct: 'Meena flies a kite.', word_tiles: ['kite', 'flies', 'Meena', 'a'], wrong_option_tags: [], item_type: 'IT8' }),
        eq('E-07', { setting: { setting_id: 'SET001' }, setting_familiarity: 'Everyday', hints: null as never, word_tiles: null as never }),   // JSON null lists = empty
      ]);
      const r = await run(tx, p);
      expect(Object.fromEntries(r.items.map((i) => [i.local_id, i.status]))).toEqual({ 'E-01': 'imported', 'E-02': 'held', 'E-03': 'held', 'E-04': 'held', 'E-05': 'imported', 'E-06': 'imported', 'E-07': 'imported' });
      const held = await tx`select file_key, reason_code, subject from cms.cms_held_out where run_id = ${r.run_id} order by file_key`;
      expect(held.map((h) => [h.file_key.split('/')[1], h.reason_code, h.subject])).toEqual([['E-02', 'concept_missing', 'grammar'], ['E-03', 'item_type_missing', 'grammar'], ['E-04', 'misconception_missing', 'grammar']]);
      const qid = r.items.find((i) => i.local_id === 'E-01')!.question_id!;
      const [v] = await tx`select v.*, q.subject, q.level, q.file_key, q.setting_id from cms.cms_question_versions v join cms.cms_questions q using (question_id) where question_id = ${qid}`;
      expect({ subject: v!.subject, status: v!.status, created_from: v!.created_from, originality_pending: v!.originality_pending, attributes_pending: v!.attributes_pending,
        question_level: v!.question_level, item_type_id: v!.item_type_id, tier: v!.tier, rule: v!.regional_item_rule, correct: v!.correct, level: v!.level })
        .toEqual({ subject: 'grammar', status: 'in_review', created_from: 'generation', originality_pending: false, attributes_pending: false,   // 0063: n/a
          question_level: 1, item_type_id: 'IT1', tier: 'School', rule: 'teach_uk_never_us_wrong', correct: 'colour', level: 1 });
      expect(qid).toMatch(/^GQ\d{6}$/);
      expect(v!.file_key).toMatch(/^GC13-5\d{3}$/);
      expect((await tx`select code from cms.cms_english_warnings where version_id = ${v!.version_id}`).map((x) => x.code)).toEqual(['regional_wrong_option']);
      expect(await tx`select tag, option_position from cms.cms_version_wrong_answers where version_id = ${v!.version_id}`).toEqual([{ tag: 'l1_interference', option_position: 3 }]);
      const typed = r.items.find((i) => i.local_id === 'E-05')!.question_id!;
      const [t] = await tx`select v.version_id, v.accepted, v.correct from cms.cms_question_versions v where question_id = ${typed}`;
      expect({ accepted: t!.accepted, correct: t!.correct }).toEqual({ accepted: ['mew', 'miaow', 'meow'], correct: 'mew' });
      expect(await tx`select value, tag, option_position from cms.cms_version_wrong_answers where version_id = ${t!.version_id}`).toEqual([{ value: 'meaw', tag: 'misread', option_position: null }]);
      const ro = r.items.find((i) => i.local_id === 'E-06')!.question_id!;
      expect((await tx`select word_tiles from cms.cms_question_versions where question_id = ${ro}`)[0]!.word_tiles).toEqual(['kite', 'flies', 'Meena', 'a']);
      // a Math setting is used as it is (never made shared by an English run)
      expect((await tx`select subject from cms.cms_settings where setting_id = 'SET001'`)[0]!.subject).toBe('math');
      expect((await tx`select setting_id from cms.cms_questions where question_id = ${r.items.find((i) => i.local_id === 'E-07')!.question_id!}`)[0]!.setting_id).toBe('SET001');
      // the concept error defaults to the central concept
      const r2 = await run(tx, p);
      expect(r2.created).toBe(false);
      expect(new Set(r2.items.map((i) => i.status))).toEqual(new Set(['unchanged']));
      // rollback retires (never deletes) the run's questions
      const rb = (await tx`select cms.cms_gen_rollback(${tx.json({ run_code: r.run_code, reason: 'test' } as never)}) as r`)[0]!.r;
      expect(rb.retired).toHaveLength(4);
    });
  });
  it('a bad value fails that item only: no central concept, a misconception of an untested concept, a tag on the answer', async () => {
    await inRollback(async (tx) => {
      const r = await run(tx, pack([
        eq('F-01', { concepts: [{ concept_id: 'GT0049-C92', involvement: 0.5 }], misconception: null, wrong_option_tags: [] }),
        eq('F-02', { wrong_option_tags: [{ option: 'B', tag: 'misconception', concept_id: 'GT0049-C91', item_no: 1 }] }),
        eq('F-03', { wrong_option_tags: [{ option: 'A', tag: 'misread' }] }),
        eq('F-04'),
      ]));
      expect(Object.fromEntries(r.items.map((i) => [i.local_id, i.status]))).toEqual({ 'F-01': 'failed', 'F-02': 'failed', 'F-03': 'failed', 'F-04': 'imported' });
      expect(r.items.find((i) => i.local_id === 'F-01')!.error).toMatch(/at least one concept must be tested at 1\.0/);
      expect(r.items.find((i) => i.local_id === 'F-02')!.error).toMatch(/not an item of a tested concept/);
      expect(r.items.find((i) => i.local_id === 'F-03')!.error).toMatch(/correct option \(A\) can't be tagged/);
    });
  });
  it('a held English item is placed from the Held-out area once the CMS has what it needs', async () => {
    await inRollback(async (tx) => {
      const r = await run(tx, pack([eq('H-01', { item_type: 'IT14' })]));
      expect(r.items[0]!.status).toBe('held');
      await tx`select cms.cms_save_item_type('{"action":"create","name":"Test type for placing"}'::jsonb)`;   // → IT14
      const [h] = await tx`select held_id from cms.cms_held_out where run_id = ${r.run_id}`;
      const placed = (await tx`select cms.cms_gen_place_held(${tx.json({ held_id: h!.held_id, note: 'test' } as never)}) as r`)[0]!.r;
      expect(placed.question_id).toMatch(/^GQ\d{6}$/);
      expect((await tx`select item_type_id from cms.cms_question_versions where question_id = ${placed.question_id}`)[0]!.item_type_id).toBe('IT14');
    });
  });
});

describe('the Science writer is unchanged (0057)', () => {
  const dirM = join(import.meta.dirname, '..', 'db', 'migrations');
  const files = readdirSync(dirM).filter((f) => f.endsWith('.sql')).sort();
  const bodyIn = (file: string, name: string) => {
    const t = readFileSync(join(dirM, file), 'utf8');
    const m = [...t.matchAll(new RegExp(`create (?:or replace )?function cms\\.${name}\\([^]*?\\bAS (\\$\\w*\\$)\\n?([^]*?)\\1`, 'gi'))].pop();
    return m ? m[2]!.trim() : null;
  };
  const lastBefore = (name: string, before: string) => files.filter((f) => f < before).map((f) => bodyIn(f, name)).filter((b): b is string => !!b).pop()!;
  it('cms_gen_write_item: the live body is the 0052 body, byte for byte', async () => {
    const [x] = await owner`select pg_get_functiondef('cms.cms_gen_write_item'::regproc) as d`;
    const live = /AS \$function\$\n?([^]*?)\$function\$/.exec(x!.d)![1]!.trim();
    expect(live).toBe(lastBefore('cms_gen_write_item', '0057'));
  });
  it('cms_gen_import_batch, cms_gen_place_held and cms_gen_open_run: only the planned lines changed', () => {
    const undo = (s: string) => s
      .replace(/r := case when run\.subject = 'grammar' then cms\.cms_gen_write_item_english\(([^;]*?)\)\n\s+else (cms\.cms_gen_write_item\([^;]*?\)) end;\s+-- 0057[^\n]*/g, 'r := $2;')
      .replace("not in ('math', 'science', 'grammar') then raise exception 'A generation run needs subject math, science or grammar.'", "not in ('math', 'science') then raise exception 'A generation run needs subject math or science.'")
      .replace(/case when run\.subject = 'grammar' then 'both' else run\.subject end/g, 'run.subject')
      .replace(" or run.subject = 'grammar' then continue; end if;   -- 0057: English uses a setting of any subject as it is", ' then continue; end if;');
    for (const name of ['cms_gen_import_batch', 'cms_gen_place_held', 'cms_gen_open_run']) {
      const now = bodyIn('0057_english_packs.sql', name)!;
      expect(now, name).not.toBe(lastBefore(name, '0057'));
      expect(undo(now), name).toBe(lastBefore(name, '0057'));
    }
  });
});

describe('Q47 (0061): twin groups, extras and the clone key', () => {
  it('a pack sets twin groups after the import (an extra takes its kept sibling\'s group); adding them later keeps the questions unchanged; audited', async () => {
    await inRollback(async (tx) => {
      const base = [eq('T-01', { text: 'Pick the right one (T-01).' }), eq('T-01b', { text: 'Pick the right one (T-01b).' }), eq('T-02', { text: 'Pick (T-02).' })];
      const p = pack(base);
      const r1 = await run(tx, p);
      expect(r1.twins).toBeUndefined();                                       // no twin fields: no twin step
      const p2: Pack = { ...p, questions: [{ ...base[0]!, twin_group: 'TG-TEST-01', clone_key: 'GT0049-C92|L1|IT1' }, { ...base[1]!, extra_of: 'T-01' }, base[2]!] };
      expect(packProblems(p2)).toEqual([]);
      const r2 = await run(tx, p2);
      expect(r2.items.map((i) => i.status)).toEqual(['unchanged', 'unchanged', 'unchanged']);   // twin fields are not content
      expect(r2.twins).toEqual({ set: 2, unchanged: 0, skipped: 0, clone_key_differs: [] });
      const id = (lid: string) => r1.items.find((i) => i.local_id === lid)!.question_id!;
      const rows = await tx`select question_id, twin_group_id, is_extra from cms.cms_question_list where question_id = any(${[id('T-01'), id('T-01b'), id('T-02')]}) order by question_id`;
      expect(rows.map((x) => [x.twin_group_id, x.is_extra])).toEqual([['TG-TEST-01', false], ['TG-TEST-01', true], [null, false]]);
      expect((await tx`select clone_key from cms.cms_question_list where question_id = ${id('T-01')}`)[0]!.clone_key).toBe('GT0049-C92|L1|IT1');
      const a = await tx`select action, by_label, field_diff from cms.cms_reviews where action = 'twin_group' and target_id = ${id('T-01b')}`;
      expect(a.map((x) => [x.action, x.by_label, x.field_diff.is_extra.after, x.field_diff.twin_group_id.after])).toEqual([['twin_group', `gen:${r1.run_code}`, true, 'TG-TEST-01']]);
      expect((await run(tx, p2)).twins).toMatchObject({ set: 0, unchanged: 2 });   // a re-run changes nothing
    });
  });
  it('extra_of must name a question of the pack or a question ID; cms_set_twins refuses an extra without a group and leaves other subjects alone', async () => {
    expect(packProblems(pack([eq('T-01', { extra_of: 'T-09' })]))).toEqual(['T-01: extra_of "T-09" is not a local_id in this pack or a question ID']);
    expect(packProblems(pack([eq('T-01', { extra_of: 'T-01' })]))).toEqual(['T-01: extra_of names the question itself']);
    expect(packProblems(pack([eq('T-01', { extra_of: 'GQ000153', twin_group: 'TG-X' })]))).toEqual([]);
    expect(packProblems(pack([eq('T-01', { twin_group: 'twins-1' })]))[0]).toMatch(/twin_group/);
    await inRollback(async (tx) => {
      const r = await run(tx, pack([eq('U-01')]));
      const qid = r.items[0]!.question_id!;
      await expect(tx.savepoint((s) => s`select cms.cms_set_twins(${s.json({ items: [{ question_id: qid, twin_group_id: null, is_extra: true }] } as never)})`)).rejects.toThrow(/needs its twin group/);
      const [math] = await tx`select question_id from cms.cms_questions where subject = 'math' limit 1`;
      if (math) {
        const x = (await tx`select cms.cms_set_twins(${tx.json({ items: [{ question_id: math.question_id, twin_group_id: 'TG-X', is_extra: false }] } as never)}) as r`)[0]!.r;
        expect(x.skipped).toEqual([{ question_id: math.question_id, why: 'not an English question' }]);
      }
      await tx.unsafe('reset role');
      // 0082: a Math clone may join a twin group (Math only); "extra" stays English only, and Science stays without groups
      if (math) await expect(tx.savepoint((s) => s`update cms.cms_questions set twin_group_id = 'TG-X', is_extra = true where question_id = ${math.question_id}`)).rejects.toThrow(/cms_questions_twins_english_math/);
      const [sci] = await tx`select question_id from cms.cms_questions where subject = 'science' limit 1`;
      if (sci) await expect(tx.savepoint((s) => s`update cms.cms_questions set twin_group_id = 'TG-X' where question_id = ${sci.question_id}`)).rejects.toThrow(/cms_questions_twins_english_math/);
    });
  });
});

describe('English Grammar originality: not applicable (0063)', () => {
  it('an English pack records "not applicable (no source)" for its questions, audited; a re-run marks none; approval is allowed', async () => {
    await inRollback(async (tx) => {
      const r = await run(tx, pack([eq('N-01'), eq('N-02', { text: 'Pick one (N-02).' })]));
      expect(r.originality_na).toBe(2);
      const ids = r.items.map((i) => i.question_id!);
      const chk = await tx`select c.result, c.tool, c.similarity from cms.cms_originality_checks c join cms.cms_question_versions v using (version_id) where v.question_id = any(${ids})`;
      expect(chk.map((x) => [x.result, x.tool, x.similarity])).toEqual([['not_applicable', 'not applicable: English Grammar (no source text)', null], ['not_applicable', 'not applicable: English Grammar (no source text)', null]]);
      const a = await tx`select action, by_label, field_diff from cms.cms_reviews where action = 'originality_check' and target_id = ${`${ids[0]} v1`}`;
      expect(a.map((x) => [x.by_label, x.field_diff.result, x.field_diff.originality_pending.after])).toEqual([[`gen:${r.run_code}`, 'not_applicable', false]]);
      expect((await tx`select cms.cms_originality_not_applicable(${tx.json({ run_code: r.run_code } as never)}) as r`)[0]!.r).toEqual({ marked: 0, runs: [] });
      await tx`select cms.cms_set_status(${ids[0]!}, 1, 'approve', null, false)`;
      expect((await tx`select status from cms.cms_question_versions where question_id = ${ids[0]!} and version_no = 1`)[0]!.status).toBe('approved');
    });
  });
  it('a hand-added English question keeps its pending check; a non-English run is refused', async () => {
    await inRollback(async (tx) => {
      const [g] = await tx`select run_code from cms.cms_generation_runs where subject <> 'grammar' limit 1`;
      if (g) await expect(tx.savepoint((s) => s`select cms.cms_originality_not_applicable(${s.json({ run_code: g.run_code } as never)})`)).rejects.toThrow(/not an English/);
      const q = (await tx`select cms.cms_save_english_question(${tx.json({ mode: 'create', topic_id: 'GT0049', level: 1, text: 'By hand?', format: 'Typed-word', correct: 'yes', accepted: ['yes'],
        question_level: 1, item_type_id: 'IT2', concepts: [{ concept_id: 'GT0049-C92', involvement: 1 }], solution_1: 'Yes.' } as never)}) as r`)[0]!.r;
      await tx`select cms.cms_originality_not_applicable('{}'::jsonb)`;
      expect((await tx`select originality_pending from cms.cms_question_versions where question_id = ${q.question_id}`)[0]!.originality_pending).toBe(true);
    });
  });
});
