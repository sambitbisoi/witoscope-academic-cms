// npm run english:build — the English micro-concepts load, step 9 (Mac only; our own content only): the offline English run →
// load-ready files (scripts/lib/english-micro-load.ts). Writes nothing to any database.
//   npm run english:build -- --run ~/WitoScope/english-gen-2026-12-25-topup --workbook ~/WitoScope/CMS-reports/english-bank-2026-12-24-Olympiad-review.xlsx
//        --out ~/WitoScope/english-load-2026-12-26 [--part-size 500] [--run-prefix EN-MICRO] [--samples <samples_enriched.jsonl>] [--check]
//   --samples the 963 workbook samples with the full attribute set (26 Dec 2026); dropped ones leave the load. Without it a sample gets a guessed item type only.
//   --check   read-only checks against the CMS named by CMS_DATABASE_URL (use .env.real.reader: cms_reader, read-only transaction):
//             concept names / status, topics and their classes, provisional IDs of the new concepts, existing questions, misconception
//             items and item types, local refs already loaded, the two concepts to retire.
// Output: <out>/concepts (new concepts + review file + plan), micro/ (micro_concepts.csv + empty link files), packs/ (generation
// packs of at most --part-size questions, placeholders kept), links/links.csv (all links, placeholders kept), placeholders.csv,
// notes/ (conversion notes, flagged proposals), counts.json and report.md. Next: english:concepts, then english:swap.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { assertRole, connect } from './lib/db.ts';
import { applyEnrichedSamples, buildLinks, buildMicro, CAT_HEAD, draftNewConcepts, enrichedSampleToPack, isNewConcept, LINK_HEAD, MICRO_HEAD, packParts, readRun, refConcept, runQuestionToPack, sampleItemType, sampleToPack,
  swapPackQuestion, toCsv, type EnrichedSample, type QuestionNote, type WorkbookMicroRow } from './lib/english-micro-load.ts';
import { packProblems, type EnglishPackQuestion } from './lib/gen-pack.ts';

const args = process.argv.slice(2);
const opt = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] ?? null : null; };
const home = (p: string) => resolve(p.replace(/^~/, homedir()));
const runDir = home(opt('--run') ?? '~/WitoScope/english-gen-2026-12-25-topup');
const wbPath = home(opt('--workbook') ?? '~/WitoScope/CMS-reports/english-bank-2026-12-24-Olympiad-review.xlsx');
const out = home(opt('--out') ?? '~/WitoScope/english-load-2026-12-26');
const partSize = Number(opt('--part-size') ?? 500);
const prefix = opt('--run-prefix') ?? 'EN-MICRO';
const doCheck = args.includes('--check');
const t0 = Date.now();

const samplesFile = opt('--samples') ? home(opt('--samples')!) : null;
let run = readRun(runDir);
const problems: string[] = [];
let enriched: Map<string, EnrichedSample> | null = null, samplesDropped = 0;
if (samplesFile) {
  const text = readFileSync(samplesFile, 'utf8'), rows = text.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l) as EnrichedSample);
  const e = applyEnrichedSamples(run, rows);
  run = e.run; enriched = e.live; samplesDropped = rows.length - e.live.size; problems.push(...e.problems);
  run.hashes['samples_enriched.jsonl'] = createHash('sha256').update(text).digest('hex');
}
const say = (s: string) => console.log(s);
say(`english:build ${runDir.replace(homedir(), '~')} → ${out.replace(homedir(), '~')}`);
say(`run: ${run.concepts.length} concepts (${run.concepts.filter((c) => isNewConcept(c.concept_id)).length} new), ${run.micro.length} micro-concepts, ${run.proposals.length} proposals, `
  + `${run.samples.length} workbook samples, ${run.questions.length} questions, ${run.mappings.length} links, ${run.excluded.size} excluded`);

