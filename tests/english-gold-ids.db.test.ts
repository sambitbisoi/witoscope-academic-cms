// Q46 (0060): English gold IDs GE<class>-NNN are accepted for English gold only. Local database, rolled back.
import postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import { assertLocal, LOCAL_SUPERUSER_URL } from '../scripts/local-bootstrap.ts';

assertLocal(LOCAL_SUPERUSER_URL);
const su = postgres(LOCAL_SUPERUSER_URL, { max: 1, onnotice: () => {} });
afterAll(async () => { await su.end(); });
class Done extends Error {}
const tryInsert = async (id: string, bank: string, subject: string) => {
  let ok = false;
  await su.begin(async (tx) => {
    const [ch] = await tx`select t.chapter_id, t.topic_id from cms.cms_topics t limit 1`;
    await tx.savepoint(async (sp) => {
      await sp`insert into cms.cms_questions (question_id, bank, subject, file_key, chapter_id, topic_id, class, current_version)
               values (${id}, ${bank}, ${subject}, ${bank === 'gold' ? null : 'GC01-9001'}, ${ch!.chapter_id}, ${ch!.topic_id}, 1, 1)`;
      ok = true;
    }).catch(() => { ok = false; });
    throw new Done();
  }).catch((e) => { if (!(e instanceof Done)) throw e; });
  return ok;
};

describe('gold question IDs (0060)', () => {
  it('GE<class>-NNN for English gold; not for Math or Science gold, not for production', async () => {
    expect(await tryInsert('GE1-001', 'gold', 'grammar')).toBe(true);
    expect(await tryInsert('GE6-999', 'gold', 'grammar')).toBe(true);
    expect(await tryInsert('GE7-001', 'gold', 'grammar')).toBe(false);
    expect(await tryInsert('GE1-001', 'gold', 'math')).toBe(false);
    expect(await tryInsert('GE1-001', 'gold', 'science')).toBe(false);
    expect(await tryInsert('GE1-001', 'production', 'grammar')).toBe(false);
    // the existing patterns still work
    expect(await tryInsert('G1-099', 'gold', 'math')).toBe(true);
    expect(await tryInsert('GS1-099', 'gold', 'science')).toBe(true);
  });
});
