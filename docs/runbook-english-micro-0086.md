# Runbook: English micro-concepts + passage support (0086) and the English load, on real

Branch `english-micro-0086` (worktree `~/WitoScope/witoscope-cms-english-micro`). Written 26 Dec 2026. **Nothing in this file has been run on real.**
Every step was rehearsed on local copies of the latest real backup (last: rehearsal 5, `real-cms-2026-12-26-davc12-base.dump`, real at 0085, with the final load files). Results are under each step and in the table below. Decisions: `docs/decisions.md` (D1–D35). Issues: `docs/issues.md`.

## What changes on real

| Step | What happens | Writes real | Go |
|---|---|---|---|
| 1 | Science pauses → lease → backup → checks | no | — |
| 2 | Migration 0086 → db:verify | schema only (new types/role/confidence, English link rule, passage columns, 8 bodies re-created) | **GO 1** |
| 3 | Catalogue: 16 new concepts, 8 topic–class links, GT0128-C04 + GT0029-C02 retired, GQ002987–91 retired, GQ001610 tag removed | yes (audited) | **GO 2** (data) |
| 4 | 1,036 English micro-concepts (all Proposed) in 6 folders | yes | (GO 2) |
| 5 | 13,743 English questions in 28 packs (Needs review; 922 "Image needed" with briefs) | yes | (GO 2) |
| 6 | 26,302 question ↔ micro-concept links in 11 folders | yes | (GO 2) |
| 7 | Push + PR → **merge** (production deploy: Micro-concepts screen labels) | merge = deploy | **GO 3** |

- **One window or two.** `main`'s db:verify passes on a 0086 database, empty and loaded (checked on the rehearsal copies), and the load runs from this worktree, so the merge (GO 3) need not be in the same window. Science can resume after step 6 without pulling. The old screens show the new types by their raw names (`rule`, `usage`, …) until the merge.
- **Order is fixed.** Concept IDs come from the CMS (step 3), so the micro-concepts and packs are staged after it (`english:swap --stage concepts`); links need the question IDs, so they are staged after the packs (`--stage links`).

### Expected counts (rehearsal)

| | Before | After |
|---|---|---|
| Migration | 0085 | 0086 |
| English concepts active / retired | 654 / 0 | 668 / 2 |
| English questions (all) / retired | 11,431 / 95 | 25,174 / 100 |
| English questions "Image needed" | 0 | 922 |
| Micro-concepts (all subjects) | 310 | 1,346 (MCR-0311 … MCR-1346) |
| Question ↔ micro-concept links | 1,483 (Math) | 27,785 (+26,302 English: primary 25,026 · secondary 1,153 · additional 123) |
| Topic–class links added | — | 8 (GT0003 +1 · GT0144 +2, +4 · GT0155 +1, +2 · GT0177 +6 · GT0164 +3, +4) |
| Generation runs | — | 28 (one per pack; local codes were GR0282 … GR0309; real has used GR0282–0287 since, so real codes start later) |

Provisional new concept IDs (read-only check of real, 26 Dec): NEW-01 GT0003-C04 · NEW-02 GT0144-C05 · NEW-03 GT0144-C06 · NEW-04 GT0145-C04 · NEW-05 GT0145-C05 · NEW-06 GT0155-C02 · NEW-07 GT0057-C07 · NEW-08 GT0053-C04 · NEW-09 GT0070-C04 · NEW-10 GT0023-C05 · NEW-11 GT0023-C06 · NEW-12 GT0177-C08 · NEW-13 GT0009-C07 · NEW-14 GT0155-C03 · NEW-15 GT0147-C03 · NEW-16 GT0164-C04. The real ones are whatever step 3 writes to `concept-map-real.csv`.

### Times (local rehearsal; real goes through the pooler, allow 10–20×)