// ---- workbook: active micro rows (cross-check + notes)
// exceljs cannot open this workbook (its tables); openpyxl from the ContentResearch venv reads the one sheet (read-only, values).
const py = process.env.ENGLISH_BUILD_PYTHON ?? join(homedir(), 'WitoScope/ContentResearch/.venv/bin/python');
const pyCode = 'import sys,json,openpyxl\nwb=openpyxl.load_workbook(sys.argv[1],read_only=True,data_only=True)\nrows=list(wb["Micro Concepts"].iter_rows(values_only=True))\n'
  + 'h=[str(x).strip() if x is not None else "" for x in rows[0]]\nprint(json.dumps([dict(zip(h,[None if v is None else str(v) for v in r])) for r in rows[1:] if any(v is not None for v in r)]))';
const wbJson = execFileSync(py, ['-I', '-c', pyCode, wbPath], { maxBuffer: 1 << 28 }).toString();
const wb = { path: wbPath, sha256: createHash('sha256').update(readFileSync(wbPath)).digest('hex') };
const wbRows = (JSON.parse(wbJson) as Record<string, string | null>[]).map((values) => ({ values }));
const s = (v: unknown) => (v === null || v === undefined ? null : String(v).trim() || null);
const wbMicro = new Map<string, WorkbookMicroRow>();
let wbActive = 0;
for (const r of wbRows) {
  const v = r.values, ref = s(v['Micro Concept ID']), status = s(v['Review status']) ?? '';
  const strand = s(v.Strand) ?? '';
  if (!ref) continue;
  const active = !/^(Remove|Merge)/i.test(status) && !/^(Reading)$/i.test(strand);
  wbMicro.set(ref, { local_ref: ref, concept_id: s(v['Concept ID']) ?? '', name: s(v['Micro Concept']) ?? '', type: s(v['Micro-concept type']) ?? '', mapping_type: s(v['Mapping Type']),
    olympiad_sub_skill: s(v['Olympiad sub-skill']), review_note: s(v['Review note']), review_status: status || null, added_by: s(v['Added by']), how_tested: s(v['How the question tests it']) });
  if (active) wbActive++;
}
const masterRefs = new Set(run.micro.map((m) => m.local_ref));
const wbActiveNotFe = [...wbMicro.values()].filter((w) => !/^(Remove|Merge)/i.test(w.review_status ?? '') && !run.concepts.find((c) => c.concept_id === w.concept_id && c.chapter_id === 'GC49'));
const wbMissing = wbActiveNotFe.filter((w) => !masterRefs.has(w.local_ref) && run.concepts.some((c) => c.concept_id === w.concept_id));
say(`workbook ${wb.path.replace(homedir(), '~')} (sha ${wb.sha256.slice(0, 12)}): ${wbRows.length} micro rows; active rows outside Functional English not in the master files: ${wbMissing.length}`);
for (const w of wbMissing.slice(0, 10)) say(`  ! ${w.local_ref} (${w.review_status ?? 'no status'})`);

// ---- read-only CMS checks
type Db = { conceptName: Map<string, string>; conceptStatus: Map<string, string>; topicClasses: Map<string, number[]>; topicHome: Map<string, number>; provisional: Map<string, string>;
  gq: Map<string, { subject: string; retired: boolean }>; items: Set<string>; itemTypes: Set<string>; loadedRefs: Set<string>; gqLinked: Set<string>; retire: Record<string, unknown> };
