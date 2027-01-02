-- Review screen + display mapping (Sambit's unattended brief, 2 Jan 2027; choices in CMS-updates/2027-01-02-review-screen/decisions.md).
-- Schema cms only. Adds only: two new tables, two views and new functions. No existing table, view, CHECK, function or row changes.
--
--  Tables   cms_display_map_uploads   one row per saved upload of a subject's display mapping (file name, counts, skipped IDs);
--                                     exactly one is current per subject. Older uploads stay as history (nothing is deleted).
--           cms_display_map_rows      the rows of an upload: class, position (file order within the class), display chapter,
--                                     display topic, item. Item = Math micro-concept key (MCR id or G<group_pk>, as
--                                     cms_micro_level_universe), English MCR id, or Science content row id. Same item twice in one
--                                     class is refused.
--  Views    cms_review_items          every item a mapping row may name, per subject: MCRs (Math + English), Math micro-concept
--                                     discovery groups (G<group_pk>), Science content rows; live (usable) or not, and the ID a
--                                     non-live item became (an accepted / equal group → its MCR).
--           cms_review_primary        one row per question: subject, class (= level, else class) and the PRIMARY item:
--                                     Math / English = the primary of cms_question_micro_idents (hand link first, then the
--                                     active mapping, a staged link following its group), Science = the primary content row of
--                                     the current version. Null = no primary.
--  Reads    (security definer with the same admin check as RLS: row-level checks over ~100k rows made them 20× slower)
--           cms_review_chapters(subject, class, item)         the chapter drop-down (from the mapping only), and which chapter
--                                                             lists an item (for search).
--           cms_review_chapter(subject, class, chapter)       one chapter: topics, items (name, description, key attributes)
--                                                             and the class's question counts for those items.
--           cms_review_chapter_advanced(subject, class, chapter, offset, limit)
--                                                             the Achiever view: the chapter's L4 + L5 questions of the class, in
--                                                             left-list order, paged.
--           cms_review_unplaced(subject, class)               questions of the class with no primary, and items with questions
--                                                             of the class that the mapping does not list.
--           cms_review_item_questions(subject, item, class, offset, limit)
--                                                             the light question cards of one item (item null = no primary).
--           cms_review_question_info(question) / cms_review_item_info(subject, item)   the "i" pop-ups (all stored attributes).
--           cms_review_search(text)                           question ID or text, item ID or name → where to open it.
--           cms_display_map_check(subject, rows)              the upload preview: ready / unknown / retired / duplicate / bad
--                                                             rows, and items with questions that the file leaves out.
--           cms_display_map_export(subject)                   the current mapping (with item names) for download.
--           helpers cms_review_item_ids, cms_review_cards (owner only; called by the functions above).
--  Writes   (security definer, admin only, audited in cms_reviews)
--           cms_display_map_save(subject, file, rows, note)   replaces the subject's whole mapping in one transaction: a new
--                                                             upload becomes current; unknown / retired IDs are skipped and
--                                                             listed; duplicates or bad rows refuse the save.
--  The screen is for browsing only: it approves and rejects nothing (Sambit, 2 Jan 2027). The existing approval functions are unchanged.
-- Rollback: scripts/sql/rollback-0092.sql.

-- ---------------------------------------------------------------- tables
create table cms.cms_display_map_uploads (
  upload_id   bigint generated always as identity primary key,
  subject     text not null check (subject in ('math', 'grammar', 'science')),
  file_name   text check (length(file_name) <= 200),
  note        text check (length(note) <= 500),
  n_rows      int not null check (n_rows >= 0),
  skipped     jsonb not null default '[]' check (jsonb_typeof(skipped) = 'array'),
  is_current  boolean not null default false,
  created_at  timestamptz not null default now(),
  created_by  uuid
);
create unique index cms_display_map_uploads_current on cms.cms_display_map_uploads (subject) where is_current;

create table cms.cms_display_map_rows (
  upload_id    bigint not null references cms.cms_display_map_uploads (upload_id),
  class        int not null check (class between 1 and 6),
  position     int not null check (position >= 1),
  chapter_name text not null check (btrim(chapter_name) <> '' and length(chapter_name) <= 160),
  topic_name   text not null check (btrim(topic_name) <> '' and length(topic_name) <= 160),
  item_id      text not null check (item_id ~ '^(MCR-[0-9]{4,6}|G[0-9]{1,9}|C[1-6]-[0-9A-Z]{2,4}-[0-9]{3})$'),
  primary key (upload_id, class, item_id),
  unique (upload_id, class, position)
);
create index cms_display_map_rows_item on cms.cms_display_map_rows (item_id);

alter table cms.cms_display_map_uploads enable row level security;
alter table cms.cms_display_map_rows enable row level security;
grant select on cms.cms_display_map_uploads, cms.cms_display_map_rows to authenticated;
create policy cms_admin_only on cms.cms_display_map_uploads for all to authenticated
  using (cms.cms_is_admin((select cms.cms_current_uid()))) with check (cms.cms_is_admin((select cms.cms_current_uid())));
create policy cms_admin_only on cms.cms_display_map_rows for all to authenticated
  using (cms.cms_is_admin((select cms.cms_current_uid()))) with check (cms.cms_is_admin((select cms.cms_current_uid())));

-- ---------------------------------------------------------------- views
create view cms.cms_review_items with (security_invoker = true) as
select c.subject, m.micro_id as item_id, 'micro'::text as kind, m.name, m.status, (m.status <> 'retired') as live,
       null::text as replaced_by, m.concept_id, c.name as concept_name, c.class as concept_class, c.topic_id, null::bigint as group_pk,
       coalesce(nullif(btrim(m.statement), ''), m.failure_description) as description,
       jsonb_strip_nulls(jsonb_build_object('type', m.type, 'origin', m.origin, 'ceiling', m.ceiling_complexity,
                                            'concept', c.name || ' (' || c.concept_id || ')', 'concept_class', c.class)) as attrs
  from cms.cms_micro_concepts m
  join cms.cms_concepts c on c.concept_id = m.concept_id
union all
select 'math', 'G' || g.group_pk, 'group',
       case when coalesce(g.review_edits, '{}') ? 'name' then g.review_edits ->> 'name'
            when nullif(btrim(g.final ->> 'name'), '') is not null then g.final ->> 'name' else g.chosen ->> 'name' end,
       g.status,
       (g.status = 'pending' and r.status <> 'superseded' and g.existing_match_micro_id is null),
       case when g.status in ('accepted', 'accepted_existing') then g.result_micro_id
            when g.status = 'pending' then g.existing_match_micro_id end,
       g.concept_id, c.name, c.class, c.topic_id, g.group_pk,
       coalesce(nullif(btrim(g.review_edits ->> 'statement'), ''), nullif(btrim(g.final ->> 'statement'), ''), g.chosen ->> 'statement'),
       jsonb_strip_nulls(jsonb_build_object('kind', 'pending discovery group', 'group_id', g.group_id,
                                            'concept', c.name || ' (' || c.concept_id || ')', 'concept_class', c.class))
  from cms.cms_discovery_groups g
  join cms.cms_discovery_runs r on r.run_id = g.run_id
  join cms.cms_concepts c on c.concept_id = g.concept_id
 where g.kind = 'micro_concept' and c.subject = 'math'
union all
select 'science', w.row_id, 'row', left(w.content, 300), case when w.retired_at is null then 'active' else 'retired' end,
       w.retired_at is null, null, null, null, w.row_class, w.topic_id, null,
       case when length(w.content) > 160 then w.content || coalesce(E'\n' || nullif(btrim(w.why_it_matters), ''), '') else nullif(btrim(w.why_it_matters), '') end,   -- the list shows 160 characters
       jsonb_strip_nulls(jsonb_build_object('type', w.type, 'row_class', w.row_class, 'chapter_role', w.chapter_role, 'core', w.core,
                                            'book', nullif(concat_ws(' ', w.book, 'ch ' || w.book_chapter_no, w.book_chapter_title), '')))
  from cms.cms_content_rows w;
grant select on cms.cms_review_items to authenticated;

create view cms.cms_review_primary with (security_invoker = true) as
with micro as (
  select distinct on (i.question_id) i.question_id, i.key
    from cms.cms_question_micro_idents i
   where i.role = 'primary'
   order by i.question_id, (i.source = 'hand') desc, i.key),
sci as (
  select v.question_id, l.row_id
    from cms.cms_questions q2
    join cms.cms_question_versions v on v.question_id = q2.question_id and v.version_no = q2.current_version
    join cms.cms_question_content_rows l on l.version_id = v.version_id and l.rank = 'primary'
   where q2.subject = 'science')
select q.question_id, q.subject, coalesce(q.level, q.class) as class, q.bank, q.retired_at,
       case when q.subject = 'science' then sci.row_id else micro.key end as item_id
  from cms.cms_questions q
  left join micro on micro.question_id = q.question_id and q.subject <> 'science'
  left join sci on sci.question_id = q.question_id and q.subject = 'science';
grant select on cms.cms_review_primary to authenticated;

-- ---------------------------------------------------------------- helpers
-- The live questions whose primary is the item (class filter unless p_all, which only the micro-concept pop-up's per-class counts use). Candidates come from the indexed link paths, then
-- each candidate's primary is worked out again exactly as cms_review_primary does (so the two never disagree).
create function cms.cms_review_item_ids(p_subject text, p_item text, p_class int, p_all boolean)
  returns text[]
  language plpgsql
  stable
  set search_path = ''
  set plan_cache_mode = force_custom_plan   -- plan with the real arguments (a generic plan is many times slower)
as $$
begin
  return (
with g as (
    select case when p_item ~ '^G[0-9]{1,9}$' then substr(p_item, 2)::bigint end as pk),
  groups as (   -- groups whose links count as this item: G<pk> itself, or groups that became / are recorded equal to the MCR
    select pk as group_pk from g where pk is not null
    union
    select d.group_pk from cms.cms_discovery_groups d
     where p_item like 'MCR-%' and ((d.status in ('accepted', 'accepted_existing') and d.result_micro_id = p_item)
                                    or (d.status = 'pending' and d.existing_match_micro_id = p_item))),
  cand as (
    select h.question_id from cms.cms_question_micro_concepts h where h.micro_id = p_item and h.role = 'primary' and p_subject <> 'science'
    union
    select m.question_id
      from cms.cms_question_mapping_links l
      join cms.cms_question_mappings m on m.mapping_id = l.mapping_id and m.is_active
     where p_subject = 'math' and l.removed_at is null and l.role = 'primary'
       and (l.resolved_micro_id = p_item or l.micro_id = p_item
            or l.group_pk in (select group_pk from groups)
            or l.proposal_pk in (select p.proposal_pk from cms.cms_mapping_proposals p where p.group_pk in (select group_pk from groups)))
    union
    select v.question_id
      from cms.cms_question_content_rows l
      join cms.cms_question_versions v on v.version_id = l.version_id
     where p_subject = 'science' and l.row_id = p_item and l.rank = 'primary')
  select coalesce(array_agg(q.question_id order by q.question_id), '{}')
    from cand c
    join cms.cms_questions q on q.question_id = c.question_id
   where q.subject = p_subject and q.retired_at is null
     and (p_all or coalesce(q.level, q.class) = p_class)
     and case when p_subject = 'science' then
               exists (select 1 from cms.cms_question_versions v join cms.cms_question_content_rows l on l.version_id = v.version_id and l.rank = 'primary'
                        where v.question_id = q.question_id and v.version_no = q.current_version and l.row_id = p_item)
             else (select i.key from cms.cms_question_micro_idents i where i.question_id = q.question_id and i.role = 'primary'
                    order by (i.source = 'hand') desc, i.key limit 1) = p_item end
  );
end;
$$;

-- Light question cards (what the Review screen shows, nothing more), in question ID order.
create function cms.cms_review_cards(p_ids text[])
  returns jsonb
  language sql
  stable
  set search_path = ''
  set plan_cache_mode = force_custom_plan   -- plan with the real arguments (a generic plan is many times slower)
as $$
  select coalesce(jsonb_agg(card order by question_id), '[]')
    from (
      select q.question_id, jsonb_build_object(
               'question_id', q.question_id, 'subject', q.subject, 'class', coalesce(q.level, q.class), 'bank', q.bank,
               'version_no', v.version_no, 'status', v.status, 'approved_version', q.approved_version,
               'text', v.text, 'format', v.format, 'correct', v.correct, 'accepted', v.accepted,
               'image_status', v.image_status, 'image_path', v.image_path,
               'tier', v.tier, 'math_difficulty', v.math_difficulty, 'question_level', v.question_level,
               'science_question_type', v.science_question_type,
               'origin', q.origin, 'made_how', q.made_how, 'parent_question_id', q.parent_question_id,
               'book_publisher', q.book_citations -> 0 ->> 'publisher', 'book_class', q.book_class, 'book_page', q.book_page,
               'passage_id', q.passage_id,
               'flagged', exists (select 1 from cms.cms_question_micro_concepts f where f.question_id = q.question_id and f.flagged),
               'options', (select jsonb_agg(jsonb_build_object('part', o.part_label, 'pos', o.position, 'text', o.text, 'correct', o.is_correct)
                                            order by o.part_label, o.position)
                             from cms.cms_version_options o where o.version_id = v.version_id),
               'parts', (select jsonb_agg(jsonb_build_object('label', p.part_label, 'text', p.text, 'format', p.format, 'correct', p.correct,
                                                           'accepted', p.accepted) order by p.part_label)
                           from cms.cms_version_parts p where p.version_id = v.version_id)) as card
        from cms.cms_questions q
        join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version
       where q.question_id = any (p_ids)) x;
$$;

-- ---------------------------------------------------------------- reads
-- The chapter drop-down: the class's display chapters in mapping order (numbered 1, 2, … by first appearance; names compared
-- trimmed and case-insensitive, as the upload preview does), with topic and micro-concept counts from the mapping only (cheap).
-- p_item (optional): the chapter number that lists it in this class (null = not in the mapping → Unplaced).
create function cms.cms_review_chapters(p_subject text, p_class int, p_item text default null)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
  set plan_cache_mode = force_custom_plan   -- plan with the real arguments (a generic plan is many times slower)
as $$
begin
  if not cms.cms_is_admin(cms.cms_current_uid()) then raise exception 'Only the CMS admin can use the Review screen.' using errcode = '42501'; end if;
  return (
with up as (
    select * from cms.cms_display_map_uploads where subject = p_subject and is_current),
  mrows as (
    select r.*, lower(btrim(r.chapter_name)) as k from cms.cms_display_map_rows r join up on up.upload_id = r.upload_id where r.class = p_class),
  ch as (
    select k, min(position) as p, count(*)::int as n_items, count(distinct lower(btrim(topic_name)))::int as n_topics from mrows group by k),
  numbered as (
    select ch.*, row_number() over (order by ch.p)::int as no, (select btrim(r.chapter_name) from mrows r where r.position = ch.p) as name from ch)
  select jsonb_build_object(
    'subject', p_subject, 'class', p_class,
    'upload', (select jsonb_build_object('upload_id', upload_id, 'file_name', file_name, 'created_at', created_at, 'n_rows', n_rows) from up),
    'chapters', coalesce((select jsonb_agg(jsonb_build_object('no', no, 'name', name, 'n_topics', n_topics, 'n_items', n_items) order by no) from numbered), '[]'),
    'item_chapter', (select n.no from numbered n join mrows r on r.k = n.k where r.item_id = p_item limit 1))
  );
end;
$$;

-- One display chapter of the class: its rows (topic, item with name, description, key attributes) and the class's question
-- counts for those items only. p_chapter = the number from cms_review_chapters.
create function cms.cms_review_chapter(p_subject text, p_class int, p_chapter int)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
  set plan_cache_mode = force_custom_plan   -- plan with the real arguments (a generic plan is many times slower)
as $$
begin
  if not cms.cms_is_admin(cms.cms_current_uid()) then raise exception 'Only the CMS admin can use the Review screen.' using errcode = '42501'; end if;
  return (
with up as (
    select * from cms.cms_display_map_uploads where subject = p_subject and is_current),
  mrows as (
    select r.*, lower(btrim(r.chapter_name)) as k from cms.cms_display_map_rows r join up on up.upload_id = r.upload_id where r.class = p_class),
  numbered as (
    select k, row_number() over (order by min(position))::int as no from mrows group by k),
  sel as (
    select r.* from mrows r join numbered n on n.k = r.k where n.no = p_chapter),
  counts as (
    select p.item_id, count(*)::int as n, count(*) filter (where v.status <> 'approved')::int as open,
           count(*) filter (where coalesce((case q.subject when 'math' then v.tier in ('Achiever', 'Super Achiever') when 'grammar' then v.question_level in (4, 5)
                  else v.science_question_type in (4, 5) end), false))::int as n_adv   -- L4 + L5, as the card badge
      from cms.cms_review_primary p
      join cms.cms_questions q on q.question_id = p.question_id
      join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version
     where p.subject = p_subject and p.retired_at is null and p.class = p_class and p.item_id in (select item_id from sel)
     group by p.item_id)
  select jsonb_build_object(
    'subject', p_subject, 'class', p_class, 'chapter', p_chapter, 'n_chapters', (select count(*) from numbered),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
               'position', r.position, 'chapter', r.chapter_name, 'topic', r.topic_name, 'item_id', r.item_id,
               'name', left(i.name, 160), 'status', i.status, 'kind', i.kind, 'live', coalesce(i.live, false), 'replaced_by', i.replaced_by,
               'description', left(i.description, 1200), 'attrs', i.attrs,
               'n', coalesce(c.n, 0), 'open', coalesce(c.open, 0), 'n_adv', coalesce(c.n_adv, 0)) order by r.position)
        from sel r left join cms.cms_review_items i on i.subject = p_subject and i.item_id = r.item_id left join counts c on c.item_id = r.item_id), '[]'))
  );
