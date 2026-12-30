# Database tests on a copy of real (30 Dec 2026)

The database tests (`npm run test:db`, files `tests/*.db.test.ts`) run against this repo's local Supabase container. Each test
works in one rolled-back transaction, builds the rows it needs itself, and reads only its own rows (or compares with what the
database held before it started), so the suite passes on a fresh copy of real as well as on the shared dev database.

## Run on a fresh copy of real

```sh
npm run test:db:copy -- ~/WitoScope/CMS-backups/<backup>.dump cms_test_<name>   # local only; name must start with cms_test_
LOCAL_CMS_DB=cms_test_<name> npm run db:migrate                                  # the migrations newer than the backup
LOCAL_CMS_DB=cms_test_<name> npm run test:db
```

`test:db:copy` restores the backup (schema `cms`) and adds what real has outside `cms` that the tests rely on:
Supabase's `auth.uid()` / `role()` / `email()` / `jwt()` with USAGE for anon and authenticated, the database-wide default
"functions cms_owner creates are not executable by PUBLIC", and planner statistics (ANALYZE: a restore has none, and
without them plans and timings are nothing like real's). Drop the copy when done.

## Skipped on a copy

- `rls.db.test.ts`: the four REST checks. Local REST serves only the database `postgres`, so on a copy they would read
  another database. The SQL checks of the same rules run everywhere.
- `science.db.test.ts`: "the local Science import is in place": a snapshot of the dev database's own import.

## Known failures (30 Dec 2026), real faults left for Sambit

- `keys.db.test.ts` (2): every Math ID block 0–199 is reserved on real (MP numbers have 4 digits), so no new block can be
  reserved.
- `mapping.db.test.ts` "Tree counts…" (1): `cms_micro_concept_tree_stats` (0081) counts English `additional` links (0086) as
  secondary; `cms_micro_concept_stats` does not. 81 English micro-concepts, 123 links on real.
