// Mapping tab (0081 Part B, Sambit 20 Dec 2026): review Claude's and Gemini's question → micro-concept mappings.
// List on the left, detail on the right. Every decision goes through an audited function (cms_mapping_decide / cms_mapping_edit),
// is saved only with an explicit button, and never touches the question itself.
import { useEffect, useMemo, useState } from 'react';
import { questionDetail } from './api';
import { MicroTabs } from './Discovery';
import { discHash } from './discoveryLogic';
import { FigureImage } from './QuestionDetail';
import { Id } from './Id';
import { TYPE_LABEL } from './microLogic';
import { decide, editMapping, keepFlags, mappingLinks, mappingRow, mappingRows, mathConcepts, maxSecondary, proposalsByPk, targetNames, targetsOf,
  type ProposalRow, type TargetOption } from './mappingApi';
import { DECISION_LABEL, alreadyLinked, beforeAfterLine, canAcceptRun, changedByText, FLAG_FILTERS, FLAG_HOW, LISTS, MATCH_LABEL, MOVE_LABEL, REVIEW_LABEL, STATE_LABEL, editChanged, editFrom, editPayload, editProblems, filterOptions, filterRows,
  listCounts, mapHash, matchClass, nextInList, secondaryLabel, targetKey, type EditLink, type LinkRow, type TargetRef, type MapRoute, type MapRow } from './mappingLogic';

const PAGE = 200;
const MATCH_SHORT: Record<MapRow['match_primary'], string> = { same_micro: 'same', same_concept: 'concept', different_concept: 'differs', none: 'no primary' };
const go = (r: Partial<MapRoute>) => { location.hash = mapHash(r); };

