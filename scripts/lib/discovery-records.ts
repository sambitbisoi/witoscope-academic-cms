// Micro-concepts step 8 (Sambit, 17 Dec 2026; migration 0075): the merged record + question per discovery group.
// On the Mac, record.py (pipeline, record-prompt.md v1 / trap-record-prompt.md v1) writes runs/<run id>/records/records.json:
//   {run_id, status, prompts: {record: {version, sha256}, trap: {version, sha256}}, model, effort, at,
//    records: [{group_pk, group_id, concept_id, kind, final: {...}, question: {...}, problem, flags, call}], missing, failures, call_flags}
// npm run discovery:load-records stores final → cms_discovery_groups.final and question → cms_discovery_groups.question, each
// only where it is still NULL, on groups of that run that are NOT rejected, whose kind, group id and concept match. The merge
// output (chosen), the items, the group's status and the micro-concept or speed trap it created are never changed.
// Re-running writes nothing. One cms_imports row (kind 'discovery', step 'records') and one audit row per group written.
// Step 10 (Sambit, 18 Dec 2026): record v2 (record-prompt.md v2 / trap-record-prompt.md v2) adds the micro-concept TITLE
// (final.name) and longer limits; the checks follow the file's prompt version. --replace (writeRecords o.replace): a group's
// final and question are REPLACED only when the group is not rejected, has no review_edits and its stored record was written
// by an EARLIER prompt version than the file's (checked again in the UPDATE); one audit row per group, before → after.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type postgres from 'postgres';
import { LETTERS, questionShape } from './discovery.ts';
import { withOptionPictures } from '../../shared/option-pictures.ts';

type Tx = postgres.Sql | postgres.TransactionSql;
export const RECORDS_BY_LABEL = 'discovery:load-records';
export const MICRO_FINAL = ['statement', 'example'] as const;
export const MICRO_FINAL_V2 = ['name', 'statement', 'example'] as const;
export const TRAP_FINAL = ['scenario', 'clue', 'lengthy_way', 'quick_way', 'holds_when', 'example', 'rule'] as const;
export const STATEMENT_MAX_WORDS = 30, EXAMPLE_MAX_WORDS = 80;
/** Hard limits (words) per prompt version: the "Script checks" of record-prompt.md / trap-record-prompt.md. */
export const LIMITS: Record<string, { name?: number; statement?: number; example: number; scenario?: number; rule?: number }> = {
  'micro_concept v1': { statement: 30, example: 80 }, 'micro_concept v2': { name: 24, statement: 60, example: 100 },
  'speed_trap v1': { example: Infinity }, 'speed_trap v2': { scenario: 35, rule: 40, example: 100 } };
/** Long examples (Sambit, 19 Dec 2026), v2 records of both kinds: up to LIMITS' example (100 words) is normal; 101 to
 *  EXAMPLE_HARD_MAX words loads with the soft flag "long example (N words)" (in final.flags and question.flags, shown on the
 *  Discovery screen like the other script flags); over EXAMPLE_HARD_MAX words stops the load. v1 records keep their limits. */
export const EXAMPLE_HARD_MAX = 200;
/** "v2" → 2 (unknown → 0). */
export const vnum = (v: unknown) => { const m = /^v(\d+)/.exec(String(v ?? '')); return m ? Number(m[1]) : 0; };
export const microKeys = (version: string) => (vnum(version) >= 2 ? MICRO_FINAL_V2 : MICRO_FINAL);
const words = (s: unknown) => String(s ?? '').trim().split(/\s+/).filter(Boolean).length;

