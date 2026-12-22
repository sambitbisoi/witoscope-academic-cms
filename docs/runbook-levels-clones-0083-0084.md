# Runbook: class levels recalculated only for what changed (0083) and NCERT clone import (0084) on real

Branch `levels-perf-clone-import` (worktree `~/WitoScope/witoscope-cms-clones`). Written 22 Dec 2026. **Nothing in this file has been run on real.**
Every step was rehearsed on local copies of the 22 Dec real backup with 0082 and the Math back-fill applied (6.4k Math) and on a scaled-up copy (25,906 Math). Results are noted under each step.

## Summary

| Step | What happens | Writes real | Sambit's go |
|---|---|---|---|
| 1 | Other writers pause → lease → backup → real stands at 0082 → before-snapshot | no | — |
| 2 | Migrations 0083 + 0084 in one guarded call → db:verify → snapshot equals step 1 | schema + one full recalculation (no level changes expected) | **GO 1** |
| 3 | Push + PR, then **merge** (production deploy) → main checkout pulls and runs db:verify → lease released | merge = deploy | **GO 2** push · **GO 3** merge |
| 4 | Per clone chapter: reserve keys → build files → originality → validate → import → db:verify | new Math draft questions, copied mappings | **GO 4** keys · **GO 5** import (per batch) |
| 5 | Figures of imported clones to R2 | R2 `figures/` | **GO 6** (separate) |

- **Why steps 2 and 3 share one window.** Old `main`'s db:verify fails on a 0083 database: it expects `cms_levels_touch_concepts`, which 0083 drops (checked locally: "✗ origin and class-level functions (0082)"). The Science session's db:verify in the main checkout fails until the merge is pulled, so Science resumes only after it has pulled.
- **Steps 1–3 don't need step 4.** 0083 alone is the perf fix; 0084 adds only an unused function, one empty column and a view filter that changes nothing while real has no clones. Step 4 can follow any day after.
- **Time (measured locally; allow 10–20× through the pooler):** migrations 0083 + 0084 about 3–5 s; db:verify 7–10 s; clone import 1.6–2.8 s per file at 6.4k Math, 4–5.4 s at 26k (the recalculation at commit is 30–140 ms of that). Lease for steps 1–3: **10–20 min** plus the backup.
- **Who does what.** This session (Claude, this worktree only): lease, backup, migrations, checks, push + PR, clone import. Science session (main checkout): pauses, pulls and runs db:verify after the merge. Sambit: each go, the merge, screen checks behind Access.

## Rules

- Nothing runs while another session holds the work lease. **WRITES REAL** steps change real; **GO** needs Sambit's explicit go.
- Keys never appear in the terminal; commands read them from the git-ignored env files in the main checkout.
- Run from the worktree, branch `levels-perf-clone-import`, clean tree.
- Book material stays on the Mac: clone files hold our own wording; the CMS gets citations only. `check:originality` runs on the Mac before every import.
- Never pipe a writing script into `head` or `tail`; redirect to a file.

```sh
cd ~/WitoScope/witoscope-cms-clones && git status --short && git log --oneline -2
E=/Users/sambitbisoi/WitoScope/witoscope-academic-cms          # env files (read only)
C=supabase_db_witoscope-academic-cms                           # local container: pg_dump / psql 17, as on real
W=~/WitoScope/CMS-updates/2026-12-22-levels-clones             # work folder (snap.sql, build-clone-files.py)
HOLDER="levels 0083/0084 (Claude)"; export CMS_LEASE_HOLDER="$HOLDER"
rsql() { local url; url=$(grep '^CMS_DATABASE_URL=' $E/.env.real.reader | cut -d= -f2-); docker exec -i $C psql "$url" -X -A "$@"; }
```

## 1. Pause, lease, backup, snapshot

1. Science (and any other writer) finishes its slice, releases the lease and pauses until step 3.
2. Lease:
   ```sh
   npx tsx --env-file=$E/.env.real scripts/lease.ts status      # "free"; held → STOP
   npx tsx --env-file=$E/.env.real scripts/lease.ts take --holder "$HOLDER" --minutes 40 --note "0083/0084 window"
   ```