end;
$$;

-- The Achiever view of one chapter: its L4 + L5 questions of the class (as the card badge: Math tier Achiever / Super Achiever,
-- English question level 4–5, Science question type 4–5), in left-list order (mapping position, then question ID), paged.
create function cms.cms_review_chapter_advanced(p_subject text, p_class int, p_chapter int, p_offset int default 0, p_limit int default 100)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
  set plan_cache_mode = force_custom_plan   -- plan with the real arguments (a generic plan is many times slower)
as $$
declare
  ord jsonb;
  total int;
begin
  if not cms.cms_is_admin(cms.cms_current_uid()) then raise exception 'Only the CMS admin can use the Review screen.' using errcode = '42501'; end if;
  if p_limit is null or p_limit < 1 or p_limit > 500 then p_limit := 100; end if;
  with up as (
      select * from cms.cms_display_map_uploads where subject = p_subject and is_current),
    mrows as (
      select r.*, lower(btrim(r.chapter_name)) as k from cms.cms_display_map_rows r join up on up.upload_id = r.upload_id where r.class = p_class),
    numbered as (
      select k, row_number() over (order by min(position))::int as no from mrows group by k),
    sel as (
      select r.item_id, r.position from mrows r join numbered n on n.k = r.k where n.no = p_chapter),
    adv as (
      select p.question_id, s.item_id, s.position
        from cms.cms_review_primary p
        join sel s on s.item_id = p.item_id
        join cms.cms_questions q on q.question_id = p.question_id
        join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version
       where p.subject = p_subject and p.retired_at is null and p.class = p_class
         and coalesce((case q.subject when 'math' then v.tier in ('Achiever', 'Super Achiever') when 'grammar' then v.question_level in (4, 5)
                  else v.science_question_type in (4, 5) end), false))
  select (select count(*) from adv),
         (select coalesce(jsonb_agg(jsonb_build_object('question_id', question_id, 'item_id', item_id) order by position, question_id), '[]')
            from (select * from adv order by position, question_id offset greatest(coalesce(p_offset, 0), 0) limit p_limit) x)
    into total, ord;
  return jsonb_build_object('total', total, 'order', ord,
    'questions', cms.cms_review_cards(array(select e ->> 'question_id' from jsonb_array_elements(ord) e)));
