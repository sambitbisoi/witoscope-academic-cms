-- Images pilot, step 3 (Sambit, 18 Dec 2026): Restore a group's earlier picture. Schema cms only.
-- Adds one audited admin function and widens the audit action list by one value ('image_restore'; every existing value
-- kept). No existing row changes; no other function, view, policy or trigger changes.
--
--  cms_image_restore(image, note)  (authenticated, admin only, audited)
--     The picture must be a discovery group's earlier picture (state 'previous') that is not rejected. Per slot (the question
--     picture, or one option's picture): the slot's current picture becomes 'previous' and this one 'current', with its own
--     check state kept (auto_checked / failed / approved). Refused while a picture job of the group is queued or running.
--     The group's image_status is recomputed (so the Accept block of 0078 follows). One cms_reviews row (action
--     image_restore) with the before -> after picture of the slot.

alter table cms.cms_reviews drop constraint cms_reviews_action_check;
alter table cms.cms_reviews add constraint cms_reviews_action_check check (action in (
  'submit', 'approve', 'reject', 'typo_fix', 'retire', 'restore', 'edit_catalogue', 'import_replace_draft',
  'edit_draft', 'new_version', 'withdraw', 'create', 'remove_book_material', 'override_near_copy', 'import_update',
  'decline_override', 'review_status', 'originality_check', 'reorder', 'science_row', 'science_review', 'science_rationalise',
  'derived_update', 'held_out', 'held_out_place', 'held_out_discard',
  'course_save', 'course_status', 'course_upload', 'course_clone', 'course_copy',
  'gen_run_open', 'gen_run_close', 'gen_rollback',
  'image_brief', 'image_set', 'image_check', 'image_undo', 'image_run',
  'lease_take', 'lease_takeover', 'lease_release',
  'keys_reserve', 'keys_close', 'keys_import',
  'grammar_concept', 'twin_group',
  'passage_recheck',
  'image_media', 'image_job', 'image_job_cancel', 'image_generated', 'image_job_failed', 'image_approve', 'image_reject',
  'image_restore'));

create function cms.cms_image_restore(p_image bigint, p_note text default null)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  i cms.cms_version_images;
  cur cms.cms_version_images;
begin
  if not cms.cms_is_admin(uid) then raise exception 'Only the CMS admin can restore pictures.' using errcode = '42501'; end if;
  select * into i from cms.cms_version_images where image_id = p_image for update;
  if not found then raise exception 'Picture % does not exist.', p_image; end if;
  if i.group_pk is null then raise exception 'Picture % is not a discovery group''s picture.', p_image; end if;
  if i.check_state is null then raise exception 'Picture % was not made by the image generator.', p_image; end if;
  if i.state = 'current' then return jsonb_build_object('changed', false, 'image_id', p_image, 'state', 'current'); end if;
  if i.state <> 'previous' then raise exception 'Picture % is %, not an earlier picture.', p_image, i.state; end if;
  if i.check_state = 'rejected' then raise exception 'Picture % was rejected; it cannot be restored.', p_image; end if;
  if (select g.status from cms.cms_discovery_groups g where g.group_pk = i.group_pk) = 'rejected' then
    raise exception 'The group of picture % is rejected.', p_image;
  end if;
  if exists (select 1 from cms.cms_image_jobs j where j.group_pk = i.group_pk and j.status in ('queued', 'running')) then
    raise exception 'A picture job for this group is queued or running; wait for it or cancel it.';
  end if;
  select * into cur from cms.cms_version_images c
   where c.group_pk = i.group_pk and c.state = 'current' and c.slot = i.slot and c.option_key is not distinct from i.option_key
   for update;
  update cms.cms_version_images set state = 'previous' where image_id = cur.image_id;
  update cms.cms_version_images set state = 'current' where image_id = p_image;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
    values ('image', 'cms_version_images', cms.cms_image_target_label(null, i.group_pk), 'image_restore', nullif(btrim(p_note), ''),
            jsonb_build_object('group_pk', i.group_pk, 'slot', i.slot, 'option_key', i.option_key,
                               'current', jsonb_build_object('before', case when cur.image_id is null then null else
                                                               jsonb_build_object('image_id', cur.image_id, 'image_path', cur.image_path, 'model', cur.model, 'check_state', cur.check_state) end,
                                                             'after', jsonb_build_object('image_id', i.image_id, 'image_path', i.image_path, 'model', i.model, 'check_state', i.check_state))),
            uid, 'Sambit');
  return jsonb_build_object('changed', true, 'image_id', p_image, 'replaced', cur.image_id, 'check_state', i.check_state,
                            'image_status', cms.cms_image_refresh(null, i.group_pk));
end;
$$;
revoke execute on function cms.cms_image_restore(bigint, text) from public;
grant execute on function cms.cms_image_restore(bigint, text) to authenticated;
