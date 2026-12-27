-- The work lease is never shortened by its own holder (Sambit, 27 Dec 2026). Schema cms only; no table or row changes.
--
-- Found on real 27 Dec: a CMS session holds the lease for, say, 120 min (`npm run lease -- take --minutes 120`) and runs
-- load scripts under it (CMS_LEASE_HOLDER). Each script re-took the lease with its own 15 min and heart-beat it at 15 min,
-- so the session's lease was cut to 15 min and lapsed when the session's own renewals were further apart.
--
-- Now a renewal by the same holder (cms_take_lease while the holder's lease is live, and cms_heartbeat_lease) sets
-- expires_at = greatest(the current expiry, now() + minutes): it extends or keeps the lease, never shortens it. A new
-- lease and a take-over of an expired one are unchanged (now() + minutes). Scripts keep their 5-minute heartbeat, so a
-- lease stays renewed while a script runs. To end a lease early, release it.
--
-- Both bodies are 0051's text with only that change. CREATE OR REPLACE keeps the grants (0051).

create or replace function cms.cms_take_lease(p jsonb)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  who text := cms.cms_gen_caller();
  h text := nullif(btrim(p->>'holder'), '');
  k text := p->>'kind';
  mins int := coalesce((p->>'minutes')::int, 15);
  l cms.cms_work_lease;
  how text;
begin
  if who is null then raise exception 'Only the CMS admin or a Mac script session can take the work lease.' using errcode = '42501'; end if;
  if h is null then raise exception 'The lease needs a holder name.'; end if;
  if k is null or k not in ('gen_import', 'cms_session', 'route_a_collect', 'script') then raise exception 'Lease kind % is not gen_import, cms_session, route_a_collect or script.', coalesce(k, 'null'); end if;
  if mins < 1 or mins > 240 then raise exception 'A lease lasts 1 to 240 minutes (got %).', mins; end if;
  select * into l from cms.cms_work_lease where lease_id for update;
  if l.holder is not null and l.expires_at > now() and l.holder <> h then
    raise exception 'The CMS is busy: % (%) holds the write lease since %; it expires at % unless renewed.',
      l.holder, l.kind, to_char(l.taken_at at time zone 'Asia/Kolkata', 'DD Mon HH24:MI'), to_char(l.expires_at at time zone 'Asia/Kolkata', 'HH24:MI')
      using errcode = '55P03';
  end if;
  how := case when l.holder = h and l.expires_at > now() then 'renewed' when l.holder is not null then 'takeover' else 'new' end;
  update cms.cms_work_lease set holder = h, kind = k, note = coalesce(nullif(btrim(p->>'note'), ''), case when how = 'renewed' then l.note end),
         taken_by = case when how = 'renewed' then l.taken_by else who end, taken_at = case when how = 'renewed' then l.taken_at else now() end,
         heartbeat_at = now(),
         expires_at = case when how = 'renewed' then greatest(l.expires_at, now() + make_interval(mins => mins)) else now() + make_interval(mins => mins) end
   where lease_id returning * into l;
  if how <> 'renewed' then
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('lease', 'cms_work_lease', 'lease', case when how = 'new' then 'lease_take' else 'lease_takeover' end, l.note,
              jsonb_build_object('kind', k, 'expires_at', l.expires_at, 'taken_by', who), case when who = 'admin' then cms.cms_current_uid() end, h);
  end if;
  return jsonb_build_object('taken', how, 'lease', cms.cms_lease_json(l));
end;
$$;

-- Keeps the holder's lease alive: at least p_minutes from now (default 15), never shorter than it already is.
-- Raises if the holder no longer holds it.
create or replace function cms.cms_heartbeat_lease(p_holder text, p_minutes int default 15)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  l cms.cms_work_lease;
begin
  if cms.cms_gen_caller() is null then raise exception 'Only the CMS admin or a Mac script session can renew the work lease.' using errcode = '42501'; end if;
  if p_minutes < 1 or p_minutes > 240 then raise exception 'A lease lasts 1 to 240 minutes (got %).', p_minutes; end if;
  update cms.cms_work_lease set heartbeat_at = now(), expires_at = greatest(expires_at, now() + make_interval(mins => p_minutes))
   where lease_id and holder = p_holder and expires_at > now() returning * into l;
  if not found then raise exception 'Lost the work lease: % no longer holds it.', p_holder using errcode = '55P03'; end if;
  return cms.cms_lease_json(l);
end;
$$;