end;
$$;

-- Unplaced (last entry of the drop-down): questions of the class with no primary, and items with questions of the class that
-- the class's mapping does not list.
create function cms.cms_review_unplaced(p_subject text, p_class int)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
  set plan_cache_mode = force_custom_plan   -- plan with the real arguments (a generic plan is many times slower)
as $$
begin
  if not cms.cms_is_admin(cms.cms_current_uid()) then raise exception 'Only the CMS admin can use the Review screen.' using errcode = '42501'; end if;
  return (
with up as (
    select * from cms.cms_display_map_uploads where subject = p_subject and is_current),
  mrows as (
    select r.item_id from cms.cms_display_map_rows r join up on up.upload_id = r.upload_id where r.class = p_class),
  qs as (
    select p.item_id, (v.status = 'approved') as approved
      from cms.cms_review_primary p
      join cms.cms_questions q on q.question_id = p.question_id
      join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version
     where p.subject = p_subject and p.retired_at is null and p.class = p_class),
  counts as (
    select item_id, count(*)::int as n, count(*) filter (where not approved)::int as open
      from qs where item_id is not null and item_id not in (select item_id from mrows) group by item_id)
  select jsonb_build_object(
    'subject', p_subject, 'class', p_class,
    'no_primary', (select count(*) from qs where item_id is null),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
               'item_id', c.item_id, 'name', left(i.name, 160), 'status', i.status, 'kind', coalesce(i.kind, 'unknown'), 'live', coalesce(i.live, false),
               'replaced_by', i.replaced_by, 'description', left(i.description, 1200), 'attrs', i.attrs, 'n', c.n, 'open', c.open)
               order by c.n desc, c.item_id)
        from counts c left join cms.cms_review_items i on i.subject = p_subject and i.item_id = c.item_id), '[]'))
  );