let db: Db | null = null;
const checks: { check: string; ok: boolean; result: string }[] = [];
const row = (check: string, bad: string[], okText: string) => { checks.push({ check, ok: !bad.length, result: bad.length ? bad.slice(0, 8).join('; ') + (bad.length > 8 ? ` … (+${bad.length - 8})` : '') : okText }); if (bad.length) problems.push(...bad.map((b) => `${check}: ${b}`)); };
if (doCheck) {
  const sql = connect();
  try {
    await assertRole(sql, ['cms_reader', 'cms_owner']);
    db = await sql.begin('read only', async (tx) => {
      const existing = [...new Set(run.concepts.map((c) => c.concept_id).filter((c) => !isNewConcept(c)))];
      const cs = await tx`select concept_id, name, status, subject from cms.cms_concepts where concept_id = any(${existing})`;
      const topics = [...new Set(run.concepts.map((c) => c.topic_id))];
      const tc = await tx`select t.topic_id, t.class as home, t.status, coalesce(array_agg(a.class order by a.class) filter (where a.class is not null), '{}') as classes
                            from cms.cms_topics t left join cms.cms_topic_all_classes a on a.topic_id = t.topic_id where t.topic_id = any(${topics}) group by t.topic_id, t.class, t.status`;
      const newTopics = [...new Set(run.concepts.filter((c) => isNewConcept(c.concept_id)).map((c) => c.topic_id))];
      const nextNo = await tx`select t.topic_id, greatest(coalesce((select max(substring(x.concept_id from '-C([0-9]{2})$')::int) from cms.cms_concepts x where x.concept_id like t.topic_id || '-C%'), 0),
                                 coalesce((select max(r.last_no) from cms.cms_key_reservations r where r.kind = 'grammar_concept' and r.prefix = t.topic_id), 0)) as n
                               from unnest(${newTopics}::text[]) t(topic_id)`;
      const gqIds = [...new Set(run.mappings.map((m) => m.question_id).filter((q) => /^GQ\d{6}$/.test(q)))];
      const gq = await tx`select question_id, subject, retired_at is not null as retired from cms.cms_questions where question_id = any(${gqIds})`;
      const itemIds = [...new Set([...run.questions, ...(enriched?.values() ?? [])].flatMap((q) => [q.misconception_targeted, ...q.options.map((o) => o.tag?.item)]).filter((x): x is string => !!x && !x.startsWith('NEW-')))];
      const items = await tx`select misconception_id from cms.cms_misconceptions where misconception_id = any(${itemIds}) and status <> 'retired'`;
      const its = await tx`select item_type_id from cms.cms_item_types where status = 'active'`;
      const allRefs = [...run.micro.map((m) => m.local_ref), ...run.proposals.map((p) => p.local_ref)];
      const loaded = await tx`select local_ref from cms.cms_micro_concepts where local_ref = any(${allRefs})`;
      const linked = await tx`select distinct question_id from cms.cms_question_micro_concepts where question_id = any(${gqIds})`;
      const retire = Object.fromEntries((await tx`select concept_id, status from cms.cms_concepts where concept_id in ('GT0029-C02', 'GT0128-C04')`).map((r) => [r.concept_id, r.status]));
      const rq = await tx`select q.question_id, q.retired_at is not null as retired, v.status, (select json_agg(json_build_object('c', vc.concept_id, 'i', vc.involvement)) from cms.cms_version_concepts vc where vc.version_id = v.version_id) as concepts
                            from cms.cms_questions q join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version
                           where q.question_id in ('GQ002987', 'GQ002988', 'GQ002989', 'GQ002990', 'GQ002991', 'GQ001610') order by 1`;
      const prov = new Map<string, string>();
      const counter = new Map(nextNo.map((r) => [r.topic_id as string, Number(r.n)]));
      for (const c of run.concepts.filter((x) => isNewConcept(x.concept_id)).sort((a, b) => a.concept_id.localeCompare(b.concept_id))) {
        const n = (counter.get(c.topic_id) ?? 0) + 1; counter.set(c.topic_id, n); prov.set(c.concept_id, `${c.topic_id}-C${String(n).padStart(2, '0')}`);
      }
      return { conceptName: new Map(cs.map((c) => [c.concept_id as string, c.name as string])), conceptStatus: new Map(cs.map((c) => [c.concept_id as string, `${c.subject}/${c.status}`])),
        topicClasses: new Map(tc.map((t) => [t.topic_id as string, (t.classes as number[]).map(Number)])), topicHome: new Map(tc.map((t) => [t.topic_id as string, Number(t.home)])), provisional: prov,
        gq: new Map(gq.map((g) => [g.question_id as string, { subject: g.subject as string, retired: !!g.retired }])), items: new Set(items.map((i) => i.misconception_id as string)),
        itemTypes: new Set(its.map((i) => i.item_type_id as string)), loadedRefs: new Set(loaded.map((l) => l.local_ref as string)), gqLinked: new Set(linked.map((l) => l.question_id as string)),
        retire: { concepts: retire, questions: rq } };
    });
  } finally { await sql.end(); }
}