export function MappingScreen({ route }: { route: MapRoute }) {
  const [rows, setRows] = useState<MapRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [shown, setShown] = useState(PAGE);
  const [bulkMsg, setBulkMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { mappingRows().then(setRows).catch((e) => setError(e.message)); }, []);
  const opts = useMemo(() => filterOptions(rows ?? []), [rows]);
  const list = useMemo(() => filterRows(rows ?? [], route), [rows, route]);
  const counts = useMemo(() => listCounts(rows ?? [], route), [rows, route]);
  useEffect(() => { setShown(PAGE); setPicked(new Set()); }, [route.list, route.group, route.concept, route.cls, route.book, route.pic, route.status, route.flag, route.q]);
  const sel = route.sel ? (rows ?? []).find((r) => r.question_id === route.sel) ?? null : null;
  const set = (p: Partial<MapRoute>) => go({ ...route, ...p });
  /** after a save: refresh that one row in place (the list keeps its order), then move on */
  const refreshRow = async (qid: string) => {
    const r = await mappingRow(qid);
    if (r) setRows((rs) => rs?.map((x) => (x.question_id === qid ? r : x)) ?? rs);
  };
  const bulk = async (action: 'claude' | 'gemini' | 'look') => {
    const chosen = list.filter((r) => picked.has(r.question_id));
    const items = chosen.map((r) => ({ question_id: r.question_id, action: action === 'look' ? 'look' as const : 'accept' as const,
      run: action === 'claude' ? r.c_run : action === 'gemini' ? r.g_run : null }));
    const skipped = items.filter((i) => i.action === 'accept' && !i.run).length;
    setBusy(true); setBulkMsg(null);
    try {
      const res = await decide(items.filter((i) => i.action === 'look' || i.run), null);
      setBulkMsg(`${res.accepted} accepted · ${res.needs_another_look} marked needs another look · ${res.unchanged} unchanged${skipped ? ` · ${skipped} skipped (not mapped by that model)` : ''}`);
      setRows(await mappingRows()); setPicked(new Set());
    } catch (e) { setBulkMsg(`Not saved: ${(e as Error).message}`); } finally { setBusy(false); }
  };

  if (error) return <div className="micro"><MicroTabs on="mapping" /><p className="error">Couldn't load the mappings: {error}</p></div>;
  if (!rows) return <div className="micro"><MicroTabs on="mapping" /><p className="muted">Loading…</p></div>;
  const page = list.slice(0, shown);
  const allPicked = page.length > 0 && page.every((r) => picked.has(r.question_id));
  return (
    <div className="micro mapping">
      <MicroTabs on="mapping" />
      <div className="topic-head"><h1>Mapping</h1>
        <div className="muted small">Which micro-concepts each Math question uses, as Claude and Gemini mapped them blind. Accepting a model's mapping makes it the question's
          links; Edit changes the primary, the secondaries and their ratings. The question itself is never changed. Every decision is logged.</div></div>
      {rows.length === 0 ? <p className="muted">No mapping run is loaded yet. Runs are made on the Mac and loaded with npm run mapping:load.</p> : <>
      <div className="filters small">
        <label>Group <select aria-label="Group" value={route.group} onChange={(e) => set({ group: e.target.value, sel: null })}><option value="">All</option>
          {opts.groups.map((g) => <option key={g} value={g}>G{g}</option>)}</select></label>
        <label>Concept <select aria-label="Concept" value={route.concept} onChange={(e) => set({ concept: e.target.value, sel: null })}><option value="">All</option>
          {opts.concepts.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select></label>
        <label>Class <select aria-label="Class" value={route.cls} onChange={(e) => set({ cls: e.target.value, sel: null })}><option value="">All</option>
          {opts.classes.map((c) => <option key={c} value={c}>{c}</option>)}</select></label>
        <label>Book <select aria-label="Book" value={route.book} onChange={(e) => set({ book: e.target.value, sel: null })}><option value="">All</option>
          {opts.books.map((b) => <option key={b} value={b}>{b}</option>)}</select></label>
        <label>Picture <select aria-label="Picture" value={route.pic} onChange={(e) => set({ pic: e.target.value as MapRoute['pic'], sel: null })}><option value="">Any</option>
          <option value="yes">With a picture</option><option value="no">No picture</option></select></label>
        <label>Status <select aria-label="Status" value={route.status} onChange={(e) => set({ status: e.target.value, sel: null })}><option value="">Any</option>
          {Object.entries(REVIEW_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label>Review flag <select aria-label="Review flag" value={route.flag ?? ''} onChange={(e) => set({ flag: e.target.value as MapRoute['flag'], sel: null })}>
          {FLAG_FILTERS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <SearchBox value={route.q} onSearch={(q) => set({ q, sel: null })} />
      </div>
      <div className="map-lists small" role="tablist" aria-label="Ready-made lists">
        <button role="tab" aria-selected={!route.list} className={!route.list ? 'on' : ''} onClick={() => set({ list: null, sel: null })}>All <span className="n">{filterRows(rows, { ...route, list: null }).length}</span></button>
        {LISTS.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={route.list === k} className={route.list === k ? 'on' : ''} onClick={() => set({ list: k, sel: null })}>{label} <span className="n">{counts[k]}</span></button>))}
      </div>
      {route.list === 'xgroup' && (
        <p className="small map-listhead"><strong>Cross-group re-map review: {list.length} open</strong>
          {' '}({list.filter((r) => r.flag_look_first).length} look first, shown first). The re-map changed the primary of these questions (Claude or Gemini).
          Decide each one: accept Claude, accept Gemini, Edit, or "Looks fine, keep". The flag clears when you decide; it never blocks anything.</p>)}
      {picked.size > 0 && (
        <div className="map-bulk small" role="region" aria-label="Bulk actions">
          <strong>{picked.size} selected</strong>
          <button disabled={busy} onClick={() => bulk('claude')}>Accept Claude</button>
          <button disabled={busy} onClick={() => bulk('gemini')}>Accept Gemini</button>
          <button disabled={busy} className="secondary" onClick={() => bulk('look')}>Mark needs another look</button>
          <button className="link" onClick={() => setPicked(new Set())}>Clear</button>
        </div>)}
      {bulkMsg && <p className="small map-msg">{bulkMsg}</p>}
      <div className="map-layout">
        <div className="map-list">
          <table className="list small">
            <thead><tr>
              <th><input type="checkbox" aria-label="Select all shown" checked={allPicked} onChange={(e) => setPicked(e.target.checked ? new Set([...picked, ...page.map((r) => r.question_id)]) : new Set())} /></th>
              <th>Question</th><th>Class · book</th><th>Starts</th><th>Concept now</th><th>Claude primary</th><th>Gemini primary</th><th>Primary</th><th>Secondary</th><th>Status</th>
            </tr></thead>
            <tbody>{page.map((r) => (
              <tr key={r.question_id} className={`clickable ${r.question_id === route.sel ? 'sel' : ''}`} onClick={() => set({ sel: r.question_id })}>
                <td onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={`Select ${r.question_id}`} checked={picked.has(r.question_id)}
                  onChange={(e) => { const s = new Set(picked); if (e.target.checked) s.add(r.question_id); else s.delete(r.question_id); setPicked(s); }} /></td>
                <td className="mono">{r.question_id}{r.flag_status === 'open' && <span className={`flagmark${r.flag_look_first ? ' look' : ''}`} title={`${r.flag_reason_text ?? 'review flag'}${r.flag_look_first ? ' · look first' : ''}`} aria-label="Open review flag"> ⚑</span>}</td><td>{r.class} · {r.book ?? '—'}</td>
                <td className="map-stem" title={r.stem ?? undefined}>{r.has_picture && <span title="Has a picture" aria-label="Has a picture">🖼 </span>}{(r.stem ?? '').slice(0, 70)}</td>
                <td title={r.concept_name ?? undefined}>{r.concept_name ?? r.concept_id}</td>
                <td title={r.c_primary_name ?? undefined}>{primaryCell(r.c_primary_name, r.c_decision)}</td><td title={r.g_primary_name ?? undefined}>{primaryCell(r.g_primary_name, r.g_decision)}</td>
                <td><span className={`tag ${matchClass(r.match_primary)}`} title={MATCH_LABEL[r.match_primary]}>{MATCH_SHORT[r.match_primary]}</span></td>
                <td className="nowrap">{secondaryLabel(r.sec_common, r.sec_total)}</td>
                <td className="map-status"><span className={`tag rv-${r.review_status}`} title={r.active_model ? `Active: ${cap(r.active_model)}` : 'No active mapping'}>{REVIEW_LABEL[r.review_status] ?? r.review_status}</span>
                  {r.flag_status === 'open' && <span className={`tag ${r.flag_look_first ? 'mismatch' : 'via'}`} title={`${r.flag_reason_text ?? 'review flag'} (${changedByText(r.flag_changed_by)})`}>
                    ⚑ re-map{r.flag_look_first ? ' · look first' : ''}</span>}
                  {r.flag_status === 'resolved' && <span className="tag rv-accepted" title={`${r.flag_reason_text ?? 'review flag'}: ${FLAG_HOW[r.flag_resolved_how ?? ''] ?? 'resolved'}`}>re-map ✓</span>}
                  {r.other_group && <span className="tag mismatch" title="A model chose a micro-concept from another batch group">other group</span>}
                  {r.via_existing && <span className="tag via" title="A link resolved through a Discovery group accepted as an existing micro-concept">via existing</span>}
                  {r.n_review_links > 0 && <span className="tag mismatch" title="Links to review">⚑ {r.n_review_links}</span>}</td>
              </tr>))}</tbody>
          </table>
          {list.length === 0 && <p className="muted small">No question matches.</p>}
          {list.length > shown && <button className="link small" onClick={() => setShown(shown + PAGE)}>Show {Math.min(PAGE, list.length - shown)} more (of {list.length - shown})</button>}
          <p className="muted small">{list.length} question{list.length === 1 ? '' : 's'} listed.</p>
        </div>
        <div className="map-detail">
          {!route.sel ? <p className="muted small">Choose a question on the left.</p>
            : !sel ? <p className="muted small">{route.sel} is not in this list.</p>
            : <MappingDetail key={route.sel} row={sel} onSaved={async (moveOn) => { await refreshRow(sel.question_id); if (moveOn) set({ sel: nextInList(list, sel.question_id) }); }}
                onSkip={() => set({ sel: nextInList(list, sel.question_id) })} />}
        </div>
      </div>
      </>}
    </div>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
function primaryCell(name: string | null, decision: string | null) {
  if (!decision) return <span className="muted">not mapped</span>;
  if (!name) return <span className="muted">{DECISION_LABEL[decision] ?? decision}</span>;
  return <>{decision !== 'own_concept' && <span className="tag same" title={DECISION_LABEL[decision] ?? decision}>{decision === 'moved' ? 'moved' : decision === 'new_skill' ? 'new' : decision}</span>} {name}</>;
}

function SearchBox({ value, onSearch }: { value: string; onSearch: (q: string) => void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return <form className="inline" onSubmit={(e) => { e.preventDefault(); onSearch(v.trim()); }}>
    <input type="search" aria-label="Search text or ID" placeholder="Text or ID" value={v} onChange={(e) => setV(e.target.value)} /> <button className="secondary">Search</button></form>;
}

// ---------------------------------------------------------------- the detail of one question
type Detail = NonNullable<Awaited<ReturnType<typeof questionDetail>>>;

function MappingDetail({ row, onSaved, onSkip }: { row: MapRow; onSaved: (moveOn: boolean) => Promise<void>; onSkip: () => void }) {
  const [d, setD] = useState<Detail | null>(null);
  const [links, setLinks] = useState<LinkRow[] | null>(null);
  const [props, setProps] = useState<ProposalRow[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const load = async () => {
    const [qd, ls] = await Promise.all([questionDetail(row.question_id, null), mappingLinks(row.question_id)]);
    setD(qd); setLinks(ls);
    setProps(await proposalsByPk([...new Set(ls.map((l) => l.proposal_pk).filter((x): x is number => x != null))]));
  };
  useEffect(() => { load().catch((e) => setErr(e.message)); }, [row.question_id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (err) return <p className="error small">Couldn't load {row.question_id}: {err}</p>;
  if (!d || !links) return <p className="muted small">Loading…</p>;
  const v = d.version as unknown as { text: string; image_path: string | null; figure_description: string | null; version_no: number };
  const claude = links.filter((l) => l.run_label === row.c_run);
  const gemini = links.filter((l) => l.run_label === row.g_run);
  return (
    <div className="map-q">
      <div className="map-qhead"><strong className="mono">{row.question_id}</strong> <span className="tag level">Class {row.class}</span> {row.book && <span className="tag">{row.book}</span>}
        <span className="muted small"> · {row.concept_name ?? row.concept_id} · G{row.batch_group} · v{v.version_no}</span>
        <span className="spacer" /><a className="small" href={`#/question/${row.question_id}`}>Open the question</a></div>
      <div className="stem">{v.text}</div>
      {v.image_path && <FigureImage path={v.image_path} alt={v.figure_description ?? 'Figure'} />}
      {!v.image_path && v.figure_description && <p className="small muted">Picture: {v.figure_description}</p>}
      {d.options.length > 0 && <ol className="map-opts small" type="A">{d.options.map((o) => <li key={`${o.part_label}-${o.position}`} className={o.is_correct ? 'correct' : ''}>{o.text}{o.is_correct && ' ✓'}</li>)}</ol>}
      {d.parts.length > 0 && <div className="small">Answer: {d.parts.map((p) => <span key={p.part_label}>{d.parts.length > 1 ? `${p.part_label}) ` : ''}<strong>{p.correct}</strong> </span>)}</div>}
      {d.solutions.length > 0 && <details className="small"><summary>Solution</summary>{d.solutions.map((s) => <p key={s.slot} className="pre">{s.text}</p>)}</details>}
      <div className="map-strip small">
        <span className={`tag ${matchClass(row.match_primary)}`}>Primary: {MATCH_LABEL[row.match_primary]}</span>
        <span>Secondary in common: <strong>{secondaryLabel(row.sec_common, row.sec_total)}</strong></span>
        {row.other_group && <span className="tag mismatch">Concept from another batch group</span>}
        <span>Status: <span className={`tag rv-${row.review_status}`}>{REVIEW_LABEL[row.review_status]}</span>{row.active_run && <span className="muted"> · active {row.active_run}</span>}</span>
      </div>
      {row.flag_status && <FlagBox row={row} />}
      <div className="map-cards">
        <ModelCard name="Claude" row={row} m="c" links={claude} props={props} active={row.active_model === 'claude'} />
        <ModelCard name="Gemini" row={row} m="g" links={gemini} props={props} active={row.active_model === 'gemini'} />
      </div>
      <DecisionPanel row={row} claude={claude} gemini={gemini} onSaved={async (moveOn) => { await load(); await onSaved(moveOn); }} onSkip={onSkip} />
    </div>
  );
}

function FlagBox({ row }: { row: MapRow }) {
  const [names, setNames] = useState<Record<string, string>>({});
  const d = row.flag_detail;
  useEffect(() => {
    const keys = [d?.claude?.r1_primary, d?.claude?.r2_primary, d?.gemini?.r1_primary, d?.gemini?.r2_primary].filter((k): k is string => !!k);
    targetNames([...new Set(keys)]).then(setNames).catch(() => undefined);
  }, [row.question_id]); // eslint-disable-line react-hooks/exhaustive-deps
  const open = row.flag_status === 'open';
  return (
    <div className={`map-flag small ${open ? 'open' : 'resolved'}`} role="note" aria-label="Review flag">
      <div><strong>⚑ {row.flag_reason_text ?? 'Review flag'}</strong> · changed by {changedByText(row.flag_changed_by)}
        {open && row.flag_look_first && <span className="tag mismatch" title="The new primary sits in the listed concept from another batch group, and the own concept has no or only a low secondary">look first ({(row.flag_look_first_models ?? []).map(cap).join(', ')})</span>}
        {' '}{open ? <span className="tag rv-to_review">open</span>
          : <span className="tag rv-accepted">resolved: {FLAG_HOW[row.flag_resolved_how ?? ''] ?? row.flag_resolved_how}{row.flag_resolved_at ? ` · ${row.flag_resolved_at.slice(0, 10)}` : ''}</span>}</div>
      <div>{beforeAfterLine(d, (k) => names[k] ?? null)}</div>
    </div>
  );
}

function ModelCard({ name, row, m, links, props, active }: { name: string; row: MapRow; m: 'c' | 'g'; links: LinkRow[]; props: ProposalRow[]; active: boolean }) {
  const run = row[`${m}_run`];
  if (!run) return <section className="map-card none"><h3>{name}</h3><p className="muted small">Not mapped by {name}.</p></section>;
  const decision = row[`${m}_decision`], move = row[`${m}_move_kind`], conf = row[`${m}_confidence`], reason = row[`${m}_reason`];
  const prim = links.find((l) => l.role === 'primary');
  const sec = links.filter((l) => l.role === 'secondary');
  const high = sec.filter((l) => l.association === 'high');
  const other = sec.filter((l) => l.association !== 'high');
  const propPks = new Set(links.map((l) => l.proposal_pk).filter(Boolean));
  return (
    <section className={`map-card ${active ? 'active' : ''}`}>
      <h3>{name} {active && <span className="tag rv-accepted">active</span>} <Id>{run}</Id></h3>
      <div className="small"><strong>{decision ? DECISION_LABEL[decision] ?? decision : '—'}</strong>{move && <span className="muted"> {MOVE_LABEL[move] ?? move}</span>}</div>
      <div className="small">Confidence <span className={`tag conf-${conf}`}>{conf ?? '—'}</span>{reason && <span className="muted"> — {reason}</span>}</div>
      <h4>Primary</h4>
      {prim ? <LinkLine l={prim} /> : <p className="muted small">No primary (low confidence).</p>}
      {prim && sec.some((l) => sameMicro(l, prim)) && <p className="small disc-warn">⚠ A secondary is the same micro-concept as the primary ({prim.resolved_micro_id ?? prim.micro_id}), e.g. after a group was accepted as existing. Edit to remove it.</p>}
      <h4>Secondary · high ({high.length})</h4>
      {high.length ? high.map((l) => <LinkLine key={l.link_id} l={l} />) : <p className="muted small">None.</p>}
      <h4>Secondary · other ({other.length})</h4>
      {other.length ? other.map((l) => <LinkLine key={l.link_id} l={l} rating />) : <p className="muted small">None.</p>}
      {props.filter((p) => propPks.has(p.proposal_pk)).map((p) => <ProposalBox key={p.proposal_pk} p={p} groupRun={links.find((l) => l.proposal_pk === p.proposal_pk)?.discovery_run_id ?? null} />)}
    </section>
  );
}

const microOf = (l: LinkRow) => l.resolved_micro_id ?? l.micro_id;
const sameMicro = (a: LinkRow, b: LinkRow) => !!microOf(a) && microOf(a) === microOf(b);

function LinkLine({ l, rating }: { l: LinkRow; rating?: boolean }) {
  const kind = l.target_kind === 'proposal' ? 'new skill proposed' : l.target_kind === 'discovery_group' ? 'Discovery group' : null;
  return (
    <div className={`map-link small st-${l.state}`}>
      <span className="map-lname">{l.target_name ?? l.ident}</span>
      {l.target_type && <span className={`tag mtype mt-${l.target_type}`}>{TYPE_LABEL[l.target_type] ?? l.target_type}</span>}
      {(rating || l.role === 'primary') && <span className={`tag conf-${l.association}`}>{l.association}</span>}
      <span className="muted"> · {l.target_concept_name ?? l.target_concept_id}{l.target_batch_group != null && ` · G${l.target_batch_group}`}</span>
      {kind && <span className="muted"> · {kind}</span>}
      <span className={`tag ls-${l.state}`} title={l.state_reason ?? undefined}>{STATE_LABEL[l.state]}{l.resolved_via === 'existing' && ' · via existing'}</span>
      {l.state === 'review' && l.state_reason && <span className="disc-warn"> {l.state_reason}</span>}
      {l.source === 'reviewer' && <span className="muted"> · your edit</span>}
      {' '}<Id>{l.resolved_micro_id ?? l.micro_id ?? l.discovery_key ?? l.proposal_id}</Id>
    </div>
  );
}

function ProposalBox({ p, groupRun }: { p: ProposalRow; groupRun: string | null }) {
  return (
    <div className="map-proposal small">
      <div><strong>Drafted micro-concept:</strong> {p.title} {p.type && <span className={`tag mtype mt-${p.type}`}>{TYPE_LABEL[p.type] ?? p.type}</span>} <Id>{p.proposal_id}</Id></div>
      <p>{p.statement}</p>
      {p.closest_existing?.micro_id && <div className="muted">Closest existing: {p.closest_existing.name ?? ''} <Id>{p.closest_existing.micro_id}</Id>{p.closest_existing.why_not && ` — ${p.closest_existing.why_not}`}</div>}
      <div>Questions behind it ({p.question_ids.length}): {p.question_ids.map((q, i) => <span key={q}>{i > 0 && ', '}<a href={mapHash({ sel: q })} className="mono">{q}</a></span>)}</div>
      <div>{p.group_pk && groupRun ? <a href={discHash({ run: groupRun, concept: p.home_concept_id, group: p.group_pk })}>Open it in Discovery</a>
        : <span className="muted">Not in Discovery (only the active run's proposals go there).</span>}</div>
    </div>
  );
}

// ---------------------------------------------------------------- your decision
function DecisionPanel({ row, claude, gemini, onSaved, onSkip }: { row: MapRow; claude: LinkRow[]; gemini: LinkRow[]; onSaved: (moveOn: boolean) => Promise<void>; onSkip: () => void }) {
  const [choice, setChoice] = useState<'claude' | 'gemini' | 'edit' | null>(null);
  const [base, setBase] = useState<'claude' | 'gemini'>(row.active_model ?? (row.c_run ? 'claude' : 'gemini'));
  const [edit, setEdit] = useState<EditLink[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [maxSec, setMaxSec] = useState(4);
  useEffect(() => { maxSecondary().then(setMaxSec).catch(() => undefined); }, []);
  const baseLinks = base === 'claude' ? claude : gemini;
  const startEdit = (b: 'claude' | 'gemini') => { setBase(b); setEdit(editFrom(b === 'claude' ? claude : gemini)); setChoice('edit'); };
  const problems = choice === 'edit' ? editProblems(edit, maxSec) : [];
  const blocking = problems.filter((p) => !p.includes('it saves'));
  const changed = choice === 'edit' && editChanged(editFrom(baseLinks), edit);
  const canAccept = (m: 'claude' | 'gemini') => canAcceptRun(row, m, m === 'claude' ? claude : gemini);
  const lowHint = row.c_run && !canAccept('claude')
    ? (canAccept('gemini') ? 'Claude is low confidence (no primary): accept Gemini, or Edit.' : 'Claude is low confidence (no primary): Edit to choose one.') : null;
  const run = async (fn: () => Promise<unknown>, moveOn: boolean) => {
    setBusy(true); setErr(null);
    try { await fn(); setChoice(null); setNote(''); await onSaved(moveOn); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const save = () => {
    const n = note.trim() || null;
    if (choice === 'claude' || choice === 'gemini') return run(() => decide([{ question_id: row.question_id, action: 'accept', run: choice === 'claude' ? row.c_run : row.g_run }], n), true);
    if (choice === 'edit') return run(() => editMapping(row.question_id, base === 'claude' ? row.c_run : row.g_run, editPayload(edit), n), true);
  };
  return (
    <section className="map-decide" aria-label="Your decision">
      <h3>Your decision</h3>
      <div className="map-choices small">
        <label className="check"><input type="radio" name="mapchoice" checked={choice === 'claude'} disabled={!canAccept('claude')} onChange={() => setChoice('claude')} /> Accept Claude</label>
        <label className="check"><input type="radio" name="mapchoice" checked={choice === 'gemini'} disabled={!canAccept('gemini')} onChange={() => setChoice('gemini')} /> Accept Gemini</label>
        <label className="check"><input type="radio" name="mapchoice" checked={choice === 'edit'} onChange={() => startEdit(base)} /> Edit</label>
        {choice === 'edit' && <span className="muted">starting from {(['claude', 'gemini'] as const).filter((m) => (m === 'claude' ? row.c_run : row.g_run)).map((m) => (
          <button key={m} className={`link ${base === m ? 'on' : ''}`} onClick={() => startEdit(m)}>{cap(m)}</button>))}</span>}
      </div>
      {lowHint && <p className="muted small">{lowHint}</p>}
      {choice === 'edit' && <LinkEditor row={row} links={edit} onChange={setEdit} />}
      {problems.length > 0 && <ul className="small disc-warn">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
      <label className="small map-note">Note (optional) <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why, if it helps later" /></label>
      <div className="map-actions">
        <button disabled={busy || !choice || blocking.length > 0 || (choice === 'edit' && !changed)} onClick={save}>Save and next</button>
        <button className="secondary" disabled={busy || !row.active_run} title={row.active_run ? undefined : 'No active mapping yet: accept or edit one first'}
          onClick={() => run(() => decide([{ question_id: row.question_id, action: 'look' }], note.trim() || null), true)}>Needs another look</button>
        {row.flag_status === 'open' && <button className="secondary" disabled={busy} title="Clear the re-map flag and keep the mappings as they are"
          onClick={() => run(() => keepFlags([row.question_id], note.trim() || null), true)}>Looks fine, keep</button>}
        <button className="link" disabled={busy} onClick={onSkip}>Skip</button>
        {choice === 'edit' && !changed && <span className="muted small">No change yet.</span>}
      </div>
      {err && <p className="error small">Not saved: {err}</p>}
    </section>
  );
}

function LinkEditor({ row, links, onChange }: { row: MapRow; links: EditLink[]; onChange: (l: EditLink[]) => void }) {
  const [concepts, setConcepts] = useState<{ concept_id: string; name: string; class: number }[]>([]);
  const [concept, setConcept] = useState(row.concept_id ?? '');
  const [targets, setTargets] = useState<TargetOption[] | null>(null);
  const [pick, setPick] = useState('');
  useEffect(() => { mathConcepts().then(setConcepts).catch(() => undefined); }, []);
  useEffect(() => { setTargets(null); setPick(''); if (concept) targetsOf(concept).then(setTargets).catch(() => setTargets([])); }, [concept]);
  const upd = (i: number, p: Partial<EditLink>) => onChange(links.map((l, j) => (j === i ? { ...l, ...p } : p.role === 'primary' && l.role === 'primary' ? { ...l, role: 'secondary' } : l)));
  const [refused, setRefused] = useState<string | null>(null);
  const refOf = (t: TargetOption): { target: TargetRef; mcr: string | null } => t.target_kind === 'micro'
    ? { target: { kind: 'micro', micro_id: t.micro_id! }, mcr: t.micro_id } : { target: { kind: 'discovery_group', group_pk: t.group_pk! }, mcr: t.equiv_micro_id && t.status !== 'pending' ? t.equiv_micro_id : null };
  const why = (t: TargetOption) => { const r = refOf(t); return alreadyLinked(links, r.target, r.mcr); };
  const add = () => {
    const t = targets?.find((x) => (x.target_kind === 'micro' ? `m:${x.micro_id}` : `g:${x.group_pk}`) === pick);
    if (!t) return;
    const { target, mcr } = refOf(t);
    const no = alreadyLinked(links, target, mcr);
    if (no) { setRefused(no); return; }
    setRefused(null);
    onChange([...links, { role: links.some((l) => l.role === 'primary') ? 'secondary' : 'primary', association: 'medium', target, label: t.name ?? t.key, concept: t.concept_id, mcr }]);
    setPick('');
  };
  return (
    <div className="map-editor small">
      <table className="list"><thead><tr><th>Primary</th><th>Micro-concept</th><th>Rating</th><th></th></tr></thead>
        <tbody>{links.map((l, i) => (
          <tr key={targetKey(l.target)}>
            <td><input type="radio" name="mapprimary" aria-label={`Make ${l.label} the primary`} checked={l.role === 'primary'} onChange={() => upd(i, { role: 'primary' })} /></td>
            <td>{l.label} <span className="muted">· {l.concept}</span> <Id>{l.target.kind === 'micro' ? l.target.micro_id : l.target.kind === 'discovery_group' ? `group ${l.target.group_pk}` : `proposal ${l.target.proposal_pk}`}</Id></td>
            <td><select aria-label={`Rating of ${l.label}`} value={l.association} onChange={(e) => upd(i, { association: e.target.value as EditLink['association'] })}>
              <option value="high">high</option><option value="medium">medium</option><option value="low">low</option></select></td>
            <td><button className="link" onClick={() => onChange(links.filter((_, j) => j !== i))}>Remove</button></td>
          </tr>))}</tbody></table>
      <div className="map-add">
        <label>Add from <select aria-label="Concept to add from" value={concept} onChange={(e) => setConcept(e.target.value)}>
          <option value="">Choose a concept…</option>
          {concepts.map((c) => <option key={c.concept_id} value={c.concept_id}>C{c.class} · {c.name}</option>)}</select></label>
        <select aria-label="Micro-concept to add" value={pick} onChange={(e) => { setPick(e.target.value); setRefused(null); }} disabled={!targets}>
          <option value="">{targets ? `Choose a micro-concept (${targets.length})…` : concept ? 'Loading…' : '—'}</option>
          {(targets ?? []).map((t) => { const k = t.target_kind === 'micro' ? `m:${t.micro_id}` : `g:${t.group_pk}`;
            const linked = why(t);
            return <option key={k} value={k}>{t.name}{t.target_kind === 'discovery_group' ? ` (Discovery, ${t.status})` : t.status !== 'active' ? ` (${t.status})` : ''} · {t.key}{linked ? ' — already linked' : ''}</option>; })}
        </select>
        <button className="secondary" disabled={!pick} onClick={add}>Add</button>
      </div>
      {refused && <p className="error small" role="alert">{refused}</p>}
    </div>
  );
}
