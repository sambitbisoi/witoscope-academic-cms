-- English Grammar originality (Sambit, 30 Nov 2026): English Grammar questions are generated from concept rules with no
-- source text, so they get no similarity check. Their originality is recorded as "not applicable (no source)", which
-- clears "originality pending" (so they can be approved) and is audited. Later, Reading passages (our own writing) will
-- be checked against the books as usual. Schema cms only; adds only (one CHECK made wider, one function).
--
--  cms_originality_checks.result    + 'not_applicable'
--  cms_originality_not_applicable(p) {run_code? (one English run; absent = every English Grammar run not rolled back),
--                                     reason?, by_label?}: each current version, still originality pending, of an English
--                                     question (not retired) that the run(s) imported gets one check row (result
--                                     not_applicable, tool 'not applicable: English Grammar (no source text)'), its pending
--                                     flag cleared and one audit row ('originality_check', before → after). Idempotent.
--                                     Callers: the CMS admin, gen:import after an English pack (cms_gen_writer / cms_owner),
--                                     and `npm run originality:na` for the runs already imported.
--  Questions added by hand or uploaded in the CMS are not changed by this (they keep the Mac check).

alter table cms.cms_originality_checks drop constraint cms_originality_checks_result_check;
alter table cms.cms_originality_checks add constraint cms_originality_checks_result_check
  check (result in ('clear', 'flagged', 'near_copy', 'no_sources', 'not_applicable'));

create function cms.cms_originality_not_applicable(p jsonb)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  rc text := nullif(upper(btrim(coalesce(p ->> 'run_code', ''))), '');
  lbl text := coalesce(nullif(btrim(p ->> 'by_label'), ''), case cms.cms_gen_caller() when 'admin' then 'Sambit' else 'originality n/a' end);
  why text := coalesce(nullif(btrim(p ->> 'reason'), ''), 'English Grammar: generated from concept rules, no source text (Sambit, 30 Nov 2026)');
  th numeric := coalesce((select (value #>> '{}')::numeric from cms.cms_config where key = 'similarity_threshold'), 0.6);
  r record;
  chk bigint;
  n int := 0;
  runs text[] := '{}';
begin
  if cms.cms_gen_caller() is null then raise exception 'Only the CMS admin or a Mac import session can record originality.' using errcode = '42501'; end if;
  if rc is not null and not exists (select 1 from cms.cms_generation_runs g where g.run_code = rc and g.subject = 'grammar') then
    raise exception 'Run % is not an English (Grammar) run.', rc;
  end if;
  for r in
    select distinct on (v.version_id) v.version_id, v.version_no, q.question_id, g.run_code
      from cms.cms_generation_items gi
      join cms.cms_generation_runs g on g.run_id = gi.run_id
      join cms.cms_questions q on q.question_id = gi.question_id
      join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version
     where g.subject = 'grammar' and g.status <> 'rolled_back' and (rc is null or g.run_code = rc)
       and gi.status = 'imported' and q.subject = 'grammar' and q.retired_at is null and v.originality_pending
     order by v.version_id, g.run_id desc
  loop
    insert into cms.cms_originality_checks (version_id, checked_at, result, similarity, same_numbers, closest_ref, field, checked, missing, threshold, near_copy_threshold, tool)
      values (r.version_id, now(), 'not_applicable', null, false, null, null, '[]', '[]', th, null, 'not applicable: English Grammar (no source text)')
      returning check_id into chk;
    update cms.cms_question_versions set originality_pending = false where version_id = r.version_id;
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('question_version', 'cms_question_versions', r.question_id || ' v' || r.version_no, 'originality_check', why,
              jsonb_build_object('originality_pending', jsonb_build_object('before', true, 'after', false), 'check_id', chk,
                                 'result', 'not_applicable', 'run', r.run_code), cms.cms_current_uid(), lbl);
    n := n + 1;
    if not (r.run_code = any (runs)) then runs := runs || r.run_code; end if;
  end loop;
  return jsonb_build_object('marked', n, 'runs', to_jsonb(runs));
end;
$$;
revoke execute on function cms.cms_originality_not_applicable(jsonb) from public;
grant execute on function cms.cms_originality_not_applicable(jsonb) to authenticated, cms_gen_writer;
