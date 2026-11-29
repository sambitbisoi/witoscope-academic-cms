// Clean reading view: a folded section with a one-line summary and a Pin that remembers (per user). Used for the
// question pane's sections, "Topic details" and a row's "▸ more". Switching Read / Edit folds everything back to its
// default, except what is pinned.
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { foldOpen, useOpenFoldEvent, usePins, useViewPrefs } from './viewPrefs';

export function PinButton({ pinned, onToggle, what }: { pinned: boolean; onToggle: () => void; what: string }) {
  return (
    <button type="button" className={`pin fold-pin ${pinned ? 'on' : ''}`} aria-pressed={pinned}
      title={pinned ? `Pinned: ${what} stays open (click to unpin)` : `Pin: keep ${what} open`}
      onClick={(e) => { e.stopPropagation(); onToggle(); }}>{pinned ? 'Pinned' : 'Pin'}</button>
  );
}

/** Open state of a fold: pinned, chosen by the reader, or its default; `forceOpen` (e.g. Edit mode) opens it too. */
export function useFold(kind: string, id: string, byDefault = false, forceOpen = false) {
  const pins = usePins(kind);
  const { mode, expand } = useViewPrefs();
  const [chosen, setChosen] = useState<boolean | undefined>(undefined);
  useEffect(() => { setChosen(undefined); }, [mode, expand]);
  const pinned = pins.has(id);
  const open = foldOpen({ pinned, expand, chosen, byDefault: byDefault || forceOpen });
  const toggle = useCallback(() => {
    if (open && pinned) pins.toggle(id); // closing a pinned fold unpins it
    setChosen(!open);
  }, [open, pinned, pins, id]);
  const show = useCallback(() => setChosen(true), []);
  useOpenFoldEvent(`${kind}:${id}`, show);
  return { open, pinned, toggle, pin: () => pins.toggle(id), show };
}

export function Fold({ kind = 'detail', id, title, summary, byDefault, forceOpen, tone, children, className }: {
  kind?: string; id: string; title: ReactNode; /** shown on the header line, open or closed */ summary?: ReactNode;
  byDefault?: boolean; forceOpen?: boolean; tone?: 'warn' | 'attn'; children: ReactNode; className?: string;
}) {
  const f = useFold(kind, id, byDefault, forceOpen);
  return (
    <div className={`fold ${f.open ? 'open' : 'closed'} ${tone ? `tone-${tone}` : ''} ${className ?? ''}`} data-fold={`${kind}:${id}`}>
      <div className="fold-head" role="button" tabIndex={0} aria-expanded={f.open} onClick={f.toggle}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); f.toggle(); } }}>
        <span className="caret" aria-hidden>{f.open ? '▾' : '▸'}</span>
        <span className="fold-title">{title}</span>
        {summary !== undefined && summary !== null && summary !== '' && <span className="fold-sum">{summary}</span>}
        <PinButton pinned={f.pinned} onToggle={f.pin} what="this section" />
      </div>
      {f.open && <div className="fold-body">{children}</div>}
    </div>
  );
}