| Step | Rehearsal 4 (quiet machine) | Rehearsal 5 (final files; busy machine) |
|---|---|---|
| Backup (pg_dump, ~32 MB) | 3 s | 6 s |
| Migration 0086 (guarded) | 12 s | 46 s |
| Catalogue (dry run + run) | 2 s | 10 s |
| Micro-concepts (6 folders) | 71 s | 92 s |
| 28 packs (gen:import, batches of 10) | 184 s (6–9 s a pack) | ~9 min (7–35 s a pack) |
| Links (11 folders of ≤ 2,500) | ~150 s | ~7.5 min (25–58 s a folder) |
| db:verify, each time | 12–26 s | 14–84 s |
| Whole load, steps 1–6 with db:verify after each | 526 s ≈ 9 min | 1,389 s ≈ 23 min |

Lease held on real: roughly 1–2 h at 10–20× (packs and link folders dominate). Each pack and each link folder is its own short unit, so a dropped connection loses at most one batch / one folder.

## Rules

- Nothing runs while a Science import holds the work lease. **GO** needs Sambit's explicit go.
- Keys never appear in the terminal; commands read them from the git-ignored env files in the main checkout.
- Run from the worktree, branch `english-micro-0086`, clean tree. Never switch or edit the main checkout.
- No book text: the load files hold only our own questions, names and micro-concept statements; English originality is "not applicable" (no source text): `gen:import` records it for every question of an English pack, run questions and samples alike (0063). The pack files say `not_checked` because the pack format has no other value; that is expected.
- Never pipe a writing script into `head` / `tail` (it can die before releasing the lease). Redirect to a file.

```sh
cd ~/WitoScope/witoscope-cms-english-micro && git status --short && git log --oneline -1
E=/Users/sambitbisoi/WitoScope/witoscope-academic-cms          # env files (read only)
C=supabase_db_witoscope-academic-cms                           # local container: pg_dump / psql as on real
L=~/WitoScope/english-load-2026-12-26                          # load files (english:build output)
HOLDER="english micro 0086 (Claude)"
export CMS_LEASE_HOLDER="$HOLDER"                              # every script runs under this lease instead of taking its own
R="npx tsx --env-file=$E/.env.real"                            # cms_owner on real
rsql() { local url; url=$(grep '^CMS_DATABASE_URL=' $E/.env.real.reader | cut -d= -f2-); docker exec -i $C psql "$url" -X -A "$@"; }
```

## 0. Before the window (no writes)

1. Rebuild the load files and check them against real, read-only (2–3 s):
   ```sh
   npx tsx --env-file=$E/.env.real.reader scripts/english-micro-build.ts --samples ~/WitoScope/english-load-2026-12-26/enrich-samples/samples_enriched.jsonl --check > /tmp/en-build.txt 2>&1; tail -25 /tmp/en-build.txt
   ```
   Every line ✓ and "ok"; `$L/report.md` has the counts. Any ✗ → STOP. (It refuses to touch anything; it only writes `$L`.)
