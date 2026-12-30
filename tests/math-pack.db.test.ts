// 0069 (Q38 PR 5 minimal scope; micro-concepts step 2): Math questions in the generation-pack import, against THIS repo's
// local database. The synthetic Fractions pack tests/fixtures/math-fractions-pack.json (our own words; never imported to
// real). Each test is one rolled-back transaction; test micro-concepts MCR-99xx are made inside it.
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import { connect, type Sql } from '../scripts/lib/db.ts';
import { loadBundle } from '../scripts/lib/bundle.ts';
import { assertLocal, LOCAL_CMS_OWNER_URL } from '../scripts/local-bootstrap.ts';
import { loadConfig, versionColumns } from '../scripts/import-chapter.ts';
import { packProblems, runPackImport, type FigureStore, type MathPackQuestion, type Pack } from '../scripts/lib/gen-pack.ts';
import { checkQuestionPack } from '../scripts/check-originality.ts';
import { hasPdftotext } from '../scripts/lib/local-books.ts';
import { derive } from '../shared/derive.ts';
import { questionFromDb } from '../shared/fromDb.ts';
import { mathStructureHash, type MathItem } from '../shared/math-pack.ts';
import { briefText } from '../shared/image-brief.ts';
import { planSave } from '../shared/save.ts';
import { structureHash } from '../shared/version.ts';

assertLocal(LOCAL_CMS_OWNER_URL);
const sql = connect(LOCAL_CMS_OWNER_URL);
afterAll(async () => { await sql.end(); });
type Tx = postgres.TransactionSql;
class Done extends Error {}
/** The fixture's own base skill (MCR-9901) needs its concept free of a live base skill (one per concept, 0068); the
 *  database's own (e.g. real's since the 16 Dec import) is retired inside the rolled-back transaction. */
