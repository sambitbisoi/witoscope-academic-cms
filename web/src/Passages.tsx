// Passage model PR 3 (plan docs/plan-2026-12-10-q47-passage-model.md §7–§8): Review → Passages (#/review/passages), the passage
// page (#/passage/PSG-…), the passage panel above a passage question, Edit passage, "Still right" re-check, Retire, and the
// passage settings (under "More"). Writes go only through the audited admin functions (0064–0066); explicit Save everywhere.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { wordCount } from '../../shared/passage.ts';
import {
  approveAll, approveQuestion, passageList, passageQuestions, passageRow, passageSettings, passageVersion, recheck, rejectQuestion, retirePassage,
  savePassage, savePassageSetting, setPassageStatus, settingsList, type PassageQuestion, type PassageRow, type PassageVersion, type Setting,
} from './passageApi';
import {
  bars, CLASSES, LEVEL_LABEL, mixProblems, NO_PASSAGE_FILTER, ORIGINALITY_LABEL, PASSAGE_TYPES, passageBlocks, passageBlockers, passagesHash, pictoCount, pictoUnit,
  rangeProblems, recheckWarning, thresholdProblems, topicList, TYPE_LABEL, walk, wordsText, type DataBlock, type PassageFilter, type Range, type Thresholds,
} from './passageLogic';
import { STATUS_LABEL } from './logic';
import { shortReason } from './reviewApi';

// ---------------------------------------------------------------- the text and the data blocks
export function PassageText({ text, poem }: { text: string; poem?: boolean }) {
  return (
    <div className={`passage-text ${poem ? 'poem' : ''}`}>
      {passageBlocks(text).map((b, i) => b.kind === 'heading'
        ? <h4 key={i} className="passage-heading">{b.spans.map((s, j) => (s.bold ? <strong key={j}>{s.text}</strong> : <span key={j}>{s.text}</span>))}</h4>
        : <p key={i}>{b.lines.map((l, j) => <span key={j} className="passage-line">{l.map((s, k) => (s.bold ? <strong key={k}>{s.text}</strong> : <span key={k}>{s.text}</span>))}{j < b.lines.length - 1 && <br />}</span>)}</p>)}
    </div>
  );
}
export function DataBlocks({ blocks }: { blocks: DataBlock[] }) {
  if (!blocks?.length) return null;
  return <div className="data-blocks">{blocks.map((b, i) => {
    const bs = b.kind === 'table' ? null : bars(b);
    return (
      <figure key={i} className={`data-block ${b.kind}`}>
        {b.title && <figcaption className="data-title">{b.title}</figcaption>}
        {b.kind === 'table' || !bs ? (
          <table className="data-table"><thead><tr>{b.columns.map((c, j) => <th key={j}>{c}</th>)}</tr></thead>
            <tbody>{b.rows.map((r, j) => <tr key={j}>{r.map((c, k) => <td key={k}>{String(c ?? '')}</td>)}</tr>)}</tbody></table>
        ) : b.kind === 'pictogram' ? (() => {
          const per = pictoUnit(bs.map((x) => x.value));
          return <div className="picto">{bs.map((x) => <div key={x.label} className="picto-row"><span className="bar-label">{x.label}</span>
            <span className="picto-marks" aria-label={x.display}>{'●'.repeat(pictoCount(x.value, per))}</span><span className="bar-value">{x.display}</span></div>)}
            <div className="muted small">● = {per}{b.unit ? ` ${b.unit}` : ''}</div></div>;
        })() : (
          <div className="bars">{bs.map((x) => <div key={x.label} className="bar-row"><span className="bar-label">{x.label}</span>
            <span className="bar-track"><span className="bar-fill" style={{ width: `${x.pct}%` }} /></span><span className="bar-value">{x.display}</span></div>)}</div>
        )}
        {b.caption && <div className="muted small">{b.caption}</div>}
      </figure>
    );
  })}</div>;
}

