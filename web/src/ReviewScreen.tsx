// Review screen (Sambit, 2 Jan 2027): quick browsing, nothing is approved or rejected here. Header: Class · Subject · display
// chapter drop-down (Unplaced last) · search. Left: only the selected chapter's topics and micro-concepts (Science: content
// rows), loaded per chapter, with ‹ › for the previous / next chapter. Right: the selected micro-concept (description, key
// attributes, ‹ › and the keyboard ← →) and the questions whose PRIMARY it is, drawn as you scroll, pictures loaded when seen.
// Achiever button ("A 37"): the right side shows the chapter's L4 + L5 questions, grouped by micro-concept. A splitter sets the
// left panel's width (kept in this browser; double-click resets it).
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { buildTree } from '../../shared/display-map.ts';
import { bookLabel, clampLeftWidth, countLabel, groupFamilies, isBookQuestion, levelBadge, STATUS_TEXT, stepTarget, type Card, type ChapterRef, type Subject, type Unit } from '../../shared/review.ts';
import { Id } from './Id';
import { signedUrl } from './imageApi';
import { itemInfo, itemQuestions, questionInfo, reviewChapter, reviewChapterAdvanced, reviewChapters, reviewSearch, reviewUnplaced, type Chapter, type ChapterRow, type Chapters,
  type ItemInfo, type ListItem, type QuestionInfo, type SearchResult, type Unplaced } from './reviewScreenApi';
import { attrLabel, attrValue, hiddenFor } from './reviewLabels';

type R = { s: Subject; c: number; ch: ChapterRef | null; i: string | null; q: string | null; adv: boolean };
const SUBJECTS: { id: Subject; label: string }[] = [{ id: 'math', label: 'Math' }, { id: 'grammar', label: 'English' }, { id: 'science', label: 'Science' }];
const NONE = '~none';
const PAGE = 15;
const itemWord = (s: Subject) => (s === 'science' ? 'content row' : 'micro-concept');

export const reviewHash = (r: R) => {
  const p = new URLSearchParams({ s: r.s, c: String(r.c) });
  if (r.ch !== null) p.set('ch', String(r.ch));
  if (r.i) p.set('i', r.i);
  if (r.q) p.set('q', r.q);
  if (r.adv) p.set('adv', '1');
  return `#/review-items?${p.toString()}`;
};
const go = (r: R) => { location.hash = reviewHash(r); };
/** Fill in what the route left open (chapter, first / last item) without adding a history entry. */
const settle = (r: R) => { history.replaceState(null, '', reviewHash(r)); window.dispatchEvent(new HashChangeEvent('hashchange')); };
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));

type Loaded = { kind: 'chapter'; data: Chapter; ms: number } | { kind: 'unplaced'; data: Unplaced; ms: number };

