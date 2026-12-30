// Passage model PR 2 (0066): passage sets in the generation-pack import, the passage ledger, rollback with passages, passage
// originality. Against THIS repo's local database (LOCAL_CMS_DB may name a private copy); each test is one rolled-back
// transaction. Our own words only (synthetic passages written for the test).
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Sql } from '../scripts/lib/db.ts';
import { assertLocal, LOCAL_SUPERUSER_URL } from '../scripts/local-bootstrap.ts';
import { packProblems, planItems, planPassageSets, runPackImport, type EnglishPackQuestion, type FigureStore, type Pack, type PackPassage } from '../scripts/lib/gen-pack.ts';
import { MIGRATIONS, objectText, REDERIVED_0066, rederive } from './lib/passage-rederive.ts';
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
const concept = (id: string) => ({ concept_id: id, topic_id: id.slice(0, 6), name: `Test ${id}`, rule: 'Our rule.', examples: 'ex', class: 1, classes: [1, 2, 3],
  frequency: 'Common', is_exception: false, secondary_topic_ids: [], source_note: null, review_note: null, check_notes: null, notes: null, aliases: [],
  regional_flag: false, regional_note: null, regional_item_rule: null, regional_other_forms: [], misconceptions: ['First belief'], content_hash: `h-${id}` });
async function inRollback(fn: (tx: Tx) => Promise<void>) {
  await su.begin(async (tx) => {
    await passageTestSettings(tx);
    await asAdmin(tx);
    await tx`select cms.cms_import_grammar_concepts(${tx.json({ by_label: 'test', concepts: [concept('GT0049-C92')] } as never)})`;
    await asOwner(tx);
    await tx`update cms.cms_config set value = value || '{"grammar": {"1": true, "2": true, "3": true, "4": true, "5": true, "6": true}}'::jsonb where key = 'gen_steady_state'`;
    await asAdmin(tx);
    await fn(tx); throw new Done();
  }).catch((e) => { if (!(e instanceof Done)) throw e; });
}
const fails = (tx: Tx, q: (sp: Tx) => Promise<unknown>, re: RegExp) => expect(tx.savepoint(q as never)).rejects.toThrow(re);

const story = (n: number, seed: string) => Array.from({ length: n }, (_, i) => `${seed}${i}`).join(' ');
const P = (lid: string, extra: Partial<PackPassage> = {}): PackPassage => ({ local_id: lid, class: 1, passage_type: 'story', title: `Kite ${lid}`, text: story(45, lid.toLowerCase()),
  reading_level: 1, setting: null, familiarity: 'Everyday', passed: true, warnings: [],
  originality: { result: 'clear', similarity: 0, longest_run: 2, identical_lines: 0, closest_ref: null, checked: ['NCERT zzzz101'], missing: [], tool: 'test' }, ...extra });
const Q = (lid: string, passage: string | null, extra: Partial<EnglishPackQuestion> = {}): EnglishPackQuestion => ({
  local_id: lid, subject: 'grammar', topic_id: 'GT0049', class: 1, level: 1, format: 'MCQ-3', text: `Who flew the kite? (${lid})`,
  options: ['Ravi', 'Mina', 'Asha'], answer: 'A', concepts: [{ concept_id: 'GT0049-C92', involvement: 1 }], item_type: passage ? 'IT12' : 'IT1', question_level: 1,
  drivers: { reading: 1, steps: 1, inhibition: 1, visual: 0, irrelevant_info: false }, is_pure_fact: false, hidden_idea: false,
  hints: [], solution_1: 'The passage says Ravi flew it.', duration_s: 30, passed: true, warnings: [], originality: 'not_checked',
  ...(passage ? { passage, comprehension_level: 'literal' as const } : {}), ...extra });
const pack = (passages: PackPassage[], questions: EnglishPackQuestion[], source_run = `ZZPSG-${Math.random().toString(36).slice(2, 8)}`): Pack =>
  ({ file_schema: 'generation-pack/1', run: { source_run, subject: 'grammar', route: 'A', engine: 'test', rule_version: 'v11' }, passages, questions });
