// Passage model PR 1 (0065): the four bodies 0065 re-creates, as their previous migration text plus ONLY these substitutions.
// tests/passage.db.test.ts re-derives each from the earlier migration and checks 0065 holds exactly that.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const MIGRATIONS = join(import.meta.dirname, '..', '..', 'db', 'migrations');

/** The body of `create [or replace] function|view cms.<name>` in one migration file: from the header to its end marker. */
export function objectText(file: string, name: string): string {
  const t = readFileSync(join(MIGRATIONS, file), 'utf8');
  const fn = new RegExp(`create (?:or replace )?function cms\\.${name}\\([^]*?\\bas \\$\\$[^]*?\\n\\$\\$;`, 'i').exec(t);
  if (fn) return fn[0];
  const view = new RegExp(`create (?:or replace )?view cms\\.${name} [^]*?;\\n`, 'i').exec(t);
  if (view) return view[0];
  throw new Error(`${name} not found in ${file}`);
}

const BLOCKERS_ADD = `
    union all
    -- 0065 (passage model): a passage question needs its passage approved, current and not retired, and Reading ≥ the passage's
    select 11, 'english_passage_not_approved', 'its passage ' || p.passage_id || ' is not approved yet', p.passage_id
      from cms.cms_questions q join cms.cms_passages p on p.passage_id = q.passage_id
     where q.question_id = v.question_id and p.approved_version is null
    union all
    select 12, 'english_passage_retired', 'its passage ' || p.passage_id || ' is retired', p.passage_id
      from cms.cms_questions q join cms.cms_passages p on p.passage_id = q.passage_id
     where q.question_id = v.question_id and p.retired_at is not null
    union all
    select 13, 'english_passage_open_version', 'its passage ' || p.passage_id || ' has a newer version (v' || p.current_version || ') open; approve or withdraw it first', p.passage_id
      from cms.cms_questions q join cms.cms_passages p on p.passage_id = q.passage_id
      join cms.cms_passage_versions pv on pv.passage_id = p.passage_id and pv.version_no = p.current_version
     where q.question_id = v.question_id and p.approved_version is not null and p.current_version > p.approved_version and pv.status in ('draft', 'in_review')
    union all
    select 14, 'english_reading_below_passage', 'its Reading (' || coalesce(v.reading::text, 'not set') || ') is lower than its passage''s reading level (' || pv.reading_level || ')', p.passage_id
      from cms.cms_questions q join cms.cms_passages p on p.passage_id = q.passage_id
      join cms.cms_passage_versions pv on pv.passage_id = p.passage_id and pv.version_no = p.approved_version
     where q.question_id = v.question_id and pv.reading_level is not null and coalesce(v.reading, 0) < pv.reading_level`;

/** [migration the body comes from, name, substitutions [from, to] applied in order; each must match exactly once] */
export const REDERIVED: [string, string, [string, string][]][] = [
  ['0056_english_questions.sql', 'cms_english_blockers', [
    ['\n  ) x order by x.ord;', `${BLOCKERS_ADD}\n  ) x order by x.ord;`],
  ]],
  ['0056_english_questions.sql', 'cms_english_state', [
    ["    'author_notes', v.author_notes,\n", "    'author_notes', v.author_notes, 'comprehension_level', v.comprehension_level,\n"],
  ]],
  ['0056_english_questions.sql', 'cms_save_english_question', [
    ["    raise exception 'Item type % is not an active item type.', p ->> 'item_type_id';\n  end if;\n",
     "    raise exception 'Item type % is not an active item type.', p ->> 'item_type_id';\n  end if;\n"
     + "  -- 0065 (passage model): comprehension level of a passage question; absent = kept (a new version copies it)\n"
     + "  if nullif(p ->> 'comprehension_level', '') is not null and p ->> 'comprehension_level' not in ('literal', 'inferential', 'evaluative') then\n"
     + "    raise exception 'Comprehension level is literal, inferential or evaluative.';\n  end if;\n"],
    ['    -- the trigger clears it once every driver is set (and keeps it pending otherwise)\n',
     "    comprehension_level = case when p ? 'comprehension_level' then nullif(p ->> 'comprehension_level', '')\n"
     + "                               when act = 'new_version' then cur.comprehension_level else comprehension_level end,\n"
     + '    -- the trigger clears it once every driver is set (and keeps it pending otherwise)\n'],
  ]],
  ['0061_english_twins.sql', 'cms_english_derived', [
    ["            else cc.ids || '|L' || v.question_level || '|' || v.item_type_id end as clone_key,",
     "            -- 0065 (passage model): a passage question adds its passage, e.g. GT0198-C01|L2|IT12|PSG-0007\n"
     + "            else cc.ids || '|L' || v.question_level || '|' || v.item_type_id || coalesce('|' || q.passage_id, '') end as clone_key,"],
  ]],
];

/** The previous text with the substitutions applied (throws when one does not match exactly once). */
export function rederive(file: string, name: string, subs: [string, string][]): string {
  let s = objectText(file, name);
  for (const [a, b] of subs) {
    const n = s.split(a).length - 1;
    if (n !== 1) throw new Error(`${name}: substitution matches ${n} times: ${a.slice(0, 60)}`);
    s = s.replace(a, () => b);
  }
  // a re-created function or view replaces the old one
  return s.replace(/^create function/, 'create or replace function');
}
