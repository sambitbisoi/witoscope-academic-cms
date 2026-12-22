# Runbook: question origin and lineage, same-shape key, Math class levels (0082) on real

Branch `origin-lineage-phase1` (worktree `~/WitoScope/witoscope-cms-origin`). Written 22 Dec 2026. **Nothing in this file has been run on real.**
Every step was rehearsed on local copies of the 22 Dec real backup (`real-cms-2026-12-22-before-c6ba-import.dump`, real at 0081). The results are noted under each step.

## Summary

The whole change fits into **one window** between two Science slices.

| Step | What happens | Writes real | Sambit's go |
|---|---|---|---|
| 1 | Science pauses → lease → backup | no | — |
| 2 | Migration 0082 → db:verify | schema + one first recalculation | **GO 1** |
| 3 | origin:backfill dry run (cms_reader) → real run | the origin columns of every question | **GO 2** |
| 4 | twins:backfill dry run → real run (`--min-members 2`) | English twin groups | **GO 3** |
| 5 | db:verify again | no | — |
| 6 | Push + PR, then **merge** (production deploy) → Science pulls and runs db:verify → lease released | merge = deploy | **GO 4** push · **GO 5** merge |

- **Why one window.** Old `main`'s db:verify fails on a 0082 database: its list of functions allowed to run as owner does not include the five 0082 definer functions (`cms_origin_fill_trg`, `cms_save_clone`, `cms_set_question_origin`, `cms_levels_recalc_trg`, `cms_set_class_level`). That was checked on a local copy. Science's own db:verify in the main checkout fails until the merge is pulled, so the migration and the merge happen in the same window, and Science resumes only after it has pulled.
- **Time estimates.** These were measured locally and are not yet measured on real:
  - migration 6–10 s
  - db:verify 7–10 s
  - origin back-fill 6–7 s (28 units of 1,000)
  - twins back-fill 2 s
  - full class-level recalculation 0.15–0.3 s

  Real goes through the pooler, so allow 10–20×. Then the lease is held for **20–30 min**, plus the backup (1–2 min) and the Pages build, which doesn't hold the lease.
- **Who does what.**
  - **This session** (Claude, this worktree only): lease, backup, migration, back-fills, checks, push + PR, rollbacks.
  - **Science session** (main checkout): pauses, then pulls and runs db:verify after the merge.
  - **Sambit**: each go, the merge, and the screen checks behind Access.

## Rules

- Nothing runs while a Science import holds the work lease. Steps marked **WRITES REAL** change real; **GO** needs Sambit's explicit go.
- Keys never appear in the terminal; the commands read them from the git-ignored env files in the main checkout.
- Run from the worktree, branch `origin-lineage-phase1`, with a clean tree.
- No book text anywhere: the back-fill copies only citations (publisher, source id, class, page) and our own ids.

```sh
cd ~/WitoScope/witoscope-cms-origin && git status --short && git log --oneline -1
E=/Users/sambitbisoi/WitoScope/witoscope-academic-cms          # env files (read only)
C=supabase_db_witoscope-academic-cms                           # local container: pg_dump / psql 17.11, as on real
HOLDER="origin 0082 (Claude)"
export CMS_LEASE_HOLDER="$HOLDER"                              # the back-fill scripts run under this lease instead of taking their own
rsql() { local url; url=$(grep '^CMS_DATABASE_URL=' $E/.env.real.reader | cut -d= -f2-); docker exec -i $C psql "$url" -X -A "$@"; }
wsql() { local url; url=$(grep '^CMS_DATABASE_URL=' $E/.env.real | cut -d= -f2-); docker exec -i $C psql "$url" -X -A -v ON_ERROR_STOP=1 "$@"; }
```

## 1. Science pauses, lease, backup

1. The Science session finishes its slice, releases the lease and pauses until step 6.4.
2. Lease:
   ```sh
   npx tsx --env-file=$E/.env.real scripts/lease.ts status      # "free"; held → STOP
   npx tsx --env-file=$E/.env.real scripts/lease.ts take --holder "$HOLDER" --minutes 45 --note "0082 window"
   ```
3. Backup (about 20 MB):
   ```sh
   out=~/WitoScope/CMS-backups/real-cms-$(date +%F)-before-0082.dump; [ -e "$out" ] && echo "exists: $out" || {
     url=$(grep '^CMS_DATABASE_URL=' $E/.env.real | cut -d= -f2-)
     docker exec $C pg_dump "$url" -Fc -n cms -f /tmp/backup.dump && docker cp $C:/tmp/backup.dump "$out" &&
     docker exec $C rm /tmp/backup.dump && chmod 400 "$out" && ls -la "$out"; unset url; }
   ```
   No backup → no write.
