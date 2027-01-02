// Upload display mapping (2 Jan 2027): one .xlsx per subject, all classes; columns Class, Display chapter, Display topic,
// Micro-concept ID (Science: Content row ID); row order = display order. Preview first; Save replaces the subject's whole mapping
// (one transaction, audited). The file stays in the browser; only its rows are sent.
import { useEffect, useState } from 'react';
import { downloadSheet, duplicatesInFile, mapColumns, pickMapSheet, SUBJECT_LABEL, type MapRow, type MapSubject } from '../../shared/display-map.ts';
import { Id } from './Id';
import { downloadCourseXlsx, readCourseXlsx } from './courseExcel';
import { checkMapping, exportMapping, saveMapping, type MapCheck } from './reviewScreenApi';

const SUBJECTS: MapSubject[] = ['math', 'grammar', 'science'];
const STATE_LABEL = { duplicate: 'Same ID twice in a class (blocks saving)', bad: 'Row not readable (blocks saving)', unknown: 'Unknown ID (skipped)', retired: 'Retired or replaced ID (skipped)' } as const;

export function DisplayMappingScreen({ subject }: { subject: MapSubject }) {
  const [current, setCurrent] = useState<Awaited<ReturnType<typeof exportMapping>> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [file, setFile] = useState<{ name: string; rows: MapRow[]; sheet: string; missingColumns: string[] } | null>(null);
  const [check, setCheck] = useState<MapCheck | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [note, setNote] = useState('');
  const [saved, setSaved] = useState<{ upload_id: number; n_rows: number; skipped: unknown[] } | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => { setCurrent(null); exportMapping(subject).then(setCurrent).catch((e) => setErr((e as Error).message)); }, [subject, tick]);
  const reset = () => { setFile(null); setCheck(null); setConfirm(false); setSaved(null); setErr(null); };

  const onFile = async (f: File | undefined) => {
    reset();
    if (!f) return;
    setBusy('Reading the file…');
    try {
      const { sheets } = await readCourseXlsx(f);
      const pick = pickMapSheet(sheets);
      if (!pick) throw new Error('The file has no sheets.');
      setFile({ name: f.name, rows: pick.parsed.rows, sheet: pick.name, missingColumns: pick.parsed.missingColumns });
      if (pick.parsed.missingColumns.length) return;
      setBusy('Checking every ID…');
      setCheck(await checkMapping(subject, pick.parsed.rows));
    } catch (e) { setErr((e as Error).message); } finally { setBusy(null); }
  };
  const save = async () => {
    if (!file) return;
    setBusy('Saving…'); setErr(null);
    try { setSaved(await saveMapping(subject, file.name, file.rows, note)); setConfirm(false); setTick((t) => t + 1); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(null); }
  };
  const download = async (blank: boolean) => {
    const rows = blank ? [] : (current?.rows ?? []);
    const stamp = new Date().toISOString().slice(0, 10);
    await downloadCourseXlsx(`${SUBJECT_LABEL[subject].toLowerCase()}-display-mapping-${blank ? 'template' : stamp}.xlsx`, [downloadSheet(subject, rows)]);
  };
  const localDups = file ? duplicatesInFile(file.rows) : [];

  return (
    <>
      <div className="section-head"><h1>Display mapping</h1></div>
      <p className="muted">One spreadsheet per subject, all classes: <strong>{mapColumns(subject).join(' · ')}</strong>. Row order is the display order. Saving replaces that subject's whole mapping; earlier uploads are kept as history.</p>
      <div className="rv-seg" role="group" aria-label="Subject">
        {SUBJECTS.map((s) => <button key={s} className={s === subject ? 'on' : ''} onClick={() => { reset(); location.hash = `#/display-mapping?s=${s}`; }}>{SUBJECT_LABEL[s]}</button>)}
      </div>
      <div className="dm-current">
        {current === null ? <span className="muted">Loading…</span> : current.upload
          ? <>Current {SUBJECT_LABEL[subject]} mapping: <strong>{current.upload.n_rows}</strong> rows from {current.upload.file_name ?? 'an upload'} · {new Date(current.upload.created_at).toLocaleString()} · {[1, 2, 3, 4, 5, 6].map((c) => `C${c} ${current.rows.filter((r) => r.class === c).length}`).join(' · ')}</>
          : <>No {SUBJECT_LABEL[subject]} mapping yet.</>}
        <span className="dm-downloads">
          <button className="secondary" disabled={!current?.upload} onClick={() => void download(false)}>Download current</button>
          <button className="secondary" onClick={() => void download(true)}>Download blank template</button>
          <a href={`#/review-items?s=${subject}`}>Open Review</a>
        </span>
      </div>
      <label className="dropzone">
        <input type="file" accept=".xlsx" onChange={(e) => void onFile(e.target.files?.[0])} />
        <span>{file ? file.name : `Choose the ${SUBJECT_LABEL[subject]} .xlsx`}</span>
      </label>
      {busy && <p className="muted">{busy}</p>}
      {err && <p className="error">{err}</p>}
      {file?.missingColumns.length ? <p className="error">Sheet "{file.sheet}" is missing column{file.missingColumns.length > 1 ? 's' : ''}: {file.missingColumns.join(', ')}.</p> : null}
      {saved && <p className="ok-text">Saved: upload {saved.upload_id}, {saved.n_rows} rows{saved.skipped.length ? `, ${saved.skipped.length} skipped` : ''}. The Review screen uses it now.</p>}
      {check && !saved && (
        <div className="dm-preview">
          <h2>Preview — {file!.name} <span className="muted small">(sheet "{file!.sheet}")</span></h2>
          <div className="dm-tiles">
            <Tile n={check.n_ready} label="rows ready" tone="ok" />
            <Tile n={check.n_duplicate} label="same ID twice in a class" tone={check.n_duplicate ? 'bad' : undefined} />
            <Tile n={check.n_bad} label="rows not readable" tone={check.n_bad ? 'bad' : undefined} />
            <Tile n={check.n_unknown} label="unknown IDs (skipped)" tone={check.n_unknown ? 'warn' : undefined} />
            <Tile n={check.n_retired} label="retired IDs (skipped)" tone={check.n_retired ? 'warn' : undefined} />
            <Tile n={check.n_missing} label={`items left out (${check.n_missing_questions} questions → Unplaced)`} tone={check.n_missing ? 'warn' : undefined} />
          </div>
          {localDups.length > 0 && <p className="muted small">{localDups.length} duplicate pair{localDups.length > 1 ? 's' : ''} in the file.</p>}
          {!check.can_save && <p className="error">Fix the rows that block saving, then choose the file again.</p>}
          <div className="rv-modal-actions">
            <button disabled={!check.can_save || !!busy} onClick={() => setConfirm(true)}>Save mapping…</button>
            <button className="secondary" onClick={reset}>Cancel</button>
          </div>
          {(['duplicate', 'bad', 'unknown', 'retired'] as const).map((st) => {
            const ps = check.problems.filter((p) => p.state === st);
            if (!ps.length) return null;
            return (
              <details key={st} open={st === 'duplicate' || st === 'bad'}>
                <summary>{STATE_LABEL[st]}: {ps.length}</summary>
                <table className="dm-table"><thead><tr><th>Row</th><th>Class</th><th>Display chapter › topic</th><th>ID</th><th>Why</th></tr></thead>
                  <tbody>{ps.slice(0, 500).map((p) => <tr key={`${p.row}-${p.item}`}><td>{p.row}</td><td>{p.class ?? '—'}</td><td>{p.chapter} › {p.topic}</td><td>{p.item}</td><td>{p.note}</td></tr>)}</tbody></table>
                {ps.length > 500 && <p className="muted small">… and {ps.length - 500} more</p>}
              </details>
            );
          })}
          {check.missing.length > 0 && (
            <details>
              <summary>Items with questions that the file leaves out: {check.n_missing} (they show under Unplaced)</summary>
              <table className="dm-table"><thead><tr><th>Class</th><th>Item</th><th>Questions</th></tr></thead>
                <tbody>{check.missing.slice(0, 1000).map((m) => <tr key={`${m.class}-${m.item}`}><td>{m.class}</td><td>{m.name} <Id>{m.item}</Id></td><td>{m.n}</td></tr>)}</tbody></table>
              {check.missing.length > 1000 && <p className="muted small">… and {check.missing.length - 1000} more</p>}
            </details>
          )}
        </div>
      )}
      {confirm && check && (
        <div className="modal-back" onClick={() => setConfirm(false)}>
          <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <h2>Replace the {SUBJECT_LABEL[subject]} mapping?</h2>
            <p>The whole current mapping ({current?.upload?.n_rows ?? 0} rows) is replaced by <strong>{check.n_ready}</strong> rows from {file!.name}.
              {check.n_unknown + check.n_retired ? ` ${check.n_unknown + check.n_retired} unknown or retired IDs are skipped.` : ''} The old one stays in the history.</p>
            <label>Note (optional)<input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} /></label>
            <div className="rv-modal-actions"><button onClick={() => void save()} disabled={!!busy}>{busy ?? 'Save'}</button><button className="secondary" onClick={() => setConfirm(false)}>Cancel</button></div>
          </div>
        </div>
      )}
    </>
  );
}

function Tile({ n, label, tone }: { n: number; label: string; tone?: 'ok' | 'warn' | 'bad' }) {
  return <div className={`dm-tile${tone ? ` ${tone}` : ''}`}><strong>{n.toLocaleString()}</strong><span>{label}</span></div>;
}
