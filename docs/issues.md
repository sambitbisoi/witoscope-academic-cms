# English micro-concepts + passage support (0086): issues

Problems met during the unattended build of 25–26 Dec 2026, and what was done. Newest last.

- I1 The local migration builder turned `$$` into `$` (JavaScript `String.replace` with a string). Fixed by a function
  replacement before the first apply; the migration file was rebuilt, nothing was applied with the bad text.
