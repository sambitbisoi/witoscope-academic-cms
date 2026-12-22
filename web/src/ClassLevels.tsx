// Class levels tab (build phase 1, Sambit 22 Dec 2026): every Math micro-concept × class 1–6, Core / Non-core / not associated.
// Calculated from the book questions (NCERT / DAV, by book class) that link each micro-concept; Sambit can set any cell by hand.
// A cell saves AT ONCE when a value is picked (agreed exception to the explicit-Save rule) and every change is audited.
import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { MicroTabs } from './Discovery';
import { TYPE_LABEL } from './microLogic';
import { lastRecalc, levelRow, levelRows, linkedQuestions, setLevel, type LinkedQuestion } from './classLevelApi';
import { CHOICES, CLASSES, SYMBOL, VALUE_LABEL, applyCell, calc, cellTitle, classTotals, differsAt, filterChoices, filterLevels, isManual, levelHash, pageOf, value,
  type LevelRoute, type LevelRow, type LevelValue } from './classLevelLogic';

const go = (r: Partial<LevelRoute>) => { location.hash = levelHash(r); };

export function ClassLevelsScreen({ route }: { route: LevelRoute }) {
  const [rows, setRows] = useState<LevelRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ key: string; cls: number } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [recalc, setRecalc] = useState<string | null>(null);
  useEffect(() => {
    levelRows().then(setRows).catch((e) => setError(e.message));
    lastRecalc().then((r) => setRecalc(r?.recalc_at ?? null)).catch(() => {});
  }, []);
  const set = (p: Partial<LevelRoute>) => go({ ...route, page: 1, ...p });
  useEffect(() => { setEditing(null); }, [route]);
  const list = useMemo(() => filterLevels(rows ?? [], route), [rows, route]);
  const choices = useMemo(() => filterChoices(rows ?? [], route), [rows, route]);
  const totals = useMemo(() => classTotals(list), [list]);

  const save = async (r: LevelRow, cls: number, pick: LevelValue | 'auto') => {
    setEditing(null); setMsg(null);
    const manual = pick === 'auto' ? null : pick;
    try {
      await setLevel(r.key, cls, manual);
      setRows((rs) => rs?.map((x) => (x.key === r.key ? applyCell(x, cls, manual) : x)) ?? rs);
      const fresh = await levelRow(r.key).catch(() => null);  // the server's row (best effort)
      if (fresh) setRows((rs) => rs?.map((x) => (x.key === r.key ? fresh : x)) ?? rs);
      setMsg(`Saved: ${r.name ?? r.key}, class ${cls} → ${manual ? VALUE_LABEL[manual] : `Auto (${VALUE_LABEL[calc(r, cls)]})`}`);
    } catch (e) { setMsg(`Not saved: ${(e as Error).message}`); }
  };

  if (error) return <div className="micro"><MicroTabs on="levels" /><p className="error">Couldn't load the class levels: {error}</p></div>;
  if (!rows) return <div className="micro"><MicroTabs on="levels" /><p className="muted">Loading…</p></div>;
  const pg = pageOf(list, route.page);
  return (
    <div className="micro levels">
      <MicroTabs on="levels" />
      <div className="topic-head"><h1>Class levels</h1>
        <div className="muted small">For each Math micro-concept and class: <strong>Core</strong> when an NCERT or DAV question of that book class uses it as primary or as a high / medium secondary;
          <strong> Non-core</strong> when it is linked there only at low, or the class is among its concept's classes; otherwise not associated. Pending Discovery groups count as approved here.
          Click a cell to set it by hand; it saves at once and is logged. "Auto" goes back to the calculated value.</div></div>
      <div className="filters small">
        <label>Strand <select aria-label="Strand" value={route.strand} onChange={(e) => set({ strand: e.target.value, chapter: '', concept: '' })}><option value="">All</option>
          {choices.strands.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select></label>
        <label>Chapter <select aria-label="Chapter" value={route.chapter} onChange={(e) => set({ chapter: e.target.value, concept: '' })}><option value="">All</option>
          {choices.chapters.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select></label>
        <label>Concept <select aria-label="Concept" value={route.concept} onChange={(e) => set({ concept: e.target.value })}><option value="">All</option>
          {choices.concepts.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select></label>
        <label>Class <select aria-label="Class" value={route.cls} onChange={(e) => set({ cls: e.target.value })}><option value="">Any</option>
          {CLASSES.map((c) => <option key={c} value={c}>{c}</option>)}</select></label>
        <label>Value <select aria-label="Value" value={route.val} onChange={(e) => set({ val: e.target.value as LevelRoute['val'] })}><option value="">Any</option>
          {(['core', 'noncore', 'none'] as const).map((v) => <option key={v} value={v}>{VALUE_LABEL[v]}</option>)}</select></label>
        <label className="check"><input type="checkbox" checked={route.manual} onChange={(e) => set({ manual: e.target.checked })} /> Set by hand</label>
        <label className="check"><input type="checkbox" checked={route.differs} onChange={(e) => set({ differs: e.target.checked })} /> Differs from calculated</label>
        <label className="check"><input type="checkbox" checked={route.dup} onChange={(e) => set({ dup: e.target.checked })} /> Possible duplicate</label>
        <SearchBox value={route.q} onSearch={(q) => set({ q })} />
      </div>
      <div className="lv-summary small">
        <span><strong>{list.length.toLocaleString()}</strong> micro-concept{list.length === 1 ? '' : 's'}</span>
        <span className="lv-legend"><span className="lv-cell core">✓</span> Core <span className="lv-cell noncore">●</span> Non-core <span className="lv-cell none">–</span> Not associated <span className="lv-cell core manual">✓</span> set by hand <span className="lv-cell core manual differs">✓</span> differs from calculated</span>
        <span className="muted">Core per class: {totals.map((t) => `${t.cls}: ${t.core}`).join(' · ')}</span>
      </div>
      {msg && <p className="small map-msg" role="status">{msg}</p>}
      <table className="list small lv-table">
        <thead><tr><th>Micro-concept</th><th>Concept</th>{CLASSES.map((c) => <th key={c} className="lv-c">C{c}</th>)}<th className="num">DAV</th><th className="num">NCERT</th><th>Questions</th></tr></thead>
        <tbody>{pg.items.map((r) => (
          <Fragment key={r.key}>
            <tr>
              <td className="lv-name"><span>{r.name ?? '(no name)'}</span>
                {r.type && <span className="tag type">{TYPE_LABEL[r.type] ?? r.type}</span>}
                {r.kind === 'group' && <span className="tag pending" title="A pending Discovery group, counted as approved here">pending</span>}
                {r.possible_duplicate && <span className="tag mismatch" title={`Discovery named it a duplicate of ${r.dup_of.map((d) => `${d.concept_id}/${d.group_id}`).join(', ')}`}>possible duplicate</span>}
                <span className="muted mono lv-id"> {r.key}</span></td>
              <td title={r.concept_id}>{r.concept_name ?? r.concept_id}</td>
              {CLASSES.map((c) => {
                const v = value(r, c);
                const open = editing?.key === r.key && editing.cls === c;
                return <td key={c} className="lv-c">
                  <button className={`lv-cell ${v}${isManual(r, c) ? ' manual' : ''}${differsAt(r, c) ? ' differs' : ''}`} title={cellTitle(r, c)}
                    aria-label={cellTitle(r, c)} aria-haspopup="menu" aria-expanded={open} onClick={() => setEditing(open ? null : { key: r.key, cls: c })}>{SYMBOL[v]}</button>
                  {open && <div className="lv-menu" role="menu" aria-label={`Class ${c} level of ${r.name ?? r.key}`}
                      onKeyDown={(e) => { if (e.key === 'Escape') setEditing(null); }}>
                    {CHOICES.map(([k, label], i) => {
                      const now = k === 'auto' ? !isManual(r, c) : isManual(r, c) && v === k;
                      return <button key={k} role="menuitem" autoFocus={i === 0} className={`${k}${now ? ' now' : ''}`} onClick={() => void save(r, c, k)}>
                        {k !== 'auto' && <span className={`lv-cell ${k}`}>{SYMBOL[k]}</span>}{label}
                        {k === 'auto' && <span className="muted"> ({VALUE_LABEL[calc(r, c)]})</span>}</button>;
                    })}
                    <button className="link" onClick={() => setEditing(null)}>Cancel</button>
                  </div>}
                </td>;
              })}
              <td className="num">{r.n_dav || ''}</td><td className="num">{r.n_ncert || ''}</td>
              <td>{r.n_dav + r.n_ncert > 0 || Object.values(r.counts ?? {}).some((n) => n.low)
                ? <button className="link" aria-expanded={route.open === r.key} onClick={() => go({ ...route, open: route.open === r.key ? null : r.key })}>{route.open === r.key ? 'Hide' : 'Show'}</button>
                : <span className="muted">none</span>}</td>
            </tr>
            {route.open === r.key && <tr className="lv-open"><td colSpan={11}><Linked keyId={r.key} /></td></tr>}
          </Fragment>))}</tbody>
      </table>
      {list.length === 0 && <p className="muted small">No micro-concept matches.</p>}
      <div className="lv-pager small">
        <button className="secondary" disabled={pg.page <= 1} onClick={() => go({ ...route, page: pg.page - 1 })}>‹ Previous</button>
        <span>{pg.from.toLocaleString()}–{pg.to.toLocaleString()} of {list.length.toLocaleString()} · page {pg.page} of {pg.pages}</span>
        <button className="secondary" disabled={pg.page >= pg.pages} onClick={() => go({ ...route, page: pg.page + 1 })}>Next ›</button>
        {recalc && <span className="muted"> · calculated {new Date(recalc).toLocaleString()}</span>}
      </div>
    </div>
  );
}

function Linked({ keyId }: { keyId: string }) {
  const [rows, setRows] = useState<LinkedQuestion[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { linkedQuestions(keyId).then(setRows).catch((e) => setErr(e.message)); }, [keyId]);
  if (err) return <p className="error small">Couldn't load the questions: {err}</p>;
  if (!rows) return <p className="muted small">Loading…</p>;
  if (!rows.length) return <p className="muted small">No NCERT or DAV question links it.</p>;
  return <div className="lv-linked">{CLASSES.filter((c) => rows.some((x) => x.class === c)).map((c) => {
    const at = rows.filter((x) => x.class === c);
    const ids = (strong: boolean) => [...new Map(at.filter((x) => x.strong === strong).map((x) => [x.question_id, x])).values()];
    return <div key={c}><strong>Class {c}</strong>
      {(['dav', 'ncert'] as const).map((o) => { const s = ids(true).filter((x) => x.origin === o); return s.length ? <span key={o}> · {o.toUpperCase()} {s.length}: {s.map((x) => <a key={x.question_id} className="mono" href={`#/question/${x.question_id}`} title={`${x.role}${x.role === 'secondary' ? ` (${x.association})` : ''} · ${x.source}`}>{x.question_id}</a>).reduce<ReactNode[]>((a, el, i) => (i ? [...a, ', ', el] : [el]), [])}</span> : null; })}
      {ids(false).length > 0 && <span className="muted"> · only at low: {ids(false).map((x) => <a key={x.question_id} className="mono" href={`#/question/${x.question_id}`}>{x.question_id}</a>).reduce<ReactNode[]>((a, el, i) => (i ? [...a, ', ', el] : [el]), [])}</span>}
    </div>;
  })}</div>;
}

function SearchBox({ value: v0, onSearch }: { value: string; onSearch: (q: string) => void }) {
  const [v, setV] = useState(v0);
  useEffect(() => setV(v0), [v0]);
  return <form className="inline" onSubmit={(e) => { e.preventDefault(); onSearch(v.trim()); }}>
    <input type="search" aria-label="Search name or ID" placeholder="Name or ID" value={v} onChange={(e) => setV(e.target.value)} /> <button className="secondary">Search</button></form>;
}
