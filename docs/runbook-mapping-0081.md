# Runbook: question → micro-concept mapping (0081) on real

Branch `mapping-0081` (worktree `~/WitoScope/witoscope-cms-mapping`). Written 20 Dec 2026. **Nothing in this file has been run on real.**
Every step was rehearsed on a local copy of the 20 Dec real backup (`real-cms-2026-12-20-before-c6u-import.dump`), with the results noted under each step.

## Rules for the whole run

- **Nothing runs while a Science import holds the work lease** (DL-021, one writer at a time). Step 1 checks it. If the lease is held, or a Science session is importing, stop and wait.
- Steps marked **WRITES REAL** change the real database. Steps marked **GO** need Sambit's explicit go. Every other step only reads.
- Merging `mapping-0081` into `main` deploys to production (DL-066). It is **not** part of this runbook and needs its own go. Order agreed on 20 Dec: migration on real → merge → loads. This runbook covers the migration, a preview of the branch, and the loads. Sambit decides when the merge happens.
- Keys stay out of the terminal. The commands read them from the git-ignored env files in the main checkout and never echo them.
- Run every command from the worktree, on branch `mapping-0081`, with a clean working tree.
- **Review flags (added 21 Dec, step 1 of 3):** 0081 also has `cms_mapping_review_flags`. The loader's `--review-flags` stores the cross-group re-map flags (178 questions); they show on the Mapping tab under "Cross-group re-map review" and never block or change a mapping. Step 2 rewrites this runbook for them.

```sh
cd ~/WitoScope/witoscope-cms-mapping && git status --short && git log --oneline -1   # clean, branch mapping-0081
E=/Users/sambitbisoi/WitoScope/witoscope-academic-cms                                # env files live in the main checkout
HOLDER="mapping 0081 (Claude)"
```

| # | Step | Writes real? | Go needed? |
|---|------|--------------|------------|
| 1 | Lease status, then take the lease | lease row only | GO (with 3) |
| 2 | Backup of schema `cms` | no (file on the Mac) | part of GO 3 |
| 3 | Migration 0081 (guarded) | **WRITES REAL** | **GO** |
| 4 | db:verify + post-migration checks | no | — |
| 5 | Push the branch for a Cloudflare preview | no DB write; publishes the branch | **GO** |
| 6 | Loader dry run, Claude (cms_reader) | no | — |
| 7 | Real load, Claude (active run) | **WRITES REAL** | **GO** |
| 8 | Gemini: dry run, then real load as an inactive run | **WRITES REAL** | **GO** |
| 9 | Release the lease, db:verify again | lease row only | — |

## 1. Check the lease, then take it

```sh
npx tsx --env-file=$E/.env.real scripts/lease.ts status
# must say "free" (or "free (the lease of … expired …)"). Held by a Science import → STOP.
npx tsx --env-file=$E/.env.real scripts/lease.ts take --holder "$HOLDER" --minutes 120 --note "0081 migration + mapping loads"
```

Rollback: `npx tsx --env-file=$E/.env.real scripts/lease.ts release --holder "$HOLDER"`.
Renew during a long session with `… lease.ts renew --holder "$HOLDER" --minutes 120`.

## 2. Backup (reads real; writes a file on the Mac)

`pg_dump` runs inside the local DB container (version 17.11, the same as real), as the 18 Dec `backup-real.sh` does.

```sh
out=~/WitoScope/CMS-backups/real-cms-$(date +%F)-before-0081.dump; [ -e "$out" ] && echo "exists: $out" || {
  url=$(grep '^CMS_DATABASE_URL=' $E/.env.real | cut -d= -f2-)
  docker exec supabase_db_witoscope-academic-cms pg_dump "$url" -Fc -n cms -f /tmp/backup.dump &&
  docker cp supabase_db_witoscope-academic-cms:/tmp/backup.dump "$out" && docker exec supabase_db_witoscope-academic-cms rm /tmp/backup.dump &&
  chmod 400 "$out" && ls -la "$out" && docker exec -i supabase_db_witoscope-academic-cms pg_restore -l < "$out" | grep -c "TABLE DATA"; unset url; }
```

Rollback: none needed; this step only reads real.

## 3. Migration 0081, WRITES REAL, GO

```sh
npx tsx --env-file=$E/.env.real scripts/migrate-guarded.ts \
  --allow cms_config,cms_mapping_runs,cms_mapping_proposals,cms_question_mappings,cms_question_mapping_links,cms_misconception_micro_matches,cms_mapping_review_flags \
  --exclude cms_discovery_runs.origin,cms_misconceptions.replaced_by_micro_id
```