end;
$$;

create function cms.cms_review_item_questions(p_subject text, p_item text, p_class int, p_offset int default 0, p_limit int default 500)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
  set plan_cache_mode = force_custom_plan   -- plan with the real arguments (a generic plan is many times slower)
as $$
declare
  ids text[];
  total int;
begin
  if not cms.cms_is_admin(cms.cms_current_uid()) then raise exception 'Only the CMS admin can use the Review screen.' using errcode = '42501'; end if;
  if p_subject not in ('math', 'grammar', 'science') then raise exception 'Unknown subject "%".', p_subject; end if;
  if p_limit is null or p_limit < 1 or p_limit > 500 then p_limit := 500; end if;
  if p_item is null then   -- Unplaced: questions with no primary, paged
    select count(*) into total from cms.cms_review_primary p
     where p.subject = p_subject and p.item_id is null and p.retired_at is null and p.class = p_class;
    select coalesce(array_agg(question_id order by question_id), '{}') into ids from (
      select p.question_id from cms.cms_review_primary p
       where p.subject = p_subject and p.item_id is null and p.retired_at is null and p.class = p_class
       order by p.question_id offset greatest(coalesce(p_offset, 0), 0) limit p_limit) x;
  else
    ids := cms.cms_review_item_ids(p_subject, p_item, p_class, false);
    total := cardinality(ids);
    ids := ids[greatest(coalesce(p_offset, 0), 0) + 1 : greatest(coalesce(p_offset, 0), 0) + p_limit];
  end if;
  return jsonb_build_object('total', total, 'questions', cms.cms_review_cards(ids));