4. Check that real stands at 0081:
   ```sh
   rsql -t -c "select max(file_name) from cms.cms_schema_migrations"   # 0081_question_mapping.sql; anything else → STOP
   ```
5. Write down the time, for the twins rollback: `T0=$(date -u +'%Y-%m-%d %H:%M+00')`.

## 2. Migration 0082 — WRITES REAL, GO 1

```sh
npx tsx --env-file=$E/.env.real scripts/migrate-guarded.ts --allow cms_micro_class_levels,cms_levels_state \
  --exclude cms_questions.origin,cms_questions.made_how,cms_questions.book_citations,cms_questions.book_class,cms_questions.book_page,cms_questions.parent_question_id,cms_questions.parent_source_kind,cms_questions.parent_source_ref,cms_questions.origin_by_hand,cms_questions.shape_key
npx tsx --env-file=$E/.env.real scripts/db-verify.ts
```

**What the migration adds:**
- ten empty columns on `cms_questions`
- two tables, `cms_micro_class_levels` and `cms_levels_state`
- views
- 13 functions; only three are callable from the screens
- statement triggers that mark the class levels for recalculation
- deferred triggers that recalculate once at commit and fill the origin of a new question

It also:
- replaces the English-only twin CHECK with an English-only **extra** CHECK
- widens the `cms_reviews` action / target CHECKs
- runs a first recalculation

**What it doesn't change:** no existing row, apart from that first recalculation (writes only the two new tables) and the shape keys.

**Expected:**
- `applied 0082_origin_lineage_class_levels.sql`, fingerprints `unchanged`, exit 0. Exit 3 → STOP, see Rollback.
- db:verify: everything as before, plus three 0082 lines:
  - ✓ `origin and class-level functions (0082) … (13 functions)`
  - ✓ `question origin …`
  - ✓ `class levels (0082) … 4328 micro-concepts; 0 missing, 0 extra, 0 differ … Core by class 0/0/0/0/0/0, 4328 Core in no class … 464 possible duplicates; shape keys 6013 (3953 distinct)`

**Core is 0 everywhere until step 3:** a link counts only for NCERT / DAV questions, and origin is still empty.

Rehearsal (22 Dec, fresh copy): exit 0, unchanged, all checks pass.

## 3. Origin back-fill — WRITES REAL, GO 2

1. Dry run. It reads only, so it works as cms_reader:
   ```sh
   npx tsx --env-file=$E/.env.real.reader scripts/origin-backfill.ts --dry-run
   ```
   Expected, from the rehearsal on the 22 Dec backup:
   - `empty now: 27893 · would get a page: 15219 · Science with one citation 8891, several 1165, no single class 62 · with a book item 6328 · set by hand 0 · clones 0`
   - **Real will be larger by the Science questions imported since the backup.** Only Science and English should differ.

   | Subject | origin / how made | Expected |
   |---|---|---|
   | Math | ncert / ai_clone | 4,463 |
   | Math | dav / ai_generated | 1,369 |
   | Math | ncert / ai_generated | 496 |
   | Math | gold: own / unknown | 78 |
   | Math | **total** | 6,406 = 6,328 production + 78 gold |
   | Science | ncert / ai_generated | 6,152 (+ new imports) |
   | Science | dav / ai_generated | 3,735 (+ new imports) |
   | Science | ncert / unknown | 134 |
   | Science | unknown / ai_generated (both books) | 35 |
   | English | own / ai_generated | 11,288 live + 95 retired |
   | English | gold | 48 |

   **Math totals that differ → STOP.** A Science difference that matches the slices imported since the backup is expected.
2. Write:
   ```sh
   npx tsx --env-file=$E/.env.real scripts/origin-backfill.ts --confirm-real
   ```
   It runs units of 1,000, one connection each, and is idempotent: a re-run after a drop fills only what is still empty. It ends with `cms_config.origin_backfill` and one audit row. Report: `.local-import/`.
   - If a unit is dropped by the pooler: end any orphan idle-in-transaction session of mine (by pid), then run the same command again.

Rehearsal: 27,893 filled in 6–7 s; units 0.1–0.8 s.

## 4. English twins back-fill — WRITES REAL, GO 3

```sh
npx tsx --env-file=$E/.env.real scripts/english-twins-backfill.ts --min-members 2 --dry-run
npx tsx --env-file=$E/.env.real scripts/english-twins-backfill.ts --min-members 2 --confirm-real
```

- **Expected for both:**
  - `4574 set · 564 unchanged · 0 skipped → 2506 twin groups · 5155 questions · 2372 extras`
  - `left alone (group would have fewer than 2 live members): 313`
  - 3 single-member groups stay as they were.
- **One transaction.** It took 2 s locally. If the pooler drops it, nothing was written; run it again.
- A different `set` count on the dry run → STOP and compare. English imports since the backup could explain it.