const FIXTURE_CONCEPTS = ['G4-FRC-C1', 'G4-FRC-C702'];
async function inRollback(fn: (tx: Tx) => Promise<void>) {
  await sql.begin(async (tx) => {
    await tx`update cms.cms_micro_concepts set status = 'retired' where type = 'base_skill' and status <> 'retired' and concept_id in ${tx(FIXTURE_CONCEPTS)}`;
    await fn(tx); throw new Done();
  }).catch((e) => { if (!(e instanceof Done)) throw e; });
}
const asAdmin = async (tx: Tx) => {
  const [a] = await tx`select value #>> '{}' as v from cms.cms_config where key = 'admin_user_id'`;
  await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: a!.v, role: 'authenticated' })}, true)`;
};

const FIXTURE = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'math-fractions-pack.json'), 'utf8')) as Pack;
const fixture = (edit: (qs: MathPackQuestion[]) => void = () => {}): Pack => {
  const p = structuredClone(FIXTURE);
  p.run.source_run = `ZZMATH-${Math.random().toString(36).slice(2, 8)}`;
  edit(p.questions as MathPackQuestion[]);
  return p;
};
const byId = (p: Pack, lid: string) => (p.questions as MathPackQuestion[]).find((q) => q.local_id === lid)!;
async function micro(tx: Tx, ids = ['MCR-9901', 'MCR-9902', 'MCR-9903']) {
  const rows: Record<string, [string, string, string]> = {
    'MCR-9901': ['G4-FRC-C1', 'base_skill', 'proposed'], 'MCR-9902': ['G4-FRC-C1', 'misconception', 'draft'],
    'MCR-9903': ['G4-FRC-C702', 'hidden_rule', 'active'], 'MCR-9904': ['G4-FRC-C1', 'slip', 'proposed'],
  };
  for (const id of ids) await tx`insert into cms.cms_micro_concepts (micro_id, concept_id, name, type, status) values (${id}, ${rows[id]![0]}, ${`Test ${id}`}, ${rows[id]![1]}, ${rows[id]![2]})`;
}
const dir = mkdtempSync(join(tmpdir(), 'math-pack-'));
class MemFigures implements FigureStore { async ensure() { return 'uploaded' as const; } }
const run = (tx: Tx, p: Pack, o: { approve?: boolean } = {}) => {
  const path = join(dir, `${p.run.source_run}.json`);
  writeFileSync(path, JSON.stringify(p));
  return runPackImport({ packPath: path, pack: p, mode: 'pilot', review: null, dryRun: false, batchSize: 4, figures: new MemFigures(), approve: o.approve,
    runUnit: async (_l, fn) => fn(tx as unknown as Sql) });
};
const statuses = (r: { items: { local_id: string; status: string }[] }) => Object.fromEntries(r.items.map((i) => [i.local_id, i.status]));
const qidOf = (r: { items: { local_id: string; question_id?: string }[] }, lid: string) => r.items.find((i) => i.local_id === lid)!.question_id!;
const version = async (tx: Tx, qid: string) => (await tx`select v.*, q.class, q.level, q.subject, q.file_key, q.typical_set_id as q_set, q.pattern_id as q_pattern, q.clone_batch_id
  from cms.cms_question_versions v join cms.cms_questions q on q.question_id = v.question_id and v.version_no = q.current_version where q.question_id = ${qid}`)[0]!;

describe('Math packs: import (local, rolled back)', () => {
  it('imports every format as Needs review with the Math profile, derived values and micro-concept links; a re-run is unchanged', async () => {
    await inRollback(async (tx) => {
      await micro(tx);
      const p = fixture();
      const r = await run(tx, p);
      expect(statuses(r)).toEqual({ 'FRAC-01': 'imported', 'FRAC-02': 'imported', 'FRAC-03': 'imported', 'FRAC-04': 'imported', 'FRAC-05': 'imported', 'FRAC-06': 'imported' });
      expect(r.run_code).toMatch(/^GR\d{4}$/);
      // FRAC-01: MCQ-4, three tagged wrong options, Solution 2, picture needed with a brief, sample of its primary micro-concept
      const q1 = qidOf(r, 'FRAC-01');
      expect(q1).toMatch(/^MQ\d{6}$/);
      const v1 = await version(tx, q1);
      expect({ subject: v1.subject, status: v1.status, created_from: v1.created_from, class: v1.class, level: v1.level, file_key: /^MC18-5\d{3}$/.test(v1.file_key),
        set: [v1.typical_set_id, v1.q_set], format: v1.format, correct: v1.correct, accepted: v1.accepted, attributes_pending: v1.attributes_pending,
        originality_pending: v1.originality_pending, image_status: v1.image_status, run: Number(v1.run_id) === r.run_id,
        signature: [v1.math_difficulty, v1.is_pure_fact, v1.reading, v1.steps, v1.working_memory, v1.inhibition, v1.visual, v1.has_irrelevant_info, v1.strategy, v1.duration_s] })
        .toEqual({ subject: 'math', status: 'in_review', created_from: 'generation', class: 4, level: 4, file_key: true, set: ['TS-G4-EQUIV-FRAC', 'TS-G4-EQUIV-FRAC'],
          format: 'MCQ-4', correct: '4/6', accepted: [], attributes_pending: false, originality_pending: false, image_status: 'needs_image', run: true,
          signature: ['Simple', false, 1, 1, 1, 0, 0, false, 0, 30] });
      expect(v1.figure_description).toBe(briefText(byId(p, 'FRAC-01').figure_brief!));   // the brief's text (SQL cms_image_brief_text = shared briefText)
      expect(await tx`select value, option_position, tag, misconception_id, target_concept_id from cms.cms_version_wrong_answers where version_id = ${v1.version_id} order by option_position`).toEqual([
        { value: '2/6', option_position: 2, tag: 'misconception', misconception_id: 'G4-M-FRC1', target_concept_id: null },
        { value: '3/4', option_position: 3, tag: 'concept_error', misconception_id: null, target_concept_id: 'G4-FRC-C1201' },
        { value: '4/9', option_position: 4, tag: 'partial', misconception_id: null, target_concept_id: null }]);
      expect(await tx`select slot, type from cms.cms_version_solutions where version_id = ${v1.version_id} order by slot`).toEqual([{ slot: 1, type: null }, { slot: 2, type: 'Another way' }]);
      expect(await tx`select concept_id, involvement::text from cms.cms_version_concepts where version_id = ${v1.version_id}`).toEqual([{ concept_id: 'G4-FRC-C1', involvement: '1.0' }]);
      expect((await tx`select count(*)::int as n from cms.cms_version_hints where version_id = ${v1.version_id}`)[0]!.n).toBe(1);
      expect((await tx`select result from cms.cms_originality_checks where version_id = ${v1.version_id}`)[0]!.result).toBe('clear');
      expect(await tx`select micro_id, role, confidence, source, reviewed, is_sample from cms.cms_question_micro_concepts where question_id = ${q1} order by role`).toEqual([
        { micro_id: 'MCR-9901', role: 'primary', confidence: 'high', source: 'ai', reviewed: false, is_sample: true },
        { micro_id: 'MCR-9902', role: 'secondary', confidence: 'high', source: 'ai', reviewed: false, is_sample: false }]);
      // FRAC-02: a micro-concept of ANOTHER concept (G4-FRC-C702) is stored, with a review warning (not a hold); pattern kept
      const q2 = qidOf(r, 'FRAC-02');
      expect(await tx`select micro_id, role, confidence, is_sample from cms.cms_question_micro_concepts where question_id = ${q2}`).toEqual([{ micro_id: 'MCR-9903', role: 'primary', confidence: null, is_sample: false }]);
      const [gi2] = await tx`select warnings from cms.cms_generation_items where run_id = ${r.run_id} and local_id = 'FRAC-02'`;
      expect(gi2!.warnings).toEqual([{ kind: 'micro_concept', reason: "micro-concept MCR-9903 belongs to concept G4-FRC-C702, not one of this question's concepts" }]);
      expect(((await version(tx, q2)).pattern_id)).toBe('MP0376');
      // FRAC-04 / 05 / 06: typed answers, accepted forms, typed wrong answers with tags; clone batch on the question
      const v4 = await version(tx, qidOf(r, 'FRAC-04')), v5 = await version(tx, qidOf(r, 'FRAC-05')), v6 = await version(tx, qidOf(r, 'FRAC-06'));
      expect([v4.format, v4.correct, v4.clone_batch_id]).toEqual(['Typed-fraction', '5/10', 'CB-ZZ-FRAC-1']);
      expect(await tx`select value, option_position, tag, misconception_id from cms.cms_version_wrong_answers where version_id = ${v4.version_id}`).toEqual([{ value: '1/10', option_position: null, tag: 'misconception', misconception_id: 'G4-M-FRC1' }]);
      expect([v5.format, v5.correct, v5.accepted, v5.strategy, v5.strategy_type, v5.tier]).toEqual(['Typed-number', '3', ['3.0'], 2, 'Pattern', 'Achiever']);
      expect([v6.format, v6.correct]).toEqual(['Typed-time', '9:45']);
      expect((await tx`select count(*)::int as n from cms.cms_question_micro_concepts where question_id in ${tx([qidOf(r, 'FRAC-03'), v4.question_id, v5.question_id, v6.question_id])}`)[0]!.n).toBe(0);
      // audit: one create per question, by gen:<run>
      expect((await tx`select count(*)::int as n from cms.cms_reviews where action = 'create' and by_label = ${`gen:${r.run_code}`} and target_table = 'cms_question_versions'`)[0]!.n).toBe(6);
      const r2 = await run(tx, p);
      expect(r2.created).toBe(false);
      expect(new Set(r2.items.map((i) => i.status))).toEqual(new Set(['unchanged']));
      // the pack's own hash is kept in the ledger; the version holds the structure fingerprint
      const [gi1] = await tx`select content_hash from cms.cms_generation_items where run_id = ${r.run_id} and local_id = 'FRAC-01'`;
      expect(gi1!.content_hash).not.toBe(v1.content_hash);
    });
  });

  it('derived values and the version fingerprint equal what the chapter import computes for the same question', async () => {
    await inRollback(async (tx) => {
      await micro(tx);
      const r = await run(tx, fixture());
      const cfg = await loadConfig(tx);
      const classes = new Map((await tx`select concept_id, class from cms.cms_concepts where subject = 'math'`).map((c) => [c.concept_id as string, Number(c.class)]));
      for (const it of r.items) {
        const v = await version(tx, it.question_id!);
        const q = questionFromDb(await loadBundle(tx, Number(v.version_id)));
        expect(structureHash(q, q.topic_id), it.local_id).toBe(v.content_hash);
        const d = derive(q, v.level, (id) => classes.get(id), cfg);   // as import-chapter.ts:273 (tier against Level)
        const cols = versionColumns(q, q.topic_id, d, v.content_hash, 0);
        const pick = (o: Record<string, unknown>) => Object.fromEntries(['multistep_band', 'load', 'load_driver', 'style', 'tier', 'trap_level', 'is_isolating', 'difficulty_points',
          'math_difficulty', 'is_pure_fact', 'reading', 'has_irrelevant_info', 'steps', 'working_memory', 'inhibition', 'visual', 'strategy', 'strategy_type', 'format', 'correct', 'duration_s'].map((k) => [k, o[k] ?? null]));
        expect(pick(v), it.local_id).toEqual(pick(cols as unknown as Record<string, unknown>));
      }
    });
  });

  it('a missing or retired micro-concept holds the item out (micro_concept_missing); Place it once it exists, on its topic or another', async () => {
    await inRollback(async (tx) => {
      await micro(tx, ['MCR-9901', 'MCR-9902']);
      await tx`insert into cms.cms_micro_concepts (micro_id, concept_id, name, type, status) values ('MCR-9905', 'G4-FRC-C1', 'Test retired', 'slip', 'retired')`;
      const p = fixture((qs) => {
        qs[2]!.micro_concepts = { primary: 'MCR-9904' }; qs[2]!.topic_id = 'MT0330'; qs[2]!.typical_set_id = 'TS-G4-COMPARE-UNIT-FRAC';
        qs[3]!.micro_concepts = { primary: 'MCR-9901', secondary: ['MCR-9905'] };
      });
      const r = await run(tx, p);
      expect(statuses(r)).toMatchObject({ 'FRAC-01': 'imported', 'FRAC-02': 'held', 'FRAC-03': 'held', 'FRAC-04': 'held' });
      const held = await tx`select held_id, file_key, reason_code, subject, reason from cms.cms_held_out where run_id = ${r.run_id} order by file_key`;
      expect(held.map((h) => [h.file_key.split('/')[1], h.reason_code, h.subject])).toEqual([['FRAC-02', 'micro_concept_missing', 'math'], ['FRAC-03', 'micro_concept_missing', 'math'], ['FRAC-04', 'micro_concept_missing', 'math']]);
      expect(held[2]!.reason).toBe('micro-concept MCR-9905 is not in the CMS (or it is retired)');
      await asAdmin(tx);
      const hid = (lid: string) => held.find((h) => h.file_key.endsWith(`/${lid}`))!.held_id;
      await expect(tx.savepoint((sp) => sp`select cms.cms_gen_place_held(${sp.json({ held_id: hid('FRAC-02') } as never)})`)).rejects.toThrow(/still can't be placed: micro-concept MCR-9903/);
      await micro(tx, ['MCR-9903', 'MCR-9904']);
      const [pl] = await tx`select cms.cms_gen_place_held(${tx.json({ held_id: hid('FRAC-02'), note: 'micro-concept added' } as never)}) as r`;
      expect((await tx`select status, placed_question_id from cms.cms_held_out where held_id = ${hid('FRAC-02')}`)[0]).toEqual({ status: 'placed', placed_question_id: pl!.r.question_id });
      expect((await tx`select micro_id from cms.cms_question_micro_concepts where question_id = ${pl!.r.question_id}`).map((x) => x.micro_id)).toEqual(['MCR-9903']);
      // FRAC-03 on ANOTHER topic: the fingerprint must be computed for that topic (the Held-out screen sends it)
      await expect(tx.savepoint((sp) => sp`select cms.cms_gen_place_held(${sp.json({ held_id: hid('FRAC-03'), topic_id: 'MT0332' } as never)})`)).rejects.toThrow(/computed for topic MT0330, not MT0332/);
      const [h3] = await tx`select question from cms.cms_held_out where held_id = ${hid('FRAC-03')}`;
      const hash = mathStructureHash(h3!.question as MathItem, 'MT0332');
      const [pl3] = await tx`select cms.cms_gen_place_held(${tx.json({ held_id: hid('FRAC-03'), topic_id: 'MT0332', structure_hash: hash } as never)}) as r`;
      const v3 = await version(tx, pl3!.r.question_id);
      expect([v3.topic_id, v3.content_hash]).toEqual(['MT0332', hash]);
      const q3 = questionFromDb(await loadBundle(tx, Number(v3.version_id)));
      expect(structureHash(q3, q3.topic_id)).toBe(v3.content_hash);
      // still retired → still held
      await expect(tx.savepoint((sp) => sp`select cms.cms_gen_place_held(${sp.json({ held_id: hid('FRAC-04') } as never)})`)).rejects.toThrow(/MCR-9905 is not in the CMS/);
    });
  });

  it('a bad value fails only that item; the rest of the batch imports', async () => {
    await inRollback(async (tx) => {
      await micro(tx);
      const r = await run(tx, fixture((qs) => { qs[5]!.correct = '09:45'; qs[3]!.concepts = [{ concept_id: 'G4-FRC-C1', involvement: 0.5 }]; }));
      expect(statuses(r)).toEqual({ 'FRAC-01': 'imported', 'FRAC-02': 'imported', 'FRAC-03': 'imported', 'FRAC-04': 'failed', 'FRAC-05': 'imported', 'FRAC-06': 'failed' });
      expect(r.items.find((i) => i.local_id === 'FRAC-06')!.error).toMatch(/Typed-time answer "09:45" is not a time h:mm/);
      expect(r.items.find((i) => i.local_id === 'FRAC-04')!.error).toMatch(/at least one concept must be tested at 1.0/);
    });
  });

  it('--approve approves through cms_set_status (a pending picture blocks only that one); a typo fix on an approved Math question stays the same version', async () => {
    await inRollback(async (tx) => {
      await micro(tx);
      const r = await run(tx, fixture(), { approve: true });
      expect(r.approve!.approved.map((x) => x.local_id)).toEqual(['FRAC-02', 'FRAC-03', 'FRAC-04', 'FRAC-05', 'FRAC-06']);
      expect(r.approve!.blocked).toEqual([{ local_id: 'FRAC-01', question_id: qidOf(r, 'FRAC-01'), reason: expect.stringMatching(/picture is pending/) }]);
      const qid = qidOf(r, 'FRAC-03');
      const v = await version(tx, qid);
      expect(v.status).toBe('approved');
      const before = questionFromDb(await loadBundle(tx, Number(v.version_id)));
      const after = structuredClone(before); after.solutions.school = '3/5 = 6/10, so the statement is true.';   // wording only, same numbers
      const plan = planSave({ questionId: qid, baseVersionNo: 1, currentStatus: 'approved', retired: false, before, after, cfg: await loadConfig(tx),
        questionClass: 4, conceptClass: () => 4, storedHash: v.content_hash });
      expect(plan.mode).toBe('typo_fix');
      await asAdmin(tx);
      await tx`select cms.cms_apply_save(${tx.json(plan.payload as never)})`;
      const v2 = await version(tx, qid);
      expect([v2.version_no, v2.status, v2.content_hash]).toEqual([1, 'approved', v.content_hash]);
      expect((await tx`select text from cms.cms_version_solutions where version_id = ${v.version_id} and slot = 1`)[0]!.text).toBe('3/5 = 6/10, so the statement is true.');
    });
  });

  it('rollback retires the run\'s questions (never deletes); micro-concept links stay with them', async () => {
    await inRollback(async (tx) => {
      await micro(tx);
      const r = await run(tx, fixture());
      await asAdmin(tx);
      const [rb] = await tx`select cms.cms_gen_rollback(${tx.json({ run_code: r.run_code, reason: 'test' } as never)}) as r`;
      expect((rb!.r.retired as string[]).sort()).toEqual(r.items.map((i) => i.question_id!).sort());
      expect((await tx`select count(*)::int as n from cms.cms_questions where question_id = ${qidOf(r, 'FRAC-01')} and retired_at is not null`)[0]!.n).toBe(1);
      expect((await tx`select count(*)::int as n from cms.cms_question_micro_concepts where question_id = ${qidOf(r, 'FRAC-01')}`)[0]!.n).toBe(2);
    });
  });

  it('a figure is stored as its R2 key (has_image); a dry run takes no GR code and no MQ number', async () => {
    await inRollback(async (tx) => {
      await micro(tx);
      writeFileSync(join(dir, 'f1.png'), Buffer.alloc(30));
      const p = fixture((qs) => { qs[0]!.figure = { file: 'f1.png', sha256: 'b'.repeat(64) }; });
      const before = (await tx`select (select count(*)::int from cms.cms_key_reservations) as k, (select count(*)::int from cms.cms_generation_runs) as g`)[0]!;
      const path = join(dir, `${p.run.source_run}.json`);
      writeFileSync(path, JSON.stringify(p));
      const fakeSql = { begin: (fn: (t: unknown) => Promise<unknown>) => tx.savepoint(fn as never) } as unknown as Sql;   // the dry run's own transaction = a savepoint here
      const dry = await runPackImport({ packPath: path, pack: p, mode: 'pilot', review: null, dryRun: true, batchSize: 4, figures: new MemFigures(),
        runUnit: async () => { throw new Error('not used'); }, dryRunSql: fakeSql });
      expect(dry.dry_run).toBe(true);
      expect(new Set(dry.items.map((i) => i.status))).toEqual(new Set(['imported']));
      expect((await tx`select (select count(*)::int from cms.cms_key_reservations) as k, (select count(*)::int from cms.cms_generation_runs) as g`)[0]).toEqual(before);
      const r = await run(tx, p);
      expect(r.run_code).toBe(dry.run_code);
      const v1 = await version(tx, qidOf(r, 'FRAC-01'));
      expect([v1.image_status, v1.image_path]).toEqual(['has_image', `figures/${r.run_code}-FRAC-01.png`]);
      const q1 = questionFromDb(await loadBundle(tx, Number(v1.version_id)));
      expect(structureHash(q1, q1.topic_id)).toBe(v1.content_hash);
    });
  });

  it('only cms_owner can execute the Math writer; the app user and the import role go through the batch function', async () => {
    const [x] = await sql`select has_function_privilege('authenticated', 'cms.cms_gen_write_item_math(cms.cms_generation_runs, bigint, integer, text, text, jsonb, text, boolean)', 'execute') as a,
      has_function_privilege('cms_gen_writer', 'cms.cms_gen_write_item_math(cms.cms_generation_runs, bigint, integer, text, text, jsonb, text, boolean)', 'execute') as g,
      has_function_privilege('cms_reader', 'cms.cms_gen_write_item_math(cms.cms_generation_runs, bigint, integer, text, text, jsonb, text, boolean)', 'execute') as r`;
    expect(x).toEqual({ a: false, g: false, r: false });
  });
});

describe('check:originality --question-pack (0069)', () => {
  it('checks every Math question against its chapter\'s books on this Mac and writes only scores and citations into the pack', async () => {
    if (!hasPdftotext()) return;   // pdftotext (poppler) is on Sambit's Mac; skipped elsewhere
    const path = join(dir, 'qp.json');
    writeFileSync(path, JSON.stringify({ ...structuredClone(FIXTURE), originality: null, questions: FIXTURE.questions.map((x) => ({ ...x, originality: 'not_checked' })) }));
    const res = await checkQuestionPack(sql, path, { write: true, log: () => {} });
    expect(res.map((x) => [x.local_id, x.chapter])).toEqual(['01', '02', '03', '04', '05', '06'].map((n) => [`FRAC-${n}`, 'MC18']));
    const p = JSON.parse(readFileSync(path, 'utf8')) as Pack;
    expect(Object.keys(p.originality!).sort()).toEqual(['checked_at', 'missing', 'near_copy_threshold', 'read', 'threshold', 'tool']);
    for (const x of p.questions) {
      expect(Object.keys(x.originality as object).sort()).toEqual(['closest_ref', 'field', 'result', 'same_numbers', 'similarity']);
      expect(['clear', 'flagged', 'near_copy', 'no_sources']).toContain((x.originality as { result: string }).result);
    }
    expect(packProblems(p).filter((m) => /originality/.test(m))).toEqual([]);
    writeFileSync(path, JSON.stringify({ ...FIXTURE, run: { ...FIXTURE.run, subject: 'science' } }));
    await expect(checkQuestionPack(sql, path, { log: () => {} })).rejects.toThrow(/checks Math packs; this pack is science/);
  });
});

describe('the Science and English paths are unchanged (0069)', () => {
  const dirM = join(import.meta.dirname, '..', 'db', 'migrations');
  const files = readdirSync(dirM).filter((f) => f.endsWith('.sql')).sort();
  const bodyIn = (file: string, name: string) => {
    const t = readFileSync(join(dirM, file), 'utf8');
    const m = [...t.matchAll(new RegExp(`create (?:or replace )?function cms\\.${name}\\([^]*?\\bAS (\\$\\w*\\$)\\n?([^]*?)\\1`, 'gi'))].pop();
    return m ? m[2]!.trim() : null;
  };
  const lastBefore = (name: string, before: string) => files.filter((f) => f < before).map((f) => bodyIn(f, name)).filter((b): b is string => !!b).pop()!;
  it('cms_gen_import_batch and cms_gen_place_held: the previous bodies with only the Math branch added', () => {
    const undo = (s: string) => s
      .replace(/\n\s+when run\.subject = 'math' then cms\.cms_gen_write_item_math\(run, imp, batch, lid, hash, e -> 'item', null, false\)\s+-- 0069: Math writer/, '')
      .replace(/\n\s+when run\.subject = 'math' then cms\.cms_gen_write_item_math\(run, imp, gi\.batch_no[^]*?-- for it/, '');
    for (const name of ['cms_gen_import_batch', 'cms_gen_place_held']) {
      const now = bodyIn('0069_math_packs.sql', name)!;
      expect(now, name).not.toBe(lastBefore(name, '0069'));
      expect(undo(now), name).toBe(lastBefore(name, '0069'));
    }
  });
  it('the live bodies are the 0069 text; the Science and English writers are their last bodies before 0069', async () => {
    for (const name of ['cms_gen_import_batch', 'cms_gen_place_held', 'cms_gen_write_item', 'cms_gen_write_item_english']) {
      const [x] = await sql`select pg_get_functiondef(${`cms.${name}`}::regproc) as d`;
      const live = /AS (\$\w*\$)\n?([^]*?)\1/.exec(x!.d)![2]!.trim();
      // 0086 re-creates the English writer (exact option text); its body is then the 0086 text
      const want = name === 'cms_gen_write_item_english' ? bodyIn('0086_english_micro_concepts.sql', name) : name.startsWith('cms_gen_write') ? lastBefore(name, '0069') : bodyIn('0069_math_packs.sql', name);
      expect(live, name).toBe(want);
    }
  });
});
