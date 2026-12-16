-- Micro-concepts, build step 1 (Sambit, 16 Dec 2026). Schema cms only; adds only: three new empty tables, one mint
-- function, and the key-registry CHECKs made wider. No existing row, view or function changes.
--
--  Tables   cms_micro_concepts (MCR-0001; a skill, misconception, hidden rule, pattern, shortcut or slip under one
--           concept; class and tier are inherited from the concept, never stored),
--           cms_micro_concept_misconceptions (links to catalogue misconception items, which stay separate) and
--           cms_question_micro_concepts (question-level links, not version-level; the micro-concept may belong to
--           another concept than the question's own). RLS: the admin only, like every cms table.
--  IDs      cms_mint_micro_concept: the next number after every stored micro-concept and every 'micro_concept'
--           registry row (prefix MCR, one row per minted ID, status used), same shape as cms_mint_passage (0064).
--           A dry run takes the number it would get, records nothing, and can never commit (0052 guard).
--  Audit    cms_reviews.target_table has no CHECK, so 'cms_micro_concepts' is already allowed.
--  Not here audited save functions (they come with the import).

-- ---------------------------------------------------------------- tables
create table cms.cms_micro_concepts (
  micro_id            text primary key check (micro_id ~ '^MCR-[0-9]{4,}$'),
  concept_id          text not null references cms.cms_concepts (concept_id),
  name                text not null,
  type                text not null check (type in ('base_skill', 'misconception', 'hidden_rule', 'question_pattern', 'shortcut', 'slip')),
  failure_description text,
  origin              text,
  status              text not null default 'proposed' check (status in ('proposed', 'draft', 'active', 'retired')),
  ceiling_complexity  text check (ceiling_complexity in ('Simple', 'Medium', 'Complex', 'Achiever')),
  ceiling_reason      text,
  local_ref           text,        -- workbook reference such as F04.2
  notes               text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create unique index cms_micro_concepts_local_ref on cms.cms_micro_concepts (local_ref) where local_ref is not null;
create unique index cms_micro_concepts_one_base_skill on cms.cms_micro_concepts (concept_id) where type = 'base_skill' and status <> 'retired';
create index cms_micro_concepts_concept on cms.cms_micro_concepts (concept_id);

create table cms.cms_micro_concept_misconceptions (
  micro_id         text not null references cms.cms_micro_concepts (micro_id),
  misconception_id text not null references cms.cms_misconceptions (misconception_id),
  primary key (micro_id, misconception_id)
);
create index cms_micro_concept_misconceptions_item on cms.cms_micro_concept_misconceptions (misconception_id);

create table cms.cms_question_micro_concepts (
  question_id text not null references cms.cms_questions (question_id),
  micro_id    text not null references cms.cms_micro_concepts (micro_id),
  role        text not null check (role in ('primary', 'secondary')),
  confidence  text check (confidence in ('high', 'medium')),
  source      text not null default 'ai' check (source in ('ai', 'manual')),
  reviewed    boolean not null default false,
  is_sample   boolean not null default false,
  note        text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (question_id, micro_id)
);
create unique index cms_question_micro_concepts_one_primary on cms.cms_question_micro_concepts (question_id) where role = 'primary';
create index cms_question_micro_concepts_micro on cms.cms_question_micro_concepts (micro_id);

alter table cms.cms_micro_concepts enable row level security;
alter table cms.cms_micro_concept_misconceptions enable row level security;
alter table cms.cms_question_micro_concepts enable row level security;
grant select on cms.cms_micro_concepts, cms.cms_micro_concept_misconceptions, cms.cms_question_micro_concepts to authenticated;
create policy cms_admin_only on cms.cms_micro_concepts for all to authenticated
  using (cms.cms_is_admin((select cms.cms_current_uid()))) with check (cms.cms_is_admin((select cms.cms_current_uid())));
create policy cms_admin_only on cms.cms_micro_concept_misconceptions for all to authenticated
  using (cms.cms_is_admin((select cms.cms_current_uid()))) with check (cms.cms_is_admin((select cms.cms_current_uid())));
create policy cms_admin_only on cms.cms_question_micro_concepts for all to authenticated
  using (cms.cms_is_admin((select cms.cms_current_uid()))) with check (cms.cms_is_admin((select cms.cms_current_uid())));

-- a dry run's minted micro-concept can never commit (as questions, runs and passages)
create constraint trigger cms_dry_run_guard after insert on cms.cms_micro_concepts
  deferrable initially deferred for each row execute function cms.cms_refuse_dry_commit();

-- ---------------------------------------------------------------- registry kind 'micro_concept' (CHECKs only made wider)
alter table cms.cms_key_reservations drop constraint cms_key_reservations_kind_check;
alter table cms.cms_key_reservations add constraint cms_key_reservations_kind_check check (kind in ('file_key', 'block', 'topic', 'grammar_concept', 'passage', 'micro_concept'));
alter table cms.cms_key_reservations drop constraint cms_key_reservations_prefix_check;
alter table cms.cms_key_reservations add constraint cms_key_reservations_prefix_check check (
  (kind = 'file_key' and prefix ~ '^(MC|SC|GC)[0-9]{2}$') or (kind = 'topic' and prefix in ('GT', 'MT', 'ST'))
  or (kind = 'grammar_concept' and prefix ~ '^GT[0-9]{4}$') or (kind = 'block' and prefix is null) or (kind = 'passage' and prefix = 'PSG')
  or (kind = 'micro_concept' and prefix = 'MCR'));

-- ---------------------------------------------------------------- mint a micro-concept ID
create function cms.cms_mint_micro_concept(p_purpose text, p_by text)
  returns text
  language plpgsql
  volatile
  set search_path = ''
as $$
declare
  n int;
  id text;
begin
  perform pg_advisory_xact_lock(hashtext('cms_keys:micro_concept'));
  n := greatest(coalesce((select max(substring(micro_id from 5)::int) from cms.cms_micro_concepts), 0),
                coalesce((select max(r.last_no) from cms.cms_key_reservations r where r.kind = 'micro_concept'), 0)) + 1;
  id := 'MCR-' || case when n < 10000 then lpad(n::text, 4, '0') else n::text end;   -- lpad would cut a longer number
  if coalesce(current_setting('cms.dry_run', true), '') = 'on' then
    perform set_config('cms.dry_minted', 'on', true);   -- the number it would get; nothing recorded
  else
    insert into cms.cms_key_reservations (kind, prefix, first_no, last_no, purpose, status, reserved_by, closed_at, note)
      values ('micro_concept', 'MCR', n, n, left(coalesce(nullif(btrim(p_purpose), ''), 'micro-concept ' || id), 300), 'used', coalesce(nullif(btrim(p_by), ''), 'cms'), now(), id);
  end if;
  return id;
end;
$$;
revoke execute on function cms.cms_mint_micro_concept(text, text) from public;