end;
$$;

-- "i" on a question: every stored attribute (question + current version, options, parts, links), and where it came from.
create function cms.cms_review_question_info(p_question_id text)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
  set plan_cache_mode = force_custom_plan   -- plan with the real arguments (a generic plan is many times slower)
as $$
begin
  if not cms.cms_is_admin(cms.cms_current_uid()) then raise exception 'Only the CMS admin can use the Review screen.' using errcode = '42501'; end if;
  return (
select jsonb_build_object(
    'question', to_jsonb(q),
    'version', to_jsonb(v) - 'text',
    'text', v.text,
    'primary_item', (select p.item_id from cms.cms_review_primary p where p.question_id = q.question_id),
    'options', (select jsonb_agg(to_jsonb(o) - 'version_id' order by o.part_label, o.position) from cms.cms_version_options o where o.version_id = v.version_id),
    'parts', (select jsonb_agg(to_jsonb(p) - 'version_id' order by p.part_label) from cms.cms_version_parts p where p.version_id = v.version_id),
    'micro_links', (select jsonb_agg(jsonb_build_object('key', i.key, 'role', i.role, 'association', i.association, 'source', i.source, 'name', it.name, 'status', it.status)
                                     order by case i.role when 'primary' then 0 when 'secondary' then 1 else 2 end, i.key)
                      from cms.cms_question_micro_idents i left join cms.cms_review_items it on it.item_id = i.key where i.question_id = q.question_id),
    'content_rows', (select jsonb_agg(jsonb_build_object('row_id', l.row_id, 'role', l.role, 'rank', l.rank, 'proposed', l.rank_proposed, 'text', left(w.content, 200))
                                      order by case l.rank when 'primary' then 0 when 'secondary' then 1 else 2 end, l.row_id)
                       from cms.cms_question_content_rows l join cms.cms_content_rows w on w.row_id = l.row_id where l.version_id = v.version_id),
    'topic', (select jsonb_build_object('topic_id', t.topic_id, 'name', t.name, 'class', t.class) from cms.cms_topics t where t.topic_id = q.topic_id),
    'parent', (select jsonb_build_object('question_id', pq.question_id, 'origin', pq.origin, 'made_how', pq.made_how, 'book_citations', pq.book_citations,
                                         'parent_source_ref', pq.parent_source_ref)
                 from cms.cms_questions pq where pq.question_id = q.parent_question_id),
    'n_clones', (select count(*) from cms.cms_questions c where c.parent_question_id = q.question_id and c.retired_at is null))
    from cms.cms_questions q
    join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version
   where q.question_id = p_question_id
  );
end;
$$;

-- "i" on a micro-concept / group / Science row: its stored attributes, where the mapping shows it, classes and counts.
create function cms.cms_review_item_info(p_subject text, p_item text)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
  set plan_cache_mode = force_custom_plan   -- plan with the real arguments (a generic plan is many times slower)
