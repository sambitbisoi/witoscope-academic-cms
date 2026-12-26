// npm run english:concepts — the English micro-concepts load, step 10: the catalogue changes, through the audited admin functions
// (the grammar:sync pattern: admin claims, one unit per transaction on a fresh connection, under the work lease; safe to re-run).
//   npm run english:concepts -- --load ~/WitoScope/english-load-2026-12-26 [--dry-run] [--confirm-real]
//   npm run english:concepts -- --load … --rollback [--confirm-real]     (reverses what the state file says this step did)
// Units, in order:
//   1 create the new concepts (concepts/new_concepts.json) with cms_save_grammar_concept: rule + misconception items, active;
//     a concept of the same name already in the topic is taken as created (re-run) → concepts/concept-map.csv (NEW-xx → GTxxxx-Cnn)
//   2 topic–class links: each new concept's classes that its topic lacks, recomputed now, via cms_save_curriculum (topic update,
//     existing links kept as they are); other English concepts whose classes the topic lacks are reported only
//   3 retire GT0128-C04
//   4 retire GQ002987–GQ002991 (cms_retire), 5 drop GQ001610's 0.5 tag to GT0029-C02 (cms_save_english_question, edit), 6 retire GT0029-C02
// State: <load>/concepts/state-<target>.json (what each unit changed; --rollback reads it).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { assertCmsOwner, connect, freshConnections, takeLease, targetUrl, type Lease, type Sql } from './lib/db.ts';
import { toCsv, type NewConcept } from './lib/english-micro-load.ts';

const args = process.argv.slice(2);
const opt = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] ?? null : null; };
const load = resolve((opt('--load') ?? '~/WitoScope/english-load-2026-12-26').replace(/^~/, homedir()));
const dryRun = args.includes('--dry-run'), rollback = args.includes('--rollback');
const url = targetUrl(), u = new URL(url);
const target = u.hostname === '127.0.0.1' || u.hostname === 'localhost' ? `local-${u.pathname.slice(1)}` : 'real';
if (target === 'real' && !dryRun && !args.includes('--confirm-real')) { console.error('Refused: on the real project run --dry-run first, then --confirm-real.'); process.exit(1); }
const LABEL = 'english:concepts (English micro-concepts load)';
const RETIRE_Q = ['GQ002987', 'GQ002988', 'GQ002989', 'GQ002990', 'GQ002991'];
const Q_REASON = 'Its concept GT0029-C02 (noun–verb stress pairs) is retired: not tested in written English (Sambit, English micro-concepts review, Dec 2026).';
const C_REASON: Record<string, string> = {
  'GT0128-C04': 'Retired in the English micro-concepts review (Sambit, Dec 2026).',
  'GT0029-C02': 'Noun–verb stress pairs are not tested in written English; retired in the English micro-concepts review (Sambit, Dec 2026).',
};
const statePath = join(load, 'concepts', `state-${target}.json`);
type State = { created: Record<string, string>; topic_links: { topic_id: string; before: unknown[]; added: number[] }[]; retired_concepts: string[]; retired_questions: string[];
  dropped_tag: { question_id: string; concept_id: string; involvement: number; version_no: number } | null };
const state: State = existsSync(statePath) && !dryRun ? JSON.parse(readFileSync(statePath, 'utf8')) : { created: {}, topic_links: [], retired_concepts: [], retired_questions: [], dropped_tag: null };
const save = () => { if (!dryRun) writeFileSync(statePath, JSON.stringify(state, null, 1) + '\n'); };
const asAdmin = (s: Sql, admin: string) => s`select set_config('request.jwt.claims', ${JSON.stringify({ sub: admin, role: 'authenticated' })}, true)`;
const concepts = JSON.parse(readFileSync(join(load, 'concepts/new_concepts.json'), 'utf8')) as NewConcept[];
class DryRollback extends Error {}
const t0 = Date.now();