## 5. db:verify again

```sh
npx tsx --env-file=$E/.env.real scripts/db-verify.ts
```

**Expected:** all pass. The class-levels line should read:
- `Core by class 304/369/565/732/950/901, 1656 Core in no class; 0 set by hand (0 differ); 464 possible duplicates; shape keys 6013 (3953 distinct)`

Math is unchanged since the backup, so a difference here needs explaining before the merge.

Also check:
- ✓ `question origin …`: no empty origin, NCERT first, every clone matches its parent.
- The only ✗ allowed is one that was already ✗ in Science's last db:verify.

## 6. Push, merge, Science resumes

1. **GO 4:** `git push -u origin origin-lineage-phase1`, then open the PR. Text: plan doc, this runbook, the screenshots in `~/WitoScope/CMS-updates/2026-12-22-origin-phase1/screens` (described, not attached).
2. **GO 5:** Sambit merges on GitHub; Pages builds production. Wait for Success.
3. The Science session runs `git pull --ff-only` and db:verify in its own checkout. Expected: all pass. Before the pull it would fail on the definer list.
4. Release the lease:
   ```sh
   npx tsx --env-file=$E/.env.real scripts/lease.ts release --holder "$HOLDER"
   ```
   Science resumes.
5. Screen checks (Sambit, production):
   - Micro-concepts → **Class levels**: 4,328 micro-concepts in 44 pages; Core per class as above.
   - Set one cell by hand, then set it back to **Auto** (two audit rows).
   - **Show** on a row lists DAV / NCERT question ids by class.
   - Generate similar on one Math question makes a clone that shows its parent and joins its twin group. Optional.

## Rollback (WRITES REAL, each step needs Sambit's go)

Pick the smallest step that fixes the problem.

**A. Only the twins back-fill is wrong** (before or after the merge):
```sh
url=$(grep '^CMS_DATABASE_URL=' $E/.env.real | cut -d= -f2-)
docker exec -i $C psql "$url" -X -v since="'$T0'" -f - < scripts/sql/rollback-twins-backfill.sql; unset url
```
- It restores each question's earlier group through `cms_set_twins`, with audit.
- It leaves alone, and lists, any question changed again since.
- Rehearsed: reverted 4,574.

**B. The origin values are wrong.** Fix the rule in a follow-up migration, then:
```sh
npx tsx --env-file=$E/.env.real scripts/origin-backfill.ts --refresh --dry-run   # then --refresh --confirm-real
```
It re-derives every row not set by hand and not a clone.

**C. Take 0082 off entirely.**
1. If merged: Sambit reverts the merge PR on GitHub and waits for the Pages build. Production then runs old `main` again, which doesn't call the 0082 functions.
   - A quick fallback is a Pages rollback to the previous deployment, but the revert has to follow, because the next build from `main` would bring 0082 back.
2. Run A, the twins undo.
3. Drop 0082:
   ```sh
   url=$(grep '^CMS_DATABASE_URL=' $E/.env.real | cut -d= -f2-)
   docker exec -i $C psql "$url" -X -f - < scripts/sql/rollback-0082.sql; unset url
   ```
   - It **refuses** (changes nothing) if anything exists that only 0082 can hold:
     - a class level set by hand
     - an origin corrected by hand
     - a clone with a parent
     - a twin group on a non-English question
   - Those must be cleared by hand first, with Sambit's go.
   - It keeps the widened `cms_reviews` CHECKs and the audit rows.
4. db:verify with old `main` (the main checkout, after the revert is pulled). Expected: all pass.
   - Rehearsed on a local copy: the schema matched pre-0082 except the two widened CHECKs, and old main's db:verify passed.
   - Re-applying 0082 and the back-fills afterwards passed too.
5. Last resort: restore the step 1 backup (needs a separate plan; it would undo any Science import since).

## Rehearsal record (local copies of the 22 Dec 09:55 backup)

- Template `cms_origin_base` = pg_restore of the backup, plus an empty `auth` schema. The local container lacks it; real has it.
- `~/WitoScope/CMS-updates/2026-12-22-origin-phase1/rebuild-scratch.sh <db>` runs steps 2–5 exactly as above. Logs: `rehearsal-<db>.log`.
- Last full rehearsal, 22 Dec 10:47 on `cms_origin_t2`: 39 s end to end; every number above came from it.
- DB test suite on that copy: 329 pass / 63 fail, the same 63 as on the pre-0082 copy. They are seed-data expectations that real-shaped data breaks; none is new.
- The 9 new origin / class-level DB tests pass.
- Unit tests: 708 pass.
- Rollback rehearsal on `cms_origin_rb`: A then C.3, then old main's db:verify passes, then re-apply passes.