3. Backup (as in the 0082 runbook; file `~/WitoScope/CMS-backups/real-cms-$(date +%F)-before-0083.dump`, chmod 400). No backup → no write.
4. Real stands at 0082, with no clones yet:
   ```sh
   rsql -t -c "select max(file_name) from cms.cms_schema_migrations"                       # 0082_origin_lineage_class_levels.sql
   rsql -t -c "select count(*) from cms.cms_questions where parent_question_id is not null" # expected 0 (Generate similar clones would show here)
   ```
   A non-zero count is fine, but then step 2 removes those clones from the class levels: note the number and expect the levels to change (see step 2).
5. Before-snapshot (levels md5 is computed over the 0082 columns, so it compares across the migration):
   ```sh
   rsql -t -c "select 'levels ' || md5(string_agg(concat_ws('|', key, class, calc_value, n_dav, n_ncert, n_low, via_concept, in_scope, manual_value), ',' order by key, class)) from cms.cms_micro_class_levels" \
           -c "select 'core ' || string_agg(n::text, '/' order by class) from (select class, count(*) filter (where coalesce(manual_value, calc_value) = 'core') n from cms.cms_micro_class_levels where in_scope group by class) z" \
     > $W/real-before-0083.txt; cat $W/real-before-0083.txt
   ```

## 2. Migrations 0083 + 0084 — WRITES REAL, GO 1

One guarded call applies both, in order:
```sh
npx tsx --env-file=$E/.env.real scripts/migrate-guarded.ts --allow cms_levels_contrib,cms_levels_dirty,cms_levels_state \
  --exclude cms_question_mappings.copied_from
npx tsx --env-file=$E/.env.real scripts/db-verify.ts
```
(Rehearsed with exactly this allow list: fingerprint `unchanged`. The full recalculation at the end of each migration writes the same level values, so `cms_micro_class_levels` is not in the list.)

**What 0083 adds:** tables `cms_levels_contrib` (links collapsed per question, micro-concept, class) and `cms_levels_dirty` (what changed in this transaction), both admin-only with RLS; 14 owner-only internal functions; statement triggers that mark only the changed questions or micro-concepts; the commit trigger recalculates only those (full above 2,000 questions or 500 keys); nested loops off for the two contribution builders only; drops `cms_levels_touch_concepts` and the mapping-run trigger. Ends with one full recalculation.
**What 0084 adds:** column `cms_question_mappings.copied_from` (empty), function `cms_clone_import` (owner only), view `cms_micro_level_links` now leaves out clones, the question trigger also watches `parent_question_id`. Ends with one full recalculation.

**Expected:**
1. `applied 0083_levels_incremental.sql`, `applied 0084_clone_import.sql`, fingerprint `unchanged`, exit 0. Exit 3 → STOP, see Rollback.
2. db:verify all pass, with the new lines:
   - `class levels (0083)`: 14/14 functions; contributions ≈ 11,080 (22 Dec backup), 0 off; 0 dirty.
   - `clone import (0084)`: 0 copied mappings on 0 clones; 0 off; 0 clone contributions.
   - `class levels (0082)` unchanged: Core 304/369/565/732/950/901, 1,656 Core in no class, 4,328 micro-concepts, 464 possible duplicates (22 Dec values; a Math import since then may move them — compare with step 1.5, not with these).
3. Re-run the step 1.5 snapshot into `real-after-0084.txt`; `diff` must be empty (rehearsal: identical md5 on the 6.4k copy). If step 1.4 found clones, the difference is exactly their contributions leaving.

## 3. Push, PR, merge — GO 2 / GO 3

1. GO 2: `git push -u origin levels-perf-clone-import`, open the PR into `main` (two commits: 0083, 0084).
2. GO 3: Sambit merges; wait for the Pages production build.
3. Main checkout: `git pull` on `main`, `npm run db:verify` against real → all pass.
4. Release the lease: `npx tsx --env-file=$E/.env.real scripts/lease.ts release --holder "$HOLDER"` → `released`. Science resumes.
5. Screen check (Sambit): Micro-concepts → Class levels unchanged; set one cell by hand and back to Auto.

## 4. Import NCERT clones, one chapter at a time — WRITES REAL

Per chapter (first: Class 6 ch 6, `CMS-updates/2026-12-22-ncert-clones-c6-06/clones.json`, 239 clones of 86 parents → 5 files MC44-C4/C5/C6, MC45-C5/C6).

