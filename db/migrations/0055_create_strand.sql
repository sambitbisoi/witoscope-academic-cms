-- English (Grammar) E1b: create a strand (Sambit 28 Nov 2026: Reading and Functional English from the Grammar sheet r31).
-- cms_save_curriculum creates chapters and topics but has no strand kind; this adds only that. Schema cms only; adds only.
--
--  cms_create_strand(p): { subject, code, name, sort?, reason?, by_label? } → strand <subject>-<code>. Admin only, after
--  the curriculum cut-over (like chapters and topics). Refuses an existing ID, code or name. Audited (create, before → after).
--  Strands are never deleted or renamed here; order per class stays in cms_strand_order via cms_save_order.

create function cms.cms_create_strand(p jsonb)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  subj text := p ->> 'subject';
  cd text := upper(btrim(coalesce(p ->> 'code', '')));
  nm text := btrim(coalesce(p ->> 'name', ''));
  rid text;
  a jsonb;
begin
  if not cms.cms_is_admin(uid) then
    raise exception 'Only the CMS admin can change the curriculum.' using errcode = '42501';
  end if;
  if coalesce((select c.value #>> '{}' from cms.cms_config c where c.key = 'curriculum_owner'), 'workbooks') <> 'cms' then
    raise exception 'Strands still come from the topic workbooks until the one-time cut-over (docs/curriculum-cutover.md).';
  end if;
  if subj is null or subj not in ('math', 'science', 'grammar') then raise exception 'Unknown subject "%".', coalesce(subj, 'null'); end if;
  if cd !~ '^[A-Z]{2,4}$' then raise exception 'A strand code is 2–4 capital letters (got "%").', cd; end if;
  if nm = '' then raise exception 'A strand needs a name.'; end if;
  rid := subj || '-' || cd;
  lock table cms.cms_strands in share row exclusive mode;
  if exists (select 1 from cms.cms_strands s where s.strand_id = rid or (s.subject = subj and lower(s.name) = lower(nm))) then
    raise exception 'Strand % ("%") already exists.', rid, nm;
  end if;
  insert into cms.cms_strands (strand_id, subject, code, name, sort)
    values (rid, subj, cd, nm, coalesce((p ->> 'sort')::int, (select coalesce(max(s.sort), 0) + 1 from cms.cms_strands s where s.subject = subj)));
  select to_jsonb(s) into a from cms.cms_strands s where s.strand_id = rid;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
    values ('catalogue', 'cms_strands', rid, 'create', coalesce(nullif(btrim(coalesce(p ->> 'reason', '')), ''), 'create strand'),
            (select jsonb_object_agg(k, jsonb_build_object('before', null, 'after', a -> k)) from jsonb_object_keys(a) k),
            uid, coalesce(nullif(btrim(coalesce(p ->> 'by_label', '')), ''), 'Sambit'));
  return jsonb_build_object('kind', 'strand', 'id', rid, 'action', 'create', 'changed', true);
end;
$$;
revoke execute on function cms.cms_create_strand(jsonb) from public;
grant execute on function cms.cms_create_strand(jsonb) to authenticated;
