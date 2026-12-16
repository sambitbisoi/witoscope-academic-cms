// Micro-concepts build step 3 (0070): the add-only import (scripts/lib/micro-concepts.ts). Against THIS repo's local database as
// cms_owner; every test is one rolled-back transaction. The CSVs are synthetic (our own words), built from local concepts and questions.
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Sql } from '../scripts/lib/db.ts';
import { assertLocal, LOCAL_CMS_OWNER_URL } from '../scripts/local-bootstrap.ts';
import { checkAgainstDb, type Inputs, parseInputs, writeImport } from '../scripts/lib/micro-concepts.ts';

assertLocal(LOCAL_CMS_OWNER_URL);
const sql = postgres(LOCAL_CMS_OWNER_URL, { max: 1, onnotice: () => {} });
type Tx = postgres.TransactionSql;
class Done extends Error {}
const inRollback = (fn: (tx: Tx) => Promise<void>) => sql.begin(async (tx) => { await fn(tx); throw new Done(); }).catch((e) => { if (!(e instanceof Done)) throw e; });
const S = (tx: Tx) => tx as unknown as Sql;

interface C { concept_id: string; name: string; questions: string[]; misconception: string }
let A: C, B: C;
beforeAll(async () => {
  const rows = await sql`select c.concept_id, c.name, (array_agg(distinct q.question_id))[1:3] as questions,
      (select min(m.misconception_id) from cms.cms_misconceptions m where m.concept_id = c.concept_id) as misconception
    from cms.cms_concepts c join cms.cms_version_concepts vc on vc.concept_id = c.concept_id and vc.involvement = 1.0
    join cms.cms_question_versions v on v.version_id = vc.version_id
    join cms.cms_questions q on q.question_id = v.question_id and q.current_version = v.version_no and q.bank = 'production' and q.subject = 'math'
   where c.subject = 'math' and not exists (select 1 from cms.cms_micro_concepts k where k.concept_id = c.concept_id)
     and exists (select 1 from cms.cms_misconceptions m where m.concept_id = c.concept_id)
   group by c.concept_id, c.name having count(distinct q.question_id) >= 3 order by c.concept_id limit 2`;
  [A, B] = rows.map((r) => ({ concept_id: r.concept_id, name: r.name, questions: r.questions, misconception: r.misconception })) as [C, C];
});
afterAll(async () => { await sql.end(); });

const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
function files(o: { emptyStatement?: boolean; secondPrimary?: boolean; badQuestion?: string; badConcept?: string; crossConcept?: boolean } = {}) {
  const micro = [
    ['T01.0', o.badConcept ?? A.concept_id, A.name, 'Plain case', 'Start from the basic idea, then check each step.', 'base_skill', 'No trap.', 'Added: base skill', 'proposed', ''],
    ['T01.1', A.concept_id, A.name, 'Counts the wrong parts', o.emptyStatement ? '' : 'Count only the parts the question asks about.', 'misconception', 'Counts every part.', 'test', 'proposed', ''],
    ['T01.2', A.concept_id, A.name, 'Hidden step', 'Look for the step the question does not say out loud.', 'hidden_rule', 'Skips the step.', 'test', 'proposed', 'a note'],
    ['T02.0', B.concept_id, B.name, 'Plain case', 'Use the basic method first.', 'base_skill', 'No trap.', 'Added: base skill', 'proposed', ''],
    ['T02.1', B.concept_id, B.name, 'Mixes up the order', 'Keep the numbers in the order the question gives.', 'misconception', 'Swaps the order.', 'test', 'proposed', ''],
    ['T02.2', B.concept_id, B.name, 'Quick check', 'Check the answer with a quick estimate.', 'shortcut', 'Never checks.', 'test', 'proposed', ''],
  ];
  const links = [
    [o.badQuestion ?? A.questions[0]!, 'T01.1', 'primary', 'high', 'ai', 'true', 'first'],
    [A.questions[0]!, 'T01.0', 'secondary', 'medium', 'ai', 'false', ''],
    [A.questions[1]!, o.crossConcept ? 'T02.1' : 'T01.2', 'primary', '', 'manual', 'false', ''],
    [B.questions[0]!, 'T02.1', 'primary', 'medium', 'ai', 'false', 'says "why"'],
    ...(o.secondPrimary ? [[B.questions[0]!, 'T02.2', 'primary', 'high', 'ai', 'false', '']] : []),
  ];
  const cat = [[A.misconception, 'T01.1', '3', 'dominant', 'T01.2:1'], [B.misconception, 'T02.1', '1', 'dominant', '']];
  const csv = (h: string[], rows: string[][]) => [h.join(','), ...rows.map((r) => r.map(q).join(','))].join('\n') + '\n';
  return {
    micro: csv(['local_ref', 'concept_id', 'concept_name', 'name', 'statement', 'type', 'failure_description', 'origin', 'status', 'notes'], micro),
    links: csv(['cms_id', 'local_ref', 'role', 'confidence', 'source', 'is_sample', 'note'], links),
    catalogue: csv(['misconception_id', 'local_ref', 'questions', 'kind', 'other_micro_concepts'], cat),
  };
}
const parse = (o?: Parameters<typeof files>[0]) => parseInputs(files(o), null);
const counts = async (tx: Tx) => (await tx`select (select count(*)::int from cms.cms_micro_concepts) m, (select count(*)::int from cms.cms_question_micro_concepts) l,
  (select count(*)::int from cms.cms_micro_concept_misconceptions) c, (select count(*)::int from cms.cms_reviews) r, (select count(*)::int from cms.cms_imports) i,
  (select count(*)::int from cms.cms_key_reservations where kind = 'micro_concept') k`)[0]!;
