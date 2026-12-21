# Runbook: question → micro-concept mapping (0081) on real

Branch `mapping-0081` (worktree `~/WitoScope/witoscope-cms-mapping`). Rewritten 21 Dec 2026 for short windows between Science slices. **Nothing in this file has been run on real.**
Every step was rehearsed on local copies of the 20 Dec real backup (`real-cms-2026-12-20-before-c6u-import.dump`); the results are noted under each step.

## Summary

The Science imports run for days, so there is no long idle period. The work fits into **three short windows**, each between two Science slices (a slice is about 25–30 min; the last ones started 14:48, 15:13, 15:41 and 16:13 on 20 Dec).

| Window | What happens | Writes real | Lease held (estimate) | Sambit's go |
|---|---|---|---|---|
| **1** | Backup → migration 0081 → db:verify → Discovery accept check (rolled back) → push + PR → **merge** → Science pulls and runs db:verify → lease released | schema 0081; merge = production deploy | **15–20 min**, plus 10 min of screen checks after the lease is released | **GO 1** migration · **GO 2** push + PR · **GO 3** merge |
| **2a** | Backup → Claude R2 run (active) with the 178 review flags → checks | mapping tables only | **12–18 min** | **GO 4** Claude load |
| **2b** | Backup → Gemini R2 run (inactive second opinion) → checks | mapping tables only | **10–15 min** | **GO 5** Gemini load |

- **Where the estimates come from.** Locally (rehearsal, 21 Dec): the guarded migration took 6.5 s, db:verify 7 s, each load about 6–7 s, the dry run under 1 s, the question-table hash 0.6 s. Real goes through the pooler over the network, so allow 10–20× that. The two loads are 32 units each, one connection per unit: **expect 2–6 min each on real (a guess; never measured on real)**. A real backup (about 20 MB) takes 1–2 min. The rest of the time is reading results and waiting for Sambit's go and merge click. The Pages production build takes a few minutes; it does not hold the lease.
- **Who does what.**
  - **Mapping session** (Claude, this worktree only): lease, backups, migration, checks, push + PR, loads, hashes, rollbacks.
  - **Science session** (the other Claude thread, in the main checkout `~/WitoScope/witoscope-academic-cms`): finishes a slice, releases the lease and pauses; after the merge it runs `git pull --ff-only` and db:verify in its own checkout; resumes when told. The mapping session never touches that checkout.
  - **Sambit:** gives each go, pauses and resumes Science, merges the PR on GitHub, does the screen checks behind Access, and rolls back the Pages deployment if a screen is broken.
- **Other points that need Sambit's go:** every rollback that writes real, restoring a backup, and any re-run after a stop.
- **No real-data preview before the merge** (Sambit, 21 Dec). The branch is pushed only in window 1, right before the merge. Pages may build a preview for it automatically; nobody opens it.

## Rules for every window

- **Nothing runs while a Science import holds the work lease** (DL-021, one writer at a time). Each window starts after the Science session has finished its import, released the lease and paused. If the lease is held, stop and wait.
- Steps marked **WRITES REAL** change the real database. Steps marked **GO** need Sambit's explicit go. Every other step only reads.
- Merging `mapping-0081` into `main` deploys to production (DL-066). It happens in window 1 only, on GO 3.
- Keys stay out of the terminal. The commands read them from the git-ignored env files in the main checkout and never echo them.
- Run every command from the worktree, on branch `mapping-0081`, with a clean working tree.
- **Do not click in the first minutes after a load** (see "Do not click yet" below).

```sh
cd ~/WitoScope/witoscope-cms-mapping && git status --short && git log --oneline -1   # clean, branch mapping-0081
E=/Users/sambitbisoi/WitoScope/witoscope-academic-cms                                # env files live in the main checkout (read only)
X=~/WitoScope/CMS-updates/2026-12-20-mapping-xgroup                                  # R2 loader files + xgroup-review-flags.json
R=~/WitoScope/CMS-updates/<window-1 date>-mapping-0081-real                           # set once in window 1, reused in 2a and 2b
C=supabase_db_witoscope-academic-cms                                                 # local container: pg_dump / psql 17.11, the same as real
HOLDER="mapping 0081 (Claude)"
rsql() { local url; url=$(grep '^CMS_DATABASE_URL=' $E/.env.real.reader | cut -d= -f2-); docker exec -i $C psql "$url" -X -A "$@"; }   # read only, cms_reader
wsql() { local url; url=$(grep '^CMS_DATABASE_URL=' $E/.env.real | cut -d= -f2-); docker exec -i $C psql "$url" -X -A -v ON_ERROR_STOP=1 "$@"; }   # cms_owner: rollbacks + the accept check only
```