as $$
begin
  if not cms.cms_is_admin(cms.cms_current_uid()) then raise exception 'Only the CMS admin can use the Review screen.' using errcode = '42501'; end if;
  return (
select jsonb_build_object(
    'item', (select to_jsonb(i) from cms.cms_review_items i where i.subject = p_subject and i.item_id = p_item),
    'attributes', case
      when p_item like 'MCR-%' then (select to_jsonb(m) from cms.cms_micro_concepts m where m.micro_id = p_item)
      when p_item ~ '^G[0-9]{1,9}$' then (select jsonb_build_object('group_pk', g.group_pk, 'group_id', g.group_id, 'concept_id', g.concept_id, 'status', g.status,
                                              'run_id', g.run_id, 'source', g.source, 'chosen', g.chosen, 'final', g.final, 'review_edits', g.review_edits,
                                              'existing_match_micro_id', g.existing_match_micro_id, 'result_micro_id', g.result_micro_id,
                                              'reason', g.reason, 'note', g.note, 'dup_of', g.dup_of, 'created_at', g.created_at)
                                          from cms.cms_discovery_groups g where g.group_pk = substr(p_item, 2)::bigint)
      else (select to_jsonb(w) - 'content_hash' from cms.cms_content_rows w where w.row_id = p_item) end,
    'concept', (select jsonb_build_object('concept_id', c.concept_id, 'name', c.name, 'class', c.class, 'classes', c.classes, 'topic_id', c.topic_id)
                  from cms.cms_review_items i join cms.cms_concepts c on c.concept_id = i.concept_id where i.subject = p_subject and i.item_id = p_item),
    'topic', (select jsonb_build_object('topic_id', t.topic_id, 'name', t.name, 'class', t.class)
                from cms.cms_review_items i join cms.cms_topics t on t.topic_id = i.topic_id where i.subject = p_subject and i.item_id = p_item),
    'mapping', (select jsonb_agg(jsonb_build_object('class', r.class, 'chapter', r.chapter_name, 'topic', r.topic_name) order by r.class, r.position)
                  from cms.cms_display_map_rows r join cms.cms_display_map_uploads u on u.upload_id = r.upload_id and u.is_current and u.subject = p_subject
                 where r.item_id = p_item),
    'class_levels', (select jsonb_agg(jsonb_build_object('class', l.class, 'calc', l.calc_value, 'manual', l.manual_value, 'n_dav', l.n_dav, 'n_ncert', l.n_ncert)
                                      order by l.class)
                       from cms.cms_micro_class_levels l where l.key = p_item and l.in_scope),
    'counts', (select jsonb_agg(jsonb_build_object('class', x.class, 'n', x.n, 'approved', x.approved) order by x.class)
                 from (select p.class, count(*)::int as n, count(*) filter (where v.status = 'approved')::int as approved
                         from unnest(cms.cms_review_item_ids(p_subject, p_item, null, true)) qid
                         join cms.cms_review_primary p on p.question_id = qid
                         join cms.cms_questions q on q.question_id = qid
                         join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version
                        group by p.class) x))
  );
end;
$$;

-- Search: a question ID or words of its text; an item ID or words of its name. At most 12 questions and 12 items.
create function cms.cms_review_search(p_text text)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
  set plan_cache_mode = force_custom_plan   -- plan with the real arguments (a generic plan is many times slower)
as $$
declare
  t text := btrim(coalesce(p_text, ''));
  u text := upper(btrim(coalesce(p_text, '')));
  pat text;
  qhits jsonb;
  ihits jsonb;