1. **Keys, GO 4.** Reserve one file-key block per chapter file prefix, count = clones in it (C6-06: MC44 86, MC45 153):
   ```sh
   npx tsx --env-file=$E/.env.real scripts/keys.ts reserve --kind file_key --prefix MC44 --count 86 --purpose "NCERT clones C6-06" --dry-run   # then without --dry-run
   ```
   Write the reserved keys into a `{temp_id: key}` JSON.
2. **Build the files** (Mac only):
   ```sh
   python3 $W/build-clone-files.py <clones.json> <out dir> --keys <keys.json>
   ```
   Each question carries `clone_of: MQxxxxxx`; the temp id goes in `author_notes`; image files keep their TMP names.
3. **Originality** (Mac only, required), one file per call: `for f in <out dir>/MC*.json; do npm run -s check:originality -- "$f"; done` (writes `*.originality.json` next to each file). Near-copy → drop or rewrite; small-number-only overlaps → override list for Sambit. Rehearsal C6-06: 0 near-copies, 37 close warnings, 202 clear.
4. **Validate** against real (reader): `npx tsx --env-file=$E/.env.real.reader scripts/import-chapter.ts validate <file>` for each file → OK. Expected warnings: "same text as …" for clones of a parent in the same chapter (as `report.md` of the clone run predicted). Errors on `clone_of` (parent missing, retired, not Math, not production, itself) → STOP.
5. **Import, GO 5** (take the lease first; one file per call, small units for the pooler):
   ```sh
   for f in <out dir>/MC*.json; do npx tsx --env-file=$E/.env.real scripts/import-chapter.ts import "$f" > "$f.import.txt" 2>&1; echo "$f exit $?"; done
   ```
   Each file: questions inserted as Needs review, then per clone `cms_clone_import`: parent + twin group + book citation, every parent mapping copied (same run, active flag and review status; flag `copied_from_parent`), live links copied with state re-derived (pending-group links stay staged), hand links copied, one audit row. Re-running a file changes nothing (rehearsed).
6. **db:verify** → all pass; `clone import (0084)`: N copied mappings on M clones, 0 off, 0 clone contributions. Step 1.5 snapshot → unchanged (clones are not book evidence).
7. Release the lease; close the key reservation `--status used`.

Rehearsal C6-06 on the 6.4k copy: imports 1.6–2.8 s per file; 239 clones, 86 twin groups, 478 mappings and 934 links copied (all staged, equal to the parents); levels, contributions and Core identical before and after; last recalculation `part`, 32 ms. Accepting a pending group afterwards resolved the clones' links together with the parents'.

## 5. Figures — GO 6 (separate)

Upload of the clones' figures to R2 `figures/` follows the image runbook; not part of this branch.

## Rollback (WRITES REAL, each step needs Sambit's go)

- **A clone import is wrong.** Retire the clones (catalogue rows are never deleted); their copied mappings then stop counting anywhere. Wrong parent: clear it with `cms_set_question_origin` by hand (audited), then re-import.
- **0083/0084 misbehave.** First choice: a forward-fix migration. Quick relief for slow commits: none needed — the full recalculation is still there (`select cms.cms_levels_recalc()`).
- **Take 0083/0084 off entirely.** No rollback script is written yet (it would re-create the 0082 functions and triggers). Ask before step 2 if one is wanted; until then the fallback is reverting the merge plus a forward migration, or restoring the step 1 backup with a separate plan.

## Rehearsal record

- Template `cms_lv_base` = 22 Dec real backup + 0082 + Math back-fill (main code) + real planner settings; `cms_lv6_*` = 6.4k Math; scale-up to 25,906 Math by `scale-up.sql` (4,500 DAV-shaped, 15,000 clone-shaped).
- 0083: 11,080 contributions at 6.4k, 45,834 at 26k; 0 levels changed. 400 random writes at 26k: all 16 checks equal the full calculation; commits 26–147 ms median. Stale-statistics replay: main 8.9 → 51.5 s per unit, 0083 0.10–0.20 s.
- 0084: 0 changes at 6.4k; at 26k the synthetic clones leave the levels (45,834 → 19,759 contributions).
- Tests: unit 715/715; DB tests levels-incremental 8/8, origin-lineage 10/10, clone-import 3/3; full DB suite on a 0084 copy: no new failures against 0082 (the remaining failures are environmental: local REST / `cms_current_uid`).
