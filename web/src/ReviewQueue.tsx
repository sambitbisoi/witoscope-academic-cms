// Review tab (D6, 12 Nov 2026): questions flagged "Needs review" and rejected ones, with the
// note given (optional for Needs review, required for Reject). Drafts are reviewed in Browse
// (keys A / R / F, ↓↑); they are not listed here.
import { useEffect, useMemo, useState } from 'react';
import { approveQuestions, shortReason, type ApproveResult } from './reviewApi';
import { decideOverrides, overrideExtras, overrideRequests, reviewCounts, reviewQueue, reviewQueueIds, type OverrideExtras, type OverrideRequest, type ReviewItem } from './editApi';
import { browseHash, FLAG_FILTERS, STATUS_LABEL, SUBJECTS, subjectLabel, subjectOfChapter, type FlagFilter } from './logic';
import { countsBy, pageCount, REVIEW_PAGE, rowPasses, runOptions, showingText, totalOf, type CountRow, type ReviewFilter, type ReviewStatus } from './reviewLogic';
import { OriginFlags } from './AddQuestions';

type Item = ReviewItem;
type Show = ReviewStatus | 'overrides';

export function ReviewQueue({ initial, run: initialRun }: { initial?: string | null; /** Q38 PR 4: GR#### */ run?: string | null } = {}) {
  const [page, setPage] = useState<{ items: Item[]; total: number } | null>(null);
  const [counts, setCounts] = useState<CountRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [show, setShow] = useState<Show>(initial === 'overrides' ? 'overrides' : 'all');
  const [flag, setFlag] = useState<FlagFilter>('all');
  const [subject, setSubject] = useState('');
  // Q38 PR 4: Run filter, tick boxes, Approve selected / Approve all in run (each through cms_set_status; OL-044).
  // Fix (30 Nov 2026): ?run= sets the Run filter, and every filter runs in the database before the page limit.
  const [run, setRun] = useState<string>(initialRun?.toUpperCase() ?? '');
  const [pageNo, setPageNo] = useState(0);
  const [nOverrides, setNOverrides] = useState<number | null>(null);
  const [tick, setTick] = useState(0);
  const filter: ReviewFilter = useMemo(() => ({ status: show === 'overrides' ? 'all' : show, subject, run, flag }), [show, subject, run, flag]);
  useEffect(() => { overrideRequests().then((r) => setNOverrides(r.filter((x) => x.status === 'pending').length)).catch(() => setNOverrides(null)); }, []);
  useEffect(() => { reviewCounts().then(setCounts).catch((e) => setError(e.message)); }, [tick]);
  useEffect(() => {
    if (show === 'overrides') return;
    let live = true;
    setPage(null);
    reviewQueue(filter, pageNo).then((r) => { if (live) setPage(r); }).catch((e) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [filter, pageNo, tick, show]);
  // after a bulk approve the queue can shrink below the page shown: go back to the last page
  useEffect(() => { if (page && pageNo > 0 && pageNo * REVIEW_PAGE >= page.total) setPageNo(Math.max(0, pageCount(page.total) - 1)); }, [page, pageNo]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<{ ids: string[]; label: string } | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<ApproveResult | null>(null);
  const [bulkErr, setBulkErr] = useState<string | null>(null);
  const refilter = (fn: () => void) => { fn(); setPageNo(0); setPicked(new Set()); setResult(null); setConfirm(null); };
  const doApprove = async (ids: string[]) => {
    setConfirm(null); setBulkErr(null); setResult(null); setProgress({ done: 0, total: ids.length });
    try {
      const r = await approveQuestions(ids, null, (done, total) => setProgress({ done, total }));
      setResult(r); setPicked(new Set(r.blocked.map((b) => b.question_id)));   // blocked ones stay ticked
    } catch (e) { setBulkErr((e as Error).message); } finally { setProgress(null); setTick((t) => t + 1); }
  };
  const askAllInRun = async () => {
    setBulkErr(null);
    try { const ids = await reviewQueueIds(filter); setConfirm({ ids, label: `all ${ids.length} Needs-review questions of ${run}` }); } catch (e) { setBulkErr((e as Error).message); }
  };
  if (error) return <p className="error">Couldn't load the review queue: {error}</p>;
  if (!counts) return <p className="muted">Loading…</p>;
  const byStatus = countsBy(counts, filter, 'status');
  const bySubject = countsBy(counts, filter, 'subject');
  const byRun = runOptions(countsBy(counts, filter, 'run'), run);
  const openInFilter = totalOf(counts, { ...filter, status: 'in_review' });
  const shown = page?.items ?? [];
  const total = page?.total ?? 0;
  const openShown = shown.filter((i) => i.status === 'in_review');
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const pickedShown = openShown.filter((i) => picked.has(i.question_id));
  const groups = new Map<string, Item[]>();
  for (const i of shown) { const k = `${i.subject}|${i.level}`; groups.set(k, [...(groups.get(k) ?? []), i]); }
  const age = (iso: string | null) => {
    if (!iso) return '';
    const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
    return d === 0 ? 'today' : `${d} day${d === 1 ? '' : 's'} ago`;
  };
  const n = (s: Show) => (s === 'overrides' ? nOverrides ?? '…' : s === 'all' ? [...byStatus.values()].reduce((a, b) => a + b, 0) : byStatus.get(s) ?? 0);
  const flagN = (v: FlagFilter) => counts.reduce((a, r) => a + (rowPasses(r, { ...filter, flag: v }) ? Number(r.n) : 0), 0);
  const pages = pageCount(total);
  const filtered = flag !== 'all' || !!run || !!subject;
  return (
    <>
      <div className="section-head">
        <h2>Review</h2>
        <div className="grades">
          {(['all', 'in_review', 'rejected', 'overrides'] as const).map((s) => (
            <button key={s} className={`pill ${s === show ? 'on' : ''} ${s === 'overrides' && nOverrides ? 'attention' : ''}`} aria-pressed={s === show} onClick={() => refilter(() => setShow(s))}>
              {s === 'all' ? 'All' : s === 'overrides' ? 'Overrides' : STATUS_LABEL[s]} · {n(s).toLocaleString('en-IN')}
            </button>
          ))}
          <a className="pill" href="#/review/passages" title="Reading passages with their questions, passage by passage">Passages</a>
          {show !== 'overrides' && <select className={`small-select ${subject ? 'active' : ''}`} aria-label="Subject" value={subject} onChange={(e) => refilter(() => setSubject(e.target.value))}>
            <option value="">Subject: all</option>
            {SUBJECTS.filter((x) => bySubject.has(x.id) || x.id === subject).map((x) => <option key={x.id} value={x.id}>{x.label} · {(bySubject.get(x.id) ?? 0).toLocaleString('en-IN')}</option>)}
          </select>}
          {show !== 'overrides' && <select className={`small-select ${flag !== 'all' ? 'active' : ''}`} aria-label="Flags" value={flag} onChange={(e) => refilter(() => setFlag(e.target.value as FlagFilter))}>
            {FLAG_FILTERS.map(([v, l]) => <option key={v} value={v}>{l}{v !== 'all' ? ` · ${flagN(v).toLocaleString('en-IN')}` : ''}</option>)}
          </select>}
          {show !== 'overrides' && (byRun.length > 0 || run) && <select className={`small-select ${run ? 'active' : ''}`} aria-label="Run" value={run} onChange={(e) => refilter(() => setRun(e.target.value))}>
            <option value="">Run: all</option>{byRun.map(([r, c]) => <option key={r} value={r}>{r} · {c.toLocaleString('en-IN')}</option>)}</select>}
        </div>
      </div>
      {show === 'overrides' ? <OverrideRequests onCount={setNOverrides} /> : <>
      <p className="muted small">Questions flagged <strong>Needs review</strong> and <strong>rejected</strong> ones, with their notes, oldest first.
        Drafts are reviewed in Browse: open a topic and use <kbd>A</kbd> approve · <kbd>R</kbd> reject · <kbd>F</kbd> needs review · <kbd>↓</kbd><kbd>↑</kbd>.
        A rejected question stays; edit it to make a new version.</p>
      {page && total > 0 && <div className="review-paging small">
        <span>{showingText(pageNo, shown.length, total)}</span>
        {pages > 1 && <>
          <button className="secondary small" disabled={pageNo === 0} onClick={() => { setPageNo(pageNo - 1); setPicked(new Set()); }}>‹ Previous</button>
          <span className="muted">page {pageNo + 1} of {pages}</span>
          <button className="secondary small" disabled={pageNo + 1 >= pages} onClick={() => { setPageNo(pageNo + 1); setPicked(new Set()); }}>Next ›</button>
        </>}
      </div>}
      {openShown.length > 0 && <div className="bulk-bar small">
        <label className="check"><input type="checkbox" checked={pickedShown.length === openShown.length} ref={(el) => { if (el) el.indeterminate = pickedShown.length > 0 && pickedShown.length < openShown.length; }}
          onChange={(e) => setPicked(e.target.checked ? new Set(openShown.map((i) => i.question_id)) : new Set())} /> {pickedShown.length ? `${pickedShown.length} ticked` : 'Tick all shown'}</label>
        <button className="approve small" disabled={!pickedShown.length || !!progress} onClick={() => setConfirm({ ids: pickedShown.map((i) => i.question_id), label: `${pickedShown.length} ticked question${pickedShown.length === 1 ? '' : 's'}` })}>Approve selected</button>
        {run && <button className="approve small" disabled={!!progress || !openInFilter} onClick={askAllInRun}>Approve all in run ({openInFilter.toLocaleString('en-IN')})</button>}
        <span className="muted">Each one goes through the normal approval rules; a generated question's proposed primary is confirmed with it. Blocked ones are listed with the reason.</span>
      </div>}
      {confirm && <div className="reason bulk-confirm small"><div>Approve {confirm.label}? One audit row each; blocked ones are skipped and listed.</div>
        <button className="approve" onClick={() => doApprove(confirm.ids)}>Approve {confirm.ids.length}</button> <button className="link" onClick={() => setConfirm(null)}>Cancel</button></div>}
      {progress && <div className="small bulk-progress"><progress max={progress.total} value={progress.done} /> Approving… {progress.done} / {progress.total}</div>}
      {bulkErr && <p className="error small">{bulkErr}</p>}
      {result && <div className="bulk-result small"><strong>{result.approved.length} approved</strong>{result.approved.some((a) => a.primary_confirmed) ? ` (${result.approved.filter((a) => a.primary_confirmed).length} with their proposed primary confirmed)` : ''} · <strong>{result.blocked.length} still blocked</strong>{result.already.length ? ` · ${result.already.length} already approved` : ''} <button className="link small" onClick={() => setResult(null)}>Hide</button>
        {result.blocked.length > 0 && <ul className="plain blocked-list">{result.blocked.map((b) => <li key={b.question_id}><a href={`#/q/${encodeURIComponent(b.question_id)}`} className="mono">{b.question_id}</a> · {shortReason(b.reason)}</li>)}</ul>}</div>}
      {!page ? <p className="muted">Loading…</p> : shown.length === 0 ? <p className="muted">{filtered ? 'Nothing with this filter.' : 'Nothing flagged or rejected.'}</p> : [...groups.entries()].sort().map(([k, list]) => {
        const [subject, cls] = k.split('|');
        return (
          <div key={k} className="group">
            <div className="group-head static"><div className="group-title">{subjectLabel(subject!)} · Class {cls} · {list.length}</div></div>
            {list.map((i) => (
              <div key={i.question_id} className="review-line">
              {i.status === 'in_review' ? <input type="checkbox" aria-label={`Tick ${i.question_id}`} checked={picked.has(i.question_id)} onChange={() => toggle(i.question_id)} /> : <span className="tick-space" />}
              <a className="qrow review-row" href={browseHash({ subject: subjectOfChapter(i.chapter_id), cls: String(i.level), ch: i.chapter_id, topic: i.topic_id, q: i.question_id })}>
                <span className="qid mono">{i.question_id}</span>
                <span className="review-main">
                  <span className="qtext">{i.text}</span>
                  <span className={`note small ${i.status}`}>
                    {i.status === 'rejected' ? 'Rejected' : '⚑ Needs review'}{i.note ? <>: <strong>{i.note}</strong></> : i.created_from === 'manual' ? <span className="muted"> (added by hand)</span> : i.created_from === 'upload' ? <span className="muted"> (uploaded from {i.upload_file})</span> : <span className="muted"> (no note)</span>}
                    <span className="muted"> · {i.topic_id}{i.file_key ? ` · ${i.file_key}` : ''} · {age(i.noted_at ?? i.version_created_at)}</span>
                  </span>
                </span>
                {i.bank === 'gold' && <span className="tag gold">Gold</span>}
                <OriginFlags q={i} compact />
                <span className={`lvl ${i.math_difficulty ?? ''}`}>{i.math_difficulty ?? '—'}</span>
                {i.run_code && <span className="tag run" title="Generation run">{i.run_code}</span>}
                <span className="qstatus small">v{i.current_version}{i.approved_version ? ` · approved v${i.approved_version}` : ''}</span>
              </a>
              </div>
            ))}
          </div>
        );
      })}
      </>}
    </>
  );
}

/**
 * Override requests (Sambit, 12 Nov 2026): near-copy fields whose values are standard and cannot
 * change, asked for by the data thread. Never applied automatically.
 * Q19 (17 Nov 2026): filters (reason, batch, class, field), tick boxes and Approve / Reject selected:
 * one transaction, one audit row per override; unticked ones stay Pending.
 */
export function OverrideRequests({ onCount }: { onCount?: (n: number) => void }) {
  const [rows, setRows] = useState<OverrideRequest[] | null>(null);
  const [extras, setExtras] = useState<OverrideExtras | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [f, setF] = useState({ reason: '', batch: '', cls: '', field: '' });
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [note, setNote] = useState('');
  const [confirm, setConfirm] = useState<'approve' | 'reject' | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    overrideRequests().then(async (r) => { setRows(r); onCount?.(r.filter((x) => x.status === 'pending').length); setExtras(await overrideExtras(r)); }).catch((e) => setError(e.message));
  }, [reload]); // eslint-disable-line react-hooks/exhaustive-deps
  if (error && !rows) return <p className="error">Couldn't load override requests: {error}</p>;
  if (!rows) return <p className="muted">Loading…</p>;
  const batchOf = (r: OverrideRequest) => (r.import_id ? extras?.batch.get(r.import_id) ?? `import #${r.import_id}` : 'by hand');
  const pending = rows.filter((r) => r.status === 'pending'), decided = rows.filter((r) => r.status !== 'pending');
  const pass = (r: OverrideRequest) => (!f.reason || r.reason === f.reason) && (!f.batch || batchOf(r) === f.batch) && (!f.cls || String(r.class) === f.cls) && (!f.field || r.field === f.field);
  const shown = pending.filter(pass);
  const picked = shown.filter((r) => sel.has(r.request_id));
  const opts = (k: (r: OverrideRequest) => string) => [...valueCount(pending, k)].sort((a, b) => a[0].localeCompare(b[0]));
  const link = (r: OverrideRequest) => (r.chapter_id ? browseHash({ subject: subjectOfChapter(r.chapter_id), cls: String(r.class ?? 'all'), ch: r.chapter_id, topic: r.topic_id, q: r.question_id }) : `#/q/${r.question_id}`);
  const toggle = (id: number) => setSel((x) => { const n = new Set(x); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allOn = shown.length > 0 && shown.every((r) => sel.has(r.request_id));
  async function decide(approve: boolean) {
    setBusy(true); setError(null); setDone(null);
    try {
      const r = await decideOverrides(picked.map((x) => x.request_id), approve, note.trim() || null);
      setDone(`${approve ? 'Approved' : 'Rejected'} ${r.decided} override${r.decided === 1 ? '' : 's'} (one audit record each).`);
      setSel(new Set()); setConfirm(null); setNote(''); setReload((x) => x + 1);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  const cite = (r: OverrideRequest) => (r.check?.closest_ref ? extras?.citation.get(r.check.closest_ref) ?? r.check.closest_ref : '—');
  return (
    <>
      <p className="muted small">Near-copy fields whose values are standard and can't change (e.g. the ½, ¼, ¾ turns a skill is about), asked for by the data thread. Nothing is applied automatically.
        Approving one logs it as <span className="mono">override_near_copy</span> with its reason; the question can then be approved as usual. A rejected request leaves the near-copy blocking approval.</p>
      <div className="filters small override-filters">
        <select value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })}><option value="">All reasons</option>{opts((r) => r.reason).map(([v, n]) => <option key={v} value={v}>{v.length > 70 ? `${v.slice(0, 70)}…` : v} · {n}</option>)}</select>
        <select value={f.batch} onChange={(e) => setF({ ...f, batch: e.target.value })}><option value="">All imports</option>{opts(batchOf).map(([v, n]) => <option key={v} value={v}>{v} · {n}</option>)}</select>
        <select value={f.cls} onChange={(e) => setF({ ...f, cls: e.target.value })}><option value="">All classes</option>{opts((r) => String(r.class ?? '—')).map(([v, n]) => <option key={v} value={v}>Class {v} · {n}</option>)}</select>
        <select value={f.field} onChange={(e) => setF({ ...f, field: e.target.value })}><option value="">All fields</option>{opts((r) => r.field).map(([v, n]) => <option key={v} value={v}>{v} · {n}</option>)}</select>
        {(f.reason || f.batch || f.cls || f.field) && <button className="link" onClick={() => setF({ reason: '', batch: '', cls: '', field: '' })}>Clear filters</button>}
      </div>
      {pending.length === 0 ? <p className="muted">No pending override requests.</p> : <>
        <div className="override-bulk">
          <label className="check"><input type="checkbox" checked={allOn} onChange={() => setSel((x) => { const n = new Set(x); for (const r of shown) { if (allOn) n.delete(r.request_id); else n.add(r.request_id); } return n; })} /> Select all shown ({shown.length})</label>
          <span className="muted small">{picked.length} selected · {pending.length} pending in all</span>
          <button className="approve" disabled={!picked.length || busy} onClick={() => setConfirm('approve')}>Approve selected ({picked.length})</button>
          <button className="reject" disabled={!picked.length || busy} onClick={() => setConfirm('reject')}>Reject selected ({picked.length})</button>
        </div>
        {confirm && <div className="confirm-box small">
          <strong>{confirm === 'approve' ? 'Approve' : 'Reject'} {picked.length} override{picked.length === 1 ? '' : 's'}?</strong> Each gets its own audit record; unticked ones stay Pending.
          <input placeholder={confirm === 'reject' ? 'Note (required to reject)' : 'Note (optional)'} value={note} onChange={(e) => setNote(e.target.value)} />
          <button onClick={() => decide(confirm === 'approve')} disabled={busy || (confirm === 'reject' && !note.trim())}>{busy ? 'Working…' : `Yes, ${confirm} ${picked.length}`}</button>
          <button className="secondary" onClick={() => setConfirm(null)} disabled={busy}>Cancel</button>
        </div>}
        {done && <p className="small ok">{done}</p>}
        {error && <p className="error small">{error}</p>}
        <table className="override-table small">
          <thead><tr><th></th><th>Key</th><th>Field</th><th>Score</th><th>Citation</th><th>Class</th><th>Reason</th><th>Import</th></tr></thead>
          <tbody>{shown.map((r) => (
            <tr key={r.request_id} className={sel.has(r.request_id) ? 'sel' : ''}>
              <td><input type="checkbox" aria-label={`Select ${r.file_key ?? r.question_id}`} checked={sel.has(r.request_id)} onChange={() => toggle(r.request_id)} /></td>
              <td><a href={link(r)} title={r.text ?? undefined}>{r.file_key ?? r.question_id}</a> <span className="muted mono">{r.question_id}</span></td>
              <td>{r.field}</td>
              <td>{r.check ? `${r.check.similarity ?? '—'}${r.check.same_numbers ? ' · same numbers' : ''}` : '—'}</td>
              <td>{cite(r)}</td>
              <td>{r.class ?? '—'}</td>
              <td className="override-reason">{r.reason}</td>
              <td className="muted">{batchOf(r)}</td>
            </tr>))}</tbody>
        </table>
      </>}
      {decided.length > 0 && <details className="override-decided"><summary>Decided · {decided.length}</summary>
        <table className="override-table small"><tbody>{decided.map((r) => (
          <tr key={r.request_id}><td><a href={link(r)}>{r.file_key ?? r.question_id}</a></td><td>{r.field}</td><td>{r.status === 'approved' ? 'Approved' : 'Rejected'}</td>
            <td className="muted">{r.decided_at ? new Date(r.decided_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''}{r.decision_note ? ` — ${r.decision_note}` : ''}</td></tr>))}</tbody></table>
      </details>}
    </>
  );
}

function valueCount<T>(xs: T[], k: (x: T) => string) {
  const m = new Map<string, number>();
  for (const x of xs) m.set(k(x), (m.get(k(x)) ?? 0) + 1);
  return m;
}