class NoFigures implements FigureStore { async ensure(): Promise<'present'> { throw new Error('no figures'); } }
const dir = mkdtempSync(join(tmpdir(), 'psg-pack-'));
const run = (tx: Tx, p: Pack, runUnit?: (label: string, fn: (s: Sql) => Promise<unknown>) => Promise<unknown>) => {
  const path = join(dir, `${p.run.source_run}.json`);
  writeFileSync(path, JSON.stringify(p));
  return runPackImport({ packPath: path, pack: p, mode: 'steady', review: null, dryRun: false, batchSize: 3, figures: new NoFigures(),
    runUnit: (runUnit ?? (async (_l: string, fn: (s: Sql) => Promise<unknown>) => fn(tx as unknown as Sql))) as never });
};
const passagesOf = async (tx: Tx, runCode: string) => (await tx`select g.local_id, g.status, g.passage_id, g.created, g.error from cms.cms_generation_passages g
  join cms.cms_generation_runs r using (run_id) where r.run_code = ${runCode} order by g.local_id`);

describe('pack validation and planning (no database)', () => {
  it('passages: link rules, class, Reading, route B needs the check; set size from the settings; a dropped passage drops its questions', () => {
    const ok = pack([P('P1')], [Q('Q1', 'P1'), Q('Q2', 'P1', { comprehension_level: 'inferential' })]);
    expect(packProblems(ok)).toEqual([]);
    expect(packProblems(pack([P('P1')], [Q('Q1', 'P1', { item_type: 'IT1' })]))).toContain('Q1: a passage question must be item type IT12');
    expect(packProblems(pack([], [Q('Q1', null, { item_type: 'IT12' })]))).toContain('Q1: an IT12 (passage-based) question needs its passage');
    expect(packProblems(pack([P('P1')], [Q('Q1', 'P9')]))).toEqual(expect.arrayContaining(['Q1: passage "P9" is not a passage of this pack or a PSG-… ID', 'passage P1: no question uses it']));
    expect(packProblems(pack([P('P1', { class: 3 })], [Q('Q1', 'P1')]))).toContain('Q1: Class 1, but its passage P1 is Class 3');
    expect(packProblems(pack([P('P1', { reading_level: 3 })], [Q('Q1', 'P1')]))).toContain("Q1: Reading 1 is below its passage's reading level 3");
    const b = pack([P('P1', { originality: 'not_checked' })], [Q('Q1', 'P1')]); b.run.route = 'B';
    expect(packProblems(b).join()).toMatch(/route B checks passage originality on the Mac/);
    expect(packProblems(pack([P('P1')], [Q('Q1', 'PSG-0007')]))).toContain('passage P1: no question uses it');   // an existing PSG is fine
    // planning: Class 1 needs 2; Class 3 needs 3
    const pl = (p: Pack) => planPassageSets(p, planItems(p, 'steady', null), 'steady', null);
    expect(pl(ok)[0]).toMatchObject({ key: 'P1', drop: null, min: 2, cls: 1 });
    expect(pl(pack([P('P1')], [Q('Q1', 'P1'), Q('Q2', 'P1', { passed: false })]))[0]!.drop).toEqual({ reason: '1 question left; Class 1 needs at least 2' });
    const c3 = pl(pack([P('P3', { class: 3, text: story(120, 'c') })], [1, 2].map((i) => Q(`Q${i}`, 'P3', { class: 3, level: 3 }))))[0]!;
    expect([c3.min, c3.drop?.reason]).toEqual([3, '2 questions left; Class 3 needs at least 3']);
    expect(c3.dropped.map((d) => d.drop!.status)).toEqual(['dropped_checks', 'dropped_checks']);
    const near = pl(pack([P('P1', { originality: { result: 'near_copy', similarity: 0.4, longest_run: 20, closest_ref: 'NCERT x p.3', tool: 't' } })], [Q('Q1', 'P1'), Q('Q2', 'P1')]))[0]!;
    expect([near.drop?.reason.startsWith('near-copy'), near.questions.length, near.dropped.map((d) => d.drop!.status)]).toEqual([true, 0, ['dropped_near_copy', 'dropped_near_copy']]);
    // warnings: words outside the range; mix (as far as the count allows)
    const w = pl(pack([P('P1', { text: story(20, 'w') })], [Q('Q1', 'P1'), Q('Q2', 'P1')]))[0]!.warnings;
    expect(w).toEqual(['20 words, outside 40–60 for Class 1', 'mix: no inferential question']);
  });
});

