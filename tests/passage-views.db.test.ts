// Passage model PR 3 (0067): the two read-only views behind the Passages screens. Against THIS repo's local database
// (LOCAL_CMS_DB may name a private copy); each test is one rolled-back transaction. Synthetic passages only.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '../scripts/lib/db.ts';
import { assertLocal, LOCAL_SUPERUSER_URL } from '../scripts/local-bootstrap.ts';
import { runPackImport, type EnglishPackQuestion, type FigureStore, type Pack, type PackPassage } from '../scripts/lib/gen-pack.ts';
import { passageTestSettings } from './passage-settings.ts';

assertLocal(LOCAL_SUPERUSER_URL);
const su = postgres(LOCAL_SUPERUSER_URL, { max: 1, onnotice: () => {} });
let adminId = '';
beforeAll(async () => { adminId = (await su`select value #>> '{}' as v from cms.cms_config where key = 'admin_user_id'`)[0]!.v; });
afterAll(async () => { await su.end(); });
type Tx = postgres.TransactionSql;
class Done extends Error {}
const asAdmin = async (tx: Tx, uid = adminId) => { await tx.unsafe('set local role authenticated'); await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: uid, role: 'authenticated' })}, true)`; };
const asOwner = async (tx: Tx) => { await tx.unsafe('reset role'); };
const concept = (id: string) => ({ concept_id: id, topic_id: id.slice(0, 6), name: `Test ${id}`, rule: 'Our rule.', examples: 'ex', class: 1, classes: [1, 2],
  frequency: 'Common', is_exception: false, secondary_topic_ids: [], source_note: null, review_note: null, check_notes: null, notes: null, aliases: [],
  regional_flag: false, regional_note: null, regional_item_rule: null, regional_other_forms: [], misconceptions: ['First belief'], content_hash: `h-${id}` });
async function inRollback(fn: (tx: Tx) => Promise<void>) {
  await su.begin(async (tx) => {
    await passageTestSettings(tx);
    await asAdmin(tx);
    await tx`select cms.cms_import_grammar_concepts(${tx.json({ by_label: 'test', concepts: [concept('GT0049-C92')] } as never)})`;
    await asOwner(tx);
    await tx`update cms.cms_config set value = value || '{"grammar": {"1": true}}'::jsonb where key = 'gen_steady_state'`;
    await asAdmin(tx);
    await fn(tx); throw new Done();
  }).catch((e) => { if (!(e instanceof Done)) throw e; });
}
const P = (lid: string, extra: Partial<PackPassage> = {}): PackPassage => ({ local_id: lid, class: 1, passage_type: 'story', title: `Kite ${lid}`,
  text: Array.from({ length: 45 }, (_, i) => `${lid.toLowerCase()}w${i}`).join(' '), reading_level: 1, setting: null, familiarity: 'Everyday', passed: true, warnings: [],
  originality: { result: 'clear', similarity: 0, longest_run: 2, closest_ref: null, checked: ['own bank'], missing: [], tool: 'test' }, ...extra });
const Q = (lid: string, passage: string, level: 'literal' | 'inferential' | 'evaluative' = 'literal'): EnglishPackQuestion => ({
  local_id: lid, subject: 'grammar', topic_id: 'GT0049', class: 1, level: 1, format: 'MCQ-3', text: `Who flew the kite? (${lid})`, options: ['Ravi', 'Mina', 'Asha'], answer: 'A',
  concepts: [{ concept_id: 'GT0049-C92', involvement: 1 }], item_type: 'IT12', question_level: 1, passage, comprehension_level: level,
  drivers: { reading: 1, steps: 1, inhibition: 1, visual: 0, irrelevant_info: false }, is_pure_fact: false, hidden_idea: false, hints: [], solution_1: 'The passage says so.',
  duration_s: 30, passed: true, warnings: [], originality: 'not_checked' });
class NoFigures implements FigureStore { async ensure(): Promise<'present'> { throw new Error('no figures'); } }
const dir = mkdtempSync(join(tmpdir(), 'psg-views-'));
async function load(tx: Tx, passages: PackPassage[], questions: EnglishPackQuestion[]) {
  const p: Pack = { file_schema: 'generation-pack/1', run: { source_run: `ZZPV-${Math.random().toString(36).slice(2, 8)}`, subject: 'grammar', route: 'A', engine: 'test' }, passages, questions };
  const path = join(dir, `${p.run.source_run}.json`); writeFileSync(path, JSON.stringify(p));
  return runPackImport({ packPath: path, pack: p, mode: 'steady', review: null, dryRun: false, batchSize: 5, figures: new NoFigures(), runUnit: (async (_l: string, fn: (s: Sql) => Promise<unknown>) => fn(tx as unknown as Sql)) as never });
}

describe('cms_passage_list and cms_passage_question_list (0067)', () => {
  it('one row per passage with its range, originality, run and question counts; questions with level, type and re-check', async () => {
    await inRollback(async (tx) => {
      const r = await load(tx, [P('P1'), P('P2', { passage_type: 'poem', picture_needed: true, figure_brief: { description: 'a kite' } as never })],
        [Q('A1', 'P1'), Q('A2', 'P1', 'inferential'), Q('B1', 'P2'), Q('B2', 'P2', 'evaluative')]);
      const [p1, p2] = r.passages.map((x) => x.passage_id!);
      const rows = await tx`select passage_id, status, passage_type, word_count, word_range, originality_result, run_code, image_status, questions_live, questions_approved, questions_recheck
                             from cms.cms_passage_list where passage_id in (${p1!}, ${p2!}) order by passage_id`;
      expect(rows.map((x) => ({ ...x }))).toEqual([
        { passage_id: p1, status: 'in_review', passage_type: 'story', word_count: 45, word_range: [40, 60], originality_result: 'clear', run_code: r.run_code, image_status: null, questions_live: 2, questions_approved: 0, questions_recheck: 0 },
        { passage_id: p2, status: 'in_review', passage_type: 'poem', word_count: 45, word_range: [20, 60], originality_result: 'clear', run_code: r.run_code, image_status: 'needs_image', questions_live: 2, questions_approved: 0, questions_recheck: 0 },
      ]);
      const qs = await tx`select question_id, comprehension_level, item_type_id, status, needs_recheck from cms.cms_passage_question_list where passage_id = ${p1!} order by comprehension_level`;
      expect(qs.map((q) => [q.comprehension_level, q.item_type_id, q.status, q.needs_recheck])).toEqual([['inferential', 'IT12', 'in_review', false], ['literal', 'IT12', 'in_review', false]]);
      // approve P1 and a question, then a new P1 version approved: the question needs a re-check, in both views
      await tx`select cms.cms_set_passage_status(${tx.json({ passage_id: p1, version_no: 1, action: 'approve' } as never)})`;
      await asOwner(tx); await tx`update cms.cms_question_versions set originality_pending = false where question_id = ${qs[1]!.question_id}`; await asAdmin(tx);
      await tx`select cms.cms_set_status(${qs[1]!.question_id}, 1, 'approve', 'test')`;
      await tx`select cms.cms_save_passage(${tx.json({ mode: 'edit', passage_id: p1, base_version_no: 1, passage_type: 'story', title: 'Kite 2', text: P('P1').text + ' more', reading_level: 1, familiarity: 'Everyday', reason: 'test' } as never)})`;
      await asOwner(tx);
      await tx`select cms.cms_record_passage_originality(jsonb_build_object('version_id', v.version_id, 'result', 'clear', 'similarity', 0, 'longest_run', 1, 'tool', 'test'))
                 from cms.cms_passage_versions v where v.passage_id = ${p1!} and v.version_no = 2`;
      await asAdmin(tx);
      await tx`select cms.cms_set_passage_status(${tx.json({ passage_id: p1, version_no: 2, action: 'approve' } as never)})`;
      expect((await tx`select questions_approved, questions_recheck, current_version from cms.cms_passage_list where passage_id = ${p1!}`)[0]).toEqual({ questions_approved: 1, questions_recheck: 1, current_version: 2 });
      expect((await tx`select needs_recheck from cms.cms_passage_question_list where question_id = ${qs[1]!.question_id}`)[0]!.needs_recheck).toBe(true);
      // RLS through the views: another signed-in user sees nothing
      await asAdmin(tx, '00000000-0000-0000-0000-000000000001');
      expect((await tx`select count(*)::int n from cms.cms_passage_list`)[0]!.n).toBe(0);
      expect((await tx`select count(*)::int n from cms.cms_passage_question_list`)[0]!.n).toBe(0);
    });
  });
  it('the views are security_invoker and read-only for authenticated', async () => {
    const r = await su`select c.relname, c.reloptions, has_table_privilege('authenticated', c.oid, 'insert') as ins, has_table_privilege('authenticated', c.oid, 'select') as sel,
                              has_table_privilege('cms_reader', c.oid, 'select') as reader, has_table_privilege('cms_gen_writer', c.oid, 'select') as writer
                         from pg_class c where c.relnamespace = 'cms'::regnamespace and c.relname in ('cms_passage_list', 'cms_passage_question_list') order by 1`;
    expect(r.map((x) => [x.relname, x.reloptions, x.sel, x.ins, x.writer])).toEqual([
      ['cms_passage_list', ['security_invoker=true'], true, false, false], ['cms_passage_question_list', ['security_invoker=true'], true, false, false]]);
  });
});