Create `$R` once, in window 1: `[ -e "$R" ] && echo "exists: $R" || mkdir "$R"`.

### Shared steps (used in every window)

**Lease (S1).**
```sh
npx tsx --env-file=$E/.env.real scripts/lease.ts status        # must say "free" (or "free (the lease of … expired …)"); held → STOP
npx tsx --env-file=$E/.env.real scripts/lease.ts take --holder "$HOLDER" --minutes 45 --note "<window>"
# …
npx tsx --env-file=$E/.env.real scripts/lease.ts release --holder "$HOLDER"
```
Renew if a window runs long: `… lease.ts renew --holder "$HOLDER" --minutes 30`. The loader runs under this lease with `CMS_LEASE_HOLDER="$HOLDER"` and leaves it held.

**Backup (S2)** (reads real; writes a file on the Mac). `<name>` is `before-0081`, `before-mapping-claude` or `before-mapping-gemini`.
```sh
out=~/WitoScope/CMS-backups/real-cms-$(date +%F)-<name>.dump; [ -e "$out" ] && echo "exists: $out" || {
  url=$(grep '^CMS_DATABASE_URL=' $E/.env.real | cut -d= -f2-)
  docker exec $C pg_dump "$url" -Fc -n cms -f /tmp/backup.dump &&
  docker cp $C:/tmp/backup.dump "$out" && docker exec $C rm /tmp/backup.dump &&
  chmod 400 "$out" && ls -la "$out" && docker exec -i $C pg_restore -l < "$out" | grep -c "TABLE DATA"; unset url; }
```
Expected: a file of about 20 MB. No backup → no write step in that window.

**Database check (S3).**
```sh
npx tsx --env-file=$E/.env.real scripts/db-verify.ts           # from this worktree
```

**Science's check (S4)**, run by the Science session in its own checkout (never by the mapping session):
```sh
cd ~/WitoScope/witoscope-academic-cms && git log --oneline -1 && npx tsx --env-file=.env.real scripts/db-verify.ts
```

---

## Window 1: migration 0081 and the merge

### 1.1 Before the window (no real access)

- The worktree is clean, on the commit Sambit has accepted. Unit tests, the mapping DB tests and the full DB suite have been run locally (latest: 698 unit tests pass; the DB suite has the same 51 failures as before 0081).
- `origin/main` is still the branch's base: `git ls-remote origin refs/heads/main` must print `2636dca…`. If main has moved, stop: rebase, re-test and re-rehearse first.
- The PR text is ready (title + description), so window 1 does not wait for writing.

### 1.2 Science pauses (Science session; Sambit tells it)

The Science session finishes its current import, takes its own backup as usual, releases the lease and pauses. **It does not start another slice until step 1.10.**

### 1.3 Lease and backup (S1, S2 with `before-0081`)

Then confirm real stands at 0080, so 0081 is the only migration that will apply:
```sh
rsql -t -c "select max(file_name) from cms.cms_schema_migrations"     # expected 0080_images_geometric.sql; anything else → STOP
```

### 1.4 Migration 0081, WRITES REAL, GO 1

```sh
npx tsx --env-file=$E/.env.real scripts/migrate-guarded.ts \
  --allow cms_config,cms_mapping_runs,cms_mapping_proposals,cms_question_mappings,cms_question_mapping_links,cms_misconception_micro_matches,cms_mapping_review_flags \
  --exclude cms_discovery_runs.origin,cms_misconceptions.replaced_by_micro_id
```

- **Expected:** `applied 0081_question_mapping.sql`, a fingerprint line ending `unchanged`, and exit 0. Rehearsed exactly like this on a fresh copy of the backup on 21 Dec: exit 0, unchanged, 6.5 s.
- **What it changes:**
  - adds **six** empty tables: `cms_mapping_runs`, `cms_mapping_proposals`, `cms_question_mappings`, `cms_question_mapping_links`, `cms_misconception_micro_matches`, `cms_mapping_review_flags`;
  - adds **eleven** functions: four screen actions (`cms_mapping_set_active`, `cms_mapping_decide`, `cms_mapping_edit`, `cms_mapping_flag_keep`), the loader (`cms_mapping_load_batch`, cms_owner only) and six internal ones;
  - adds **seven** views;
  - adds two columns: `cms_discovery_runs.origin` (default `'discovery'`) and `cms_misconceptions.replaced_by_micro_id` (empty);
  - adds one `cms_config` key, `mapping_max_secondary = 4`;
  - widens three CHECKs on `cms_reviews` and `cms_imports`;
  - adds two triggers: one on Discovery decisions (`cms_discovery_groups`), one on micro-concept retire (`cms_micro_concepts`).
