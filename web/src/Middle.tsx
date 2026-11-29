// Clean reading view §3 (Sambit, 29 Nov 2026): the middle pane's building blocks, shared by Math, Science and English.
//   TopicHead     title + ID + class chips (+ Math's one-line count); "Topic details" fold (opens in Edit mode); the
//                 Edit-mode toolbar strip with the topic-level actions
//   FiltersBar    one "Filters (n)" button opens the subject's filter set; active filters show as removable chips + Clear
//   CRow          a compact row: key facts · ▸ more · Pin · question count; click → opens in place (its questions)
//   ProposedDot   the small amber dot a proposal keeps in Read mode (click opens the item, where it is decided)
import { useState, type ReactNode } from 'react';
import { Fold, PinButton, useFold } from './Fold';
import { useViewPrefs } from './viewPrefs';
import type { Chip } from './viewLogic';

export function TopicHead({ title, line, details, detailsBody, toolbar }: {
  title: ReactNode; /** Math: Simple · Medium · Complex · ⚠ gaps (one line) */ line?: ReactNode;
  /** one-line summary of the Topic details fold */ details: ReactNode; detailsBody: ReactNode; /** Edit mode only */ toolbar?: ReactNode;
}) {
  const { edit } = useViewPrefs();
  return (
    <div className="topic-head compact">
      <h1>{title}</h1>
      {line && <div className="muted small topic-line">{line}</div>}
      {edit && toolbar && <div className="edit-strip small" aria-label="Topic actions (Edit mode)"><span className="edit-strip-label">Edit mode</span>{toolbar}</div>}
      <Fold kind="topic" id="details" title="Topic details" summary={details} forceOpen={edit} className="topic-details">{detailsBody}</Fold>
    </div>
  );
}

export function FiltersBar({ chips, onClear, children, right, label = 'Filters' }: {
  chips: Chip[]; onClear: () => void; /** the subject's filter set (today's selects) */ children: ReactNode; /** always visible (counts, Expand all…) */ right?: ReactNode; label?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="filters-bar">
      <div className="filters-line">
        <button type="button" className={`secondary filters-btn ${chips.length ? 'active' : ''}`} aria-expanded={open} onClick={() => setOpen(!open)}>
          {label}{chips.length ? ` · ${chips.length}` : ''} {open ? '▴' : '▾'}</button>
        {chips.length > 0 && <span className="chips" aria-label="Active filters"><span className="muted small">Active:</span>
          {chips.map((c) => <span key={c.key} className="chip">{c.label}<button type="button" className="chip-x" aria-label={`Remove ${c.label}`} title="Remove" onClick={c.clear}>×</button></span>)}
          <button type="button" className="link small" onClick={onClear}>Clear</button></span>}
        <span className="spacer" />
        {right}
      </div>
      {open && <div className="filters filters-panel">{children}</div>}
    </div>
  );
}

export function ProposedDot({ title = 'Proposed: not approved yet (decide in Edit mode or Review)', onOpen }: { title?: string; onOpen?: () => void }) {
  return onOpen
    ? <button type="button" className="pdot-btn" title={`${title} · click to open it`} aria-label={title} onClick={(e) => { e.stopPropagation(); onOpen(); }}><span className="amber-dot" aria-hidden /></button>
    : <span className="amber-dot" title={title} aria-label={title} role="img" />;
}

/** A compact row. `open` (its questions, in place) and `more` (every remaining attribute) are independent. */
export function CRow({ id, kind = 'row', open, onToggle, title, facts, sub, count, more, actions, children, className, selected }: {
  id: string; kind?: string; open: boolean; onToggle: () => void; title: ReactNode; /** key facts after the title */ facts?: ReactNode;
  /** a second line (English: the rule; Science: the content) */ sub?: ReactNode; count: ReactNode; more: ReactNode;
  /** Edit mode only: the row's own actions */ actions?: ReactNode; children?: ReactNode; className?: string; selected?: boolean;
}) {
  const { edit } = useViewPrefs();
  const f = useFold(kind, id);
  return (
    <div className={`crow ${open ? 'open' : 'closed'} ${selected ? 'sel' : ''} ${className ?? ''}`}>
      <div className="crow-head" role="button" tabIndex={0} aria-expanded={open} onClick={onToggle}
        onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); onToggle(); } }}>
        <span className="caret" aria-hidden>{open ? '▾' : '▸'}</span>
        <span className="crow-main">
          <span className="crow-line"><span className="crow-title">{title}</span>{facts && <span className="crow-facts"><span className="crow-sep" aria-hidden>|</span>{facts}</span>}</span>
          {sub && <span className="crow-sub">{sub}</span>}
        </span>
        <span className="crow-right" onClick={(e) => e.stopPropagation()}>
          <button type="button" className={`link small more-btn ${f.open ? 'on' : ''}`} aria-expanded={f.open} onClick={f.toggle}>{f.open ? '▾ less' : '▸ more'}</button>
          <PinButton pinned={f.pinned} onToggle={f.pin} what="this row's details" />
          <span className="crow-count" onClick={onToggle}>{count}</span>
        </span>
      </div>
      {edit && actions && <div className="crow-actions small">{actions}</div>}
      {f.open && <div className="crow-more small">{more}</div>}
      {open && <div className="crow-kids">{children}</div>}
    </div>
  );
}