// ---------------------------------------------------------------- the passage card (head, text, blocks)
function PassageTags({ r }: { r: PassageRow }) {
  const w = wordsText(r.word_count, r.word_range);
  return <span className="passage-tags">
    <span className="tag">{TYPE_LABEL[r.passage_type] ?? r.passage_type}</span>
    <span className="tag">Class {r.class}</span>
    <span className={`tag ${w.ok ? '' : 'blocked'}`} title="Word count against the class's range (setting passage_word_limits)">{w.text}</span>
    {r.reading_level != null && <span className="tag" title="Passage reading level (1–5)">Reading {r.reading_level}</span>}
    {r.familiarity && <span className="tag">{r.familiarity}</span>}
    <span className={`tag orig-${r.originality_result ?? 'none'}`} title={r.originality_closest_ref ? `Closest: ${r.originality_closest_ref} · longest run ${r.originality_longest_run}` : undefined}>
      {r.originality_result ? ORIGINALITY_LABEL[r.originality_result] : 'Originality not checked'}</span>
    {r.image_status === 'needs_image' && <span className="tag blocked">Image needed</span>}
    {r.image_status === 'to_check' && <span className="tag gold">Image to check</span>}
  </span>;
}
export function PassageBody({ v, r, compact }: { v: PassageVersion; r: PassageRow; compact?: boolean }) {
  return (
    <div className={`passage-body ${compact ? 'compact' : ''}`}>
      <h3 className="passage-title">{v.title}</h3>
      <PassageText text={v.text} poem={v.passage_type === 'poem'} />
      <DataBlocks blocks={v.data_blocks} />
      {v.image_status && <div className="figure small"><span className="tag blocked">{v.image_status === 'needs_image' ? 'Image needed' : v.image_status === 'to_check' ? 'Image to check' : 'Image'}</span>{' '}
        {typeof v.image_brief?.description === 'string' ? v.image_brief.description : 'A picture goes with this passage.'}</div>}
      {r.topic_note && !compact && <div className="muted small">Topic: {r.topic_note}</div>}
    </div>
  );
}

/** Above a passage question (question page): the passage it belongs to, always shown with it. */
export function PassagePanel({ id }: { id: string }) {
  const [x, setX] = useState<{ r: PassageRow; v: PassageVersion } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    passageRow(id).then(async (r) => { if (!r) throw new Error('not found'); setX({ r, v: await passageVersion(id, r.approved_version ?? r.current_version) }); }).catch((e) => setErr(e.message));
  }, [id]);
  if (err) return <p className="error small">Couldn't load passage {id}: {err}</p>;
  if (!x) return <p className="muted small">Loading passage {id}…</p>;
  return (
    <div className="passage-panel">
      <div className="passage-panel-head"><span className="eyebrow">Passage (shown with the question)</span>
        <span className="passage-head-right"><PassageTags r={x.r} /> <span className={`qstatus st-${x.r.retired_at ? 'retired' : x.r.status}`}>{x.r.retired_at ? 'Retired' : STATUS_LABEL[x.r.status]}</span>
          {' '}<a href={`#/passage/${id}`} className="tag passage-chip">{id}</a></span></div>
      {x.r.approved_version && x.r.current_version !== x.r.approved_version && <div className="notice small">Showing approved v{x.r.approved_version}; v{x.r.current_version} is open.</div>}
      <PassageBody v={x.v} r={x.r} compact />
    </div>
  );
}