- No existing row changes, apart from the default value in the new `origin` column.
- **Exit 3 means stop:** the migration touched data it should not have. Go to "If something fails in window 1".

### 1.5 db:verify (S3)

Expected: the same results as before the migration, plus two 0081 lines:
- ✓ `mapping functions (0081): … (11 functions)`
- ✓ `question mappings (0081): … (0 mappings, 0 links (0 staged, 0 resolved [0 via existing], 0 review), 0 flagged; bad: 0 …; model ids: no runs; review flags 0 …)`

The only ✗ allowed is one that was already ✗ in Science's last db:verify before the window; compare the two lists.

### 1.6 Discovery accept check, rolled back (writes real inside one transaction, then ROLLBACK)

The new trigger `cms_mapping_group_decided` runs on **every** future Discovery accept, accept-as-existing and reject. This check runs a real accept on real, as the admin, inside one transaction, looks at the result, and rolls it all back. Nothing stays:
- MCR numbers come from the table (highest MCR + reservations), not a sequence. A rolled-back accept takes no MCR number: the next real accept gets the same one. That is not reuse, because nothing was ever committed.
- The only trace is a gap in internal row counters (for example the audit-row id). No ID that anyone sees is affected.
- If the accept raises an error (for example "already has a base skill"), psql stops, the open transaction is dropped, and nothing changed. Pick another group (add `and g.group_pk <> <that group>`) and run it again.

```sh
wsql -t <<'SQL'
begin;
select set_config('request.jwt.claims', json_build_object('sub', (select value #>> '{}' from cms.cms_config where key = 'admin_user_id'))::text, true) is not null as admin_claims_set;
select g.group_pk as gid, g.group_id, g.concept_id, g.chosen ->> 'type' as type,
       (select count(*) from cms.cms_question_mapping_links l where l.group_pk = g.group_pk) as links_before
  from cms.cms_discovery_groups g
 where g.kind = 'micro_concept' and g.status = 'pending' and coalesce(g.chosen ->> 'type', '') <> 'base_skill'
 order by (select count(*) from cms.cms_question_mapping_links l where l.group_pk = g.group_pk) desc, g.group_pk
 limit 1 \gset
\echo picked group :gid (:group_id, :concept_id, :type), mapping links before: :links_before
select count(*) as mapping_audit_before from cms.cms_reviews where target = 'mapping' \gset
select cms.cms_accept_discovery_group(:gid, null) as accept_result;
select status, result_micro_id from cms.cms_discovery_groups where group_pk = :gid;
select (select count(*) from cms.cms_micro_concepts m join cms.cms_discovery_groups g on g.result_micro_id = m.micro_id where g.group_pk = :gid) as new_mcr_rows,
       (select count(*) from cms.cms_reviews where target = 'mapping') - :mapping_audit_before as mapping_audit_rows_added,
       (select count(*) filter (where l.state = 'resolved') || ' resolved / ' || count(*) from cms.cms_question_mapping_links l where l.group_pk = :gid) as links_after;
rollback;
select status, result_micro_id is null as no_mcr from cms.cms_discovery_groups where group_pk = :gid;
SQL
```

- **Expected in window 1** (rehearsed on the backup + 0081, 21 Dec):
  - `{"status": "accepted", "micro_id": "MCR-…", …}`;
  - `accepted|MCR-…`;
  - `1|0|0 resolved / 0`: one new MCR row, **0 mapping audit rows**, no links (nothing is loaded yet);
  - `ROLLBACK`, then `pending|t`: the group is pending again, with no MCR.
- **Anything else is a stop.** Go to "If something fails in window 1".
- The same check after the Claude load (step 2a.8) shows the trigger at work. Rehearsed: a group with 33 staged links resolved all 33 and wrote 1 mapping audit row; after ROLLBACK it was pending again.

### 1.7 Push and open the PR, GO 2 (publishes the branch; no DB write)

```sh
git push -u origin mapping-0081
gh pr create --base main --head mapping-0081 --title "<title>" --body-file <prepared body file>
```

Pages may build a preview for the branch. It runs against the real database; **nobody opens it** (no real-data preview before the merge).