describe('import (0066): one transaction per passage set', () => {
  it('imports passage + questions together; a short set is dropped; one bad question leaves no passage and no questions', async () => {
    await inRollback(async (tx) => {
      const p = pack([P('P1'), P('P2'), P('P3')], [
        Q('P1-Q1', 'P1'), Q('P1-Q2', 'P1', { comprehension_level: 'inferential' }), Q('P1-Q3', 'P1', { comprehension_level: 'evaluative' }),
        Q('P2-Q1', 'P2'),                                                                                 // Class 1 needs 2 → set dropped
        Q('P3-Q1', 'P3'), Q('P3-Q2', 'P3', { concepts: [{ concept_id: 'GT0049-C99', involvement: 1 }] }),   // a missing concept → the whole set fails
        Q('LONE-1', null)]);
      const r = await run(tx, p);
      expect(r.passages.map((x) => [x.local_id, x.status])).toEqual([['P1', 'imported'], ['P2', 'dropped'], ['P3', 'failed']]);
      expect(r.passages[2]!.error).toMatch(/question P3-Q2: concept GT0049-C99 is not a Grammar concept/);
      const led = await passagesOf(tx, r.run_code);
      expect(led.map((x) => [x.local_id, x.status, !!x.passage_id, x.created])).toEqual([['P1', 'imported', true, true], ['P2', 'dropped', false, false], ['P3', 'failed', false, false]]);
      const pid = led[0]!.passage_id as string;
      // P1: passage Needs review, its originality recorded (clear → not pending), questions linked with their level, IT12
      expect((await tx`select v.status, v.originality_pending, v.created_from, v.word_count from cms.cms_passage_versions v where v.passage_id = ${pid}`)[0])
        .toEqual({ status: 'in_review', originality_pending: false, created_from: 'generation', word_count: 45 });
      expect((await tx`select result, longest_run, checked from cms.cms_passage_originality o join cms.cms_passage_versions v using (version_id) where v.passage_id = ${pid}`)[0])
        .toEqual({ result: 'clear', longest_run: 2, checked: ['NCERT zzzz101'] });
      const qs = await tx`select q.question_id, v.item_type_id, v.comprehension_level from cms.cms_questions q join cms.cms_question_versions v on v.question_id = q.question_id
                           where q.passage_id = ${pid} order by v.comprehension_level`;
      expect(qs.map((x) => [x.item_type_id, x.comprehension_level])).toEqual([['IT12', 'evaluative'], ['IT12', 'inferential'], ['IT12', 'literal']]);
      // P3 left nothing: no passage of its own, no questions; its items are recorded as failed
      expect((await tx`select count(*)::int n from cms.cms_passage_versions where run_id = (select run_id from cms.cms_generation_runs where run_code = ${r.run_code})`)[0]!.n).toBe(1);
      const items = await tx`select i.local_id, i.status, i.error from cms.cms_generation_items i join cms.cms_generation_runs g using (run_id) where g.run_code = ${r.run_code} order by i.local_id`;
      expect(items.map((i) => [i.local_id, i.status])).toEqual([['LONE-1', 'imported'], ['P1-Q1', 'imported'], ['P1-Q2', 'imported'], ['P1-Q3', 'imported'],
        ['P2-Q1', 'dropped_checks'], ['P3-Q1', 'failed'], ['P3-Q2', 'failed']]);
      expect(items.find((i) => i.local_id === 'P3-Q1')!.error).toMatch(/^passage set P3 failed: /);
      // the English questions of the run (passage ones too) are originality "not applicable"; the passage gates them
      expect(r.originality_na).toBe(4);
      // re-run: unchanged; nothing new minted
      const n0 = (await tx`select count(*)::int n from cms.cms_passages`)[0]!.n;
      const r2 = await run(tx, p);
      expect(r2.passages.map((x) => x.status)).toEqual(['unchanged', 'dropped', 'failed']);
      expect(r2.items.filter((i) => i.local_id.startsWith('P1')).map((i) => i.status)).toEqual(['unchanged', 'unchanged', 'unchanged']);
      expect((await tx`select count(*)::int n from cms.cms_passages`)[0]!.n).toBe(n0);
      // changed content is never touched: the passage text, or one question
      const p3 = JSON.parse(JSON.stringify(p)) as Pack; p3.passages![0]!.text += ' more';
      expect((await run(tx, p3)).passages[0]).toMatchObject({ local_id: 'P1', status: 'changed' });
      expect((await tx`select text from cms.cms_passage_versions where passage_id = ${pid}`)[0]!.text).toBe(p.passages![0]!.text);
      // a fixed P3 is imported on the next pass
      const p4 = JSON.parse(JSON.stringify(p)) as Pack; (p4.questions.find((q) => q.local_id === 'P3-Q2') as EnglishPackQuestion).concepts = [{ concept_id: 'GT0049-C92', involvement: 1 }];
      expect((await run(tx, p4)).passages.find((x) => x.local_id === 'P3')!.status).toBe('imported');
    });
  });

  it('resumes after a dropped connection: the open set is lost, done sets stay; a re-run finishes', async () => {
    await inRollback(async (tx) => {
      const p = pack([P('P1'), P('P2')], [Q('A1', 'P1'), Q('A2', 'P1'), Q('B1', 'P2'), Q('B2', 'P2')]);
      let dropped = false;
      await expect(run(tx, p, async (label, fn) => {
        if (label === 'passage P2' && !dropped) { dropped = true; throw Object.assign(new Error('connection terminated'), { code: 'ECONNRESET' }); }
        return fn(tx as unknown as Sql);
      })).rejects.toThrow(/connection terminated/);
      const runCode = (await tx`select run_code from cms.cms_generation_runs where source_run = ${p.run.source_run}`)[0]!.run_code as string;
      expect((await passagesOf(tx, runCode)).map((x) => [x.local_id, x.status])).toEqual([['P1', 'imported']]);
      const r = await run(tx, p);
      expect(r.run_code).toBe(runCode);
      expect(r.passages.map((x) => [x.local_id, x.status])).toEqual([['P1', 'unchanged'], ['P2', 'imported']]);
    });
  });

  it('questions added to an existing passage (PSG-…): no new passage; the passage is never retired by that run', async () => {
    await inRollback(async (tx) => {
      const first = await run(tx, pack([P('P1')], [Q('A1', 'P1'), Q('A2', 'P1')]));
      const pid = first.passages[0]!.passage_id!;
      const top = await run(tx, pack([], [Q('T1', pid, { comprehension_level: 'evaluative' })]));
      expect(top.passages[0]).toMatchObject({ local_id: pid, status: 'imported', created: false, passage_id: pid });
      expect((await tx`select count(*)::int n from cms.cms_questions where passage_id = ${pid}`)[0]!.n).toBe(3);
      await asOwner(tx);
      const rb = (await tx`select cms.cms_gen_rollback(${tx.json({ run_code: top.run_code, reason: 'test' } as never)}) as r`)[0]!.r;
      expect([rb.retired.length, rb.passages_retired]).toEqual([1, []]);
      expect((await tx`select retired_at from cms.cms_passages where passage_id = ${pid}`)[0]!.retired_at).toBeNull();
    });
  });
});

