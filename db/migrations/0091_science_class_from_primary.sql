-- 0091: a Science question's class is the class of its primary content row, automatically (rule approved by Sambit,
-- 29 Dec 2026; until now importers stored the topic's home class and a one-off script corrected it). Schema cms only.
-- Adds three trigger functions and three triggers; changes no other object. Math and Grammar are untouched (every trigger
-- returns at once for a question whose subject is not 'science'; content-row links exist only on Science questions).
--
-- "Primary content row" = the row linked with rank 'primary' to the question's CURRENT version, proposed or confirmed
-- (the same reading as the 29 Dec fix). class_override is never touched: where set, it still wins for display.
--
--  cms_science_class_question  BEFORE INSERT / UPDATE OF class, current_version, subject ON cms_questions. The one place
--                              the rule lives. A Science question gets the class of its current version's primary row.
--                              Without a primary: an INSERT keeps the class given (the links come later in the same
--                              transaction); an UPDATE keeps the class it had, so a direct write of class (e.g. the
--                              Science re-import's "class = topic home") can no longer move it away from the rule.
--                              A real change on a question created before this transaction is audited in cms_reviews
--                              (catalogue / cms_questions / edit_catalogue, by_label 'class from primary', before → after).
--  cms_science_class_link      AFTER INSERT / UPDATE ON cms_question_content_rows. A link that is (now) primary on a current
--                              version whose question's class differs from the row's class re-saves the question's class;
--                              the trigger above recomputes and audits it. Covers imports, packs, the rationaliser,
--                              cms_decide_primary (confirm / change / undo), the review save and every new version.
--                              A primary that is removed leaves the class as it is (no primary: no rule to apply).
--  cms_science_class_row       AFTER UPDATE OF row_class ON cms_content_rows: the questions whose current primary is the
--                              row follow it.
-- Last statement: any Science question not yet in line is aligned through the same trigger (audited). On real at 0090
-- (read-only count, 31 Dec 2026) that is 0 of 18,259; `npm run check:science-class` counts them before and after.
-- Order: the picture branch holds 0089 (images); this file does not touch anything 0089 changes.

create function cms.cms_science_class_question()
  returns trigger
  language plpgsql
  set search_path = ''
as $$
declare
  rc  int;
  rid text;
begin
  if new.subject is distinct from 'science' then return new; end if;
  select r.row_class, r.row_id into rc, rid
    from cms.cms_question_versions v
    join cms.cms_question_content_rows l on l.version_id = v.version_id and l.rank = 'primary'
    join cms.cms_content_rows r on r.row_id = l.row_id
   where v.question_id = new.question_id and v.version_no = new.current_version;
  if rc is not null then
    new.class := rc;
  elsif tg_op = 'UPDATE' then
    new.class := old.class;
  end if;
  if tg_op = 'UPDATE' and new.class is distinct from old.class and old.created_at <> now() then
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_label)
    values ('catalogue', 'cms_questions', new.question_id, 'edit_catalogue',
            'class follows the primary content row ' || rid,
            jsonb_build_object('class', jsonb_build_object('before', old.class, 'after', new.class)), 'class from primary');
  end if;
  return new;
end;
$$;
revoke execute on function cms.cms_science_class_question() from public;
create trigger cms_science_class_question before insert or update of class, current_version, subject on cms.cms_questions
  for each row execute function cms.cms_science_class_question();

create function cms.cms_science_class_link()
  returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  if new.rank <> 'primary' then return null; end if;
  update cms.cms_questions q
     set class = r.row_class
    from cms.cms_question_versions v, cms.cms_content_rows r
   where v.version_id = new.version_id and q.question_id = v.question_id and q.current_version = v.version_no
     and q.subject = 'science' and r.row_id = new.row_id and q.class is distinct from r.row_class;
  return null;
end;
$$;
revoke execute on function cms.cms_science_class_link() from public;
create trigger cms_science_class_link after insert or update on cms.cms_question_content_rows
  for each row execute function cms.cms_science_class_link();

create function cms.cms_science_class_row()
  returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  if new.row_class is not distinct from old.row_class then return null; end if;
  update cms.cms_questions q
     set class = new.row_class
    from cms.cms_question_versions v, cms.cms_question_content_rows l
   where l.row_id = new.row_id and l.rank = 'primary' and v.version_id = l.version_id
     and q.question_id = v.question_id and q.current_version = v.version_no
     and q.subject = 'science' and q.class is distinct from new.row_class;
  return null;
end;
$$;
revoke execute on function cms.cms_science_class_row() from public;
create trigger cms_science_class_row after update of row_class on cms.cms_content_rows
  for each row execute function cms.cms_science_class_row();

-- align what is not yet in line (0 on real at 0090); cms_science_class_question sets and audits each
update cms.cms_questions q
   set class = r.row_class
  from cms.cms_question_versions v, cms.cms_question_content_rows l, cms.cms_content_rows r
 where q.subject = 'science' and v.question_id = q.question_id and v.version_no = q.current_version
   and l.version_id = v.version_id and l.rank = 'primary' and r.row_id = l.row_id and q.class <> r.row_class;