### 1.8 Merge, GO 3 (production deploy, DL-066; Sambit merges on GitHub)

Sambit merges the PR on GitHub (merge commit, as with #88). Then:

```sh
git ls-remote origin refs/heads/main      # the merge commit
```

Cloudflare Pages starts the production build from `main`. The lease does not wait for it; the screen checks (1.11) do.

### 1.9 Science pulls and checks (Science session, its own checkout)

```sh
cd ~/WitoScope/witoscope-academic-cms && git status --short && git pull --ff-only && git log --oneline -1   # the merge commit
npx tsx --env-file=.env.real scripts/db-verify.ts
```

- The merge adds no dependency (package.json gains only the `mapping:load` and `mapping:flags` scripts), so no `npm install` is needed.
- The untracked `docs/math-engine-*` files in that checkout don't conflict with anything in the merge.
- Expected: the same result as 1.5.

**Why this order matters.** db:verify fails when it finds a security-definer function it does not list. Once real has 0081, it holds four such functions that the old `main` does not list: `cms_mapping_set_active`, `cms_mapping_decide`, `cms_mapping_edit` and `cms_mapping_flag_keep`.
- Rehearsed 21 Dec: `main`'s db:verify (2636dca) on a copy with 0081 fails with `✗ every cms function: … only the listed functions run as owner (cms_mapping_set_active, cms_mapping_decide, cms_mapping_edit, cms_mapping_flag_keep)`.
- So, from the migration until the Science checkout has pulled the merge, **Science's own db:verify fails**. Science must not resume in between, and the merge has to happen in the same window as the migration.
- If the merge can't happen in this window, roll 0081 back before the lease is released (see below).

### 1.10 Release the lease; Science resumes

S1 release. Sambit tells the Science session it may resume.

### 1.11 Check list right after the merge (Sambit, production site, after the Pages build shows Success)

Read-only apart from item 2. Before the loads, the trigger finds no links, writes nothing and must not change any result.

1. **Screens load:**
   - **Discovery:** the runs list and one group card. No mapping runs yet.
   - **Tree:** expand two concepts, open a micro-concept, then a question. Counts are the same as before the merge (no mapping links yet).
   - **Review:** the queue loads and a question opens.
   - **Mapping:** the tab opens with 0 questions. The ready-made list "Cross-group re-map review" is there and shows **0**. It shows **178** only after the Claude load (2a); see 2a.11.
2. **Accepting a real Discovery group works.** The database side was already checked in 1.6. On the screen, accept a pending group **only if you meant to accept it anyway** (it is a real, lasting decision):
   - the result dialog and the new MCR look the same as before;
   - the group shows *accepted*.

   Optionally, accept one group as existing, or reject one you had decided on anyway.
3. **No mapping audit row was written:**
   ```sh
   rsql -t -c "select count(*) from cms.cms_reviews where target = 'mapping'"     # expected 0
   ```
4. **Retire is unchanged** (optional, only for a micro-concept you meant to retire anyway): the same result dialog as before.

A broken screen → Pages rollback (below). The database stays as it is; it is consistent.

### If something fails in window 1

Basic rule: **Science may resume only when its own db:verify passes in its own checkout.** That means either real has no 0081 (old main), or real has 0081 and the checkout has the merge.

| What fails | What to do |
|---|---|
| Lease held, or no backup | Stop. Nothing has changed. |
| Migration errors before the end (no `applied` line) | It ran in one transaction, so nothing is applied. Confirm with `rsql -t -c "select count(*) from cms.cms_schema_migrations where file_name like '0081%'"` (expected 0). Release the lease and report. |
| Migration exit 3 (`CHANGED: …`) | Stop, do not merge. Save the output. Run the **0081 rollback** below. Report the changed tables to Sambit; any data change the rollback can't undo is a restore decision (GO). |
| db:verify ✗ after the migration (1.5), on any check that was ✓ before | Stop, **do not merge**. Run the **0081 rollback** (no run is loaded, so it is allowed). Then S3 from the worktree **and** S4 in the Science checkout must both pass again (old main + no 0081). Then release the lease and report. |
| Accept check (1.6) not as expected | Same as the row above: 0081 rollback, both checks, release, report. |
| No go for the merge in this window, or the PR can't be merged | 0081 rollback before the lease is released (otherwise Science's db:verify fails). The branch stays pushed; that is harmless. |
| db:verify ✗ in the Science checkout after the pull (1.9) | Science stays paused, lease kept. First check `git log -1` there: it must be the merge commit (a failed or partial pull is the likely cause; fix the pull). If it is the merge commit and the worktree's S3 passes, compare the two outputs and report. Do not guess. The way out needs Sambit's go: (a) a small fix-forward PR, or (b) back out completely: GitHub "Revert" of the merge PR (another production deploy), the Science checkout pulls the revert, and the **0081 rollback** runs on real (allowed while no run is loaded). Then S4 must pass. |
| A screen broken after the merge (1.11) | **Pages rollback** (below). The database and `main` stay as they are; Science is not affected. Report; the fix is a new PR. |

