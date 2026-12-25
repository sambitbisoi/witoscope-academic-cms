# English micro-concepts + passage support (0086): issues

Problems met during the unattended build of 25–26 Dec 2026, and what was done. Newest last.

- I1 The local migration builder turned `$$` into `$` (JavaScript `String.replace` with a string). Fixed by a function
  replacement before the first apply; the migration file was rebuilt, nothing was applied with the bad text.
- I2 Database tests were run against a copy of the restored real backup (`LOCAL_CMS_DB=cms_en86_test`, 0086 applied), not the
  shared local dev database (applying 0086 there would affect other worktrees). On that copy 68 tests fail on `main` as well
  (they need the local dev auth users / fixtures: `cms_current_uid`, REST admin session, Math pack fixtures, …). The branch has
  the same failures plus none new: two tests that pin exact function lists / bodies (`rls.db.test.ts`, `math-pack.db.test.ts`)
  were updated for 0086, and the 7 new tests in `english-micro.db.test.ts` pass. To do before merge: run `npm run test:db` on
  the local dev database once 0086 is applied there.
- I3 exceljs cannot open the Olympiad review workbook (it fails on the workbook's tables). The converter reads the one sheet it
  needs (Micro Concepts) with openpyxl from the ContentResearch venv instead (`ENGLISH_BUILD_PYTHON` to override).
- I4 The newest real backup is still `real-cms-2026-12-25-before-mc15-c5-reimport.dump` (09:01). Real (read-only check, 26 Dec):
  0085, 48,926 questions, 654 English concepts, 310 micro-concepts, last import 2673 at 25 Dec 03:33 UTC — no change since the
  dump that matters here (same counts). A fresh backup is the first GO step of the real window anyway.
- I5 Data facts that a person should look at (not blockers): 77 inhibition-4 and 108 45-second items (D13); 8 Base proposals
  loaded as Rule (D14); NEW-01's weak drafted misconception item (D15); 922 picture questions arrive as "Image needed" with
  their briefs (no drawing step in this build).
- I6 Each import:micro-concepts run is one transaction, and the importer mints one statement per micro-concept; 1,036 in one
  transaction is the many-round-trip pattern the real pooler dropped before. So micro-concepts now go in folders of ≤ 200 and
  links in folders of ≤ 2,500 (each link folder is one bulk insert, ~7 s of it the importer's own table fingerprint, locally).
  Rehearsal 3 caught a mistake in the first split: the run's proposals sit after all workbook rows in the file, so two folders
  held proposals without their concept's Base and the importer stopped them (exit 2, nothing written). Fixed by grouping the
  rows by concept before splitting; rehearsal 4 repeats the whole load.
