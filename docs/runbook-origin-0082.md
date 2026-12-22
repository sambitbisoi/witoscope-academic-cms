# Runbook: question origin and lineage, same-shape key, Math class levels (0082) on real

Branch `origin-lineage-phase1` (worktree `~/WitoScope/witoscope-cms-origin`). Written 22 Dec 2026; scope narrowed to Math the same day. **Nothing in this file has been run on real.**
Every step was rehearsed on local copies of the 22 Dec real backup (`real-cms-2026-12-22-before-c6ba-import.dump`, real at 0081). The results are noted under each step.

## Scope: Math only (Sambit, 22 Dec 2026)

Science and English have no micro-concepts, so their origin, lineage and twin back-fill are deferred.

- **Real changes no Science or English question row.**
  - The origin back-fill fills Math only.
  - Every 0082 function skips or refuses a Science or English question.
  - Generate similar on Science and English saves exactly as before.
  - db:verify fails if any Science or English question has an origin field set.
- **New columns on `cms_questions` are optional.** Each is null or has a constant default (`'[]'` / `false`), so adding them doesn't rewrite the table. They stay empty on Science and English rows.
- **Twin groups** are now allowed on English (as before) and Math (for clones). Science still may not carry one; "extra" stays English only.
- **The English twins back-fill is not part of this window.** `twins:backfill` keeps its old default; its `--min-members` option and `scripts/sql/rollback-twins-backfill.sql` stay unused for the later English phase.

## Summary

The whole change fits into **one window** between two Science slices.

| Step | What happens | Writes real | Sambit's go |
|---|---|---|---|
| 1 | Science pauses → lease → backup | no | — |
| 2 | Migration 0082 → db:verify | schema + one first recalculation (new tables, Math shape keys) | **GO 1** |
| 3 | origin:backfill dry run (cms_reader) → real run | the new origin columns of **Math** questions only | **GO 2** |
| 4 | db:verify again | no | — |
| 5 | Push + PR, then **merge** (production deploy) → Science pulls and runs db:verify → lease released | merge = deploy | **GO 3** push · **GO 4** merge |

- **Why one window.** Old `main`'s db:verify fails on a 0082 database: its list of functions allowed to run as owner does not include the five 0082 owner-rights functions:
  - `cms_origin_fill_trg`
  - `cms_save_clone`
  - `cms_set_question_origin`
  - `cms_levels_recalc_trg`
  - `cms_set_class_level`

  This was checked on a local copy. Science's own db:verify in the main checkout fails until the merge is pulled. So the migration and the merge happen in the same window, and Science resumes only after it has pulled.
- **Time estimates.** These were measured locally and are not yet measured on real:
  - migration 6–10 s
  - db:verify 7–10 s
  - origin back-fill 1.6–2.7 s (7 units of up to 1,000 Math questions)
  - full class-level recalculation 0.15–0.3 s

  Real goes through the pooler, so allow 10–20×. The lease is then held for **15–25 min**, plus the backup (1–2 min) and the Pages build, which doesn't hold the lease.
- **Who does what.**
  - **This session** (Claude, this worktree only): lease, backup, migration, back-fill, checks, push + PR, rollbacks.
  - **Science session** (main checkout): pauses, then pulls and runs db:verify after the merge.
  - **Sambit**: each go, the merge, and the screen checks behind Access.

## Rules

- Nothing runs while a Science import holds the work lease. Steps marked **WRITES REAL** change real; **GO** needs Sambit's explicit go.
- Keys never appear in the terminal; the commands read them from the git-ignored env files in the main checkout.
- Run from the worktree, branch `origin-lineage-phase1`, with a clean tree.
- No book text anywhere: the back-fill copies only citations (publisher, source id, class, page) and our own ids.
- Never pipe a writing script into `head` or `tail`: it kills the script before it releases the lease. Redirect to a file instead.

```sh
cd ~/WitoScope/witoscope-cms-origin && git status --short && git log --oneline -1
E=/Users/sambitbisoi/WitoScope/witoscope-academic-cms          # env files (read only)
C=supabase_db_witoscope-academic-cms                           # local container: pg_dump / psql 17.11, as on real
HOLDER="origin 0082 (Claude)"
export CMS_LEASE_HOLDER="$HOLDER"                              # the back-fill runs under this lease instead of taking its own
rsql() { local url; url=$(grep '^CMS_DATABASE_URL=' $E/.env.real.reader | cut -d= -f2-); docker exec -i $C psql "$url" -X -A "$@"; }
```

## 1. Science pauses, lease, backup

