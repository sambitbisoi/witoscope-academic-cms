-- Micro-concepts, build step 4 (Sambit, 16 Dec 2026): the micro-concept tree screen and its audited actions.
-- Schema cms only; adds only. No existing row, function or CHECK changes (the new columns of the two micro-concept
-- tables get defaults / nulls; no value is written into them here).
--
--  Columns  cms_micro_concepts.approved_at / approved_by: when and by whom it was last approved (set by the function).
--           cms_question_micro_concepts.flagged / flag_note / flagged_at / flagged_by: a question flagged on one of
--           its micro-concept links. A flagged question is skipped when a micro-concept's approval approves its questions.
--  Views    cms_micro_concept_question_rows (one row per question link, with the question's current version),
--           cms_micro_concept_stats (one row per micro-concept: counts, gap-strip bands, flags, cross-concept) and
--           cms_micro_concept_concepts (one row per concept that has micro-concepts). security_invoker: RLS applies.
--           Band of a question = 'Achiever' when its tier is Achiever or Super Achiever, else its math_difficulty
--           (Simple / Medium / Complex). Approval blockers are not a column here (one cms_approval_blockers lookup per row is
--           slow); the screen reads them from cms_approval_blockers for the questions it shows, in one query. Gap strip: the school bands count PRIMARY links only; Achiever counts primary
--           and secondary. Cross-concept (as in step 3): the question's primary micro-concept is not of one of the
--           question's main concepts (involvement 1.0 on its current version).
--  cms_set_micro_concept_status(micro_id, status, note)
--           proposed / draft / active / retired; one audit row (target 'catalogue', action 'edit_catalogue', as
--           cms_set_catalogue_status). Approving (→ active) approves:
--             - the questions whose PRIMARY link is this micro-concept, through cms_approve_questions (the existing
--               audited path; every approval rule and blocker applies; one audit row per question, labelled
--               'Sambit (micro-concept MCR-…)'). Skipped, with the reason: flagged on any link, retired, blocked by any
--               approval rule. Secondary links never approve. Already approved questions are listed, not touched.
--             - its linked catalogue misconceptions that are proposed or draft, through cms_set_catalogue_status (unchanged;
--               it already takes draft → active). Retired ones are listed and left alone.
--           Re-approving an active micro-concept changes nothing on it (no audit row for it) and only approves its
--           questions that have become approvable since (e.g. a cleared flag); when there are none it is a no-op.
--           Reject (proposed/draft → retired), Retire (active → retired) and Back to proposed never touch questions.
--  cms_flag_question_micro_concept(question_id, micro_id, flagged, note)
--           Flag (a note is required) or clear the flag of one link; one audit row (target 'catalogue', action
--           'edit_catalogue', target_table cms_question_micro_concepts).
--  Grants   EXECUTE to authenticated only (the admin check is inside). cms_reader and cms_gen_writer get nothing.

-- ---------------------------------------------------------------- columns
alter table cms.cms_micro_concepts add column approved_at timestamptz;
alter table cms.cms_micro_concepts add column approved_by uuid;
alter table cms.cms_question_micro_concepts add column flagged boolean not null default false;
alter table cms.cms_question_micro_concepts add column flag_note text;
alter table cms.cms_question_micro_concepts add column flagged_at timestamptz;
alter table cms.cms_question_micro_concepts add column flagged_by uuid;
alter table cms.cms_question_micro_concepts add constraint cms_question_micro_concepts_flag_note
  check (not flagged or btrim(coalesce(flag_note, '')) <> '');

-- ---------------------------------------------------------------- views
create view cms.cms_micro_concept_question_rows with (security_invoker = true) as
with links as (
  select l.question_id, l.micro_id, l.role, l.confidence, l.source, l.reviewed, l.is_sample, l.note,
         l.flagged, l.flag_note, l.flagged_at, m.concept_id
    from cms.cms_question_micro_concepts l
    join cms.cms_micro_concepts m on m.micro_id = l.micro_id
)
select k.question_id, k.micro_id, k.concept_id, k.role, k.confidence, k.source, k.reviewed, k.is_sample, k.note,
       k.flagged, k.flag_note, k.flagged_at,
       q.subject, q.bank, q.class, q.level, q.topic_id, q.retired_at, q.current_version, q.approved_version,
       v.version_no, v.status, left(v.text, 400) as stem, v.format, v.math_difficulty, v.load, v.tier,
       case when v.tier in ('Achiever', 'Super Achiever') then 'Achiever' else v.math_difficulty end as band,
       p.micro_id as primary_micro_id, p.concept_id as primary_concept_id,
       mc.main_concepts,
       (p.concept_id is not null and not (p.concept_id = any (mc.main_concepts))) as cross_concept,
       exists (select 1 from cms.cms_question_micro_concepts f where f.question_id = k.question_id and f.flagged) as question_flagged
  from links k
  join cms.cms_questions q on q.question_id = k.question_id
  join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version
  left join links p on p.question_id = k.question_id and p.role = 'primary'
  cross join lateral (
    select coalesce(array_agg(vc.concept_id order by vc.concept_id) filter (where vc.involvement = 1.0), '{}') as main_concepts
      from cms.cms_version_concepts vc where vc.version_id = v.version_id
  ) mc;
grant select on cms.cms_micro_concept_question_rows to authenticated;

create view cms.cms_micro_concept_stats with (security_invoker = true) as
select m.micro_id, m.concept_id, m.name, m.statement, m.type, m.status, m.failure_description, m.origin, m.notes, m.local_ref,
       m.ceiling_complexity, m.approved_at, m.created_at, m.updated_at,
       c.name as concept_name, c.class as concept_class, c.subject,
       coalesce(s.n_primary, 0) as n_primary, coalesce(s.n_secondary, 0) as n_secondary,
       coalesce(s.n_simple, 0) as n_simple, coalesce(s.n_medium, 0) as n_medium, coalesce(s.n_complex, 0) as n_complex,
       coalesce(s.n_achiever, 0) as n_achiever,
       coalesce(s.n_simple, 0) + coalesce(s.n_medium, 0) + coalesce(s.n_complex, 0) + coalesce(s.n_achiever, 0) as n_band_total,
       coalesce(s.n_flagged, 0) as n_flagged, coalesce(s.n_cross, 0) as n_cross, coalesce(s.n_primary_approved, 0) as n_primary_approved,
       (select count(*)::int from cms.cms_micro_concept_misconceptions x where x.micro_id = m.micro_id) as n_misconceptions
  from cms.cms_micro_concepts m
  join cms.cms_concepts c on c.concept_id = m.concept_id
  left join lateral (
    select count(*) filter (where r.role = 'primary')::int as n_primary,
           count(*) filter (where r.role = 'secondary')::int as n_secondary,
           count(*) filter (where r.role = 'primary' and r.band = 'Simple')::int as n_simple,
           count(*) filter (where r.role = 'primary' and r.band = 'Medium')::int as n_medium,
           count(*) filter (where r.role = 'primary' and r.band = 'Complex')::int as n_complex,
           count(*) filter (where r.band = 'Achiever')::int as n_achiever,
           count(*) filter (where r.question_flagged)::int as n_flagged,
           count(*) filter (where r.cross_concept)::int as n_cross,
           count(*) filter (where r.role = 'primary' and r.status = 'approved')::int as n_primary_approved
      from cms.cms_micro_concept_question_rows r where r.micro_id = m.micro_id and r.retired_at is null
  ) s on true;
grant select on cms.cms_micro_concept_stats to authenticated;

create view cms.cms_micro_concept_concepts with (security_invoker = true) as
select c.concept_id, c.name, c.class, c.subject,
       count(*) filter (where m.status <> 'retired')::int as n_micro,
       count(*) filter (where m.status = 'active')::int as n_micro_active,
       count(*) filter (where m.status = 'retired')::int as n_micro_retired,
       (select count(distinct l.question_id)::int from cms.cms_question_micro_concepts l join cms.cms_micro_concepts x on x.micro_id = l.micro_id
         where x.concept_id = c.concept_id) as n_questions,
       (select count(distinct l.question_id)::int from cms.cms_question_micro_concepts l join cms.cms_micro_concepts x on x.micro_id = l.micro_id
         where x.concept_id = c.concept_id and l.role = 'primary') as n_primary_questions
  from cms.cms_concepts c
  join cms.cms_micro_concepts m on m.concept_id = c.concept_id
 group by c.concept_id, c.name, c.class, c.subject;
grant select on cms.cms_micro_concept_concepts to authenticated;

-- ---------------------------------------------------------------- approve / reject / retire a micro-concept
create function cms.cms_set_micro_concept_status(p_micro_id text, p_status text, p_note text)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  m cms.cms_micro_concepts;
  v_note text := nullif(btrim(p_note), '');
  lbl text;
  decision text;
  approved jsonb := '[]';
  already jsonb := '[]';
  skipped jsonb := '[]';
  mis_approved jsonb := '[]';
  mis_already jsonb := '[]';
  mis_skipped jsonb := '[]';
  ids text[];
  chunk text[];
  r jsonb;
  x record;
  i int;
begin
  if not cms.cms_is_admin(uid) then
    raise exception 'Only the CMS admin can review micro-concepts.' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('proposed', 'draft', 'active', 'retired') then
    raise exception 'Unknown status "%".', p_status;
  end if;
  select * into m from cms.cms_micro_concepts where micro_id = p_micro_id for update;
  if not found then raise exception 'Micro-concept % does not exist.', p_micro_id; end if;
  if m.status = p_status and p_status <> 'active' then raise exception '% is already %.', p_micro_id, p_status; end if;
  decision := case when p_status = 'active' and m.status = 'active' then 'reapprove'
                   when p_status = 'active' then 'approve'
                   when p_status = 'retired' and m.status = 'active' then 'retire'
                   when p_status = 'retired' then 'reject'
                   when p_status = 'proposed' then 'back_to_proposed'
                   else 'draft' end;

  if p_status = 'active' then
    lbl := left('Sambit (micro-concept ' || p_micro_id || ')', 80);
    -- questions whose PRIMARY link is this micro-concept; secondary links never approve
    for x in
      select q.question_id, q.retired_at, v.status,
             (select f.flag_note from cms.cms_question_micro_concepts f where f.question_id = q.question_id and f.flagged
               order by f.flagged_at desc nulls last limit 1) as flag_note,
             exists (select 1 from cms.cms_question_micro_concepts f where f.question_id = q.question_id and f.flagged) as flagged
        from cms.cms_question_micro_concepts l
        join cms.cms_questions q on q.question_id = l.question_id
        join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version
       where l.micro_id = p_micro_id and l.role = 'primary'
       order by q.question_id
    loop
      if x.status = 'approved' then
        already := already || jsonb_build_object('question_id', x.question_id);
      elsif x.retired_at is not null then
        skipped := skipped || jsonb_build_object('question_id', x.question_id, 'reason', 'retired');
      elsif x.flagged then
        skipped := skipped || jsonb_build_object('question_id', x.question_id, 'reason', 'flagged: ' || coalesce(x.flag_note, ''));
      else
        ids := array_append(ids, x.question_id);
      end if;
    end loop;
    -- the existing audited path: each question in its own sub-transaction, every approval rule applies
    i := 1;
    while ids is not null and i <= cardinality(ids) loop
      chunk := ids[i : i + 99];
      r := cms.cms_approve_questions(chunk, coalesce(v_note, 'approved with micro-concept ' || p_micro_id), lbl);
      approved := approved || coalesce(r -> 'approved', '[]');
      already := already || coalesce(r -> 'already', '[]');
      skipped := skipped || coalesce((select jsonb_agg(jsonb_build_object('question_id', b ->> 'question_id', 'reason', b ->> 'reason'))
                                        from jsonb_array_elements(r -> 'blocked') b), '[]');
      i := i + 100;
    end loop;
    -- linked catalogue misconceptions: proposed or draft → active through the existing catalogue function (unchanged)
    for x in
      select c.misconception_id, c.status from cms.cms_micro_concept_misconceptions k
        join cms.cms_misconceptions c on c.misconception_id = k.misconception_id
       where k.micro_id = p_micro_id order by c.misconception_id
    loop
      if x.status = 'active' then
        mis_already := mis_already || to_jsonb(x.misconception_id);
      elsif x.status in ('proposed', 'draft') then
        perform cms.cms_set_catalogue_status('misconception', x.misconception_id, 'active', 'approved with micro-concept ' || p_micro_id);
        mis_approved := mis_approved || to_jsonb(x.misconception_id);
      else
        mis_skipped := mis_skipped || jsonb_build_object('misconception_id', x.misconception_id, 'reason', x.status);
      end if;
    end loop;
  end if;

  if decision <> 'reapprove' then
    update cms.cms_micro_concepts
       set status = p_status, updated_at = now(),
           approved_at = case when p_status = 'active' then now() else approved_at end,
           approved_by = case when p_status = 'active' then uid else approved_by end
     where micro_id = p_micro_id;
  end if;
  if decision <> 'reapprove' or jsonb_array_length(approved) > 0 or jsonb_array_length(mis_approved) > 0 then
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('catalogue', 'cms_micro_concepts', p_micro_id, 'edit_catalogue',
              coalesce(v_note, case decision when 'approve' then 'approved' when 'reapprove' then 'approved again (questions now approvable)'
                                           when 'reject' then 'rejected' when 'retire' then 'retired' when 'back_to_proposed' then 'back to proposed' else 'draft' end),
              jsonb_build_object('status', jsonb_build_object('before', m.status, 'after', p_status), 'decision', decision)
                || case when p_status = 'active' then jsonb_build_object(
                     'questions_approved', (select coalesce(jsonb_agg(a ->> 'question_id'), '[]') from jsonb_array_elements(approved) a),
                     'questions_skipped', skipped,
                     'misconceptions_approved', mis_approved) else '{}' end,
              uid, 'Sambit');
  end if;
  return jsonb_build_object('micro_id', p_micro_id, 'status_before', m.status, 'status', p_status, 'decision', decision,
                            'changed', decision <> 'reapprove' or jsonb_array_length(approved) > 0 or jsonb_array_length(mis_approved) > 0,
                            'approved', approved, 'already', already, 'skipped', skipped,
                            'misconceptions', jsonb_build_object('approved', mis_approved, 'already', mis_already, 'skipped', mis_skipped));
end;
$$;
revoke execute on function cms.cms_set_micro_concept_status(text, text, text) from public;
grant execute on function cms.cms_set_micro_concept_status(text, text, text) to authenticated;

-- ---------------------------------------------------------------- flag / clear one question link
create function cms.cms_flag_question_micro_concept(p_question_id text, p_micro_id text, p_flagged boolean, p_note text)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  l cms.cms_question_micro_concepts;
  v_note text := nullif(btrim(p_note), '');
begin
  if not cms.cms_is_admin(uid) then
    raise exception 'Only the CMS admin can flag questions.' using errcode = '42501';
  end if;
  if p_flagged is null then raise exception 'Say whether to flag or clear the flag.'; end if;
  select * into l from cms.cms_question_micro_concepts where question_id = p_question_id and micro_id = p_micro_id for update;
  if not found then raise exception '% is not linked to %.', p_question_id, p_micro_id; end if;
  if p_flagged and v_note is null then raise exception 'A flag needs a note.'; end if;
  if p_flagged and l.flagged and l.flag_note is not distinct from v_note then raise exception '% is already flagged on % with this note.', p_question_id, p_micro_id; end if;
  if not p_flagged and not l.flagged then raise exception '% is not flagged on %.', p_question_id, p_micro_id; end if;
  update cms.cms_question_micro_concepts
     set flagged = p_flagged,
         flag_note = case when p_flagged then v_note end,
         flagged_at = case when p_flagged then now() end,
         flagged_by = case when p_flagged then uid end,
         updated_at = now()
   where question_id = p_question_id and micro_id = p_micro_id;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
    values ('catalogue', 'cms_question_micro_concepts', p_question_id || ' · ' || p_micro_id, 'edit_catalogue',
            coalesce(v_note, case when p_flagged then 'flagged' else 'flag cleared' end),
            jsonb_build_object('flagged', jsonb_build_object('before', l.flagged, 'after', p_flagged),
                               'flag_note', jsonb_build_object('before', l.flag_note, 'after', case when p_flagged then v_note end)),
            uid, 'Sambit');
  return jsonb_build_object('question_id', p_question_id, 'micro_id', p_micro_id, 'flagged', p_flagged, 'flag_note', case when p_flagged then v_note end);
end;
$$;
revoke execute on function cms.cms_flag_question_micro_concept(text, text, boolean, text) from public;
grant execute on function cms.cms_flag_question_micro_concept(text, text, boolean, text) to authenticated;