// ---------------------------------------------------------------- one passage with its questions (Passages view and passage page)
export function PassageWorkspace({ id, onChanged, nav }: { id: string; onChanged?: () => void; nav?: ReactNode }) {
  const [r, setR] = useState<PassageRow | null>(null);
  const [v, setV] = useState<PassageVersion | null>(null);
  const [qs, setQs] = useState<PassageQuestion[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [mode, setMode] = useState<'view' | 'edit' | 'retire' | 'reject'>('view');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  useEffect(() => {
    setErr(null);
    passageRow(id).then(async (row) => {
      if (!row) throw new Error(`passage ${id} doesn't exist`);
      const [ver, q] = await Promise.all([passageVersion(id, row.current_version), passageQuestions(id)]);
      setR(row); setV(ver); setQs(q);
    }).catch((e) => setErr(e.message));
  }, [id, tick]);
  const refresh = () => { setTick((t) => t + 1); onChanged?.(); };
  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true); setMsg(null);
    try { await fn(); if (ok) setMsg(ok); setMode('view'); setReason(''); refresh(); } catch (e) { setMsg(shortReason((e as Error).message)); } finally { setBusy(false); }
  };
  if (err) return <p className="error">Couldn't load {id}: {err}</p>;
  if (!r || !v || !qs) return <p className="muted">Loading {id}…</p>;
  const open = r.status === 'draft' || r.status === 'in_review';
  const blockers = passageBlockers(r);
  const passageApproved = !!r.approved_version && !r.retired_at && r.current_version === r.approved_version;
  const live = qs.filter((q) => !q.retired_at);
  const openQs = live.filter((q) => q.status === 'draft' || q.status === 'in_review');
  const toRecheck = live.filter((q) => q.needs_recheck);
  return (
    <div className="passage-ws">
      <div className="passage-card">
        <div className="detail-head">
          <div>
            <div className="passage-id-line"><strong className="passage-head-title">{r.title}</strong> <PassageTags r={r} /></div>
            <div className="muted small">{r.run_code ? `${r.run_code} · ` : ''}{r.created_from === 'generation' ? 'generated' : r.created_from} · {live.length} question{live.length === 1 ? '' : 's'}
              {r.questions_approved ? ` · ${r.questions_approved} approved` : ''}</div>
          </div>
          <div className="muted small right">
            <span className={`qstatus st-${r.retired_at ? 'retired' : r.status}`}>{r.retired_at ? 'Retired' : STATUS_LABEL[r.status] ?? r.status}</span> · v{r.current_version}
            {r.approved_version && r.approved_version !== r.current_version ? <> · approved v{r.approved_version}</> : null} · <span className="id-muted">{r.passage_id}</span>
          </div>
        </div>
        {nav}
        {mode === 'view' && !r.retired_at && <div className="actions passage-actions">
          {open && <button className="approve" disabled={busy || blockers.length > 0} title={blockers.length ? `Approve is off until: ${blockers.join('; ')}` : 'Approve this passage'}
            onClick={() => act(() => setPassageStatus({ passage_id: r.passage_id, version_no: r.current_version, action: 'approve' }), 'Passage approved.')}>Approve passage</button>}
          {open && <button className="reject secondary" disabled={busy} onClick={() => setMode('reject')}>Reject</button>}
          <button className="secondary" disabled={busy} onClick={() => setMode('edit')}>Edit passage</button>
          <details className="more-menu"><summary className="link small">More</summary>
            <button className="link small" onClick={() => setMode('retire')}>Retire passage…</button></details>
          {open && blockers.length > 0 && <span className="muted small">Approve is off until: {blockers.join(' · ')}</span>}
        </div>}
        {msg && <div className="notice small">{msg}</div>}
        {mode === 'reject' && <div className="reason small"><label>Why reject this passage?<input value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></label>
          <button className="reject" disabled={busy || !reason.trim()} onClick={() => act(() => setPassageStatus({ passage_id: r.passage_id, version_no: r.current_version, action: 'reject', reason }), 'Passage rejected.')}>Reject</button>
          <button className="link" onClick={() => setMode('view')}>Cancel</button></div>}
        {mode === 'retire' && <RetirePanel r={r} live={live} busy={busy} onCancel={() => setMode('view')}
          onRetire={(why, confirm) => act(() => retirePassage({ passage_id: r.passage_id, retire: true, reason: why, confirm }), 'Passage retired.')} />}
        {mode === 'edit' ? <PassageEdit r={r} v={v} approvedQuestions={live.filter((q) => q.approved_version).length} busy={busy} onCancel={() => setMode('view')}
          onSave={(p) => act(() => savePassage(p), r.status === 'approved' ? 'Saved as a new version (Needs review).' : 'Saved.')} />
          : <div className="preview passage-preview"><div className="eyebrow">Passage (as the child sees it)</div><PassageBody v={v} r={r} /></div>}
        {r.retired_at && <button className="secondary small" disabled={busy} onClick={() => act(() => retirePassage({ passage_id: r.passage_id, retire: false, reason: 'restored in the Passages view' }), 'Passage restored.')}>Restore passage</button>}
      </div>

      {toRecheck.length > 0 && <div className="recheck notice">
        <strong>Re-check after the passage changed (v{r.approved_version}):</strong> {toRecheck.length} approved question{toRecheck.length === 1 ? '' : 's'} left the ready list until confirmed.
        <button className="approve small" disabled={busy} onClick={() => act(() => recheck(r.passage_id, null), 'All re-checked: still right.')}>Still right (all {toRecheck.length})</button>
      </div>}

      <div className="passage-questions">
        <div className="section-head small-head"><h3>Questions ({live.length})</h3>
          <button className="approve small" disabled={busy || !passageApproved || openQs.length === 0}
            title={passageApproved ? 'Approve every open question of this passage (each through the normal approval rules)' : 'Off until the passage is approved'}
            onClick={() => act(async () => { const x = await approveAll(openQs.map((q) => q.question_id)); if (x.blocked.length) throw new Error(`${x.approved.length} approved; blocked: ${x.blocked.map((b) => `${b.question_id} (${shortReason(b.reason)})`).join('; ')}`); }, `${openQs.length} approved.`)}>
            Approve all questions</button>
          {!passageApproved && <span className="muted small">Off until the passage is approved</span>}
        </div>
        {live.map((q) => <PassageQuestionCard key={q.question_id} q={q} passageApproved={passageApproved} busy={busy}
          onApprove={() => act(() => approveQuestion(q.question_id, q.current_version), `${q.question_id} approved.`)}
          onReject={(why) => act(() => rejectQuestion(q.question_id, q.current_version, why), `${q.question_id} rejected.`)}
          onRecheck={() => act(() => recheck(r.passage_id, [q.question_id]), `${q.question_id}: still right.`)} />)}
        {qs.length > live.length && <div className="muted small">{qs.length - live.length} retired question(s) not shown.</div>}
      </div>
    </div>
  );
}

