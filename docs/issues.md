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
