// Review screen (Sambit's brief, 2 Jan 2027): Class · Subject · All classes · search. Left: display chapter › display topic ›
// micro-concept (Science: content row) with question counts, then Unplaced. Right: the questions whose PRIMARY is the selected
// item, one light query per item, drawn as you scroll, pictures loaded when seen. Approve / Reject act on the micro-concept only.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { buildTree, type TreeChapter } from '../../shared/display-map.ts';
import { approveForecast, bookLabel, groupFamilies, isBookQuestion, levelBadge, STATUS_TEXT, type Card, type Subject, type Unit } from '../../shared/review.ts';
import { Id } from './Id';
import { signedUrl } from './imageApi';
import { approveItem, itemInfo, itemQuestions, questionInfo, rejectItem, reviewSearch, reviewTree, type ApproveItemResult, type ItemInfo,
  type QuestionInfo, type SearchResult, type Tree, type TreeRow, type UnplacedItem } from './reviewScreenApi';
import { attrLabel, attrValue, hiddenFor } from './reviewLabels';

type R = { s: Subject; c: number; i: string | null; q: string | null; all: boolean };
const SUBJECTS: { id: Subject; label: string }[] = [{ id: 'math', label: 'Math' }, { id: 'grammar', label: 'English' }, { id: 'science', label: 'Science' }];
const NONE = '~none';
const PAGE = 15;

export const reviewHash = (r: R) => {
  const p = new URLSearchParams({ s: r.s, c: String(r.c) });
  if (r.i) p.set('i', r.i);
  if (r.q) p.set('q', r.q);
  if (r.all) p.set('all', '1');
  return `#/review-items?${p.toString()}`;
};
const go = (r: R) => { location.hash = reviewHash(r); };

export function ReviewScreen({ route }: { route: R }) {
  const [tree, setTree] = useState<Tree | null>(null);
  const [treeErr, setTreeErr] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [loadMs, setLoadMs] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    setTree(null); setTreeErr(null);
    const t = performance.now();
    reviewTree(route.s, route.c).then((x) => { if (live) { setTree(x); setLoadMs(Math.round(performance.now() - t)); } }).catch((e) => live && setTreeErr((e as Error).message));
    return () => { live = false; };
  }, [route.s, route.c, tick]);
  const chapters = useMemo(() => (tree ? buildTree(tree.rows) : []), [tree]);
  const selectedRow = tree?.rows.find((r) => r.item_id === route.i) ?? null;
  const selectedUnplaced = tree?.unplaced.items.find((u) => u.item_id === route.i) ?? null;

  return (
    <main className="wide rv-main">
      <div className="rv-bar">
        <h1>Review</h1>
        <div className="rv-seg" role="group" aria-label="Class">
          {[1, 2, 3, 4, 5, 6].map((c) => <button key={c} className={c === route.c ? 'on' : ''} onClick={() => go({ ...route, c, i: null, q: null })}>Class {c}</button>)}
        </div>
        <div className="rv-seg" role="group" aria-label="Subject">
          {SUBJECTS.map((s) => <button key={s.id} className={s.id === route.s ? 'on' : ''} onClick={() => go({ ...route, s: s.id, i: null, q: null })}>{s.label}</button>)}
        </div>
        <label className="rv-toggle" title="Off: only questions of the selected class. On: every class, with the class on each question.">
          <input type="checkbox" checked={route.all} onChange={(e) => go({ ...route, all: e.target.checked })} /> All classes
        </label>
        <SearchBox route={route} />
      </div>
      {treeErr ? <p className="error">Couldn't load the list: {treeErr}</p> : !tree ? <p className="muted">Loading…</p> : (
        <div className="rv-body">
          <aside className="rv-left" aria-label="Display chapters, topics and micro-concepts">
            <p className="muted small">
              {tree.upload ? <>Mapping: {tree.upload.file_name ?? 'upload'} · {new Date(tree.upload.created_at).toLocaleDateString()} · {tree.rows.length} in class {route.c}</>
                : <>No display mapping for {SUBJECTS.find((s) => s.id === route.s)!.label} yet. <a href={`#/display-mapping?s=${route.s}`}>Upload one</a>.</>}
              {loadMs !== null && <span title="time to load this list"> · {loadMs} ms</span>}
            </p>
            <TreeList key={`${route.s}|${route.c}`} chapters={chapters} route={route} />
            <Unplaced tree={tree} route={route} />
          </aside>
          <section className="rv-right">
            {route.i ? <ItemPanel key={`${route.s}|${route.c}|${route.i}|${route.all}|${tick}`} route={route} row={selectedRow} unplaced={selectedUnplaced} onChanged={() => setTick((t) => t + 1)} />
              : <p className="muted">Pick a micro-concept on the left{route.s === 'science' ? ' (Science: a content row)' : ''}, or search.</p>}
          </section>
        </div>
      )}
    </main>
  );
}

