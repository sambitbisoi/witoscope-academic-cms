// Q47: English twin groups and extras from the English session's notes and its twin-group table (pure; no database).

export interface TwinNote { twin: string | null; extraOf: string | null; cloneKey: string | null }
/** "… · extra (sibling PILOT02-C6-006) · twin group TG-PILOT02-C6-09 · clone key GT0085-C02|L4|IT1" */
export function parseTwinNote(notes: string | null | undefined): TwinNote {
  const n = notes ?? '';
  return {
    twin: /\btwin group (TG-[A-Za-z0-9._-]+)/.exec(n)?.[1] ?? null,
    extraOf: /\bextra \(sibling ([A-Za-z0-9._-]+)\)/.exec(n)?.[1] ?? null,
    cloneKey: /\bclone key ([^\s·]+)/.exec(n)?.[1] ?? null,
  };
}

/** The draft's markdown table "| TG-… | GQ000029 (GQ000029), GQ000177 (PILOT02-C6-031) |" → question ID → twin group. */
export function parseGroupsTable(md: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of md.split('\n')) {
    const m = /^\|\s*(TG-[A-Za-z0-9._-]+)\s*\|(.*)\|\s*$/.exec(line.trim());
    if (!m) continue;
    for (const x of m[2]!.matchAll(/(GQ\d{6})\s*\(/g)) out.set(x[1]!, m[1]!);
  }
  return out;
}

export interface TwinRow { question_id: string; twin_group_id: string | null; is_extra: boolean; author_notes: string | null; clone_key: string | null; run_code: string | null; local_id: string | null }
export interface TwinItem { question_id: string; twin_group_id: string; is_extra: boolean }

/** What each question's twin group and extra flag should be. `runs` (empty = all) limits which runs' notes are read; the
 *  table is always read. A question already in a different group, or named by two groups, is a conflict (left out). */
/** minMembers (build phase 1, 22 Dec 2026): leave out a question whose twin group would have fewer live members than this
 *  (e.g. 2: a note naming a group with no other live member stays empty instead of making a one-member group). */
export function resolveTwins(rows: TwinRow[], table: Map<string, string>, runs: string[] = [], minMembers = 1) {
  const conflicts: string[] = [], cloneKeyDiffers: string[] = [];
  const inScope = (r: TwinRow) => !runs.length || (r.run_code !== null && runs.includes(r.run_code));
  const notes = new Map(rows.map((r) => [r.question_id, parseTwinNote(r.author_notes)]));
  const byLocal = new Map<string, TwinRow>();
  for (const r of rows) if (r.local_id && !byLocal.has(r.local_id)) byLocal.set(r.local_id, r);
  const groupOf = (r: TwinRow): string | null | 'conflict' => {
    const c = new Set([inScope(r) ? notes.get(r.question_id)!.twin : null, table.get(r.question_id) ?? null].filter((x): x is string => !!x));
    return c.size > 1 ? 'conflict' : [...c][0] ?? null;
  };
  const items: TwinItem[] = [];
  const perRun: Record<string, { members: number; extras: number }> = {};
  for (const r of rows) {
    const n = notes.get(r.question_id)!;
    if (inScope(r) && n.cloneKey && r.clone_key && n.cloneKey !== r.clone_key) cloneKeyDiffers.push(`${r.question_id}: notes ${n.cloneKey}, CMS ${r.clone_key}`);
    let tg = groupOf(r);
    const extra = inScope(r) && !!n.extraOf;
    if (tg === 'conflict') { conflicts.push(`${r.question_id}: named by two twin groups (${notes.get(r.question_id)!.twin} in its notes, ${table.get(r.question_id)} in the table)`); continue; }
    if (extra && !tg) {
      const sib = byLocal.get(n.extraOf!);
      const sg = sib ? groupOf(sib) : null;
      if (sg && sg !== 'conflict') tg = sg;
      else { conflicts.push(`${r.question_id}: an extra (sibling ${n.extraOf}) with no twin group, and its sibling's group is unknown`); continue; }
    }
    if (!tg) continue;
    if (r.twin_group_id && r.twin_group_id !== tg) { conflicts.push(`${r.question_id}: already in ${r.twin_group_id}; the notes / table say ${tg}`); continue; }
    items.push({ question_id: r.question_id, twin_group_id: tg, is_extra: extra || r.is_extra });
    const k = r.run_code ?? '(no run)';
    perRun[k] = perRun[k] ?? { members: 0, extras: 0 };
    perRun[k].members++; if (extra || r.is_extra) perRun[k].extras++;
  }
  const known = new Set(rows.map((r) => r.question_id));
  for (const id of table.keys()) if (!known.has(id)) conflicts.push(`${id}: in the table (${table.get(id)}), but not a current English question`);
  // a group's live members: the questions resolved into it plus those already in it
  const size = new Map<string, number>();
  const inGroup = new Set(items.map((i) => i.question_id));
  for (const i of items) size.set(i.twin_group_id!, (size.get(i.twin_group_id!) ?? 0) + 1);
  for (const r of rows) if (r.twin_group_id && !inGroup.has(r.question_id)) size.set(r.twin_group_id, (size.get(r.twin_group_id) ?? 0) + 1);
  const already = new Map(rows.map((r) => [r.question_id, r.twin_group_id]));
  const tooSmall = items.filter((i) => (size.get(i.twin_group_id!) ?? 0) < minMembers && already.get(i.question_id) !== i.twin_group_id);
  const small = new Set(tooSmall.map((i) => i.question_id));
  for (const i of tooSmall) { const r = rows.find((x) => x.question_id === i.question_id)!; const k = r.run_code ?? '(no run)'; perRun[k]!.members--; if (i.is_extra) perRun[k]!.extras--; }
  return { items: items.filter((i) => !small.has(i.question_id)), conflicts, cloneKeyDiffers, perRun,
           leftAlone: tooSmall.map((i) => `${i.question_id}: ${i.twin_group_id} has no other live member`) };
}