1. The Science session finishes its slice, releases the lease and pauses until step 5.4.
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
5. Record the Science and English row counts, to compare after step 4:
   ```sh
   rsql -t -c "select subject, count(*) from cms.cms_questions where subject <> 'math' group by 1 order by 1"
   ```

## 2. Migration 0082 — WRITES REAL, GO 1

```sh
npx tsx --env-file=$E/.env.real scripts/migrate-guarded.ts --allow cms_micro_class_levels,cms_levels_state \
  --exclude cms_questions.origin,cms_questions.made_how,cms_questions.book_citations,cms_questions.book_class,cms_questions.book_page,cms_questions.parent_question_id,cms_questions.parent_source_kind,cms_questions.parent_source_ref,cms_questions.origin_by_hand,cms_questions.shape_key
npx tsx --env-file=$E/.env.real scripts/db-verify.ts
```

**What the migration adds:**
- ten optional columns on `cms_questions`, empty on every row
- two tables, `cms_micro_class_levels` and `cms_levels_state`
- views
- 13 functions; only three are callable from the screens, and those only by the admin
- statement triggers that mark the class levels for recalculation; they react only to Math rows and the micro-concept tables
- deferred triggers:
  - one recalculates the class levels once at commit
  - one fills the origin of a new **Math** question; for any other subject it does nothing

It also:
- replaces the English-only twin CHECK with `cms_questions_twins_english_math` (twin group: English or Math; extra: English only)
- widens the `cms_reviews` action / target CHECKs
- runs a first recalculation, which writes the two new tables and the shape keys of live Math production questions

**What it doesn't change:** no existing row in any existing column. The guarded migration fingerprints every cms table except the new columns.

**Expected:**
- `applied 0082_origin_lineage_class_levels.sql`, fingerprint `unchanged`, exit 0. Exit 3 → STOP, see Rollback.
- db:verify: everything as before, plus three 0082 lines:
  - ✓ `origin and class-level functions (0082): none for PUBLIC, anon, cms_reader or cms_gen_writer … (13 functions)`
  - ✓ `question origin (0082): … Math only: no origin field on a Science / English question …`
  - ✓ `class levels (0082) … 4328 micro-concepts; 0 missing, 0 extra, 0 differ … Core by class 0/0/0/0/0/0, 4328 Core in no class … 464 possible duplicates; shape keys 6013 (3953 distinct)`

**Core is 0 everywhere until step 3:** a link counts only for NCERT / DAV questions, and origin is still empty.

## 3. Origin back-fill (Math only) — WRITES REAL, GO 2

1. Dry run. It reads only, so it works as cms_reader:
   ```sh
   npx tsx --env-file=$E/.env.real.reader scripts/origin-backfill.ts --dry-run
   ```
   Expected (rehearsal on the 22 Dec backup):
   ```
     math     gold       live     own      unknown           78
     math     production live     dav      ai_generated    1369
     math     production live     ncert    ai_clone        4463
     math     production live     ncert    ai_generated     496
     Math empty now: 6406 · would get a page: 6328 · with a book item 6328 · set by hand 0 · clones 0
     Science + English: 21487 questions, 0 with any origin field set (must be 0; they are not touched)
   ```
   - 6,406 = 6,328 production + 78 gold.
   - Math has had no import since the backup, so **every Math line must match**. Any difference → STOP.
   - The Science + English total will be higher on real by the Science slices imported since the backup; it must equal the step 1.5 counts.
   - **"0 with any origin field set" must be 0.**
2. Write:
   ```sh
   npx tsx --env-file=$E/.env.real scripts/origin-backfill.ts --confirm-real > ~/WitoScope/CMS-updates/origin-backfill-real.txt 2>&1; echo exit $?
   ```
   - It runs seven units (1,000 × 6 and 406), one connection each.
   - It is idempotent. Rehearsed: a run killed after its first unit, then run again, filled the other 3,406 and reached the same end state.
   - It stops with an error if any Science or English question has an origin field set.
   - It ends with `cms_config.origin_backfill` and one audit row. Report: `.local-import/`.
   - If the pooler drops a unit: end any orphan idle-in-transaction session of mine (by pid), then run the same command again.

## 4. db:verify again

```sh
npx tsx --env-file=$E/.env.real scripts/db-verify.ts
rsql -t -c "select subject, count(*) from cms.cms_questions where subject <> 'math' group by 1 order by 1"   # = step 1.5
```

**Expected:** all pass. The class-levels line should read:
- `Core by class 304/369/565/732/950/901, 1656 Core in no class; 0 set by hand (0 differ); 464 possible duplicates; shape keys 6013 (3953 distinct)`

Also check:
- ✓ `question origin …`: 0 Math without origin, 0 Science / English with origin fields.
- The only ✗ allowed is one that was already ✗ in Science's last db:verify.