function PassageQuestionCard({ q, passageApproved, busy, onApprove, onReject, onRecheck }: { q: PassageQuestion; passageApproved: boolean; busy: boolean;
  onApprove: () => void; onReject: (why: string) => void; onRecheck: () => void }) {
  const [rej, setRej] = useState<string | null>(null);
  const open = q.status === 'draft' || q.status === 'in_review';
  return (
    <div className="pq-card">
      <div className="pq-head">
        <span className={`tag lvl-${q.comprehension_level ?? 'none'}`}>{LEVEL_LABEL[q.comprehension_level ?? ''] ?? 'No level'}</span>
        <span className="tag">{q.item_type_id ?? '—'}</span>
        {q.question_level != null && <span className="tag qlevel">Q-level {q.question_level}</span>}
        <span className="muted small">{q.format}</span>
        {q.needs_recheck && <span className="tag gold">Re-check</span>}
        <span className="pq-right"><span className={`qstatus small st-${q.status}`}>{STATUS_LABEL[q.status] ?? q.status}</span>{' '}
          <a href={`#/q/${q.question_id}`} className="id-muted mono">{q.question_id}</a></span>
      </div>
      <div className="stem">{q.text}</div>
      {q.options.length > 0 ? <div className="options">{q.options.map((o) => <div key={o.position} className={`option ${o.is_correct ? 'correct' : ''}`}>
        <span className="opt-label">{String.fromCharCode(64 + o.position)} · {o.text}{o.is_correct ? ' ✓' : ''}</span></div>)}</div>
        : <div className="typed small">Answer: <strong>{q.correct}</strong></div>}
      {q.solution && <div className="small pq-solution"><span className="eyebrow">Solution</span> {q.solution}</div>}
      <div className="actions small">
        {open && <button className="approve small" disabled={busy || !passageApproved} title={passageApproved ? 'Approve (every approval rule applies)' : 'Off until the passage is approved'} onClick={onApprove}>Approve</button>}
        {open && rej === null && <button className="reject secondary small" disabled={busy} onClick={() => setRej('')}>Reject</button>}
        {rej !== null && <><input className="small" placeholder="Why reject?" value={rej} onChange={(e) => setRej(e.target.value)} autoFocus />
          <button className="reject small" disabled={busy || !rej.trim()} onClick={() => onReject(rej)}>Reject</button><button className="link small" onClick={() => setRej(null)}>Cancel</button></>}
        {q.needs_recheck && <button className="approve small" disabled={busy} onClick={onRecheck}>Still right</button>}
        {(q.attributes_pending || q.originality_pending) && <span className="muted small">{[q.attributes_pending && 'attributes pending', q.originality_pending && 'originality pending'].filter(Boolean).join(' · ')}</span>}
      </div>
    </div>
  );
}

