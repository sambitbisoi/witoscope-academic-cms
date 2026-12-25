// Micro-concepts build step 4 (Sambit, 16 Dec 2026): the micro-concept tree. Concept → micro-concepts → questions, loaded
// per concept on expand (and per micro-concept on expand). Clicking a micro-concept or a question opens it in the side pane.
// Approve / Reject / Retire a micro-concept and Flag a question go through the audited 0071 functions only; approving a
// micro-concept approves its PRIMARY questions through the existing approval path (cms_approve_questions), skipping
// any that can't be approved, and the result dialog lists what was skipped and why.
import { useEffect, useMemo, useState } from 'react';
import { Id } from './Id';
import { QuestionDetail } from './QuestionDetail';
import { MicroTabs } from './Discovery';
import { STATUS_LABEL } from './logic';
import { flagQuestion, linksOfQuestion, matchingMicros, microConcepts, microMisconceptions, microOne, microQuestions, microsOf, setMicroStatus,
  type LinkedMisconception, type MicroConceptRow, type MicroQuestion } from './microApi';
import { anyMicroFilter, BAND_MIN, BANDS, cascadeSummary, gaps, MICRO_STATUS_LABEL, microHash, microMatches, NO_MICRO_FILTERS, shortSkipReason, sortMicros,
  TOTAL_MAX, TOTAL_MIN, MICRO_TYPE_LABEL, ROLE_LABEL, conceptQuestionText, linkCountText, type CascadeResult, type MicroFilters, type MicroSel, type MicroStats } from './microLogic';

const go = (s: MicroSel) => { location.hash = microHash(s); };