## 5. Push, merge, Science resumes

1. **GO 3:** `git push -u origin origin-lineage-phase1`, then open the PR. Text: plan doc, this runbook, the screenshots in `~/WitoScope/CMS-updates/2026-12-22-origin-phase1/screens` (described, not attached).
2. **GO 4:** Sambit merges on GitHub; Pages builds production. Wait for Success.
3. The Science session runs `git pull --ff-only` and db:verify in its own checkout. Expected: all pass. Before the pull it would fail on the definer list.
4. Release the lease:
   ```sh
   npx tsx --env-file=$E/.env.real scripts/lease.ts release --holder "$HOLDER"
   ```
   Science resumes. Its next slice imports as before: new Science questions get no origin fields. This was rehearsed with the C6BA pack.
5. Screen checks (Sambit, production):
   - Micro-concepts → **Class levels**: 4,328 micro-concepts in 44 pages; Core per class as above.
   - Set one cell by hand, then set it back to **Auto** (two audit rows).
   - **Show** on a row lists DAV / NCERT question ids by class.
   - Optional: Generate similar on one Math question makes a clone that shows its parent and joins its twin group. On a Science or English question it saves exactly as before.

## Rollback (WRITES REAL, each step needs Sambit's go)

Pick the smallest step that fixes the problem.

**A. The Math origin values are wrong.** Fix the rule in a follow-up migration, then:
```sh
npx tsx --env-file=$E/.env.real scripts/origin-backfill.ts --refresh --dry-run   # then --refresh --confirm-real
```
It re-derives every Math question not set by hand and not a clone, with each change audited.

**B. Take 0082 off entirely.**
1. If merged: Sambit reverts the merge PR on GitHub and waits for the Pages build. Production then runs old `main` again, which doesn't call the 0082 functions.
   - A quick fallback is a Pages rollback to the previous deployment, but the revert has to follow, because the next build from `main` would bring 0082 back.
2. Drop 0082:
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
3. db:verify with old `main` (the main checkout, after the revert is pulled). Expected: all pass.
4. Last resort: restore the step 1 backup. That needs a separate plan, because it would undo any Science import since.

## Rehearsal record (local copies of the 22 Dec 09:55 backup, Math-only build)

- **Template.** `cms_origin_base` = pg_restore of the backup, plus an empty `auth` schema (the local container lacks it; real has it).
- **`rehearse-math.sh <db>`** (in `~/WitoScope/CMS-updates/2026-12-22-origin-phase1/`) runs, in order:
  - row hashes
  - steps 2–4
  - row hashes again
  - the Science C6BA pack: gen-import dry run, then a local write
  - db:verify

  Output: `rehearsal-math-<db>/`. Run on `cms_origin_m1`, 22 Dec 11:00, 53 s end to end.
- **Row hashes:** all 162 lines identical before and after the migration and back-fill. That covers every pre-0082 table, each split into Science, English and Math parts, for example:
  - `cms_questions` science 10,056 and grammar 11,431
  - `cms_question_versions` with the same counts
  - every version child table
  - English audit rows (676)

  Left out: the new columns, audit rows written in the window, `cms_config.origin_backfill`, the 0082 migration row and the lease.
- **Science import on 0082:**
  - The C6BA dry run gave 59 imported and 5 dropped, the same as on the pre-0082 copy; only the run and import sequence numbers differed.
  - The local write gave 59 new Science questions, 0 with an origin field, 0 twin groups, and no class-level recalculation.
  - db:verify passed after it.
- **English import on 0082:** the L45-C6 pack dry run gave 220 unchanged, the same as on the pre-0082 copy.
- **DB test suite** on a fresh Math-only copy (`cms_origin_m2`): 330 pass / 63 fail.
  - The 63 failures are exactly the same tests that fail on the pre-0082 copy; none is new.
  - The Science / English ones among them expect the original local seed (2,407 Science rows, 134 questions, concept numbers C01/C03, audit labels), not real-shaped data.
  - Passing on 0082: the Science files (science, science-edit, science-review), the English files (english, english-pack, english-concepts-edit, grammar-concepts), the passage files and the 10 origin / class-level tests.
- **Function rights:** `function-rights.txt`.
  - None of the 13 functions is executable by PUBLIC, anon, cms_reader or cms_gen_writer.
  - Real call attempts: anon gets "permission denied for schema cms"; the other two get "permission denied for function".
- **Rollback rehearsal** (`cms_origin_rb2`):
  1. `rollback-0082.sql` left the schema equal to pre-0082 except the two widened review CHECKs.
  2. Old main's db:verify passed.
  3. Re-apply + back-fill + db:verify passed.