**0081 rollback** (WRITES REAL, GO; only while no mapping run, misconception match or review flag is stored):
```sh
wsql -f - < scripts/sql/rollback-0081.sql
```
- It refuses while any run, misconception match, mapping discovery run or review flag is stored.
- It keeps the three wider CHECKs (a superset of what was allowed before) and every audit row.
- It removes the `cms_schema_migrations` row, so 0081 can be applied again later.
- Rehearsed: it refuses while runs are stored; after the run rollbacks it ran, 0081 applied again cleanly, and the schema matched the pre-0081 schema apart from the three CHECKs.

**Pages rollback of the web build:** Cloudflare dashboard → Pages → the CMS project → Deployments → the previous production deployment (commit `2636dca`, "Merge pull request #88") → **⋯ → Rollback to this deployment**.
- **What it does:** production serves the old web build again, within a minute.
- **What it does not undo:**
  - **the database:** 0081 and any loaded runs stay. The old screens never call the 0081 objects; the Discovery trigger still runs on every accept;
  - **`main` in git:** the merge stays, and the next push to `main` deploys again;
  - **the Science checkout:** it keeps the merged code, so its db:verify still passes.
- To return to the new build, choose "Rollback to this deployment" on the merge's deployment.

**Last resort:** restore the window's backup. This also wipes everything written after it, Science imports included, so it needs Sambit's go.

---

## Window 2a: Claude R2 run, active, with the review flags

Starts after a Science slice has finished, the lease is free and Science is paused (as 1.2).

### 2a.1 Lease and backup (S1, S2 with `before-mapping-claude`)

### 2a.2 The review flags file (local only; no database)

```sh
npm run -s mapping:flags
```
- Expected:
  - `review flags (cross-group re-map: primary changed): Claude 139, Gemini 103, union 178 question(s); look first: Claude 8, Gemini 8 (union 11); changed by both 64`
  - `…/2026-12-20-mapping-xgroup/xgroup-review-flags.json: unchanged`
- It never overwrites the file. A different result stops with exit 2: report it, do not load.

### 2a.3 Hash of the question tables before the load (read only)

The same hash runs before and after the load. Both copies must be identical. (`cms_misconceptions` hashes differently from a pre-0081 copy, because of the new empty column; before vs after the load it must match.)
```sh
[ -e $R/question-hash.sql ] || { echo "begin read only;"; first=1
  for t in cms_questions cms_question_versions cms_version_concepts cms_version_options cms_version_solutions cms_version_parts cms_version_hints \
           cms_version_wrong_answers cms_version_source_refs cms_version_images cms_question_micro_concepts cms_question_content_rows cms_concepts \
           cms_micro_concepts cms_misconceptions; do
    [ $first = 1 ] || echo "union all"; first=0
    echo "select '$t' as tbl, count(*) as n, md5(coalesce(string_agg(md5(x::text), '' order by md5(x::text)), '')) as h from cms.$t x"
  done; echo "order by 1;"; echo "rollback;"; } > $R/question-hash.sql
rsql -t -F' ' -f - < $R/question-hash.sql | grep -v '^BEGIN\|^ROLLBACK' > $R/hash-before-claude.txt; wc -l < $R/hash-before-claude.txt   # 15
```
What it covers: questions, versions (with their status and approvals), concept tags, options, solutions, parts, hints, wrong answers, source refs, images, the hand links (`cms_question_micro_concepts`), content rows, concepts, micro-concepts, misconceptions.

### 2a.4 Dry run, Claude (read only, as cms_reader)

```sh
npx tsx --env-file=$E/.env.real.reader scripts/mapping-load.ts --run claude \
  --links $X/loader/links-claude-r2.json --review-flags $X/xgroup-review-flags.json \
  --model-name claude-sonnet-5-5 --report $R/real-dry-claude.json
```

