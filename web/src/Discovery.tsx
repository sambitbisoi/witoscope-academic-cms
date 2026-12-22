// Micro-concepts build step 5 (Sambit, 16 Dec 2026): the Discovery review screen (Micro-concepts → Discovery).
// Pick a run; per concept, the merge groups of Claude's and Gemini's blind discovery: source badge, the chosen text,
// failure, ceiling, possible matches and the existing-match suggestion; the sample questions side by side when both
// models found the point. Accept (mints a proposed micro-concept), Accept as existing (links to an MCR, creates nothing),
// Reject (optional note), edit name / statement / type before accepting, and bulk accept. A second tab does the same for
// speed-trap groups (Accept mints SPT-####; the suggested micro-concept link is small info text only, never reviewed).
// Every action goes through the audited 0072 functions; nothing else is written.
// Step 6 (0073): a "Possible duplicate" badge on a group the cross-concept duplicate check flagged (the other concept and
// group, the reason, the suggested owner, a link that jumps to the other group), a "Possible duplicate" filter, and
// superseded runs hidden from the run list unless "Show superseded runs" is ticked. No new action.
// Step 6 design v1.6 (17 Dec 2026): each model's worked example side by side (the one the merge kept is marked "kept"),
// a Needs-picture row, the Failure row only for older runs, and after the question step (0074) the written question with
// the correct option marked and the tag on each wrong option. Groups without a question show none. No new action.
// Step 8 (Sambit, 17 Dec 2026; 0075): the card shows the merged record (statement, example) and its question directly; the merge
// text and each model's original text sit behind an "Original texts" toggle. Accepted and rejected groups stay with their status:
// Edit (name, type, statement, example, question; audited with a note), Reject on an accepted group (retires the micro-concept or
// speed trap it created), Accept on a rejected group. A HIGH existing match makes "Accept as existing" the main button (keep the
// existing text or replace its statement: Sambit chooses). "Accept selected" accepts high matches as existing and the rest as new
// and lists the groups it skips. Every action refreshes only its own card and the concept's counts (no reload; scroll and filters
// stay). Filters "No merged record yet" and "Has problem or note". No bank question is ever created here.
// 0076 (Sambit, 17 Dec 2026): Edit also on a rejected group; the edit is saved on the group only (a retired MCR / SPT stays
// retired) and Accept after all uses it.
import { Fragment, useEffect, useMemo, useState } from 'react';
import { Id } from './Id';
import { DiscoveryImages } from './DiscoveryImages';
import { acceptExisting, acceptGroup, acceptTrap, conceptMicros, discConcept, discConcepts, discGroup, discGroups, discGroupsByPk, discItems, discRuns, editGroup, rejectGroup,
  type ConceptMicro } from './discoveryApi';
import { anyDiscFilter, bulkPlan, currentQuestion, pictureBlock, currentText, discHash, dupFlags, dupText, editsFrom, GROUP_STATUS_LABEL, groupMatches, highExisting, linkText, MAX_MICRO,
  NO_DISC_FILTERS, outcomeText, over12, problemOf, questionProblems, RUN_STATUS_LABEL, examplesOf, exampleParts, namedByMerge, questionOptions, titleFromRecord, sampleOptions, samplesOf, sortGroups, SOURCE_LABEL,
  trapItemsOf, visibleRuns, wordCount, type BulkResult, type DiscConcept, type DiscFilters, type DiscGroup, type DiscItem, type DiscRoute, type DiscRun, type DupFlag, type ExampleRow,
  type GroupQuestion, type Sample } from './discoveryLogic';
import { TYPE_LABEL } from './microLogic';
import { mapHash } from './mappingLogic';

const go = (r: Partial<DiscRoute>) => { location.hash = discHash(r); };
const CEILINGS = ['Simple', 'Medium', 'Complex', 'Achiever'];
const TRAP_FIELDS: [string, string][] = [['scenario', 'Scenario'], ['clue', 'Clue in the question'], ['lengthy_way', 'Lengthy way'], ['quick_way', 'Quick way'],
  ['holds_when', 'When it holds'], ['example', 'Example'], ['rule', 'Rule to teach']];

export function MicroTabs({ on }: { on: 'tree' | 'discovery' | 'mapping' | 'levels' }) {
  return (
    <div role="tablist" className="tabs">
      <button role="tab" aria-selected={on === 'tree'} className={on === 'tree' ? 'on' : ''} onClick={() => { location.hash = '#/micro-concepts'; }}>Tree</button>
      <button role="tab" aria-selected={on === 'discovery'} className={on === 'discovery' ? 'on' : ''} onClick={() => { location.hash = '#/micro-concepts/discovery'; }}>Discovery</button>
      <button role="tab" aria-selected={on === 'mapping'} className={on === 'mapping' ? 'on' : ''} onClick={() => { location.hash = '#/micro-concepts/mapping'; }}>Mapping</button>
      <button role="tab" aria-selected={on === 'levels'} className={on === 'levels' ? 'on' : ''} onClick={() => { location.hash = '#/micro-concepts/class-levels'; }}>Class levels</button>
    </div>
  );
}

