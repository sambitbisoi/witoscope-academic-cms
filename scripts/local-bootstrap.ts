// npm run db:local:bootstrap — runs db/bootstrap/01-cms-owner.sql on the LOCAL
// dev database only (supabase start). The real project is bootstrapped by
// Sambit in the SQL editor.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import postgres from 'postgres';

// LOCAL_CMS_DB (default postgres): another database in THIS container, e.g. a private test copy, so a worktree can run its
// tests without changing the shared local database (passage model PR 1, 10 Dec 2026).
export const LOCAL_CMS_DB = process.env.LOCAL_CMS_DB ?? 'postgres';
export const LOCAL_SUPERUSER_URL = process.env.LOCAL_SUPERUSER_URL ?? `postgres://postgres:postgres@127.0.0.1:55422/${LOCAL_CMS_DB}`;
export const LOCAL_CMS_OWNER_PASSWORD = process.env.LOCAL_CMS_OWNER_PASSWORD ?? 'cms_owner_local';
/** cms_owner on THIS repo's local container. Tests use this, never CMS_DATABASE_URL. */
export const LOCAL_CMS_OWNER_URL = `postgres://cms_owner:${LOCAL_CMS_OWNER_PASSWORD}@127.0.0.1:55422/${LOCAL_CMS_DB}`;
// Q38 PR 2 (db/bootstrap/02-cms-roles.sql): the read-only role and the Route B write role, local passwords.
export const LOCAL_CMS_READER_URL = `postgres://cms_reader:cms_reader_local@127.0.0.1:55422/${LOCAL_CMS_DB}`;
export const LOCAL_CMS_GEN_WRITER_URL = `postgres://cms_gen_writer:cms_gen_writer_local@127.0.0.1:55422/${LOCAL_CMS_DB}`;

// The witoscope-app project runs its own local Supabase on the default ports
// (5432x). This project uses 5542x. Refuse any URL that is not served by THIS
// project's DB container, so we can never write into another project's database.
export const LOCAL_DB_CONTAINER = 'supabase_db_witoscope-academic-cms';

export function assertLocal(url: string) {
  const { hostname, port } = new URL(url);
  if (hostname !== '127.0.0.1' && hostname !== 'localhost') throw new Error(`Refusing: ${hostname} is not the local dev database.`);
  const ports = execFileSync('docker', ['ps', '--filter', `name=^${LOCAL_DB_CONTAINER}$`, '--format', '{{.Ports}}'], { encoding: 'utf8' });
  if (!ports.includes(`:${port}->5432/tcp`)) {
    throw new Error(`Refusing: port ${port} is not served by ${LOCAL_DB_CONTAINER}. Run \`supabase start\` in this repo.`);
  }
}

if (import.meta.filename === process.argv[1]) {
  assertLocal(LOCAL_SUPERUSER_URL);
  // max: 1 — the bootstrap file carries its own BEGIN/COMMIT.
  const sql = postgres(LOCAL_SUPERUSER_URL, { max: 1, onnotice: () => {} });
  try {
    const [exists] = await sql`select 1 from pg_roles where rolname = 'cms_owner'`;
    if (exists) {
      console.log('local bootstrap: cms_owner already exists, skipped. (Run `supabase db reset` to start clean.)');
    } else {
      const body = readFileSync(join(import.meta.dirname, '..', 'db', 'bootstrap', '01-cms-owner.sql'), 'utf8')
        .replace("password 'CHANGE_ME'", `password '${LOCAL_CMS_OWNER_PASSWORD}'`);
      await sql.unsafe(body);
      console.log('local bootstrap: done.');
    }
    const [roles] = await sql`select count(*)::int as n from pg_roles where rolname in ('cms_reader', 'cms_gen_writer')`;
    if (roles!.n === 2) console.log('local bootstrap: cms_reader and cms_gen_writer already exist, skipped.');
    else {
      const body2 = readFileSync(join(import.meta.dirname, '..', 'db', 'bootstrap', '02-cms-roles.sql'), 'utf8')
        .replace("password 'CHANGE_ME'", "password 'cms_reader_local'").replace("password 'CHANGE_ME'", "password 'cms_gen_writer_local'");
      await sql.unsafe(body2);
      console.log('local bootstrap: cms_reader and cms_gen_writer created (02-cms-roles.sql). Run `npm run db:migrate` for their grants (0051).');
    }
    const [check] = await sql`
      select not has_schema_privilege('cms_owner', 'auth', 'usage')         as owner_no_auth_usage,
             not has_schema_privilege('cms_owner', 'public', 'create')      as owner_no_public_create,
             has_schema_privilege('authenticated', 'cms', 'usage')          as authenticated_cms_usage,
             not has_schema_privilege('anon', 'cms', 'usage')               as anon_no_cms_usage`;
    if (Object.values(check!).some((v) => v !== true)) throw new Error('bootstrap verification failed: ' + JSON.stringify(check));
    console.log(check);
    console.log(`CMS_DATABASE_URL=postgres://cms_owner:${LOCAL_CMS_OWNER_PASSWORD}@127.0.0.1:55422/postgres`);
  } finally {
    await sql.end();
  }
}