export function MicroConceptsScreen({ sel }: { sel: MicroSel }) {
  const [concepts, setConcepts] = useState<MicroConceptRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [f, setF] = useState<MicroFilters>(NO_MICRO_FILTERS);
  const [match, setMatch] = useState<Map<string, Set<string>> | null>(null);   // concept → matching micro-concepts (filters on)
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [micros, setMicros] = useState<Map<string, MicroStats[]>>(new Map());
  const [openMicro, setOpenMicro] = useState<Set<string>>(new Set());
  const [qs, setQs] = useState<Map<string, MicroQuestion[]>>(new Map());
  const [tick, setTick] = useState(0);
  const [result, setResult] = useState<CascadeResult | null>(null);

  useEffect(() => { microConcepts().then(setConcepts).catch((e) => setError(e.message)); }, [tick]);
  const filtering = anyMicroFilter(f);
  useEffect(() => {
    if (!filtering) { setMatch(null); return; }
    const t = setTimeout(() => {
      matchingMicros(f).then((rows) => {
        const m = new Map<string, Set<string>>();
        for (const r of rows) { if (!m.has(r.concept_id)) m.set(r.concept_id, new Set()); m.get(r.concept_id)!.add(r.micro_id); }
        setMatch(m);
      }).catch((e) => setError(e.message));
    }, 250);
    return () => clearTimeout(t);
  }, [f, filtering, tick]);

  const loadMicros = (c: string) => microsOf(c).then((xs) => setMicros((m) => new Map(m).set(c, sortMicros(xs)))).catch((e) => setError(e.message));
  const loadQs = (id: string) => microQuestions(id).then((xs) => setQs((m) => new Map(m).set(id, xs))).catch((e) => setError(e.message));
  const toggle = (c: string) => {
    const n = new Set(open);
    if (n.has(c)) n.delete(c); else { n.add(c); if (!micros.has(c)) void loadMicros(c); }
    setOpen(n);
  };
  const toggleMicro = (id: string) => {
    const n = new Set(openMicro);
    if (n.has(id)) n.delete(id); else { n.add(id); if (!qs.has(id)) void loadQs(id); }
    setOpenMicro(n);
  };
  /** After an action: reload the concept list, the open concepts and the open micro-concepts. */
  const refresh = () => {
    setTick((t) => t + 1);
    for (const c of open) void loadMicros(c);
    for (const id of openMicro) void loadQs(id);
  };
  // a micro-concept or question opened from a link: open its concept and micro-concept in the tree
  useEffect(() => {
    if (!sel) return;
    const id = sel.kind === 'micro' ? sel.id : sel.micro;
    microOne(id).then((m) => {
      if (!m) return;
      setOpen((o) => (o.has(m.concept_id) ? o : new Set(o).add(m.concept_id)));
      if (!micros.has(m.concept_id)) void loadMicros(m.concept_id);
      if (sel.kind === 'q') { setOpenMicro((o) => (o.has(id) ? o : new Set(o).add(id))); if (!qs.has(id)) void loadQs(id); }
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel?.kind, sel?.id]);

  const shown = useMemo(() => (concepts ?? []).filter((c) => !match || match.has(c.concept_id)), [concepts, match]);
  const nMicroShown = match ? [...match.values()].reduce((a, s) => a + s.size, 0) : (concepts ?? []).reduce((a, c) => a + c.n_micro + c.n_micro_retired, 0);
  const set = (p: Partial<MicroFilters>) => setF({ ...f, ...p });

  if (error) return <p className="error">Couldn't load the micro-concepts: {error}</p>;
  if (!concepts) return <p className="muted">Loading…</p>;
  return (
    <div className="micro">
      <MicroTabs on="tree" />
      <div className="topic-head"><h1>Micro-concepts</h1>
        <div className="muted small">Concept → micro-concepts → questions. Approving a micro-concept also approves its primary questions that can be approved
          (flagged or blocked ones are skipped and listed) and its proposed misconceptions. Reject and Retire never change questions. Every change is logged.</div></div>
      <div className="filters small">
        <select aria-label="Concept" value={f.concept} onChange={(e) => set({ concept: e.target.value })}><option value="">All concepts</option>
          {concepts.map((c) => <option key={c.concept_id} value={c.concept_id}>C{c.class} · {c.name}</option>)}</select>
        <select aria-label="Type" value={f.type} onChange={(e) => set({ type: e.target.value })}><option value="">All types</option>
          {Object.entries(MICRO_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <select aria-label="Status" value={f.status} onChange={(e) => set({ status: e.target.value })}><option value="">All statuses</option>
          {Object.entries(MICRO_STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <label className="check" title="No primary question from the hand links or the active mapping run (links waiting on a Discovery group not counted)"><input type="checkbox" checked={f.noQuestions} onChange={(e) => set({ noQuestions: e.target.checked })} /> No primary questions</label>
        <label className="check"><input type="checkbox" checked={f.shortfall} onChange={(e) => set({ shortfall: e.target.checked })} /> Shortfall in a band</label>
        <label className="check"><input type="checkbox" checked={f.flagged} onChange={(e) => set({ flagged: e.target.checked })} /> Has flagged questions</label>
        <label className="check"><input type="checkbox" checked={f.cross} onChange={(e) => set({ cross: e.target.checked })} /> Cross-concept</label>
        <input className="search-in" placeholder="Search name or statement" value={f.text} onChange={(e) => set({ text: e.target.value })} />
        {filtering && <button className="link small" onClick={() => setF(NO_MICRO_FILTERS)}>Clear filters</button>}
        <span className="muted">{shown.length} concepts · {nMicroShown} micro-concepts</span>
        <span className="spacer" />
        {open.size > 0 && <button className="link small" onClick={() => { setOpen(new Set()); setOpenMicro(new Set()); }}>Collapse all</button>}
      </div>
      <div className={`proposed-layout micro-layout ${sel ? 'with-pane' : ''}`}>
        <div className="micro-tree">
          {shown.length === 0 && <p className="muted">Nothing matches.</p>}
          {shown.map((c) => {
            const isOpen = open.has(c.concept_id);
            const rows = (micros.get(c.concept_id) ?? []).filter((m) => !filtering || microMatches(m, f));
            return (
              <section key={c.concept_id} className={`micro-concept ${isOpen ? 'open' : ''}`}>
                <button className="micro-crow" aria-expanded={isOpen} onClick={() => toggle(c.concept_id)}>
                  <span className="caret" aria-hidden>{isOpen ? '▾' : '▸'}</span>
                  <span className="micro-cname">{c.name}</span>
                  <span className="tag level">Class {c.class}</span>
                  <span className="muted small">{c.n_micro} micro-concept{c.n_micro === 1 ? '' : 's'} · <span className={c.n_micro_active === c.n_micro && c.n_micro ? 'ok-text' : ''}>{c.n_micro_active} approved</span> · {conceptQuestionText(c).main}
                    {conceptQuestionText(c).split && <> ({conceptQuestionText(c).split})</>}{conceptQuestionText(c).waiting && <> · <span className="waiting-text">{conceptQuestionText(c).waiting}</span></>}
                    {match && <> · <strong>{match.get(c.concept_id)?.size ?? 0} match</strong></>}</span>
                  <Id>{c.concept_id}</Id>
                </button>
                {isOpen && (
                  <div className="micro-list">
                    {!micros.has(c.concept_id) && <p className="muted small pad">Loading…</p>}
                    {micros.has(c.concept_id) && rows.length === 0 && <p className="muted small pad">No micro-concept here matches the filters.</p>}
                    {rows.map((m) => (
                      <MicroRow key={m.micro_id} m={m} isOpen={openMicro.has(m.micro_id)} selected={sel?.kind === 'micro' && sel.id === m.micro_id}
                        onToggle={() => toggleMicro(m.micro_id)} onSelect={() => go({ kind: 'micro', id: m.micro_id })}
                        questions={qs.get(m.micro_id)} selQ={sel?.kind === 'q' && sel.micro === m.micro_id ? sel.id : null}
                        onSelectQ={(q) => go({ kind: 'q', id: q, micro: m.micro_id })} />
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>
        {sel && (
          <aside className="proposed-pane micro-pane" aria-label="Details">
            <div className="micro-pane-close"><button className="link small" onClick={() => go(null)}>Close ✕</button></div>
            {sel.kind === 'micro'
              ? <MicroPane key={`${sel.id}-${tick}`} id={sel.id} onDone={(r) => { setResult(r); refresh(); }} />
              : <QuestionPane key={`${sel.id}@${sel.micro}-${tick}`} id={sel.id} micro={sel.micro} onChanged={refresh} />}
          </aside>
        )}
      </div>
      {result && <ResultDialog r={result} onClose={() => setResult(null)} />}
    </div>
  );
}

function StatusTag({ s }: { s: string }) {
  return <span className={`tag mstatus ms-${s}`}>{MICRO_STATUS_LABEL[s] ?? s}</span>;
}

export function GapStrip({ m }: { m: MicroStats }) {
  const g = gaps(m);
  return (
    <span className="gap-strip" title={`Target: ${BAND_MIN}+ in each band, ${TOTAL_MIN} to ${TOTAL_MAX} in total. Simple, Medium and Complex count primary questions only; Achiever counts primary and secondary. Hand links and the active mapping run both count; links waiting on a Discovery group do not.`}>
      {BANDS.map((b) => (
        <span key={b} className={`gap-cell ${g.counts[b] < BAND_MIN ? 'short' : 'ok'}`}><span className="gap-b">{b === 'Achiever' ? 'Ach' : b.slice(0, 3)}</span> {g.counts[b]}</span>
      ))}
      <span className={`gap-cell total ${g.totalShort ? 'short' : g.totalOver ? 'over' : 'ok'}`}>Σ {g.total}</span>
    </span>
  );
}

function MicroRow({ m, isOpen, selected, onToggle, onSelect, questions, selQ, onSelectQ }: {
  m: MicroStats; isOpen: boolean; selected: boolean; onToggle: () => void; onSelect: () => void; questions: MicroQuestion[] | undefined; selQ: string | null; onSelectQ: (id: string) => void;
}) {
  return (
    <div className={`micro-item ${selected ? 'sel' : ''} ${m.status === 'retired' ? 'retired' : ''}`}>
      <div className="micro-row" onClick={(e) => { if (!(e.target as HTMLElement).closest('button.caret-btn')) onSelect(); }}>
        <button className="caret-btn" aria-expanded={isOpen} aria-label={`${isOpen ? 'Hide' : 'Show'} the questions of ${m.micro_id}`} onClick={onToggle}>{isOpen ? '▾' : '▸'}</button>
        <div className="micro-main">
          <div className="micro-title"><strong>{m.name}</strong> <span className={`tag mtype mt-${m.type}`}>{MICRO_TYPE_LABEL[m.type] ?? m.type}</span> <StatusTag s={m.status} />
            {m.n_cross > 0 && <span className="tag warn-tag" title="A question here has its primary micro-concept under another concept than its main concept">⚠ {m.n_cross} cross-concept</span>}
            {m.n_flagged > 0 && <span className="tag flag-tag" title="Flagged questions are skipped when the micro-concept is approved">⚑ {m.n_flagged} flagged</span>}
            <Id>{m.micro_id}</Id></div>
          <div className="micro-statement">{m.statement ?? <span className="muted">No statement</span>}</div>
          <div className="micro-meta small"><span>{linkCountText(m).main}{m.status === 'active' || m.n_primary_approved ? ` · ${m.n_primary_approved} approved` : ''}</span>{linkCountText(m).split && <span className="muted"> ({linkCountText(m).split})</span>}{linkCountText(m).waiting && <span className="waiting-text"> · {linkCountText(m).waiting}</span>} <GapStrip m={m} /></div>
        </div>
      </div>
      {isOpen && (
        <div className="micro-qs">
          {!questions && <p className="muted small pad">Loading…</p>}
          {questions && questions.length === 0 && <p className="muted small pad">No questions linked.</p>}
          {questions && questions.length > 0 && (
            <table className="list micro-qtable">
              <thead><tr><th>Question</th><th className="col-opt">Format</th><th>Band</th><th className="col-opt">Load</th><th>Tier</th><th>Role</th><th className="col-opt">Conf.</th><th>Status</th><th /></tr></thead>
              <tbody>{questions.map((q) => (
                <tr key={q.question_id} className={`row-pick ${selQ === q.question_id ? 'sel' : ''}`} onClick={() => onSelectQ(q.question_id)}>
                  <td className="micro-stem"><span className="mono">{q.question_id}</span> <span className="qtext">{q.stem}</span></td>
                  <td className="nowrap small col-opt">{q.format ?? '—'}</td>
                  <td className="nowrap small">{q.band ?? '—'}</td>
                  <td className="nowrap small col-opt">{q.load ?? '—'}</td>
                  <td className="nowrap small">{q.tier ?? '—'}</td>
                  <td className="nowrap"><span className={`tag role-${q.role === 'primary' ? 'direct' : 'supporting'}`}>{ROLE_LABEL[q.role] ?? q.role}</span></td>
                  <td className="nowrap small col-opt">{q.confidence ?? '—'}{q.is_sample && <span className="tag" title="A sample question for this micro-concept">sample</span>}</td>
                  <td className="nowrap small">{q.retired_at ? 'Retired' : STATUS_LABEL[q.status] ?? q.status}
                    {q.blockers.length > 0 && <span className="tag blocked" title={q.blockers.join(', ')}>blocked</span>}</td>
                  <td className="nowrap">{q.question_flagged && <span className="tag flag-tag" title={q.flag_note ?? 'Flagged on another micro-concept'}>⚑</span>}
                    {q.cross_concept && <span className="tag warn-tag" title={`Primary micro-concept ${q.primary_micro_id} is under ${q.primary_concept_id}; main concept ${q.main_concepts.join(', ') || 'none'}`}>⚠</span>}</td>
                </tr>))}</tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- the micro-concept pane
function MicroPane({ id, onDone }: { id: string; onDone: (r: CascadeResult) => void }) {
  const [m, setM] = useState<MicroStats | null | undefined>(undefined);
  const [mis, setMis] = useState<LinkedMisconception[]>([]);
  const [qs, setQs] = useState<MicroQuestion[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [action, setAction] = useState<null | 'active' | 'retired' | 'proposed'>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    microOne(id).then(setM).catch((e) => setErr(e.message));
    microMisconceptions(id).then(setMis).catch((e) => setErr(e.message));
    microQuestions(id).then(setQs).catch((e) => setErr(e.message));
  }, [id]);
  if (err && m === undefined) return <p className="error">{err}</p>;
  if (m === undefined) return <p className="muted">Loading…</p>;
  if (m === null) return <p className="muted">Micro-concept {id} doesn't exist.</p>;
  const prim = qs.filter((q) => q.role === 'primary' && !q.retired_at);
  const will = prim.filter((q) => q.status !== 'approved' && !q.question_flagged && q.blockers.length === 0 && ['draft', 'in_review'].includes(q.status));
  const skip = prim.filter((q) => q.status !== 'approved' && !will.includes(q));
  const run = async (status: 'active' | 'retired' | 'proposed') => {
    setBusy(true); setErr(null);
    try { const r = await setMicroStatus(id, status, note); setAction(null); setNote(''); onDone(r); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };
  const label = action === 'active' ? (m.status === 'active' ? 'Approve questions again' : 'Approve') : action === 'retired' ? (m.status === 'active' ? 'Retire' : 'Reject') : 'Back to proposed';
  return (
    <div className="micro-detail">
      <div className="kind-line small muted">Micro-concept · {MICRO_TYPE_LABEL[m.type] ?? m.type} · Class {m.concept_class} · {m.concept_name}</div>
      <h2>{m.name} <Id>{m.micro_id}</Id></h2>
      <p className="micro-statement big">{m.statement ?? <span className="muted">No statement</span>}</p>
      <div><StatusTag s={m.status} />{m.approved_at && m.status === 'active' && <span className="muted small"> since {new Date(m.approved_at).toLocaleDateString()}</span>}</div>
      <dl className="kv small">
        <dt>Failure</dt><dd>{m.failure_description ?? <span className="muted">—</span>}</dd>
        <dt>Origin</dt><dd>{m.origin ?? <span className="muted">—</span>}</dd>
        <dt>Notes</dt><dd>{m.notes ?? <span className="muted">—</span>}</dd>
        <dt>Questions</dt><dd>{linkCountText(m).main} · {m.n_primary_approved} approved{linkCountText(m).split && <span className="muted"> ({linkCountText(m).split})</span>}{linkCountText(m).waiting && <span className="waiting-text"> · {linkCountText(m).waiting}</span>}</dd>
        <dt>Gap strip</dt><dd><GapStrip m={m} /></dd>
        {m.local_ref && <><dt>Workbook ref</dt><dd className="mono">{m.local_ref}</dd></>}
      </dl>
      <h3 className="small">Linked misconceptions · {mis.length}</h3>
      {mis.length === 0 ? <p className="muted small">None.</p> : (
        <ul className="plain small micro-mis">{mis.map((x) => (
          <li key={x.misconception_id}>{x.description} <span className={`tag ${x.status === 'proposed' || x.status === 'draft' ? 'proposed' : ''}`}>{x.status === 'active' ? 'approved' : x.status}</span> <Id>{x.misconception_id}</Id></li>))}</ul>
      )}
      {err && <p className="error small">{err}</p>}
      {!action && (
        <div className="micro-actions">
          {(m.status === 'proposed' || m.status === 'draft') && <><button className="approve" onClick={() => setAction('active')}>Approve…</button> <button className="reject" onClick={() => setAction('retired')}>Reject…</button></>}
          {m.status === 'active' && <><button className="secondary" onClick={() => setAction('active')} disabled={will.length === 0}
            title={will.length ? '' : 'No question here can be approved now'}>Approve questions again…</button> <button className="reject" onClick={() => setAction('retired')}>Retire…</button></>}
          {m.status === 'retired' && <button className="secondary" onClick={() => setAction('proposed')}>Back to proposed…</button>}
        </div>
      )}
      {action && (
        <div className="micro-confirm">
          {action === 'active' ? (
            <p className="small">{m.status === 'active' ? '' : <>Approving {m.micro_id} makes it active and </>}approves <strong>{will.length}</strong> of its {prim.length} primary question{prim.length === 1 ? '' : 's'}
              {prim.length - will.length - skip.length > 0 && <> ({prim.length - will.length - skip.length} already approved)</>}.
              {skip.length > 0 && <> <strong>{skip.length}</strong> will be skipped (flagged or blocked) and listed.</>} Secondary links never approve.
              {mis.some((x) => x.status === 'proposed' || x.status === 'draft') && <> Its {mis.filter((x) => x.status === 'proposed' || x.status === 'draft').length} linked misconception(s) not yet approved are approved too.</>}</p>
          ) : action === 'retired' ? (
            <p className="small">{m.status === 'active' ? 'Retire' : 'Reject'} keeps {m.micro_id} with its ID and history (status retired); it can be put back to proposed. Its questions are not changed.</p>
          ) : <p className="small">{m.micro_id} goes back to proposed. Its questions are not changed.</p>}
          <label className="small" htmlFor={`note-${id}`}>Note (optional, kept in the log)</label>
          <textarea id={`note-${id}`} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          <div><button className={action === 'retired' ? 'reject' : action === 'active' ? 'approve' : 'secondary'} disabled={busy} onClick={() => run(action)}>{busy ? 'Saving…' : label}</button>{' '}
            <button className="link small" disabled={busy} onClick={() => { setAction(null); setNote(''); setErr(null); }}>Cancel</button></div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- the question pane
function QuestionPane({ id, micro, onChanged }: { id: string; micro: string; onChanged: () => void }) {
  const [links, setLinks] = useState<MicroQuestion[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [flagging, setFlagging] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [v, setV] = useState<number | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => { linksOfQuestion(id).then(setLinks).catch((e) => setErr(e.message)); }, [id, reload]);
  const here = links?.find((l) => l.micro_id === micro) ?? null;
  const act = async (flagged: boolean) => {
    setBusy(true); setErr(null);
    try { await flagQuestion(id, micro, flagged, note); setFlagging(false); setNote(''); setReload((x) => x + 1); onChanged(); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };
  return (
    <div className="micro-detail">
      <div className="kind-line small muted">Question as linked to <a href={microHash({ kind: 'micro', id: micro })}>{micro}</a></div>
      {!links && !err && <p className="muted small">Loading…</p>}
      {here && (
        <div className="micro-link-box small">
          <div><span className={`tag role-${here.role === 'primary' ? 'direct' : 'supporting'}`}>{ROLE_LABEL[here.role] ?? here.role}</span> confidence {here.confidence ?? '—'} · {here.source === 'ai' ? 'AI-linked' : 'linked by hand'}{here.is_sample ? ' · sample' : ''}
            {here.cross_concept && <span className="tag warn-tag">⚠ cross-concept</span>}</div>
          {here.note && <div className="muted">{here.note}</div>}
          {here.flagged ? <div className="flag-line">⚑ Flagged: {here.flag_note} <button className="link small" disabled={busy} onClick={() => act(false)}>Clear flag</button></div>
            : !flagging && <div><button className="link small" onClick={() => setFlagging(true)}>Flag this question…</button>
              {links!.some((l) => l.micro_id !== micro && l.flagged) && <span className="muted"> (flagged on another micro-concept)</span>}</div>}
          {flagging && (
            <div className="micro-confirm">
              <label htmlFor={`flag-${id}`}>What is wrong? (required, kept in the log)</label>
              <textarea id={`flag-${id}`} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
              <div><button className="reject" disabled={busy || !note.trim()} onClick={() => act(true)}>Flag</button> <button className="link small" onClick={() => { setFlagging(false); setNote(''); }}>Cancel</button></div>
              <p className="muted">A flagged question is skipped when its micro-concept is approved. Flagging doesn't change the question.</p>
            </div>
          )}
          {links && links.length > 1 && (
            <div className="muted">All its micro-concepts: {links.map((l, i) => <span key={l.micro_id}>{i ? ', ' : ''}<a href={microHash({ kind: 'q', id, micro: l.micro_id })}>{l.micro_id}</a> ({l.role}{l.flagged ? ', flagged' : ''})</span>)}</div>
          )}
        </div>
      )}
      {err && <p className="error small">{err}</p>}
      <QuestionDetail id={id} versionNo={v} onVersion={setV} onChanged={() => { setReload((x) => x + 1); onChanged(); }} />
    </div>
  );
}

// ---------------------------------------------------------------- what an action did
function ResultDialog({ r, onClose }: { r: CascadeResult; onClose: () => void }) {
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Result" onClick={(e) => e.stopPropagation()}>
        <h2>{cascadeSummary(r)}</h2>
        {r.status === 'active' && <>
          {r.approved.length > 0 && <><h3 className="small">Approved · {r.approved.length}</h3>
            <p className="small mono">{r.approved.map((a) => a.question_id).join(', ')}</p></>}
          {r.skipped.length > 0 && <><h3 className="small">Skipped · {r.skipped.length}</h3>
            <table className="list small"><thead><tr><th>Question</th><th>Why</th></tr></thead>
              <tbody>{r.skipped.map((s) => <tr key={s.question_id}><td className="mono nowrap"><a href={`#/q/${s.question_id}`}>{s.question_id}</a></td><td>{shortSkipReason(s.reason)}</td></tr>)}</tbody></table></>}
          {r.already.length > 0 && <p className="muted small">Already approved: {r.already.map((a) => a.question_id).join(', ')}</p>}
          {(r.misconceptions.approved.length > 0 || r.misconceptions.skipped.length > 0) && <p className="small">Misconceptions approved: {r.misconceptions.approved.join(', ') || 'none'}
            {r.misconceptions.skipped.length > 0 && <> · not changed: {r.misconceptions.skipped.map((s) => `${s.misconception_id} (${s.reason})`).join(', ')}</>}</p>}
        </>}
        <div><button onClick={onClose} autoFocus>OK</button></div>
      </div>
    </div>
  );
}