// ---------------------------------------------------------------- left list
function count(r: { n_class: number; n_all: number; open_class: number; open_all: number }, all: boolean) {
  const n = all ? r.n_all : r.n_class, open = all ? r.open_all : r.open_class;
  return <span className="rv-count" title={`${n} question${n === 1 ? '' : 's'}${open ? `, ${open} not approved` : ''}`}>{n}{open && open < n ? <small> · {open} open</small> : null}</span>;
}

function TreeList({ chapters, route }: { chapters: TreeChapter<TreeRow>[]; route: R }) {
  const openCh = chapters.find((c) => c.topics.some((t) => t.items.some((i) => i.item.item_id === route.i)))?.no ?? null;
  const [open, setOpen] = useState<Set<string>>(new Set(openCh ? [openCh] : chapters.slice(0, 1).map((c) => c.no)));
  useEffect(() => { if (openCh) setOpen((o) => (o.has(openCh) ? o : new Set([...o, openCh]))); }, [openCh]);
  const selRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {   // scroll the list itself (not the page) so the selected item is in view
    const el = selRef.current, box = el?.closest('.rv-left') as HTMLElement | null;
    if (!el || !box) return;
    const top = el.offsetTop, h = box.clientHeight;
    if (top < box.scrollTop || top > box.scrollTop + h - 40) box.scrollTop = Math.max(0, top - h / 3);
  }, [route.i, openCh]);
  if (!chapters.length) return null;
  return (
    <ol className="rv-tree">
      {chapters.map((ch) => {
        const n = ch.topics.reduce((a, t) => a + t.items.reduce((b, i) => b + (route.all ? i.item.n_all : i.item.n_class), 0), 0);
        const isOpen = open.has(ch.no);
        return (
          <li key={ch.no}>
            <button className="rv-ch" aria-expanded={isOpen} onClick={() => setOpen((o) => { const x = new Set(o); if (x.has(ch.no)) x.delete(ch.no); else x.add(ch.no); return x; })}>
              <span className="rv-caret">{isOpen ? '▾' : '▸'}</span> <span className="rv-no">{ch.no}.</span> {ch.name} <span className="rv-count">{n}</span>
            </button>
            {isOpen && (
              <ol>
                {ch.topics.map((t) => (
                  <li key={t.no}>
                    <div className="rv-topic"><span className="rv-no">{t.no}</span> {t.name}</div>
                    <ol>
                      {t.items.map(({ no, item }) => (
                        <li key={item.item_id}>
                          <button ref={item.item_id === route.i ? selRef : undefined} className={`rv-item${item.item_id === route.i ? ' sel' : ''}${item.live ? '' : ' dead'}`}
                            onClick={() => go({ ...route, i: item.item_id, q: null })}>
                            <span className="rv-no">{no}</span> <span className="rv-name">{item.name ?? '(not found)'}</span> <Id>{item.item_id}</Id>
                            {!item.live && <span className="badge failed">{item.status ?? 'unknown'}</span>} {count(item, route.all)}
                          </button>
                        </li>
                      ))}
                    </ol>
                  </li>
                ))}
              </ol>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function Unplaced({ tree, route }: { tree: Tree; route: R }) {
  const [shown, setShown] = useState(50);
  const u = tree.unplaced;
  const nNone = route.all ? u.no_primary_all : u.no_primary_class;
  if (!nNone && !u.items.length) return null;
  return (
    <div className="rv-unplaced">
      <h3>Unplaced</h3>
      <p className="muted small">Questions of class {route.c} with no primary, and micro-concepts with questions of class {route.c} that the mapping does not list.</p>
      <ol className="rv-tree flat">
        {nNone > 0 && <li><button className={`rv-item${route.i === NONE ? ' sel' : ''}`} onClick={() => go({ ...route, i: NONE, q: null })}>
          <span className="rv-name">No micro-concept (no primary)</span> <span className="rv-count">{nNone}</span></button></li>}
        {u.items.slice(0, shown).map((it: UnplacedItem) => (
          <li key={it.item_id}><button className={`rv-item${route.i === it.item_id ? ' sel' : ''}${it.live ? '' : ' dead'}`} onClick={() => go({ ...route, i: it.item_id, q: null })}>
            <span className="rv-name">{it.name ?? '(not found)'}</span> <Id>{it.item_id}</Id>{!it.live && <span className="badge failed">{it.status ?? 'unknown'}</span>} {count(it, route.all)}</button></li>
        ))}
      </ol>
      {u.items.length > shown && <button className="link" onClick={() => setShown((n) => n + 100)}>Show more ({u.items.length - shown} left)</button>}
    </div>
  );
}

// ---------------------------------------------------------------- search
function SearchBox({ route }: { route: R }) {
  const [text, setText] = useState('');
  const [res, setRes] = useState<SearchResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setRes(null); }, [route.s, route.c, route.i, route.q]);
  const openQuestion = (h: SearchResult['questions'][number]) => { setRes(null); go({ s: h.subject, c: h.class, i: h.item_id ?? NONE, q: h.question_id, all: route.all }); };
  const openItem = (h: SearchResult['items'][number]) => {
    setRes(null);
    const c = h.mapped_classes.includes(route.c) ? route.c : h.mapped_classes[0] ?? h.concept_class ?? route.c;
    go({ s: h.subject, c, i: h.item_id, q: null, all: route.all });
  };
  const run = async () => {
    const t = text.trim();
    if (t.length < 2) return;
    setBusy(true); setErr(null);
    try {
      const r = await reviewSearch(t);
      if (r.questions.length + r.items.length === 1) { if (r.questions[0]) openQuestion(r.questions[0]); else openItem(r.items[0]!); }
      else setRes(r);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="rv-search">
      <input type="search" placeholder="Question ID or text, micro-concept ID or name" value={text} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') void run(); if (e.key === 'Escape') setRes(null); }} aria-label="Search" />
      <button onClick={() => void run()} disabled={busy}>{busy ? '…' : 'Find'}</button>
      {err && <span className="error small">{err}</span>}
      {res && (
        <div className="rv-picks" role="listbox">
          <div className="rv-picks-head"><strong>{res.questions.length + res.items.length ? 'Pick one' : 'Nothing found'}</strong><button className="link" onClick={() => setRes(null)}>Close</button></div>
          {res.items.map((h) => (
            <button key={`${h.subject}|${h.item_id}`} className="rv-pick" onClick={() => openItem(h)}>
              <span className="chip">{SUBJECTS.find((s) => s.id === h.subject)?.label}</span> {h.name} <Id>{h.item_id}</Id>
              {!h.live && <span className="badge failed">{h.status}{h.replaced_by ? ` → ${h.replaced_by}` : ''}</span>}
              <span className="muted small"> {h.mapped_classes.length ? `class ${h.mapped_classes.join(', ')}` : 'not in the mapping'}</span>
            </button>
          ))}
          {res.questions.map((h) => (
            <button key={h.question_id} className="rv-pick" onClick={() => openQuestion(h)}>
              <strong>{h.question_id}</strong> <span className="muted small">{SUBJECTS.find((s) => s.id === h.subject)?.label} · class {h.class}{h.retired ? ' · retired' : ''}{!h.item_id ? ' · no micro-concept' : !h.mapped ? ' · Unplaced' : ''}</span>
              <div className="small">{h.text}</div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- right: one item
function ItemPanel({ route, row, unplaced, onChanged }: { route: R; row: TreeRow | null; unplaced: UnplacedItem | null; onChanged: () => void }) {
  const none = route.i === NONE;
  const [cards, setCards] = useState<Card[] | null>(null);
  const [total, setTotal] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [ms, setMs] = useState<number | null>(null);
  const [visible, setVisible] = useState(PAGE);
  const [info, setInfo] = useState(false);
  const [confirm, setConfirm] = useState<'approve' | 'reject' | null>(null);
  const subject = route.s;
  const item = none ? null : route.i!;
  const pageSize = none ? 50 : 500;

  const loadMore = async (from: number) => {
    const t = performance.now();
    const r = await itemQuestions(subject, item, route.c, route.all, from, pageSize);
    setMs(Math.round(performance.now() - t));
    setTotal(r.total);
    setCards((c) => [...(from ? c ?? [] : []), ...r.questions]);
    return r;
  };
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        let got = await loadMore(0);
        // a searched question in the paged no-primary list: keep loading until it is there (at most 20 pages)
        let from = got.questions.length, pages = 1;
        while (live && none && route.q && from < got.total && pages < 20 && !got.questions.some((q) => q.question_id === route.q)) {
          got = await loadMore(from); from += got.questions.length; pages++;
        }
      } catch (e) { if (live) setErr((e as Error).message); }
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const units = useMemo(() => groupFamilies(cards ?? []), [cards]);
  // show enough units to include the highlighted question
  useEffect(() => {
    if (!route.q || !cards) return;
    const idx = units.findIndex((u) => unitIds(u).includes(route.q!));
    if (idx >= 0 && idx >= visible) setVisible(idx + PAGE);
  }, [units, route.q]); // eslint-disable-line react-hooks/exhaustive-deps
  const sentinel = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) setVisible((v) => v + PAGE); }, { rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
  }, [cards, visible]);

  const name = none ? 'No micro-concept (no primary)' : row?.name ?? unplaced?.name ?? route.i;
  const status = row?.status ?? unplaced?.status ?? null;
  const isGroup = !!item && /^G\d+$/.test(item);
  const isRow = subject === 'science';
  const where = row ? `${row.chapter} › ${row.topic}` : none ? 'Unplaced' : unplaced ? 'Unplaced: not in the mapping for this class' : 'Not in this class\'s list';
  return (
    <div className="rv-item-panel">
      <div className="rv-item-head">
        <div>
          <div className="muted small">{where}</div>
          <h2>{name} {item && <Id>{item}</Id>} {status && <span className={`badge ${status === 'active' ? 'ok' : status === 'retired' || status === 'rejected' ? 'failed' : 'running'}`}>{status}</span>}
            {item && <button className="rv-i" title="All stored attributes" aria-label="Micro-concept details" onClick={() => setInfo(true)}>i</button>}</h2>
          <div className="muted small">{cards ? `${total} question${total === 1 ? '' : 's'}${route.all ? ' (all classes)' : ` of class ${route.c}`}` : 'Loading…'}{ms !== null && ` · ${ms} ms`}</div>
        </div>
        {item && (
          <div className="rv-actions">
            <button disabled={!cards || isGroup || (status === 'retired')} title={isGroup ? 'A pending discovery group: accept or reject it in Discovery first' : undefined} onClick={() => setConfirm('approve')}>Approve…</button>
            <button className="secondary" disabled={isGroup || status === 'retired' || status === 'rejected'} title={isGroup ? 'A pending discovery group: reject it in Discovery' : undefined} onClick={() => setConfirm('reject')}>Reject…</button>
            {isGroup && <p className="muted small">Pending discovery group — decide it in <a href="#/micro-concepts/discovery">Discovery</a>.</p>}
          </div>
        )}
      </div>
      {err && <p className="error">Couldn't load the questions: {err}</p>}
      {cards && !cards.length && <p className="muted">No questions{route.all ? '' : ` of class ${route.c}`} have this as their primary.{!route.all && (row?.n_all || unplaced?.n_all) ? ' Turn on All classes to see the others.' : ''}</p>}
      <div className="rv-cards">
        {units.slice(0, visible).map((u) => <UnitView key={unitIds(u)[0]} u={u} all={route.all} highlight={route.q} />)}
      </div>
      {cards && visible < units.length && <div ref={sentinel} className="muted small rv-more">Loading more…</div>}
      {none && cards && cards.length < total && <button className="link" onClick={() => void loadMore(cards.length)}>Load 50 more ({total - cards.length} left)</button>}
      {info && item && <ItemInfoModal subject={subject} item={item} onClose={() => setInfo(false)} />}
      {confirm === 'approve' && item && cards && (
        <ApproveModal subject={subject} item={item} isRow={isRow} route={route} cards={cards} total={total}
          onClose={(changed) => { setConfirm(null); if (changed) onChanged(); }} />
      )}
      {confirm === 'reject' && item && (
        <RejectModal subject={subject} item={item} isRow={isRow} n={row?.n_all ?? unplaced?.n_all ?? null} onClose={(changed) => { setConfirm(null); if (changed) onChanged(); }} />
      )}
    </div>
  );
}

const unitIds = (u: Unit<Card>) => (u.kind === 'single' ? [u.card.question_id] : u.kind === 'family' ? [u.head.question_id, ...u.clones.map((c) => c.question_id)] : u.clones.map((c) => c.question_id));

function UnitView({ u, all, highlight }: { u: Unit<Card>; all: boolean; highlight: string | null }) {
  if (u.kind === 'single') return <QuestionCard c={u.card} all={all} highlight={highlight} />;
  if (u.kind === 'family') return (
    <div className="rv-family">
      <div className="rv-family-head">{isBookQuestion(u.head) ? 'Book question' : u.head.question_id} and its {u.clones.length} clone{u.clones.length === 1 ? '' : 's'}</div>
      <QuestionCard c={u.head} all={all} highlight={highlight} />
      {u.clones.map((c) => <QuestionCard key={c.question_id} c={c} all={all} highlight={highlight} clone />)}
    </div>
  );
  return (
    <div className="rv-family orphan">
      <div className="rv-family-head">{u.clones.length} clone{u.clones.length === 1 ? '' : 's'} of <a href={`#/q/${u.parentId}`}>{u.parentId}</a> (the original is not in this list)</div>
      {u.clones.map((c) => <QuestionCard key={c.question_id} c={c} all={all} highlight={highlight} clone />)}
    </div>
  );
}

const LETTERS = 'ABCD';
function QuestionCard({ c, all, highlight, clone }: { c: Card; all: boolean; highlight: string | null; clone?: boolean }) {
  const [info, setInfo] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  const hl = highlight === c.question_id;
  useEffect(() => { if (hl) ref.current?.scrollIntoView({ block: 'center' }); }, [hl]);
  const badge = levelBadge(c);
  const book = isBookQuestion(c);
  const opts = c.options ?? [];
  const parts = [...new Set(opts.map((o) => o.part))];
  return (
    <div ref={ref} className={`rv-card${hl ? ' hl' : ''}${clone ? ' clone' : ''}`} id={`q-${c.question_id}`}>
      <div className="rv-card-head">
        <strong>{c.question_id}</strong>
        {badge ? <span className="rv-level">{badge}</span> : <span className="rv-level none" title="level not stored">L–</span>}
        {book && <span className="rv-book" title="From a book source">Book · {bookLabel(c)}</span>}
        {clone && c.parent_question_id && <span className="muted small">clone of {c.parent_question_id}</span>}
        <span className={`badge ${c.status === 'approved' ? 'ok' : c.status === 'rejected' ? 'failed' : 'running'}`}>{STATUS_TEXT[c.status] ?? c.status}</span>
        {c.image_status === 'needs_image' && <span className="badge partial">Image needed</span>}
        {c.flagged && <span className="badge partial" title="flagged on a micro-concept link">Flagged</span>}
        {c.bank === 'gold' && <span className="badge running">Gold</span>}
        {all && <span className="chip">Class {c.class}</span>}
        <span className="rv-card-tools">
          <button className="rv-i" aria-label={`Details of ${c.question_id}`} title="All stored attributes" onClick={() => setInfo(true)}>i</button>
          <a href={`#/q/${c.question_id}`} className="small" title="Open the question page">open ↗</a>
        </span>
      </div>
      <div className="rv-text">{c.text}</div>
      {c.image_path && <LazyPicture path={c.image_path} alt={`Picture for ${c.question_id}`} />}
      {parts.map((p) => (
        <ol key={p || '-'} className="rv-opts" aria-label={p ? `Options, part ${p}` : 'Options'}>
          {p && <li className="muted small">Part {p}</li>}
          {opts.filter((o) => o.part === p).map((o) => (
            <li key={o.pos} className={o.correct ? 'ok' : ''}><span className="rv-letter">{LETTERS[o.pos - 1]}</span> {o.text} {o.correct && <span className="rv-tick" aria-label="correct">✓</span>}</li>
          ))}
        </ol>
      ))}
      {!opts.length && (c.accepted?.length || c.correct) && <div className="rv-answer">Accepted: {(c.accepted?.length ? c.accepted : [c.correct]).join(' · ')}</div>}
      {(c.parts ?? []).filter((p) => !parts.includes(p.label)).map((p) => (
        <div key={p.label} className="rv-answer">Part {p.label}: {p.text} → {(p.accepted?.length ? p.accepted : [p.correct]).filter(Boolean).join(' · ')}</div>
      ))}
      {info && <QuestionInfoModal id={c.question_id} subject={c.subject} onClose={() => setInfo(false)} />}
    </div>
  );
}

/** Picture: the signed link is asked for only when the card comes into view. */
function LazyPicture({ path, alt }: { path: string; alt: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => {
      if (!es.some((e) => e.isIntersecting)) return;
      io.disconnect();
      signedUrl(path).then(setUrl).catch(() => setFailed(true));
    }, { rootMargin: '300px' });
    io.observe(el);
    return () => io.disconnect();
  }, [path]);
  return <div ref={ref} className="rv-pic">{url ? <img src={url} alt={alt} loading="lazy" onError={() => setFailed(true)} /> : failed ? <span className="muted small">Picture couldn't load ({path})</span> : <span className="muted small">Picture…</span>}</div>;
}

// ---------------------------------------------------------------- pop-ups
function Modal({ title, onClose, children, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="modal-back" onClick={onClose}>
      <div className={`modal${wide ? ' rv-modal-wide' : ''}`} role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="rv-modal-head"><h2>{title}</h2><button className="link" onClick={onClose}>Close</button></div>
        {children}
      </div>
    </div>
  );
}

function KV({ obj, subject }: { obj: Record<string, unknown>; subject: Subject }) {
  const rows = Object.entries(obj).filter(([k, v]) => v !== null && v !== '' && !(Array.isArray(v) && !v.length) && !hiddenFor(subject, k));
  return <table className="rv-kv"><tbody>{rows.map(([k, v]) => <tr key={k}><th>{attrLabel(k)}</th><td>{attrValue(k, v)}</td></tr>)}</tbody></table>;
}

function citationText(c: { publisher?: string; class?: number; page_from?: number; page_to?: number; ref_id?: string; source_id?: string }) {
  const pages = c.page_from != null ? (c.page_to != null && c.page_to !== c.page_from ? `pages ${c.page_from}–${c.page_to}` : `page ${c.page_from}`) : null;
  const ch = c.ref_id?.match(/^[ND]\d-(\d{2})-(\d{3})/);
  return [c.publisher, c.class ? `class ${c.class}` : null, ch ? `chapter ${Number(ch[1])}` : null, pages, ch ? `item ${Number(ch[2])}` : null, c.ref_id ? `(${c.ref_id})` : null].filter(Boolean).join(', ');
}

function QuestionInfoModal({ id, subject, onClose }: { id: string; subject: Subject; onClose: () => void }) {
  const [d, setD] = useState<QuestionInfo | null | undefined>(undefined);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { questionInfo(id).then(setD).catch((e) => setErr((e as Error).message)); }, [id]);
  const q = d?.question ?? {};
  const cites = (q.book_citations as { publisher?: string; class?: number; page_from?: number; page_to?: number; ref_id?: string }[] | undefined) ?? [];
  const fromBook = subject === 'math' && (q.origin === 'ncert' || q.origin === 'dav');
  return (
    <Modal title={<>{id} <span className="muted small">read only</span></>} onClose={onClose} wide>
      {err ? <p className="error">{err}</p> : d === undefined ? <p className="muted">Loading…</p> : d === null ? <p>Not found.</p> : (
        <>
          <p className="rv-origin"><strong>From a book source: {fromBook ? 'yes' : 'no'}</strong>
            {fromBook && (d.parent ? <> — cloned from <a href={`#/q/${d.parent.question_id}`}>{d.parent.question_id}</a>{d.parent.book_citations?.length ? `, which cites ${d.parent.book_citations.map(citationText).join('; ')}` : ''}</>
              : cites.length ? <> — {cites.map(citationText).join('; ')}</> : null)}
            {!fromBook && subject !== 'math' && <span className="muted small"> (no book origin is stored for {subject === 'grammar' ? 'English' : 'Science'} questions)</span>}
            {d.n_clones > 0 && <span className="muted small"> · {d.n_clones} clone{d.n_clones === 1 ? '' : 's'}</span>}
          </p>
          <h3>Question</h3>
          <KV obj={{ ...q, topic: d.topic ? `${d.topic.name} (${d.topic.topic_id}, class ${d.topic.class})` : null, primary_item: d.primary_item }} subject={subject} />
          <h3>Current version</h3>
          <KV obj={{ text: d.text, ...d.version }} subject={subject} />
          {d.options?.length ? <><h3>Options</h3><table className="rv-kv"><tbody>{d.options.map((o, i) => <tr key={i}><th>{String(o.part_label || '')}{LETTERS[(o.position as number) - 1]}</th><td>{String(o.text)}{o.is_correct ? ' ✓' : ''}</td></tr>)}</tbody></table></> : null}
          {d.parts?.length ? <><h3>Parts</h3>{d.parts.map((p, i) => <KV key={i} obj={p} subject={subject} />)}</> : null}
          {d.micro_links?.length ? <><h3>Micro-concept links</h3><table className="rv-kv"><tbody>{d.micro_links.map((l) => <tr key={l.key + l.role + l.source}><th>{l.role}</th><td>{l.name ?? '(not found)'} <Id>{l.key}</Id> · {l.association ?? '—'} · {l.source}{l.status ? ` · ${l.status}` : ''}</td></tr>)}</tbody></table></> : null}
          {d.content_rows?.length ? <><h3>Content rows</h3><table className="rv-kv"><tbody>{d.content_rows.map((l) => <tr key={l.row_id}><th>{l.rank}{l.proposed ? ' (proposed)' : ''}</th><td>{l.text} <Id>{l.row_id}</Id></td></tr>)}</tbody></table></> : null}
        </>
      )}
    </Modal>
  );
}

function ItemInfoModal({ subject, item, onClose }: { subject: Subject; item: string; onClose: () => void }) {
  const [d, setD] = useState<ItemInfo | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { itemInfo(subject, item).then(setD).catch((e) => setErr((e as Error).message)); }, [subject, item]);
  return (
    <Modal title={<>{item} <span className="muted small">read only</span></>} onClose={onClose} wide>
      {err ? <p className="error">{err}</p> : !d ? <p className="muted">Loading…</p> : (
        <>
          <h3>Shown in</h3>
          {d.mapping?.length ? <ul>{d.mapping.map((m) => <li key={m.class}>Class {m.class}: {m.chapter} › {m.topic}</li>)}</ul> : <p className="muted">Not in the display mapping.</p>}
          <h3>Questions (primary)</h3>
          {d.counts?.length ? <table className="rv-kv"><tbody>{d.counts.map((c) => <tr key={c.class}><th>Class {c.class}</th><td>{c.n} · {c.approved} approved</td></tr>)}</tbody></table> : <p className="muted">None.</p>}
          {d.class_levels?.length ? <><h3>Classes (class levels)</h3><table className="rv-kv"><tbody>{d.class_levels.map((l) => <tr key={l.class}><th>Class {l.class}</th><td>{l.manual ?? l.calc ?? '—'}{l.manual ? ' (set by hand)' : ''} · DAV {l.n_dav} · NCERT {l.n_ncert}</td></tr>)}</tbody></table></> : null}
          {d.concept && <><h3>Concept</h3><KV obj={d.concept} subject={subject} /></>}
          {d.topic && <><h3>CMS topic</h3><KV obj={d.topic} subject={subject} /></>}
          {d.attributes && <><h3>Stored attributes</h3><KV obj={d.attributes} subject={subject} /></>}
        </>
      )}
    </Modal>
  );
}

function ApproveModal({ subject, item, isRow, route, cards, total, onClose }: { subject: Subject; item: string; isRow: boolean; route: R; cards: Card[]; total: number; onClose: (changed: boolean) => void }) {
  const f = approveForecast(cards);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<ApproveItemResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const run = async () => {
    setBusy(true); setErr(null);
    try { setRes(await approveItem({ subject, item, cls: route.c, all: route.all, questionIds: cards.map((c) => c.question_id), note })); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  if (res) return (
    <Modal title={`Approved ${item}`} onClose={() => onClose(true)}>
      <p>{isRow ? 'The content row has no status; only its questions were approved.' : `Micro-concept: ${res.status_before} → ${res.status}.`}</p>
      <p><strong>{res.approved.length}</strong> question{res.approved.length === 1 ? '' : 's'} approved · {res.already.length} already approved · {res.skipped.length} skipped{res.not_shown ? ` · ${res.not_shown} not shown, not touched` : ''}</p>
      {res.skipped.length > 0 && <><h3>Skipped</h3><ul className="rv-skipped">{res.skipped.map((s) => <li key={s.question_id}><a href={`#/q/${s.question_id}`}>{s.question_id}</a>: {s.reason.replace(/^v\d+ of \S+ can't be approved yet: /, '')}</li>)}</ul></>}
      <div className="rv-modal-actions"><button onClick={() => onClose(true)}>Done</button></div>
    </Modal>
  );
  return (
    <Modal title={`Approve ${item}?`} onClose={() => onClose(false)}>
      <ul>
        {!isRow && <li>The micro-concept becomes <strong>active</strong> (its linked misconceptions are not touched).</li>}
        <li>The <strong>{f.total}</strong> question{f.total === 1 ? '' : 's'} shown {route.all ? '(all classes)' : `of class ${route.c}`}: about <strong>{f.toTry}</strong> to approve, {f.already} already approved{f.imageNeeded ? `, ${f.imageNeeded} with Image needed (will be skipped)` : ''}{f.flagged ? `, ${f.flagged} flagged (skipped)` : ''}.</li>
        {!route.all && <li>Questions of other classes are not touched.</li>}
        <li>Every approval rule still applies; anything blocked is skipped and listed.</li>
        {total > cards.length && <li className="warn">Only the {cards.length} loaded questions are sent.</li>}
      </ul>
      <label>Note (optional)<input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} /></label>
      {err && <p className="error">{err}</p>}
      <div className="rv-modal-actions"><button onClick={() => void run()} disabled={busy}>{busy ? 'Approving…' : 'Approve'}</button><button className="secondary" onClick={() => onClose(false)}>Cancel</button></div>
    </Modal>
  );
}

function RejectModal({ subject, item, isRow, n, onClose }: { subject: Subject; item: string; isRow: boolean; n: number | null; onClose: (changed: boolean) => void }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async () => {
    setBusy(true); setErr(null);
    try { await rejectItem({ subject, item, note }); setDone(true); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  if (done) return <Modal title={`${item} rejected`} onClose={() => onClose(true)}><p>{isRow ? 'The content row is retired.' : 'The micro-concept is retired.'} Its questions were not changed.</p><div className="rv-modal-actions"><button onClick={() => onClose(true)}>Done</button></div></Modal>;
  return (
    <Modal title={`Reject ${item}?`} onClose={() => onClose(false)}>
      <p>This rejects the {isRow ? 'content row' : 'micro-concept'} only. {n === null ? 'Its questions stay as they are.' : <>Its <strong>{n}</strong> question{n === 1 ? '' : 's'} (all classes) stay as they are.</>}</p>
      <p className="muted small">It is refused if it would change questions{isRow ? ' (a row that live questions use as their direct row can\'t be retired)' : ' (mapping links resolved to it) or if Discovery owns it'}; the reason is shown.</p>
      <label>Note (optional)<input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} /></label>
      {err && <p className="error">{err}</p>}
      <div className="rv-modal-actions"><button className="danger" onClick={() => void run()} disabled={busy}>{busy ? 'Rejecting…' : 'Reject'}</button><button className="secondary" onClick={() => onClose(false)}>Cancel</button></div>
    </Modal>
  );
}