// ---- 9a new concepts
const nc = draftNewConcepts(run);
problems.push(...nc.problems);
// ---- 9b micro-concepts
const masterName = new Map(run.concepts.map((c) => [c.concept_id, c.name.trim()]));
const mb = buildMicro(run, wbMicro, (id) => db?.conceptName.get(id) ?? masterName.get(id) ?? null);
problems.push(...mb.problems);
// ---- 9c questions
const notes: QuestionNote[] = [];
const conceptOf = new Map(run.concepts.map((c) => [c.concept_id, c]));
const live = run.questions.filter((q) => !run.excluded.has(q.id));
const pq: EnglishPackQuestion[] = live.map((q) => runQuestionToPack(q, run.flags, notes));
const samples = run.samples.filter((w) => !run.excluded.has(w.question_id));
const sq: EnglishPackQuestion[] = samples.map((w) => { const en = enriched?.get(w.question_id); if (en) return enrichedSampleToPack(en, run.flags, notes); const c = conceptOf.get(refConcept(w.preset_primary)) ?? conceptOf.get(w.concepts[0]!.concept_id)!; const it = sampleItemType(w, run); notes.push({ id: w.question_id, note: `item type ${it.item_type} guessed from ${it.from}` }); return sampleToPack(w, c.topic_id, c.class, run.flags, it); });
const order = (a: EnglishPackQuestion, b: EnglishPackQuestion) => a.concepts[0]!.concept_id.localeCompare(b.concepts[0]!.concept_id) || a.local_id.localeCompare(b.local_id);
const allQ = [...pq.sort(order), ...sq.sort(order)];
const packs = packParts(allQ, partSize, prefix, 'v11');
// ---- 9d links
const lb = buildLinks(run);
problems.push(...lb.problems);

