-- Geometric pictures by script (Sambit, 18 Dec 2026, 17:23; design ~/WitoScope/CMS-updates/2026-12-18-image-feature-design/design.md §11,
-- decision 7). Reverses "Gemini draws every picture": a pure geometric picture is drawn by code from a JSON spec (written by a
-- Gemini Flash text call, checked against the description's numbers on the Mac, rendered SVG -> PNG in the shared style);
-- representative pictures (objects, people, animals, scenes) are drawn by Gemini as before. The blind check is unchanged.
-- Schema cms only; adds only, except:
--   * the CHECK cms_version_images_group_provenance is made WIDER (a group's picture may be source svg_render as well as
--     generated); every existing row still passes;
--   * cms_image_queue, cms_image_record and cms_image_panel are replaced with the same signatures (method passed through
--     and stored; the panel returns the new columns; the batch path records option descriptions too).
-- No existing row changes: the new columns are null on old rows (an old group picture is a Gemini one; old jobs have no method).
--
--  Pictures  cms_version_images: method (code | gemini), classification (geometric | representative) and its one-line reason
--            (method auto), spec (jsonb) and spec_sha (sha256 of the canonical spec JSON) of a code picture, route_note (why a
--            picture fell back to Gemini: no_template, a spec mismatch after one retry, a writer error).
--  Jobs      cms_image_jobs.method: auto (classify, then code or Gemini) | code (code unless no_template / mismatch) | gemini.
--            New rows default to auto; old rows stay null.
--  Media     cms_image_media_seed (internal) + cms_image_seed (Mac script, cms_owner, audited): the batch records every
--            picture description of a loaded group (question and, where the record gives them, the options) before drawing,
--            so a group whose drawing ends in an error is still image_status needs_image.

-- ---------------------------------------------------------------- columns
alter table cms.cms_version_images
  add column method                text check (method in ('code', 'gemini')),
  add column classification        text check (classification in ('geometric', 'representative')),
  add column classification_reason text check (classification_reason is null or length(classification_reason) <= 300),
  add column spec                  jsonb check (spec is null or (jsonb_typeof(spec) = 'object' and spec ? 'template')),
  add column spec_sha              text check (spec_sha ~ '^[0-9a-f]{64}$'),
  add column route_note            text check (route_note is null or length(route_note) <= 300);
alter table cms.cms_version_images add constraint cms_version_images_method_source check (
  (method is distinct from 'code' or (source = 'svg_render' and spec is not null and spec_sha is not null))
  and (method is distinct from 'gemini' or (source = 'generated' and spec is null)));
alter table cms.cms_version_images drop constraint cms_version_images_group_provenance;
alter table cms.cms_version_images add constraint cms_version_images_group_provenance check (
  group_pk is null or (source in ('generated', 'svg_render') and image_path is not null and image_path ~ '^figures/gen/' and description is not null
                       and sha256 is not null and width is not null and height is not null and check_state is not null and attempt_no is not null));

alter table cms.cms_image_jobs add column method text check (method in ('auto', 'code', 'gemini'));
alter table cms.cms_image_jobs alter column method set default 'auto';
-- a code redraw from an unchanged spec gives the same picture (same bytes, same path): it is kept, not drawn twice, and
-- the job that kept it lists it here (its checks may name it; a done job has a picture of its own or a kept one)
alter table cms.cms_image_jobs add column kept_image_ids bigint[] not null default '{}';

-- ---------------------------------------------------------------- media: the descriptions of a group, recorded once
/** The group's picture descriptions from p {question: text|null, options: {A: text, ...}}: each slot only where it has no
 *  description yet (Sambit's saved text wins). Returns the field diff ('{}' = nothing changed). Internal. */
create function cms.cms_image_media_seed(p_group bigint, p jsonb, p_by text)
  returns jsonb
  language plpgsql
  set search_path = ''
as $$
declare
  q text := nullif(btrim(p ->> 'question'), '');
  opts jsonb := '[]';
  k text;
  d text;
begin
  if p is null or jsonb_typeof(p) <> 'object' then return '{}'; end if;
  if q is not null and exists (select 1 from cms.cms_image_media m where m.group_pk = p_group and m.slot = 'question') then q := null; end if;
  if jsonb_typeof(p -> 'options') = 'object' then
    for k, d in select key, nullif(btrim(value #>> '{}'), '') from jsonb_each(p -> 'options') loop
      if d is not null and not exists (select 1 from cms.cms_image_media m where m.group_pk = p_group and m.slot = 'option' and m.option_key = k) then
        opts := opts || jsonb_build_array(jsonb_build_object('key', k, 'description', d));
      end if;
    end loop;
  end if;
  if q is null and jsonb_array_length(opts) = 0 then return '{}'; end if;
  return cms.cms_image_media_apply(null, p_group,
    case when q is not null then jsonb_build_object('question', jsonb_build_object('description', q)) else '{}'::jsonb end
    || case when jsonb_array_length(opts) > 0 then jsonb_build_object('options', opts) else '{}'::jsonb end, p_by);
end;
$$;
revoke execute on function cms.cms_image_media_seed(bigint, jsonb, text) from public;

/** Mac script (the batch, right after a group is loaded): record its picture descriptions so it shows needs_image before
 *  anything is drawn. p: {group_pk, run_id, descriptions: {question, options}, by_label, import_id?}. Audited when anything
 *  changed; a re-run changes nothing. */
create function cms.cms_image_seed(p jsonb)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  gpk bigint := (p ->> 'group_pk')::bigint;
  g cms.cms_discovery_groups;
  prob text;
  diff jsonb;
  v_by text := coalesce(nullif(btrim(p ->> 'by_label'), ''), 'images:seed');
begin
  perform cms.cms_image_assert_script();
  select * into g from cms.cms_discovery_groups where group_pk = gpk for update;
  if not found then raise exception 'Discovery group % does not exist.', gpk; end if;
  if g.run_id is distinct from p ->> 'run_id' then raise exception 'Group % is not of run %.', gpk, p ->> 'run_id'; end if;
  prob := cms.cms_image_target_problem(null, gpk);
  if prob is not null then return jsonb_build_object('changed', false, 'reason', prob); end if;
  diff := cms.cms_image_media_seed(gpk, p -> 'descriptions', v_by);
  if diff = '{}' then return jsonb_build_object('changed', false, 'image_status', g.image_status); end if;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_label, import_id)
    values ('image', 'cms_image_media', cms.cms_image_target_label(null, gpk), 'image_media', 'picture descriptions recorded when the batch loaded the group',
            jsonb_build_object('group_pk', gpk, 'descriptions', diff), v_by, (p ->> 'import_id')::bigint);
  return jsonb_build_object('changed', true, 'image_status', cms.cms_image_refresh(null, gpk));
end;
$$;
revoke execute on function cms.cms_image_seed(jsonb) from public;

-- ---------------------------------------------------------------- admin: queue with a method (Regenerate dialog: Auto / Code / Gemini)
create or replace function cms.cms_image_queue(p jsonb)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  vid bigint := (p ->> 'version_id')::bigint;
  gpk bigint := (p ->> 'group_pk')::bigint;
  sc text := coalesce(p ->> 'scope', 'all');
  keys text[];
  prob text;
  diff jsonb;
  snap jsonb;
  jid bigint;
  model text := nullif(btrim(p ->> 'image_model'), '');
  meth text := coalesce(nullif(btrim(p ->> 'method'), ''), 'auto');
begin
  if not cms.cms_is_admin(uid) then raise exception 'Only the CMS admin can queue pictures.' using errcode = '42501'; end if;
  prob := cms.cms_image_target_problem(vid, gpk);
  if prob is not null then raise exception 'No pictures here: %.', prob; end if;
  if vid is not null then raise exception 'Pictures of bank questions are not in this build (discovery groups only).'; end if;
  if sc not in ('all', 'question', 'options') then raise exception 'Scope % is not all, question or options.', sc; end if;
  if meth not in ('auto', 'code', 'gemini') then raise exception 'Method % is not auto, code or gemini.', meth; end if;
  if model is not null and model !~ '^gemini-[a-z0-9.-]+$' then raise exception 'Image model % is not a Gemini model id.', model; end if;
  perform 1 from cms.cms_discovery_groups where group_pk = gpk for update;
  if exists (select 1 from cms.cms_image_jobs j where j.group_pk = gpk and j.status in ('queued', 'running')) then
    raise exception 'A picture job for this group is already queued or running.';
  end if;
  diff := cms.cms_image_media_apply(vid, gpk, p, 'Sambit');
  select array_agg(upper(btrim(x)) order by 1) into keys from jsonb_array_elements_text(coalesce(p -> 'option_keys', '[]')) x;
  if sc = 'question' and not exists (select 1 from cms.cms_image_media m where m.group_pk = gpk and m.slot = 'question') then
    raise exception 'The question picture has no description yet.';
  end if;
  if sc = 'options' then
    if coalesce(array_length(keys, 1), 0) = 0 then raise exception 'Choose the options to regenerate.'; end if;
    if exists (select 1 from unnest(keys) k where not exists (select 1 from cms.cms_image_media m where m.group_pk = gpk and m.slot = 'option' and m.option_key = k)) then
      raise exception 'Every chosen option needs a picture description first.';
    end if;
  end if;
  if not exists (select 1 from cms.cms_image_media m where m.group_pk = gpk) then raise exception 'Nothing to draw: add a description first.'; end if;
  snap := jsonb_build_object(
    'question', (select m.description from cms.cms_image_media m where m.group_pk = gpk and m.slot = 'question'),
    'options', coalesce((select jsonb_object_agg(m.option_key, m.description) from cms.cms_image_media m where m.group_pk = gpk and m.slot = 'option'), '{}'));
  insert into cms.cms_image_jobs (group_pk, scope, option_keys, descriptions, image_model, method, origin, estimate_usd, requested_by, requested_label)
    values (gpk, sc, case when sc = 'options' then keys end, snap, model, meth, 'button', (p ->> 'estimate_usd')::numeric, uid, 'Sambit')
    returning job_id into jid;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
    values ('image', 'cms_image_jobs', cms.cms_image_target_label(vid, gpk), 'image_job', nullif(btrim(p ->> 'note'), ''),
            jsonb_build_object('job_id', jid, 'group_pk', gpk, 'scope', sc, 'option_keys', keys, 'image_model', model, 'method', meth, 'estimate_usd', p -> 'estimate_usd')
              || case when diff = '{}' then '{}'::jsonb else jsonb_build_object('descriptions', diff) end,
            uid, 'Sambit');
  return jsonb_build_object('job_id', jid, 'image_status', cms.cms_image_refresh(vid, gpk));
end;
$$;
revoke execute on function cms.cms_image_queue(jsonb) from public;
grant execute on function cms.cms_image_queue(jsonb) to authenticated;

-- ---------------------------------------------------------------- scripts: record a result with its method, spec and classification
create or replace function cms.cms_image_record(p jsonb)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  jid bigint := (p ->> 'job_id')::bigint;
  j cms.cms_image_jobs;
  gpk bigint;
  prob text;
  im jsonb;
  ck jsonb;
  new_id bigint;
  paths text[];
  ids bigint[];
  n_img int := 0;
  n_chk int := 0;
  n_kept int := 0;
  res text := p ->> 'result';
  v_by text := coalesce(nullif(btrim(p ->> 'by_label'), ''), 'images');
  first_path text := p -> 'images' -> 0 ->> 'image_path';
  media_diff jsonb := '{}';
begin
  perform cms.cms_image_assert_script();
  if res not in ('auto_checked', 'failed') then raise exception 'Result % is not auto_checked or failed.', coalesce(res, 'null'); end if;
  -- a result already recorded is a no-op (re-running the load or the record); a running job is always closed below, even
  -- when a code picture comes back byte-identical (same spec, same path): that picture is kept, not inserted twice
  if first_path is not null and exists (select 1 from cms.cms_version_images i where i.image_path = first_path)
     and (jid is null or not exists (select 1 from cms.cms_image_jobs x where x.job_id = jid and x.status = 'running')) then
    return jsonb_build_object('changed', false, 'reason', 'already recorded');
  end if;
  if jid is not null then
    select * into j from cms.cms_image_jobs where job_id = jid for update;
    if not found then raise exception 'Picture job % does not exist.', jid; end if;
    if j.status <> 'running' then raise exception 'Job % is % (not running); its result is not recorded.', jid, j.status; end if;
    gpk := j.group_pk;
  else
    if p ->> 'origin' is distinct from 'batch' then raise exception 'A result without a job must have origin batch.'; end if;
    gpk := (p ->> 'group_pk')::bigint;
    prob := cms.cms_image_target_problem(null, gpk);
    if prob is not null then raise exception 'No pictures here: %.', prob; end if;
    if exists (select 1 from cms.cms_image_jobs x where x.group_pk = gpk and x.status in ('queued', 'running')) then
      raise exception 'Group % has a queued or running picture job; the batch result is not recorded.', gpk;
    end if;
    -- the batch's descriptions become the group's media (only where none exists: Sambit's saved text wins)
    media_diff := cms.cms_image_media_seed(gpk, p -> 'descriptions', v_by);
    insert into cms.cms_image_jobs (group_pk, scope, option_keys, descriptions, image_model, method, origin, run_id, status, started_at, lease_by, lease_until, requested_label)
      values (gpk, coalesce(p ->> 'scope', 'question'), null, coalesce(p -> 'descriptions', '{}'), nullif(p ->> 'image_model', ''),
              coalesce(nullif(p ->> 'method', ''), 'auto'), 'batch', p ->> 'run_id',
              'running', now(), v_by, now() + interval '5 minutes', v_by)
      returning * into j;
    jid := j.job_id;
  end if;
  -- images: attempt by attempt; a slot's new picture makes the earlier current one 'previous'
  for im in select * from jsonb_array_elements(coalesce(p -> 'images', '[]')) order by ((value ->> 'attempt_no')::int) loop
    -- the same picture again (a code redraw from an unchanged spec): keep it, make it the slot's current one
    if exists (select 1 from cms.cms_version_images i where i.image_path = im ->> 'image_path') then
      if not exists (select 1 from cms.cms_version_images i where i.image_path = im ->> 'image_path' and i.group_pk = gpk
                       and i.slot = im ->> 'slot' and i.option_key is not distinct from nullif(im ->> 'option_key', '')) then
        raise exception 'Picture % belongs to another group or slot.', im ->> 'image_path';
      end if;
      update cms.cms_version_images set state = 'previous'
       where group_pk = gpk and state = 'current' and slot = im ->> 'slot' and option_key is not distinct from nullif(im ->> 'option_key', '')
         and image_path <> im ->> 'image_path';
      update cms.cms_version_images set state = 'current' where image_path = im ->> 'image_path' returning image_id into new_id;
      update cms.cms_image_jobs set kept_image_ids = array_append(kept_image_ids, new_id) where job_id = jid and not new_id = any(kept_image_ids);
      n_kept := n_kept + 1;
      continue;
    end if;
    update cms.cms_version_images set state = 'previous'
     where group_pk = gpk and state = 'current' and slot = im ->> 'slot' and option_key is not distinct from nullif(im ->> 'option_key', '');
    insert into cms.cms_version_images (group_pk, slot, option_key, image_path, source, state, provider, model, prompt_sha, cost_usd, description,
                                        style_version, style_sha, width, height, sha256, check_state, attempt_no, job_id, by_label, note,
                                        method, classification, classification_reason, spec, spec_sha, route_note)
      values (gpk, im ->> 'slot', nullif(im ->> 'option_key', ''), im ->> 'image_path',
              case when im ->> 'method' = 'code' then 'svg_render' else 'generated' end, 'current',
              case when im ->> 'method' = 'code' then 'svg' else 'vertex' end, im ->> 'model', im ->> 'prompt_sha',
              coalesce((im ->> 'cost_usd')::numeric, 0), im ->> 'description', im ->> 'style_version', im ->> 'style_sha',
              (im ->> 'width')::int, (im ->> 'height')::int, im ->> 'sha256', coalesce(im ->> 'check_state', case when res = 'auto_checked' then 'auto_checked' else 'failed' end),
              (im ->> 'attempt_no')::int, jid, v_by, nullif(im ->> 'note', ''),
              coalesce(nullif(im ->> 'method', ''), 'gemini'), nullif(im ->> 'classification', ''), left(nullif(btrim(im ->> 'classification_reason'), ''), 300),
              case when im ->> 'method' = 'code' then im -> 'spec' end, case when im ->> 'method' = 'code' then im ->> 'spec_sha' end,
              left(nullif(btrim(im ->> 'route_note'), ''), 300))
      returning image_id into new_id;
    n_img := n_img + 1;
  end loop;
  -- earlier attempts' pictures of a slot that the later attempt replaced are 'previous' with check_state failed
  update cms.cms_version_images i set check_state = 'failed'
   where i.job_id = jid and i.state = 'previous' and i.check_state <> 'failed';
  for ck in select * from jsonb_array_elements(coalesce(p -> 'checks', '[]')) loop
    select array_agg(x) into paths from jsonb_array_elements_text(coalesce(ck -> 'image_paths', '[]')) x;
    select array_agg(i.image_id order by i.image_id) into ids from cms.cms_version_images i where i.image_path = any(coalesce(paths, '{}'));
    if coalesce(array_length(ids, 1), 0) <> coalesce(array_length(paths, 1), 0) then raise exception 'A check names a picture that is not in this result.'; end if;
    insert into cms.cms_image_checks (job_id, attempt_no, group_pk, image_ids, model, prompt_sha, shown_order, confusing, issues, picked, key, match, verdict, reason, cost_usd)
      values (jid, (ck ->> 'attempt_no')::int, gpk, coalesce(ids, '{}'), ck ->> 'model', ck ->> 'prompt_sha',
              coalesce((select array_agg(x) from jsonb_array_elements_text(coalesce(ck -> 'shown_order', '[]')) x), '{}'),
              (ck ->> 'confusing')::boolean, coalesce(ck -> 'issues', '[]'), ck ->> 'picked', ck ->> 'key', (ck ->> 'match')::boolean, ck ->> 'verdict',
              ck ->> 'reason', coalesce((ck ->> 'cost_usd')::numeric, 0));
    n_chk := n_chk + 1;
  end loop;
  update cms.cms_image_jobs set status = case when res = 'auto_checked' then 'done' else 'failed' end, result = res, reason = nullif(btrim(p ->> 'reason'), ''),
         attempts = coalesce((p ->> 'attempts')::int, attempts), cost_usd = coalesce((p ->> 'cost_usd')::numeric, cost_usd), finished_at = now(),
         lease_until = null, lease_by = case when status = 'running' then lease_by end
   where job_id = jid;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_label, import_id)
    values ('image', 'cms_image_jobs', cms.cms_image_target_label(null, gpk), 'image_generated', nullif(btrim(p ->> 'reason'), ''),
            jsonb_build_object('job_id', jid, 'group_pk', gpk, 'result', res, 'images', n_img, 'kept', n_kept, 'checks', n_chk, 'cost_usd', p -> 'cost_usd', 'origin', j.origin,
                               'methods', (select jsonb_object_agg(coalesce(x ->> 'method', 'gemini'), 1) from jsonb_array_elements(coalesce(p -> 'images', '[]')) x))
              || case when media_diff = '{}' then '{}'::jsonb else jsonb_build_object('descriptions', media_diff) end,
            v_by, (p ->> 'import_id')::bigint);
  return jsonb_build_object('changed', true, 'job_id', jid, 'images', n_img, 'kept', n_kept, 'checks', n_chk, 'image_status', cms.cms_image_refresh(null, gpk));
end;
$$;
revoke execute on function cms.cms_image_record(jsonb) from public;

-- ---------------------------------------------------------------- admin: the panel shows each picture's method, classification and spec
create or replace function cms.cms_image_panel(p_group bigint)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
as $$
begin
  if not cms.cms_is_admin(cms.cms_current_uid()) then raise exception 'Only the CMS admin can see pictures.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'group_pk', p_group,
    'image_status', (select g.image_status from cms.cms_discovery_groups g where g.group_pk = p_group),
    'media', coalesce((select jsonb_agg(jsonb_build_object('slot', m.slot, 'option_key', m.option_key, 'description', m.description, 'alt_text', m.alt_text,
                                                           'updated_at', m.updated_at) order by m.slot desc, m.option_key)
                         from cms.cms_image_media m where m.group_pk = p_group), '[]'),
    'images', coalesce((select jsonb_agg(jsonb_build_object('image_id', i.image_id, 'slot', i.slot, 'option_key', i.option_key, 'state', i.state,
                                                            'check_state', i.check_state, 'image_path', i.image_path, 'width', i.width, 'height', i.height,
                                                            'model', i.model, 'description', i.description, 'style_version', i.style_version,
                                                            'attempt_no', i.attempt_no, 'job_id', i.job_id, 'cost_usd', i.cost_usd, 'note', i.note,
                                                            'source', i.source, 'method', i.method, 'classification', i.classification,
                                                            'classification_reason', i.classification_reason, 'spec', i.spec, 'spec_sha', i.spec_sha, 'route_note', i.route_note,
                                                            'created_at', i.created_at) order by i.image_id desc)
                          from cms.cms_version_images i where i.group_pk = p_group), '[]'),
    'checks', coalesce((select jsonb_agg(jsonb_build_object('check_id', c.check_id, 'job_id', c.job_id, 'attempt_no', c.attempt_no, 'verdict', c.verdict,
                                                            'confusing', c.confusing, 'issues', c.issues, 'picked', c.picked, 'key', c.key, 'match', c.match,
                                                            'reason', c.reason, 'model', c.model, 'image_ids', c.image_ids, 'created_at', c.created_at) order by c.check_id desc)
                          from cms.cms_image_checks c where c.group_pk = p_group), '[]'),
    'jobs', coalesce((select jsonb_agg(jsonb_build_object('job_id', j.job_id, 'scope', j.scope, 'option_keys', j.option_keys, 'status', j.status,
                                                          'result', j.result, 'reason', j.reason, 'origin', j.origin, 'image_model', j.image_model, 'method', j.method, 'kept', cardinality(j.kept_image_ids),
                                                          'attempts', j.attempts, 'estimate_usd', j.estimate_usd, 'cost_usd', j.cost_usd,
                                                          'created_at', j.created_at, 'started_at', j.started_at, 'finished_at', j.finished_at,
                                                          'lease_by', j.lease_by) order by j.job_id desc)
                        from (select * from cms.cms_image_jobs x where x.group_pk = p_group order by x.job_id desc limit 10) j), '[]'),
    'worker', (select jsonb_build_object('worker_id', w.worker_id, 'heartbeat_at', w.heartbeat_at, 'alive', w.stopped_at is null and w.heartbeat_at > now() - interval '90 seconds')
                 from cms.cms_image_workers w order by w.heartbeat_at desc limit 1));
end;
$$;
revoke execute on function cms.cms_image_panel(bigint) from public;
grant execute on function cms.cms_image_panel(bigint) to authenticated;