const sql = connect();
let lease: Lease | null = null;
try {
  await assertCmsOwner(sql);
  const admin = (await sql<{ admin: string }[]>`select value #>> '{}' as admin from cms.cms_config where key = 'admin_user_id'`)[0]!.admin;
  console.log(`english:concepts ${rollback ? 'ROLLBACK ' : ''}→ ${target}${dryRun ? ' (dry run)' : ''}: ${concepts.length} new concepts`);
  lease = await takeLease({ kind: 'script', holder: `english:concepts (pid ${process.pid})`, note: `English micro-concepts load, catalogue${rollback ? ' rollback' : ''}${dryRun ? ' (dry run)' : ''}` });
  const tx = async <T>(s: Sql, fn: (t: Sql) => Promise<T>) => { const x = s as unknown as { begin?: (f: (t: unknown) => Promise<T>) => Promise<T>; savepoint: (f: (t: unknown) => Promise<T>) => Promise<T> };
    return typeof x.begin === 'function' ? x.begin((t) => fn(t as Sql)) : x.savepoint((t) => fn(t as Sql)); };
  type Unit = (label: string, fn: (s: Sql) => Promise<unknown>) => Promise<unknown>;
  const lines: string[] = [];
  const log = (s: string) => { lines.push(s); console.log(s); };

  const forward = async (unit: Unit) => {
    // 1 new concepts
    for (const c of concepts) {
      await unit(`concept ${c.placeholder}`, (s) => tx(s, async (t) => {
        const have = await t<{ concept_id: string; status: string }[]>`select concept_id, status from cms.cms_concepts where subject = 'grammar' and topic_id = ${c.topic_id} and lower(btrim(name)) = lower(${c.name}) order by concept_id`;
        if (have.length) {
          const h = have[0]!;
          if (h.status === 'retired') { // rolled back earlier: restore it (IDs are never reused)
            await asAdmin(t, admin); await t`select cms.cms_save_grammar_concept(${t.json({ action: 'restore', concept_id: h.concept_id, reason: `${c.placeholder}: new concept, ${LABEL} (again after a rollback)` } as never)})`;
          }
          state.created[c.placeholder] = h.concept_id; log(`  = ${c.placeholder} is ${h.concept_id} already${h.status === 'retired' ? ' (restored)' : ''}`); return;
        }
        await asAdmin(t, admin);
        const [r] = await t`select cms.cms_save_grammar_concept(${t.json({ action: 'create', topic_id: c.topic_id, name: c.name, rule: c.rule, examples: c.examples, class: c.class, classes: c.classes,
          frequency: c.frequency, is_exception: c.is_exception, check_notes: c.check_notes, items: c.items.map((i) => ({ text: i.text })), reason: `${c.placeholder}: new concept, ${LABEL}` } as never)}) as r`;
        const id = (r!.r as { concept_id: string }).concept_id;
        state.created[c.placeholder] = id; log(`  + ${c.placeholder} → ${id} "${c.name}"`);
      }));
      save();
    }
    writeFileSync(join(load, 'concepts', `concept-map-${target}${dryRun ? '-dry-run' : ''}.csv`), toCsv(['placeholder', 'concept_id', 'topic_id', 'name'],
      concepts.map((c) => ({ placeholder: c.placeholder, concept_id: state.created[c.placeholder], topic_id: c.topic_id, name: c.name }))));
    // 2 topic–class links (recomputed now from the concepts in the CMS)
    const topics = [...new Set(concepts.map((c) => c.topic_id))].sort();
    for (const tid of topics) {
      await unit(`topic ${tid}`, (s) => tx(s, async (t) => {
        const [row] = await t<{ links: { class: number; source: string | null; evidence: string | null }[] }[]>`
          select coalesce((select jsonb_agg(jsonb_build_object('class', c.class, 'source', c.source, 'evidence', c.evidence) order by c.class) from cms.cms_topic_classes c where c.topic_id = ${tid}), '[]') as links`;
        const links = row!.links, have = new Set(links.map((l) => Number(l.class)));
        const mine = Object.values(state.created);
        const need = await t<{ k: number; ids: string[] }[]>`select k, array_agg(concept_id order by concept_id) as ids from cms.cms_concepts, unnest(classes) k
                                                             where topic_id = ${tid} and concept_id = any(${mine}) and status = 'active' group by k order by k`;
        const add = need.filter((n) => !have.has(Number(n.k)));
        if (!add.length) { log(`  = topic ${tid}: classes ${[...have].join(',')} cover its new concepts`); return; }
        const fields = { classes: [...links, ...add.map((n) => ({ class: Number(n.k), source: 'English micro-concepts load', evidence: `New concept${n.ids.length > 1 ? 's' : ''} ${n.ids.join(', ')} taught in class ${n.k}` }))]
          .sort((a, b) => a.class - b.class) };
        await asAdmin(t, admin);
        await t`select cms.cms_save_curriculum(${t.json({ kind: 'topic', action: 'update', id: tid, fields, reason: `Class link${add.length > 1 ? 's' : ''} ${add.map((n) => n.k).join(', ')} for new concepts (${LABEL})`, by_label: LABEL } as never)})`;
        if (!state.topic_links.some((x) => x.topic_id === tid)) state.topic_links.push({ topic_id: tid, before: links, added: add.map((n) => Number(n.k)) });
        log(`  + topic ${tid}: class ${add.map((n) => n.k).join(', ')} (had ${[...have].join(',')})`);
      }));
      save();
    }
    // report only: other active English concepts whose classes their topic lacks
    const gaps = await sql<{ concept_id: string; topic_id: string; missing: number[] }[]>`
      select c.concept_id, c.topic_id, array(select k from unnest(c.classes) k where not exists (select 1 from cms.cms_topic_classes tc where tc.topic_id = c.topic_id and tc.class = k) order by k) as missing
        from cms.cms_concepts c where c.subject = 'grammar' and c.status = 'active' and not (c.concept_id = any(${Object.values(state.created)}))
         and exists (select 1 from unnest(c.classes) k where not exists (select 1 from cms.cms_topic_classes tc where tc.topic_id = c.topic_id and tc.class = k)) order by 1`;
    log(`  other English concepts with classes their topic lacks (report only, not changed): ${gaps.length}${gaps.length ? ' — ' + gaps.slice(0, 12).map((g) => `${g.concept_id} ${g.missing.join('/')}`).join(', ') + (gaps.length > 12 ? ' …' : '') : ''}`);
    // 3 retire GT0128-C04
    await unit('retire GT0128-C04', (s) => tx(s, (t) => retireConcept(t, 'GT0128-C04')));
    // 4 retire the five GT0029-C02 questions
    for (const q of RETIRE_Q) await unit(`retire ${q}`, (s) => tx(s, async (t) => {
      const [r] = await t<{ retired: boolean }[]>`select retired_at is not null as retired from cms.cms_questions where question_id = ${q}`;
      if (!r) throw new Error(`${q} does not exist`);
      if (r.retired) { log(`  = ${q} retired already`); return; }
      await asAdmin(t, admin); await t`select cms.cms_retire(${q}, true, ${Q_REASON})`;
      if (!state.retired_questions.includes(q)) state.retired_questions.push(q); log(`  - ${q} retired`);
    })), save();
    // 5 GQ001610: drop the 0.5 tag to GT0029-C02
    await unit('GQ001610 tag', (s) => tx(s, async (t) => {
      const r = await editConcepts(t, 'GQ001610', (cs) => cs.filter((c) => c.concept_id !== 'GT0029-C02'), `Concept GT0029-C02 is retired; its 0.5 tag is removed (${LABEL}).`);
      if (!r) { log('  = GQ001610 has no GT0029-C02 tag'); return; }
      state.dropped_tag = { question_id: 'GQ001610', concept_id: 'GT0029-C02', involvement: r.removed.involvement, version_no: r.version_no };
      log(`  ~ GQ001610: GT0029-C02 (${r.removed.involvement}) removed → v${r.version_no}`);
    })), save();
    // 6 retire GT0029-C02
    await unit('retire GT0029-C02', (s) => tx(s, (t) => retireConcept(t, 'GT0029-C02'))), save();
  };

  const backward = async (unit: Unit) => {
    for (const c of ['GT0029-C02', 'GT0128-C04'].filter((x) => state.retired_concepts.includes(x))) await unit(`restore ${c}`, (s) => tx(s, async (t) => {
      await asAdmin(t, admin); await t`select cms.cms_save_grammar_concept(${t.json({ action: 'restore', concept_id: c, reason: `Rollback of ${LABEL}` } as never)})`;
      state.retired_concepts = state.retired_concepts.filter((x) => x !== c); log(`  + ${c} restored`);
    })), save();
    if (state.dropped_tag) { const d = state.dropped_tag; await unit('GQ001610 tag back', (s) => tx(s, async (t) => {
      await editConcepts(t, d.question_id, (cs) => cs.some((c) => c.concept_id === d.concept_id) ? cs : [...cs, { concept_id: d.concept_id, involvement: d.involvement }], `Rollback of ${LABEL}: tag ${d.concept_id} back.`);
      state.dropped_tag = null; log(`  ~ ${d.question_id}: ${d.concept_id} (${d.involvement}) back`);
    })); save(); }
    for (const q of [...state.retired_questions]) await unit(`restore ${q}`, (s) => tx(s, async (t) => {
      await asAdmin(t, admin); await t`select cms.cms_retire(${q}, false, ${`Rollback of ${LABEL}`})`;
      state.retired_questions = state.retired_questions.filter((x) => x !== q); log(`  + ${q} restored`);
    })), save();
    for (const x of [...state.topic_links]) await unit(`topic ${x.topic_id} back`, (s) => tx(s, async (t) => {
      await asAdmin(t, admin);
      await t`select cms.cms_save_curriculum(${t.json({ kind: 'topic', action: 'update', id: x.topic_id, fields: { classes: x.before }, reason: `Rollback of ${LABEL}: class links as before`, by_label: LABEL } as never)})`;
      state.topic_links = state.topic_links.filter((y) => y.topic_id !== x.topic_id); log(`  - topic ${x.topic_id}: class ${x.added.join(', ')} removed`);
    })), save();
    // concepts are never deleted: retire the created ones (refused while they are the central concept of open questions — roll the packs back first)
    for (const [ph, id] of Object.entries(state.created)) await unit(`retire ${id}`, (s) => tx(s, async (t) => {
      const [c] = await t<{ status: string }[]>`select status from cms.cms_concepts where concept_id = ${id}`;
      if (c?.status !== 'retired') { await asAdmin(t, admin); await t`select cms.cms_save_grammar_concept(${t.json({ action: 'retire', concept_id: id, reason: `Rollback of ${LABEL} (${ph})` } as never)})`; }
      delete state.created[ph]; log(`  - ${id} (${ph}) retired`);
    })), save();
  };

  async function retireConcept(t: Sql, cid: string) {
    const [c] = await t<{ status: string }[]>`select status from cms.cms_concepts where concept_id = ${cid} and subject = 'grammar'`;
    if (!c) throw new Error(`${cid} does not exist`);
    if (c.status === 'retired') { log(`  = ${cid} retired already`); return; }
    await asAdmin(t, admin);
    await t`select cms.cms_save_grammar_concept(${t.json({ action: 'retire', concept_id: cid, reason: C_REASON[cid] } as never)})`;
    if (!state.retired_concepts.includes(cid)) state.retired_concepts.push(cid); log(`  - ${cid} retired`);
  }
  /** Change a question's concept tags through the editor's save (mode edit: an open version is edited in place, an approved one gets a new version). */
  async function editConcepts(t: Sql, qid: string, change: (cs: { concept_id: string; involvement: number }[]) => { concept_id: string; involvement: number }[], reason: string) {
    const [q] = await t<{ version_id: string; version_no: number }[]>`select v.version_id, q.current_version as version_no from cms.cms_questions q
      join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version where q.question_id = ${qid}`;
    if (!q) throw new Error(`${qid} does not exist`);
    const [st] = await t<{ s: Record<string, unknown> & { concepts: { concept_id: string; involvement: number }[]; image_status: string | null } }[]>`select cms.cms_english_state(${q.version_id}) as s`;
    const cur = st!.s.concepts.map((c) => ({ concept_id: c.concept_id, involvement: Number(c.involvement) }));
    const next = change(cur);
    if (JSON.stringify(next) === JSON.stringify(cur)) return null;
    const removed = cur.find((c) => !next.some((n) => n.concept_id === c.concept_id)) ?? { concept_id: '', involvement: 0 };
    const { image_status, ...rest } = st!.s;
    await asAdmin(t, admin);
    const [r] = await t`select cms.cms_save_english_question(${t.json({ ...rest, concepts: next, mode: 'edit', question_id: qid, base_version_no: q.version_no, picture_needed: image_status !== null, reason } as never)}) as r`;
    return { removed, version_no: (r!.r as { version_no: number }).version_no };
  }

  const steps = rollback ? backward : forward;
  if (dryRun) {
    await sql.begin(async (t) => { await steps(async (_l, fn) => fn(t as unknown as Sql)); throw new DryRollback(); }).catch((e) => { if (!(e instanceof DryRollback)) throw e; });
  } else {
    await steps(freshConnections({ log: (s) => console.log(s) }) as never);
  }
  const counts = (await sql<{ k: string; n: number }[]>`select 'grammar concepts active' as k, count(*)::int as n from cms.cms_concepts where subject = 'grammar' and status = 'active'
    union all select 'grammar concepts retired', count(*)::int from cms.cms_concepts where subject = 'grammar' and status = 'retired'
    union all select 'grammar questions retired', count(*)::int from cms.cms_questions where subject = 'grammar' and retired_at is not null`);
  console.log(`${dryRun ? 'dry run (rolled back) · ' : ''}${counts.map((c) => `${c.k} ${c.n}`).join(' · ')} · ${Math.round((Date.now() - t0) / 1000)}s${dryRun ? '' : ` · state ${statePath.replace(homedir(), '~')}`}`);
} catch (e) {
  console.error(`english:concepts failed: ${(e as Error).message}`); process.exitCode = 1;
} finally {
  await lease?.release().catch(() => {});
  await sql.end();
}