// ---------------------------------------------------------------- export (read-only, for record.py)
/** The groups of a run that are NOT rejected (pending and accepted, both kinds), with what the prompts need. */
export async function exportOpenGroups(tx: Tx, runId: string) {
  const [run] = await tx`select run_id, status from cms.cms_discovery_runs where run_id = ${runId}`;
  if (!run) throw new Error(`no discovery run ${runId}`);
  const hasFinal = (await tx`select 1 from information_schema.columns where table_schema = 'cms' and table_name = 'cms_discovery_groups' and column_name = 'final'`).length > 0;
  const groups = await tx`
    select g.group_pk::int as group_pk, g.group_id, g.concept_id, g.kind, g.source, g.status,
           c.name as concept_name, c.class as concept_class, c.description as concept_description, t.chapter_id, c.topic_id,
           g.chosen ->> 'name' as name, g.chosen ->> 'type' as type, g.chosen ->> 'ceiling' as ceiling, g.chosen ->> 'ceiling_reason' as ceiling_reason,
           (select coalesce(jsonb_agg(jsonb_build_object('list', e ->> 'list', 'model', e ->> 'model', 'index', (e ->> 'index')::int, 'payload', i.payload)
                                      order by e ->> 'list', (e ->> 'index')::int), '[]')
              from jsonb_array_elements(g.items) e join cms.cms_discovery_items i on i.item_id = (e ->> 'item_id')::bigint) as items,
           ${hasFinal ? tx`g.final is not null` : tx`false`} as has_final, g.question is not null as has_question,
           ${hasFinal ? tx`g.final ->> 'prompt_version'` : tx`null::text`} as final_prompt_version,
           ${hasFinal ? tx`g.review_edits is not null` : tx`false`} as has_edits
      from cms.cms_discovery_groups g
      join cms.cms_concepts c on c.concept_id = g.concept_id
      join cms.cms_topics t on t.topic_id = c.topic_id
     where g.run_id = ${runId} and g.status <> 'rejected'
     order by t.chapter_id, c.topic_id, g.concept_id, g.kind, g.group_pk`;
  const [rej] = await tx`select count(*)::int n from cms.cms_discovery_groups where run_id = ${runId} and status = 'rejected'`;
  return { kind: 'discovery_open', run_id: runId, run_status: run.status as string, exported_at: new Date().toISOString(), final_column: hasFinal,
    n_rejected_skipped: rej!.n as number, groups };
}

// ---------------------------------------------------------------- the records file
export interface RecordRow { group_pk: number; group_id: string; concept_id: string; kind: 'micro_concept' | 'speed_trap';
  final: Record<string, unknown>; question: Record<string, unknown>; problem?: string; flags?: string[]; call?: string }
export interface RecordsFile { run_id: string; status: string; prompts: Record<'record' | 'trap', { version: string; sha256: string } | undefined>;
  model: string; effort?: string; at?: string; records: RecordRow[];
  /** STEP 11 (Sambit 18 Dec 2026): which model wrote the records (claude | gemini-flash | gemini-pro); older files have none (Claude) */
  record_model?: string }
export interface RecordsInput { file: string; data: RecordsFile; hash: string; stops: string[]; warnings: string[] }

/** The shape of one record (the script checks of the prompt files that must hold for a load). */
export function recordShape(r: RecordRow, version = 'v1'): string[] {
  const out: string[] = [];
  const f = r.final ?? {};
  const lim = LIMITS[`${r.kind} v${Math.max(1, Math.min(2, vnum(version)))}`] ?? { example: Infinity };
  const softEx = vnum(version) >= 2 && (r.kind === 'micro_concept' || r.kind === 'speed_trap');
  const over = (k: string, max: number | undefined) => {
    if (k === 'example' && softEx) max = EXAMPLE_HARD_MAX;    // 101-200: a soft flag (recordFlags), not a stop
    if (max !== undefined && words(f[k]) > max) out.push(`${k} has ${words(f[k])} words (max ${max})`);
  };
  if (r.kind === 'micro_concept') {
    if (vnum(version) >= 2 && !String(f.name ?? '').trim()) out.push('no name (title)');
    if (!String(f.statement ?? '').trim()) out.push('no statement');
    over('name', lim.name); over('statement', lim.statement); over('example', lim.example);
  } else if (r.kind === 'speed_trap') {
    for (const k of ['scenario', 'quick_way', 'rule'] as const) if (!String(f[k] ?? '').trim()) out.push(`no ${k}`);
    if (!String(r.question?.quick_check ?? '').trim()) out.push('question has no quick_check');
    over('scenario', lim.scenario); over('rule', lim.rule); over('example', lim.example);
  } else out.push(`unknown kind ${JSON.stringify(r.kind)}`);
  for (const p of questionShape(r.question)) out.push(`question: ${p}`);
  return out;
}