describe('rollback (0066): by run and by one pass', () => {
  it('a pass: its questions and its passage retired, ledger rolled back, the run stays; then the whole run: approved items kept and listed', async () => {
    await inRollback(async (tx) => {
      const src = `ZZRB-${Math.random().toString(36).slice(2, 8)}`;
      const r1 = await run(tx, pack([P('P1')], [Q('A1', 'P1'), Q('A2', 'P1')], src));
      const r2 = await run(tx, pack([P('P1'), P('P2')], [Q('A1', 'P1'), Q('A2', 'P1'), Q('B1', 'P2'), Q('B2', 'P2'), Q('L1', null)], src));
      expect([r2.run_code, r2.passages.map((x) => x.status)]).toEqual([r1.run_code, ['unchanged', 'imported']]);
      const p1 = r1.passages[0]!.passage_id!, p2 = r2.passages[1]!.passage_id!;
      await asOwner(tx);
      await fails(tx, (sp) => sp`select cms.cms_gen_rollback(${sp.json({ run_code: r1.run_code, reason: 'x', import_id: 1 } as never)})`, /is not a pass of run/);
      const one = (await tx`select cms.cms_gen_rollback(${tx.json({ run_code: r1.run_code, reason: 'pass 2 only', import_id: r2.import_id } as never)}) as r`)[0]!.r;
      expect([one.retired.length, one.passages_retired, one.import_id]).toEqual([3, [p2], r2.import_id]);
      expect((await tx`select status from cms.cms_generation_runs where run_code = ${r1.run_code}`)[0]!.status).not.toBe('rolled_back');
      expect((await passagesOf(tx, r1.run_code)).map((x) => [x.local_id, x.status])).toEqual([['P1', 'imported'], ['P2', 'rolled_back']]);
      expect((await tx`select count(*)::int n from cms.cms_questions where passage_id = ${p1} and retired_at is null`)[0]!.n).toBe(2);
      // a re-run of the same run: the rolled-back pass stays rolled back (its retired questions keep their ledger rows)
      await asAdmin(tx);
      const r3 = await run(tx, pack([P('P1'), P('P2'), P('P3')], [Q('A1', 'P1'), Q('A2', 'P1'), Q('B1', 'P2'), Q('B2', 'P2'), Q('C1', 'P3'), Q('C2', 'P3'), Q('L1', null)], src));
      expect(r3.passages.map((x) => [x.local_id, x.status])).toEqual([['P1', 'unchanged'], ['P2', 'rolled_back'], ['P3', 'imported']]);
      expect(r3.items.find((i) => i.local_id === 'L1')!.status).toBe('rolled_back');   // the batch path too (cms_gen_import_batch, 0066)
      const p2b = r3.passages[2]!.passage_id!;   // a new passage of this run (the old number PSG of P2 is never reused)
      expect(p2b).not.toBe(p2);
      expect((await tx`select count(*)::int n from cms.cms_generation_items i join cms.cms_generation_runs g using (run_id)
                        where g.run_code = ${r1.run_code} and i.status = 'rolled_back' and i.question_id is not null`)[0]!.n).toBe(3);
      // approve P1 and one of its questions, then roll back the whole run
      await asOwner(tx);
      await tx`select cms.cms_record_passage_originality(jsonb_build_object('version_id', v.version_id, 'result', 'clear', 'similarity', 0, 'longest_run', 1, 'tool', 'test'))
                 from cms.cms_passage_versions v where v.passage_id = ${p1}`;
      await asAdmin(tx);
      await tx`select cms.cms_set_passage_status(${tx.json({ passage_id: p1, version_no: 1, action: 'approve' } as never)})`;
      const [qa] = await tx`select question_id from cms.cms_questions where passage_id = ${p1} order by question_id limit 1`;
      await asOwner(tx); await tx`update cms.cms_question_versions set originality_pending = false where question_id = ${qa!.question_id}`; await asAdmin(tx);
      await tx`select cms.cms_set_status(${qa!.question_id}, 1, 'approve', 'test')`;
      await asOwner(tx);
      const all = (await tx`select cms.cms_gen_rollback(${tx.json({ run_code: r1.run_code, reason: 'whole run' } as never)}) as r`)[0]!.r;
      expect(all.kept).toEqual([{ question_id: qa!.question_id, why: 'approved' }]);
      expect(all.passages_kept).toEqual([{ passage_id: p1, why: 'live questions use it' }]);
      expect(all.passages_retired).toEqual([p2b]);
      expect((await tx`select status from cms.cms_generation_runs where run_code = ${r1.run_code}`)[0]!.status).toBe('rolled_back');
    });
  });
});

