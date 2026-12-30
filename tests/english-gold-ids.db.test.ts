// Q46 (0060): English gold IDs GE<class>-NNN are accepted for English gold only. Local database, rolled back.
import postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import { assertLocal, LOCAL_SUPERUSER_URL } from '../scripts/local-bootstrap.ts';

assertLocal(LOCAL_SUPERUSER_URL);
const su = postgres(LOCAL_SUPERUSER_URL, { max: 1, onnotice: () => {} });
afterAll(async () => { await su.end(); });
class Done extends Error {}
/** Insert one question (rolled back): 'ok', or the name of the constraint that refused it. */
const tryInsert = async (id: string, bank: string, subject: string) => {
  let out = 'ok';
  await su.begin(async (tx) => {
    const [ch] = await tx`select t.chapter_id, t.topic_id from cms.cms_topics t limit 1`;
    await tx.savepoint(async (sp) => {
      await sp`insert into cms.cms_questions (question_id, bank, subject, file_key, chapter_id, topic_id, class, current_version)
               values (${id}, ${bank}, ${subject}, ${bank === 'gold' ? null : 'GC01-9001'}, ${ch!.chapter_id}, ${ch!.topic_id}, 1, 1)`;
    }).catch((e: { constraint_name?: string; message: string }) => { out = e.constraint_name ?? e.message; });
    throw new Done();
  }).catch((e) => { if (!(e instanceof Done)) throw e; });
  return out;
};
/** The highest free ID of a pattern (prefix + NNN), so the test never meets a question already in the database. */
const free = async (prefix: string) => {
  const used = new Set((await su`select question_id from cms.cms_questions where question_id like ${prefix + '%'}`).map((r) => r.question_id as string));
  for (let n = 999; n >= 1; n--) { const id = `${prefix}${String(n).padStart(3, '0')}`; if (!used.has(id)) return id; }
  throw new Error(`no free ${prefix}NNN`);
};
const CHECK = 'cms_questions_check';
describe('gold question IDs (0060)', () => {
  it('GE<class>-NNN for English gold; not for Math or Science gold, not for production', async () => {
    const ge1 = await free('GE1-'), ge6 = await free('GE6-');
    expect(await tryInsert(ge1, 'gold', 'grammar')).toBe('ok');
    expect(await tryInsert(ge6, 'gold', 'grammar')).toBe('ok');
    // refusals must come from the ID rule (the CHECK), never from a clash with an existing question
    expect(await tryInsert(await free('GE7-'), 'gold', 'grammar')).toBe(CHECK);
    expect(await tryInsert(ge1, 'gold', 'math')).toBe(CHECK);
    expect(await tryInsert(ge1, 'gold', 'science')).toBe(CHECK);
    expect(await tryInsert(ge1, 'production', 'grammar')).toBe(CHECK);
    // the existing patterns still work
    expect(await tryInsert(await free('G1-'), 'gold', 'math')).toBe('ok');
    expect(await tryInsert(await free('GS1-'), 'gold', 'science')).toBe('ok');
  });
});