- **`--links` is required** (since 21 Dec): without it, or with the other model's file, the loader stops with exit 1. There is no fallback to the old R1 files. The low-confidence file (`low-confidence-claude-r2.json`) is read from beside it, and the snapshots from `$X`.
- **Expected** (rehearsed on the backup + 0081, 21 Dec):
  - `run MAP-2026-12-20-claude-r2 (active)`; `model id: claude-sonnet-5-5 (set by hand with --model-name)`;
  - review flags: `flagged Claude 139, Gemini 103, union 178; look first: Claude 8, Gemini 8`;
  - would write **5,931** question mappings (315 low confidence, no links), **10,573** links (rehearsal: 10,539 staged, 34 resolved, 0 to review), **19** proposals (19 into Discovery), 5,931 active;
  - already loaded: 0; 0 stale version, 0 text changed, 1 with a duplicate link dropped; review flags **178 new**;
  - `flagged questions with a stale version: 0, with a changed text: 0, with any link to review: 0 (of 178)`.
- **The staged / resolved split may move** with Discovery decisions made on real since 20 Dec: an accepted group resolves its links, a rejected one sends them to review. The totals (5,931 / 10,573 / 19 / 178) do not move.
- **Stop when:**
  - exit 2 (a flagged question is stale or changed, or the flags file does not match the run);
  - any `question(s) not in the CMS`;
  - `stale version` or `text changed` above 0 (Math questions edited since 20 Dec);
  - totals different from the above.

  Report before loading.

### 2a.5 Real load, Claude, WRITES REAL, GO 4 (needs `--confirm-real` and the work lease)

```sh
CMS_LEASE_HOLDER="$HOLDER" npx tsx --env-file=$E/.env.real scripts/mapping-load.ts --run claude --write --confirm-real \
  --links $X/loader/links-claude-r2.json --review-flags $X/xgroup-review-flags.json \
  --model-name claude-sonnet-5-5 --report $R/real-write-claude.json
```

- **How it writes:**
  - one transaction per batch group (G1…G32), each on a fresh connection (the real pooler drops long transactions);
  - each unit's counts are checked against the plan; a difference rolls that unit back and stops (exit 3);
  - add-only, so if it stopped part-way, the same command carries on and a re-run writes nothing new;
  - the review flags go in with the units of their questions (178 new, each with an audit row).
- **Run record:** `cms_mapping_runs` stores `model_name = claude-sonnet-5-5` with `model_name_source = by_hand`.
- **Expected:** `wrote:` the numbers of the dry run, `review flags 178 new`. Local rehearsal: 6 s. Real: a few minutes.

### 2a.6 Hash after the load; must be identical (read only)

```sh
rsql -t -F' ' -f - < $R/question-hash.sql | grep -v '^BEGIN\|^ROLLBACK' > $R/hash-after-claude.txt
diff $R/hash-before-claude.txt $R/hash-after-claude.txt && echo "IDENTICAL: question tables unchanged"
```
Any difference → stop, no decisions, report. The Claude run rollback (below) is the way back.

### 2a.7 Counts (read only)

```sh
rsql -f - <<'SQL'
begin read only;
select r.run_label, r.model_name, r.is_active,
       (select count(*) from cms.cms_question_mappings m where m.run_id = r.run_id) as mappings,
       (select count(*) from cms.cms_question_mappings m where m.run_id = r.run_id and m.is_active) as active,
       (select count(*) from cms.cms_question_mapping_links l join cms.cms_question_mappings m on m.mapping_id = l.mapping_id where m.run_id = r.run_id) as links,
       (select count(*) from cms.cms_mapping_proposals p where p.run_id = r.run_id) as proposals,
       (select count(*) from cms.cms_question_mappings m where m.run_id = r.run_id and m.review_status <> 'to_review') as decided
  from cms.cms_mapping_runs r order by r.run_label;
select count(*) as flags, count(*) filter (where status = 'open') as open, count(*) filter (where look_first) as look_first,
       count(*) filter (where changed_by in ('claude', 'both')) as claude, count(*) filter (where changed_by in ('gemini', 'both')) as gemini,
       count(*) filter (where 'claude' = any (look_first_models)) as look_first_claude, count(*) filter (where 'gemini' = any (look_first_models)) as look_first_gemini
  from cms.cms_mapping_review_flags;
select count(*) as mapping_discovery_groups, count(*) filter (where status = 'pending') as pending from cms.cms_discovery_groups where run_id like 'MAP-%';
rollback;
SQL
```

Expected after 2a:

| run_label | model_name | is_active | mappings | active | links | proposals | decided |
|---|---|---|---|---|---|---|---|
| MAP-2026-12-20-claude-r2 | claude-sonnet-5-5 | t | 5931 | 5931 | 10573 | 19 | 0 |

Flags: `178 | 178 open | 11 look first | 139 claude | 103 gemini | 8 | 8`. Mapping Discovery groups: `19 | 19 pending`.

### 2a.8 db:verify (S3), Science's check (S4), and optionally the accept check

- S3 expected: as before, plus
  - `mapping functions (0081) … (11 functions)`;
  - `question mappings (0081) … (5931 mappings, 10573 links (… staged, … resolved [0 via existing], 0 review), 1 flagged; bad: 0 …; model ids: MAP-2026-12-20-claude-r2 claude-sonnet-5-5 (by_hand); review flags 178 (178 open, 11 look first; 0 on an unmapped question, 0 not audited))`.
- S4 (Science session, its checkout): passes, the same as S3.
- Optional: run the 1.6 accept check again. It now picks a group with staged links and must show `N resolved / N`, 1 mapping audit row, and after ROLLBACK `pending|t`.

### 2a.9 Release the lease; Science resumes (S1 release)

### 2a.10 Check list after the load

1. **Question tables unchanged:** 2a.6 printed IDENTICAL. That covers concept tags, question text, versions and their status and approvals, hand links, and the counts per table.
2. **Counts:** 2a.7 matches the table above.
3. **db:verify:** S3 and S4 pass (2a.8).
4. **Data log:** backup file, run label, counts, hash result and db:verify, in `$R/notes.md` and in the decision log.

### 2a.11 Screens (Sambit, look only; see "Do not click yet")

- **Mapping:** "All" shows 5,931. "Cross-group re-map review" shows **178 open** (11 look first, shown first, with an orange ⚑). A flagged question shows the flag box with "Before the re-map: Claude …, Gemini …; after: …". Only the Claude column is filled; Gemini comes in 2b.
- **Discovery:** a new mapping run `MAP-2026-12-20-claude-r2` with 19 pending groups (the proposals).
- **Tree:** the concept rows show the combined counts (hand + mapping) and "waiting" for staged links.

### Rollback for 2a (WRITES REAL, GO)

```sh
wsql -v run=MAP-2026-12-20-claude-r2 -f - < scripts/sql/rollback-mapping-run.sql
```
- **What it removes:** the run, its mappings, links and proposals, the proposals' still-pending Discovery groups and run, and the review flags of questions left with no mapping (all 178 when only Claude is loaded).
- **What it keeps:** every audit row, plus the `cms_imports` rows (marked failed). It writes an audit row for the rollback itself.
- **When it refuses:**
  - once any mapping of the run has been reviewed;
  - once a proposal group is decided;
  - once a review flag was resolved through this run, or a resolved flag would lose its last mapping.

  Those are Sambit's decisions and are undone by hand only.
- **Rehearsed 21 Dec:** the Claude rollback removed 5,931 / 10,573 / 19 proposals / 19 groups / 178 flags (0 left), and it refused after a "Looks fine, keep".
- **If the Gemini run is already loaded, roll it back first** (2b rollback). Then the Claude rollback also removes the flags.
- The web build is not involved; no Pages rollback.

---

## Window 2b: Gemini R2 run, inactive second opinion

As 2a, with these differences.

1. **Lease and backup** (S1, S2 with `before-mapping-gemini`). Then the question-table hash, written to `$R/hash-before-gemini.txt` (the 2a.3 command with the new file name).
2. **Dry run** (read only):
   ```sh
   npx tsx --env-file=$E/.env.real.reader scripts/mapping-load.ts --run gemini --inactive \
     --links $X/loader/links-gemini-r2.json --review-flags $X/xgroup-review-flags.json \
     --model-name gemini-3.8-flash --report $R/real-dry-gemini.json
   ```
   - Expected (rehearsed): `run MAP-2026-12-20-gemini-r2 (inactive)`; would write **5,931** mappings (0 low confidence), **11,168** links (rehearsal: 11,140 staged, 28 resolved, 0 to review), **97** proposals (none into Discovery: inactive run), 0 active, 5,931 inactive.
   - Review flags: **0 new, 178 already stored** (the same file; the loader checks it against the Gemini run too); flagged stale 0, changed text 0, any link to review 0 (of 178).
   - Stop rules as in 2a.4.