// ---- 9f counts check: every link points to something in the load set or the CMS
const microRefs = new Set(mb.rows.map((r) => r.local_ref));
const loadQ = new Set(allQ.map((q) => q.local_id));
const badLinkRefs = lb.links.filter((l) => !microRefs.has(l.local_ref)).map((l) => `${l.question_id} → ${l.local_ref}`);
const badLinkQ = lb.links.filter((l) => !loadQ.has(l.question_id) && !/^GQ\d{6}$/.test(l.question_id)).map((l) => l.question_id);
row('every link points to a micro-concept of the load', badLinkRefs, `${lb.links.length}/${lb.links.length}`);
row('every link points to a question of the load or an existing GQ', [...new Set(badLinkQ)], `${new Set(lb.links.map((l) => l.question_id)).size} questions`);
const qNoLink = allQ.filter((q) => !lb.links.some((l) => l.question_id === q.local_id && l.role === 'primary')).map((q) => q.local_id);
row('every loaded question has a primary link', qNoLink, `${allQ.length}/${allQ.length}`);
const newIds = new Set(nc.concepts.map((c) => c.placeholder));
const unknownNew = [...new Set([...mb.rows.map((r) => r.concept_id), ...allQ.flatMap((q) => q.concepts.map((c) => c.concept_id))].filter((c) => isNewConcept(c) && !newIds.has(c)))];
row('every NEW-xx used has a drafted concept', unknownNew, `${newIds.size} new concepts`);
if (db) {
  const d = db;
  const existing = [...new Set([...mb.rows.map((r) => r.concept_id), ...allQ.flatMap((q) => q.concepts.map((c) => c.concept_id))].filter((c) => !isNewConcept(c)))];
  row('existing concepts are in the CMS, English and active', existing.filter((c) => d.conceptStatus.get(c) !== 'grammar/active').map((c) => `${c} ${d.conceptStatus.get(c) ?? 'missing'}`), `${existing.length} concepts`);
  row('concept names equal the CMS (master files)', run.concepts.filter((c) => !isNewConcept(c.concept_id) && d.conceptName.has(c.concept_id) && d.conceptName.get(c.concept_id) !== c.name.trim()).map((c) => `${c.concept_id}: "${c.name}" ≠ "${d.conceptName.get(c.concept_id)}"`), 'all equal');
  const gqs = [...new Set(lb.links.map((l) => l.question_id).filter((q) => /^GQ\d{6}$/.test(q)))];
  row('existing questions linked are in the CMS, English, not retired', gqs.filter((q) => { const g = d.gq.get(q); return !g || g.subject !== 'grammar' || g.retired; }).map((q) => `${q} ${d.gq.get(q) ? JSON.stringify(d.gq.get(q)) : 'missing'}`), `${gqs.length} questions`);
  row('existing questions have no micro-concept link yet', gqs.filter((q) => d.gqLinked.has(q)), 'none linked');
  const items = [...new Set(allQ.flatMap((q) => [q.misconception, ...(q.wrong_option_tags ?? [])].flatMap((x) => (x && x.concept_id && !isNewConcept(x.concept_id) ? [`${x.concept_id}-M${x.item_no}`] : []))))];
  row('misconception items named by questions exist (not retired)', items.filter((i) => !d.items.has(i)), `${items.length} items`);
  const its = [...new Set(allQ.map((q) => q.item_type).filter((x): x is string => !!x))];
  row('item types are active', its.filter((i) => !d.itemTypes.has(i)), its.join(', '));
  row('no local ref of the load is in the CMS yet', [...d.loadedRefs], 'none');
  row('topics of the new concepts exist', nc.concepts.filter((c) => !d.topicClasses.has(c.topic_id)).map((c) => c.topic_id), 'all');
}
const provisional = db?.provisional ?? new Map(nc.concepts.map((c, i) => [c.placeholder, `${c.topic_id}-C${String(80 + i).padStart(2, '0')}`]));
// schema / cross-field checks of the packs with provisional real IDs (the real IDs come from the concept runner)
const packIssues = packs.flatMap((p) => packProblems({ ...p, questions: p.questions.map((q) => swapPackQuestion(q as EnglishPackQuestion, provisional)) }));
row('packs pass the pack checks (with provisional concept IDs)', packIssues, `${packs.length} packs`);

// ---- topic–class links the new concepts need (recomputed at run time by english:concepts)
const topicLinks = nc.concepts.flatMap((c) => { const have = db?.topicClasses.get(c.topic_id) ?? run.concepts.find((x) => x.concept_id === c.placeholder)!.topic_classes;
  return c.classes.filter((k) => !have.includes(k)).map((k) => ({ topic_id: c.topic_id, class: k, for: c.placeholder })); })
  .reduce<{ topic_id: string; class: number; for: string }[]>((acc, t) => { const e = acc.find((x) => x.topic_id === t.topic_id && x.class === t.class); if (e) e.for += ` ${t.for}`; else acc.push({ ...t }); return acc; }, []);

