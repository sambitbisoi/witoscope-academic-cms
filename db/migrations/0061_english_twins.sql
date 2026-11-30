-- Q47 (Sambit, 30 Nov 2026; draft ContentResearch/English/Generation/runs/EXTRAS02-C6/CMS-QUEUE-english-twin-clone.md): English
-- twin groups, the English clone key and "extra". Schema cms only; adds only (CHECKs only made wider). Science and Math unchanged.
--
--  cms_questions      twin_group_id  text, TG-…: near-copies on the same primary concept share it (English only)
--                     is_extra       a surplus passing question, imported as a twin of the one kept for its slot (English only)
--                     Both are on the question (as clone_batch_id), not the version: changing them is not a new version.
--  clone key          English branch of cms_english_derived.clone_key = primary (central) concept + question level + item type,
--                     plain text "GT0085-C02|L4|IT1" (was md5 of central + item type + setting). Computed, so it follows every
--                     edit; cms_question_list.clone_key reads it. Math and Science clone keys are unchanged.
--  cms_question_list  twin_group_id and is_extra appended
--  cms_set_twins(p)   {by_label?, reason?, items: [{question_id, twin_group_id (null = none), is_extra}]}: sets them on English
--                     questions (not retired); one audit row per change ('twin_group', before → after). Callers: the CMS admin,
--                     gen:import (cms_gen_writer / cms_owner, after its batches) and the back-fill script.

alter table cms.cms_questions
  add column twin_group_id text check (twin_group_id ~ '^TG-[A-Za-z0-9._-]{1,60}$'),
  add column is_extra boolean not null default false;
alter table cms.cms_questions add constraint cms_questions_twins_english check ((twin_group_id is null and not is_extra) or subject = 'grammar');
create index cms_questions_twin_group on cms.cms_questions (twin_group_id) where twin_group_id is not null;

create or replace view cms.cms_english_derived with (security_invoker = true) as
select v.version_id, v.question_id, v.version_no,
       mk.n as markers, mk.list as marker_list,
       sb.band as steps_band,
       case when v.reading is null and sb.band is null then null else greatest(coalesce(v.reading, 0), coalesce(sb.band, 0)) end as load,
       case when v.reading is null and sb.band is null then null
            when v.reading is not null and v.reading >= coalesce(sb.band, 0) then 'reading' else 'multi_step' end as load_driver,
       case when exists (select 1 from cms.cms_version_wrong_answers w where w.version_id = v.version_id and w.tag = 'misconception') then 2
            when exists (select 1 from cms.cms_version_wrong_answers w where w.version_id = v.version_id and w.tag = 'shortcut') then 1 else 0 end as trap_level,
       null::text as primary_row_id,
       -- 0061 (Q47): primary (central) concept + question level + item type, e.g. GT0085-C02|L4|IT1 (no setting)
       case when v.item_type_id is null or cc.ids is null or v.question_level is null then null::text
            else cc.ids || '|L' || v.question_level || '|' || v.item_type_id end as clone_key,
       cc.ids as central_concepts, v.item_type_id
  from cms.cms_question_versions v
  join cms.cms_questions q on q.question_id = v.question_id and q.subject = 'grammar'
  left join lateral (select string_agg(c.concept_id, '+' order by c.concept_id) as ids from cms.cms_version_concepts c
                      where c.version_id = v.version_id and c.involvement = 1.0) cc on true
  left join lateral (
    select (b ->> 'band')::int as band
      from cms.cms_config c, jsonb_array_elements(c.value) b
     where c.key = 'science_steps_bands' and v.steps >= (b ->> 'min')::int and (b ->> 'max' is null or v.steps <= (b ->> 'max')::int)
     limit 1) sb on true
  cross join lateral (
    select count(*)::int as n, coalesce(array_agg(m.label order by m.ord), '{}') as list
      from (values (1, '2+ concepts tested', (select count(*) from cms.cms_version_concepts c where c.version_id = v.version_id) >= 2),
                   (2, 'Steps ≥ 3', coalesce(v.steps >= 3, false)),
                   (3, 'Inhibition 3', coalesce(v.inhibition = 3, false)),
                   (4, 'Hidden idea', coalesce(v.has_hidden_idea, false)),
                   (5, 'Rare setting', coalesce(v.setting_familiarity = 'Rare', false))) as m(ord, label, hit)
     where m.hit) mk;

