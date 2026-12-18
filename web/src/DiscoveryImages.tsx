// Images phase 1 (Sambit 18 Dec 2026, Route B; design §5–§6, §11): the pictures of one discovery group, reviewed together with
// the group. Shows the current pictures (signed links), the automatic check's state and reason, the picture descriptions
// (editable, explicit Save), Approve / Reject per picture (audited) and Regenerate (a job for the Mac worker, images:worker).
import { Fragment, useCallback, useEffect, useMemo, useState, useRef } from 'react';
import { signedUrl } from './imageApi';
import { approveImage, cancelJob, imagePanel, queueJob, rejectImage, restoreImage, saveMedia, type ImageMethod, type ImagePanel, type MediaEdit, type PanelCheck, type PanelImage, type PanelJob } from './discoveryImagesApi';
import { estimateImages, IMAGE_MODELS, usd } from '../../shared/image-cost.ts';
import { drawnBy } from './discoveryLogic';

type Q = { stem: string; options?: Record<string, string>; needs_picture?: boolean; picture_description?: string | null };
const STATUS_LABEL: Record<string, string> = {
  needs_image: 'Picture needed', generating: 'Drawing…', to_check: 'To check', auto_checked: 'Auto-checked — your review', image_failed: 'Check failed — your review',
  has_image: 'Pictures approved',
};
const CHECK_LABEL: Record<string, string> = { generated: 'not checked', auto_checked: 'auto-checked', failed: 'check failed', approved: 'approved', rejected: 'rejected' };
const METHOD_LABEL: Record<ImageMethod, string> = { auto: 'Auto', code: 'Code', gemini: 'Gemini' };
const slotName = (slot: string, key: string | null) => (slot === 'question' ? 'Question picture' : `Option ${key}`);
const ago = (t: string) => { const s = Math.round((Date.now() - new Date(t).getTime()) / 1000); return s < 90 ? `${s}s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : new Date(t).toLocaleString(); };

type Draft = { q: string; qAlt: string; opts: Record<string, { d: string; a: string }> };
function draftOf(p: ImagePanel | null, q: Q): Draft {
  const m = p?.media ?? [];
  const qm = m.find((x) => x.slot === 'question');
  const opts: Draft['opts'] = {};
  for (const k of Object.keys(q.options ?? {}).sort()) {
    const om = m.find((x) => x.slot === 'option' && x.option_key === k);
    opts[k] = { d: om?.description ?? '', a: om?.alt_text ?? '' };
  }
  return { q: qm?.description ?? (q.picture_description ?? ''), qAlt: qm?.alt_text ?? '', opts };
}
function editOf(d: Draft, p: ImagePanel | null): MediaEdit {
  const had = new Set((p?.media ?? []).filter((x) => x.slot === 'option').map((x) => x.option_key));
  return {
    question: d.q.trim() ? { description: d.q.trim(), alt_text: d.qAlt.trim() || null } : null,
    options: Object.entries(d.opts).filter(([, v]) => v.d.trim()).map(([key, v]) => ({ key, description: v.d.trim(), alt_text: v.a.trim() || null })),
    remove: Object.entries(d.opts).filter(([k, v]) => !v.d.trim() && had.has(k)).map(([k]) => k),
  };
}
const same = (a: Draft, b: Draft) => JSON.stringify(a) === JSON.stringify(b);

/** status / onStatusChange: the group's image_status as the card knows it; when the panel reads a different one (a picture
 *  approved or rejected, a job finished) the card reloads the group, so its Accept block (Sambit 18 Dec 2026) follows at once. */
export function DiscoveryImages({ groupPk, q, rejected, status, onStatusChange }: { groupPk: number; q: Q; rejected: boolean;
  status?: string | null; onStatusChange?: () => void }) {
  const [p, setP] = useState<ImagePanel | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft>(() => draftOf(null, q));
  const [saved, setSaved] = useState<Draft>(() => draftOf(null, q));
  const [editing, setEditing] = useState(false);
  const [regen, setRegen] = useState(false);
  const [history, setHistory] = useState(false);

  const load = useCallback(async () => {
    try { const x = await imagePanel(groupPk); setP(x); const d = draftOf(x, q); setSaved(d); if (!editing) setDraft(d); setErr(null); }
    catch (e) { setErr((e as Error).message); }
  }, [groupPk, q, editing]);
  useEffect(() => { void load(); }, [load]);
  const open = p?.jobs.find((j) => j.status === 'queued' || j.status === 'running') ?? null;
  const told = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const now = p ? p.image_status ?? null : undefined;
    if (now === undefined || !onStatusChange || now === (status ?? null) || told.current === now) return;
    told.current = now; onStatusChange();
  }, [p, status, onStatusChange]);
  // while a job is open: refresh every 5 s (the worker writes the result)
  useEffect(() => { if (!open) return; const t = setInterval(() => { void load(); }, 5000); return () => clearInterval(t); }, [open, load]);

  const act = async (fn: () => Promise<unknown>) => { setBusy(true); setErr(null); try { await fn(); await load(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  const current = (p?.images ?? []).filter((i) => i.state === 'current').sort((a, b) => (a.slot === b.slot ? String(a.option_key).localeCompare(String(b.option_key)) : a.slot === 'question' ? -1 : 1));
  const previous = (p?.images ?? []).filter((i) => i.state === 'previous');
  const lastCheck = p?.checks[0] ?? null;
  const lastJob = p?.jobs[0] ?? null;
  const dirty = !same(draft, saved);

  if (!q.needs_picture && !p?.media.length && !p?.images.length) return null;
  return (
    <div className="disc-images">
      <div className="disc-images-head">
        <strong>Pictures</strong>
        {p?.image_status && <span className={`tag img-st img-${p.image_status}`}>{STATUS_LABEL[p.image_status] ?? p.image_status}</span>}
        {!p?.image_status && <span className="tag">no picture yet</span>}
        <span className="spacer" />
        {!rejected && <button className="small" disabled={busy || !!open} onClick={() => setRegen(true)}>{current.length ? 'Regenerate…' : 'Generate…'}</button>}
      </div>
      <JobLine job={open ?? lastJob} worker={p?.worker ?? null} busy={busy} onCancel={(j) => act(() => cancelJob(j.job_id))} />
      {current.length > 0 && <div className="disc-pics">{current.map((im) => (
        <PictureTile key={im.image_id} im={im} desc={im.description} busy={busy || !!open}
          onApprove={() => act(() => approveImage(im.image_id))} onReject={(note) => act(() => rejectImage(im.image_id, note))} />))}</div>}
      {lastCheck && <CheckLine c={lastCheck} />}
      <div className="disc-img-desc">
        <div className="small muted">Descriptions (what the image model draws; text appears in a picture only where quoted, never option letters)
          {!editing && !rejected && <> · <button className="link small" onClick={() => setEditing(true)}>Edit</button></>}</div>
        {!editing && <dl className="kv small">
          <dt>Question</dt><dd>{saved.q || <span className="muted">none</span>}{saved.qAlt && <div className="muted">Alt: {saved.qAlt}</div>}</dd>
          {Object.entries(saved.opts).filter(([, v]) => v.d).map(([k, v]) => <Fragment key={k}><dt>Option {k}</dt><dd>{v.d}{v.a && <div className="muted">Alt: {v.a}</div>}</dd></Fragment>)}
        </dl>}
        {editing && <DescEditor q={q} d={draft} onChange={setDraft} />}
        {editing && <div className="row-actions">
          <button className="primary small" disabled={busy || !dirty || !draft.q.trim() && !Object.values(draft.opts).some((v) => v.d.trim())}
            onClick={() => act(async () => { await saveMedia(groupPk, editOf(draft, p)); setEditing(false); })}>Save</button>
          <button className="small" disabled={busy} onClick={() => { setDraft(saved); setEditing(false); }}>Cancel</button>
          {dirty && <span className="small muted">Not saved</span>}
        </div>}
      </div>
      {previous.length > 0 && <>
        <button className="link small" aria-expanded={history} onClick={() => setHistory(!history)}>{history ? '▾' : '▸'} Earlier pictures ({previous.length})</button>
        {history && <div className="disc-pics small-pics">{previous.map((im) => <PictureTile key={im.image_id} im={im} desc={im.description} busy={busy || !!open} readonly
          onRestore={rejected || im.check_state === 'rejected' ? undefined : () => act(() => restoreImage(im.image_id))} />)}</div>}
      </>}
      {err && <p className="error small">{err}</p>}
      {regen && p && <RegenDialog q={q} p={p} start={draft} hasCurrent={current.length > 0} onClose={() => setRegen(false)}
        onQueue={async (o) => { await queueJob(groupPk, o); setRegen(false); setEditing(false); await load(); }} />}
    </div>
  );
}

function JobLine({ job, worker, busy, onCancel }: { job: PanelJob | null; worker: ImagePanel['worker']; busy: boolean; onCancel: (j: PanelJob) => void }) {
  if (!job) return null;
  const scope = job.scope === 'all' ? 'all pictures' : job.scope === 'question' ? 'question picture' : `option${(job.option_keys ?? []).length > 1 ? 's' : ''} ${(job.option_keys ?? []).join(', ')}`;
  const who = job.origin === 'batch' ? 'batch run' : 'Regenerate';
  if (job.status === 'queued') return (
    <p className="small disc-job queued">Queued ({scope}, {who}, est. {job.estimate_usd != null ? usd(Number(job.estimate_usd)) : '—'}) ·{' '}
      {worker?.alive ? <span>the Mac worker picks it up shortly</span> : <strong className="warn">Waiting for the Mac worker</strong>}
      {!worker?.alive && <span className="muted"> (start it on the Mac: <code>npm run images:worker</code>{worker ? `; last seen ${ago(worker.heartbeat_at)}` : ''})</span>}
      {' '}<button className="link small" disabled={busy} onClick={() => onCancel(job)}>Cancel</button></p>);
  if (job.status === 'running') return <p className="small disc-job running">Drawing {scope} on the Mac ({job.lease_by ?? 'worker'}), started {job.started_at ? ago(job.started_at) : '—'}…</p>;
  const cost = job.cost_usd != null ? ` · ${usd(Number(job.cost_usd))}` : '';
  const how = job.method ? `, ${METHOD_LABEL[job.method]}` : '';
  if (job.status === 'done') return <p className="small muted disc-job">Last job: {scope} ({who}{how}), {job.attempts === 2 ? 'redrawn once, ' : ''}{job.kept ? 'same spec, picture kept, ' : ''}passed the check{cost} · {job.finished_at ? ago(job.finished_at) : ''}</p>;
  if (job.status === 'failed') return <p className="small disc-job failed">Last job: {scope} ({who}) <strong>{job.result === 'failed' ? 'failed the check twice' : 'failed'}</strong>: {job.reason}{cost}</p>;
  return <p className="small muted disc-job">Last job: {scope} cancelled{job.reason ? ` (${job.reason})` : ''}</p>;
}

function CheckLine({ c }: { c: PanelCheck }) {
  return (
    <div className={`small disc-check ${c.verdict}`}>
      <strong>Automatic check (attempt {c.attempt_no}):</strong> {c.verdict === 'pass' ? 'passed' : 'failed'}
      {c.picked && <> · the checker picked <span className="mono">{c.picked}</span>, the key is <span className="mono">{c.key}</span></>}
      {c.reason && <> · {c.reason}</>}
      {c.issues.length > 0 && <ul className="plain">{c.issues.map((x, i) => <li key={i}>⚑ {x.code} · {x.where}: {x.detail}</li>)}</ul>}
    </div>
  );
}

function PictureTile({ im, desc, busy, readonly, onApprove, onReject, onRestore }: { im: PanelImage; desc: string | null; busy: boolean; readonly?: boolean;
  onApprove?: () => void; onReject?: (note: string) => void; onRestore?: () => void }) {
  const [src, setSrc] = useState<string | null>(null);
  const [rej, setRej] = useState(false);
  const [note, setNote] = useState('');
  useEffect(() => { signedUrl(im.image_path).then(setSrc).catch(() => setSrc(null)); }, [im.image_path]);
  return (
    <figure className={`disc-pic-tile ${im.slot} cs-${im.check_state}`}>
      <figcaption className="small"><strong>{slotName(im.slot, im.option_key)}</strong>
        <span className={`tag cs cs-${im.check_state}`}>{CHECK_LABEL[im.check_state] ?? im.check_state}</span>
        {im.attempt_no === 2 && <span className="tag">redrawn</span>}</figcaption>
      {src ? <img src={src} alt={desc ?? slotName(im.slot, im.option_key)} width={im.width ?? undefined} height={im.height ?? undefined} />
        : <div className="disc-pic-missing small muted">picture not reachable</div>}
      <div className="small"><span className={`tag method-${im.method ?? 'gemini'}`} title={im.classification_reason ?? undefined}>{drawnBy(im)}</span></div>
      <div className="small muted">{im.model} · {im.width}×{im.height}{im.cost_usd != null ? ` · ${usd(Number(im.cost_usd))}` : ''}</div>
      {im.method === 'code' && im.spec && <details className="small"><summary>Spec</summary><pre className="mono small">{JSON.stringify(im.spec, null, 1)}</pre></details>}
      {im.note && <div className="small">Note: {im.note}</div>}
      {onRestore && <div className="row-actions"><button className="small" disabled={busy} title="Make this the current picture of its slot; the current one moves to the history (logged)." onClick={onRestore}>Restore</button></div>}
      {!readonly && !rej && <div className="row-actions">
        <button className="small primary" disabled={busy || im.check_state === 'approved'} onClick={onApprove}>{im.check_state === 'approved' ? 'Approved' : 'Approve'}</button>
        <button className="small" disabled={busy} onClick={() => setRej(true)}>Reject…</button>
      </div>}
      {rej && <div className="disc-pic-reject">
        <textarea rows={2} placeholder="Why is the picture rejected? (required)" value={note} onChange={(e) => setNote(e.target.value)} />
        <div className="row-actions">
          <button className="small danger" disabled={busy || !note.trim()} onClick={() => { onReject?.(note); setRej(false); setNote(''); }}>Reject picture</button>
          <button className="small" onClick={() => setRej(false)}>Cancel</button>
        </div>
      </div>}
    </figure>
  );
}

function DescEditor({ q, d, onChange, only }: { q: Q; d: Draft; onChange: (d: Draft) => void; only?: { question: boolean; options: string[] } }) {
  const showQ = !only || only.question;
  const keys = Object.keys(d.opts).filter((k) => !only || only.options.includes(k));
  return (
    <div className="disc-desc-edit">
      {showQ && <label className="small">Question picture
        <textarea rows={3} value={d.q} onChange={(e) => onChange({ ...d, q: e.target.value })} placeholder="What the question picture shows (counts, parts, positions)" />
        <input value={d.qAlt} onChange={(e) => onChange({ ...d, qAlt: e.target.value })} placeholder="Alt text (read aloud; optional)" />
      </label>}
      {keys.map((k) => <label key={k} className="small">Option {k} <span className="muted">· {q.options?.[k]}</span>
        <textarea rows={2} value={d.opts[k]!.d} onChange={(e) => onChange({ ...d, opts: { ...d.opts, [k]: { ...d.opts[k]!, d: e.target.value } } })}
          placeholder="Empty = this option has no picture" />
        {d.opts[k]!.d.trim() && <input value={d.opts[k]!.a} onChange={(e) => onChange({ ...d, opts: { ...d.opts, [k]: { ...d.opts[k]!, a: e.target.value } } })} placeholder="Alt text (optional)" />}
      </label>)}
    </div>
  );
}

function RegenDialog({ q, p, start, hasCurrent, onClose, onQueue }: { q: Q; p: ImagePanel; start: Draft; hasCurrent: boolean; onClose: () => void;
  onQueue: (o: Parameters<typeof queueJob>[1]) => Promise<void> }) {
  const [scope, setScope] = useState<'all' | 'question' | 'options'>('all');
  const [keys, setKeys] = useState<string[]>([]);
  const [d, setD] = useState<Draft>(start);
  const [pro, setPro] = useState(false);
  const [method, setMethod] = useState<ImageMethod>('auto');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const optKeys = Object.keys(d.opts);
  const n = useMemo(() => {
    if (scope === 'question') return d.q.trim() ? 1 : 0;
    if (scope === 'options') return keys.filter((k) => d.opts[k]?.d.trim()).length;
    return (d.q.trim() ? 1 : 0) + optKeys.filter((k) => d.opts[k]!.d.trim()).length;
  }, [scope, keys, d, optKeys]);
  const est = estimateImages(n, pro ? IMAGE_MODELS.pro : IMAGE_MODELS.cheap, method);
  const ok = n > 0 && (scope !== 'options' || keys.length > 0) && (scope !== 'question' || !!d.q.trim());
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" role="dialog" aria-label="Regenerate pictures" onClick={(e) => e.stopPropagation()}>
        <h2>{hasCurrent ? 'Regenerate pictures' : 'Generate pictures'}</h2>
        <p className="small muted">The Mac worker draws, checks blind and redraws once if the check fails. Earlier pictures are kept in the history.</p>
        <fieldset className="small disc-scope">
          <label><input type="radio" checked={scope === 'all'} onChange={() => setScope('all')} /> All pictures</label>
          <label><input type="radio" checked={scope === 'question'} onChange={() => setScope('question')} /> Question picture only</label>
          <label><input type="radio" checked={scope === 'options'} onChange={() => setScope('options')} /> Chosen options:</label>
          {optKeys.map((k) => <label key={k} className="disc-optpick"><input type="checkbox" checked={keys.includes(k)} disabled={scope !== 'options'}
            onChange={(e) => setKeys(e.target.checked ? [...keys, k].sort() : keys.filter((x) => x !== k))} /> {k}</label>)}
        </fieldset>
        <DescEditor q={q} d={d} onChange={setD} only={scope === 'all' ? undefined : { question: scope === 'question', options: scope === 'options' ? keys : [] }} />
        <fieldset className="small disc-scope" aria-label="Drawing method">
          <span>Method:</span>
          {(['auto', 'code', 'gemini'] as ImageMethod[]).map((m) => <label key={m}><input type="radio" name="img-method" checked={method === m} onChange={() => setMethod(m)} /> {METHOD_LABEL[m]}</label>)}
          <span className="muted">{method === 'auto' ? 'geometric pictures by code, objects and scenes by Gemini' : method === 'code' ? 'drawn by code from a spec; Gemini only if no template fits' : 'the Gemini image model draws'}</span>
        </fieldset>
        {method !== 'code' && <label className="small disc-inline"><input type="checkbox" checked={pro} onChange={(e) => setPro(e.target.checked)} /> Use the Pro image model ({IMAGE_MODELS.pro})</label>}
        <p className="small"><strong>{n} picture{n === 1 ? '' : 's'}</strong> · estimated {usd(est.usd)} (at most {usd(est.worst_usd)} with the one redraw)
          <span className="muted"> · listed Vertex prices of 18 Dec 2026</span></p>
        {p.worker?.alive ? <p className="small muted">The Mac worker is running.</p> : <p className="small warn">The Mac worker is not running: the job waits until <code>npm run images:worker</code> starts.</p>}
        {err && <p className="error small">{err}</p>}
        <div className="row-actions">
          <button className="primary" disabled={busy || !ok} onClick={async () => {
            setBusy(true); setErr(null);
            try { await onQueue({ scope, option_keys: scope === 'options' ? keys : undefined, image_model: pro && method !== 'code' ? IMAGE_MODELS.pro : null, method, estimate_usd: est.usd, ...editOf(d, p) }); }
            catch (e) { setErr((e as Error).message); setBusy(false); }
          }}>Queue</button>
          <button disabled={busy} onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