// ---- write
for (const d of ['concepts', 'micro', 'packs', 'links', 'notes']) mkdirSync(join(out, d), { recursive: true });
const j = (p: string, o: unknown) => writeFileSync(join(out, p), JSON.stringify(o, null, 1) + '\n');
j('concepts/new_concepts.json', nc.concepts);
writeFileSync(join(out, 'concepts/new_concepts_review.csv'), toCsv(['placeholder', 'provisional_id', 'topic_id', 'topic_name', 'name', 'class', 'classes', 'rule', 'rule_from', 'misconception_item', 'item_drafted_from', 'note'],
  nc.concepts.map((c) => ({ ...c, provisional_id: provisional.get(c.placeholder), classes: c.classes.join(' '), misconception_item: c.items.map((i) => i.text).join(' | '), item_drafted_from: c.items.map((i) => i.drafted_from).join(' | '), note: 'drafted from micro-concepts' }))));
j('concepts/plan.json', {
  create: nc.concepts.map((c) => c.placeholder), provisional: Object.fromEntries(provisional), topic_links: topicLinks,
  retire_concepts: ['GT0128-C04', 'GT0029-C02'], retire_questions: { reason: 'GT0029-C02 (noun–verb stress pairs) is retired (Sambit, 25 Dec 2026)', ids: ['GQ002987', 'GQ002988', 'GQ002989', 'GQ002990', 'GQ002991'] },
  drop_concept_tag: [{ question_id: 'GQ001610', concept_id: 'GT0029-C02' }], cms_state: db?.retire ?? null });