3. **Real load, WRITES REAL, GO 5:**
   ```sh
   CMS_LEASE_HOLDER="$HOLDER" npx tsx --env-file=$E/.env.real scripts/mapping-load.ts --run gemini --inactive --write --confirm-real \
     --links $X/loader/links-gemini-r2.json --review-flags $X/xgroup-review-flags.json \
     --model-name gemini-3.8-flash --report $R/real-write-gemini.json
   ```
   Expected: the dry-run numbers, `review flags 0 new, 178 already stored`. Local rehearsal: 7 s.
4. **Hash after** → `$R/hash-after-gemini.txt`; `diff` must print IDENTICAL.
5. **Counts** (2a.7). Expected:

   | run_label | model_name | is_active | mappings | active | links | proposals | decided |
   |---|---|---|---|---|---|---|---|
   | MAP-2026-12-20-claude-r2 | claude-sonnet-5-5 | t | 5931 | 5931 | 10573 | 19 | 0 |
   | MAP-2026-12-20-gemini-r2 | gemini-3.8-flash | f | 5931 | 0 | 11168 | 97 | 0 |

   Flags unchanged: `178 | 178 | 11 | 139 | 103 | 8 | 8`. Mapping Discovery groups still `19 | 19`.
6. **db:verify** (S3, S4). Expected `11862 mappings, 21741 links (… staged, … resolved [0 via existing], 0 review), 1 flagged; bad: 0 …; model ids: MAP-2026-12-20-claude-r2 claude-sonnet-5-5 (by_hand), MAP-2026-12-20-gemini-r2 gemini-3.8-flash (by_hand); review flags 178 (178 open, 11 look first; 0 on an unmapped question, 0 not audited)`. Rehearsed on the backup copy, 21 Dec: exactly this, with 21,679 staged and 62 resolved.
7. **Release the lease;** Science resumes.
8. **Screens:** the Mapping tab now shows both model columns. A flagged question shows both models side by side, with the before/after line naming both. The Discovery tab is unchanged (an inactive run adds no groups).

**Rollback for 2b** (WRITES REAL, GO): `wsql -v run=MAP-2026-12-20-gemini-r2 -f - < scripts/sql/rollback-mapping-run.sql`.
- It removes the Gemini run, its mappings, links and proposals; the 178 flags stay, because the questions keep their Claude mapping.
- Rehearsed: 5,931 / 11,168 / 97 removed, 0 flags removed (178 kept).
- It refuses on the same conditions as 2a (for example after an Accept Gemini).

---

## Do not click yet

From the end of each load until Sambit has seen the check list pass and said the load stays (usually the same day):
- **Mapping tab:** no **Accept Claude**, **Accept Gemini**, **Edit**, **Looks fine, keep**, **Needs another look** or **bulk accept**, above all on the 178 flagged rows. No "make active" switch between runs.
- **Discovery tab:** no decisions on the 19 new `MAP-…` groups.

**Why:** the run rollback refuses once any mapping of the run has been reviewed, a proposal group decided, or a flag resolved. One click turns a clean rollback into hand work. Ordinary Discovery decisions on the older (non-`MAP`) groups are fine: they resolve links through the trigger, which is the intended behaviour, and the rollback still works.

## Rehearsal record (local copies of the 20 Dec backup, 21 Dec)

| Step | Result |
|---|---|
| Guarded migration with the seven-table `--allow` | exit 0, `unchanged`, 6.5 s |
| db:verify after the migration | passes (11 functions; 0 mappings), apart from the local-only "cms_owner has no USAGE on auth" |
| `main`'s db:verify on the same copy | ✗ on the four definer functions (the reason for the 1.8 → 1.9 order) |
| Accept check (1.6), before and after the Claude load | as described; nothing left after ROLLBACK (no MCR row, no key reservation) |
| `mapping:flags` | Claude 139, Gemini 103, union 178, look first 8 / 8 (union 11), `unchanged` |
| Claude R2 dry run + load | 5,931 / 10,573 (10,539 staged, 34 resolved) / 19 proposals / 178 flags new; 6 s |
| Gemini R2 dry run + load | 5,931 inactive / 11,168 (11,140 staged, 28 resolved) / 97 proposals / 0 flags new, 178 stored; 7 s |
| Question tables before vs after both loads | identical (step 1 of 3, every cms table hashed) |
| Run rollbacks, Gemini then Claude; 0081 rollback; re-apply | as described under each rollback |
| Unit tests / full DB suite | 698 pass / the same 51 failures as before 0081 |
