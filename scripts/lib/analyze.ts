// Refresh the planner statistics after a bulk write (Sambit 22 Dec 2026; perf/findings.md fix 4).
// On 22 Dec the statistics of the new origin column said "all empty" while the back-fill filled it, and the class-level
// recalculation picked nested loops (27–99 s per unit). ANALYZE after the first unit and at the end of a bulk write keeps the
// estimates current. Best effort: a failure is reported and never stops the script. Runs as cms_owner (the tables' owner).
import type postgres from 'postgres';

/** The tables a bulk Math write changes and the class-level recalculation reads. */
export const BULK_TABLES = ['cms_questions', 'cms_question_versions', 'cms_version_source_refs', 'cms_question_mappings', 'cms_question_mapping_links', 'cms_levels_contrib'];

export async function analyzeTables(sql: postgres.Sql, tables: string[] = BULK_TABLES, log: (s: string) => void = console.log): Promise<void> {
  const t0 = Date.now();
  const have = (await sql<{ t: string }[]>`select table_name as t from information_schema.tables where table_schema = 'cms' and table_name = any (${tables})`).map((r) => r.t);
  try {
    for (const t of have) await sql.unsafe(`analyze cms.${t}`);   // names come from the fixed list above, checked against the catalogue
    log(`  statistics refreshed (${have.join(', ')}) in ${Date.now() - t0} ms`);
  } catch (e) {
    log(`  warning: could not refresh statistics (${(e as Error).message}); autovacuum will do it later`);
  }
}
