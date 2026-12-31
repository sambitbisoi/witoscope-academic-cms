// npm run check:science-class — read-only: counts Science questions whose class differs from the class of their primary
// content row (current version). Expected 0 (0091 keeps them in line). Connects as cms_owner or cms_reader; exits 1 if any.
import { assertRole, connect } from './lib/db.ts';
import { scienceClassMismatches } from './lib/science-class.ts';

const sql = connect();
try {
  await assertRole(sql, ['cms_owner', 'cms_reader']);
  await sql`set default_transaction_read_only = on`;
  const { total, mismatches } = await scienceClassMismatches(sql);
  console.log(`Science questions: ${total} · class differs from the primary row's class: ${mismatches.length}`);
  for (const m of mismatches.slice(0, 20)) console.log(`  ${m.question_id}  class ${m.class}  primary ${m.row_id} (class ${m.row_class})`);
  if (mismatches.length > 20) console.log(`  … and ${mismatches.length - 20} more`);
  process.exitCode = mismatches.length ? 1 : 0;
} catch (e) {
  console.error(`check:science-class failed: ${(e as Error).message}`);
  process.exitCode = 1;
} finally {
  await sql.end();
}