- **Expected:** `applied 0081_question_mapping.sql`, a fingerprint line ending `unchanged`, and exit 0. Rehearsed exactly like this on the backup copy: exit 0, unchanged.
- **Exit 3 means stop:** the migration touched data it shouldn't have. Run the rollback below, then report.
- **What it changes:**
  - adds five empty tables, nine functions and seven views;
  - adds two columns: `cms_discovery_runs.origin` (default `'discovery'`) and `cms_misconceptions.replaced_by_micro_id` (empty);
  - adds one `cms_config` key, `mapping_max_secondary = 4`;
  - widens three CHECKs on `cms_reviews` and `cms_imports`;
  - adds two triggers: one on Discovery decisions (`cms_discovery_groups`), one on micro-concept retire (`cms_micro_concepts`).
- No existing row changes, apart from the default value in the new `origin` column.

**Rollback** (only while no mapping run is loaded):

```sh
url=$(grep '^CMS_DATABASE_URL=' $E/.env.real | cut -d= -f2-)
docker exec -i supabase_db_witoscope-academic-cms psql "$url" -X -f - < scripts/sql/rollback-0081.sql; unset url
```

- The script refuses while any run, misconception match or mapping discovery run is stored.
- It keeps the three wider CHECKs (a superset of what was allowed before) and every audit row.
- It removes the `cms_schema_migrations` row, so 0081 can be applied again later.
- Rehearsed: rollback, then 0081 applied again cleanly. After the rollback the schema matched the pre-0081 schema, apart from the three CHECKs.

Last resort: restore the step 2 backup. This also wipes everything written after it, Science imports included, so it needs Sambit's go.

## 4. db:verify and the post-migration checks (read only)

```sh
npx tsx --env-file=$E/.env.real scripts/db-verify.ts
```

Expected: the same results as before the migration, plus two 0081 lines:
- ✓ `mapping functions (0081) … (9 functions)`
- ✓ `question mappings (0081) … (0 mappings, 0 links …; model ids: no runs)`

Then go through the **check list right after the migration** at the end of this file.

## 5. Push the branch for a Cloudflare preview, GO (publishes the branch; no DB write)

```sh
git push -u origin mapping-0081
```

- Cloudflare Pages builds a preview deployment for the branch, behind Access. Its URL is under Pages → Deployments, branch `mapping-0081`. (Inferred from how Pages treats branch pushes; check the dashboard.)
- **The preview runs against the real database.** Accept, Edit, Needs another look and the Discovery accept buttons there write to real, just as in production. Before the loads (steps 7–8) the Mapping tab is empty and the Tree shows the same counts as production.
- Don't open or merge a PR here. The merge is a separate go (DL-066).

Rollback: `git push origin --delete mapping-0081`. This removes the branch, and Pages stops serving its preview.

## 6. Loader dry run, Claude (read only, as cms_reader)

```sh
npx tsx --env-file=$E/.env.real.reader scripts/mapping-load.ts --run claude --model-name claude-sonnet-5-5 \
  --report ~/WitoScope/CMS-updates/2026-12-20-mapping-0081/real-dry-claude.json
```

- **Expected**, from the rehearsal on the 20 Dec backup:
  - 5,931 question mappings, 340 of them low confidence (no links);
  - 10,195 links (rehearsal: 10,173 staged, 22 resolved, 0 to review);
  - 21 proposals, all into Discovery; 5,931 active;
  - 2 questions with a duplicate link dropped.
- The staged / resolved / review split moves with the Discovery decisions made on real since 20 Dec. Groups accepted since then resolve their links. Groups accepted as existing resolve "via existing". Any MCR that ends up twice in one mapping is merged at load and audited.
- **Stop when:** exit 2, any `question(s) not in the CMS`, or `stale version` / `text changed` counts much higher than expected. Report before loading.

## 7. Real load, Claude, WRITES REAL, GO (needs `--confirm-real` and the work lease)

```sh
CMS_LEASE_HOLDER="$HOLDER" npx tsx --env-file=$E/.env.real scripts/mapping-load.ts --run claude --write --confirm-real \
  --model-name claude-sonnet-5-5 --report ~/WitoScope/CMS-updates/2026-12-20-mapping-0081/real-write-claude.json
npx tsx --env-file=$E/.env.real scripts/db-verify.ts
```