export function ReviewScreen({ route }: { route: R }) {
  const [chapters, setChapters] = useState<Chapters | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // the drop-down: reload on class / subject; when no chapter is given (search, first visit) it also says where the item is
  useEffect(() => {
    let live = true;
    setErr(null);
    const needsPlace = route.ch === null;
    const item = needsPlace && route.i && !route.i.startsWith('~') ? route.i : null;
    if (!needsPlace && chapters && chapters.subject === route.s && chapters.class === route.c) return;
    reviewChapters(route.s, route.c, item).then((x) => {
      if (!live) return;
      setChapters(x);
      if (needsPlace) {
        const ch: ChapterRef = route.i === NONE ? 'u' : item ? x.item_chapter ?? 'u' : x.chapters.length ? 1 : 'u';
        settle({ ...route, ch, i: route.i ?? '~first' });
      }
    }).catch((e) => live && setErr((e as Error).message));
    return () => { live = false; };
  }, [route.s, route.c, route.ch, route.i]); // eslint-disable-line react-hooks/exhaustive-deps

  const ready = chapters && chapters.subject === route.s && chapters.class === route.c && route.ch !== null;
  return (
    <main className="wide rv-main">
      <div className="rv-bar">
        <h1>Review</h1>
        <div className="rv-seg" role="group" aria-label="Class">
          {[1, 2, 3, 4, 5, 6].map((c) => <button key={c} className={c === route.c ? 'on' : ''} onClick={() => go({ s: route.s, c, ch: null, i: null, q: null, adv: route.adv })}>Class {c}</button>)}
        </div>
        <div className="rv-seg" role="group" aria-label="Subject">
          {SUBJECTS.map((s) => <button key={s.id} className={s.id === route.s ? 'on' : ''} onClick={() => go({ s: s.id, c: route.c, ch: null, i: null, q: null, adv: route.adv })}>{s.label}</button>)}
        </div>
        <select className="rv-chapter-pick" aria-label="Display chapter" value={route.ch === null ? '' : String(route.ch)} disabled={!ready}
          onChange={(e) => go({ ...route, ch: e.target.value === 'u' ? 'u' : Number(e.target.value), i: '~first', q: null })}>
          {route.ch === null && <option value="">Loading…</option>}
          {chapters?.chapters.map((c) => <option key={c.no} value={c.no}>{c.no}. {c.name} — {countLabel(c.n_items, null, itemWord(route.s))}</option>)}
          <option value="u">Unplaced</option>
        </select>
        <SearchBox route={route} />
      </div>
      {err ? <p className="error">Couldn't load the chapters: {err}</p> : !ready ? <p className="muted">Loading…</p> : (
        <Body key={`${route.s}|${route.c}|${route.ch}`} route={route} chapters={chapters} />
      )}
    </main>
  );
}

