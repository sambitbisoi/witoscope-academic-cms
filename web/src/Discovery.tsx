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
import { useEffect, useMemo, useState } from 'react';
import { Id } from './Id';
import { acceptExisting, acceptGroup, acceptTrap, conceptMicros, discConcepts, discGroups, discGroupsByPk, discItems, discRuns, rejectGroup, type ConceptMicro } from './discoveryApi';
import { anyDiscFilter, discHash, dupFlags, dupText, editsOf, GROUP_STATUS_LABEL, groupMatches, linkText, MAX_MICRO, NO_DISC_FILTERS, outcomeText, over12, RUN_STATUS_LABEL,
  examplesOf, namedByMerge, questionOptions, sampleOptions, samplesOf, sortGroups, SOURCE_LABEL, trapItemsOf, visibleRuns, wordCount, type BulkResult, type DiscConcept, type DiscFilters, type DiscGroup, type DiscItem,
  type DiscRoute, type DiscRun, type DupFlag, type ExampleRow, type GroupQuestion, type Sample } from './discoveryLogic';
import { TYPE_LABEL } from './microLogic';

const go = (r: Partial<DiscRoute>) => { location.hash = discHash(r); };
const CEILINGS = ['Simple', 'Medium', 'Complex', 'Achiever'];
const TRAP_FIELDS: [string, string][] = [['scenario', 'Scenario'], ['clue', 'Clue in the question'], ['lengthy_way', 'Lengthy way'], ['quick_way', 'Quick way'],
  ['holds_when', 'When it holds'], ['example', 'Example'], ['rule', 'Rule to teach']];

export function MicroTabs({ on }: { on: 'tree' | 'discovery' }) {
  return (
    <div role="tablist" className="tabs">
      <button role="tab" aria-selected={on === 'tree'} className={on === 'tree' ? 'on' : ''} onClick={() => { location.hash = '#/micro-concepts'; }}>Tree</button>
      <button role="tab" aria-selected={on === 'discovery'} className={on === 'discovery' ? 'on' : ''} onClick={() => { location.hash = '#/micro-concepts/discovery'; }}>Discovery</button>
    </div>
  );
}