create or replace view cms.cms_question_list with (security_invoker = true) as
select q.question_id, q.bank, q.subject, q.file_key, q.chapter_id, q.topic_id, q.class, q.class_override, q.typical_set_id,
       q.pattern_id, q.clone_batch_id, q.current_version, q.approved_version, q.retired_at, v.version_id, v.status, v.text,
       v.format, v.math_difficulty, v.tier, v.strategy, v.load, v.trap_level, v.created_from, v.created_at as version_created_at,
       g.use as gold_use,
       q.bank = 'production' and q.retired_at is null and (v.status <> 'rejected' or q.approved_version is not null) as counted,
       q.level, coalesce(q.level, q.class) as effective_level, q.setting_id,
       case when q.subject = 'science' then sd.clone_key
            when q.subject = 'grammar' then ed.clone_key
            when q.pattern_id is null or v.attributes_pending then null::text
            else md5(concat_ws('|', q.pattern_id, v.math_difficulty, v.is_pure_fact, v.reading, v.has_irrelevant_info, v.steps, v.working_memory,
                               v.inhibition, v.visual, v.strategy, v.strategy_type, v.strategy_type_2, v.insight_id,
                               (select string_agg(c.part_label || ':' || c.concept_id || ':' || c.involvement::text, ',' order by c.part_label, c.concept_id)
                                  from cms.cms_version_concepts c where c.version_id = v.version_id)))
       end as clone_key,
       v.attributes_pending, v.originality_pending, v.image_status = 'needs_image' as image_pending,
       v.import_id, case when v.created_from = 'upload' then i.file_path end as upload_file,
       case when v.created_from = 'upload' then i.started_at end as uploaded_at,
       -- 0042 (Q29/Q34): Science question type and markers, for Browse filters (columns appended; Math rows get null)
       v.science_question_type, coalesce(sd.markers, ed.markers) as markers,
       -- 0056 (E3): English question level and item type (appended; null on Math and Science rows)
       v.question_level, v.item_type_id,
       -- 0061 (Q47): English twin group and "extra" (appended)
       q.twin_group_id, q.is_extra
from cms.cms_questions q
join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version
left join cms.cms_gold_meta g on g.question_id = q.question_id
left join cms.cms_imports i on i.import_id = v.import_id
left join cms.cms_science_derived sd on sd.version_id = v.version_id
left join cms.cms_english_derived ed on ed.version_id = v.version_id;

-- ---------------------------------------------------------------- audit action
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
  'grammar_concept', 'twin_group'));

-- ---------------------------------------------------------------- set twin groups / extra
create function cms.cms_set_twins(p jsonb)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  it jsonb;
  q cms.cms_questions;
  tg text;
  ex boolean;
  lbl text := coalesce(nullif(btrim(p ->> 'by_label'), ''), case cms.cms_gen_caller() when 'admin' then 'Sambit' else 'twins' end);
  n_set int := 0; n_same int := 0;
  skipped jsonb := '[]';
begin
  if cms.cms_gen_caller() is null then raise exception 'Only the CMS admin or a Mac import session can set twin groups.' using errcode = '42501'; end if;
  for it in select * from jsonb_array_elements(coalesce(p -> 'items', '[]')) loop
    select * into q from cms.cms_questions where question_id = it ->> 'question_id' for update;
    tg := nullif(btrim(coalesce(it ->> 'twin_group_id', '')), '');
    ex := coalesce((it ->> 'is_extra')::boolean, false);
    if q.question_id is null or q.subject <> 'grammar' or q.retired_at is not null then
      skipped := skipped || jsonb_build_object('question_id', it ->> 'question_id', 'why',
        case when q.question_id is null then 'not in the CMS' when q.subject <> 'grammar' then 'not an English question' else 'retired' end);
      q := null; continue;
    end if;
    if tg is not null and tg !~ '^TG-[A-Za-z0-9._-]{1,60}$' then raise exception 'Twin group "%" of % is not TG-….', tg, q.question_id; end if;
    if ex and tg is null then raise exception '% is an extra, so it needs its twin group.', q.question_id; end if;
    if q.twin_group_id is not distinct from tg and q.is_extra = ex then n_same := n_same + 1; q := null; continue; end if;
    update cms.cms_questions set twin_group_id = tg, is_extra = ex where question_id = q.question_id;
    insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
      values ('question_version', 'cms_questions', q.question_id, 'twin_group', nullif(btrim(coalesce(p ->> 'reason', '')), ''),
              jsonb_build_object('twin_group_id', jsonb_build_object('before', q.twin_group_id, 'after', tg),
                                 'is_extra', jsonb_build_object('before', q.is_extra, 'after', ex)), cms.cms_current_uid(), lbl);
    n_set := n_set + 1; q := null;
  end loop;
  return jsonb_build_object('set', n_set, 'unchanged', n_same, 'skipped', skipped);
end;
$$;
revoke execute on function cms.cms_set_twins(jsonb) from public;
grant execute on function cms.cms_set_twins(jsonb) to authenticated, cms_gen_writer;