2. Sambit looks at `$L/concepts/new_concepts_review.csv` (16 drafted concepts; NEW-01's misconception item is weak, D15) and `$L/notes/flagged_proposals.csv` (8 Base proposals loaded as Rule, D14). Edits go into the run files, then step 0.1 again.

## 1. Science pauses, lease, backup

1. The Science session finishes its slice, releases the lease and pauses.
2. Lease:
   ```sh
   $R scripts/lease.ts status      # "free"; held → STOP
   $R scripts/lease.ts take --holder "$HOLDER" --minutes 120 --note "0086 English micro window"
   ```
3. Backup:
   ```sh
   out=~/WitoScope/CMS-backups/real-cms-$(date +%F)-before-0086.dump; [ -e "$out" ] && echo "exists: $out" || {
     url=$(grep '^CMS_DATABASE_URL=' $E/.env.real | cut -d= -f2-)
     docker exec $C pg_dump "$url" -Fc -n cms -f /tmp/backup.dump && docker cp $C:/tmp/backup.dump "$out" &&
     docker exec $C rm /tmp/backup.dump && chmod 400 "$out" && ls -la "$out"; unset url; }
   ```
   No backup → no write.
4. Real stands at 0085 and as expected:
   ```sh
   rsql -t -c "select max(file_name) from cms.cms_schema_migrations"   # 0085_science_concept_import.sql, else STOP
   rsql -t -c "select (select count(*) from cms.cms_questions where subject='grammar'), (select count(*) from cms.cms_concepts where subject='grammar' and status='active'), (select count(*) from cms.cms_micro_concepts), (select count(*) from cms.cms_question_micro_concepts)"
   ```
   Note the four numbers (rehearsal: 11431 | 654 | 310 | 1483). Different → step 0.1 again before going on.

## 2. Migration 0086 — WRITES REAL, GO 1

```sh
$R scripts/migrate-guarded.ts --exclude cms_passages.extra_classes,cms_questions.passage_position > /tmp/en-mig.txt 2>&1; cat /tmp/en-mig.txt
$R scripts/db-verify.ts > /tmp/en-verify-2.txt 2>&1; tail -3 /tmp/en-verify-2.txt
```
Expected: "migrate: 1 applied", "fingerprint … unchanged", "db:verify: all checks passed". Exit 3 / any ✗ → STOP and roll back (below).

## 3–6. The load — WRITES REAL, GO 2

Each command is safe to re-run: what is already there is skipped ("unchanged" / "already there").

**3. Catalogue** (dry run first; it rolls back):
```sh
$R scripts/english-micro-concepts.ts --dry-run > /tmp/en-c-dry.txt 2>&1; tail -20 /tmp/en-c-dry.txt
$R scripts/english-micro-concepts.ts --confirm-real > /tmp/en-c.txt 2>&1; tail -20 /tmp/en-c.txt
$R scripts/db-verify.ts > /tmp/en-verify-3.txt 2>&1; tail -2 /tmp/en-verify-3.txt
```
Expected last line: `grammar concepts active 668 · grammar concepts retired 2 · grammar questions retired 100`. Writes `$L/concepts/concept-map-real.csv` and `state-real.json` (keep both: the rollback reads the state file).

**4. Micro-concepts:**
```sh
npx tsx scripts/english-micro-swap.ts --stage concepts --target real
$R scripts/import-micro-concepts.ts --subject grammar --dir $L/staged-real/micro --expect none --check > /tmp/en-m-check.txt 2>&1; tail -25 /tmp/en-m-check.txt
for d in $L/staged-real/micro-*; do      # in order: the MCR numbers follow the file
  $R scripts/import-micro-concepts.ts --subject grammar --dir $d --expect none --confirm-real --what "English micro-concepts load: micro-concepts $(basename $d)" > /tmp/en-$(basename $d).txt 2>&1
  echo "$(basename $d): $(grep -E 'inserted|IDs|other tables|STOP' /tmp/en-$(basename $d).txt | tr '\n' ' ')"
done
$R scripts/db-verify.ts > /tmp/en-verify-4.txt 2>&1; tail -2 /tmp/en-verify-4.txt
```
Expected: 6 folders of at most 200 micro-concepts (1,036 in all, MCR numbers consecutive), each `other tables changed: none`. Why folders: the importer mints one statement per micro-concept inside its transaction, and a transaction with ~1,000 round trips is not reliable through the real pooler (the 201-row import of 16 Dec went through). A stopped folder is run again (one transaction: all or nothing; done folders skip). Each folder writes its ID map (`MCR-ID-MAP.csv`) in the folder.

**5. Question packs** (one pack at a time; a pack is ~50 batches of 10, each its own transaction):
```sh
for p in $L/staged-real/packs/EN-MICRO-P*.json; do
  $R scripts/gen-import.ts --pack $p --mode steady --confirm-real > /tmp/en-p-$(basename $p .json).txt 2>&1
  echo "$(basename $p): $(grep -E 'questions .* imported|originality:|failed|Refused' /tmp/en-p-$(basename $p .json).txt | tr '\n' ' ')"
done
$R scripts/db-verify.ts > /tmp/en-verify-5.txt 2>&1; tail -2 /tmp/en-verify-5.txt
```
Expected per pack: `questions 500 imported` (P28: 243), `originality: 500 recorded as not applicable` (P28: 243), `run status imported`. A first real pack may be run with `--dry-run` instead of `--confirm-real` to time it.

**Originality check** (after the last pack; also a line of db:verify, "English originality (0063)"):
```sh
rsql -t -c "select coalesce((select c.result from cms.cms_originality_checks c where c.version_id = v.version_id order by c.check_id desc limit 1), 'none') as originality, v.originality_pending, count(*) from cms.cms_generation_runs g join cms.cms_generation_items i using (run_id) join cms.cms_questions q on q.question_id = i.question_id join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version where g.source_run like 'EN-MICRO-P%' group by 1, 2"
```
Expected: one line, `not_applicable|f|13743`. Questions still pending = a pack stopped before its last step: run that pack again (it marks them), or `$R scripts/originality-na.ts --run <GRxxxx> --confirm-real`.

**Resume a stopped pack import.** Run the same command again for the pack that stopped and the ones after it. Imported items with the same content come back "unchanged"; the open batch is imported again. An item reported "changed" (exit 1) means the pack file differs from what was imported: STOP and compare (never edit a pack between attempts). To see where it stands:
```sh
rsql -t -c "select g.source_run, g.run_code, g.status, count(i.*) filter (where i.question_id is not null) as imported, count(i.*) as items from cms.cms_generation_runs g left join cms.cms_generation_items i on i.run_id = g.run_id where g.source_run like 'EN-MICRO-P%' group by 1,2,3 order by 1"
```

**6. Links** (after every pack is in; `--stage links` refuses while any linked question is not imported):
```sh
npx tsx --env-file=$E/.env.real.reader scripts/english-micro-swap.ts --stage links --target real
for d in $L/staged-real/links-*; do
  $R scripts/import-micro-concepts.ts --subject grammar --dir $d --expect none --confirm-real --what "English micro-concepts load: links $(basename $d)" > /tmp/en-$(basename $d).txt 2>&1
  echo "$(basename $d): $(grep -E 'inserted|other tables|✗' /tmp/en-$(basename $d).txt | tr '\n' ' ')"
done
$R scripts/db-verify.ts > /tmp/en-verify-6.txt 2>&1; tail -2 /tmp/en-verify-6.txt
```
Expected: 11 folders (links-01 … links-10 about 2,500 links each, a question's links kept together; 26,302 in all), each `other tables changed: none`. A stopped folder is simply run again (it is one transaction: all or nothing; done folders skip everything).

**After step 6:** counts as in the table above; release the lease (`$R scripts/lease.ts release --holder "$HOLDER"`); Science may resume.

## 7. Push, PR, merge — GO 3

The branch is pushed and the PR is open as a preview. Merging is the production deploy (Pages build). After the merge, the Science session pulls `main` in the main checkout and runs db:verify.

## Rollback (each needs Sambit's go; reverse order; run under the lease)

| Undo | Command | Notes |
|---|---|---|
| 6 links | `docker exec -i $C psql "<cms_owner url>" -v what=links -f - < scripts/sql/rollback-english-micro.sql` | removes the English links; stops if any was reviewed or flagged |
| 5 packs | `$R scripts/gen-rollback.ts --run <GRxxxx> --reason "…" --confirm-real` for each of the 28 runs | retires (never deletes) never-approved, never-edited questions |
| 4 micro-concepts | `… -v what=all …rollback-english-micro.sql` | retires them (IDs stay taken); stops if any is no longer Proposed |
| 3 catalogue | `$R scripts/english-micro-concepts.ts --rollback --confirm-real` | restores the 2 concepts and 5 questions, GQ001610's tag, the topic links as before; retires the 16 new concepts (refused while open questions use them: undo 5 first) |
| 2 migration | `docker exec -i $C psql "<cms_owner url>" -f - < scripts/sql/rollback-0086.sql` | only before step 4 (refuses once any English micro-concept exists); back to the 0085 schema exactly |

Rehearsed: rollback-0086 on a migrated copy gave the 0085 schema byte for byte (pg_dump --schema-only) and refused on a loaded copy; `english:concepts --rollback` gave back every fingerprint exactly; in rehearsal 5 the full reverse rollback (links, 28 packs, micro-concepts, catalogue) gave back the live counts and all 15 fingerprints. Scripts and logs: `~/WitoScope/english-load-2026-12-26/rehearsal/`.
