// Science class rule (Sambit, 29 Dec 2026; enforced by 0091): a Science question's class = the row_class of the primary
// content row of its current version (proposed or confirmed). class_override is separate and still wins for display.
// Read-only; used by `npm run check:science-class` and db:verify.
import type { Sql } from './db.ts';

export interface ScienceClassMismatch { question_id: string; class: number; row_id: string; row_class: number }

export async function scienceClassMismatches(sql: Sql): Promise<{ total: number; mismatches: ScienceClassMismatch[] }> {
  const [t] = await sql<{ n: number }[]>`select count(*)::int as n from cms.cms_questions where subject = 'science'`;
  const mismatches = await sql<ScienceClassMismatch[]>`
    select q.question_id, q.class, r.row_id, r.row_class
      from cms.cms_questions q
      join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version
      join cms.cms_question_content_rows l on l.version_id = v.version_id and l.rank = 'primary'
      join cms.cms_content_rows r on r.row_id = l.row_id
     where q.subject = 'science' and q.class <> r.row_class
     order by q.question_id`;
  return { total: t!.n, mismatches: [...mismatches] };
}