/** The soft flags the loader adds to a record (none for v1): "long example (N words)" for a v2 example of 101 to 200 words. */
export function recordFlags(r: RecordRow, version = 'v1'): string[] {
  if (vnum(version) < 2 || (r.kind !== 'micro_concept' && r.kind !== 'speed_trap')) return [];
  const n = words(r.final?.example), lim = LIMITS[`${r.kind} v2`]!.example;
  return n > lim && n <= EXAMPLE_HARD_MAX ? [`long example (${n} words)`] : [];
}
const versionOf = (r: RecordRow, d: Pick<RecordsFile, 'prompts'>) => (r.kind === 'micro_concept' ? d.prompts?.record : d.prompts?.trap)?.version ?? 'v1';
/** The record's own flags plus the loader's soft flags, each once (a flag the file already has is not added again). */
export function flagsOf(r: RecordRow, d: Pick<RecordsFile, 'prompts'>): string[] {
  return [...new Set([...(r.flags ?? []), ...recordFlags(r, versionOf(r, d))])];
}

export function readRecords(file: string, runId: string): RecordsInput {
  const text = readFileSync(file, 'utf8');
  const data = JSON.parse(text) as RecordsFile;
  const stops: string[] = [], warnings: string[] = [];
  if (data.run_id !== runId) stops.push(`${file}: run_id ${data.run_id} is not ${runId}`);
  if (!Array.isArray(data.records)) stops.push(`${file}: no records list`);
  const kinds = new Set((data.records ?? []).map((r) => r.kind));
  if (kinds.has('micro_concept') && (!data.prompts?.record?.version || !data.prompts.record.sha256)) stops.push(`${file}: no record prompt version / sha256`);
  if (kinds.has('speed_trap') && (!data.prompts?.trap?.version || !data.prompts.trap.sha256)) stops.push(`${file}: no trap prompt version / sha256`);
  if (data.status !== 'ok') warnings.push(`${file}: status ${data.status} (groups without a record stay without one)`);
  const seen = new Set<number>();
  for (const r of data.records ?? []) {
    const k = `${r.concept_id}/${r.group_id} (group ${r.group_pk})`;
    if (!Number.isInteger(r.group_pk)) stops.push(`${k}: no group_pk`);
    if (seen.has(r.group_pk)) stops.push(`${k}: appears twice`);
    seen.add(r.group_pk);
    for (const p of recordShape(r, versionOf(r, data))) stops.push(`${k}: ${p}`);
    for (const p of recordFlags(r, versionOf(r, data))) warnings.push(`${k}: ${p} (loads with this flag)`);
  }
  return { file, data, hash: createHash('sha256').update(text).digest('hex'), stops, warnings };
}

/** The stored objects: the model's text as written, plus where it came from. */
export function storedObjects(r: RecordRow, d: RecordsFile) {
  const p = r.kind === 'micro_concept' ? d.prompts.record! : d.prompts.trap!;
  const meta = { model: d.model, prompt_version: p.version, prompt_sha256: p.sha256, written_at: d.at ?? new Date().toISOString() };
  const problem = String(r.problem ?? '').trim();
  const flags = flagsOf(r, d);
  const keys = r.kind === 'micro_concept' ? microKeys(p.version) : TRAP_FINAL;
  const final: Record<string, unknown> = Object.fromEntries(keys.map((k) => [k, String(r.final[k] ?? '').trim()]));
  Object.assign(final, { note: String(r.final.note ?? '').trim(), problem, flags, ...meta });
  const q = r.question;
  const question: Record<string, unknown> = { stem: String(q.stem).trim(), options: Object.fromEntries(LETTERS.map((l) => [l, String((q.options as Record<string, string>)[l]).trim()])),
    correct: q.correct, wrong_tags: q.wrong_tags, needs_picture: !!q.needs_picture, picture_description: String(q.picture_description ?? '').trim(),
    ...withOptionPictures(q.option_pictures, q.options),
    ...(r.kind === 'speed_trap' ? { quick_check: String(q.quick_check ?? '').trim() } : {}), problem, flags, ...meta };
  return { final, question };
}

