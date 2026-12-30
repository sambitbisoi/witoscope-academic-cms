// npm run test:db:copy -- <backup.dump> <cms_test_name>
// Makes a LOCAL database for the database tests from a real backup (pg_dump -Fc -n cms, as the runbooks take them), in this
// repo's local Supabase container. Then: LOCAL_CMS_DB=<cms_test_name> npm run test:db
//
// A backup of schema cms has no `auth` schema, and the tests compare cms_current_uid() with Supabase's auth.uid() and run as
// `authenticated`. So the copy gets what Supabase itself provides there: schema auth with auth.uid() / role() / email() /
// jwt() exactly as Supabase defines them, and USAGE for anon and authenticated. It also gets real's database-wide default
// "functions cms_owner creates are not executable by PUBLIC", which a backup of schema cms leaves out. Local test copies only: the name must start
// with cms_test_, the container is the local one, and the database `postgres` (the shared dev database) is never touched.
// The REST tests in rls.db.test.ts need the database `postgres` (local REST serves only that one) and are skipped on a copy.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { basename } from 'node:path';

const CONTAINER = process.env.LOCAL_DB_CONTAINER ?? 'supabase_db_witoscope-academic-cms';
const [dump, db] = process.argv.slice(2);
if (!dump || !db) { console.error('usage: npm run test:db:copy -- <backup.dump> <cms_test_name>'); process.exit(1); }
if (!/^cms_test_[a-z0-9_]+$/.test(db)) { console.error(`refused: the database name must match cms_test_[a-z0-9_]+ (got "${db}")`); process.exit(1); }
if (!existsSync(dump)) { console.error(`no such file: ${dump}`); process.exit(1); }

const docker = (args: string[], input?: string) => execFileSync('docker', args, { input, stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'] }).toString();
const psql = (database: string, sql: string) => docker(['exec', '-i', CONTAINER, 'psql', '-U', 'postgres', '-d', database, '-v', 'ON_ERROR_STOP=1', '-qAt'], sql);

const AUTH = `
create schema auth;
create function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $$;
create function auth.role() returns text language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'))::text $$;
create function auth.email() returns text language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.email', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'email'))::text $$;
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim', true), ''), nullif(current_setting('request.jwt.claims', true), ''))::jsonb $$;
grant usage on schema auth to anon, authenticated;
-- real's database-wide default (not schema cms, so a cms backup leaves it out): functions cms_owner creates start closed
alter default privileges for role cms_owner revoke execute on functions from public;
`;

const tmp = `/tmp/${basename(db)}.dump`;
psql('postgres', `drop database if exists ${db}`);
psql('postgres', `create database ${db}`);
psql(db, AUTH);
docker(['cp', dump, `${CONTAINER}:${tmp}`]);
try {
  // the backup holds schema cms only (its objects, owners and grants); errors stop here
  docker(['exec', CONTAINER, 'pg_restore', '-U', 'postgres', '-d', db, '--exit-on-error', tmp]);
} finally {
  docker(['exec', CONTAINER, 'rm', '-f', tmp]);
}
// a restore has no planner statistics (real has them, autovacuum keeps them); without them plans and timings differ from real
for (const t of psql(db, `select tablename from pg_tables where schemaname = 'cms' order by 1`).trim().split('\n').filter(Boolean)) psql(db, `analyze cms.${t}`);
const [n, last] = psql(db, `select (select count(*) from cms.cms_questions), (select max(file_name) from cms.cms_schema_migrations)`).trim().split('|');
console.log(`${db}: ${n} questions, migrations up to ${last}. Next: apply the newer migrations (LOCAL_CMS_DB=${db} npm run db:migrate), then LOCAL_CMS_DB=${db} npm run test:db`);