function Body({ route, chapters }: { route: R; chapters: Chapters }) {
  const ch = route.ch!;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const t = performance.now();
    const p: Promise<Loaded> = ch === 'u'
      ? reviewUnplaced(route.s, route.c).then((data) => ({ kind: 'unplaced' as const, data, ms: Math.round(performance.now() - t) }))
      : reviewChapter(route.s, route.c, ch).then((data) => ({ kind: 'chapter' as const, data, ms: Math.round(performance.now() - t) }));
    p.then((x) => live && setLoaded(x)).catch((e) => live && setErr((e as Error).message));
    return () => { live = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // the items in list order (what ‹ › and ← → walk through)
  const items: ListItem[] = useMemo(() => !loaded ? [] : loaded.kind === 'chapter' ? loaded.data.rows : loaded.data.items, [loaded]);
  const order = useMemo(() => {
    if (!loaded) return [];
    const ids = items.map((x) => x.item_id);
    return loaded.kind === 'unplaced' && loaded.data.no_primary ? [NONE, ...ids] : ids;
  }, [loaded, items]);
  const nChapters = chapters.chapters.length;

  // '~first' / '~last' (or no item: the first) → the real item, once the chapter is here
  useEffect(() => {
    if (!loaded || (route.i && route.i !== '~first' && route.i !== '~last') || (!route.i && !order.length)) return;
    settle({ ...route, i: (route.i === '~last' ? order[order.length - 1] : order[0]) ?? null });
  }, [loaded, route, order]);

  const step = useCallback((dir: 1 | -1) => {
    const t = stepTarget(ch, order, route.i, nChapters, dir);
    if (t) go({ ...route, ch: t.ch, i: t.i, q: null });
  }, [ch, order, route, nChapters]);
  const stepChapter = (dir: 1 | -1) => {
    const t = stepTarget(ch, [], null, nChapters, dir);
    if (t) go({ ...route, ch: t.ch, i: '~first', q: null });
  };
  const adv = route.adv && ch !== 'u';   // Unplaced has no Achiever view (the mode stays on for the next chapter)
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (adv) return;   // the Achiever view has no previous / next micro-concept
      if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (typing(e.target) || document.querySelector('.modal')) return;
      e.preventDefault();
      step(e.key === 'ArrowRight' ? 1 : -1);
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [step, adv]);

  const nAdv = loaded?.kind === 'chapter' ? loaded.data.rows.reduce((a, x) => a + x.n_adv, 0) : 0;
  const [scrollTo, setScrollTo] = useState<{ item: string; n: number } | null>(null);
  const pick = adv ? (x: ListItem) => { if ((x as ChapterRow).n_adv) setScrollTo((t) => ({ item: x.item_id, n: (t?.n ?? 0) + 1 })); } : undefined;
  const split = useSplitter();

  const chName = ch === 'u' ? 'Unplaced' : `${ch}. ${chapters.chapters.find((c) => c.no === ch)?.name ?? ''}`;
  const nQ = items.reduce((a, x) => a + x.n, 0) + (loaded?.kind === 'unplaced' ? loaded.data.no_primary : 0);
  const selected = items.find((x) => x.item_id === route.i) ?? null;
  const selectedRow = loaded?.kind === 'chapter' ? loaded.data.rows.find((x) => x.item_id === route.i) ?? null : null;
  const canPrev = !!stepTarget(ch, order, route.i, nChapters, -1), canNext = !!stepTarget(ch, order, route.i, nChapters, 1);
  return (
    <div className="rv-body" ref={split.body} style={{ gridTemplateColumns: `${split.width}px 12px minmax(0, 1fr)` }}>
      <aside className="rv-left" aria-label="Topics and micro-concepts of the chapter">
        <div className="rv-left-head">
          <div>
            <h2>{chName}</h2>
            <div className="muted small">{loaded ? countLabel(items.length, nQ, itemWord(route.s)) : 'Loading…'}{loaded && <span title="time to load this chapter"> · {loaded.ms} ms</span>}</div>
          </div>
          <span className="rv-arrows">
            {ch !== 'u' && (
              <button className={`rv-adv${route.adv ? ' on' : ''}`} aria-pressed={route.adv} disabled={!route.adv && (!loaded || nAdv === 0)}
                title={route.adv ? 'Achiever view on: L4 + L5 questions of this chapter. Click to turn off.' : nAdv ? `Show only the ${nAdv} L4 + L5 questions of this chapter` : 'No L4 or L5 questions in this chapter for this class'}
                onClick={() => go({ ...route, adv: !route.adv, q: null })}>A {loaded ? nAdv : '…'}</button>
            )}
            <button className="rv-arrow" aria-label="Previous chapter" title="Previous chapter" disabled={!stepTarget(ch, [], null, nChapters, -1)} onClick={() => stepChapter(-1)}>‹</button>
            <button className="rv-arrow" aria-label="Next chapter" title="Next chapter" disabled={!stepTarget(ch, [], null, nChapters, 1)} onClick={() => stepChapter(1)}>›</button>
          </span>
        </div>
        {!chapters.upload && <p className="muted small">No display mapping for {SUBJECTS.find((s) => s.id === route.s)!.label} yet. <a href={`#/display-mapping?s=${route.s}`}>Upload one</a>.</p>}
        {err ? <p className="error">{err}</p> : !loaded ? null : loaded.kind === 'chapter'
          ? <ChapterList data={loaded.data} route={route} adv={adv} onPick={pick} />
          : <UnplacedList data={loaded.data} route={route} />}
      </aside>
      <div className="rv-split" role="separator" aria-orientation="vertical" aria-label="Drag to resize the list; double-click to reset"
        title="Drag to resize · double-click to reset" onPointerDown={split.down} onDoubleClick={split.reset} />
      <section className="rv-right">
        {adv && loaded?.kind === 'chapter'
          ? <AdvancedPanel key={`${route.s}|${route.c}|${ch}`} route={route} data={loaded.data} total={nAdv} scrollTo={scrollTo} />
          : route.i && !route.i.startsWith('~') || route.i === NONE
          ? <ItemPanel key={`${route.s}|${route.c}|${route.i}`} route={route} item={selected} where={selectedRow ? `${selectedRow.chapter} › ${selectedRow.topic}` : ch === 'u' ? 'Unplaced' : chName}
              canPrev={canPrev} canNext={canNext} onStep={step} />
          : <p className="muted">{loaded && !order.length ? 'Nothing in this chapter.' : `Pick a ${itemWord(route.s)} on the left, or search.`}</p>}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------- left list (one chapter)
const qLabel = (x: { n: number; open: number }) => (
  <span className="rv-count" title={x.open ? `${x.open} not approved` : 'all approved'}>{countLabel(null, x.n)}{x.open && x.open < x.n ? <small> · {x.open} open</small> : null}</span>
);

function useScrollSelected(dep: unknown) {
  const selRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {   // scroll the list itself (not the page) so the selected item is in view
    const el = selRef.current, box = el?.closest('.rv-left') as HTMLElement | null;
    if (!el || !box) return;
    const top = el.offsetTop, h = box.clientHeight;
    if (top < box.scrollTop || top > box.scrollTop + h - 40) box.scrollTop = Math.max(0, top - h / 3);
  }, [dep]);
  return selRef;
}

function ItemButton({ x, no, route, selRef, adv, onPick }: { x: ListItem; no?: string; route: R; selRef: React.MutableRefObject<HTMLButtonElement | null>; adv?: boolean; onPick?: (x: ListItem) => void }) {
  const sel = x.item_id === route.i;
  const nAdv = (x as ChapterRow).n_adv ?? 0;
  return (
    <button ref={sel ? selRef : undefined} className={`rv-item${sel && !adv ? ' sel' : ''}${x.live ? '' : ' dead'}${adv && !nAdv ? ' no-adv' : ''}`}
      onClick={() => (onPick ? onPick(x) : go({ ...route, i: x.item_id, q: null }))} title={adv ? (nAdv ? 'Scroll to its L4 / L5 questions' : 'No L4 or L5 questions') : undefined}>
      {no && <span className="rv-no">{no}</span>} <span className="rv-name">{x.name ?? '(not found)'}</span> <Id>{x.item_id}</Id>
      {!x.live && <span className="badge failed">{x.status ?? 'unknown'}</span>} {qLabel(x)}
      {adv && nAdv > 0 && <span className="rv-adv-n" title="L4 + L5 questions">A {nAdv}</span>}
    </button>
  );
}

function ChapterList({ data, route, adv, onPick }: { data: Chapter; route: R; adv?: boolean; onPick?: (x: ListItem) => void }) {
  const tree = useMemo(() => buildTree(data.rows, data.chapter)[0], [data]);
  const selRef = useScrollSelected(route.i);
  if (!tree) return <p className="muted">Nothing in this chapter.</p>;
  return (
    <ol className="rv-tree">
      {tree.topics.map((t) => (
        <li key={t.no}>
          <div className="rv-topic"><span className="rv-no">{t.no}</span> {t.name} <span className="muted small">{countLabel(t.items.length, t.items.reduce((a, i) => a + i.item.n, 0), itemWord(route.s))}</span></div>
          <ol>{t.items.map(({ no, item }) => <li key={item.item_id}><ItemButton x={item} no={no} route={route} selRef={selRef} adv={adv} onPick={onPick} /></li>)}</ol>
        </li>
      ))}
    </ol>
  );
}

function UnplacedList({ data, route }: { data: Unplaced; route: R }) {
  const [shown, setShown] = useState(() => Math.max(50, data.items.findIndex((x) => x.item_id === route.i) + 10));
  const selRef = useScrollSelected(route.i);
  if (!data.no_primary && !data.items.length) return <p className="muted">Nothing unplaced in class {route.c}.</p>;
  return (
    <>
      <p className="muted small">Questions of class {route.c} with no primary, and {itemWord(route.s)}s with questions of class {route.c} that the mapping does not list.</p>
      <ol className="rv-tree flat">
        {data.no_primary > 0 && <li><button ref={route.i === NONE ? selRef : undefined} className={`rv-item${route.i === NONE ? ' sel' : ''}`} onClick={() => go({ ...route, i: NONE, q: null })}>
          <span className="rv-name">No {itemWord(route.s)} (no primary)</span> <span className="rv-count">{countLabel(null, data.no_primary)}</span></button></li>}
        {data.items.slice(0, shown).map((x) => <li key={x.item_id}><ItemButton x={x} route={route} selRef={selRef} /></li>)}
      </ol>
      {data.items.length > shown && <button className="link" onClick={() => setShown((n) => n + 100)}>Show more ({data.items.length - shown} left)</button>}
    </>
  );
}

// ---------------------------------------------------------------- splitter
const WIDTH_KEY = 'cms.review.leftWidth';
function useSplitter() {
  const body = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(() => clampLeftWidth(Number(localStorage.getItem(WIDTH_KEY)) || null, window.innerWidth));
  useEffect(() => {   // keep it inside the limits when the window changes size
    const r = () => setWidth((w) => clampLeftWidth(w, window.innerWidth));
    window.addEventListener('resize', r);
    return () => window.removeEventListener('resize', r);
  }, []);
  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget, left = body.current?.getBoundingClientRect().left ?? 0;
    el.setPointerCapture(e.pointerId);
    document.body.classList.add('rv-resizing');
    let w = width;
    const move = (m: PointerEvent) => { w = clampLeftWidth(m.clientX - left, window.innerWidth); setWidth(w); };
    const up = () => {
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up);
      document.body.classList.remove('rv-resizing');
      localStorage.setItem(WIDTH_KEY, String(w));
    };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  };
  const reset = () => { localStorage.removeItem(WIDTH_KEY); setWidth(clampLeftWidth(null, window.innerWidth)); };
  return { body, width, down, reset };
}