writeFileSync(join(out, 'micro/micro_concepts.csv'), toCsv(MICRO_HEAD, mb.rows as never));
writeFileSync(join(out, 'micro/question_links.csv'), toCsv(LINK_HEAD, []));
writeFileSync(join(out, 'micro/catalogue_links.csv'), toCsv(CAT_HEAD, []));
for (const p of packs) j(`packs/${p.run.source_run}.json`, p);
writeFileSync(join(out, 'links/links.csv'), toCsv(LINK_HEAD, lb.links.map((l) => ({ cms_id: l.question_id, local_ref: l.local_ref, role: l.role, confidence: l.confidence, source: l.source, is_sample: String(l.is_sample), note: l.note }))));
const placeholders = [
  ...nc.concepts.map((c) => ({ kind: 'concept', placeholder: c.placeholder, provisional: provisional.get(c.placeholder) ?? '', real: '' })),
  ...mb.rows.filter((r) => isNewConcept(r.concept_id)).map((r) => ({ kind: 'micro_concept local_ref', placeholder: r.local_ref, provisional: r.local_ref.replace(r.concept_id, provisional.get(r.concept_id) ?? r.concept_id), real: '' })),
  ...mb.rows.map((r) => ({ kind: 'micro_concept id', placeholder: r.local_ref, provisional: '', real: '' })),
  ...allQ.map((q) => ({ kind: 'question', placeholder: q.local_id, provisional: '', real: '' })),
];
writeFileSync(join(out, 'placeholders.csv'), toCsv(['kind', 'placeholder', 'provisional', 'real'], placeholders));
writeFileSync(join(out, 'notes/question_notes.csv'), toCsv(['id', 'note'], notes as never));
writeFileSync(join(out, 'notes/flagged_proposals.csv'), toCsv(['local_ref', 'note'], mb.flagged.map((r) => ({ local_ref: r, note: mb.rows.find((x) => x.local_ref === r)!.notes }))));
const byType = (t: string) => mb.rows.filter((r) => r.type === t).length;
const counts = {
  built_at: new Date().toISOString(), run: runDir, run_hashes: run.hashes, workbook_sha256: wb.sha256, workbook_active_micro_rows: wbActive,
  concepts_new: nc.concepts.length, concepts_retire: 2, topic_links: topicLinks.length,
  micro: mb.rows.length, micro_by_source: { workbook: mb.rows.filter((r) => r.source === 'workbook').length, functional_english: mb.rows.filter((r) => r.source === 'functional_english').length, proposal: mb.rows.filter((r) => r.source === 'proposal').length },
  micro_by_type: Object.fromEntries(['base_skill', 'rule', 'exception', 'usage', 'misconception'].map((t) => [t, byType(t)])), micro_concepts: new Set(mb.rows.map((r) => r.concept_id)).size,
  proposals_base_loaded_as_rule: mb.flagged.length,
  questions: allQ.length, questions_run: pq.length, questions_run1: live.filter((q) => q.source === 'run1').length, questions_run2: live.filter((q) => q.source === 'run2').length,
  questions_samples: sq.length, questions_samples_enriched: enriched?.size ?? 0, questions_samples_dropped: samplesDropped, questions_excluded: run.excluded.size, picture_questions: allQ.filter((q) => q.figure_needed).length, packs: packs.length,
  links: lb.links.length, links_by_role: Object.fromEntries(['primary', 'secondary', 'additional'].map((r) => [r, lb.links.filter((l) => l.role === r).length])),
  links_existing_questions: lb.links.filter((l) => /^GQ/.test(l.question_id)).length, links_new_questions: lb.links.filter((l) => !/^GQ/.test(l.question_id)).length,
  links_samples: lb.links.filter((l) => l.is_sample).length, conversion_notes: notes.length, problems: problems.length, checked_against_cms: !!db, seconds: Math.round((Date.now() - t0) / 1000),
};
j('counts.json', counts);
j('checks.json', { checks, problems });
const report = [`# English micro-concepts load files (${counts.built_at.slice(0, 10)})`, '', `Built by \`npm run english:build\` from \`${runDir.replace(homedir(), '~')}\`. Placeholders kept (see placeholders.csv).`, '',
  '| What | Count |', '|---|---|',
  ...Object.entries(counts).filter(([, v]) => typeof v === 'number').map(([k, v]) => `| ${k} | ${(v as number).toLocaleString('en')} |`),
  `| micro by type | ${JSON.stringify(counts.micro_by_type)} |`, `| micro by source | ${JSON.stringify(counts.micro_by_source)} |`, `| links by role | ${JSON.stringify(counts.links_by_role)} |`,
  '', 'Originality: "not applicable (no source text)" for every English question, run questions and samples alike. The pack format has no such value, so the files say',
  '`not_checked`; `gen:import` records "not applicable" for the whole pack in the same run (0063), and `db:verify` fails if one is left waiting.',
  '', '## Checks', '', '| | Check | Result |', '|---|---|---|', ...checks.map((c) => `| ${c.ok ? '✓' : '✗'} | ${c.check} | ${c.result.replace(/\|/g, '/')} |`),
  '', `## Topic–class links the new concepts need (${topicLinks.length})`, '', ...topicLinks.map((t) => `- ${t.topic_id} + class ${t.class} (for ${t.for})`),
  '', `## Problems (${problems.length})`, '', ...problems.slice(0, 200).map((p) => `- ${p}`)].join('\n') + '\n';
writeFileSync(join(out, 'report.md'), report);
say(`\nnew concepts ${counts.concepts_new} · micro-concepts ${counts.micro} on ${counts.micro_concepts} concepts ${JSON.stringify(counts.micro_by_type)} · questions ${counts.questions} (run ${counts.questions_run}, samples ${counts.questions_samples}; pictures ${counts.picture_questions}) in ${counts.packs} packs · links ${counts.links} ${JSON.stringify(counts.links_by_role)} · topic links ${counts.topic_links}`);
for (const c of checks) say(`${c.ok ? '✓' : '✗'} ${c.check} | ${c.result}`);
say(`conversion notes: ${notes.length} (notes/question_notes.csv); proposals typed Base loaded as Rule: ${mb.flagged.length}`);
if (problems.length) { say(`PROBLEMS (${problems.length}):`); for (const p of problems.slice(0, 40)) say(`  ✗ ${p}`); process.exit(2); }
say(`ok · ${counts.seconds}s · ${join(out, 'report.md').replace(homedir(), '~')}`);