- **How it writes:**
  - one transaction per batch group (G1…G32), each on a fresh connection (the real pooler drops long transactions);
  - each unit's counts are checked against the plan, and a difference rolls that unit back and stops (exit 3);
  - add-only, so a re-run writes nothing new; if it stopped part-way, run the same command again and it carries on.
- **Run record:** `cms_mapping_runs` stores `model_name = claude-sonnet-5-5` with `model_name_source = by_hand`.
- **Expected:** the numbers from step 6. Locally it took about 7 s; expect minutes on the pooler. db:verify ✓.

**Rollback** (GO; WRITES REAL):

```sh
url=$(grep '^CMS_DATABASE_URL=' $E/.env.real | cut -d= -f2-)
docker exec -i supabase_db_witoscope-academic-cms psql "$url" -X -v run=MAP-2026-12-20-claude -f - < scripts/sql/rollback-mapping-run.sql; unset url
```

- **What it removes:** the run, its mappings, links and proposals, and the proposals' still-pending Discovery groups and run.
- **What it keeps:** every audit row, plus the `cms_imports` rows (marked failed). It writes an audit row for the rollback itself.
- **When it refuses:** once any mapping of the run has been reviewed, or a proposal group decided. Those are Sambit's decisions and are undone by hand only.
- **Rehearsed:** both refusals, then the Gemini and Claude rollbacks.

## 8. Gemini as an inactive run, WRITES REAL, GO

```sh
npx tsx --env-file=$E/.env.real.reader scripts/mapping-load.ts --run gemini --inactive --model-name gemini-3.8-flash \
  --report ~/WitoScope/CMS-updates/2026-12-20-mapping-0081/real-dry-gemini.json
CMS_LEASE_HOLDER="$HOLDER" npx tsx --env-file=$E/.env.real scripts/mapping-load.ts --run gemini --inactive --write --confirm-real \
  --model-name gemini-3.8-flash --report ~/WitoScope/CMS-updates/2026-12-20-mapping-0081/real-write-gemini.json
npx tsx --env-file=$E/.env.real scripts/db-verify.ts
```

- **Expected** (rehearsal): 5,931 mappings, 0 low confidence, 10,941 links (10,925 staged, 16 resolved), 113 proposals, none into Discovery (inactive run), 0 active.
- **Rollback:** as in step 7, with `-v run=MAP-2026-12-20-gemini`.

## 9. Release the lease and verify once more

```sh
npx tsx --env-file=$E/.env.real scripts/lease.ts release --holder "$HOLDER"
npx tsx --env-file=$E/.env.real scripts/db-verify.ts    # after the data load as well (memory: db:verify after data load)
```

Then record the run in the data log: backup file, the two run labels, the counts and db:verify.

---

## Check list right after the migration (step 4)

The new trigger `cms_mapping_group_decided` runs on **every** Discovery accept, accept-as-existing and reject. Before any load there are no mapping links, so it finds nothing, writes nothing and must not change the result. The checks below confirm that on real. They use the production site, which still runs `main` (unchanged).

1. **db:verify** shows the same results as before, plus the two 0081 lines (step 4).
2. **Accepting a real Discovery group still works unchanged.** In Micro-concepts → Discovery, accept a pending group you meant to accept anyway:
   - the result dialog and the new MCR look the same as before;
   - the group shows *accepted*;
   - optionally, also accept-as-existing or reject one group you had decided on anyway.
3. **No mapping audit row was written.** Read-only check as cms_reader:
   ```sh
   url=$(grep '^CMS_DATABASE_URL=' $E/.env.real.reader | cut -d= -f2-)
   docker exec supabase_db_witoscope-academic-cms psql "$url" -X -Atc "select count(*) from cms.cms_reviews where target = 'mapping'"; unset url
   ```
   Expected: **0** (nothing is linked yet, so the trigger has nothing to audit).
4. **Existing screens still load** on the production site:
   - **Discovery:** the runs list and one group card. Runs show no mapping flag yet.
   - **Tree:** expand two concepts, open a micro-concept, then a question. Counts are unchanged.
   - **Review:** the queue loads and a question opens.
5. **Retire is unchanged.** Optional: if you meant to retire a micro-concept anyway, the result dialog is the same as before. The second trigger finds no links and writes nothing.
6. After step 5, on the preview:
   - the Mapping tab opens and shows no mappings;
   - the Tree counts match production;
   - the Discovery tab looks the same as production.

Anything different at items 2–4 means stop. Release the lease, report, and use the step 3 rollback (no run is loaded yet).