// ---------------------------------------------------------------- right: the Achiever view (L4 + L5 of the chapter)
const ADV_PAGE = 100;
function AdvancedPanel({ route, data, total, scrollTo }: { route: R; data: Chapter; total: number; scrollTo: { item: string; n: number } | null }) {
  const [order, setOrder] = useState<{ question_id: string; item_id: string }[]>([]);
  const [cards, setCards] = useState<Map<string, Card>>(new Map());
  const [all, setAll] = useState<number | null>(null);
  const [ms, setMs] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const busy = useRef<Promise<number> | null>(null);
  const got = useRef(0);
  const numbers = useMemo(() => {
    const m = new Map<string, string>();
    for (const t of buildTree(data.rows, data.chapter)[0]?.topics ?? []) for (const { no, item } of t.items) m.set(item.item_id, no);
    return m;
  }, [data]);
  const rowOf = useMemo(() => new Map(data.rows.map((r) => [r.item_id, r])), [data]);
  /** Load the next page (one at a time); resolves to how many are loaded. */
  const more = useCallback(() => {
    if (busy.current) return busy.current;
    if (all !== null && got.current >= all) return Promise.resolve(got.current);
    const t = performance.now();
    busy.current = reviewChapterAdvanced(route.s, route.c, data.chapter, got.current, ADV_PAGE).then((r) => {
      if (got.current === 0) setMs(Math.round(performance.now() - t));
      got.current += r.order.length;
      setAll(r.total);
      setOrder((o) => [...o, ...r.order]);
      setCards((m) => { const x = new Map(m); for (const c of r.questions) x.set(c.question_id, c); return x; });
      return got.current;
    }).catch((e) => { setErr((e as Error).message); return got.current; }).finally(() => { busy.current = null; });
    return busy.current;
  }, [all, route.s, route.c, data.chapter]);
  useEffect(() => { void more(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // groups in left-list order (the server sends them in that order)
  const groups = useMemo(() => {
    const out: { item: string; ids: string[] }[] = [];
    for (const o of order) { const g = out[out.length - 1]; if (g && g.item === o.item_id) g.ids.push(o.question_id); else out.push({ item: o.item_id, ids: [o.question_id] }); }
    return out;
  }, [order]);

  // a micro-concept clicked on the left: load until its group is here, then scroll to it
  useEffect(() => {
    if (!scrollTo) return;
    let live = true;
    (async () => {
      let guard = 0;
      while (live && !document.getElementById(`adv-${scrollTo.item}`) && (all === null || got.current < all) && guard++ < 50) {
        const before = got.current; await more(); if (got.current === before) break;
        await new Promise((r) => setTimeout(r, 0));
      }
      if (live) document.getElementById(`adv-${scrollTo.item}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    })();
    return () => { live = false; };
  }, [scrollTo]); // eslint-disable-line react-hooks/exhaustive-deps

  const sentinel = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) void more(); }, { rootMargin: '800px' });
    io.observe(el);
    return () => io.disconnect();
  }, [more, order.length]);

  return (
    <div className="rv-item-panel">
      <div className="rv-item-head">
        <div className="rv-item-main">
          <div className="muted small">{data.rows[0]?.chapter ?? ''} · Achiever view</div>
          <h2>L4 and L5 questions <span className="muted small">grouped by {itemWord(route.s)}, in list order</span></h2>
          <div className="muted small">{countLabel(null, all ?? total)} of class {route.c} · {countLabel(groups.length, null, itemWord(route.s))}{all !== null && order.length < all ? ` so far (${order.length} of ${all} loaded)` : ''}{ms !== null && ` · ${ms} ms`}</div>
        </div>
      </div>
      {err && <p className="error">Couldn't load the questions: {err}</p>}
      {all === 0 && <p className="muted">No L4 or L5 questions of class {route.c} in this chapter.</p>}
      <div className="rv-cards">
        {groups.map((g) => {
          const row = rowOf.get(g.item);
          const cs = g.ids.map((id) => cards.get(id)).filter((c): c is Card => !!c);
          return (
            <section key={g.item} id={`adv-${g.item}`} className="rv-adv-group">
              <h3 className="rv-adv-head"><span className="rv-no">{numbers.get(g.item)}</span> {row?.name ?? g.item} <Id>{g.item}</Id>
                <span className="muted small"> · {countLabel(null, row?.n_adv ?? cs.length)} L4/L5</span></h3>
              {groupFamilies(cs).map((u) => <UnitView key={unitIds(u)[0]} u={u} highlight={null} />)}
            </section>
          );
        })}
      </div>
      {all !== null && order.length < all && <div ref={sentinel} className="muted small rv-more">Loading more…</div>}
    </div>
  );
}

// ---------------------------------------------------------------- search
function SearchBox({ route }: { route: R }) {
  const [text, setText] = useState('');
  const [res, setRes] = useState<SearchResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setRes(null); }, [route.s, route.c, route.ch, route.i, route.q]);
  const openQuestion = (h: SearchResult['questions'][number]) => { setRes(null); go({ s: h.subject, c: h.class, ch: null, i: h.item_id ?? NONE, q: h.question_id, adv: false }); };
  const openItem = (h: SearchResult['items'][number]) => {
    setRes(null);
    const c = h.mapped_classes.includes(route.c) ? route.c : h.mapped_classes[0] ?? h.concept_class ?? route.c;
    go({ s: h.subject, c, ch: null, i: h.item_id, q: null, adv: false });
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
const ATTR_LABEL: Record<string, string> = { type: 'Type', origin: 'Origin', ceiling: 'Ceiling', concept: 'Concept', concept_class: 'Concept class', kind: 'Kind',
  group_id: 'Group', row_class: 'Row class', chapter_role: 'Chapter role', core: 'Core', book: 'Book' };

function ItemPanel({ route, item, where, canPrev, canNext, onStep }: { route: R; item: ListItem | null; where: string; canPrev: boolean; canNext: boolean; onStep: (dir: 1 | -1) => void }) {
  const none = route.i === NONE;
  const [cards, setCards] = useState<Card[] | null>(null);
  const [total, setTotal] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [ms, setMs] = useState<number | null>(null);
  const [visible, setVisible] = useState(PAGE);
  const [info, setInfo] = useState(false);
  const subject = route.s;
  const id = none ? null : route.i!;
  const pageSize = none ? 50 : 500;

  const loadMore = async (from: number) => {
    const t = performance.now();
    const r = await itemQuestions(subject, id, route.c, from, pageSize);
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

  const name = none ? `No ${itemWord(subject)} (no primary)` : item?.name ?? route.i;
  const status = item?.status ?? null;
  const attrs = Object.entries(item?.attrs ?? {});
  return (
    <div className="rv-item-panel">
      <div className="rv-item-head">
        <div className="rv-item-main">
          <div className="muted small">{where}</div>
          <h2>{name} {id && <Id>{id}</Id>} {status && <span className={`badge ${status === 'active' ? 'ok' : status === 'retired' || status === 'rejected' ? 'failed' : 'running'}`}>{status}</span>}
            {id && <button className="rv-i" title="All stored attributes" aria-label={`Details of ${id}`} onClick={() => setInfo(true)}>i</button>}</h2>
          {item?.description && <p className="rv-desc">{item.description}</p>}
          {attrs.length > 0 && <div className="rv-attrs">{attrs.map(([k, v]) => <span key={k} className="chip"><span className="muted">{ATTR_LABEL[k] ?? k}:</span> {typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v)}</span>)}</div>}
          <div className="muted small">{cards ? `${countLabel(null, total)} of class ${route.c}` : 'Loading…'}{ms !== null && ` · ${ms} ms`}</div>
        </div>
        <span className="rv-arrows" title="Previous / next (keyboard ← →)">
          <button className="rv-arrow" aria-label={`Previous ${itemWord(subject)}`} disabled={!canPrev} onClick={() => onStep(-1)}>‹</button>
          <button className="rv-arrow" aria-label={`Next ${itemWord(subject)}`} disabled={!canNext} onClick={() => onStep(1)}>›</button>
        </span>
      </div>
      {err && <p className="error">Couldn't load the questions: {err}</p>}
      {cards && !cards.length && <p className="muted">No questions of class {route.c} have this as their primary.</p>}
      <div className="rv-cards">
        {units.slice(0, visible).map((u) => <UnitView key={unitIds(u)[0]} u={u} highlight={route.q} />)}
      </div>
      {cards && visible < units.length && <div ref={sentinel} className="muted small rv-more">Loading more…</div>}
      {none && cards && cards.length < total && <button className="link" onClick={() => void loadMore(cards.length)}>Load 50 more ({total - cards.length} left)</button>}
      {info && id && <ItemInfoModal subject={subject} item={id} onClose={() => setInfo(false)} />}
    </div>
  );
}

const unitIds = (u: Unit<Card>) => (u.kind === 'single' ? [u.card.question_id] : u.kind === 'family' ? [u.head.question_id, ...u.clones.map((c) => c.question_id)] : u.clones.map((c) => c.question_id));

function UnitView({ u, highlight }: { u: Unit<Card>; highlight: string | null }) {
  if (u.kind === 'single') return <QuestionCard c={u.card} highlight={highlight} />;
  if (u.kind === 'family') return (
    <div className="rv-family">
      <div className="rv-family-head">{isBookQuestion(u.head) ? 'Book question' : u.head.question_id} and its {u.clones.length} clone{u.clones.length === 1 ? '' : 's'}</div>
      <QuestionCard c={u.head} highlight={highlight} />
      {u.clones.map((c) => <QuestionCard key={c.question_id} c={c} highlight={highlight} clone />)}
    </div>
  );
  return (
    <div className="rv-family orphan">
      <div className="rv-family-head">{u.clones.length} clone{u.clones.length === 1 ? '' : 's'} of <a href={`#/q/${u.parentId}`}>{u.parentId}</a> (the original is not in this list)</div>
      {u.clones.map((c) => <QuestionCard key={c.question_id} c={c} highlight={highlight} clone />)}
    </div>
  );
}

const LETTERS = 'ABCD';
function QuestionCard({ c, highlight, clone }: { c: Card; highlight: string | null; clone?: boolean }) {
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