begin
  if not cms.cms_is_admin(cms.cms_current_uid()) then raise exception 'Only the CMS admin can use the Review screen.' using errcode = '42501'; end if;
  if length(t) < 2 then return jsonb_build_object('questions', '[]'::jsonb, 'items', '[]'::jsonb); end if;
  pat := '%' || replace(replace(replace(t, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  with hit as (
    select q.question_id from cms.cms_questions q where upper(q.question_id) = u or upper(q.file_key) = u
    union
    (select q.question_id from cms.cms_questions q
       join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version
      where u !~ '^(MQ|SQ|GQ)[0-9]{6}$' and v.text ilike pat and q.retired_at is null
      order by q.question_id limit 12))
  select coalesce(jsonb_agg(jsonb_build_object(
           'question_id', q.question_id, 'subject', q.subject, 'class', coalesce(q.level, q.class), 'retired', q.retired_at is not null,
           'status', v.status, 'text', left(v.text, 160), 'item_id', p.item_id, 'item_name', i.name,
           'mapped', exists (select 1 from cms.cms_display_map_rows r join cms.cms_display_map_uploads up on up.upload_id = r.upload_id and up.is_current and up.subject = q.subject
                              where r.item_id = p.item_id and r.class = coalesce(q.level, q.class))) order by q.question_id), '[]')
    into qhits
    from hit h
    join cms.cms_questions q on q.question_id = h.question_id
    join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version
    left join lateral (
      select case when q.subject = 'science' then
               (select l.row_id from cms.cms_question_content_rows l where l.version_id = v.version_id and l.rank = 'primary')
             else (select x.key from cms.cms_question_micro_idents x where x.question_id = q.question_id and x.role = 'primary'
                    order by (x.source = 'hand') desc, x.key limit 1) end as item_id) p on true
    left join cms.cms_review_items i on i.subject = q.subject and i.item_id = p.item_id;
  with hit as (
    select i.subject, i.item_id from cms.cms_review_items i where upper(i.item_id) = u
    union
    (select i.subject, i.item_id from cms.cms_review_items i where i.name ilike pat order by i.live desc, i.item_id limit 12))
  select coalesce(jsonb_agg(jsonb_build_object(
           'subject', i.subject, 'item_id', i.item_id, 'name', i.name, 'status', i.status, 'live', i.live, 'replaced_by', i.replaced_by,
           'mapped_classes', (select coalesce(jsonb_agg(distinct r.class), '[]') from cms.cms_display_map_rows r
                                join cms.cms_display_map_uploads up on up.upload_id = r.upload_id and up.is_current and up.subject = i.subject
                               where r.item_id = i.item_id),
           'concept_class', i.concept_class) order by i.subject, i.item_id), '[]')
    into ihits
    from hit h join cms.cms_review_items i on i.subject = h.subject and i.item_id = h.item_id;
  return jsonb_build_object('questions', qhits, 'items', ihits);
end;
$$;

-- Upload preview. p_rows: [{row, class, chapter, topic, item}] in file order.
create function cms.cms_display_map_check(p_subject text, p_rows jsonb)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
  set plan_cache_mode = force_custom_plan   -- plan with the real arguments (a generic plan is many times slower)
as $$
begin
  if not cms.cms_is_admin(cms.cms_current_uid()) then raise exception 'Only the CMS admin can use the Review screen.' using errcode = '42501'; end if;
  return (
with src as (
    select (e ->> 'row')::int as row_no, ord,
           e ->> 'class' as class_txt,
           nullif(btrim(coalesce(e ->> 'chapter', '')), '') as chapter,
           nullif(btrim(coalesce(e ->> 'topic', '')), '') as topic,
           nullif(upper(btrim(coalesce(e ->> 'item', ''))), '') as item
      from jsonb_array_elements(coalesce(p_rows, '[]')) with ordinality as x(e, ord)),
  typed as (
    select s.*, case when s.class_txt ~ '^\s*[1-6](\.0+)?\s*$' then floor(btrim(s.class_txt)::numeric)::int end as class
      from src s),
  known as materialized (
    select i.subject, i.item_id, i.kind, i.name, i.live, i.status, i.replaced_by
      from cms.cms_review_items i where i.item_id in (select item from typed where item is not null)),
  looked as (
    select t.*, i.kind, i.name, i.live, i.status, i.replaced_by, o.subject as other_subject
      from typed t
      left join known i on i.subject = p_subject and i.item_id = t.item
      left join lateral (select k.subject from known k where k.item_id = t.item and k.subject <> p_subject limit 1) o on true),
  judged as (
    select l.*,
           case when l.class is null then 'bad'
                when l.chapter is null or l.topic is null or l.item is null then 'bad'
                when length(l.chapter) > 160 or length(l.topic) > 160 then 'bad'
                when count(*) over (partition by l.class, l.item) > 1 then 'duplicate'
                when l.kind is null then 'unknown'
                when not l.live then 'retired'
                else 'ready' end as state,
           case when l.class is null then 'Class must be 1–6'
                when l.chapter is null then 'Display chapter is empty'
                when l.topic is null then 'Display topic is empty'
                when l.item is null then 'Micro-concept ID is empty'
                when length(l.chapter) > 160 or length(l.topic) > 160 then 'Name longer than 160 characters'
                when count(*) over (partition by l.class, l.item) > 1 then 'Same ID more than once in class ' || l.class
                when l.kind is null and l.other_subject is not null then 'Belongs to ' || case l.other_subject when 'grammar' then 'English' when 'math' then 'Math' else 'Science' end
                when l.kind is null then 'Not found'
                when not l.live then 'Status ' || l.status || coalesce(', now ' || l.replaced_by, '')
                end as note
      from looked l),
  ready as (select distinct class, item from judged where state = 'ready'),
  qcls as (
    select p.item_id, p.class, count(*)::int as n
      from cms.cms_review_primary p
     where p.subject = p_subject and p.retired_at is null and p.item_id is not null
     group by p.item_id, p.class),
  missing as (
    select q.class, q.item_id, q.n, i.name
      from qcls q join cms.cms_review_items i on i.subject = p_subject and i.item_id = q.item_id and i.live
     where not exists (select 1 from ready r where r.class = q.class and r.item = q.item_id))
  select jsonb_build_object(
    'subject', p_subject,
    'n_rows', (select count(*) from judged),
    'n_ready', (select count(*) from judged where state = 'ready'),
    'n_unknown', (select count(*) from judged where state = 'unknown'),
    'n_retired', (select count(*) from judged where state = 'retired'),
    'n_duplicate', (select count(*) from judged where state = 'duplicate'),
    'n_bad', (select count(*) from judged where state = 'bad'),
    'can_save', not exists (select 1 from judged where state in ('duplicate', 'bad')) and exists (select 1 from judged where state = 'ready'),
    'problems', coalesce((select jsonb_agg(jsonb_build_object('row', row_no, 'class', class, 'chapter', chapter, 'topic', topic, 'item', item,
                                                              'state', state, 'note', note, 'name', name) order by ord)
                            from judged where state <> 'ready'), '[]'),
    'n_missing', (select count(*) from missing),
    'n_missing_questions', (select coalesce(sum(n), 0) from missing),
    'missing', coalesce((select jsonb_agg(jsonb_build_object('class', class, 'item', item_id, 'name', name, 'n', n) order by class, n desc, item_id)
                           from (select * from missing order by class, n desc, item_id limit 3000) m), '[]'))
  );
end;
$$;

create function cms.cms_display_map_export(p_subject text)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
  set plan_cache_mode = force_custom_plan   -- plan with the real arguments (a generic plan is many times slower)
as $$
begin
  if not cms.cms_is_admin(cms.cms_current_uid()) then raise exception 'Only the CMS admin can use the Review screen.' using errcode = '42501'; end if;
  return (
select jsonb_build_object(
    'upload', (select jsonb_build_object('upload_id', upload_id, 'file_name', file_name, 'created_at', created_at, 'n_rows', n_rows, 'skipped', skipped)
                 from cms.cms_display_map_uploads where subject = p_subject and is_current),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object('class', r.class, 'chapter', r.chapter_name, 'topic', r.topic_name, 'item', r.item_id, 'name', i.name, 'status', i.status)
                       order by r.class, r.position)
        from cms.cms_display_map_rows r
        join cms.cms_display_map_uploads u on u.upload_id = r.upload_id and u.is_current and u.subject = p_subject
        left join cms.cms_review_items i on i.subject = p_subject and i.item_id = r.item_id), '[]'))
  );
end;
$$;

