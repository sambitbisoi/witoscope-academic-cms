-- Micro-concepts, build step 6 design v1.6 (Sambit, 17 Dec 2026): one written question per accepted discovery group.
-- Schema cms only; adds only. No existing row changes; no function, view, grant or policy changes (the table's admin-only
-- RLS policy and its SELECT grant already cover the new column).
--
--  cms_discovery_groups.question  The question written for this group by the question step (questions.py on the Mac,
--                                 questions-prompt.md v1), only after Sambit's review and only for ACCEPTED micro-concept
--                                 groups; loaded by npm run discovery:load-questions (cms_owner, sets it only where it is
--                                 still NULL, so a re-run changes nothing). An object: {stem, options {A..D}, correct,
--                                 wrong_tags {letter: tag}, needs_picture, picture_description, problem, flags, model,
--                                 prompt_version, prompt_sha256, written_at}. NULL = no question yet; the screen and the
--                                 loaders accept groups without one. db:verify checks the shape.
--                                 The question is shown for review only; nothing here makes it a bank question.

alter table cms.cms_discovery_groups add column question jsonb;
alter table cms.cms_discovery_groups add constraint cms_discovery_groups_question_object
  check (question is null or jsonb_typeof(question) = 'object');