describe('passage originality (0066): numbers and citations only; approval gate', () => {
  it('no text in citations; near-copy and "sources missing" are never approved; sources missing keeps it pending; audited', async () => {
    await inRollback(async (tx) => {
      const r = await run(tx, pack([P('P1', { originality: { result: 'sources_missing', similarity: 0, longest_run: 3, checked: [], missing: ['English readers (folder not found on this Mac)'], tool: 't' } })],
        [Q('A1', 'P1'), Q('A2', 'P1')]));
      const pid = r.passages[0]!.passage_id!;
      expect(r.passages[0]!.warnings[0]).toMatch(/^originality: sources missing/);
      const [v] = await tx`select version_id, originality_pending from cms.cms_passage_versions where passage_id = ${pid}`;
      expect(v!.originality_pending).toBe(true);
      const approve = (sp: Tx) => sp`select cms.cms_set_passage_status(${sp.json({ passage_id: pid, version_no: 1, action: 'approve' } as never)})`;
      await fails(tx, approve, /could not read all its sources|originality check is pending/);
      await asOwner(tx);
      const rec = (sp: Tx, o: Record<string, unknown>) => sp`select cms.cms_record_passage_originality(${sp.json({ version_id: Number(v!.version_id), similarity: 0.5, longest_run: 30, tool: 't', ...o } as never)})`;
      await fails(tx, (sp) => rec(sp, { result: 'near_copy', checked: ['NCERT a p.3\nOne windy day a parrot…'] }), /short one-line citations/);
      await fails(tx, (sp) => rec(sp, { result: 'near_copy', closest_ref: 'x'.repeat(121) }), /check constraint/);
      await fails(tx, (sp) => rec(sp, { result: 'copied' }), /clear, flagged, near_copy or sources_missing/);
      await rec(tx, { result: 'near_copy', closest_ref: 'NCERT zzzz101 p.4', checked: ['NCERT zzzz101'] });
      await asAdmin(tx);
      await fails(tx, approve, /found a near-copy/);
      await asOwner(tx);
      await rec(tx, { result: 'flagged', similarity: 0.12, longest_run: 9, closest_ref: 'NCERT zzzz101 p.4' });
      await asAdmin(tx);
      await approve(tx);   // flagged is a warning only
      const cols = (await tx`select column_name from information_schema.columns where table_schema = 'cms' and table_name = 'cms_passage_originality' order by 1`).map((c) => c.column_name);
      expect(cols).toEqual(['check_id', 'checked', 'checked_at', 'closest_ref', 'identical_lines', 'import_id', 'longest_run', 'missing', 'result', 'similarity', 'thresholds', 'tool', 'version_id']);
      expect((await tx`select count(*)::int n from cms.cms_reviews where target = 'passage' and target_id = ${pid + ' v1'} and action = 'originality_check'`)[0]!.n).toBe(3);
    });
  });
  it('a near-copy passage in a pack is never stored', async () => {
    await inRollback(async (tx) => {
      const r = await run(tx, pack([P('P1', { originality: { result: 'near_copy', similarity: 0.6, longest_run: 22, closest_ref: 'NCERT zzzz101 p.4', tool: 't' } })], [Q('A1', 'P1'), Q('A2', 'P1')]));
      expect(r.passages[0]).toMatchObject({ status: 'dropped' });
      expect(r.items.map((i) => i.status)).toEqual(['dropped_near_copy', 'dropped_near_copy']);
      expect((await tx`select count(*)::int n from cms.cms_passage_versions where run_id = (select run_id from cms.cms_generation_runs where run_code = ${r.run_code})`)[0]!.n).toBe(0);
    });
  });
  it('the thresholds are a setting, changed only with valid values', async () => {
    await inRollback(async (tx) => {
      const v = (await tx`select value from cms.cms_config where key = 'passage_originality'`)[0]!.value;
      expect(v).toEqual({ prose: { shingle: 5, near_copy_run: 15, near_copy_share: 0.25, flag_run: 8, flag_share: 0.1 }, poem: { near_copy_lines: 2, flag_line_words: 5 } });
      const set = (sp: Tx, value: unknown) => sp`select cms.cms_save_passage_settings(${sp.json({ key: 'passage_originality', value, reason: 'calibrate' } as never)}) as r`;
      expect((await set(tx, { ...v, prose: { ...v.prose, near_copy_run: 18 } }))[0]!.r).toEqual({ key: 'passage_originality', changed: true });
      await fails(tx, (sp) => set(sp, { ...v, prose: { ...v.prose, flag_run: 20 } }), /flag_run ≤ near_copy_run/);
      await fails(tx, (sp) => set(sp, { prose: v.prose }), /all numbers/);
      expect(Object.keys((await tx`select cms.cms_gen_config() as c`)[0]!.c).sort()).toEqual(['batch_size', 'passage_mix_topics', 'passage_originality', 'passage_question_counts', 'passage_word_limits', 'steady_state']);
    });
  });
});

describe('re-created bodies (0066)', () => {
  it('each is its previous migration text with only the planned substitutions', () => {
    for (const [file, name, subs] of REDERIVED_0066) expect(objectText('0066_passage_import.sql', name), name).toBe(rederive(file, name, subs));
  });
  it('no migration between the source and 0066 re-created them', () => {
    const { readdirSync } = require('node:fs') as typeof import('node:fs');
    for (const [file, name] of REDERIVED_0066) {
      const between = readdirSync(MIGRATIONS).filter((f: string) => f > file && f < '0066' && f.endsWith('.sql'));
      for (const f of between) expect(new RegExp(`create (or replace )?function cms\\.${name}\\(`).test(readFileSync(join(MIGRATIONS, f), 'utf8')), `${name} in ${f}`).toBe(false);
    }
  });
});
