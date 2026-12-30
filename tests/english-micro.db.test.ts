// English micro-concepts + passage support (0086). Against THIS repo's local database (LOCAL_CMS_DB may name a private copy,
// e.g. a restored real backup with 0086 applied); each test is one rolled-back transaction. Our own words only (synthetic items).
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Sql } from '../scripts/lib/db.ts';
import { assertLocal, LOCAL_SUPERUSER_URL } from '../scripts/local-bootstrap.ts';
import { packProblems, planItems, planPassageSets, runPackImport, type EnglishPackQuestion, type FigureStore, type Pack, type PackPassage } from '../scripts/lib/gen-pack.ts';
import { parseInputs, writeImport } from '../scripts/lib/micro-concepts.ts';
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
const concept = (id: string) => ({ concept_id: id, topic_id: id.slice(0, 6), name: `Test ${id}`, rule: 'Our rule.', examples: 'ex', class: 1, classes: [1, 2, 3, 4, 5, 6],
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
const P = (lid: string, extra: Partial<PackPassage> = {}): PackPassage => ({ local_id: lid, class: 4, passage_type: 'story', title: `Kite ${lid}`, text: story(170, lid.toLowerCase()),
  reading_level: 1, setting: null, familiarity: 'Everyday', passed: true, warnings: [],
  originality: { result: 'clear', similarity: 0, longest_run: 2, identical_lines: 0, closest_ref: null, checked: ['NCERT zzzz101'], missing: [], tool: 'test' }, ...extra });
const Q = (lid: string, passage: string | null, extra: Partial<EnglishPackQuestion> = {}): EnglishPackQuestion => ({
  local_id: lid, subject: 'grammar', topic_id: 'GT0049', class: 4, level: 4, format: 'MCQ-4', text: `Who flew the kite? (${lid})`,
  options: ['Ravi', 'Mina', 'Asha', 'Neel'], answer: 'A', concepts: [{ concept_id: 'GT0049-C92', involvement: 1 }], item_type: passage ? 'IT12' : 'IT1', question_level: 1,
  drivers: { reading: 1, steps: 1, inhibition: 1, visual: 0, irrelevant_info: false }, is_pure_fact: false, hidden_idea: false,
  hints: [], solution_1: 'The passage says Ravi flew it.', duration_s: 30, passed: true, warnings: [], originality: 'not_checked',
  ...(passage ? { passage, comprehension_level: 'literal' as const } : {}), ...extra });
const pack = (passages: PackPassage[], questions: EnglishPackQuestion[], source_run = `ZZEN86-${Math.random().toString(36).slice(2, 8)}`): Pack =>
  ({ file_schema: 'generation-pack/1', run: { source_run, subject: 'grammar', route: 'A', engine: 'test', rule_version: 'v11' }, passages, questions });
class NoFigures implements FigureStore { async ensure(): Promise<'present'> { throw new Error('no figures'); } }
const dir = mkdtempSync(join(tmpdir(), 'en86-pack-'));
const run = (tx: Tx, p: Pack) => {
  const path = join(dir, `${p.run.source_run}.json`);
  writeFileSync(path, JSON.stringify(p));
  return runPackImport({ packPath: path, pack: p, mode: 'steady', review: null, dryRun: false, batchSize: 50, figures: new NoFigures(),
    runUnit: (async (_l: string, fn: (s: Sql) => Promise<unknown>) => fn(tx as unknown as Sql)) as never });
};
const qid = (r: Awaited<ReturnType<typeof run>>, lid: string) => r.items.find((i) => i.local_id === lid)!.question_id as string;
const brief = { shown: 'Four panels in a row, each with one cat on a mat.', style: 'simple flat colour drawing', must_not_show: 'no letters anywhere', layout: 'row4' as const,
  labels: [{ label: 'A' as const, points_to: 'a big black cat' }, { label: 'B' as const, points_to: 'a small white cat' }, { label: 'C' as const, points_to: 'a big orange cat' }, { label: 'D' as const, points_to: 'a small grey cat' }] };

describe('0086 pack rules (no database)', () => {
  it('English options: exact text, so case / apostrophe variants are 4 options; an exact repeat is not', () => {
    expect(packProblems(pack([], [Q('Q1', null, { options: ["isn't", "is'nt", "Isn't", 'isnt'] })]))).toEqual([]);
    expect(packProblems(pack([], [Q('Q1', null, { options: ['well-known', 'well known', 'Well-known', 'wellknown'] })]))).toEqual([]);
    expect(packProblems(pack([], [Q('Q1', null, { options: ["isn't", "isn't ", 'is not', 'isnt'] })]))).toContain('Q1: two options are the same');
  });
  it('picture questions: a brief needs figure_needed; a bad brief is named', () => {
    expect(packProblems(pack([], [Q('Q1', null, { figure_needed: true, figure_brief: brief })]))).toEqual([]);
    expect(packProblems(pack([], [Q('Q1', null, { figure_brief: brief })]))).toContain('Q1: a figure_brief needs figure_needed: true');
    expect(packProblems(pack([], [Q('Q1', null, { figure_needed: true, figure_brief: { ...brief, labels: [{ label: 'A', points_to: 'x' }, { label: 'A', points_to: 'y' }] } })])).join()).toMatch(/Q1: figure_brief: .*A/);
  });
  it('passages: extra classes; a question of another class is refused; each class needs its minimum', () => {
    const two = pack([P('P1', { extra_classes: [5] })], [Q('A1', 'P1'), Q('A2', 'P1'), Q('A3', 'P1'), ...[1, 2, 3].map((i) => Q(`B${i}`, 'P1', { class: 5, level: 5 }))]);
    expect(packProblems(two)).toEqual([]);
    expect(packProblems(pack([P('P1', { extra_classes: [5] })], [Q('A1', 'P1'), Q('C1', 'P1', { class: 6, level: 6 })]))).toEqual(expect.arrayContaining([
      'C1: Class 6, but its passage P1 is for Class 4, 5', "C1: level 6, but a passage question's level is one of its passage's classes (4, 5)"]));
    expect(packProblems(pack([P('P1', { extra_classes: [4] })], [Q('A1', 'P1')]))).toContain('passage P1: extra_classes repeats its own class 4');
    const pl = (p: Pack) => planPassageSets(p, planItems(p, 'steady', null), 'steady', null);
    expect(pl(two)[0]).toMatchObject({ drop: null, minByClass: { 4: 3, 5: 3 } });
    const short = pack([P('P1', { extra_classes: [5] })], [Q('A1', 'P1'), Q('A2', 'P1'), Q('A3', 'P1'), Q('B1', 'P1', { class: 5, level: 5 })]);
    expect(pl(short)[0]!.drop).toEqual({ reason: '1 question left for Class 5; it needs at least 3' });
  });
});

describe('0086 in the database', () => {
  it('micro-concept types rule / exception / usage; roles additional; English: 1 primary, at most 1 secondary (at commit); Math unchanged', async () => {
    await inRollback(async (tx) => {
      const r = await run(tx, pack([], [Q('Q1', null), Q('Q2', null)]));
      const [q1, q2] = [qid(r, 'Q1'), qid(r, 'Q2')];
      await asOwner(tx);
      const mk = (n: number, type: string) => tx`insert into cms.cms_micro_concepts (micro_id, concept_id, name, statement, type, local_ref)
        values (${`MCR-9${String(n).padStart(3, '0')}`}, 'GT0049-C92', ${`m${n}`}, 's', ${type}, ${`GT0049-C92-M9${n}`}) returning micro_id`;
      for (const [n, t] of [[1, 'base_skill'], [2, 'rule'], [3, 'exception'], [4, 'usage'], [5, 'misconception']] as const) await mk(n, t);
      await fails(tx, () => mk(6, 'base_skill'), /cms_micro_concepts_one_base_skill/);
      await fails(tx, () => mk(7, 'nonsense'), /cms_micro_concepts_type_check/);
      const link = (q: string, m: number, role: string, conf: string | null = 'high') => tx`insert into cms.cms_question_micro_concepts (question_id, micro_id, role, confidence, source)
        values (${q}, ${`MCR-9${String(m).padStart(3, '0')}`}, ${role}, ${conf}, 'ai')`;
      await link(q1, 1, 'primary'); await link(q1, 2, 'secondary', 'low'); await link(q1, 3, 'additional'); await link(q1, 4, 'additional', null);
      await tx`set constraints cms.cms_english_micro_link_check immediate`;   // the commit-time check, now
      await tx`set constraints cms.cms_english_micro_link_check deferred`;
      await fails(tx, async (sp) => { await link(q1, 5, 'secondary'); await sp`set constraints cms.cms_english_micro_link_check immediate`; }, /2 secondary micro-concepts; at most 1/);
      await fails(tx, async (sp) => { await link(q2, 2, 'secondary'); await sp`set constraints cms.cms_english_micro_link_check immediate`; }, /0 primary micro-concept\(s\); it needs exactly 1/);
      // levels: English rows mark nothing for the class-level recalculation
      expect((await tx`select count(*)::int n from cms.cms_levels_dirty`)[0]!.n).toBe(0);
      // Math: two secondaries are still allowed (no English rule there)
      const [m] = await tx`select q.question_id from cms.cms_questions q where q.subject = 'math' and q.retired_at is null
                             and not exists (select 1 from cms.cms_question_micro_concepts l where l.question_id = q.question_id) limit 1`;
      const mm = await tx`select m.micro_id from cms.cms_micro_concepts m join cms.cms_concepts c using (concept_id) where c.subject = 'math' and m.status <> 'retired' order by 1 limit 3`;
      if (m && mm.length === 3) {
        for (const [i, role] of (['primary', 'secondary', 'secondary'] as const).entries())
          await tx`insert into cms.cms_question_micro_concepts (question_id, micro_id, role, source) values (${m.question_id}, ${mm[i]!.micro_id}, ${role}, 'ai')`;
        await tx`set constraints cms.cms_english_micro_link_check immediate`;
      }
    });
  });

  it('exact options in the English writer and the editor; a picture question imports as Image needed with its brief and cannot be approved', async () => {
    await inRollback(async (tx) => {
      const r = await run(tx, pack([], [Q('V1', null, { options: ["isn't", "is'nt", "Isn't", 'isnt'] }), Q('PIC', null, { figure_needed: true, figure_brief: brief })]));
      expect(r.items.map((i) => [i.local_id, i.status]).sort()).toEqual([['PIC', 'imported'], ['V1', 'imported']]);
      expect(r.briefs.set).toBe(1);
      const [v] = await tx`select array_agg(o.text order by o.position) as opts from cms.cms_version_options o join cms.cms_question_versions v using (version_id)
                            join cms.cms_questions q on q.question_id = v.question_id and q.current_version = v.version_no where q.question_id = ${qid(r, 'V1')}`;
      expect(v!.opts).toEqual(["isn't", "is'nt", "Isn't", 'isnt']);
      const [p] = await tx`select v.image_status, v.image_brief, v.figure_description from cms.cms_question_versions v join cms.cms_questions q on q.question_id = v.question_id and q.current_version = v.version_no
                            where q.question_id = ${qid(r, 'PIC')}`;
      expect(p!.image_status).toBe('needs_image');
      expect(p!.image_brief).toMatchObject({ layout: 'row4', labels: brief.labels });
      expect(p!.figure_description).toMatch(/Four panels in a row/);
      await fails(tx, (sp) => sp`select cms.cms_set_status(${qid(r, 'PIC')}, 1, 'approve', null, false)`, /picture|image/i);
      // the editor: case variants save; an exact repeat does not
      const save = (sp: Tx, opts: string[]) => sp`select cms.cms_save_english_question(${sp.json({ mode: 'create', topic_id: 'GT0049', level: 4, text: 'Pick the right form.', format: 'MCQ-4',
        options: opts.map((t, i) => ({ text: t, correct: i === 0 })), concepts: [{ concept_id: 'GT0049-C92', involvement: 1 }], solution_1: 'Because.' } as never)})`;
      await tx.savepoint((sp) => save(sp, ["it's", 'its', "It's", "its'"]));
      await fails(tx, (sp) => save(sp, ["it's", "it's", 'its', "its'"]), /Two options are the same/);
    });
  });

  it('a passage serving two classes: each class its own questions, in pack order; another class is refused; each class needs its minimum', async () => {
    await inRollback(async (tx) => {
      const r = await run(tx, pack([P('P1', { extra_classes: [5] }), P('P2', { extra_classes: [5] })], [
        Q('A1', 'P1'), Q('B1', 'P1', { class: 5, level: 5 }), Q('A2', 'P1'), Q('B2', 'P1', { class: 5, level: 5 }), Q('A3', 'P1'), Q('B3', 'P1', { class: 5, level: 5 }),
        Q('X1', 'P2'), Q('X2', 'P2'), Q('X3', 'P2'), Q('Y1', 'P2', { class: 5, level: 5 })]));
      expect(r.passages.map((x) => [x.local_id, x.status])).toEqual([['P1', 'imported'], ['P2', 'dropped']]);
      const pid = r.passages[0]!.passage_id!;
      expect((await tx`select class, extra_classes from cms.cms_passages where passage_id = ${pid}`)[0]).toEqual({ class: 4, extra_classes: [5] });
      const order = await tx`select question_id, level, passage_position from cms.cms_passage_question_list where passage_id = ${pid} order by level, passage_position`;
      expect(order.map((o) => [o.level, o.passage_position, o.question_id])).toEqual([
        [4, 1, qid(r, 'A1')], [4, 2, qid(r, 'A2')], [4, 3, qid(r, 'A3')], [5, 1, qid(r, 'B1')], [5, 2, qid(r, 'B2')], [5, 3, qid(r, 'B3')]]);
      expect((await tx`select extra_classes from cms.cms_passage_list where passage_id = ${pid}`)[0]!.extra_classes).toEqual([5]);
      // more questions on the existing passage continue the order of their class
      const r2 = await run(tx, pack([], [Q('A4', pid)]));
      expect((await tx`select passage_position from cms.cms_questions where question_id = ${qid(r2, 'A4')}`)[0]!.passage_position).toBe(4);
      // a question of a class the passage does not serve fails its set (all or nothing)
      const r3 = await run(tx, pack([], [Q('A5', pid), Q('C1', pid, { class: 6, level: 6 })]));
      expect([r3.passages[0]!.status, r3.passages[0]!.error]).toEqual(['failed', `question C1 is for Class 6, its passage ${pid} for Class 4, 5`]);
      expect(r3.items.map((i) => i.status)).toEqual(['failed', 'failed']);
      await asOwner(tx);
      await fails(tx, (sp) => sp`update cms.cms_passages set extra_classes = '{4}' where passage_id = ${pid}`, /cms_passages_extra_classes/);
      await fails(tx, (sp) => sp`update cms.cms_passages set extra_classes = '{6,5}' where passage_id = ${pid}`, /cms_passages_extra_classes/);
      await fails(tx, (sp) => sp`update cms.cms_questions set passage_position = 1 where question_id = ${qid(r, 'A2')}`, /cms_questions_passage_position/);
    });
  });

  it('import:micro-concepts --subject grammar: English concepts and GQ questions, new types, additional links, low confidence', async () => {
    await inRollback(async (tx) => {
      const r = await run(tx, pack([], [Q('Q1', null), Q('Q2', null)]));
      const [q1, q2] = [qid(r, 'Q1'), qid(r, 'Q2')];
      await asOwner(tx);
      const csv = (h: string[], rows: string[][]) => [h.join(','), ...rows.map((x) => x.map((s) => `"${s.replace(/"/g, '""')}"`).join(','))].join('\n') + '\n';
      const micro = csv(['local_ref', 'concept_id', 'concept_name', 'name', 'statement', 'type', 'failure_description', 'origin', 'status', 'notes'], [
        ['GT0049-C92-M01', 'GT0049-C92', 'Test GT0049-C92', 'Base', 'A plain statement.', 'base_skill', '', 'test', 'proposed', ''],
        ['GT0049-C92-M02', 'GT0049-C92', 'Test GT0049-C92', 'A rule', 'Another statement.', 'rule', '', 'test', 'proposed', ''],
        ['GT0049-C92-M03', 'GT0049-C92', 'Test GT0049-C92', 'An exception', 'Third statement.', 'exception', '', 'test', 'proposed', ''],
        ['GT0049-C92-P01', 'GT0049-C92', 'Test GT0049-C92', 'A usage', 'Fourth statement.', 'usage', '', 'test', 'proposed', '']]);
      const links = csv(['cms_id', 'local_ref', 'role', 'confidence', 'source', 'is_sample', 'note'], [
        [q1, 'GT0049-C92-M01', 'primary', 'high', 'ai', 'true', ''], [q1, 'GT0049-C92-M02', 'secondary', 'low', 'ai', 'false', ''],
        [q1, 'GT0049-C92-M03', 'additional', '', 'ai', 'false', ''], [q1, 'GT0049-C92-P01', 'additional', 'medium', 'ai', 'false', ''],
        [q2, 'GT0049-C92-M02', 'primary', 'high', 'ai', 'false', '']]);
      const cat = 'misconception_id,local_ref,questions,kind,other_micro_concepts\n';
      const inp = parseInputs({ micro, links, catalogue: cat }, null, 'grammar');
      expect(inp.stops).toEqual([]);
      expect(parseInputs({ micro, links, catalogue: cat }, null, 'math').stops.join()).toMatch(/is not one of base_skill, misconception, hidden_rule/);
      const two = parseInputs({ micro, links: links.replace(`"${q1}","GT0049-C92-M03","additional"`, `"${q1}","GT0049-C92-M03","secondary"`), catalogue: cat }, null, 'grammar');
      expect(two.stops).toContain(`question ${q1} has 2 secondary links (at most 1; use "additional" for the others)`);
      const res = await writeImport(tx as unknown as Sql, inp, { dryRun: false, gitCommit: 'test', reason: 'test' });
      expect([res.inserted.micro, res.inserted.links]).toEqual([4, 5]);
      await tx`set constraints cms.cms_english_micro_link_check immediate`;
      const again = await writeImport(tx as unknown as Sql, inp, { dryRun: false, gitCommit: 'test', reason: 'test' });
      expect([again.inserted.micro, again.inserted.links, again.skipped.micro, again.skipped.links]).toEqual([0, 0, 4, 5]);
      expect((await tx`select count(*)::int n from cms.cms_levels_dirty`)[0]!.n).toBe(0);
    });
  });
});