export function DiscoveryScreen({ route }: { route: DiscRoute }) {
  const [runs, setRuns] = useState<DiscRun[] | null>(null);
  const [concepts, setConcepts] = useState<DiscConcept[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showSuperseded, setShowSuperseded] = useState(false);
  useEffect(() => { discRuns().then(setRuns).catch((e) => setError(e.message)); }, []);
  useEffect(() => { setConcepts(null); if (route.run) discConcepts(route.run).then(setConcepts).catch((e) => setError(e.message)); }, [route.run]);
  /** 0075: one concept's counts after an action (the left list and the banner), without reloading anything else */
  const conceptRow = (row: DiscConcept | null) => { if (row) setConcepts((cs) => cs?.map((c) => (c.concept_id === row.concept_id ? row : c)) ?? cs); };
  const run = runs?.find((r) => r.run_id === route.run) ?? null;
  const concept = route.concept ?? concepts?.[0]?.concept_id ?? null;
  const big = over12(concepts ?? []);
  const listed = visibleRuns(runs ?? [], showSuperseded, route.run);
  const nSuperseded = (runs ?? []).filter((r) => r.status === 'superseded').length;
  const nDup = (concepts ?? []).reduce((a, c) => a + (c.n_dup ?? 0) + (c.n_traps_dup ?? 0), 0);

  if (error) return <div className="micro"><MicroTabs on="discovery" /><p className="error">Couldn't load the discovery runs: {error}</p></div>;
  if (!runs) return <div className="micro"><MicroTabs on="discovery" /><p className="muted">Loading…</p></div>;
  return (
    <div className="micro disc">
      <MicroTabs on="discovery" />
      <div className="topic-head"><h1>Discovery</h1>
        <div className="muted small">Micro-concepts and speed traps found by Claude and Gemini working blind, grouped by the merge. Accept creates a proposed micro-concept
          (or speed trap); Accept as existing links the group to a micro-concept already in the CMS and creates nothing. Each group's question is a draft kept with the group: no bank question is created here. Every decision is logged.</div></div>
      <div className="filters small">
        <label>Run <select aria-label="Run" value={route.run ?? ''} onChange={(e) => go({ run: e.target.value || null, tab: route.tab })}>
          <option value="">Choose a run…</option>
          {listed.map((r) => <option key={r.run_id} value={r.run_id}>{r.run_id} · {r.scope.concepts?.length ?? 0} concepts · {new Date(r.created_at).toLocaleDateString()}{r.origin === 'mapping' ? ' · created during mapping' : ''}{r.status === 'superseded' ? ' · superseded' : ''}</option>)}</select></label>
        {nSuperseded > 0 && <label className="check"><input type="checkbox" checked={showSuperseded} onChange={(e) => setShowSuperseded(e.target.checked)} /> Show superseded runs ({nSuperseded})</label>}
        {run && <span className="muted">{run.origin === 'mapping' && <span className="tag via">Created during mapping to school questions</span>} {(run.scope.chapters ?? []).join(', ')} · Claude {run.models.claude ?? '—'} · Gemini {run.models.gemini ?? '—'} · prompt {run.prompt_versions.discovery?.version}
          {run.spend_usd != null && <> · spend ${Number(run.spend_usd).toFixed(2)}</>}</span>}
      </div>
      {run?.status === 'superseded' && <p className="small disc-superseded">This run is superseded by <a href={discHash({ run: run.superseded_by })}>{run.superseded_by}</a>
        {run.superseded_at && <> on {new Date(run.superseded_at).toLocaleDateString()}</>}. Its groups are kept unchanged and can still be reviewed.</p>}
      {!run ? <RunList runs={listed} hidden={showSuperseded ? 0 : nSuperseded} /> : !concepts ? <p className="muted">Loading…</p> : (
        <>
          <div className="disc-banner small">
            <strong>{concepts.reduce((a, c) => a + c.n_pending, 0)}</strong> of {concepts.reduce((a, c) => a + c.n_groups, 0)} micro-concept groups pending ·{' '}
            <strong>{concepts.reduce((a, c) => a + c.n_traps_pending, 0)}</strong> of {concepts.reduce((a, c) => a + c.n_traps, 0)} speed-trap groups pending
            {' '}· {concepts.reduce((a, c) => a + (c.n_accepted ?? 0), 0)} accepted · {concepts.reduce((a, c) => a + (c.n_rejected ?? 0), 0)} rejected
            {concepts.some((c) => (c.n_no_record ?? 0) > 0) && <> · {concepts.reduce((a, c) => a + (c.n_no_record ?? 0), 0)} without a merged record</>}
            {concepts.some((c) => (c.n_problem ?? 0) > 0) && <> · <span className="disc-warn">⚑ {concepts.reduce((a, c) => a + (c.n_problem ?? 0), 0)} with a problem or note</span></>}
            {nDup > 0 && <span> · <span className="tag dup">Possible duplicate</span> {nDup} group{nDup === 1 ? '' : 's'} flagged across concepts</span>}
            {big.length > 0 && <span className="disc-warn"> · ⚠ {big.length} concept{big.length === 1 ? ' has' : 's have'} more than {MAX_MICRO} micro-concept groups: {big.map((c) => c.concept_name).join(', ')}</span>}
          </div>
          <div className="disc-layout">
            <ConceptList concepts={concepts} sel={concept} onPick={(c) => go({ run: route.run, concept: c, tab: route.tab })} />
            <div className="disc-main">
              <div role="tablist" className="tabs">
                <button role="tab" aria-selected={route.tab === 'micro'} className={route.tab === 'micro' ? 'on' : ''} onClick={() => go({ run: route.run, concept, tab: 'micro' })}>Micro-concepts</button>
                <button role="tab" aria-selected={route.tab === 'traps'} className={route.tab === 'traps' ? 'on' : ''} onClick={() => go({ run: route.run, concept, tab: 'traps' })}>Speed traps</button>
              </div>
              {concept && <ConceptGroups key={`${route.run}-${concept}-${route.tab}`} run={route.run!} concept={concepts.find((c) => c.concept_id === concept)!} tab={route.tab}
                concepts={concepts} jump={route.group ?? null} onConceptRow={conceptRow} />}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function RunList({ runs, hidden }: { runs: DiscRun[]; hidden: number }) {
  if (!runs.length) return <p className="muted">{hidden ? `Only superseded runs are loaded (${hidden}); tick "Show superseded runs" to see them.`
    : 'No discovery run is loaded yet. Runs are made on the Mac (discover.py, merge.py, dupcheck.py) and loaded with npm run discovery:load.'}</p>;
  return (
    <>
    {hidden > 0 && <p className="small muted">{hidden} superseded run{hidden === 1 ? ' is' : 's are'} hidden.</p>}
    <table className="list small disc-runs">
      <thead><tr><th>Run</th><th>Chapters</th><th>Concepts</th><th>Models</th><th>Prompts</th><th>Spend</th><th>Loaded</th><th>Status</th></tr></thead>
      <tbody>{runs.map((r) => (
        <tr key={r.run_id} className="clickable" onClick={() => go({ run: r.run_id })}>
          <td><a href={discHash({ run: r.run_id })}>{r.run_id}</a>{r.origin === 'mapping' && <div><span className="tag via">Created during mapping to school questions</span></div>}</td>
          <td>{(r.scope.chapters ?? []).join(', ')}</td><td>{r.scope.concepts?.length ?? 0}</td>
          <td>Claude {r.models.claude ?? '—'}<br />Gemini {r.models.gemini ?? '—'}</td>
          <td>discovery {r.prompt_versions.discovery?.version} · merge {r.prompt_versions.merge?.version}</td>
          <td>{r.spend_usd != null ? `$${Number(r.spend_usd).toFixed(2)}` : '—'}</td><td>{new Date(r.created_at).toLocaleString()}</td>
          <td><span className={`tag rst-${r.status}`}>{RUN_STATUS_LABEL[r.status] ?? r.status}</span>{r.superseded_by && <div className="muted">by {r.superseded_by}</div>}</td>
        </tr>))}</tbody>
    </table>
    </>
  );
}

function ConceptList({ concepts, sel, onPick }: { concepts: DiscConcept[]; sel: string | null; onPick: (c: string) => void }) {
  return (
    <div className="disc-concepts">
      {concepts.map((c) => (
        <button key={c.concept_id} className={`disc-crow ${c.concept_id === sel ? 'sel' : ''}`} onClick={() => onPick(c.concept_id)}>
          <div><strong>{c.concept_name}</strong> <span className="tag level">Class {c.concept_class}</span>{c.n_groups > MAX_MICRO && <span className="tag mismatch" title={`More than ${MAX_MICRO} micro-concept groups`}>⚠ {c.n_groups}</span>}</div>
          <div className="small muted">{c.n_groups} groups: <span className="src both">{c.n_both} both</span> · <span className="src claude_only">{c.n_claude_only} Claude</span> · <span className="src gemini_only">{c.n_gemini_only} Gemini</span></div>
          <div className="small muted">{c.n_pending} pending · {c.n_traps} speed traps ({c.n_traps_pending} pending) · {c.n_micro_in_cms} in the CMS</div>
          {(c.n_accepted != null) && <div className="small muted">{c.n_accepted} accepted · {c.n_rejected} rejected{(c.n_no_record ?? 0) > 0 && <> · {c.n_no_record} no record</>}
            {(c.n_problem ?? 0) > 0 && <span className="disc-warn"> · ⚑ {c.n_problem}</span>}</div>}
          {((c.n_dup ?? 0) + (c.n_traps_dup ?? 0)) > 0 && <div className="small"><span className="tag dup">Possible duplicate</span> {(c.n_dup ?? 0) + (c.n_traps_dup ?? 0)} group{(c.n_dup ?? 0) + (c.n_traps_dup ?? 0) === 1 ? '' : 's'}</div>}
          <Id>{c.concept_id}</Id>
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- one concept: its groups
type OtherGroup = Awaited<ReturnType<typeof discGroupsByPk>>[number];
interface DupCtx { run: string; conceptName: (id: string) => string | undefined; other: (pk: number | null) => OtherGroup | undefined }

function ConceptGroups({ run, concept, concepts, tab, jump, onConceptRow }: { run: string; concept: DiscConcept; concepts: DiscConcept[]; tab: 'micro' | 'traps';
  jump: number | null; onConceptRow: (row: DiscConcept | null) => void }) {
  const [groups, setGroups] = useState<DiscGroup[] | null>(null);
  const [items, setItems] = useState<DiscItem[]>([]);
  const [micros, setMicros] = useState<ConceptMicro[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [f, setF] = useState<DiscFilters>(NO_DISC_FILTERS);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [bulk, setBulk] = useState<BulkResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [existingFor, setExistingFor] = useState<DiscGroup | null>(null);
  const [others, setOthers] = useState<OtherGroup[]>([]);
  useEffect(() => {
    Promise.all([discGroups(run, concept.concept_id), discItems(run, concept.concept_id), conceptMicros(concept.concept_id)])
      .then(async ([g, i, m]) => {
        const pks = [...new Set(g.flatMap((x) => dupFlags(x).map((f) => f.group_pk)).filter((x): x is number => x != null))];
        setOthers(await discGroupsByPk(pks));
        setGroups(sortGroups(g)); setItems(i); setMicros(m);
      }).catch((e) => setErr(e.message));
  }, [run, concept.concept_id]);
  useEffect(() => {                                   // the possible-duplicate jump: scroll to the group and mark it for a moment
    if (!groups || !jump) return;
    const el = document.getElementById(`grp-${jump}`);
    if (!el) return;
    el.scrollIntoView({ block: 'center' });
    el.classList.add('jumped');
    const t = setTimeout(() => el.classList.remove('jumped'), 2500);
    return () => clearTimeout(t);
  }, [groups, jump]);
  const dupCtx: DupCtx = { run, conceptName: (id) => concepts.find((c) => c.concept_id === id)?.concept_name, other: (pk) => others.find((o) => o.group_pk === pk) };
  const kind = tab === 'micro' ? 'micro_concept' : 'speed_trap';
  const shown = useMemo(() => (groups ?? []).filter((g) => g.kind === kind && groupMatches(g, f)), [groups, kind, f]);
  /** 0075: after an action only the touched cards, the concept's counts and its micro-concept list are read again (scroll and filters stay). */
  const refresh = async (pks: number[]) => {
    const fresh = (await Promise.all(pks.map((pk) => discGroup(pk)))).filter((x): x is DiscGroup => !!x);
    setGroups((gs) => gs?.map((g) => fresh.find((x) => x.group_pk === g.group_pk) ?? g) ?? gs);
    discConcept(run, concept.concept_id).then(onConceptRow).catch(() => {});
    conceptMicros(concept.concept_id).then(setMicros).catch(() => {});
  };
  const set = (p: Partial<DiscFilters>) => setF({ ...f, ...p });
  const selectable = shown.filter((g) => g.status === 'pending');
  const runBulk = async () => {
    setBusy(true);
    const plan = bulkPlan(shown.filter((x) => picked.has(x.group_pk)), (groups ?? []).filter((x) => x.kind === kind));
    const res: BulkResult = { ok: [], failed: [], skipped: plan.skipped.map((s) => ({ group_id: s.g.group_id, why: s.why })) };
    for (const g of plan.asExisting) {
      try { const r = await acceptExisting(g.group_pk, g.existing_match_micro_id!, '', null); res.ok.push({ group_id: g.group_id, id: r.micro_id!, existing: true }); }
      catch (e) { res.failed.push({ group_id: g.group_id, error: (e as Error).message }); }
    }
    for (const g of plan.asNew) {
      try { const r = kind === 'micro_concept' ? await acceptGroup(g.group_pk, {}) : await acceptTrap(g.group_pk, {}); res.ok.push({ group_id: g.group_id, id: (r.micro_id ?? r.spt_id)! }); }
      catch (e) { res.failed.push({ group_id: g.group_id, error: (e as Error).message }); }
    }
    await refresh([...plan.asExisting, ...plan.asNew].map((g) => g.group_pk)).catch(() => {});
    setBusy(false); setPicked(new Set(plan.skipped.map((s) => s.g.group_pk))); setBulk(res);
  };
  if (err) return <p className="error">{err}</p>;
  if (!groups) return <p className="muted">Loading…</p>;
  const microName = (id: string | null) => micros.find((m) => m.micro_id === id)?.name;
  const pick = (g: DiscGroup) => (v: boolean) => { const n = new Set(picked); if (v) n.add(g.group_pk); else n.delete(g.group_pk); setPicked(n); };
  return (
    <div>
      <div className="disc-head">
        <h2>{concept.concept_name} <Id>{concept.concept_id}</Id></h2>
        {concept.review_notes?.length > 0 && tab === 'micro' && <ul className="disc-notes small">{concept.review_notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
      </div>
      <div className="filters small">
        <select aria-label="Source" value={f.source} onChange={(e) => set({ source: e.target.value })}><option value="">All sources</option>
          {Object.entries(SOURCE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        {tab === 'micro' && <>
          <select aria-label="Type" value={f.type} onChange={(e) => set({ type: e.target.value })}><option value="">All types</option>
            {Object.entries(TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <select aria-label="Ceiling" value={f.ceiling} onChange={(e) => set({ ceiling: e.target.value })}><option value="">All ceilings</option>
            {CEILINGS.map((c) => <option key={c} value={c}>{c}</option>)}</select>
          <label className="check"><input type="checkbox" checked={f.possible} onChange={(e) => set({ possible: e.target.checked })} /> Possible match</label>
          <label className="check"><input type="checkbox" checked={f.existing} onChange={(e) => set({ existing: e.target.checked })} /> Existing match</label>
        </>}
        <label className="check"><input type="checkbox" checked={f.dup} onChange={(e) => set({ dup: e.target.checked })} /> Possible duplicate</label>
        <label className="check"><input type="checkbox" checked={f.pending} onChange={(e) => set({ pending: e.target.checked })} /> Pending only</label>
        <label className="check"><input type="checkbox" checked={f.noRecord} onChange={(e) => set({ noRecord: e.target.checked })} /> No merged record yet</label>
        <label className="check"><input type="checkbox" checked={f.problem} onChange={(e) => set({ problem: e.target.checked })} /> Has problem or note</label>
        {anyDiscFilter(f) && <button className="link small" onClick={() => setF(NO_DISC_FILTERS)}>Clear filters</button>}
        <span className="muted">{shown.length} group{shown.length === 1 ? '' : 's'}</span>
        <span className="spacer" />
        {selectable.length > 0 && <label className="check"><input type="checkbox" checked={selectable.every((g) => picked.has(g.group_pk))}
          onChange={(e) => setPicked(e.target.checked ? new Set(selectable.map((g) => g.group_pk)) : new Set())} /> Select all pending</label>}
        <button className="approve" disabled={busy || picked.size === 0} onClick={runBulk}
          title="High existing matches are accepted as existing (text kept), the rest as new. Skipped and listed: possible duplicates, medium or unsure matches, possible matches, a record note or problem, and a concept with two base-skill groups.">
          {busy ? 'Accepting…' : `Accept selected (${picked.size})`}</button>
      </div>
      {shown.length === 0 && <p className="muted">{groups.some((g) => g.kind === kind) ? 'Nothing matches.' : tab === 'traps' ? 'No speed traps for this concept.' : 'No groups.'}</p>}
      {shown.map((g) => kind === 'micro_concept'
        ? <MicroGroupCard key={g.group_pk} g={g} items={items} all={groups} microName={microName} dup={dupCtx} picked={picked.has(g.group_pk)}
            onPick={pick(g)} onDone={() => refresh([g.group_pk])} onExisting={() => setExistingFor(g)} />
        : <TrapGroupCard key={g.group_pk} g={g} items={items} microName={microName} dup={dupCtx} picked={picked.has(g.group_pk)}
            onPick={pick(g)} onDone={() => refresh([g.group_pk])} />)}
      {existingFor && <ExistingDialog g={existingFor} micros={micros} onClose={() => setExistingFor(null)}
        onDone={() => { const pk = existingFor.group_pk; setExistingFor(null); return refresh([pk]); }} />}
      {bulk && <BulkDialog r={bulk} kind={kind} onClose={() => setBulk(null)} />}
    </div>
  );
}

/** "Possible duplicate" rows of a group: the other concept and group (a link that jumps there), the reason, the suggested owner. */
function DupRows({ g, ctx, tab }: { g: DiscGroup; ctx: DupCtx; tab: 'micro' | 'traps' }) {
  const flags = dupFlags(g);
  if (!flags.length) return null;
  const name = (pk: number | null) => { const o = ctx.other(pk); return o ? (currentText(o, g.kind === 'speed_trap' ? 'scenario' : 'name') || o.group_id) : undefined; };
  return <><dt>Possible duplicate</dt><dd className="disc-dup">{flags.map((f: DupFlag) => {
    const t = dupText(f, ctx.conceptName, name);
    return <div key={`${f.concept_id}-${f.group_id}`}>
      <a href={discHash({ run: ctx.run, concept: f.concept_id, tab, group: f.group_pk })}>{t.concept} · {t.group} <span className="mono">({f.group_id})</span></a>
      {f.reason && <span className="muted"> — {f.reason}</span>}
      <div className="small">Suggested owner: <strong>{t.owner}</strong> <span className="muted">({t.ownerIsOther ? 'the other concept' : 'this concept'})</span></div>
    </div>;
  })}</dd></>;
}
function DupBadge({ g }: { g: DiscGroup }) {
  const n = dupFlags(g).length;
  return n ? <span className="tag dup" title="The duplicate check flagged this group: it may test the same point as a group under another concept">Possible duplicate{n > 1 ? ` (${n})` : ''}</span> : null;
}

function SourceBadge({ s }: { s: DiscGroup['source'] }) { return <span className={`tag src ${s}`}>{SOURCE_LABEL[s]}</span>; }
function GroupStatus({ g }: { g: DiscGroup }) {
  return <span className={`tag gst-${g.status}`}>{GROUP_STATUS_LABEL[g.status] ?? g.status}</span>;
}

// ---------------------------------------------------------------- shared card parts (0075)
type Act = (fn: () => Promise<unknown>) => Promise<void>;
/** One card's busy state and inline error; after a successful action only this card (and the counts) is read again. */
function useAct(onDone: () => Promise<void> | void): { busy: boolean; err: string | null; act: Act } {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const act: Act = async (fn) => {
    setBusy(true); setErr(null);
    try { await fn(); await onDone(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return { busy, err, act };
}

/** The record's note, the problem and the script flags (never fixed automatically). */
function RecordFlags({ g }: { g: DiscGroup }) {
  const probs = problemOf(g);
  const flags = (g.final?.flags ?? []).filter((x) => !/^(note|problem):/.test(x));
  if (!probs.length && !flags.length) return null;
  return <div className="small disc-flags">{probs.map((p, i) => <div key={`p${i}`}>⚑ {p}</div>)}{flags.map((x, i) => <div key={`f${i}`}>⚑ {x}</div>)}</div>;
}

function RecordSource({ g }: { g: DiscGroup }) {
  const edited = Object.keys(g.review_edits ?? {});
  return <div className="small muted disc-sample-head">{g.final ? <>Merged record · {g.final.model} · prompt {g.final.prompt_version}</> : <span className="tag">No merged record yet: the merge text is shown</span>}
    {edited.length > 0 && <span className="tag disc-edited" title="Edited by you; the model's text is kept under Original texts.">edited: {edited.join(', ')}</span>}</div>;
}

/** Accept / Reject / Edit by status (Edit also on a rejected group: saved on the group only). A high existing match: "Accept as existing" is the main button and a plain Accept is not offered. */
function Actions({ g, busy, onAccept, onExisting, onEditAccept, onEdit, onReject }: { g: DiscGroup; busy: boolean; onAccept: () => void; onExisting?: () => void;
  onEditAccept: () => void; onEdit: () => void; onReject: () => void }) {
  const open = g.status === 'pending' || g.status === 'rejected';
  const high = highExisting(g);
  const pic = pictureBlock(g);   // Sambit 18 Dec 2026: no Accept until the question's pictures are approved (Edit, then accept stays: untick "Needs a picture")
  const picTitle = pic ? `Accept waits for the pictures: ${pic}. Approve them in Pictures below, or Reject.` : undefined;
  return (
    <div className="micro-actions">
      {open && high && onExisting && <button className="approve" disabled={busy || !!pic} title={picTitle} onClick={onExisting}>Accept as existing ({g.existing_match_micro_id})…</button>}
      {open && !high && <button className="approve" disabled={busy || !!pic} title={picTitle} onClick={onAccept}>{g.status === 'rejected' ? 'Accept after all' : 'Accept'}</button>}
      {open && !high && onExisting && <button className="secondary" disabled={busy || !!pic} title={picTitle} onClick={onExisting}>Accept as existing…</button>}
      {open && <button className="secondary" disabled={busy} onClick={onEditAccept}>Edit, then accept…</button>}
      {(!open || g.status === 'rejected') && <button className="secondary" disabled={busy} onClick={onEdit}>Edit…</button>}
      {g.status !== 'rejected' && <button className="reject" disabled={busy} onClick={onReject}>Reject…</button>}
      {open && pic && <span className="small muted disc-picblock">Accept waits for the pictures ({pic}).</span>}
    </div>
  );
}

function RejectBox({ g, busy, onReject, onCancel }: { g: DiscGroup; busy: boolean; onReject: (note: string) => void; onCancel: () => void }) {
  const [note, setNote] = useState('');
  const what = g.status === 'accepted' ? (g.kind === 'speed_trap' ? `This retires ${g.result_spt_id}.` : `This retires ${g.result_micro_id}; questions linked to it are not changed.`)
    : g.status === 'accepted_existing' ? `This removes the link to ${g.result_micro_id}; ${g.result_micro_id} itself is not changed.` : null;
  return (
    <div className="micro-confirm">
      {what && <p className="small"><strong>{what}</strong></p>}
      <label className="small" htmlFor={`rj-${g.group_pk}`}>Note (optional, kept in the log)</label>
      <textarea id={`rj-${g.group_pk}`} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      <div><button className="reject" disabled={busy} onClick={() => onReject(note)}>Reject</button>{' '}<button className="link small" onClick={onCancel}>Cancel</button></div>
    </div>
  );
}

/** Edit form: the record's fields, the question (stem, four options, the correct one, a tag on each wrong option, picture), and a note. */
function RecordEditor({ g, fields, locked, mode, busy, onSave, onCancel }: { g: DiscGroup; fields: [string, string][]; locked: string[]; mode: 'accept' | 'edit';
  busy: boolean; onSave: (edits: Record<string, unknown>, note: string) => void; onCancel: () => void }) {
  const init = Object.fromEntries(fields.map(([k]) => [k, currentText(g, k)]));
  const [draft, setDraft] = useState<Record<string, string>>(init);
  const cq = currentQuestion(g);
  const [q, setQ] = useState<GroupQuestion | null>(cq ? JSON.parse(JSON.stringify(cq)) : null);
  const [note, setNote] = useState('');
  const edits = editsFrom(g, Object.fromEntries(Object.entries(draft).filter(([k]) => !locked.includes(k))), q);
  const qp = questionProblems(q);
  const picWait = mode === 'accept' ? pictureBlock({ question: q, review_edits: null, image_status: g.image_status }) : null;
  const need = g.kind === 'micro_concept' ? ['name', 'statement'] : ['scenario', 'quick_way', 'rule'];
  const missing = need.filter((k) => !String(draft[k] ?? '').trim());
  const setOpt = (l: string, v: string) => setQ({ ...q!, options: { ...q!.options, [l]: v } });
  const setTag = (l: string, v: string) => setQ({ ...q!, wrong_tags: { ...q!.wrong_tags, [l]: v } });
  return (
    <div className="micro-confirm disc-edit">
      {fields.map(([k, label]) => {
        const off = locked.includes(k);
        if (k === 'type') return <label key={k} className="small">{label} <select disabled={off} value={draft.type} onChange={(e) => setDraft({ ...draft, type: e.target.value })}>
          {Object.entries(TYPE_LABEL).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>;
        // step 10: the record v2 word ranges, as hints only (nothing is blocked)
        const hint = g.kind !== 'micro_concept' ? '' : k === 'name' ? ` (${wordCount(draft.name ?? "")} words; 12–20)` : k === 'statement' ? ` (${wordCount(draft.statement ?? "")} words; 30–50)`
          : k === 'example' ? ` (${wordCount(draft.example ?? "")} words; 40–80)` : '';
        return <label key={k} className="small">{label}<span className="muted">{hint}</span>
          <textarea disabled={off} rows={k === 'example' ? 4 : 2} value={draft[k]} onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} /></label>;
      })}
      {locked.length > 0 && <p className="small muted">Accepted as existing: the name, type and statement of {g.result_micro_id} are edited on the Micro-concepts screen.</p>}
      {q ? <fieldset className="disc-qedit small"><legend>Question</legend>
        <label>Stem<textarea rows={2} value={q.stem} onChange={(e) => setQ({ ...q, stem: e.target.value })} /></label>
        {['A', 'B', 'C', 'D'].map((l) => <div key={l} className="disc-qopt">
          <label className="check" title="The correct option"><input type="radio" name={`ok-${g.group_pk}`} checked={q.correct === l} onChange={() => setQ({ ...q, correct: l })} /> {l}</label>
          <input aria-label={`Option ${l}`} value={q.options[l] ?? ''} onChange={(e) => setOpt(l, e.target.value)} />
          {q.correct === l ? <span className="disc-ok">✓ correct</span>
            : <input aria-label={`Tag for ${l}`} className="disc-tagin" placeholder="which slip gives it (at most 8 words)" value={q.wrong_tags?.[l] ?? ''} onChange={(e) => setTag(l, e.target.value)} />}
        </div>)}
        {g.kind === 'speed_trap' && <label>Quick check<input value={q.quick_check ?? ''} onChange={(e) => setQ({ ...q, quick_check: e.target.value })} /></label>}
        <label className="check"><input type="checkbox" checked={!!q.needs_picture} onChange={(e) => setQ({ ...q, needs_picture: e.target.checked })} /> Needs a picture</label>
        {q.needs_picture && <label>Picture, in plain words<textarea rows={2} value={q.picture_description ?? ''} onChange={(e) => setQ({ ...q, picture_description: e.target.value })} /></label>}
        {qp.length > 0 && <div className="error">The question needs {qp.join(', ')}.</div>}
      </fieldset> : <p className="small muted">No question yet.</p>}
      {mode === 'edit' && <><label className="small" htmlFor={`ed-${g.group_pk}`}>Note (optional, kept in the log)</label>
        <textarea id={`ed-${g.group_pk}`} rows={1} value={note} onChange={(e) => setNote(e.target.value)} /></>}
      {mode === 'edit' && g.status === 'rejected' && <p className="small muted">This group is rejected: the edit is saved on the group only{g.result_micro_id || g.result_spt_id ? ` (${g.result_spt_id ?? g.result_micro_id} stays retired)` : ''}. It is used if you accept the group again.</p>}
      {mode === 'edit' && g.status === 'accepted' && <p className="small muted">Saving also updates {g.kind === 'speed_trap' ? g.result_spt_id : g.result_micro_id} (name, type, statement{g.kind === 'speed_trap' ? ', trap fields' : ''}); the example and question stay with the group.</p>}
      {picWait && <div className="small error">Accept waits for the pictures ({picWait}). Approve them first, or untick "Needs a picture".</div>}
      <div><button className="approve" disabled={busy || missing.length > 0 || qp.length > 0 || !!picWait || (mode === 'edit' && Object.keys(edits).length === 0)} onClick={() => onSave(edits, note)}>
        {mode === 'accept' ? (Object.keys(edits).length ? 'Accept with edits' : 'Accept') : busy ? 'Saving…' : 'Save'}</button>{' '}
        <button className="link small" onClick={onCancel}>Cancel</button>
        {Object.keys(edits).length > 0 && <span className="small muted"> changed: {Object.keys(edits).join(', ')}</span>}</div>
    </div>
  );
}

// ---------------------------------------------------------------- a micro-concept group
/** 0081: a new skill proposed while mapping school questions: the flag and the questions behind it (links to the Mapping tab). */
function MappingOrigin({ c }: { c: Record<string, string | string[] | undefined> }) {
  const qs = Array.isArray(c.questions) ? c.questions : [];
  return (
    <div className="small disc-maporigin"><span className="tag via">Created during mapping to school questions</span>
      {typeof c.mapping_run === 'string' && <span className="muted"> · {c.mapping_run}</span>}
      {qs.length > 0 && <> · questions behind it ({qs.length}): {qs.map((q, i) => <span key={q}>{i > 0 && ', '}<a className="mono" href={mapHash({ sel: q })}>{q}</a></span>)}</>}
    </div>
  );
}
const MICRO_FIELDS: [string, string][] = [['name', 'Title'], ['type', 'Type'], ['statement', 'Statement'], ['example', 'Example']];
function MicroGroupCard({ g, items, all, microName, dup, picked, onPick, onDone, onExisting }: { g: DiscGroup; items: DiscItem[]; all: DiscGroup[];
  microName: (id: string | null) => string | undefined; dup: DupCtx; picked: boolean; onPick: (v: boolean) => void; onDone: () => Promise<void>; onExisting: () => void }) {
  const c = g.chosen as Record<string, string | string[] | undefined>;
  const [mode, setMode] = useState<'none' | 'accept' | 'edit' | 'reject'>('none');
  const [orig, setOrig] = useState(false);
  const { busy, err, act } = useAct(async () => { setMode('none'); await onDone(); });
  const examples = examplesOf(g, items);
  const samples = examples.length ? [] : samplesOf(g, items);
  const byMerge = namedByMerge(g, items) && !titleFromRecord(g);
  const pending = g.status === 'pending';
  const combines = Array.isArray(c.combines) ? c.combines : [];
  const name = currentText(g, 'name'), type = currentText(g, 'type'), statement = currentText(g, 'statement'), example = currentText(g, 'example');
  const q = currentQuestion(g);
  return (
    <section id={`grp-${g.group_pk}`} className={`disc-group st-${g.status}`}>
      <div className="disc-ghead">
        {pending && <input type="checkbox" aria-label={`Select ${g.group_id}`} checked={picked} onChange={(e) => onPick(e.target.checked)} />}
        <SourceBadge s={g.source} />
        <strong className="disc-name">{name}</strong>
        <span className={`tag mtype mt-${type}`}>{TYPE_LABEL[type] ?? type}</span>
        {byMerge && <span className="small muted disc-bymerge" title="The discovery models wrote no name or type; the merge assigned both. Edit them if needed.">name and type by the merge</span>}
        {c.ceiling && <span className={`tag ceil ceil-${c.ceiling}`}>{c.ceiling}</span>}
        <DupBadge g={g} />
        <GroupStatus g={g} />
        <span className="spacer" />
        <Id>{g.group_id}</Id>
      </div>
      <RecordSource g={g} />
      {typeof c.origin === 'string' && c.origin.startsWith('created during mapping') && <MappingOrigin c={c} />}
      <p className="micro-statement">{statement}</p>
      {example && <ExampleLines text={example} />}
      <RecordFlags g={g} />
      {q && <QuestionBox q={q} />}
      {q && (q.needs_picture || g.image_status) && <DiscoveryImages groupPk={g.group_pk} q={q} rejected={g.status === 'rejected'} status={g.image_status} onStatusChange={() => { void onDone(); }} />}
      <dl className="kv small disc-kv">
        <dt>Ceiling</dt><dd>{c.ceiling ?? '—'}{c.ceiling_reason ? ` — ${c.ceiling_reason}` : ''}</dd>
        {combines.length > 0 && <><dt>Combines</dt><dd>{combines.join('; ')}</dd></>}
        {g.reason && <><dt>Grouped because</dt><dd className="muted">{g.reason}</dd></>}
        {g.possible_match?.length > 0 && <><dt>Possible match</dt><dd>{g.possible_match.map((p) => {
          const o = all.find((x) => x.kind === g.kind && x.group_id === p.group_id);
          return <div key={p.group_id}><a href="#" onClick={(e) => { e.preventDefault(); document.getElementById(`grp-${o?.group_pk}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }}>
            {p.group_id}{o ? ` · ${currentText(o, 'name')}` : ''}</a>{p.reason && <span className="muted"> — {p.reason}</span>}</div>;
        })}</dd></>}
        {g.existing_match_micro_id && <><dt>Existing match</dt><dd className="disc-existing">already in CMS as <strong className="mono">{g.existing_match_micro_id}</strong>
          {microName(g.existing_match_micro_id) && <> · {microName(g.existing_match_micro_id)}</>}
          {g.existing_match?.confidence && <span className={`tag ${g.existing_match.confidence === 'high' ? 'same' : 'mismatch'}`}>{g.existing_match.confidence}</span>}
          {g.existing_match?.reason && <span className="muted"> — {g.existing_match.reason}</span>}</dd></>}
        <DupRows g={g} ctx={dup} tab="micro" />
      </dl>
      <button className="link small disc-orig-toggle" aria-expanded={orig} onClick={() => setOrig(!orig)}>{orig ? '▾' : '▸'} Original texts</button>
      {orig && <div className="disc-orig">
        {titleFromRecord(g) && String(c.name ?? '').trim() && String(c.name).trim() !== name.trim()
          && <div className="small"><span className="muted">Merge name (before the record's title):</span> {String(c.name)}</div>}
        <div className="small"><span className="muted">Merge text (kept item):</span> {String(c.statement ?? '')}</div>
        {c.failure && <div className="small"><span className="muted">Failure:</span> {String(c.failure)}</div>}
        {'needs_picture' in g.chosen && <div className="small"><span className="muted">Needs picture (item):</span> {g.chosen.needs_picture === true ? 'Yes' : 'No'}</div>}
        {examples.length > 0 && <div className={`disc-samples n${examples.length}`}>{examples.map((x) => <ExampleBox key={`${x.model}${x.idx}`} x={x} statement={itemStatement(items, x)} />)}</div>}
        {samples.length > 0 && <div className={`disc-samples n${samples.length}`}>{samples.map((s) => <SampleBox key={`${s.model}${s.idx}`} model={s.model} idx={s.idx} s={s.sample} flags={s.flags} />)}</div>}
        {g.question && g.review_edits && 'question' in g.review_edits && <QuestionBox q={g.question} title="The model's question (before your edit)" />}
      </div>}
      {err && <p className="error small">{err}</p>}
      {!pending && <p className="small disc-outcome">{outcomeText(g)}{g.decided_at && <span className="muted"> · {new Date(g.decided_at).toLocaleString()}</span>}</p>}
      {mode === 'none' && <Actions g={g} busy={busy} onAccept={() => act(() => acceptGroup(g.group_pk, {}))} onExisting={onExisting}
        onEditAccept={() => setMode('accept')} onEdit={() => setMode('edit')} onReject={() => setMode('reject')} />}
      {(mode === 'accept' || mode === 'edit') && <RecordEditor g={g} fields={MICRO_FIELDS} mode={mode} busy={busy}
        locked={mode === 'edit' && g.status === 'accepted_existing' ? ['name', 'type', 'statement'] : []}
        onSave={(edits, note) => act(() => (mode === 'accept' ? acceptGroup(g.group_pk, edits) : editGroup(g.group_pk, edits, note)))} onCancel={() => setMode('none')} />}
      {mode === 'reject' && <RejectBox g={g} busy={busy} onReject={(note) => act(() => rejectGroup(g.group_pk, note))} onCancel={() => setMode('none')} />}
    </section>
  );
}
const itemStatement = (items: DiscItem[], x: ExampleRow) => {
  const it = items.find((i) => i.model === x.model && i.idx === x.idx && i.kind === 'micro_concept');
  return it ? String(it.payload.statement ?? '') : '';
};

/** The example as four lines (record v2 shape), else one paragraph as before. */
function ExampleLines({ text }: { text: string }) {
  const parts = exampleParts(text);
  if (!parts) return <p className="small disc-example-line"><strong>Example:</strong> {text}</p>;
  return <dl className="small disc-example-parts">{parts.map((p) => <Fragment key={p.label}><dt>{p.label}</dt><dd>{p.text}</dd></Fragment>)}</dl>;
}

function ExampleBox({ x, statement }: { x: ExampleRow; statement?: string }) {
  return (
    <div className={`disc-sample ${x.model}`}>
      <div className="small muted disc-sample-head">{x.model === 'claude' ? "Claude's text" : "Gemini's text"} <span className="mono">#{x.idx}</span>
        {x.used && <span className="tag same disc-kept" title="The merge kept this item's statement, example and ceiling for the group.">kept</span>}</div>
      {statement && <p className="small"><strong>{statement}</strong></p>}
      <p className="disc-example">{x.example}</p>
      {x.needs_picture && <div className="small disc-pic"><strong>Needs a picture</strong></div>}
      {x.flags.length > 0 && <div className="small disc-flags">{x.flags.map((f, i) => <div key={i}>⚑ {f}</div>)}</div>}
    </div>
  );
}

function QuestionBox({ q, title }: { q: GroupQuestion; title?: string }) {
  const opts = questionOptions(q);
  return (
    <div className="disc-question">
      <div className="small muted disc-sample-head">{title ?? 'Question'}{!title && q.model && <> · draft, not a bank question</>}</div>
      <p className="disc-stem">{q.stem}</p>
      <ul className="plain disc-opts small">{opts.map((o) => (
        <li key={o.letter} className={o.correct ? 'correct' : ''}><span className="mono disc-letter">{o.letter}</span> {o.text}
          {o.correct ? <span className="disc-ok"> ✓ correct</span> : o.tag && <span className="muted disc-tag"> — {o.tag}</span>}</li>))}</ul>
      {q.quick_check && <div className="small"><strong>Quick check:</strong> {q.quick_check}</div>}
      {q.needs_picture && <div className="small disc-pic"><strong>Picture:</strong> {q.picture_description || <span className="error">no description</span>}</div>}
    </div>
  );
}

function SampleBox({ model, idx, s, flags }: { model: 'claude' | 'gemini'; idx: number; s: Sample | null; flags: string[] }) {
  const opts = sampleOptions(s);
  return (
    <div className={`disc-sample ${model}`}>
      <div className="small muted disc-sample-head">{model === 'claude' ? "Claude's sample" : "Gemini's sample"} <span className="mono">#{idx}</span>{s?.format && <> · {s.format}</>}</div>
      {!s ? <p className="muted small">No sample.</p> : <>
        <p className="disc-stem">{s.stem}</p>
        {opts.length > 0 && <ul className="plain disc-opts small">{opts.map((o) => (
          <li key={o.letter} className={o.correct ? 'correct' : ''}><span className="mono disc-letter">{o.letter}</span> {o.text}
            {o.correct ? <span className="disc-ok"> ✓ correct</span> : o.tag && <span className="muted disc-tag"> — {o.tag}</span>}</li>))}</ul>}
        {opts.length === 0 && <div className="small"><strong>Correct:</strong> {String(s.correct ?? '—')}{s.accepted_answers && s.accepted_answers.length > 0 && <span className="muted"> (accepted: {s.accepted_answers.join(', ')})</span>}</div>}
        {s.solution && <div className="small"><strong>Solution:</strong> {s.solution}</div>}
        {opts.length === 0 && s.wrong_answers && s.wrong_answers.length > 0 && <div className="small"><strong>Wrong answers:</strong>
          <ul className="plain">{s.wrong_answers.map((w, i) => <li key={i}><span className="mono">{String(w.value)}</span> — {w.from_failure}</li>)}</ul></div>}
        {s.needs_picture && <div className="small disc-pic"><strong>Picture:</strong> {s.picture_description || <span className="error">no description</span>}</div>}
      </>}
      {flags.length > 0 && <div className="small disc-flags">{flags.map((x, i) => <div key={i}>⚑ {x}</div>)}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- a speed-trap group
function TrapGroupCard({ g, items, microName, dup, picked, onPick, onDone }: { g: DiscGroup; items: DiscItem[]; microName: (id: string | null) => string | undefined;
  dup: DupCtx; picked: boolean; onPick: (v: boolean) => void; onDone: () => Promise<void> }) {
  const [mode, setMode] = useState<'none' | 'accept' | 'edit' | 'reject'>('none');
  const [orig, setOrig] = useState(false);
  const { busy, err, act } = useAct(async () => { setMode('none'); await onDone(); });
  const pending = g.status === 'pending';
  const its = trapItemsOf(g, items);
  const link = linkText(g);
  const t = (k: string) => currentText(g, k);
  const q = currentQuestion(g);
  return (
    <section id={`grp-${g.group_pk}`} className={`disc-group st-${g.status}`}>
      <div className="disc-ghead">
        {pending && <input type="checkbox" aria-label={`Select ${g.group_id}`} checked={picked} onChange={(e) => onPick(e.target.checked)} />}
        <SourceBadge s={g.source} />
        <strong className="disc-name">{t('scenario')}</strong>
        <DupBadge g={g} />
        <GroupStatus g={g} />
        <span className="spacer" />
        <Id>{g.group_id}</Id>
      </div>
      <RecordSource g={g} />
      <p className="micro-statement">{t('rule')}</p>
      <dl className="kv small disc-kv">
        {TRAP_FIELDS.filter(([k]) => k !== 'scenario' && k !== 'rule').map(([k, label]) => <span key={k} style={{ display: 'contents' }}><dt>{label}</dt><dd>{t(k) || '—'}</dd></span>)}
        <DupRows g={g} ctx={dup} tab="traps" />
      </dl>
      <RecordFlags g={g} />
      {q && <QuestionBox q={q} />}
      {q && (q.needs_picture || g.image_status) && <DiscoveryImages groupPk={g.group_pk} q={q} rejected={g.status === 'rejected'} status={g.image_status} onStatusChange={() => { void onDone(); }} />}
      {link && <p className="small muted disc-link">Suggested link: {link}{microName(g.related_micro_id) ? ` (${microName(g.related_micro_id)})` : ''} — info only, stored as given</p>}
      <button className="link small disc-orig-toggle" aria-expanded={orig} onClick={() => setOrig(!orig)}>{orig ? '▾' : '▸'} Original texts</button>
      {orig && <div className={`disc-samples disc-orig n${its.length}`}>{its.map((i) => (
        <div key={i.item_id} className={`disc-sample ${i.model}`}>
          <div className="small muted disc-sample-head">{i.model === 'claude' ? "Claude's text" : "Gemini's text"} <span className="mono">#{i.idx}</span></div>
          <dl className="kv small">{TRAP_FIELDS.map(([k, label]) => <span key={k} style={{ display: 'contents' }}><dt>{label}</dt><dd>{String(i.payload[k] ?? '—')}</dd></span>)}</dl>
        </div>))}
        {g.question && g.review_edits && 'question' in g.review_edits && <QuestionBox q={g.question} title="The model's question (before your edit)" />}
      </div>}
      {err && <p className="error small">{err}</p>}
      {!pending && <p className="small disc-outcome">{outcomeText(g)}{g.decided_at && <span className="muted"> · {new Date(g.decided_at).toLocaleString()}</span>}</p>}
      {mode === 'none' && <Actions g={g} busy={busy} onAccept={() => act(() => acceptTrap(g.group_pk, {}))}
        onEditAccept={() => setMode('accept')} onEdit={() => setMode('edit')} onReject={() => setMode('reject')} />}
      {(mode === 'accept' || mode === 'edit') && <RecordEditor g={g} fields={TRAP_FIELDS} mode={mode} busy={busy} locked={[]}
        onSave={(edits, note) => act(() => (mode === 'accept' ? acceptTrap(g.group_pk, edits) : editGroup(g.group_pk, edits, note)))} onCancel={() => setMode('none')} />}
      {mode === 'reject' && <RejectBox g={g} busy={busy} onReject={(note) => act(() => rejectGroup(g.group_pk, note))} onCancel={() => setMode('none')} />}
    </section>
  );
}

// ---------------------------------------------------------------- dialogs
/** Accept as existing: the merged title + statement and the existing ones side by side; Sambit chooses to keep the existing
 *  text or replace its title and statement (0077: only the fields that differ are sent). */
function ExistingDialog({ g, micros, onClose, onDone }: { g: DiscGroup; micros: ConceptMicro[]; onClose: () => void; onDone: () => Promise<void> }) {
  const [id, setId] = useState(g.existing_match_micro_id ?? micros[0]?.micro_id ?? '');
  const [note, setNote] = useState('');
  const [choice, setChoice] = useState<'keep' | 'replace' | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const m = micros.find((x) => x.micro_id === id);
  const merged = currentText(g, 'statement'), mergedName = currentText(g, 'name');
  const sameStmt = (m?.statement ?? '').trim() === merged.trim(), sameName = (m?.name ?? '').trim() === mergedName.trim();
  const same = sameStmt && sameName;
  const ready = !!id && (same || choice !== null);
  const run = async () => {
    setBusy(true); setErr(null);
    const rep = choice === 'replace' && !same;
    try { await acceptExisting(g.group_pk, id, note, rep && !sameStmt ? merged : null, rep && !sameName ? mergedName : null); await onDone(); }
    catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Accept as existing" onClick={(e) => e.stopPropagation()}>
        <h2>Accept {g.group_id} as an existing micro-concept</h2>
        <p className="small muted">Links this group to a micro-concept already in the CMS. Nothing new is created; the decision is logged.</p>
        <label className="small">Micro-concept <select value={id} onChange={(e) => { setId(e.target.value); setChoice(null); }}>
          {micros.map((x) => <option key={x.micro_id} value={x.micro_id}>{x.micro_id} · {x.name}{x.micro_id === g.existing_match_micro_id ? ' (suggested)' : ''}</option>)}</select></label>
        <div className="disc-compare small">
          <label className={`disc-choice ${choice === 'keep' ? 'on' : ''}`}>
            <div><input type="radio" name={`ch-${g.group_pk}`} disabled={same} checked={choice === 'keep'} onChange={() => setChoice('keep')} /> <strong>Keep the existing text</strong></div>
            <div className="muted">In the CMS{id === g.existing_match_micro_id ? ' (suggested by the merge)' : ''}</div>
            {m ? <><strong>{m.name}</strong> <Id>{m.micro_id}</Id><p>{m.statement ?? <span className="muted">No statement</span>}</p>
              <span className={`tag mtype mt-${m.type}`}>{TYPE_LABEL[m.type] ?? m.type}</span></> : <p className="muted">Choose one.</p>}
          </label>
          <label className={`disc-choice ${choice === 'replace' ? 'on' : ''}`}>
            <div><input type="radio" name={`ch-${g.group_pk}`} disabled={same} checked={choice === 'replace'} onChange={() => setChoice('replace')} /> <strong>Replace its title and statement with the merged ones</strong></div>
            <div className="muted">This group ({SOURCE_LABEL[g.source]}){g.final ? ', merged record' : ', merge text'}</div>
            <strong>{currentText(g, 'name')}</strong><p>{merged}</p>
            <span className={`tag mtype mt-${currentText(g, 'type')}`}>{TYPE_LABEL[currentText(g, 'type')] ?? currentText(g, 'type')}</span>
          </label>
        </div>
        {same && <p className="small muted">The titles and statements are the same: nothing to choose.</p>}
        {g.existing_match?.reason && <p className="small muted">Merge's reason: {g.existing_match.reason}{g.existing_match.confidence ? ` (confidence ${g.existing_match.confidence})` : ''}</p>}
        <label className="small" htmlFor={`ex-${g.group_pk}`}>Note (optional, kept in the log)</label>
        <textarea id={`ex-${g.group_pk}`} rows={2} value={note} onChange={(e) => setNote(e.target.value)} style={{ width: '100%' }} />
        {err && <p className="error small">{err}</p>}
        <div><button className="approve" disabled={busy || !ready} onClick={run}>{busy ? 'Saving…' : choice === 'replace' && !same ? `Accept as ${id}, replace its ${sameName ? 'statement' : sameStmt ? 'title' : 'title and statement'}` : `Accept as ${id || '…'}`}</button>{' '}
          <button className="link small" onClick={onClose}>Cancel</button>{!ready && id && <span className="small muted"> Choose keep or replace.</span>}</div>
      </div>
    </div>
  );
}

function BulkDialog({ r, kind, onClose }: { r: BulkResult; kind: string; onClose: () => void }) {
  const nEx = r.ok.filter((x) => x.existing).length;
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Bulk accept" onClick={(e) => e.stopPropagation()}>
        <h2>Accepted {r.ok.length}{nEx ? ` (${nEx} as existing)` : ''} · skipped {r.skipped?.length ?? 0} · failed {r.failed.length}</h2>
        {r.ok.length > 0 && <p className="small">{r.ok.map((x) => `${x.group_id} → ${x.existing ? 'existing ' : ''}${x.id}`).join(', ')}</p>}
        {(r.skipped?.length ?? 0) > 0 && <><p className="small"><strong>Skipped</strong> (still selected; decide them one by one):</p>
          <table className="list small"><thead><tr><th>Group</th><th>Why</th></tr></thead>
            <tbody>{r.skipped!.map((x) => <tr key={x.group_id}><td className="mono">{x.group_id}</td><td>{x.why.join('; ')}</td></tr>)}</tbody></table></>}
        {r.failed.length > 0 && <><p className="small"><strong>Failed</strong></p><table className="list small"><thead><tr><th>Group</th><th>Why</th></tr></thead>
          <tbody>{r.failed.map((x) => <tr key={x.group_id}><td className="mono">{x.group_id}</td><td>{x.error}</td></tr>)}</tbody></table></>}
        <p className="muted small">{kind === 'micro_concept' ? 'New micro-concepts start as proposed; accepted-as-existing groups keep the existing text.' : 'New speed traps start as proposed.'}</p>
        <div><button onClick={onClose} autoFocus>OK</button></div>
      </div>
    </div>
  );
}