-- ---------------------------------------------------------------- writes
create function cms.cms_display_map_save(p_subject text, p_file_name text, p_rows jsonb, p_note text)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  uid uuid := cms.cms_current_uid();
  chk jsonb;
  prev cms.cms_display_map_uploads;
  new_id bigint;
  n int;
  skipped jsonb;
begin
  if not cms.cms_is_admin(uid) then raise exception 'Only the CMS admin can change the display mapping.' using errcode = '42501'; end if;
  if p_subject is null or p_subject not in ('math', 'grammar', 'science') then raise exception 'Unknown subject "%".', p_subject; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'Rows must be a list.'; end if;
  if jsonb_array_length(p_rows) > 30000 then raise exception 'At most 30,000 rows per upload (got %).', jsonb_array_length(p_rows); end if;
  lock table cms.cms_display_map_uploads in exclusive mode;   -- one save at a time
  chk := cms.cms_display_map_check(p_subject, p_rows);
  if not (chk ->> 'can_save')::boolean then
    raise exception 'Not saved: % duplicate and % bad row(s), % ready.', chk ->> 'n_duplicate', chk ->> 'n_bad', chk ->> 'n_ready';
  end if;
  skipped := coalesce((select jsonb_agg(jsonb_build_object('row', e ->> 'row', 'class', e -> 'class', 'item', e ->> 'item', 'state', e ->> 'state', 'note', e ->> 'note'))
                         from jsonb_array_elements(chk -> 'problems') e), '[]');
  select * into prev from cms.cms_display_map_uploads where subject = p_subject and is_current;
  insert into cms.cms_display_map_uploads (subject, file_name, note, n_rows, skipped, is_current, created_by)
    values (p_subject, left(nullif(btrim(p_file_name), ''), 200), left(nullif(btrim(p_note), ''), 500), 0, skipped, false, uid)
    returning upload_id into new_id;
  insert into cms.cms_display_map_rows (upload_id, class, position, chapter_name, topic_name, item_id)
  select new_id, s.class, row_number() over (partition by s.class order by s.ord)::int, s.chapter, s.topic, s.item
    from (
      select ord, floor(btrim(e ->> 'class')::numeric)::int as class, btrim(e ->> 'chapter') as chapter, btrim(e ->> 'topic') as topic,
             upper(btrim(e ->> 'item')) as item
        from jsonb_array_elements(p_rows) with ordinality as x(e, ord)
       where coalesce(e ->> 'class', '') ~ '^\s*[1-6](\.0+)?\s*$') s
    join cms.cms_review_items i on i.subject = p_subject and i.item_id = s.item and i.live;
  get diagnostics n = row_count;
  update cms.cms_display_map_uploads set is_current = false where subject = p_subject and is_current;
  update cms.cms_display_map_uploads set is_current = true, n_rows = n where upload_id = new_id;
  insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_user, by_label)
    values ('catalogue', 'cms_display_map_uploads', new_id::text, 'edit_catalogue',
            coalesce(nullif(btrim(p_note), ''), 'display mapping uploaded (' || p_subject || ')'),
            jsonb_build_object('subject', p_subject, 'file_name', p_file_name,
                               'mapping', jsonb_build_object('before', case when prev.upload_id is null then null
                                                                           else jsonb_build_object('upload_id', prev.upload_id, 'n_rows', prev.n_rows) end,
                                                             'after', jsonb_build_object('upload_id', new_id, 'n_rows', n)),
                               'skipped', jsonb_array_length(skipped)),
            uid, 'Sambit');
  return jsonb_build_object('upload_id', new_id, 'subject', p_subject, 'n_rows', n, 'skipped', skipped,
                            'previous_upload_id', prev.upload_id);
end;
$$;

-- ---------------------------------------------------------------- grants (authenticated only; the admin check / RLS is inside)
revoke execute on function cms.cms_review_item_ids(text, text, int, boolean) from public, authenticated;
revoke execute on function cms.cms_review_cards(text[]) from public, authenticated;
revoke execute on function cms.cms_review_chapters(text, int, text) from public;
revoke execute on function cms.cms_review_chapter(text, int, int) from public;
revoke execute on function cms.cms_review_unplaced(text, int) from public;
revoke execute on function cms.cms_review_chapter_advanced(text, int, int, int, int) from public;
revoke execute on function cms.cms_review_item_questions(text, text, int, int, int) from public;
revoke execute on function cms.cms_review_question_info(text) from public;
revoke execute on function cms.cms_review_item_info(text, text) from public;
revoke execute on function cms.cms_review_search(text) from public;
revoke execute on function cms.cms_display_map_check(text, jsonb) from public;
revoke execute on function cms.cms_display_map_export(text) from public;
revoke execute on function cms.cms_display_map_save(text, text, jsonb, text) from public;
grant execute on function cms.cms_review_chapters(text, int, text) to authenticated;
grant execute on function cms.cms_review_chapter(text, int, int) to authenticated;
grant execute on function cms.cms_review_unplaced(text, int) to authenticated;
grant execute on function cms.cms_review_chapter_advanced(text, int, int, int, int) to authenticated;
grant execute on function cms.cms_review_item_questions(text, text, int, int, int) to authenticated;
grant execute on function cms.cms_review_question_info(text) to authenticated;
grant execute on function cms.cms_review_item_info(text, text) to authenticated;
grant execute on function cms.cms_review_search(text) to authenticated;
grant execute on function cms.cms_display_map_check(text, jsonb) to authenticated;
grant execute on function cms.cms_display_map_export(text) to authenticated;
grant execute on function cms.cms_display_map_save(text, text, jsonb, text) to authenticated;
