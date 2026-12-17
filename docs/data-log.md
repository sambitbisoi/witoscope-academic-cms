# Data log

Changes to real (non-test) data that Sambit approved, with what was done and where the audit trail is.

## 17 Dec 2026: Micro-concepts step 8, merged records and questions; Edit and re-decide on the Discovery screen (migrations 0075, 0076)

**Request (Sambit, 17 Dec 2026):** STEP 8 for run DR-2026-12-16-FRACTIONS: one Claude call per ~50 groups writes the merged record and a draft question for every group not rejected; the Discovery screen shows them, with Edit and re-deciding on accepted and rejected groups. "Approved 0075", "go merge", "go load merge", then (after "can't edit") "Approved 0076" and "Go" for the real 0076 steps were each typed before the step. Sambit paused his clicks before every real step.

| Where | What changed | Audit trail |
|---|---|---|
| Model calls (Mac) | `record.py`: 7 Claude Sonnet 5.5 calls (low effort, direct), prompts record-prompt.md v1 and trap-record-prompt.md v1, used as written. 256 records (201 micro-concept, 55 speed trap), USD 1.21 (cap USD 5), 1 retry (a missing tag on a wrong option), no splits. Input: the CMS export only (our own text, no book material). The arithmetic checker read "9 ÷ 3/4" as (9 ÷ 3)/4; it was fixed (a fraction written without spaces is one number) and the 256 records were re-checked without calls: 7 false flags cleared, 0 new; 60 groups flagged for other reasons | `runs/DR-2026-12-16-FRACTIONS/records/records.json`, `record-run.log` |
| **Real project** | 0075 applied (`cms_discovery_groups.final` and `review_edits`, four helpers, `cms_edit_discovery_group`, the four discovery actions replaced with the same signatures, the view widened with four counts at the end). db:verify passed before and after | `cms_schema_migrations` |
| Real project | `discovery:load-records --confirm-real`: `final` and `question` set on 256 groups (only where empty; the 29 rejected groups were left out); accepted groups only attached, no micro-concept changed. Trial run first, same counts; no other table changed; a re-run writes nothing. db:verify passed (256 records, 0 bad) | 1 `cms_imports` row (#1501, kind discovery); 256 `cms_reviews` rows (`discovery:load-records`) |
| **Real project** | 0076 applied: `cms_edit_discovery_group` also works on rejected groups (saved on the group only; a retired MCR / SPT is not touched; Accept after all uses the edit). No row changed. db:verify passed before and after | `cms_schema_migrations` (76) |
| Mac | The step 8 screen runs in real mode from the worktree on port 5399 (`web/.env.real.local` copied, git-ignored). The real-mode guard refuses a local or missing Supabase address, so a missing `.env.real.local` can no longer fall back to the local database | — |

**Backups:** `CMS-backups/real-cms-2026-12-17-before-0075.dump`, `…-after-0075-records.dump` and `…-before-0076.dump` (79 tables each). Restored into the local database only, for tests and screenshots.

**Incident (17 Dec):** unfinished screen code was first edited in the main checkout, which Sambit's `vite --mode real` server (5199) serves, so it was hot-served to his real session for a while. Real had only the old functions, so a click could only have failed. The work moved to a worktree; the main checkout was restored.

## 17 Dec 2026: Micro-concepts step 6 (design v1.6), question column and the full Fractions discovery run (migration 0074)

**Request (Sambit, 16–17 Dec 2026):** design v1.6 / merge v4 for the whole Fractions set (MC18 + MC19, 41 concepts): each model's worked example and, later, a question per accepted group. "go calls" and "go load" were each typed before the step. Decisions during the run: a merge name of 13–16 words is a flag (a hard failure only above 16); F32 and F36 may keep two base-skill groups (`run.json` `allow_multi_base`; Sambit picks one at Accept). Report: `~/WitoScope/CMS-updates/2026-12-16-micro-concepts-discovery-full/STEP6-REPORT.md`.

| Where | What changed | Audit trail |
|---|---|---|
| Model calls (Mac) | Run DR-2026-12-16-FRACTIONS: Gemini 3.8 Flash and Claude Sonnet 5.5 (two passes each), micro merge, trap merge, a redo merge for F32 + F36, duplicate check. USD 2.45 of the USD 12 cap; no time-outs, splits or retries. Input: CMS export only (our own text, no book material). An earlier v1.5 attempt (16 Dec) was stopped by Sambit after Gemini time-outs, USD 0, and set aside | `runs/DR-2026-12-16-FRACTIONS/calls.jsonl` |
| **Real project** | 0074 applied with the fingerprint guard: `cms_discovery_groups.question` (object check). Nothing else changed (73 → 74 migrations). db:verify passed before and after | `cms_schema_migrations` |
| Real project | `discovery:load --confirm-real`: 1 run, 418 items (Claude 211 micro-concepts + 42 speed traps; Gemini 129 + 36), 285 groups (230 micro-concept, 55 speed trap), all pending; duplicate flags on 35 groups (21 pairs); the pilot run DR-2026-12-16-F07-F16 marked superseded (none of its rows changed). 201 micro-concepts unchanged. A re-run would insert nothing; no other table changed. db:verify passed | 1 `cms_imports` row (#1499, kind discovery); 287 `cms_reviews` rows |

**Backups:** `CMS-backups/real-cms-2026-12-17-before-0074.dump` and `…-after-discovery-load.dump`.

## 16 Dec 2026: Micro-concepts step 6, duplicate flags and superseded runs (migration 0073)

**Request (Sambit, 16 Dec 2026):** flag possible duplicates across concepts and let a new discovery run supersede an older one. "go real" was typed before the migration.

| Where | What changed | Audit trail |
|---|---|---|
| **Real project** | 0073 applied: `cms_discovery_groups.dup_of`, `cms_discovery_runs.superseded_by` / `superseded_at`, view counts for duplicates. The fingerprint of every existing table was unchanged (new columns left out); only `cms_schema_migrations` changed (72 → 73). db:verify passed before and after | `cms_schema_migrations` |
| Real project | No data loaded with this step; the loader that fills `dup_of` and marks superseded runs was first used for the 0074 load above | — |

**Backup:** `CMS-backups/real-cms-2026-12-16-before-0073.dump`.

## 16 Dec 2026: Micro-concepts step 5, discovery runs and review screen (migration 0072)

**Request (Sambit, 16 Dec 2026):** blind discovery of micro-concepts and speed traps by Gemini and Claude, a Claude merge, an add-only loader and a Discovery review screen. "go real" (migration), "go calls" (model calls, cap USD 3), "re-call Gemini once" and "go load" were each typed after the step before them. Branch `micro-concepts-discovery` is local only: it is not pushed or merged, because a merge into `main` deploys. Report: `~/WitoScope/ContentResearch/Math/micro-concepts/STEP5-REPORT.md`.

| Where | What changed | Audit trail |
|---|---|---|
| **Real project** | 0072 applied with `migrate-guarded`. New tables: `cms_discovery_runs`, `cms_discovery_items`, `cms_discovery_groups`, `cms_speed_traps`. New view: `cms_discovery_concepts`. New functions: `cms_mint_speed_trap` and four audited actions (accept, accept as existing, reject, accept trap; authenticated only). Key registry kind `speed_trap` (prefix SPT) and `cms_imports.kind` `discovery` added. The fingerprint of every existing table was unchanged; only `cms_schema_migrations` changed (71 → 72). db:verify passed before and after | `cms_schema_migrations` |
| Real project | `discovery:load --confirm-real` of run DR-2026-12-16-F07-F16 (concepts G4-FRC-C8901 and G4-FRC-C1): 1 run, 38 items, 26 groups (21 micro-concept, 5 speed trap), all pending. A re-run would insert nothing. No other table changed. db:verify passed | 1 `cms_imports` row (#1497, kind discovery); 27 `cms_reviews` rows (1 for the run, 1 per group) |
| Real project | **Nothing accepted or rejected.** 201 micro-concepts unchanged; 0 speed traps | — |
| Model calls (Mac) | Gemini 3.8 Flash (2 calls: the first failed the 12-word name check, re-called once with approval) and Claude Sonnet 5.5 (batch), then the merge (2 Claude calls). USD 0.35 in all. Prompts: discovery v1.2, merge draft v1. Input: CMS export only (our own text, no book material) | `runs/DR-2026-12-16-F07-F16/calls.jsonl` and the Vertex ledger |

**Backups:** `CMS-backups/real-cms-2026-12-16-before-0072.dump` (13.8 MB, 75 tables) and `…-after-discovery-load.dump` (79 tables). The second was restored into a local database only for the screenshots, and that database was dropped afterwards.

**Note:** a script run under a session lease (`CMS_LEASE_HOLDER`) renews that lease for only 15 minutes. The loader dry run therefore cut the session lease short. The load then took the lease back under the same holder, and nothing else wrote in the gap: the fingerprint since 0072 shows only the load.

## 16 Dec 2026: Micro-concepts step 4, micro-concept tree and its audited actions (migration 0071)

**Request (Sambit, 16 Dec 2026):** the Micro-concepts screen (concept → micro-concepts → questions) with approve / reject / retire of a micro-concept (approving approves its primary questions) and question flags; "go real" typed after the dry run. Branch `micro-concepts-tree` (local only, not pushed or merged: a merge into `main` deploys). Report: `~/WitoScope/ContentResearch/Math/micro-concepts/STEP4-REPORT.md`.

| Where | What changed | Audit trail |
|---|---|---|
| **Real project** | 0071 applied (`migrate-guarded`): `cms_micro_concepts.approved_at / approved_by`; `cms_question_micro_concepts.flagged / flag_note / flagged_at / flagged_by`; views `cms_micro_concept_question_rows`, `cms_micro_concept_stats`, `cms_micro_concept_concepts`; functions `cms_set_micro_concept_status`, `cms_flag_question_micro_concept` (authenticated only). Fingerprint of every cms table unchanged (new columns left out); rows changed only in `cms_schema_migrations` (70 → 71). db:verify 53 ✓ before and after | `cms_schema_migrations`; no `cms_reviews` row (no data written) |
| Real project | **Nothing approved, rejected or flagged.** 201 micro-concepts still proposed, 0 flags | — |

**Backups:** `CMS-backups/real-cms-2026-12-16-before-0071.dump` (13.8 MB) and `…-after-0071.dump` (used only for the screenshots, restored into a local database that was dropped afterwards).

## 16 Dec 2026: Micro-concepts step 3, Fractions pilot import (migration 0070)

**Request (Sambit, 16 Dec 2026):** add-only import of the Fractions micro-concept pilot; "go real" typed after the dry run. Branch `micro-concepts-import` (local only, not pushed or merged: a merge into `main` deploys). Inputs: `micro_concepts.csv`, `question_links.csv`, `catalogue_links.csv` in `~/WitoScope/ContentResearch/Math/micro-concepts/` (our own wording).

| Step | Result |
|---|---|
| Check | Work lease free, taken for the run and released at the end; real at 0069; every check against real passed (41 concepts with equal names, 397 questions, 23 misconceptions, one primary per question, one base skill per concept, no empty statement, counts as expected) |
| Backup | `~/WitoScope/CMS-backups/real-cms-2026-12-16-before-micro-import.dump` (13,763,788 bytes, 75 tables, read-only file) |
| Dry run on real | 0070 + the import in one rolled-back transaction: same counts as the real run; real unchanged afterwards |
| db:verify before / after | 53 ✓ / 53 ✓ |
| Migrate | 0070 (`cms_micro_concepts.statement`, `cms_imports.kind` + `micro_concepts`) with the fingerprint guard: unchanged |
| Import | `import:micro-concepts --confirm-real`: 201 micro-concepts MCR-0001…0201 (proposed, all with a statement), 507 question links (397 primary, 110 secondary, unreviewed), 31 misconception links, 201 registry rows, 1 `cms_imports` row (kind micro_concepts), 739 `cms_reviews` rows (catalogue / create) |
| Counts | Every other table unchanged (old rows of reviews, imports and registry identical); migrations 69 → 70; re-run inserted nothing; cms_reader reads the new rows |
| Warnings | 15 questions whose primary micro-concept is not of the question's main concept (5 not of any of its concepts); kept, for review |

## 10 Dec 2026: Passage model PR 3, review views (migration 0067)

**Request (Sambit, 10 Dec 2026):** "Go for real: passage model PR 3, migration 0067 (two read-only views)." PR #80 (not merged yet: a merge into `main` deploys to production through the Pages Git integration). No pack imported.

| Step | Result |
|---|---|
| Check | Work lease free (before the backup and right before the migrate); real at 0066 |
| Rehearsal | `real-cms-2026-12-10-before-0067.dump` restored to `cms_rehearsal`: guarded migrate unchanged, db:verify 53 ✓, views / Science C5Y / UX English pack identical before and after |
| Backup | `~/WitoScope/CMS-backups/real-cms-2026-12-10-before-0067-real.dump` (13,068,622 bytes, 72 tables, read-only file) |
| db:verify before / after | 53 ✓ / 53 ✓ |
| Migrate | 0067 with the fingerprint guard: every existing table unchanged |
| Grants | Only two new lines: `cms_passage_list` and `cms_passage_question_list`, SELECT for authenticated and cms_reader (cms_reader through the existing default privileges); not anon, not cms_gen_writer; both security_invoker. No existing grant changed (230 → 232 lines). Read as cms_reader: 0 rows each |
| Counts before = after | 24,143 questions (11,150 English), 1,125 approval blockers, 11,007 originality not applicable, 95 English originality pending, 0 passages, 0 PSG numbers taken, last audit row 122092; migrations 66 → 67 |

## 10 Dec 2026: Passage model PR 2, passage import, originality and rollback by pass (migration 0066)

**Request (Sambit, 10 Dec 2026):** "Go for real: migration 0066 only, no passage import." PR #79 (not merged); PR #78 merged into main the same day. No pack imported.

| Step | Result |
|---|---|
| Check | Work lease free (before the backup and right before the migrate); real at 0065 |
| Rehearsal | `real-cms-2026-12-10-before-0066.dump` restored to `cms_rehearsal`: guarded migrate unchanged, db:verify 53 ✓, views / Science C5Y / UX English pack identical before and after; synthetic sample pack: dry run, import, re-run, rollback by pass, whole-run rollback, db:verify ✓ after each |
| Backup | `~/WitoScope/CMS-backups/real-cms-2026-12-10-before-0066-real.dump` (13,032,754 bytes, 70 tables, read-only file) |
| db:verify before / after | 50 ✓ / 53 ✓ (3 passage checks of 0066 added) |
| Migrate | 0066 with the fingerprint guard (allowed: `cms_config`, the two new tables): every existing table unchanged |
| Functions | The 7 functions 0066 creates or re-creates: none executable by anon or cms_reader; cms_gen_writer: `cms_gen_import_passage` (new, the import role) and `cms_gen_config`, `cms_gen_import_batch` (as since 0051) |
| Setting | `passage_originality`: prose shingle 5, near-copy run 15 / share 0.25, flagged run 8 / share 0.10; poem near-copy 2 lines, flagged line 5+ words |
| Counts before = after | 24,143 questions (11,150 English), 1,125 approval blockers, 11,007 originality not applicable, 95 English originality pending, last audit row 122092 (no audit row written) |
| New | 0 passages, 0 passage versions, 0 passage ledger rows, 0 passage originality rows, 0 PSG numbers taken |

## 10 Dec 2026: Passage model PR 1, passages and the question link (migrations 0064, 0065)

**Request (Sambit, 10 Dec 2026):** "Go for real: Q47 passage model PR 1 (0064–0065), PR #78 at commit 450b200." Plan `docs/plan-2026-12-10-q47-passage-model.md`. PR #78 was not merged; no passage imported.

| Step | Result |
|---|---|
| Check | Work lease free (before the backup and again right before the migrate); real at 0063 |
| Rehearsals | `real-cms-2026-12-10-before-0064.dump` and `…-before-0064-r2.dump` restored to `cms_rehearsal`: guarded migrate unchanged, db:verify ✓, views, Science pack C5Y and `ux-sample-pack.json` identical before / after |
| Backup | `~/WitoScope/CMS-backups/real-cms-2026-12-10-before-0064-real.dump` (12,969,058 bytes, 68 tables, read-only file) |
| db:verify before | 46 ✓ |
| Migrate | 0064 + 0065 with the fingerprint guard (allowed: `cms_config`, the two new passage tables; new columns left out): every existing table unchanged |
| db:verify after | 50 ✓ (the 4 passage checks included) |
| Functions | All 18 functions 0064/0065 create or re-create: not executable by anon, cms_reader or cms_gen_writer (rehearsal and real) |
| Settings | `passage_word_limits` (IN default C1 40–60 … C5 200–250, C6 200–300; poem row), `passage_question_counts` (C1–2 2–3, C3–6 3–5), `passage_mix_topics` (vocabulary GT0217, GT0219; main idea GT0198, GT0199, GT0200) |
| Counts before = after | 24,143 questions (11,150 English), 24,155 versions, 1,125 approval blockers, 11,007 originality not applicable, 95 English originality pending, 127 registry rows, last audit row 122092 (no audit row written) |
| New | 0 passages, 0 passage versions, registry kind `passage` present, 0 passage numbers taken |

## 29 Nov 2026: English E3 + E5, question model and English packs (migrations 0056, 0057 + steady state + UX-TEST)

**Request (Sambit, 29 Nov 2026):** "E3–E5 reviewed — all 12 decisions accepted; steady state ON for grammar on real (decision 11) is approved." Step 1 after #66 merged; step 2 after #67 and #68 merged ("go for step 2"). Plan `docs/plan-2026-11-28-english-grammar.md` §4–6 (§4a as built).

| Step | Result |
|---|---|
| Check (each step) | Work lease free; no import process running; real at 0055, then 0056 |
| Rehearsals | `real-cms-2026-11-29-e3-rehearsal.dump`, `…-e5-rehearsal.dump`: same results as below; Science regressions (C5S, C5SREG; owner and gen_writer) identical after 0056 and after 0057 |
| Step 1 backup | `~/WitoScope/CMS-backups/real-cms-2026-11-29-pre-0056.dump` (67 table-data entries, read-only) |
| 0056 | guarded `--allow cms_reviews,cms_item_types --exclude` the 7 new version columns: fingerprint **unchanged** · 13 item types IT1–IT13 · 13 audit rows `migration 0056` · db:verify 45 ✓ |
| Step 2 backup | `~/WitoScope/CMS-backups/real-cms-2026-11-29-pre-0057.dump` (68 table-data entries, read-only) |
| 0057 | guarded: fingerprint **unchanged** · db:verify 45 ✓ |
| Steady state | `cms_config.gen_steady_state.grammar` = Classes 1–6 on; one `edit_catalogue` row before → after, by_label `steady-state switch (Sambit approved)` |
| UX-TEST | `gen:pack-english docs/grammar/ux-sample-pack.json --source-run UX-TEST` (Route A, originality not checked) · dry run 12 to import, GR0140 · `--confirm-real`: run **GR0140**, **12 imported** (GQ000001–GQ000012), 0 held, 0 failed, 0 new settings, 0 link proposals. All Needs review; only blocker: originality pending; 0 approved. UX-10 (GQ000010) has `regional_wrong_option`; UX-11 (GQ000011) none. Remove later with `gen:rollback --run GR0140` |
| After | db:verify: 43 ✓, **2 ✗** — two older checks did not know English yet (Math tier rule; Science-only fields / setting subject). Data as designed. Fixed in the db:verify PR: rehearsal with UX-TEST 46 ✓, then real **46 ✓** (read-only run). `tier:recompute` not run |

## 29 Nov 2026: English E1b, Reading + Functional English strands (migration 0055 + grammar:sync r31)

**Request (Sambit, 29 Nov 2026):** "E1b reviewed — keep strand codes RDG and FEN; strand/chapter order rule accepted as is. Go for real, steps 1–5." PR #65. Plan `docs/plan-2026-11-28-english-grammar.md` §2a. Sheet `WitoScope_English_Grammar_2026-11-28-r31.xlsx` (sha 2ba43f3882ce).

| Step | Result |
|---|---|
| Check | No other cms_owner sessions; no unfinished runs; last import GR0139; work lease free; real at 0054 |
| Backup | `~/WitoScope/CMS-backups/real-cms-2026-11-28-pre-0055.dump` (schema `cms`, 67 table-data entries, read-only file; taken just after midnight, 29 Nov, the helper names it 28 Nov) |
| Rehearsal | `real-cms-2026-11-28-rehearsal-e1b.dump`: same plan and results; Science regressions (C5S, C5SREG; owner and gen_writer) identical |
| 0055 | guarded: fingerprint **unchanged** · db:verify ✓ |
| Reserve | `keys -- reserve --kind topic --prefix GT --count 39`: #255 **GT0195–GT0233** = the mapping file (now **used**, closed by the CMS once all 39 existed) |
| Re-check rows 2–194 | identical to the r30 sheet cell for cell; 0 differences from the CMS; nothing written there |
| Sync | dry run (plan identical to the rehearsal), then `--confirm-real`: 2 strands (`grammar-RDG` Reading sort 6, `grammar-FEN` Functional English sort 7) · 8 chapters GC42–GC49 · 39 topics (RD 28 → GT0195–GT0222, FE 11 → GT0223–GT0233) · 166 class links (source `Grammar sheet r31`) · 36 order lists (14 strand / chapter, 22 topic) · 0 updated · 0 refused. Re-run: 232 unchanged |
| Audit | `cms_reviews`: 2 strand + 8 chapter + 39 topic `create` (by_label `grammar:sync r31`) · 36 `reorder` · reservation close · lease |
| After | Grammar: 7 strands · 49 chapters · 233 topic rows · 566 concepts (unchanged). Math concepts / misconceptions hash identical. db:verify ✓ · lease free |

## 28 Nov 2026: English E2, Grammar concept catalogue (migration 0054 + grammar:concepts)

**Request (Sambit, 28 Nov 2026):** "E2 reviewed — go for real", after the parse fix for GT0108-C02 and GT0137-C03 (rehearsal re-run: 564 unchanged · 2 changed, `regional_other_forms` only). PR #64. Plan `docs/plan-2026-11-28-english-grammar.md` §3.

| Step | Result |
|---|---|
| Check | No other cms_owner sessions; no unfinished runs; last import #1295 (GR0139); work lease free |
| Backup | `~/WitoScope/CMS-backups/real-cms-2026-11-28-pre-0054.dump` (schema `cms`, 67 table-data entries, read-only file) |
| Rehearsal | `real-cms-2026-11-28-e2-rehearsal.dump`: 566 added, re-run unchanged; Math concepts / misconceptions identical; Science regressions identical |
| 0054 | guarded with the new columns declared: existing data **unchanged** · db:verify ✓ |
| Import | `grammar:concepts` dry run 566 added, then `--confirm-real`: **566 added** in 23 batches of 25 under the work lease; re-run 566 unchanged |
| Result | 566 Grammar concepts (all active = Approved) · 600 misconception items (active) · 91 regional flags (teach_uk_never_us_wrong 78, accept_both 4, never_test 9) · 23 NEW-xx-Cnn kept as aliases · 566 audit rows `grammar_concept` (by_label `grammar:concepts r30`) |
| Tables | `cms_concepts` 712 → 1,278 · `cms_misconceptions` 404 → 1,004 · `cms_reviews` +570 (566 + 4 lease). Math concepts and misconceptions byte-identical before and after. db:verify ✓ |

## 28 Nov 2026: English E1, Q41 curriculum sync (migration 0053 + grammar:sync)

**Request (Sambit, 28 Nov 2026):** "E1 reviewed — go for real, steps 1–6". PR #63. Plan `docs/plan-2026-11-28-english-grammar.md` §2.

| Step | Result |
|---|---|
| Check | No other cms_owner sessions; no unfinished runs; last import #1295 (GR0139); work lease free |
| Backup | `~/WitoScope/CMS-backups/real-cms-2026-11-28-pre-0053.dump` (schema `cms`, 67 table-data entries, read-only file) |
| Rehearsal | `real-cms-2026-11-28-e1-rehearsal.dump`: same plan and results; Science regressions identical |
| 0053 | guarded: fingerprint **unchanged** · db:verify ✓ |
| Reserve | `keys -- reserve --kind topic --prefix GT --count 9`: dry run = the mapping file, then #254 GT0186–GT0194 (now **used**, closed by the CMS once all 9 existed) |
| Sync | dry run, then `--confirm-real`: 9 created · 3 renamed (GT0062, GT0111, GT0143) · 6 home class (GT0026/0069/0078/0132 → 3; GT0092/0096 → 1) · 9 class-link changes · 172 unchanged · 15 chapter order lists; Achievers rows 0 → 0. Re-run: 193 unchanged |
| Tables | `cms_topics` 1,318 → 1,327 · `cms_topic_classes` 2,705 → 2,736 (+21 new topics' links, +11 added, −1 GT0032 Class 1) · `cms_topic_order` 1,053 → 1,068 · `cms_key_reservations` (#254 used) · `cms_reviews` +41 (9 create + 12 edit, by_label `grammar:sync r30`; 15 reorder, `Sambit`; 1 reservation close; 4 lease). Nothing else changed |
| GT0032 Class 1 | The link row (1, source "NCERT", evidence "Classes – NCERT: 1") was **deleted** by the topic save, which replaces the class list. Its before → after is in the audit (review 68041, `edit_catalogue`, `field_diff.classes`). GT0032's home class is 3, so it never had a Class 1 order row; GC09's Class 1 order is still 1 GT0030 · 2 GT0031 · 3 GT0033 |
| After | db:verify ✓ · keys:audit unchanged · mirror refreshed (`~/WitoScope/CMS-updates/2026-11-28-key-registry/id_blocks.mirror.md`) |

## 28 Nov 2026: Q38 PR 3, key registry (migration 0052 + id_blocks load)

**Request (Sambit, 28 Nov 2026):** "Go for 0052 on real" after #60 was merged; open questions 1–3 agreed (blocks loaded as used; export:bank-sync writes files only; typical sets out of the registry). PR #61.

| Step | Result |
|---|---|
| Check | No other cms_owner sessions; no unfinished runs; last import #1295 (GR0139); work lease free. Main folder pulled to #60: db:verify ✓ |
| Backup | `~/WitoScope/CMS-backups/real-cms-2026-11-28-pre-0052.dump` (schema `cms`, 66 table-data entries, read-only file) |
| Rehearsal | Fresh restore (`real-cms-2026-11-28-pr3-rehearsal.dump`) · 0052 guarded: fingerprint **unchanged** · C5S regressions identical (cms_owner + cms_gen_writer) · dry runs took 0 numbers; committed import got the predicted GR0141 / SQ010161… |
| Real | 0052 guarded: fingerprint **unchanged** (new empty `cms_key_reservations`; six minting functions re-created) · db:verify ✓ |
| Blocks | `keys -- import-blocks`: dry run 125 added; `--confirm-real` 125 added (5 batches of 25, under the work lease); re-run 125 unchanged. 125 audit rows `keys_import` |
| After | `keys:audit` (cms_reader) unchanged vs before · `keys -- mirror` → `~/WitoScope/CMS-updates/2026-11-28-key-registry/id_blocks.mirror.md` · reserve dry runs: next block 125 (MP6250–MP6299), MC58-0054… · `export:bank-sync` files in the same folder (QuestionBank untouched) · db:verify ✓ |

## 28 Nov 2026: Q38 PR 2, roles and work lease (bootstrap 02 + migration 0051)

**Request (Sambit, 28 Nov 2026):** "Go" after the rehearsal checks (cms_reader / cms_gen_writer refused every write, EXECUTE lists, lease renewal). PR #59.

| Step | Result |
|---|---|
| Roles | `db/bootstrap/02-cms-roles.sql` run by Sambit in the SQL editor; verification row all true |
| Check | No other cms_owner sessions; no unfinished generation runs; last import still #1295 (GR0139) |
| Backup | `~/WitoScope/CMS-backups/real-cms-2026-11-28-pre-0051.dump` (schema `cms`, 65 table-data entries, read-only file) |
| Rehearsal | Fresh restore into `cms_rehearsal` (11,412 questions) · 0051 guarded: fingerprint **unchanged** (`cms_work_lease` new, one empty row) · db:verify ✓ · `gen:import --dry-run` C5S + fresh copy: identical to main, as cms_owner and as cms_gen_writer |
| Real | 0051 guarded: fingerprint **unchanged** · db:verify ✓ (45 checks) · connection as cms_gen_writer through the pooler: session_user cms_gen_writer, tables refused, cms_gen_config and lease state work · cms_reader: `.env.real.reader` did not parse as a URL (not read; Sambit to fix) |

## 28 Nov 2026: Q38 PR 1b, `by_label` on approvals (migration 0050)

**Request (Sambit, 28 Nov 2026):** "Go for 0050 on real". PR #58.

| Step | Result |
|---|---|
| Check | No other cms_owner sessions on real; no unfinished generation runs; the last import (#1295, GR0139) finished at 12:15 IST |
| Backup | `~/WitoScope/CMS-backups/real-cms-2026-11-28-pre-0050.dump` (schema `cms`, 65 table-data entries, read-only file) |
| Rehearsal | Fresh restore into `cms_rehearsal` (11,412 questions · 11,424 versions · 3,505 content rows) · 0050 guarded: fingerprint of every cms table **unchanged** · db:verify ✓ · `gen:import --dry-run` on C5S (GR0133) and on a fresh copy of it: identical before and after |
| Real | The same: 0050 guarded, fingerprint **unchanged** (two functions added: `cms_set_status(…, p_by_label)`, `cms_approve_questions(…, p_by_label)`; no table or data change) · db:verify ✓ |

## 18 Nov 2026: Q13 Course builder, Iteration 2 ("go 2", same plan)

No migration and **no real data changed**: screens 5–7 and "Start from" use the 0045 functions. The DRAFT pilot file `ContentResearch/CMS-updates/2026-11-18-course-pilot/CBSE-NCERT-C5-Math.xlsx` was built from read-only queries on real and was **not loaded**; Sambit uploads it himself (Upload from Excel → Replace a draft). `cms_rehearsal` dropped at the end of the round.

## 18 Nov 2026: Q13 Course builder, Iteration 1 (plan `docs/plan-2026-11-18-q13-course-builder.md`)

**Request (Sambit, 18 Nov 2026):** plan approved, "go". Board values are an editable, audited list.

| Step | Result |
|---|---|
| Backup | `~/WitoScope/CMS-backups/real-cms-2026-11-18-pre-0045.dump` (schema `cms`, 54 tables, read-only file) |
| Rehearsal | Fresh restore into `cms_rehearsal` (5,171 questions · 5,183 versions · 3,505 content rows) · 0045 guarded: every existing table **unchanged** except `cms_config` (+1 key `course_min_questions`) and `cms_reviews` (+4 rows: the 4 seeded boards, action `create`); reviews 1–53,583 md5 equal to real · `import:book-chapters` import #862: 282 added (NCERT math 77 · science 44 · DAV math 85 · science 76); fingerprint of every other table unchanged; a second run changed 0 · db:verify ✓ |
| Real | The same: 0045 guarded (same allowed changes, the same 4 board rows) · `import:book-chapters` import #862: 282 added, fingerprint unchanged · db:verify ✓ (fresh connection) |
| Content | No question, topic, chapter or Level changed. The book chapter table holds only book, class, subject, chapter number and title (bare citations) |

## 17 Nov 2026: Q23 + Q35 (plan note `docs/plan-2026-11-17-q23-q35.md`)

**Request (Sambit, 17 Nov 2026):** build Q35 and Q23 and make them live in one go.

### Q23: linked content rows edited on a Science draft (migration 0044)

| Step | Result |
|---|---|
| Backup | `~/WitoScope/CMS-backups/real-cms-2026-11-17-pre-0044.dump` (schema `cms`, read-only file) |
| Rehearsal | Fresh restore into `cms_rehearsal` (5,171 questions · 5,183 versions · 3,505 content rows) · 0044 guarded: fingerprint of every cms table **unchanged** (two functions added, no table or data change) · db:verify ✓ · smoke test (rolled back): saving SQ000135's links unchanged → `changed: false` |
| Real | The same: 0044 guarded, fingerprint **unchanged** · db:verify ✓ (fresh connection) |

### Q35: Science import reads the 5 drivers (no migration)

| Check | Result |
|---|---|
| Re-import safety | Today's Science snapshot (`_snapshots/WitoScope_Science_Master_2026-11-15_import2.xlsx`) read with the new reader: 134/134 question hashes equal the stored ones, 0 held, so a re-import replaces nothing |
| Data | **No data changed** on real |

## 17 Nov 2026: Round 2, Iteration 1 (plan `docs/plan-2026-11-17-round2.md`)

**Request (Sambit, 17 Nov 2026):** Round 2 "go" (Iteration 1: PR A → B → C), with the decisions in §10 of the plan. Q24 is **lower only**; Q25 is closed with no change (the 14 are gold, and gold is exempt from the picture rule).

### Q24: concept class = "first taught in" (migration 0040, `concept:first-taught`, `tier:recompute --reason Q24`)

| Step | Result |
|---|---|
| Backup | `~/WitoScope/CMS-backups/real-cms-2026-11-17-pre-0040.dump` (54 table-data entries) |
| Rehearsal (fresh restore in `cms_rehearsal`) | 0040 guarded (fingerprint unchanged) · db:verify ✓ · 29 concepts (import #859, 2 batches) · 54 tiers (import #860, 3 batches) · fingerprint unchanged · db:verify ✓ |
| Real | 0040 guarded (fingerprint unchanged) · preview and dry run = the rehearsal list (29 / 54) · **29 concepts lowered** (import #859, `derived_update` reviews on target catalogue, `class_legacy` kept) · **54 tiers** (import #860: 53 Super Achiever → School, 1 → Achiever, all draft production). The connection dropped after all 3 tier batches, during the final fingerprint. Checked afterwards: 54 audit rows, 0 left, and every content table equals the rehearsal (only `cms_schema_migrations` timestamps differ). Import #860 was then closed by hand (`ok`, with a note). db:verify ✓ |
| Test case | MQ000181 (MC58-0022, Level 5, strategy 1): G6-LR-C1201 class 6 → 5; tier Super Achiever → School |

Reports: `.local-import/concept-first-taught-{rehearsal,real}-*.md` (concept list and the tier changes that follow), `.local-import/q24-tier-expect-2026-11-17.json` (the 54). Reversible exactly: `class_legacy` plus the reviews' before → after.

### Q26–Q28, Q32: Science question attributes (migration 0041)

| Step | Result |
|---|---|
| Backup | `~/WitoScope/CMS-backups/real-cms-2026-11-17-pre-0041.dump` (54 table-data entries) |
| Rehearsal (fresh restore) | 0041 guarded: every existing column unchanged, apart from new `cms_reviews` rows · 134 `science_tier_legacy` copies · 175 audit rows (134 `derived_update`, 41 `edit_catalogue`) · 41 settings → math · db:verify ✓ |
| Real | The same: 134 legacy tiers kept (`level_tier` stays, now frozen) · 41 settings → math · 175 audit rows (`by_label` "migration 0041") · fingerprint of every existing column unchanged · db:verify ✓ |

**Not changed:** no Science question was typed. The 134 Magnets questions wait for the Science thread (Q27).

## 17 Nov 2026: Round 2, Iteration 2 ("go 2", same plan)

### Q29: Science derived values (migration 0042)

| Step | Result |
|---|---|
| Backup | `~/WitoScope/CMS-backups/real-cms-2026-11-17-pre-0042.dump` |
| Rehearsal | 0042 guarded (only `cms_config` + 1 key `science_steps_bands`) · 0 Science versions typed → 0 tier changes, 0 audit rows · view: 134 rows · db:verify ✓ |
| Real | The same (0 tier changes, 134 derived rows, 19 markers in all) · db:verify ✓ |

### Q34: Science gold IDs (migration 0043)

| Step | Result |
|---|---|
| Backup | `~/WitoScope/CMS-backups/real-cms-2026-11-17-pre-0043.dump` |
| Rehearsal / Real | The gold question-ID CHECK widened (`GS<class>-NNN` for Science gold) · every existing table unchanged · db:verify ✓ |
| Re-import safety | Today's Science master, read with the new reader: 134/134 question hashes equal the stored ones, so a re-import replaces nothing |

### Q33: rule change v11 → v12, "tag wrong options where confident" (Math and Science)

**Approval (Sambit, 17 Nov 2026):** "Wrong options tagged 'where confident' for Math and Science (attributes v11 → v12, confirmed by Sambit)". An untagged wrong option no longer blocks an import (`checkFile`), an edit or a Generate draft. The database never blocked approval on it. Documented in `claude/question-bank/generation-prompt.md`. **No data changed.** `cms_config.current_rule_version` stays `v11` until a v12 workbook is seeded (decision §10.10).

## 17 Nov 2026: Round 1 (plan `docs/plan-2026-11-17-round1.md`)

**Request (Sambit, 17 Nov 2026):** Round 1 items T1, T2, Q14, Q19, Q20, Q21, Q22, D18; "go" with decisions §10. Real data steps in small batches, each checked on a fresh restore first.

### Q20: Tier uses Level (migration 0036, `tier:recompute`)

| Step | Result |
|---|---|
| Backup | `~/WitoScope/CMS-backups/real-cms-2026-11-17-pre-0036.dump` (schema `cms`, read-only file); restored to the local DB `cms_rehearsal` |
| Rehearsal | 0036 + `db:verify` ✓. Dry run: 88 versions = the plan's list exactly, 88 audit rows, fingerprint of every cms table (all but `tier`) unchanged. Batched run (5 × 20) then a re-run: 0 left; `db:verify` ✓ |
| Real | 0036 applied, `db:verify` ✓. Read-only preview = the plan's 88. Run: **import #856**, 5 batches of 20 (own transaction each), **88 written** (54 → Super Achiever, 34 → School; all drafts, 0 approved, 0 gold), fingerprint unchanged, 0 left. `db:verify` ✓ (incl. the new tier check) |

Each change is a `derived_update` row in `cms_reviews` (before → after, judged at Level / placement class). Report: `.local-import/tier-recompute-real-2026-1117-061543.md` (+ `.json`).

### Q14: content rows edited in the CMS (migration 0037)

| Step | Result |
|---|---|
| Backup | `~/WitoScope/CMS-backups/real-cms-2026-11-17-pre-0037.dump`; restored to `cms_rehearsal` |
| Rehearsal | 0037 with the fingerprint guard (`scripts/migrate-guarded.ts`: every cms table, new columns left out; only `cms_config` may change, for the new key `content_rows_owner`): unchanged. `db:verify` ✓. Smoke test, rolled back: create C6-04-054 with an item, add an item to a row, retire. |
| Real | 0037 with the same guard: unchanged. `db:verify` ✓. No data step: content rows change only when Sambit saves them in the CMS |

### Q21 + D18: the Held-out area (migration 0038) and the MC58 backfill

| Step | Result |
|---|---|
| Backup | `~/WitoScope/CMS-backups/real-cms-2026-11-17-pre-0038.dump`; restored to `cms_rehearsal` |
| Rehearsal | 0038 with the fingerprint guard (only the new `cms_held_out` and the migration record): unchanged. `db:verify` ✓. `held-out:add` dry run, then run: 3 held, fingerprint of every other table unchanged, `db:verify` ✓ |
| Real | 0038 (guard unchanged), `db:verify` ✓. Backfill dry run = rehearsal. Run: **import #858**, held **#4 MC58-0051, #5 MC58-0052, #6 MC58-0053** (reason: Achievers row ACH-MC58-1 missing; Level 1; held with concept G1-LR-C7703, typical set TS-G1-UPSIDE-DOWN-DIGITS and patterns MP3853 / MP3865 / MP3866 from NCERT-C1-13.proposals.json; originality clear 0.50 / 0.38 / 0.39, run on this Mac, result only). Fingerprint unchanged, `db:verify` ✓ |
| D18 | **Not linked, not placed** (Sambit's condition): only MC58-0051 ("Who am I? … upside down") fits MT0203 "Guess the number from clues"; MC58-0052 and -0053 are "pick 3 balls for a total / the biggest total" puzzles. The three stay in Held out; the alternative is in the Round 1 report |

### Q19 + Q22: bulk override decisions, approval blockers (migration 0039)

| Step | Result |
|---|---|
| Backup | `~/WitoScope/CMS-backups/real-cms-2026-11-17-pre-0039.dump`; restored to `cms_rehearsal` |
| Rehearsal | 0039 with the fingerprint guard: unchanged. `db:verify` ✓. `cms_approval_blockers` = the plan's §6: near-copy without override 61 · attributes pending 134 · picture pending 38 (Math 13, Science 25) · Science primary not confirmed 19 |
| Real | 0039 (guard unchanged), `db:verify` ✓. No data step: overrides are decided by Sambit |

## 16–17 Nov 2026: Science misconception items, primary rows, Solution 1 (migration 0035, science:rationalise)

**Request (Sambit, 16 Nov 2026):** Q16 Q17 Q18 (`docs/plan-2026-11-16-q11-q18.md`, decisions §8): split content-row misconceptions into items, tie each Science question's misconception and wrong options to items, one primary row per question, Solution 1 drafts for short ones; dry run on a restored copy first, then real.

| Step | Result |
|---|---|
| Backup | `~/WitoScope/CMS-backups/real-cms-2026-11-16-pre-0035.dump` (schema `cms`, read-only file); restored to the local DB `cms_rehearsal` |
| Fresh §0 counts (real copy) | 3,505 rows (Classes 1–6; the plan's 2,407 came from an old local copy), 1,408 with misconceptions, 27 split candidates; 134 questions (90 with misconception text, 82 exact on a linked row); 19 with 2–3 direct rows; 0 Science wrong-answer rows; 3 Solution 1 under 60 characters |
| Rehearsal | 0035 + `db:verify` ✓; dry run: 16 rows split, 4 unclear (0.3%), 1,424 items; 81 exact + 1 ambiguous + 8 via an unlinked row (linked as supporting); 0 unmatched; 115 primary + 19 proposed; 6 wrong options tagged; 3 solutions drafted; guard (all non-Science rows) unchanged; a second run changes nothing |
| Real | 0035 applied, `db:verify` ✓, guard unchanged. Dry run identical to the rehearsal. Real run: the pooler dropped long transactions (nothing committed by the failed tries), so it ran with `--batch` (units of 5, each its own transaction, retried; orphaned sessions ended first): imports #816 (items) and #820–#855. Result identical to the dry run. `db:verify` ✓, guard unchanged |

Report: `.local-import/science-rationalise-real-2026-11-170015.md` (+ `.json`).

## 15 Nov 2026: Science master with Classes 1–3 (import #369)

**Request (Sambit, 15 Nov 2026):** import the rebuilt Science master (Classes 1–3 added; Classes 4–6 unchanged) into the real CMS from a dated snapshot, same process as import #365, with stop conditions.

| Step | Result |
|---|---|
| Snapshot | `~/WitoScope/ContentResearch/Science/_snapshots/WitoScope_Science_Master_2026-11-15_import2.xlsx` (byte-identical to the master when copied, sha256 `32625790…1da7`; 3,509 rows) |
| Originality | First run: 256 rows (all of C1–C2) "no-sources": the Legend's file name for the DAV "My Living World" Class 1–2 scans differs from their OCR text, and the scans are two-page spreads the single page offset cannot map. Fixed (`DAV_WHOLE_BOOK`: those two sources are checked against the whole book, 46 and 54 scans; no other source changes) and re-run: 58 books, rows 3,325 clear · 180 flagged · **4 near-copy** (the known C5-01-011, C5-01-072, C5-06-009, C6-08-018; no new ones) · 0 no-sources; questions 117 clear · 17 flagged · 0 near-copy |
| Backup | `~/WitoScope/CMS-backups/real-cms-2026-11-15-pre-science-c1-3.dump` (schema `cms`, read-only file) |
| Dry run | import #366 rolled back (#367–368: the column-check runs, also rolled back): same numbers as below. Column check: the 2,866 existing rows change only `sort` (+639 on every row, order kept); 0 citations rewritten; 12 NCERT Class 3 sources (ceev101–112) get the Legend title, 11 a page offset (their 255 citations all belong to the new Class 3 rows) |
| Real | `import-science.ts <snapshot> --confirm-real` → **import #369**: sources 3 new (DAV-std-3-science, DAV-my-living-world-class-1, -class-2) · 12 changed · 44 unchanged; content rows **639 new** (C1 104 · C2 152 · C3 383; C1-DWA-007 is a Class 2 row) · **2,866 updated** (`sort` only) · 0 flagged "not in master"; **4 held out**; 691 citations for the new rows; 17 topic–class links proposed (4 new: ST0021 · 1, ST0032 · 3, ST0042 · 2, ST0043 · 3; not approved); questions 134 unchanged; Also in 799 of 800 IDs kept (C3-06-029 names C4-01-002, not a row; C3-07-014's note is not fully parsed); Class mismatch **0**. `db:verify` on real: all checks passed |

Report: `.local-import/science-import-real-2026-11-151343.json` (IDs, counts and citations only).

## 15 Nov 2026: Science master with Class 4 (import #365)

**Request (Sambit, 15 Nov 2026):** import the rebuilt Science master (Class 4 added; Classes 5–6: "Topic class (mapped)" = the topic's home class, Revisit fixed) into the real CMS from a dated snapshot, with stop conditions; then rename the card line "NCERT classes" to "Mapped classes" and ship.

| Step | Result |
|---|---|
| Snapshot | `~/WitoScope/ContentResearch/Science/_snapshots/WitoScope_Science_Master_2026-11-15_import.xlsx` (byte-identical to the master when copied, sha256 `4bf2b994…1258`); everything below read only this copy |
| Originality | `check:originality -- --science <snapshot>` (book texts from `Science/`, 44 books, 83 page sets): rows 2,688 clear · 178 flagged · **4 near-copy** (the known C5-01-011, C5-01-072, C5-06-009, C6-08-018; no new ones) · questions 117 clear · 17 flagged · 0 near-copy. First run read 0 books because the book folder was taken as the snapshot's folder; fixed (`scienceRootFor`) and re-run |
| Backup | `~/WitoScope/CMS-backups/real-cms-2026-11-15-pre-science-c4.dump` (schema `cms`, read-only file) |
| Dry run | import #363 rolled back: same numbers as the real run below. Column check (importer run in a rolled-back transaction, audit diffs tallied): Class 5–6 rows change only `topic_classes_mapped`, `revisit` and `sort`; `sort` moves by exactly +463 on all 2,403 rows (Class 4 takes 1–463, order unchanged); 0 citations rewritten; 10 Class 4 NCERT sources (deev101–110, 0 citations) get the Legend title, 9 of them a page offset |
| Real | `import-science.ts <snapshot> --confirm-real` → **import #365**: sources 1 new (DAV-class-iv-science) · 10 changed · 33 unchanged; content rows **463 new** (Class 4) · **2,403 updated** · 0 flagged "not in master"; **4 held out** (near-copy); 501 citations for the new rows; 13 topic–class links proposed (1 new: ST0088 · class 4); questions 134 unchanged; Also in 558 IDs kept, 0 unknown; Class mismatch **0**. `db:verify` on real: all checks passed |

Report: `.local-import/science-import-real-2026-11-151213.json` (IDs, counts and citations only).

## 14 Nov 2026: Achievers for every class a Math chapter is present in (0034)

**Approval (Sambit, 14 Nov 2026):** "PR #27 review: OK, with one screen rule added to #27 before going real" (an Achievers row of a chapter that is in a class only through links is extra: shown only with "Include extra topics", unnumbered), "Then: tests + db:verify on local → apply 0034 to real (batched) → db:verify on real → merge #27 → deploy."

| Step | Result |
|---|---|
| Backup | `~/WitoScope/CMS-backups/real-cms-2026-11-14-pre-0034.dump` (schema `cms`, read-only file) |
| Local | 0034 applied; `db:verify` passes; 305 unit + 120 DB tests pass; 80 Achievers rows backfilled |
| Real dry run | 0034 in one rolled-back transaction (186 ms): 80 rows (C1 3 · C2 14 · C3 10 · C4 12 · C5 15 · C6 26); MC19 gets C3 and C4; a new link made ACH-MC19-2 (audited); real unchanged afterwards |
| Real | `migrate.ts` applied **0034_achievers_every_class.sql** (the backfill is one batched statement): Achievers rows 184 → **264** (none outside Math), 80 `create` audits ("Achievers rule"), MC19: C3–C6, triggers `cms_topic_achievers` and `cms_topic_class_achievers` in place. `db:verify` on real: all checks passed |

## 14 Nov 2026: Science content rows — class information (0033)

**Approval (Sambit, 14 Nov 2026):** "Review OK, with one change before going real" (Class mismatch = only a class the master names that the topic is not linked to), "Then go ahead: apply 0033 to real → import:science --confirm-real → db:verify on real → push, open the PR, merge, deploy."

| Step | Result |
|---|---|
| Backup | `~/WitoScope/CMS-backups/real-cms-2026-11-14-pre-0033.dump` (schema `cms`, read-only file) |
| Local | 0033 applied; `db:verify` passes; unit + DB tests pass; Class mismatch 0 |
| First dry run | 0033 + import in one rolled-back transaction (real had no 0033 yet): 2,403 rows, 0 citations rewritten, Also in 374 IDs / 0 unknown / 0 unparsed |
| Schema | `migrate.ts` applied **0033_content_row_classes.sql** on real; `db:verify` passes |
| First real run | **Failed, nothing committed**: one statement per row (≈4,800) through the pooler hit the 2-min statement timeout; a timed rolled-back retry stalled on a dropped connection (its stale server session was ended with `pg_terminate_backend`). Fix: changed rows are written in batches of 200 (commit "write changed content rows in batches") |
| Real import | `import-science.ts --confirm-real` → **import #362**: 2,403 rows updated (4 near-copies still held out), 2,403 `science_row` audits (diff: the four new columns only), 0 citations rewritten (still 2,636), 0 question changes · Also in: 314 rows, 374 IDs, 0 unknown, 0 unparsed · Class mismatch **0** |
| Checked afterwards | migrations 0001–0033; 2,403 rows with Revisit, 1,684 with Topic class (mapped), 314 with Also in (374 IDs); `db:verify` on real: all checks passed |

Report: `.local-import/science-import-real-2026-11-140438.json` (IDs, counts and citations only).

## 14 Nov 2026: Science — real import (step e)

**Approval (Sambit, 14 Nov 2026):** "Dry-run report OK. Run (e), the real import with --confirm-real." Backup before: `~/WitoScope/CMS-backups/real-cms-2026-11-14-pre-science.{dump,sql}` (taken for step b; nothing else changed on the real project since).

`npx tsx --env-file=.env.real scripts/import-science.ts --confirm-real` → **import #357** (result "partial" only because 4 rows were held out, as decided).

| Checked on the real project afterwards | Result |
|---|---|
| Content rows | **2,403**; the 4 near-copy rows (C5-01-011, C5-01-072, C5-06-009, C6-08-018) are **not** in the CMS (held out until rewritten in the master) |
| Science questions | **134**, SQ000135–SQ000268, all Needs review · Import, attributes pending, originality recorded (134 checks: 117 clear, 17 close) |
| Question ↔ row links | **189** (155 direct, 34 supporting) |
| Topic–class links | **12 proposed, 0 active** (for Sambit to approve in Proposed) |
| Sources / citations | 33 sources · 2,636 row citations · 293 question citations |
| Audit (`cms_reviews`, import #357) | 2,403 `create` (cms_content_rows) · 134 `create` (cms_question_versions) · 12 `create` (cms_topic_class_proposals) |
| `db:verify` | all checks pass |

Report: `.local-import/science-import-real-2026-11-131900.json` (IDs, counts and citations only). The live UI still runs `main` until #22 + #23 are merged and deployed (step f).

## 14 Nov 2026: Science — migration 0032 on the REAL project + import:science dry run (no data written)

**Request (Sambit, 14 Nov 2026):** "continue §9 steps (b)–(d): back up the real DB, apply 0032 + db:verify, run import:science --dry-run on real. No real import and no merge yet." (`docs/science-plan.md` §9)

| Step | Result |
|---|---|
| (b) Backup | `~/WitoScope/CMS-backups/real-cms-2026-11-14-pre-science.{dump,sql}` (schema `cms`, 48 tables; read-only files). Before: migrations 0001–0031, 2,278 questions, 0 Science questions |
| (c) Schema | `migrate.ts` applied **0032_science.sql** only (4 empty tables, question columns, 2 views, `cms_decide_topic_class`, updated `cms_version_flags` and `cms_add_questions`). `db:verify`: all checks pass. The live UI (`main`) does not use the new objects |
| (d) Dry run | `import-science.ts --dry-run`, import #356 rolled back: 33 sources · 2,403 rows (4 near-copies held out: C5-01-011, C5-01-072, C5-06-009, C6-08-018) · 2,636 + 293 citations · 134 questions · 155 direct + 34 supporting links · 12 proposed topic–class links. Checked afterwards: 0 content rows, 0 Science questions, 0 Science sources, 0 proposals, import #356 absent. Only `cms_sq_seq` advanced (to 134), so the real import's questions will start at SQ000135 |

Report: `.local-import/science-import-real-dry-run-2026-11-131840.json` (IDs, counts and citations only). Next, only with Sambit's OK: (e) the real import with `--confirm-real`, then (f) merge #22 + #23 and deploy.

## 12 Nov 2026: MC19-5011 originality re-check — LOCAL ONLY

**Request (Sambit, 12 Nov 2026):** replace the stale ui-probe check with a real every-field check (logged); don't delete history.

MC19-5011 (MQ000104 v1, approved) carried check #21 (near-copy 0.91, tool "ui-probe", 10 Nov), left by a UI test. The every-field check (`check-originality 3`, import #2010) recorded check #6188: **clear**. Highest score 0.44 (wrong-answer note 2, closest NCERT-fegp107 p22); no field flagged; numbers rule not triggered. The latest check is the one the CMS uses, so #6188 now decides. Checks #13 and #21 stay in the history. Audit: `cms_reviews` #11554 (`import_update`, before → after). The question was not changed.

## 12 Nov 2026: batch 2 of the Math rewrites + override requests — LOCAL ONLY

**Request (Sambit, 12 Nov 2026):** import batch 2 (field-only rewrites after the every-field originality check) and file `override_requests.csv` as pending overrides for him to approve one by one. Backup before: `pg_dump` of schema `cms` (session scratchpad). The real project was not touched.

| What | Count | Audit trail |
|---|---|---|
| Rewrites (`near_copy_rewrites/`, 69 files, 607 questions) | **541 drafts replaced** (unreviewed drafts are replaced in place, logged), 66 unchanged; every-field check: 534 clear, 73 close (the known question-text warnings), 0 near-copy; 214 figure PNGs written to the local file store (192 are unchanged copies) | one `chapter` import per file, `cms_originality_checks` (tool `check-originality 3`) |
| Question settings | 521 updated: 3 confidence changes, 518 note text only; no setting changed | `cms_imports` #2009, `import_update` rows |
| Levels, topic classes, settings catalogue, key fix | unchanged | `cms_imports` kind `updates`, #1935–2009 for the whole run |
| `override_requests.csv` | 7 rows → every-field check recorded for each current version (all 7 near-copy in `options`, by the numbers rule) and **7 PENDING override requests** (`cms_override_requests`, migration 0026). Nothing approved | #2007 |

## 12 Nov 2026: curriculum cut-over (D5) — LOCAL ONLY

**Approval (Sambit, 12 Nov 2026):** "OK for the cut-over. Run the six steps in order." The real project was not touched. Backup before: `pg_dump` of schema `cms` (session scratchpad).

| # | Step | Result | Audit trail |
|---|---|---|---|
| 1 | `import:topics` (final workbook import) | +2 topics (MT0516 Painted cube puzzles; ACH-MC32-5), 30 Class 5 Seq shifts; nothing else | `cms_imports` #1552 |
| 2 | `import:sources` | unchanged (180 NCERT sources, 647 links, 4,771 source-mapping rows) | #1553 |
| 3 | NCERT-C5-07: proposals, then `MC32-C5.json` | pattern MP0872 added (proposed); MC32-0002…0005 → MQ004764–MQ004767, originality clear | #1556, #1558 |
| 4 | `import:updates` (levels, settings, topic classes) | MC32-0002…0005: level 5 (as in `question_levels.csv`), setting SET035 (high); MT0516 class 5 row | #1560–1562 |
| 5 | `curriculum:cutover --confirm` | `curriculum_owner` = `cms`; `import:topics` / `import:sources` refuse from now on | `cms_reviews` #8126 (workbook sha256s recorded) |
| 6 | `export:topics --publish` | Exports in `ContentResearch/CMS-exports/2026-11-12/`; originals archived to `ContentResearch/{Math,Science,English}/_archive/*.final-before-cutover-2026-11-12.xlsx` (byte-identical to the hashes in #8126; read-only); the exports published at the usual `ContentResearch/{Math,Science,English}/WitoScope_*_Topics_Class1-6.xlsx` paths (read-only) | — |

## 12 Nov 2026: Math data thread's CMS-updates imported — LOCAL ONLY

**Request (Sambit, 12 Nov 2026):** run `import:updates` into the local DB and report the counts. **The real project was not touched.** Source: `~/WitoScope/ContentResearch/CMS-updates/` (see its README). Backup before: a `pg_dump` of schema `cms` in the session scratchpad.

| What | Count | Audit trail |
|---|---|---|
| Settings catalogue (`cms_settings`) | 41 new, all proposed | `cms_imports` #1472 (kind `updates`) |
| Topic ↔ classes (`cms_topic_classes`) | 2,671 rows for 1,051 topics (730 in more than one class); the 1 row for MT0516 is waiting for the topic import | #1473 |
| Key fix MC19-0001 → **MC19-0039** | imported as MQ004668 (originality clear) | #1474–1475 |
| Near-copy rewrites (32 files) | 86 questions: **77 new** (the blocked near-copies) + **9 drafts replaced** (the follow-up rewrites; unreviewed drafts are replaced in place and logged); all 86 originality **clear**; 20 new figure PNGs in the local file store | one `chapter` import per file |
| Question levels | 2,196 set (level 5: 1,271 · level 6: 929 in the file); 4 waiting (MC32-0002…0005) | #1508, one `import_update` audit row per question |
| Question settings | 2,196 set (high 1,632 · medium 498 · low 70 in the file); 4 waiting (MC32) | #1509 |
| Source-mapping tabs (`cms_source_map`, migration 0024, by `import:sources`) | 4,771 rows (Math 2,403 · Science 1,327 · English 1,041); evidence columns, notes and scan paths left out (`db:verify` checks) | `cms_imports` kind `sources` |

Waiting for the next `import:topics` (Sambit's OK; `docs/curriculum-cutover.md` step 2): MT0516 (+ ACH-MC32-5), its class row, and MC32-0002…0005 with their level and setting.

## 12 Nov 2026: NCERT Class 5 and Class 6 Math imported — LOCAL ONLY

**Request (Sambit, 12 Nov 2026):** import NCERT Class 5 (Maths Mela ch 1–15) and Class 6 (Ganita Prakash ch 1–10) Math into the **local** CMS for review; the real project only after his OK. **The real project was not touched.**

| Where | What | Audit trail |
|---|---|---|
| Local only | Migration 0018: catalogue status `proposed`, table `cms_catalogue_proposals` | `cms_schema_migrations` |
| Local only | 232 concepts, 132 misconceptions, 302 typical sets, 769 patterns as **proposed** (1 pattern, MP0872, not imported: no Achievers row ACH-MC32-5 in the topic workbook) | `cms_imports` kind `proposals` |
| Local only | 2,685 book item citations (citations only; `db:verify` passes) | `cms_imports` kind `book` |
| Local only | 2,118 questions as **draft** (of 2,200): 77 near-copies blocked, 4 blocked by the missing ACH-MC32-5, 1 skipped (MC19-0001: key already used by the worked example) | `cms_imports` kind `chapter`, `cms_originality_checks` |
| Local only | 814 figure PNGs in `.r2-local/cms-sources/figures/` | `cms_imports` kind `figures` |

## 10 Nov 2026: Question Attributes v11 loaded (rules, gold set)

**Approval (Sambit, 10 Nov 2026):** "v11: go ahead. Lift the v10 lock, load v11 rules alongside v10, apply the 16 gold value changes as new gold versions and the 13 use changes in cms_gold_meta, add G1-013 with its concept and typical set, make the generator follow the loaded rule version, and exclude the 13 test-to-prompt questions from model-check scores. Local first, then the real project."

**Source:** `QuestionBank/WitoScope_Question_Attributes_v11.xlsx` (sha256 `c06796b9d14a…`). This is a byte-identical copy of `_pipeline/rules/WitoScope_Question_Attributes_v11.xlsx`; the pipeline copy was not touched.

| Where | What changed | Audit trail |
|---|---|---|
| **Real project** (seed import #12) and **local** (#494) | v11 rules added **alongside v10**: 32 attribute defs, 13 rubric rows, 51 calibration cases (v10's 32 / 13 / 37 stay). `cms_config.current_rule_version` = `v11` | `cms_imports`; config change logged as `edit_catalogue` |
| Same | **12 gold questions got an approved v2.** This is the "16 gold value changes": 14 value changes in 13 workbook rows (G5-007's parts a and b are one question). G6-013 WM 4→3 · G5-007, G5-012, G2-003, G2-005, G1-010 Inhibition 1→0 · G4-008 Inhibition 2→1 · G2-010, G1-006 Inhibition 2→0 · G3-008 Complex→Medium · G1-002 Medium→Simple · G1-012 Complex→Medium and Inhibition 2→0. v1 is kept | `new_version` rows in `cms_reviews` with the field diff |
| Same | `cms_gold_meta` updated for 16 questions: the 13 Test only → Prompt example (G6-013, G5-012, G5-014, G4-005, G4-008, G3-001, G3-002, G3-008, G2-003, G2-010, G1-002, G1-006, G1-012), plus the new final reasoning, verdict and notes. Gold is now 49 prompt examples / 29 test-only questions | `edit_catalogue` rows |
| Same | New: gold G1-013 (prompt example, with 2 wrong answers), concept G1-SUB-C3, typical set TS-G1-MISSING-SUB (draft) | `cms_imports` counts |

**Not changed:** the v10 rows. Re-running the v10 workbook now loads only its own rules; it leaves the gold set, the catalogues and the current version alone.

## 10 Nov 2026: book material removed from the cloud

**Approval (Sambit, 10 Nov 2026):** "I approve deleting the 42 NCERT-C6-01 book items (and any stored item text or numbers) from the real and local databases; keep only the citation fields. Log it."

**Rule:** only our own content leaves Sambit's Mac (CLAUDE.md, design §0 and §2E).

| Where | What was removed | What was kept | Audit trail |
|---|---|---|---|
| **Real project** | The `item_text` and `numbers` of the 42 NCERT-C6-01 items (N6-01-001 … N6-01-042), by dropping both columns | The 42 rows as citations: ref_id, source NCERT-fegp101, page, topic. The section and item label were then filled from the local book file (`import:book` #10, 42 updated); labels are item numbers only, e.g. "Figure it Out Q2" | 42 `cms_reviews` rows, action `remove_book_material`, by "migration 0015"; 42 `edit_catalogue` rows by "book importer" for the new citation fields |
| Real project | Nothing else held book material: no stored files (`storage_path` was empty on all 180 sources) and no screenshot rows | 180 NCERT sources, all linking to ncert.nic.in; jumps (section titles + PDF pages) | — |
| **Local** | The same 42 item texts and numbers; 77 R2 file keys (the local stand-in's PDFs); 2 test screenshot rows (IXL test sources) | Citations, as on the real project | 42 + 77 + 2 `remove_book_material` rows. 20 local `edit_catalogue` rows from a first label import briefly held long item labels with book wording; those phrases were redacted the same day, and the label rule was fixed before anything ran on the real project |
| **Schema (both)** | `cms_sources.storage_path`; `cms_source_assets` table | — | Migration 0015 |

**Not covered by this log:**
- The PDFs copied into the local R2 stand-in folder `.r2-local/`: Sambit deleted the folder on 10 Nov 2026.
- `ContentResearch/QuestionBank/_uploads/` (old-pipeline zips, parts and scratch folders; many contain book material): moved to `QuestionBank/_archive-old-rule-uploads/` on 10 Nov 2026, with a README saying "do not upload to any chat". Nothing was deleted. The old worker brief is kept there as `BRIEF-old-rule-2026-11-09.md`.
- The Cloudflare R2 bucket: Sambit confirmed **0 objects** on 10 Nov 2026 (checklist D0); no book file was ever uploaded.