function RetirePanel({ r, live, busy, onCancel, onRetire }: { r: PassageRow; live: PassageQuestion[]; busy: boolean; onCancel: () => void; onRetire: (why: string, confirm: boolean) => void }) {
  const [why, setWhy] = useState('');
  const approved = live.filter((q) => q.approved_version);
  const others = live.filter((q) => !q.approved_version);
  return (
    <div className="reason small retire-panel">
      {approved.length > 0 ? <p className="error">This passage can't be retired: {approved.length} approved question{approved.length === 1 ? '' : 's'} use{approved.length === 1 ? 's' : ''} it ({approved.map((q) => q.question_id).join(', ')}). Retire those first.</p>
        : <>{others.length > 0 && <p>Its {others.length} question{others.length === 1 ? '' : 's'} (not approved) will be retired with it: {others.map((q) => q.question_id).join(', ')}.</p>}
          <label>Why retire {r.passage_id}?<input value={why} onChange={(e) => setWhy(e.target.value)} autoFocus /></label>
          <button className="reject" disabled={busy || !why.trim()} onClick={() => onRetire(why, others.length > 0)}>{others.length ? `Retire passage and ${others.length} question${others.length === 1 ? '' : 's'}` : 'Retire passage'}</button></>}
      <button className="link" onClick={onCancel}>Cancel</button>
    </div>
  );
}