export function DiscoveryScreen({ route }: { route: DiscRoute }) {
  const [runs, setRuns] = useState<DiscRun[] | null>(null);
  const [concepts, setConcepts] = useState<DiscConcept[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [showSuperseded, setShowSuperseded] = useState(false);
  useEffect(() => { discRuns().then(setRuns).catch((e) => setError(e.message)); }, [tick]);
  useEffect(() => { setConcepts(null); if (route.run) discConcepts(route.run).then(setConcepts).catch((e) => setError(e.message)); }, [route.run, tick]);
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
          (or speed trap); Accept as existing links the group to a micro-concept already in the CMS and creates nothing. No question is imported here. Every decision is logged.</div></div>
      <div className="filters small">
        <label>Run <select aria-label="Run" value={route.run ?? ''} onChange={(e) => go({ run: e.target.value || null, tab: route.tab })}>
          <option value="">Choose a run…</option>
          {listed.map((r) => <option key={r.run_id} value={r.run_id}>{r.run_id} · {r.scope.concepts.length} concepts · {new Date(r.created_at).toLocaleDateString()}{r.status === 'superseded' ? ' · superseded' : ''}</option>)}</select></label>
        {nSuperseded > 0 && <label className="check"><input type="checkbox" checked={showSuperseded} onChange={(e) => setShowSuperseded(e.target.checked)} /> Show superseded runs ({nSuperseded})</label>}
        {run && <span className="muted">{run.scope.chapters.join(', ')} · Claude {run.models.claude ?? '—'} · Gemini {run.models.gemini ?? '—'} · prompt {run.prompt_versions.discovery?.version}
          {run.spend_usd != null && <> · spend ${Number(run.spend_usd).toFixed(2)}</>}</span>}
      </div>
      {run?.status === 'superseded' && <p className="small disc-superseded">This run is superseded by <a href={discHash({ run: run.superseded_by })}>{run.superseded_by}</a>
        {run.superseded_at && <> on {new Date(run.superseded_at).toLocaleDateString()}</>}. Its groups are kept unchanged and can still be reviewed.</p>}
      {!run ? <RunList runs={listed} hidden={showSuperseded ? 0 : nSuperseded} /> : !concepts ? <p className="muted">Loading…</p> : (
        <>
          <div className="disc-banner small">
            <strong>{concepts.reduce((a, c) => a + c.n_pending, 0)}</strong> of {concepts.reduce((a, c) => a + c.n_groups, 0)} micro-concept groups pending ·{' '}
            <strong>{concepts.reduce((a, c) => a + c.n_traps_pending, 0)}</strong> of {concepts.reduce((a, c) => a + c.n_traps, 0)} speed-trap groups pending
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
                concepts={concepts} jump={route.group ?? null} onChanged={() => setTick((t) => t + 1)} />}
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
          <td><a href={discHash({ run: r.run_id })}>{r.run_id}</a></td><td>{r.scope.chapters.join(', ')}</td><td>{r.scope.concepts.length}</td>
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

function ConceptGroups({ run, concept, concepts, tab, jump, onChanged }: { run: string; concept: DiscConcept; concepts: DiscConcept[]; tab: 'micro' | 'traps';
  jump: number | null; onChanged: () => void }) {
  const [groups, setGroups] = useState<DiscGroup[] | null>(null);
  const [items, setItems] = useState<DiscItem[]>([]);
  const [micros, setMicros] = useState<ConceptMicro[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [f, setF] = useState<DiscFilters>(NO_DISC_FILTERS);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [bulk, setBulk] = useState<BulkResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [existingFor, setExistingFor] = useState<DiscGroup | null>(null);
  const [reload, setReload] = useState(0);
  const [others, setOthers] = useState<OtherGroup[]>([]);
  useEffect(() => {
    Promise.all([discGroups(run, concept.concept_id), discItems(run, concept.concept_id), conceptMicros(concept.concept_id)])
      .then(async ([g, i, m]) => {
        const pks = [...new Set(g.flatMap((x) => dupFlags(x).map((f) => f.group_pk)).filter((x): x is number => x != null))];
        setOthers(await discGroupsByPk(pks));
        setGroups(sortGroups(g)); setItems(i); setMicros(m);
      }).catch((e) => setErr(e.message));
  }, [run, concept.concept_id, reload]);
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
  const changed = () => { setReload((x) => x + 1); onChanged(); };
  const set = (p: Partial<DiscFilters>) => setF({ ...f, ...p });
  const pendingShown = shown.filter((g) => g.status === 'pending');
  const runBulk = async () => {
    setBusy(true);
    const res: BulkResult = { ok: [], failed: [] };
    for (const g of shown.filter((x) => picked.has(x.group_pk) && x.status === 'pending')) {
      try { const r = kind === 'micro_concept' ? await acceptGroup(g.group_pk, {}) : await acceptTrap(g.group_pk, {}); res.ok.push({ group_id: g.group_id, id: (r.micro_id ?? r.spt_id)! }); }
      catch (e) { res.failed.push({ group_id: g.group_id, error: (e as Error).message }); }
    }
    setBusy(false); setPicked(new Set()); setBulk(res); changed();
  };
  if (err) return <p className="error">{err}</p>;
  if (!groups) return <p className="muted">Loading…</p>;
  const microName = (id: string | null) => micros.find((m) => m.micro_id === id)?.name;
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
        {anyDiscFilter(f) && <button className="link small" onClick={() => setF(NO_DISC_FILTERS)}>Clear filters</button>}
        <span className="muted">{shown.length} group{shown.length === 1 ? '' : 's'}</span>
        <span className="spacer" />
        {pendingShown.length > 0 && <label className="check"><input type="checkbox" checked={pendingShown.every((g) => picked.has(g.group_pk))}
          onChange={(e) => setPicked(e.target.checked ? new Set(pendingShown.map((g) => g.group_pk)) : new Set())} /> Select all pending</label>}
        <button className="approve" disabled={busy || picked.size === 0} onClick={runBulk}>{busy ? 'Accepting…' : `Accept selected (${picked.size})`}</button>
      </div>
      {shown.length === 0 && <p className="muted">{groups.some((g) => g.kind === kind) ? 'Nothing matches.' : tab === 'traps' ? 'No speed traps for this concept.' : 'No groups.'}</p>}
      {shown.map((g) => kind === 'micro_concept'
        ? <MicroGroupCard key={g.group_pk} g={g} items={items} all={groups} microName={microName} dup={dupCtx} picked={picked.has(g.group_pk)}
            onPick={(v) => { const n = new Set(picked); if (v) n.add(g.group_pk); else n.delete(g.group_pk); setPicked(n); }} onChanged={changed} onExisting={() => setExistingFor(g)} />
        : <TrapGroupCard key={g.group_pk} g={g} items={items} microName={microName} dup={dupCtx} picked={picked.has(g.group_pk)}
            onPick={(v) => { const n = new Set(picked); if (v) n.add(g.group_pk); else n.delete(g.group_pk); setPicked(n); }} onChanged={changed} />)}
      {existingFor && <ExistingDialog g={existingFor} micros={micros} onClose={() => setExistingFor(null)} onDone={() => { setExistingFor(null); changed(); }} />}
      {bulk && <BulkDialog r={bulk} kind={kind} onClose={() => setBulk(null)} />}
    </div>
  );
}

/** "Possible duplicate" rows of a group: the other concept and group (a link that jumps there), the reason, the suggested owner. */
function DupRows({ g, ctx, tab }: { g: DiscGroup; ctx: DupCtx; tab: 'micro' | 'traps' }) {
  const flags = dupFlags(g);
  if (!flags.length) return null;
  const name = (pk: number | null) => { const o = ctx.other(pk); return o ? String((g.kind === 'speed_trap' ? o.chosen.scenario : o.chosen.name) ?? o.group_id) : undefined; };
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

// ---------------------------------------------------------------- a micro-concept group
function MicroGroupCard({ g, items, all, microName, dup, picked, onPick, onChanged, onExisting }: { g: DiscGroup; items: DiscItem[]; all: DiscGroup[];
  microName: (id: string | null) => string | undefined; dup: DupCtx; picked: boolean; onPick: (v: boolean) => void; onChanged: () => void; onExisting: () => void }) {
  const c = g.chosen as Record<string, string | string[] | undefined>;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ name: String(c.name ?? ''), statement: String(c.statement ?? ''), type: String(c.type ?? '') });
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const examples = examplesOf(g, items);
  const samples = examples.length ? [] : samplesOf(g, items);
  const byMerge = namedByMerge(g, items);
  const pending = g.status === 'pending';
  const act = async (fn: () => Promise<unknown>) => { setBusy(true); setErr(null); try { await fn(); onChanged(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  const edits = editsOf(g.chosen, draft);
  const combines = Array.isArray(c.combines) ? c.combines : [];
  return (
    <section id={`grp-${g.group_pk}`} className={`disc-group ${pending ? '' : 'decided'}`}>
      <div className="disc-ghead">
        {pending && <input type="checkbox" aria-label={`Select ${g.group_id}`} checked={picked} onChange={(e) => onPick(e.target.checked)} />}
        <SourceBadge s={g.source} />
        <strong className="disc-name">{c.name}</strong>
        <span className={`tag mtype mt-${c.type}`}>{TYPE_LABEL[String(c.type)] ?? c.type}</span>
        {byMerge && <span className="small muted disc-bymerge" title="The discovery models wrote no name or type; the merge assigned both. Edit them before accepting if needed.">name and type by the merge</span>}
        {c.ceiling && <span className={`tag ceil ceil-${c.ceiling}`}>{c.ceiling}</span>}
        <DupBadge g={g} />
        <GroupStatus g={g} />
        <span className="spacer" />
        <Id>{g.group_id}</Id>
      </div>
      <p className="micro-statement">{c.statement}</p>
      <dl className="kv small disc-kv">
        {c.failure && <><dt>Failure</dt><dd>{c.failure}</dd></>}
        <dt>Ceiling</dt><dd>{c.ceiling ?? '—'}{c.ceiling_reason ? ` — ${c.ceiling_reason}` : ''}</dd>
        {combines.length > 0 && <><dt>Combines</dt><dd>{combines.join('; ')}</dd></>}
        {'needs_picture' in g.chosen && <><dt>Needs picture</dt><dd>{g.chosen.needs_picture === true ? 'Yes' : 'No'}</dd></>}
        {g.reason && <><dt>Grouped because</dt><dd className="muted">{g.reason}</dd></>}
        {g.possible_match?.length > 0 && <><dt>Possible match</dt><dd>{g.possible_match.map((p) => {
          const o = all.find((x) => x.kind === g.kind && x.group_id === p.group_id);
          return <div key={p.group_id}><a href="#" onClick={(e) => { e.preventDefault(); document.getElementById(`grp-${o?.group_pk}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }}>
            {p.group_id}{o ? ` · ${String(o.chosen.name)}` : ''}</a>{p.reason && <span className="muted"> — {p.reason}</span>}</div>;
        })}</dd></>}
        {g.existing_match_micro_id && <><dt>Existing match</dt><dd className="disc-existing">already in CMS as <strong className="mono">{g.existing_match_micro_id}</strong>
          {microName(g.existing_match_micro_id) && <> · {microName(g.existing_match_micro_id)}</>}
          {g.existing_match?.confidence && <span className="tag same">{g.existing_match.confidence}</span>}{g.existing_match?.reason && <span className="muted"> — {g.existing_match.reason}</span>}</dd></>}
        <DupRows g={g} ctx={dup} tab="micro" />
      </dl>
      {examples.length > 0 && <div className={`disc-samples n${examples.length}`}>
        {examples.map((x) => <ExampleBox key={`${x.model}${x.idx}`} x={x} />)}
      </div>}
      {samples.length > 0 && <div className={`disc-samples n${samples.length}`}>
        {samples.map((s) => <SampleBox key={`${s.model}${s.idx}`} model={s.model} idx={s.idx} s={s.sample} flags={s.flags} />)}
      </div>}
      {g.question && <QuestionBox q={g.question} />}
      {err && <p className="error small">{err}</p>}
      {!pending && <p className="small disc-outcome">{outcomeText(g)}{g.edited && <span className="muted"> (edited: {Object.keys(g.edited).join(', ')})</span>}
        {g.decided_at && <span className="muted"> · {new Date(g.decided_at).toLocaleString()}</span>}</p>}
      {pending && !editing && !rejecting && (
        <div className="micro-actions">
          <button className="approve" disabled={busy} onClick={() => act(() => acceptGroup(g.group_pk, {}))}>Accept</button>
          <button className="secondary" disabled={busy} onClick={onExisting}>Accept as existing…</button>
          <button className="secondary" disabled={busy} onClick={() => setEditing(true)}>Edit, then accept…</button>
          <button className="reject" disabled={busy} onClick={() => setRejecting(true)}>Reject…</button>
        </div>
      )}
      {editing && (
        <div className="micro-confirm disc-edit">
          <label className="small">Name{byMerge && <span className="muted"> (from the merge)</span>} <span className="muted">({wordCount(draft.name)} words; at most 12)</span><input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
          <label className="small">Statement <span className="muted">({wordCount(draft.statement)} words; aim for 15–20, at most 30)</span>
            <textarea rows={2} value={draft.statement} onChange={(e) => setDraft({ ...draft, statement: e.target.value })} /></label>
          <label className="small">Type{byMerge && <span className="muted"> (from the merge)</span>} <select value={draft.type} onChange={(e) => setDraft({ ...draft, type: e.target.value })}>
            {Object.entries(TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <div><button className="approve" disabled={busy || !draft.name.trim() || !draft.statement.trim()} onClick={() => act(() => acceptGroup(g.group_pk, edits))}>
            {Object.keys(edits).length ? 'Accept with edits' : 'Accept'}</button>{' '}
            <button className="link small" onClick={() => { setEditing(false); setDraft({ name: String(c.name ?? ''), statement: String(c.statement ?? ''), type: String(c.type ?? '') }); }}>Cancel</button></div>
        </div>
      )}
      {rejecting && (
        <div className="micro-confirm">
          <label className="small" htmlFor={`rj-${g.group_pk}`}>Note (optional, kept in the log)</label>
          <textarea id={`rj-${g.group_pk}`} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          <div><button className="reject" disabled={busy} onClick={() => act(() => rejectGroup(g.group_pk, note))}>Reject</button>{' '}
            <button className="link small" onClick={() => { setRejecting(false); setNote(''); }}>Cancel</button></div>
        </div>
      )}
    </section>
  );
}

function ExampleBox({ x }: { x: ExampleRow }) {
  return (
    <div className={`disc-sample ${x.model}`}>
      <div className="small muted disc-sample-head">{x.model === 'claude' ? "Claude's example" : "Gemini's example"} <span className="mono">#{x.idx}</span>
        {x.used && <span className="tag same disc-kept" title="The merge kept this item's statement, example and ceiling for the group.">kept</span>}</div>
      <p className="disc-example">{x.example}</p>
      {x.needs_picture && <div className="small disc-pic"><strong>Needs a picture</strong></div>}
      {x.flags.length > 0 && <div className="small disc-flags">{x.flags.map((f, i) => <div key={i}>⚑ {f}</div>)}</div>}
    </div>
  );
}

function QuestionBox({ q }: { q: GroupQuestion }) {
  const opts = questionOptions(q);
  return (
    <div className="disc-question">
      <div className="small muted disc-sample-head">Written question{q.model && <> · {q.model}</>}{q.prompt_version && <> · prompt {q.prompt_version}</>}</div>
      <p className="disc-stem">{q.stem}</p>
      <ul className="plain disc-opts small">{opts.map((o) => (
        <li key={o.letter} className={o.correct ? 'correct' : ''}><span className="mono disc-letter">{o.letter}</span> {o.text}
          {o.correct ? <span className="disc-ok"> ✓ correct</span> : o.tag && <span className="muted disc-tag"> — {o.tag}</span>}</li>))}</ul>
      {q.needs_picture && <div className="small disc-pic"><strong>Picture:</strong> {q.picture_description || <span className="error">no description</span>}</div>}
      {q.problem && <div className="small disc-flags">⚑ Problem: {q.problem}</div>}
      {(q.flags ?? []).filter((f) => !f.startsWith('problem:')).map((f, i) => <div key={i} className="small disc-flags">⚑ {f}</div>)}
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
function TrapGroupCard({ g, items, microName, dup, picked, onPick, onChanged }: { g: DiscGroup; items: DiscItem[]; microName: (id: string | null) => string | undefined;
  dup: DupCtx; picked: boolean; onPick: (v: boolean) => void; onChanged: () => void }) {
  const c = g.chosen as Record<string, string | undefined>;
  const init = Object.fromEntries(TRAP_FIELDS.map(([k]) => [k, String(c[k] ?? '')]));
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>(init);
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const pending = g.status === 'pending';
  const act = async (fn: () => Promise<unknown>) => { setBusy(true); setErr(null); try { await fn(); onChanged(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  const examples = trapItemsOf(g, items).map((i) => ({ model: i.model, example: String(i.payload.example ?? '') })).filter((x) => x.example);
  const link = linkText(g);
  return (
    <section id={`grp-${g.group_pk}`} className={`disc-group ${pending ? '' : 'decided'}`}>
      <div className="disc-ghead">
        {pending && <input type="checkbox" aria-label={`Select ${g.group_id}`} checked={picked} onChange={(e) => onPick(e.target.checked)} />}
        <SourceBadge s={g.source} />
        <strong className="disc-name">{c.scenario}</strong>
        <DupBadge g={g} />
        <GroupStatus g={g} />
        <span className="spacer" />
        <Id>{g.group_id}</Id>
      </div>
      <p className="micro-statement">{c.rule}</p>
      <dl className="kv small disc-kv">
        {TRAP_FIELDS.filter(([k]) => k !== 'scenario' && k !== 'rule' && k !== 'example').map(([k, label]) => <span key={k} style={{ display: 'contents' }}><dt>{label}</dt><dd>{c[k] ?? '—'}</dd></span>)}
        <dt>Example{examples.length > 1 ? 's' : ''}</dt><dd>{examples.length ? examples.map((x) => <div key={x.model}><span className="muted">{x.model === 'claude' ? 'Claude' : 'Gemini'}:</span> {x.example}</div>) : c.example ?? '—'}</dd>
        <DupRows g={g} ctx={dup} tab="traps" />
      </dl>
      {link && <p className="small muted disc-link">Suggested link: {link}{microName(g.related_micro_id) ? ` (${microName(g.related_micro_id)})` : ''} — info only, stored as given</p>}
      {err && <p className="error small">{err}</p>}
      {!pending && <p className="small disc-outcome">{outcomeText(g)}{g.edited && <span className="muted"> (edited: {Object.keys(g.edited).join(', ')})</span>}</p>}
      {pending && !editing && !rejecting && (
        <div className="micro-actions">
          <button className="approve" disabled={busy} onClick={() => act(() => acceptTrap(g.group_pk, {}))}>Accept</button>
          <button className="secondary" disabled={busy} onClick={() => setEditing(true)}>Edit, then accept…</button>
          <button className="reject" disabled={busy} onClick={() => setRejecting(true)}>Reject…</button>
        </div>
      )}
      {editing && (
        <div className="micro-confirm disc-edit">
          {TRAP_FIELDS.map(([k, label]) => <label key={k} className="small">{label}<textarea rows={k === 'scenario' || k === 'rule' ? 2 : 1} value={draft[k]} onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} /></label>)}
          <div><button className="approve" disabled={busy || !draft.scenario?.trim() || !draft.quick_way?.trim() || !draft.rule?.trim()} onClick={() => act(() => acceptTrap(g.group_pk, editsOf(g.chosen, draft)))}>
            {Object.keys(editsOf(g.chosen, draft)).length ? 'Accept with edits' : 'Accept'}</button>{' '}
            <button className="link small" onClick={() => { setEditing(false); setDraft(init); }}>Cancel</button></div>
        </div>
      )}
      {rejecting && (
        <div className="micro-confirm">
          <label className="small" htmlFor={`rjt-${g.group_pk}`}>Note (optional, kept in the log)</label>
          <textarea id={`rjt-${g.group_pk}`} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          <div><button className="reject" disabled={busy} onClick={() => act(() => rejectGroup(g.group_pk, note))}>Reject</button>{' '}
            <button className="link small" onClick={() => { setRejecting(false); setNote(''); }}>Cancel</button></div>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- dialogs
function ExistingDialog({ g, micros, onClose, onDone }: { g: DiscGroup; micros: ConceptMicro[]; onClose: () => void; onDone: () => void }) {
  const [id, setId] = useState(g.existing_match_micro_id ?? micros[0]?.micro_id ?? '');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const m = micros.find((x) => x.micro_id === id);
  const run = async () => { setBusy(true); setErr(null); try { await acceptExisting(g.group_pk, id, note); onDone(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Accept as existing" onClick={(e) => e.stopPropagation()}>
        <h2>Accept {g.group_id} as an existing micro-concept</h2>
        <p className="small muted">Links this group to a micro-concept already in the CMS. Nothing new is created; the decision is logged.</p>
        <div className="disc-compare small">
          <div><div className="muted">This group ({SOURCE_LABEL[g.source]})</div><strong>{String(g.chosen.name)}</strong><p>{String(g.chosen.statement)}</p>
            <span className={`tag mtype mt-${g.chosen.type}`}>{TYPE_LABEL[String(g.chosen.type)] ?? String(g.chosen.type)}</span></div>
          <div><div className="muted">In the CMS{id === g.existing_match_micro_id ? ' (suggested by the merge)' : ''}</div>
            {m ? <><strong>{m.name}</strong> <Id>{m.micro_id}</Id><p>{m.statement ?? <span className="muted">No statement</span>}</p><span className={`tag mtype mt-${m.type}`}>{TYPE_LABEL[m.type] ?? m.type}</span></> : <p className="muted">Choose one.</p>}</div>
        </div>
        {g.existing_match?.reason && <p className="small muted">Merge's reason: {g.existing_match.reason}{g.existing_match.confidence ? ` (confidence ${g.existing_match.confidence})` : ''}</p>}
        <label className="small">Micro-concept <select value={id} onChange={(e) => setId(e.target.value)}>
          {micros.map((x) => <option key={x.micro_id} value={x.micro_id}>{x.micro_id} · {x.name}{x.micro_id === g.existing_match_micro_id ? ' (suggested)' : ''}</option>)}</select></label>
        <label className="small" htmlFor={`ex-${g.group_pk}`}>Note (optional, kept in the log)</label>
        <textarea id={`ex-${g.group_pk}`} rows={2} value={note} onChange={(e) => setNote(e.target.value)} style={{ width: '100%' }} />
        {err && <p className="error small">{err}</p>}
        <div><button className="approve" disabled={busy || !id} onClick={run}>{busy ? 'Saving…' : `Accept as ${id || '…'}`}</button> <button className="link small" onClick={onClose}>Cancel</button></div>
      </div>
    </div>
  );
}

function BulkDialog({ r, kind, onClose }: { r: BulkResult; kind: string; onClose: () => void }) {
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Bulk accept" onClick={(e) => e.stopPropagation()}>
        <h2>Accepted {r.ok.length} · not accepted {r.failed.length}</h2>
        {r.ok.length > 0 && <p className="small">{r.ok.map((x) => `${x.group_id} → ${x.id}`).join(', ')}</p>}
        {r.failed.length > 0 && <table className="list small"><thead><tr><th>Group</th><th>Why</th></tr></thead>
          <tbody>{r.failed.map((x) => <tr key={x.group_id}><td className="mono">{x.group_id}</td><td>{x.error}</td></tr>)}</tbody></table>}
        <p className="muted small">{kind === 'micro_concept' ? 'New micro-concepts start as proposed.' : 'New speed traps start as proposed.'}</p>
        <div><button onClick={onClose} autoFocus>OK</button></div>
      </div>
    </div>
  );
}