const run = (tx: Tx, inp: Inputs, dryRun = false) => writeImport(S(tx), inp, { dryRun, gitCommit: 'test', reason: 'test import' });

describe('micro-concept import (0070)', () => {
  it('imports everything add-only: proposed, statement kept, IDs in file order, links unreviewed, audited', async () => {
    await inRollback(async (tx) => {
      const inp = parse();
      expect(inp.stops).toEqual([]);
      const chk = await checkAgainstDb(S(tx), inp);
      expect(chk.stops).toEqual([]);
      const before = await counts(tx);
      const r = await run(tx, inp);
      expect(r.inserted).toEqual({ micro: 6, links: 4, catLinks: 3, reviews: 13, registry: 6, imports: 1 });
      const after = await counts(tx);
      expect({ m: after.m - before.m, l: after.l - before.l, c: after.c - before.c, r: after.r - before.r, i: after.i - before.i, k: after.k - before.k })
        .toEqual({ m: 6, l: 4, c: 3, r: 13, i: 1, k: 6 });
      const nums = r.idMap.map((x) => Number(x.micro_id.slice(4)));
      expect(nums).toEqual(nums.map((_, i) => nums[0]! + i));
      expect(r.idMap.map((x) => x.local_ref)).toEqual(['T01.0', 'T01.1', 'T01.2', 'T02.0', 'T02.1', 'T02.2']);
      const rows = await tx`select local_ref, statement, status, ceiling_complexity, notes, origin from cms.cms_micro_concepts where local_ref like 'T0%' order by micro_id`;
      expect(rows.every((x) => x.status === 'proposed' && x.ceiling_complexity === null && x.statement)).toBe(true);
      expect(rows.find((x) => x.local_ref === 'T01.0')!.notes).toBeNull();
      const links = await tx`select l.role, l.confidence, l.source, l.reviewed, l.is_sample, l.note from cms.cms_question_micro_concepts l
        join cms.cms_micro_concepts k using (micro_id) where k.local_ref like 'T0%' order by l.question_id, l.role`;
      expect(links.every((l) => l.reviewed === false)).toBe(true);
      expect(links.filter((l) => l.source === 'manual')).toHaveLength(1);
      expect(links.filter((l) => l.is_sample)).toHaveLength(1);
      expect(links.find((l) => l.note === 'says "why"')!.confidence).toBe('medium');
      const imp = await tx`select kind, result, counts from cms.cms_imports where import_id = ${r.importId}`;
      expect(imp[0]).toMatchObject({ kind: 'micro_concepts', result: 'ok' });
      const aud = await tx`select target, action, target_table, count(*)::int n from cms.cms_reviews where import_id = ${r.importId} group by 1, 2, 3 order by 3`;
      expect(aud.map((a) => [a.target, a.action, a.target_table, a.n])).toEqual([
        ['catalogue', 'create', 'cms_micro_concept_misconceptions', 3], ['catalogue', 'create', 'cms_micro_concepts', 6], ['catalogue', 'create', 'cms_question_micro_concepts', 4]]);
    });
  });

  it('a re-run changes nothing (no rows, no audit, no IDs)', async () => {
    await inRollback(async (tx) => {
      const inp = parse();
      const first = await run(tx, inp);
      const mid = await counts(tx);
      const again = await run(tx, inp);
      expect(again.inserted).toEqual({ micro: 0, links: 0, catLinks: 0, reviews: 0, registry: 0, imports: 0 });
      expect(again.skipped).toEqual({ micro: 6, links: 4, catLinks: 3 });
      expect(again.idMap).toEqual(first.idMap.map((x) => ({ ...x, new: false })));
      expect(await counts(tx)).toEqual(mid);
      const chk = await checkAgainstDb(S(tx), inp);
      expect(chk.stops).toEqual([]);
      expect(chk.skipped).toEqual({ micro: ['T01.0', 'T01.1', 'T01.2', 'T02.0', 'T02.1', 'T02.2'], links: 4, catLinks: 3 });
    });
  });

  it('stops on a cms_id that is not in the CMS', async () => {
    await inRollback(async (tx) => {
      const chk = await checkAgainstDb(S(tx), parse({ badQuestion: 'MQ999999' }));
      expect(chk.stops.join('\n')).toMatch(/cms_id exists in the CMS: MQ999999/);
    });
  });

  it('stops on a concept that is not in the CMS', async () => {
    await inRollback(async (tx) => {
      const inp = parse({ badConcept: 'G6-FRC-C99999' });
      const chk = await checkAgainstDb(S(tx), inp);
      expect(chk.stops.join('\n')).toMatch(/concept_id exists in the CMS: G6-FRC-C99999/);
    });
  });

  it('stops on a second primary (in the file, and against a primary already in the CMS)', async () => {
    expect(parse({ secondPrimary: true }).stops.join('\n')).toMatch(/has 2 primary links/);
    await inRollback(async (tx) => {
      const inp = parse();
      await run(tx, inp);
      // a later file that moves T01.2's primary question to T01.1: the question already has a primary in the CMS
      const moved = parseInputs({ ...files(), links: files().links.replace(`${A.questions[1]}","T01.2","primary"`, `${A.questions[1]}","T01.1","primary"`) }, null);
      const chk = await checkAgainstDb(S(tx), moved);
      expect(chk.stops.join('\n')).toMatch(new RegExp(`${A.questions[1]} already has primary`));
      await expect(tx.savepoint((sp) => run(sp as Tx, moved))).rejects.toThrow(/one_primary|duplicate key/);
    });
  });

  it('stops on an empty statement', () => {
    expect(parse({ emptyStatement: true }).stops.join('\n')).toMatch(/\(T01\.1\): empty statement/);
  });

  it('a cross-concept primary is a warning, never a stop', async () => {
    await inRollback(async (tx) => {
      const chk = await checkAgainstDb(S(tx), parse({ crossConcept: true }));
      expect(chk.stops).toEqual([]);
      expect(chk.crossConcept.map((c) => [c.question_id, c.local_ref])).toEqual([[A.questions[1], 'T02.1']]);
    });
  });

  it('rollback: a dry run records nothing and can never commit; a failure part-way leaves nothing', async () => {
    const before = await counts(sql as unknown as Tx);
    await inRollback(async (tx) => {
      const r = await run(tx, parse(), true);
      expect(r.inserted.registry).toBe(0);
      expect(r.inserted.micro).toBe(6);
    });
    await expect(sql.begin((tx) => run(tx, parse(), true))).rejects.toThrow(/dry run can't be committed/);
    // a link to a question that already has another primary fails the insert: the whole import rolls back
    await expect(sql.begin(async (tx) => {
      const inp = parse();
      const [x] = await tx`insert into cms.cms_micro_concepts (micro_id, concept_id, name, type, statement) values ('MCR-99990', ${B.concept_id}, 'other', 'slip', 'Check it.') returning micro_id`;
      await tx`insert into cms.cms_question_micro_concepts (question_id, micro_id, role) values (${B.questions[0]!}, ${x!.micro_id}, 'primary')`;
      await run(tx, inp);
    })).rejects.toThrow(/one_primary|duplicate key/);
    expect(await counts(sql as unknown as Tx)).toEqual(before);
  });
});