// ---------------------------------------------------------------- Edit passage (explicit Save, reason, audited)
function PassageEdit({ r, v, approvedQuestions, busy, onCancel, onSave }: { r: PassageRow; v: PassageVersion; approvedQuestions: number; busy: boolean; onCancel: () => void; onSave: (p: Record<string, unknown>) => void }) {
  const [f, setF] = useState({ title: v.title, text: v.text, passage_type: v.passage_type, reading_level: v.reading_level ?? '', setting_id: v.setting_id ?? '', familiarity: v.familiarity ?? '', reason: '' });
  const [settings, setSettings] = useState<Setting[]>([]);
  const [limits, setLimits] = useState<Record<string, unknown> | null>(null);
  useEffect(() => { settingsList().then(setSettings).catch(() => {}); passageSettings().then(setLimits).catch(() => {}); }, []);
  const words = wordCount(f.text);
  const range = (() => {
    const l = (limits?.passage_word_limits as Record<string, { default: Record<string, number[]>; poem?: Record<string, number[]> }> | undefined)?.[r.locale];
    return (f.passage_type === 'poem' ? l?.poem?.[String(r.class)] : undefined) ?? l?.default?.[String(r.class)] ?? null;
  })();
  const w = wordsText(words, range);
  const changed = f.title !== v.title || f.text !== v.text || f.passage_type !== v.passage_type || String(f.reading_level) !== String(v.reading_level ?? '')
    || f.setting_id !== (v.setting_id ?? '') || f.familiarity !== (v.familiarity ?? '');
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="passage-edit editor">
      {r.status === 'approved' && <div className="notice small">{recheckWarning(approvedQuestions)}</div>}
      <label>Title<input value={f.title} onChange={set('title')} /></label>
      <label>Text <span className="muted small">(line breaks are kept; a blank line starts a new paragraph or stanza; "# " heading and **bold** only)</span>
        <textarea rows={Math.min(24, Math.max(8, f.text.split('\n').length + 2))} value={f.text} onChange={set('text')} /></label>
      <div className={`small ${w.ok ? 'muted' : 'error'}`}>{w.text}{w.ok ? '' : ' — outside the range for this class; approval will need a reason'}</div>
      <div className="row-fields">
        <label>Type<select value={f.passage_type} onChange={set('passage_type')}>{PASSAGE_TYPES.map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}</select></label>
        <label>Reading level<select value={String(f.reading_level)} onChange={set('reading_level')}><option value="">—</option>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
        <label>Setting<select value={f.setting_id} onChange={set('setting_id')}><option value="">Bare (none)</option>{settings.map((s) => <option key={s.setting_id} value={s.setting_id}>{s.name}</option>)}</select></label>
        <label>Familiarity<select value={f.familiarity} onChange={set('familiarity')}><option value="">—</option>{['Everyday', 'Less familiar', 'Rare'].map((x) => <option key={x}>{x}</option>)}</select></label>
      </div>
      <label>Reason for the change<input value={f.reason} onChange={set('reason')} placeholder="e.g. clearer second paragraph" /></label>
      <div className="actions">
        <button disabled={busy || !changed || !f.reason.trim() || !f.title.trim() || !f.text.trim()}
          onClick={() => onSave({ mode: 'edit', passage_id: r.passage_id, base_version_no: r.current_version, passage_type: f.passage_type, title: f.title, text: f.text,
            data_blocks: v.data_blocks, reading_level: f.reading_level === '' ? null : Number(f.reading_level), setting_id: f.setting_id || null, familiarity: f.familiarity || null,
            topic_note: r.topic_note, picture_needed: v.image_status === 'needs_image', image_brief: v.image_brief, length_override_reason: v.length_override_reason, reason: f.reason })}>
          {r.status === 'approved' ? 'Save as new version' : 'Save'}</button>
        <button className="link" onClick={onCancel}>Cancel</button>
        {!changed && <span className="muted small">Nothing changed yet.</span>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- the Passages view
export function PassagesView({ f, i }: { f: PassageFilter; i: number }) {
  const [data, setData] = useState<{ rows: PassageRow[]; runs: string[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [more, setMore] = useState(false);
  useEffect(() => { passageList(f).then(setData).catch((e) => setErr(e.message)); }, [f.run, f.type, f.cls, f.status, tick]);
  const go = (nf: PassageFilter, ni = 0) => { location.hash = passagesHash(nf, ni); };
  if (err) return <p className="error">Couldn't load the passages: {err}</p>;
  const total = data?.rows.length ?? 0;
  const w = walk(i, total);
  const cur = data?.rows[w.index];
  const sel = (label: string, key: keyof PassageFilter, opts: [string, string][]) => (
    <select className={`small-select ${f[key] ? 'active' : ''}`} aria-label={label} value={f[key]} onChange={(e) => go({ ...f, [key]: e.target.value })}>
      <option value="">{label}: all</option>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>);
  return (
    <>
      <div className="section-head">
        <h2>Review · Passages</h2>
        <div className="grades">
          <a className="pill" href="#/review">Questions</a>
          <span className="pill on">Passages{data ? ` · ${total}` : ''}</span>
          {sel('Run', 'run', (data?.runs ?? []).map((r) => [r, r]))}
          {sel('Type', 'type', PASSAGE_TYPES.map((t) => [t, TYPE_LABEL[t]!]))}
          {sel('Class', 'cls', CLASSES.map((c) => [c, `Class ${c}`]))}
          {sel('Status', 'status', [['in_review', 'Needs review'], ['draft', 'Draft'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['retired', 'Retired']])}
          <button className="link small" onClick={() => setMore(!more)}>{more ? 'Hide settings' : 'More'}</button>
        </div>
      </div>
      {more && <PassageSettingsEditor />}
      {!data ? <p className="muted">Loading…</p> : !cur ? <p className="muted">No passage with these filters.</p> : (
        <PassageWorkspace key={cur.passage_id} id={cur.passage_id} onChanged={() => setTick((t) => t + 1)}
          nav={<div className="passage-walk small">
            <button className="secondary small" disabled={w.prev === null} onClick={() => w.prev !== null && go(f, w.prev)}>‹ Previous</button>
            <span className="muted">Passage {w.index + 1} of {total}</span>
            <button className="secondary small" disabled={w.next === null} onClick={() => w.next !== null && go(f, w.next)}>Next ›</button>
            <a className="link small" href={`#/passage/${cur.passage_id}`}>Open passage page</a>
          </div>} />
      )}
    </>
  );
}

/** #/passage/PSG-…: one passage with its questions. */
export function PassagePage({ id }: { id: string }) {
  return <>
    <div className="section-head"><h2>Passage {id}</h2><a className="link small" href={passagesHash(NO_PASSAGE_FILTER)}>‹ All passages</a></div>
    <PassageWorkspace id={id} />
  </>;
}

// ---------------------------------------------------------------- the passage settings (under "More"), through cms_save_passage_settings
function PassageSettingsEditor() {
  const [s, setS] = useState<Record<string, unknown> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => { passageSettings().then(setS).catch((e) => setErr(e.message)); }, [tick]);
  if (err) return <p className="error small">Couldn't load the passage settings: {err}</p>;
  if (!s) return <p className="muted small">Loading settings…</p>;
  return (
    <div className="passage-settings card">
      <h3>Passage settings</h3>
      <p className="muted small">Each change needs a reason and is audited (before → after). Changing a range never changes an approved passage.</p>
      <RangesSetting key={`w${tick}`} title="Words per passage" k="passage_word_limits" value={s.passage_word_limits} rows={['default', 'poem']} onSaved={() => setTick((t) => t + 1)} />
      <RangesSetting key={`q${tick}`} title="Questions per passage" k="passage_question_counts" value={s.passage_question_counts} onSaved={() => setTick((t) => t + 1)} />
      <MixSetting key={`m${tick}`} value={s.passage_mix_topics as { vocabulary: string[]; main_idea: string[] }} onSaved={() => setTick((t) => t + 1)} />
      <ThresholdSetting key={`o${tick}`} value={s.passage_originality as Thresholds} onSaved={() => setTick((t) => t + 1)} />
    </div>
  );
}
function SaveRow({ problems, dirty, onSave }: { problems: string[]; dirty: boolean; onSave: (reason: string) => Promise<void> }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  return <div className="actions small">
    <input placeholder="Reason for the change" value={reason} onChange={(e) => setReason(e.target.value)} />
    <button disabled={busy || !dirty || problems.length > 0 || !reason.trim()} onClick={async () => {
      setBusy(true); setMsg(null);
      try { await onSave(reason); setMsg('Saved.'); setReason(''); } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
    }}>Save</button>
    {problems.length > 0 && <span className="error small">{problems.join(' · ')}</span>}
    {msg && <span className="small">{msg}</span>}
  </div>;
}
function RangesSetting({ title, k, value, rows, onSaved }: { title: string; k: string; value: unknown; rows?: string[]; onSaved: () => void }) {
  // passage_word_limits: {IN: {default: {...}, poem: {...}}}; passage_question_counts: {IN: {...}}
  const initial = useMemo(() => JSON.parse(JSON.stringify(value ?? {})) as Record<string, Record<string, unknown>>, [value]);
  const [v, setV] = useState(initial);
  const loc = 'IN';
  const lines = rows ?? [''];
  const get = (line: string) => ((line ? v[loc]?.[line] : v[loc]) ?? {}) as Record<string, Range>;
  const put = (line: string, c: string, j: 0 | 1, n: number) => {
    const next = JSON.parse(JSON.stringify(v)) as Record<string, Record<string, unknown>>;
    next[loc] ??= {};
    const tgt = (line ? ((next[loc]![line] ??= {}) as Record<string, Range>) : (next[loc] as unknown as Record<string, Range>));
    const r = [...(tgt[c] ?? [0, 0])] as Range; r[j] = n; tgt[c] = r; setV(next);
  };
  const problems = lines.flatMap((l) => rangeProblems(get(l), l || title));
  return (
    <div className="setting-block">
      <h4>{title} <span className="muted small">({k}, IN)</span></h4>
      <table className="settings-table"><thead><tr><th />{CLASSES.map((c) => <th key={c}>Class {c}</th>)}</tr></thead>
        <tbody>{lines.map((l) => <tr key={l}><th>{l === 'default' ? 'Default' : l === 'poem' ? 'Poem' : 'Min–max'}</th>{CLASSES.map((c) => {
          const r = get(l)[c] ?? [0, 0];
          return <td key={c}><input type="number" value={r[0]} onChange={(e) => put(l, c, 0, Number(e.target.value))} />–<input type="number" value={r[1]} onChange={(e) => put(l, c, 1, Number(e.target.value))} /></td>;
        })}</tr>)}</tbody></table>
      <SaveRow problems={problems} dirty={JSON.stringify(v) !== JSON.stringify(initial)} onSave={async (why) => { await savePassageSetting(k, v, why); onSaved(); }} />
    </div>
  );
}
function MixSetting({ value, onSaved }: { value: { vocabulary: string[]; main_idea: string[] }; onSaved: () => void }) {
  const [voc, setVoc] = useState((value?.vocabulary ?? []).join(', '));
  const [main, setMain] = useState((value?.main_idea ?? []).join(', '));
  const v = { vocabulary: topicList(voc), main_idea: topicList(main) };
  return (
    <div className="setting-block">
      <h4>Question mix topics <span className="muted small">(passage_mix_topics; the mix is a warning only)</span></h4>
      <div className="row-fields"><label>Vocabulary topics<input value={voc} onChange={(e) => setVoc(e.target.value)} /></label>
        <label>Main idea / title topics<input value={main} onChange={(e) => setMain(e.target.value)} /></label></div>
      <SaveRow problems={mixProblems(v)} dirty={JSON.stringify(v) !== JSON.stringify({ vocabulary: value?.vocabulary ?? [], main_idea: value?.main_idea ?? [] })}
        onSave={async (why) => { await savePassageSetting('passage_mix_topics', v, why); onSaved(); }} />
    </div>
  );
}
function ThresholdSetting({ value, onSaved }: { value: Thresholds; onSaved: () => void }) {
  const [t, setT] = useState<Thresholds>(JSON.parse(JSON.stringify(value)));
  const num = (path: ['prose' | 'poem', string], label: string, step = 1) => (
    <label key={path.join('.')}>{label}<input type="number" step={step} value={(t[path[0]] as Record<string, number>)[path[1]]}
      onChange={(e) => setT({ ...t, [path[0]]: { ...t[path[0]], [path[1]]: Number(e.target.value) } } as Thresholds)} /></label>);
  return (
    <div className="setting-block">
      <h4>Originality thresholds <span className="muted small">(passage_originality; own passage bank; guesses to calibrate in the pilot)</span></h4>
      <div className="row-fields">
        {num(['prose', 'shingle'], 'Word-run size')}{num(['prose', 'near_copy_run'], 'Near-copy: identical words in a row')}{num(['prose', 'near_copy_share'], 'Near-copy: share of runs', 0.01)}
        {num(['prose', 'flag_run'], 'Flagged: identical words in a row')}{num(['prose', 'flag_share'], 'Flagged: share of runs', 0.01)}
        {num(['poem', 'near_copy_lines'], 'Poem near-copy: identical lines in a row')}{num(['poem', 'flag_line_words'], 'Poem flagged: one line of … words')}
      </div>
      <SaveRow problems={thresholdProblems(t)} dirty={JSON.stringify(t) !== JSON.stringify(value)} onSave={async (why) => { await savePassageSetting('passage_originality', t, why); onSaved(); }} />
    </div>
  );
}
