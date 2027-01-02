# Runbook: Review screen + display mapping (0092) on real

Branch `review-screen` (worktree `~/WitoScope/witoscope-cms-review-screen`). Written 2 Jan 2027. **Nothing in this file has been run on real.**
Rehearsed on local copies of the newest real backup (`real-cms-2026-12-31-before-english-l13.dump`, 99,474 questions). Results are noted under each step.

## Summary

| Step | What happens | Writes real | Sambit's go |
|---|---|---|---|
| 0 | Wait until the Math micro-concept clean-up session has finished and released the lease | — | you tell me it's done |
| 1 | Other writers pause → lease → backup → real stands at 0091 | the lease row only | **GO 1** |
| 2 | Migration 0092 (guarded) → db:verify | schema only: 2 empty tables, 2 views, 13 functions; no existing row or object changes | **GO 2** |
| 3 | **Merge** the PR (production deploy) → main checkout pulls → db:verify → lease released | merge = deploy | **GO 3** |
| 4 | Upload the three display mapping files in the new screen (Math, English, Science) | 2 new tables only, audited | **GO 4** (each file) |
| 5 | First use: browse a chapter, step with ← →, search | nothing (the screen only reads) | — |

- **Why steps 2 and 3 share one window.** `main`'s current db:verify fails on a 0092 database: its list of functions allowed to run as owner doesn't have the 11 new screen functions (checked locally: "✗ every cms function … cms_display_map_check, …"). Any session that runs db:verify from the main checkout sees that one failure until it has pulled the merge. So: migrate, merge, pull, in one sitting.
- **Why wait for the clean-up (step 0).** 0092 doesn't touch micro-concepts or question links, but the guarded migration fingerprints every cms table: a write by the clean-up session during the migration would show up as "CHANGED" and stop it. Also the display mapping files name micro-concept IDs; merged IDs become "retired" in the preview and are skipped, so the files should be re-made after the clean-up (step 4.1).
- **Merge order with other branches.** 0088 is already in main (#95) and on real. 0089 (`picture-run-all`, `0089_images_bank.sql`) is not in main and not on real; 0092 does not depend on it and it does not depend on 0092. `migrate.ts` applies any missing file in name order, so 0089 can still be applied after 0092. Never renumber or edit 0092 once it is on real (migrate refuses a changed file).
- **Time (local rehearsal):** opening a chapter 0.1–0.23 s in the database (median 96 ms over all 391 chapters), 0.15–0.45 s in the browser; guarded migration 25 s (most of it the before/after fingerprint); db:verify 3 s locally (allow 10–20× through the pooler). Saving a mapping: Math 7,030 rows 1.6 s check + 1.6 s save; English 0.4 + 0.4 s; Science 0.9 + 0.8 s. Lease for steps 1–3: about 15–20 min plus the backup and the Pages build.

## Rules

- Nothing runs while another session holds the work lease. **GO** needs Sambit's explicit go; a go for one step is not a go for the next.
- Keys never appear in the terminal; commands read them from the git-ignored env files in the main checkout.
- Run from the worktree, branch `review-screen`, clean tree.
- Never pipe a writing script into `head` or `tail`; redirect to a file.

```sh
cd ~/WitoScope/witoscope-cms-review-screen && git status --short && git log --oneline -1
E=/Users/sambitbisoi/WitoScope/witoscope-academic-cms          # env files (read only)
C=supabase_db_witoscope-academic-cms                           # local container: pg_dump / psql as on real
W=~/WitoScope/CMS-updates/2027-01-02-review-screen             # work folder (upload files, screens, reports)
HOLDER="review screen 0092 (Claude)"; export CMS_LEASE_HOLDER="$HOLDER"
rsql() { local url; url=$(grep '^CMS_DATABASE_URL=' $E/.env.real.reader | cut -d= -f2-); docker exec -i $C psql "$url" -X -A "$@"; }
wsql() { local url; url=$(grep '^CMS_DATABASE_URL=' $E/.env.real | cut -d= -f2-); docker exec -i $C psql "$url" -X -A -v ON_ERROR_STOP=1 "$@"; }   # cms_owner: rollback only
```

## 0. Wait for the clean-up

The Math micro-concept clean-up session (merging micro-concepts, re-linking questions) must have finished and released the lease. Sambit confirms. Read-only check:
```sh
rsql -t -c "select coalesce((select holder || ' until ' || expires_at from cms.cms_work_lease where expires_at > now()), 'no lease held')"
```

## 1. Pause, lease, backup — GO 1

1. Science and any other writer finish their slice and pause until step 3 is done.
2. Lease:
   ```sh
   npx tsx --env-file=$E/.env.real scripts/lease.ts status      # "free"; held → STOP
   npx tsx --env-file=$E/.env.real scripts/lease.ts take --holder "$HOLDER" --minutes 60 --note "0092 Review screen window"
   ```
3. Backup (no backup → no write):
   ```sh
   out=~/WitoScope/CMS-backups/real-cms-$(date +%F)-before-0092.dump; [ -e "$out" ] && echo "exists: $out" || {
     url=$(grep '^CMS_DATABASE_URL=' $E/.env.real | cut -d= -f2-)
     docker exec $C pg_dump "$url" -Fc -n cms -f /tmp/backup.dump && docker cp $C:/tmp/backup.dump "$out" &&
     docker exec $C rm /tmp/backup.dump && chmod 400 "$out" && shasum -a 256 "$out" > "$out.sha256" && ls -la "$out"; unset url; }
   ```
4. Real stands at 0091 with no 0092 objects (checked read-only on 2 Jan 2027: latest 0091, no lease, no `cms_display_map*` tables):
   ```sh
   rsql -t -c "select max(file_name) from cms.cms_schema_migrations"                                          # 0091_science_class_from_primary.sql, else STOP
   rsql -t -c "select count(*) from pg_tables where schemaname = 'cms' and tablename like 'cms_display_map%'"  # 0
   ```

## 2. Migration 0092 — GO 2

```sh
npx tsx --env-file=$E/.env.real scripts/migrate-guarded.ts --allow cms_display_map_uploads,cms_display_map_rows > $W/real-migrate-0092.txt 2>&1; cat $W/real-migrate-0092.txt
npx tsx --env-file=$E/.env.real scripts/db-verify.ts > $W/real-verify-0092.txt 2>&1; tail -5 $W/real-verify-0092.txt
```
The `--allow` list is needed: without it the two new (empty) tables count as a change and the script stops with exit 3 (seen in the rehearsal).

**Expected** (rehearsal on the 31 Dec copy):
1. `applied 0092_review_screen.sql`, `migrate: 1 applied.`, fingerprint `unchanged` apart from the two allowed new tables, exit 0. Exit 3 → STOP, see Rollback.
2. db:verify from this branch: all pass, with the new line
   `✓ Review screen (0092): … (11/11 screen, 2/2 helpers; current mappings: none; 0 subjects with two current; 0 uploads with a row count off)`.

**What 0092 adds** (schema `cms` only; check-migrations ok):
- tables `cms_display_map_uploads`, `cms_display_map_rows`: RLS on, admin only, like every cms table;
- views `cms_review_items`, `cms_review_primary` (security_invoker);
- 11 screen functions callable by the signed-in admin (each checks `cms_is_admin` first): chapter list, one chapter, the Achiever view of a chapter, Unplaced, item questions, question info, micro-concept info, search, mapping check / export / save. The Review screen only reads; it approves and rejects nothing;
- 2 inner helpers, owner only.
It changes no existing table, view, function or row.

## 3. Push, PR, merge — GO 3

1. The PR into `main` is already open (pushed 2 Jan 2027). Sambit merges; wait for the Pages production build.
2. Main checkout: `git pull` on `main`, `npm run db:verify` against real → all pass (the new 0092 line included).
3. Release the lease: `npx tsx --env-file=$E/.env.real scripts/lease.ts release --holder "$HOLDER"` → `released`. Other sessions resume (they pull first).
4. Screen check (Sambit, behind Access): menu **Review** opens; Class 5 · Math shows "No display mapping for Math yet. Upload one." and the drop-down has only Unplaced. **Review queue** (the old screen) still works.

## 4. Upload the display mapping — GO 4 (per subject)

1. Re-make the files after the clean-up (they name micro-concept IDs; IDs merged by the clean-up would be skipped):
   ```sh
   npm run display-map:convert     # writes only into $W/upload-files/ ; read converter-report.md
   ```
   Inputs (in `~/WitoScope/CMS-reports`, change with `--math` / `--english` / `--science`): Math `2026-12-26-thickness/WitoScope Math chapters and topics v2.xlsx` (tab "Topic micro-concepts"), English `english-bank-2026-12-24-Olympiad-review.xlsx` (tab "Display micro-concepts"), Science `science-content-map-2026-12-22.xlsx` (tab "Content rows"). The Science map misses 610 newer content rows (about 4,400 questions would sit under Unplaced): refresh it first, or accept that.
2. In the CMS: **Display mapping** → Math → choose `math-display-mapping.xlsx` → read the preview. Expected on the 31 Dec copy: 7,030 ready, 0 duplicates, 0 unknown, 0 retired, 247 items left out (2,149 questions → Unplaced). Duplicates block saving; unknown or retired IDs are skipped and listed.
3. **Save mapping…** → confirm. Repeat for English (4,108 ready; 3 items / 15 q left out) and Science (3,505 ready; 610 items / 4,438 q left out on the 22 Dec map).
4. Each save is one transaction and one audit row (`cms_reviews`, catalogue, edit_catalogue, before → after). Re-running db:verify shows `current mappings: grammar …, math …, science …`.
5. To undo a mapping: upload the previous file again (older uploads stay as history; nothing is deleted).

## 5. First use

Open **Review**, pick a class, subject and display chapter; step through the micro-concepts with ‹ › or the keyboard ← →; search a question ID from another class or subject and check that the screen switches class, subject and chapter with the question highlighted. Approvals stay on the existing screens (question page, Micro-concepts, Review queue).

## Rollback

- **Step 2 stopped with exit 3 / db:verify fails:** the migration ran in one transaction; if it was applied, take it off:
  ```sh
  wsql -f scripts/sql/rollback-0092.sql      # refuses if 0092 isn't applied; refuses while a mapping upload exists
  ```
  Rehearsed: guard (refused with 1 upload), forced with `-v drop_uploads=1` (removed; 95 → 93 tables), second run (refused: not applied), then 0092 applies again cleanly.
- **After step 3 (merged):** first revert the merge in `main` (deploy), then run the rollback. With uploads present: download each subject's mapping (Display mapping › Download current), then `wsql -v drop_uploads=1 -f scripts/sql/rollback-0092.sql`.
- The screen writes nothing but display mapping uploads, so the rollback leaves every question and micro-concept as it is.
- Last resort: restore schema `cms` from the step 1 backup (needs a separate go; it also removes anything written since).