export interface RecordsResult { set_final: number; set_question: number; groups: number; skipped_rejected: number; skipped_has_both: number;
  reviews: number; importId: number | null; stops: string[];
  /** --replace only: groups whose older record and question were replaced; left alone because Sambit edited them, or
   *  because their record is not older than the file's */
  replaced: number; skipped_edited: number; skipped_not_older: number }

/** Checks against the CMS and the write, inside the caller's transaction. With stops nothing is written. */
export async function writeRecords(tx: Tx, inp: RecordsInput, o: { gitCommit: string | null; reason: string; write: boolean; replace?: boolean }): Promise<RecordsResult> {
  const res: RecordsResult = { set_final: 0, set_question: 0, groups: 0, skipped_rejected: 0, skipped_has_both: 0, reviews: 0, importId: null, stops: [],
    replaced: 0, skipped_edited: 0, skipped_not_older: 0 };
  const runId = inp.data.run_id;
  const pks = inp.data.records.map((r) => r.group_pk);
  const rows = pks.length ? (o.write && o.replace
    ? await tx`select group_pk::int as group_pk, run_id, concept_id, kind, group_id, status, final is not null as has_f, question is not null as has_q,
        final ->> 'prompt_version' as fv, review_edits is not null as edited, final as old_f, question as old_q
        from cms.cms_discovery_groups where group_pk = any(${pks}) for update`
    : await tx`select group_pk::int as group_pk, run_id, concept_id, kind, group_id, status, final is not null as has_f, question is not null as has_q,
        final ->> 'prompt_version' as fv, review_edits is not null as edited, null::jsonb as old_f, null::jsonb as old_q
        from cms.cms_discovery_groups where group_pk = any(${pks})`) : [];
  const by = new Map(rows.map((r) => [Number(r.group_pk), r]));
  const fileV = (r: RecordRow) => (r.kind === 'micro_concept' ? inp.data.prompts.record : inp.data.prompts.trap)?.version ?? 'v1';
  const todo: { r: RecordRow; f: boolean; q: boolean }[] = [];
  const repl: { r: RecordRow; oldV: string; oldF: unknown; oldQ: unknown }[] = [];
  for (const r of inp.data.records) {
    const g = by.get(r.group_pk);
    const k = `${r.concept_id}/${r.group_id} (group ${r.group_pk})`;
    if (!g) { res.stops.push(`${k}: no such group`); continue; }
    if (g.run_id !== runId) res.stops.push(`${k}: belongs to run ${g.run_id}`);
    if (g.kind !== r.kind) res.stops.push(`${k}: the group is a ${g.kind} group, the record a ${r.kind} record`);
    if (g.group_id !== r.group_id || g.concept_id !== r.concept_id) res.stops.push(`${k}: the CMS has ${g.concept_id}/${g.group_id}`);
    if (g.status === 'rejected') { res.skipped_rejected += 1; continue; }
    if (o.replace && g.has_f) {
      if (g.edited) { res.skipped_edited += 1; continue; }
      if (!(vnum(g.fv) < vnum(fileV(r)))) { res.skipped_not_older += 1; continue; }
      repl.push({ r, oldV: String(g.fv), oldF: g.old_f, oldQ: g.old_q });
      continue;
    }
    if (g.has_f && g.has_q) { res.skipped_has_both += 1; continue; }
    todo.push({ r, f: !g.has_f, q: !g.has_q });
  }
  if (o.replace && !o.write) res.replaced = repl.length;      // check / what a write would replace
  if (res.stops.length || !o.write || (!todo.length && !repl.length)) return res;
  const payload = todo.map(({ r, f, q }) => {
    const s = storedObjects(r, inp.data);
    return { group_pk: r.group_pk, id: `${runId} · ${r.concept_id} · ${r.group_id}`, f: f ? s.final : null, q: q ? s.question : null };
  });
  const [imp] = await tx`insert into cms.cms_imports (kind, file_path, git_commit, file_hash, options, finished_at, result, counts)
    values ('discovery', ${inp.file}, ${o.gitCommit}, ${inp.hash}, ${tx.json({ run_id: runId, what: o.reason, step: 'records', model: inp.data.model, record_model: inp.data.record_model ?? 'claude' } as never)}, now(), 'ok',
            ${tx.json({ groups: todo.length + repl.length, replace: !!o.replace, replaced: repl.length, skipped_rejected: res.skipped_rejected,
              skipped_has_both: res.skipped_has_both, skipped_edited: res.skipped_edited, skipped_not_older: res.skipped_not_older,
              flagged: [...todo, ...repl].filter((t) => flagsOf(t.r, inp.data).length).length } as never)})
    returning import_id`;
  res.importId = Number(imp!.import_id);
  // each column only where it is still NULL, never on a rejected group (status read again under the row lock)
  const upd = await tx`update cms.cms_discovery_groups g
       set final = coalesce(g.final, x.f), question = coalesce(g.question, x.q)
      from jsonb_to_recordset(${tx.json(payload as never)}) as x(group_pk bigint, id text, f jsonb, q jsonb)
     where g.group_pk = x.group_pk and g.run_id = ${runId} and g.status <> 'rejected'
       and ((g.final is null and x.f is not null) or (g.question is null and x.q is not null))
     returning g.group_pk::int as group_pk`;
  const done = new Set(upd.map((r) => Number(r.group_pk)));
  // --replace: the older record and question, only where still no edit and still the version read above (under the row lock)
  const rp = repl.map(({ r, oldV, oldF, oldQ }) => {
    const s = storedObjects(r, inp.data);
    return { group_pk: r.group_pk, id: `${runId} · ${r.concept_id} · ${r.group_id}`, f: s.final, q: s.question, old_v: oldV, old_f: oldF, old_q: oldQ };
  });
  const updR = rp.length ? await tx`update cms.cms_discovery_groups g set final = x.f, question = x.q
      from jsonb_to_recordset(${tx.json(rp.map(({ group_pk, f, q, old_v }) => ({ group_pk, f, q, old_v })) as never)}) as x(group_pk bigint, f jsonb, q jsonb, old_v text)
     where g.group_pk = x.group_pk and g.run_id = ${runId} and g.status <> 'rejected' and g.review_edits is null
       and g.final ->> 'prompt_version' = x.old_v
     returning g.group_pk::int as group_pk` : [];
  const doneR = new Set(updR.map((r) => Number(r.group_pk)));
  res.replaced = doneR.size;
  res.groups = done.size + doneR.size;
  const audit = [...payload.filter((p) => done.has(p.group_pk)).map((p) => ({ id: p.id,
    d: { ...(p.f ? { final: { before: null, after: p.f } } : {}), ...(p.q ? { question: { before: null, after: p.q } } : {}) } })),
  ...rp.filter((p) => doneR.has(p.group_pk)).map((p) => ({ id: p.id,
    d: { final: { before: p.old_f, after: p.f }, question: { before: p.old_q, after: p.q }, replace: { from: p.old_v, to: (p.f as { prompt_version?: string }).prompt_version } } }))];
  res.set_final = audit.filter((a) => 'final' in a.d).length;
  res.set_question = audit.filter((a) => 'question' in a.d).length;
  const a = audit.length ? await tx`insert into cms.cms_reviews (target, target_table, target_id, action, reason, field_diff, by_label, import_id)
      select 'catalogue', 'cms_discovery_groups', x.id, 'edit_catalogue', ${o.reason}, x.d, ${RECORDS_BY_LABEL}, ${res.importId}
        from jsonb_to_recordset(${tx.json(audit as never)}) as x(id text, d jsonb) returning review_id` : [];
  res.reviews = a.length;
  return res;
}
