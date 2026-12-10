import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { questionLevels, reviewOf, topicData, tree, type Chapter, type QuestionRow, type TopicReview, type TopicWithStats } from './api';
import { AddQuestionForm, BulkUpload, OriginFlags } from './AddQuestions';
import { buildSequence, extraAchievers, numbered, numbersOf, topicRole } from '../../shared/sequence.ts';
import { Id } from './Id';
import { ReviewControl, ReviewFilterSelect, RollUpIcon, TopicReviewIcon } from './ReviewStatus';
import {
  applyFilters, browseHash, catalogueClass, classesLabel, classesText, classParam, classSel, coreInAny, joinParam, listParam, topicCeiling, classFromId, conceptClassesByVersion, higherCount, matchesAny, showsAtLevel, splitLabel, valueCounts, FLAG_FILTERS, matchesReview, rollUp, type ReviewFilter, type RollUp, cloneGroups, countsLabel, distinctTexts, sameWording, type CloneInfo, gapLabel, groupBySet, involvementOf, mixLabel, NO_FILTERS, statusCountsLabel, statusLabel,
  subjectLabel, SUBJECTS, summarize, type Filters, type Subject,
} from './logic';
import { EditForm } from './EditForm';
import { CurriculumForm, type Kind } from './CurriculumForms';
import { QuestionDetail, type ReviewCommand } from './QuestionDetail';
import { CatalogueDetail, InlineDecide, ProposedChip } from './CatalogueDetail';
import { itemParam, parseItem, type CatKind } from './catalogueApi';
import { SourcesTab } from './Sources';
import { chapterSourceCount } from './sourcesApi';
import { rememberBrowse } from './Shell';
import { ScienceView } from './Science';
import { EnglishForm, EnglishTopicView } from './English';
import { ClassTag, LevelTag } from './Tags';
import { MultiSelect } from './MultiSelect';
import { clamp, Handle } from './Handle';
import type { WalkTopic } from './scienceLogic';
import { useViewPrefs } from './viewPrefs';
import { CRow, FiltersBar, ProposedDot, TopicHead } from './Middle';
import { chipsOf, countLine, detailsLine, reviewText } from './viewLogic';

type R = { subject: Subject; cls: string; strand: string | null; ch: string | null; topic: string | null; q: string | null; v: number | null; tab: 'types' | 'concepts' | 'sources' | 'content'; edit: boolean; row: string | null; chview: boolean;
  /** Q8: a catalogue item open in the right-hand pane (kind:id); a question and an item never show together */ item: string | null };
const SOURCE_LABEL: Record<string, string> = { ncert: 'NCERT', dav: 'DAV', ixl: 'IXL', imo: 'IMO', iso: 'ISO', ieo: 'IEO' };

// ---------------------------------------------------------------- small persisted preferences (best effort)
function usePref<T>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => { try { const s = localStorage.getItem(key); return s === null ? initial : JSON.parse(s) as T; } catch { return initial; } });
  const set = useCallback((x: T) => { setV(x); try { localStorage.setItem(key, JSON.stringify(x)); } catch { /* best effort */ } }, [key]);
  return [v, set];
}

// U11: pane widths and the pinned tree, remembered.
const PANES = { tree: 300, detail: 440 };
const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

export function Workspace(r: R) {
  const [data, setData] = useState<Awaited<ReturnType<typeof tree>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [gapsOnly, setGapsOnly] = useState(false);
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>('all');
  // R1: core topics only unless extra ones (from a lower / higher class) are asked for
  const [extra, setExtra] = usePref('cms.extraTopics', false);
  // Q1 (15 Nov 2026): also show a topic's questions whose Level is above the class (off by default; Levels never change)
  const [higher, setHigher] = usePref('cms.higherLevels', false);
  const [levels, setLevels] = useState<Map<string, number[]> | null>(null);
  const [openState, setOpenState] = usePref<Record<string, boolean>>('cms.treeOpen', {});
  const [panes, setPanes] = usePref('cms.panes', { tree: PANES.tree, detail: PANES.detail, pinned: true });
  const [overlay, setOverlay] = useState(false);
  const [reload, setReload] = useState(0);
  const [order, setOrder] = useState<string[]>([]);
  const [command, setCommand] = useState<ReviewCommand | null>(null);
  // Q5 (15 Nov 2026): the selected classes ([] = all), strands and chapters (each may be several)
  const sel = useMemo(() => classSel(r.cls), [r.cls]);
  const single = sel.length === 1 ? sel[0]! : null;
  const strandSel = useMemo(() => listParam(r.strand), [r.strand]);
  const chSel = useMemo(() => listParam(r.ch), [r.ch]);
  useEffect(() => { rememberBrowse(browseHash(r)); });
  useEffect(() => {
    setData(null); setError(null);
    tree(r.subject, r.cls).then(setData).catch((e) => setError(e.message));
  }, [r.subject, r.cls]);
  useEffect(() => { if (reload) tree(r.subject, r.cls).then(setData).catch(() => {}); }, [reload]); // refresh counts quietly
  // Q1: the levels behind the "+ N higher" counts, only while the box is ticked (best effort: counts stay plain if it fails)
  useEffect(() => { setLevels(null); }, [r.subject]);
  useEffect(() => {
    if (!higher || r.cls === 'all') return;
    questionLevels(r.subject).then(setLevels).catch(() => setLevels(new Map()));
  }, [higher, r.subject, r.cls === 'all', reload]); // eslint-disable-line react-hooks/exhaustive-deps
  const showHigher = higher && r.cls !== 'all';
  const higherOf = useCallback((t: { topic_id: string; classes: number[] }) => (showHigher && levels ? higherCount(levels.get(t.topic_id), topicCeiling(t.classes, sel)) : 0), [showHigher, levels, sel]);

  const go = useCallback((patch: Partial<R>) => {
    const next = { ...r, ...patch };
    // Q8: opening a question closes the item pane, and the other way round; another topic closes both
    if (patch.q) next.item = null;
    if (patch.item) { next.q = null; next.v = null; next.edit = false; }
    if ('topic' in patch && patch.topic !== r.topic && !('item' in patch)) next.item = null;
    location.hash = browseHash(next);
  }, [r.subject, r.cls, r.strand, r.ch, r.topic, r.q, r.v, r.tab, r.edit, r.row, r.chview, r.item]); // eslint-disable-line react-hooks/exhaustive-deps
  // Q8 / Q9: an item decided in the pane or on a header; the topic view updates its headers in place
  const [decided, setDecided] = useState<{ kind: CatKind; id: string; status: string; n: number } | null>(null);
  const openItem = useCallback((kind: CatKind, id: string) => go({ item: itemParam(kind, id) }), [go]);
  const item = parseItem(r.item);
  const topic = data?.topics.find((t) => t.topic_id === r.topic) ?? null;
  const step = useCallback((d: 1 | -1) => {
    if (!order.length) return;
    const i = r.q ? order.indexOf(r.q) : -1;
    const next = order[Math.min(order.length - 1, Math.max(0, i < 0 ? 0 : i + d))];
    if (next && next !== r.q) go({ q: next, v: null, edit: false });
  }, [order, r.q, go]);

  // Keyboard: A approve · R reject · F needs review · ↓↑ (or J/K) next/previous · [ toggles the tree.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target) || r.edit) return;
      if (e.key === '[') { e.preventDefault(); setPanes({ ...panes, pinned: !panes.pinned }); setOverlay(false); return; }
      if (e.key === 'ArrowDown' || e.key === 'j') { e.preventDefault(); step(1); return; }
      if (e.key === 'ArrowUp' || e.key === 'k') { e.preventDefault(); step(-1); return; }
      if (!r.q || r.v || r.item) return; // never approve a question while a catalogue item is open
      const kind = ({ a: 'approve', r: 'reject', f: 'flag' } as const)[e.key.toLowerCase() as 'a' | 'r' | 'f'];
      if (kind) { e.preventDefault(); setCommand({ kind, n: Date.now() }); }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [step, r.q, r.v, r.edit, r.item, panes, setPanes]);

  // R1: the topics this class shows (core, plus extra ones when asked); the selected topic always shows
  // 0034: an Achievers row of a chapter that is in this class only through links is extra too
  const extraAch = useMemo(() => extraAchievers(data?.topics ?? []), [data]);
  // Q5: core in ANY selected class
  const isCoreHere = useCallback((t: TopicWithStats) => coreInAny(t, sel, extraAch), [sel, extraAch]);
  const shownTopics = useMemo(() => (data?.topics ?? []).filter((t) => r.cls === 'all' || extra || isCoreHere(t) || t.topic_id === r.topic), [data, r.cls, extra, r.topic, isCoreHere]);
  const nExtra = useMemo(() => (r.cls === 'all' ? 0 : (data?.topics ?? []).filter((t) => !isCoreHere(t)).length), [data, r.cls, isCoreHere]);
  const chapterOf = useMemo(() => new Map((data?.chapters ?? []).map((c) => [c.chapter_id, c])), [data]);
  // Sequencing (13 Nov 2026): the class's stored order and its numbers (1. / 1.2 / 1.2.3); none for "All classes"
  // numbers only when exactly one class is selected (as with All classes, several classes are unnumbered)
  const seq = useMemo(() => (data && single !== null
    ? numbersOf(buildSequence(single, data.strands, data.chapters, data.topics, data.orders, { includeExtra: true })) : null), [data, single]);
  const { strands, chapters } = useMemo(() => {
    if (!data) return { strands: [], chapters: [] };
    const n = new Map<string, number>(); const h = new Map<string, number>();
    for (const t of shownTopics) { n.set(t.chapter_id, (n.get(t.chapter_id) ?? 0) + (t.stats?.n_questions ?? 0)); h.set(t.chapter_id, (h.get(t.chapter_id) ?? 0) + higherOf(t)); }
    const rank = (m: Map<string, number> | undefined, id: string) => m?.get(id) ?? 1e9;
    const chs = data.chapters.filter((c) => n.has(c.chapter_id)).map((c) => ({ ...c, n: n.get(c.chapter_id)!, h: h.get(c.chapter_id) ?? 0 }))
      .sort((a, b) => rank(seq?.chapterRank, a.chapter_id) - rank(seq?.chapterRank, b.chapter_id) || a.sort - b.sort);
    const sts = data.strands.filter((s) => chs.some((c) => c.strand_id === s.strand_id))
      .sort((a, b) => rank(seq?.strandRank, a.strand_id) - rank(seq?.strandRank, b.strand_id) || a.sort - b.sort);
    return { strands: sts, chapters: chs.filter((c) => !strandSel.length || strandSel.includes(c.strand_id)) };
  }, [data, shownTopics, strandSel, seq, higherOf]);
  // Review roll-ups per chapter and strand within this class: core topics only (extra rows ignored)
  const rolls = useMemo(() => {
    const ch = new Map<string, RollUp>(); const st = new Map<string, RollUp>();
    if (!data) return { ch, st };
    const items = data.topics.map((t) => ({ t, x: { status: reviewOf(data.reviews, t.topic_id), core: isCoreHere(t), active: t.status === 'active', achievers: t.topic_kind === 'achievers' } }));
    for (const c of data.chapters) ch.set(c.chapter_id, rollUp(items.filter((i) => i.t.chapter_id === c.chapter_id).map((i) => i.x)));
    for (const x of data.strands) { const ids = new Set(data.chapters.filter((c) => c.strand_id === x.strand_id).map((c) => c.chapter_id)); st.set(x.strand_id, rollUp(items.filter((i) => ids.has(i.t.chapter_id)).map((i) => i.x))); }
    return { ch, st };
  }, [data, r.cls, isCoreHere]);
  // R3: every branch is open by default (Sambit, 13 Nov); a branch closed with its arrow stays closed (remembered)
  const selChapter = topicChapter(data?.topics, r.topic);
  // a newly selected topic re-opens its branch even if it was closed before
  useEffect(() => {
    if (!selChapter) return;
    const st = chapterOf.get(selChapter)?.strand_id;
    if (openState[selChapter] === false || (st && openState[st] === false)) setOpenState({ ...openState, [selChapter]: true, ...(st ? { [st]: true } : {}) });
  }, [r.topic, selChapter]); // eslint-disable-line react-hooks/exhaustive-deps
  const isOpen = (id: string) => openState[id] ?? true;
  const toggle = (id: string) => setOpenState({ ...openState, [id]: !isOpen(id) });

  const treeEl = (
    <>
      <div className="tree-head">
        <span className="eyebrow">Strands · chapters · topics</span>
        <button className="pin" title={panes.pinned ? 'Unpin: fold the tree into a rail ([)' : 'Pin the tree open ([)'} aria-pressed={panes.pinned}
          onClick={() => { setPanes({ ...panes, pinned: !panes.pinned }); setOverlay(false); }}>{panes.pinned ? '⇤ Unpin' : '📌 Pin'}</button>
      </div>
      <div className="tree-toggles">
        <button className={`pill small ${gapsOnly ? 'on' : ''}`} aria-pressed={gapsOnly} onClick={() => setGapsOnly(!gapsOnly)}>Gaps only</button>
        <ReviewFilterSelect value={reviewFilter} onChange={setReviewFilter} />
      </div>
      {error && <p className="error">Couldn't load topics: {error}</p>}
      {!data && !error && <p className="muted">Loading…</p>}
      {data && <Tree strands={strands.filter((x) => !strandSel.length || strandSel.includes(x.strand_id))} chapters={chapters.filter((c) => !chSel.length || chSel.includes(c.chapter_id))} topics={shownTopics} extraAch={extraAch} sel={sel} higherOf={higherOf} showHigher={showHigher}
        selected={r.topic} gapsOnly={gapsOnly} seq={seq} reviews={data.reviews} reviewFilter={reviewFilter} rolls={rolls} isOpen={isOpen} onToggle={toggle} onPick={(t) => { setOverlay(false); go({ topic: t, q: null, v: null, row: null, chview: false }); }}
        onChapterView={r.subject === 'science' ? (ch) => { setOverlay(false); go({ ch, topic: null, q: null, v: null, row: null, chview: true }); } : undefined} chview={r.chview ? r.ch : null} />}
    </>
  );

  const itemPane = item ? <CatalogueDetail key={r.item!} kind={item.kind} id={item.id} where="in Browse"
    onDecided={(kind, id, status) => setDecided({ kind, id, status, n: Date.now() })} onOpenItem={openItem}
    onOpenQuestion={(q) => go({ q, v: null, edit: false })} onClose={() => go({ item: null })} /> : null;
  const qDetail = r.q ? <QuestionDetail id={r.q} versionNo={r.v} reloadKey={reload} onVersion={(v) => go({ v })} onEdit={() => go({ edit: true, v: null })}
    onChanged={() => setReload((x) => x + 1)} command={command} onAdvance={() => step(1)} /> : null;
  // Science (Sambit, 14 Nov 2026): tree | content | questions — the question detail opens in the right column, no fourth column
  const sciLayout = r.subject === 'science';
  const style = { '--tree-w': `${panes.pinned ? panes.tree : 34}px`, '--detail-w': `${panes.detail}px` } as CSSProperties;
  return (
    <div className="workspace">
      <div className="ws-bar">
        <MultiSelect label="Class" className="ws-class" allText="All classes" options={[1, 2, 3, 4, 5, 6].map((c) => ({ value: String(c), label: `Class ${c}` }))}
          selected={sel.map(String)} onChange={(v) => go({ cls: classParam(v.map(Number)), topic: null, q: null, v: null })} />
        <label className="sr-only" htmlFor="ws-subject">Subject</label>
        <select id="ws-subject" value={r.subject} onChange={(e) => go({ subject: e.target.value as Subject, ch: null, topic: null, q: null, v: null })}>
          {SUBJECTS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
        </select>
        <MultiSelect label="Strand" allText="All strands" options={strands.map((x) => ({ value: x.strand_id, label: numbered(seq?.strand.get(x.strand_id), x.name, 'strand') }))}
          selected={strandSel} onChange={(v) => go({ strand: joinParam(v), ch: joinParam(chSel.filter((id) => !v.length || v.includes(chapterOf.get(id)?.strand_id ?? ''))), topic: null, q: null, v: null })} />
        <MultiSelect label="Chapter" className="chapter-select" allText="All chapters"
          options={chapters.map((c) => ({ value: c.chapter_id, label: `${numbered(seq?.chapter.get(c.chapter_id), c.name)} · ${c.chapter_id} · ${splitLabel(c.n, c.h, showHigher)} Q${c.n + c.h === 1 ? '' : 's'}` }))}
          selected={chSel} onChange={(v) => go({ ch: joinParam(v), topic: null, q: null, v: null, chview: false })} />
        {r.cls !== 'all' && <label className="check small extra-toggle" title={`Topics whose home class is another class but that are also taught in ${classesText(sel)}`}>
          <input type="checkbox" checked={extra} onChange={(e) => setExtra(e.target.checked)} /> Include extra topics (lower / higher class){nExtra ? <span className="muted"> · {nExtra}</span> : null}</label>}
        {r.cls !== 'all' && <label className="check small extra-toggle" title={`Also show each topic's questions whose Level is above ${sel.length > 1 ? 'the highest selected class the topic is in' : `Class ${r.cls}`}, tagged "above class". Levels are never changed.`}>
          <input type="checkbox" checked={higher} onChange={(e) => setHigher(e.target.checked)} /> Show higher-level questions{showHigher && levels ? <span className="muted"> · {shownTopics.reduce((x, t) => x + higherOf(t), 0)}</span> : null}</label>}
        <span className="spacer" />
        <ModeSwitch />
        <KeysHelp />
      </div>
      <div className={`ws-cols ${panes.pinned ? '' : 'unpinned'} ${sciLayout ? 'sci-layout' : ''}`} style={style}>
        {panes.pinned ? <nav className="ws-tree" aria-label="Chapters and topics">{treeEl}</nav> : (
          <nav className="ws-rail" aria-label="Chapters and topics">
            <button className="rail-btn" title="Show the topic tree ([)" onClick={() => setOverlay(!overlay)}>☰<span>Topics</span></button>
            {overlay && <div className="ws-tree overlay" style={{ width: panes.tree }}>{treeEl}</div>}
          </nav>
        )}
        <Handle side="tree" disabled={!panes.pinned} onDrag={(dx) => setPanes({ ...panes, tree: clamp(panes.tree + dx, 200, 560) })} onReset={() => setPanes({ ...panes, tree: PANES.tree })} />
        <section className="ws-main" aria-label="Questions">
          {r.edit && r.q ? (r.subject === 'grammar'
              ? <EnglishForm key={r.q} questionId={r.q} onDone={(saved) => { go({ edit: false, v: null }); if (saved) setReload((x) => x + 1); }} />
              : <EditForm key={r.q} questionId={r.q} onDone={(saved) => { go({ edit: false, v: null }); if (saved) setReload((x) => x + 1); }} />)
            : r.chview && r.ch && !r.topic && r.subject === 'science' ? (!data ? <p className="muted">Loading…</p> : <ChapterView key={r.ch} walkScope={{ topics: walkTopics(shownTopics, seq, r.ch!, sel), higher: showHigher }} r={r} go={go} higher={showHigher} ceiling={sel.length ? Math.max(...sel) : null} data={data} seq={seq} reload={reload} onOrder={setOrder} detail={qDetail} />)
            : !r.topic ? <Pick subject={r.subject} sel={sel} ch={chSel.length === 1 ? chapters.find((c) => c.chapter_id === chSel[0]) : undefined}
                n={data ? shownTopics.filter((t) => (!chSel.length || chSel.includes(t.chapter_id)) && (!strandSel.length || strandSel.includes(chapterOf.get(t.chapter_id)?.strand_id ?? ''))).length : undefined} />
            : !data ? <p className="muted">Loading…</p>
            : !topic ? <p>Topic {r.topic} isn't in {subjectLabel(r.subject)}{r.cls !== 'all' ? ` ${classesText(sel)}` : ''}. <a href={browseHash({ ...r, cls: 'all' })}>Look in all classes</a></p>
            // English E4: the English topic view (same tree, pinning and detail splitter as Math)
            : r.subject === 'grammar' ? <EnglishTopicView key={topic.topic_id} topic={topic} no={seq?.topic.get(topic.topic_id) ?? null} chapterNo={seq?.chapter.get(topic.chapter_id) ?? null}
                chapter={data.chapters.find((c) => c.chapter_id === topic.chapter_id)} review={data.reviews.get(topic.topic_id)} tab={r.tab} q={r.q} reload={reload}
                ceiling={topicCeiling(topic.classes, sel)} higher={showHigher} go={go} onOrder={setOrder} onChanged={() => setReload((x) => x + 1)} />
            : <TopicView key={topic.topic_id} walkScope={{ topics: walkTopics(shownTopics, seq, topic.chapter_id, sel), higher: showHigher }} reload={reload} higher={showHigher} ceiling={topicCeiling(topic.classes, sel)} decided={decided} onOpenItem={openItem} selItem={r.item} topic={topic} no={seq?.topic.get(topic.topic_id) ?? null} chapterNo={seq?.chapter.get(topic.chapter_id) ?? null} review={data.reviews.get(topic.topic_id)} chapter={data.chapters.find((c) => c.chapter_id === topic.chapter_id)} r={r} go={go} onOrder={setOrder} onChanged={() => setReload((x) => x + 1)} detail={qDetail} />}
        </section>
        {!sciLayout && <>
          <Handle side="detail" onDrag={(dx) => setPanes({ ...panes, detail: clamp(panes.detail - dx, 320, 900) })} onReset={() => setPanes({ ...panes, detail: PANES.detail })} />
          <aside className="ws-detail" aria-label="Question detail">
            {itemPane ?? qDetail ?? <p className="muted">Select a question to see it here.</p>}
          </aside>
        </>}
      </div>
    </div>
  );
}

/** Clean reading view §1: Read / Edit (default Read; the add, edit and decide actions show only in Edit). Remembered per user. */
export function ModeSwitch() {
  const { mode, setMode } = useViewPrefs();
  return (
    <span className="seg" role="group" aria-label="Read or Edit mode">
      {(['read', 'edit'] as const).map((m) => <button key={m} type="button" className={mode === m ? 'on' : ''} aria-pressed={mode === m}
        title={m === 'read' ? 'Read: a clean view; actions are folded away' : 'Edit: add, edit and decide actions on the topic, rows and proposals'}
        onClick={() => setMode(m)}>{m === 'read' ? 'Read' : 'Edit'}</button>)}
    </span>
  );
}

/** The keyboard shortcuts, behind "?" (Escape or a click outside closes it). */
function KeysHelp() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <span className="keys-help" ref={box}>
      <button type="button" className={`help-btn ${open ? 'on' : ''}`} aria-expanded={open} aria-label="Keyboard shortcuts" title="Keyboard shortcuts" onClick={() => setOpen(!open)}>?</button>
      {open && <div className="info-panel keys-panel small" role="dialog" aria-label="Keyboard shortcuts in Browse">
        <div className="eyebrow">Keyboard shortcuts in Browse</div>
        <dl className="kv one">
          <div><dt><kbd>A</kbd></dt><dd>Approve the open question</dd></div>
          <div><dt><kbd>R</kbd></dt><dd>Reject… (asks why)</dd></div>
          <div><dt><kbd>F</kbd></dt><dd>Needs review…</dd></div>
          <div><dt><kbd>↓</kbd> <kbd>↑</kbd> (<kbd>J</kbd> <kbd>K</kbd>)</dt><dd>Next / previous question (inside an open row: that row's questions)</dd></div>
          <div><dt><kbd>←</kbd> <kbd>→</kbd></dt><dd>Science: previous / next in the chapter</dd></div>
          <div><dt><kbd>[</kbd></dt><dd>Pin / unpin the topic tree</dd></div>
          <div><dt><kbd>Esc</kbd></dt><dd>Close this, a popover or a reason box</dd></div>
        </dl>
      </div>}
    </span>
  );
}

function Pick({ subject, sel, ch, n }: { subject: Subject; sel: number[]; ch?: Chapter & { n: number }; n?: number }) {
  return (
    <div className="empty">
      <h1>{subjectLabel(subject)} · {classesText(sel)}</h1>
      {ch && <div className="chapter-name">Chapter {ch.name} <Id>{ch.chapter_id}</Id></div>}
      <p className="muted">{n === undefined ? 'Loading…' : `${n} topics. Pick one on the left.`}</p>
    </div>
  );
}

/** Science has no Simple / Medium / Complex mix (it has tiers L1–L3, shown in the topic view): just the count, no level gap.
 *  English E4: neither has English (Math difficulty is hidden; its levels and coverage are in the topic view). */
const isScience = (t: { chapter_id: string }) => t.chapter_id.startsWith('SC') || t.chapter_id.startsWith('GC');
const topicGap = (t: TopicWithStats) => (isScience(t) ? null : gapLabel(t.stats));
const topicCounts = (t: TopicWithStats) => (isScience(t) ? (t.stats?.n_questions ? qsLabel(t.stats.n_questions) : 'no questions') : countsLabel(t.stats));
const topicChapter = (topics: TopicWithStats[] | undefined, id: string | null) => (id ? topics?.find((t) => t.topic_id === id)?.chapter_id ?? null : null);
const qsLabel = (n: number) => `${n} Q${n === 1 ? '' : 's'}`;

/** R3: Strand ▸ Chapter ▸ Topic; each branch opens and closes with the arrow on its left. */
function Tree({ strands, chapters, topics, extraAch, sel, higherOf, showHigher, selected, gapsOnly, seq, reviews, reviewFilter, rolls, isOpen, onToggle, onPick, onChapterView, chview }: {
  strands: { strand_id: string; name: string }[]; chapters: Chapter[]; seq: ReturnType<typeof numbersOf> | null; topics: TopicWithStats[]; /** 0034 */ extraAch: Set<string>; /** Q5: selected classes ([] = all) */ sel: number[]; selected: string | null;
  /** Q1: questions above the class, per topic (0 when the box is off) */ higherOf: (t: TopicWithStats) => number; showHigher: boolean;
  gapsOnly: boolean; reviews: Map<string, TopicReview>; reviewFilter: ReviewFilter; rolls: { ch: Map<string, RollUp>; st: Map<string, RollUp> }; isOpen: (id: string) => boolean; onToggle: (id: string) => void; onPick: (t: string) => void;
  /** Science: open the chapter view (all topics of the chapter) */ onChapterView?: (chapterId: string) => void; chview?: string | null;
}) {
  const visible = topics.filter((t) => t.status === 'active' || t.topic_id === selected)
    .filter((t) => !gapsOnly || topicGap(t) || t.topic_id === selected)
    .filter((t) => matchesReview(reviewFilter, reviewOf(reviews, t.topic_id)) || t.topic_id === selected);
  const byChapter = new Map<string, TopicWithStats[]>();
  for (const t of visible) byChapter.set(t.chapter_id, [...(byChapter.get(t.chapter_id) ?? []), t]);
  const shown = chapters.filter((c) => byChapter.has(c.chapter_id));
  if (!shown.length) return <p className="muted">{reviewFilter !== 'all' ? 'No topics with this review status.' : gapsOnly ? 'No gaps: every topic with questions has all 3 levels.' : 'No topics.'}</p>;
  const total = (ts: TopicWithStats[]) => ts.reduce((n, t) => n + (t.stats?.n_questions ?? 0), 0);
  const meta = (ts: TopicWithStats[]) => {
    const n = total(ts), h = ts.reduce((x, t) => x + higherOf(t), 0);
    return `${ts.length} topic${ts.length === 1 ? '' : 's'} · ${splitLabel(n, h, showHigher)} Q${n + h === 1 ? '' : 's'}`;
  };
  const arrow = (id: string) => <span className="tree-arrow" aria-hidden>{isOpen(id) ? '▾' : '▸'}</span>;
  const chapterEl = (c: Chapter) => {
    const ts = byChapter.get(c.chapter_id)!.sort((a, b) => (seq ? (seq.topicRank.get(a.topic_id) ?? 1e9) - (seq.topicRank.get(b.topic_id) ?? 1e9) : 0) ||
      (a.topic_kind === 'achievers' ? 1 : 0) - (b.topic_kind === 'achievers' ? 1 : 0) || a.class - b.class || (a.seq ?? 999) - (b.seq ?? 999) || a.topic_id.localeCompare(b.topic_id));
    const open = isOpen(c.chapter_id);
    return (
      <div key={c.chapter_id} className="tree-chapter">
        <button className="tree-branch tree-chapter-name chapter-name" aria-expanded={open} onClick={() => onToggle(c.chapter_id)}>
          {arrow(c.chapter_id)}<span className="tb-name">{numbered(seq?.chapter.get(c.chapter_id), c.name)} <Id>{c.chapter_id}</Id><RollUpIcon r={rolls.ch.get(c.chapter_id)} /></span><span className="tb-meta">{meta(ts)}</span>
        </button>
        {onChapterView && <button className={`link small chview-link ${chview === c.chapter_id ? 'on' : ''}`} onClick={() => onChapterView(c.chapter_id)} title="All topics of this chapter: content rows and questions">Chapter view</button>}
        {open && <div className="tree-kids">{ts.map((t) => {
          const gap = topicGap(t);
          // Q5: core if core in any selected class; else its role in the highest selected class it is in
          const role = !sel.length || coreInAny(t, sel, extraAch) ? 'core' : topicRole(t, topicCeiling(t.classes, sel)!, topics, extraAch);
          return (
            <button key={t.topic_id} className={`tree-topic role-${role} ${t.topic_id === selected ? 'sel' : ''} ${t.topic_kind === 'achievers' ? 'ach' : ''}`} onClick={() => onPick(t.topic_id)}
              ref={t.topic_id === selected ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}>
              <span className="tt-name"><TopicReviewIcon status={reviewOf(reviews, t.topic_id)} />{t.topic_kind === 'achievers' ? t.name : <>{numbered(seq?.topic.get(t.topic_id), t.name)} <Id>{t.topic_id}</Id></>}{sel.length !== 1 && <span className="cls"> · C{t.class}</span>}
                {role !== 'core' && t.topic_kind !== 'achievers' && <span className={`role-tag ${role}`}> from Class {t.class}</span>}<ClassesPill classes={t.classes} /></span>
              <span className="tt-meta">{topicCounts(t)}{higherOf(t) > 0 && <span className="higher-n" title="Questions whose Level is above this class (shown because Show higher-level questions is on)"> + {higherOf(t)} higher</span>}{gap && <span className="gap"> · ⚠ {gap}</span>}</span>
            </button>
          );
        })}</div>}
      </div>
    );
  };
  return (
    <>
      {strands.filter((x) => shown.some((c) => c.strand_id === x.strand_id)).map((x) => {
        const chs = shown.filter((c) => c.strand_id === x.strand_id);
        const open = isOpen(x.strand_id);
        return (
          <div key={x.strand_id} className="tree-strand">
            <button className="tree-branch tree-strand-name" aria-expanded={open} onClick={() => onToggle(x.strand_id)}>
              {arrow(x.strand_id)}<span className="tb-name">{numbered(seq?.strand.get(x.strand_id), x.name, 'strand')}<RollUpIcon r={rolls.st.get(x.strand_id)} /></span><span className="tb-meta">{meta(chs.flatMap((c) => byChapter.get(c.chapter_id)!))}</span>
            </button>
            {open && <div className="tree-kids">{chs.map(chapterEl)}</div>}
          </div>
        );
      })}
    </>
  );
}

/** U7: which groups are open, per topic and tab; collapsed by default; remembered. */
function useOpenGroups(topicId: string, tab: string) {
  const key = `cms.open.${topicId}.${tab}`;
  const [open, setOpenState] = useState<Set<string>>(() => { try { return new Set(JSON.parse(localStorage.getItem(key) ?? '[]') as string[]); } catch { return new Set(); } });
  const setOpen = useCallback((s: Set<string>) => { setOpenState(s); try { localStorage.setItem(key, JSON.stringify([...s])); } catch { /* best effort */ } }, [key]);
  useEffect(() => { try { setOpenState(new Set(JSON.parse(localStorage.getItem(key) ?? '[]') as string[])); } catch { setOpenState(new Set()); } }, [key]);
  return [open, setOpen] as const;
}

function TopicView({ topic, no, chapterNo, review, chapter, r, go, reload, higher, ceiling, decided, onOpenItem, selItem, onOrder, onChanged, detail, walkScope }: { topic: TopicWithStats; /** Q38 PR 4 (b) */ walkScope: { topics: WalkTopic[]; higher: boolean }; /** Q1 */ higher: boolean; /** Q5: the highest selected class the topic is in (null = all classes) */ ceiling: number | null;
  /** Q8 / Q9 */ decided: { kind: CatKind; id: string; status: string; n: number } | null; onOpenItem: (kind: CatKind, id: string) => void; selItem: string | null; no?: string | null; chapterNo?: string | null; review?: TopicReview; chapter?: Chapter; r: R; go: (p: Partial<R>) => void; reload: number; onOrder: (ids: string[]) => void; onChanged: () => void; detail: ReactNode }) {
  // D5: the add / edit form open on this topic (one at a time)
  const [form, setForm] = useState<{ kind: Kind; id: string | null; fixed?: Record<string, unknown> } | null>(null);
  // 13 Nov 2026: add a question by hand or bulk-upload an Excel file (this topic only; no AI)
  const [adding, setAdding] = useState<'form' | 'upload' | null>(null);
  const edit_ = (kind: Kind, id: string | null, fixed?: Record<string, unknown>) => (e?: { stopPropagation: () => void }) => { e?.stopPropagation(); setForm({ kind, id, fixed }); };
  const [data, setData] = useState<Awaited<ReturnType<typeof topicData>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [conceptCls, setConceptCls] = useState<string[]>([]);
  const [levelSel, setLevelSel] = useState<string[]>([]);
  const [setting, setSetting] = useState('all');
  const [nSources, setNSources] = useState<number | null>(null);
  const science = topic.chapter_id.startsWith('SC');
  const tab = r.tab === 'concepts' ? 'concepts' : 'types';
  const [open, setOpen] = useOpenGroups(topic.topic_id, tab);
  useEffect(() => {
    setError(null);
    topicData(topic.topic_id).then(setData).catch((e) => setError(e.message));
  }, [topic.topic_id, reload]);
  // Q8 / Q9: a decision updates the header in place (Proposed → Approved / Rejected), no reload
  const [justDecided, setJustDecided] = useState<Map<string, string>>(new Map());
  const patchStatus = useCallback((kind: CatKind, id: string, status: string) => {
    setData((d) => (!d ? d : kind === 'pattern' ? { ...d, patterns: d.patterns.map((p) => (p.pattern_id === id ? { ...p, status } : p)) }
      : kind === 'typical_set' ? { ...d, sets: d.sets.map((x) => (x.typical_set_id === id ? { ...x, status } : x)) }
      : kind === 'concept' ? { ...d, concepts: d.concepts.map((c) => (c.concept_id === id ? { ...c, status } : c)) } : d));
    setJustDecided((m) => new Map(m).set(`${kind}:${id}`, status));
  }, []);
  useEffect(() => { if (decided) patchStatus(decided.kind, decided.id, decided.status); }, [decided, patchStatus]);
  const statusBadge = (kind: CatKind, id: string) => { const s = justDecided.get(`${kind}:${id}`); return s && s !== 'proposed' ? <span className={`tag ${s === 'active' ? 'created' : 'blocked'}`}>{s === 'active' ? 'Approved' : 'Rejected'}</span> : null; };
  useEffect(() => { setNSources(null); chapterSourceCount(topic.chapter_id).then(setNSources).catch(() => setNSources(null)); }, [topic.chapter_id]);

  const sources = Object.entries(topic.source_flags ?? {}).map(([k, v]) => `${SOURCE_LABEL[k] ?? k.toUpperCase()} ${v}`).join(' · ');
  const s = topic.stats;
  const filtered = filters.difficulty !== 'all' || filters.status !== 'all' || filters.bank !== 'all' || (filters.flag ?? 'all') !== 'all' || conceptCls.length > 0 || levelSel.length > 0;
  // D3: in class N, only questions whose level ≤ N (lower levels are revision here); Q1: higher ones too when asked
  const inClass = useMemo(() => (data ? data.questions.filter((q) => showsAtLevel(q.effective_level, ceiling, higher)) : []), [data, ceiling, higher]);
  // Q6 (15 Nov 2026): Concept class (any of the question's concepts) and Question Level, both multi-select; nothing ticked = all
  const classesOfVersion = useMemo(() => {
    if (!data) return new Map<number, Set<number>>();
    const cls = new Map(data.concepts.map((c) => [c.concept_id, catalogueClass(c.concept_id, c.class)]));
    return conceptClassesByVersion(data.versionConcepts, (id) => cls.get(id) ?? classFromId(id));
  }, [data]);
  const conceptClassOptions = useMemo(() => [...valueCounts(inClass, (q) => classesOfVersion.get(q.version_id) ?? [])].sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([v, n]) => ({ value: v, label: `Class ${v}`, count: n })), [inClass, classesOfVersion]);
  const levelOptions = useMemo(() => [...valueCounts(inClass, (q) => [q.effective_level])].sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([v, n]) => ({ value: v, label: `Level ${v}`, count: n })), [inClass]);
  const qs = useMemo(() => applyFilters(inClass, filters).filter((q) => setting === 'all' || (setting === 'none' ? !q.setting_id : q.setting_id === setting))
    .filter((q) => matchesAny(conceptCls.map(Number), classesOfVersion.get(q.version_id) ?? []) && matchesAny(levelSel.map(Number), [q.effective_level])),
  [inClass, filters, setting, conceptCls, levelSel, classesOfVersion]);
  // D8c: clones sit together inside each pattern
  const { groups, clones } = useMemo(() => {
    const info = new Map<string, CloneInfo>();
    const gs = data ? groupBySet(qs, data.sets.filter((x) => x.topic_id === topic.topic_id).map((x) => x.typical_set_id)).map((g) => ({
      ...g, patterns: g.patterns.map((p) => { const c = cloneGroups(p.questions); c.info.forEach((v, k) => info.set(k, v)); return { ...p, questions: c.ordered }; }),
    })) : [];
    return { groups: gs, clones: info };
  }, [data, qs, topic.topic_id]);
  const nGroups = useMemo(() => new Set(inClass.filter((q) => q.bank === 'production' && !q.retired_at).map((q) => q.clone_key ?? `solo:${q.question_id}`)).size, [inClass]);
  const nRevision = ceiling === null ? 0 : inClass.filter((q) => q.effective_level < ceiling).length;
  const aboveClass = ceiling === null || !data ? 0 : data.questions.filter((q) => q.effective_level > ceiling).length;
  const hiddenHigher = higher ? 0 : aboveClass;
  const settingsUsed = useMemo(() => (data ? [...data.settings.values()].sort((a, b) => a.name.localeCompare(b.name)) : []), [data]);
  const conceptGroups = useMemo(() => (data ? conceptLists(data, new Set(qs.map((q) => q.question_id))) : []), [data, qs]);

  // the display order (for ↓↑), and the group each question is in (to open it when selected)
  const lists = useMemo(() => (tab === 'types'
    ? groups.map((g) => ({ id: g.setId ?? 'none', ids: g.patterns.flatMap((p) => p.questions.map((q) => q.question_id)) }))
    : conceptGroups.map((g) => ({ id: g.concept.concept_id, ids: g.qs.map((x) => x.q.question_id) }))), [tab, groups, conceptGroups]);
  useEffect(() => { onOrder([...new Set(lists.flatMap((l) => l.ids))]); }, [lists, onOrder]);
  useEffect(() => () => onOrder([]), [onOrder]);
  useEffect(() => {
    if (!r.q) return;
    const home = lists.find((l) => l.ids.includes(r.q!));
    if (home && !open.has(home.id) && !lists.some((l) => open.has(l.id) && l.ids.includes(r.q!))) setOpen(new Set([...open, home.id]));
  }, [r.q, lists]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (id: string) => { const n = new Set(open); if (n.has(id)) n.delete(id); else n.add(id); setOpen(n); };

  const { edit } = useViewPrefs();
  const gap = science ? null : gapLabel(s);
  const statusText = (st: Record<string, string>, v: string) => st[v] ?? v;
  const chips = chipsOf([
    { key: 'difficulty', label: `Difficulty: ${filters.difficulty}`, active: filters.difficulty !== 'all', clear: () => setFilters({ ...filters, difficulty: 'all' }) },
    { key: 'status', label: `Status: ${statusText(STATUS_FILTER, filters.status)}`, active: filters.status !== 'all', clear: () => setFilters({ ...filters, status: 'all' }) },
    { key: 'bank', label: `Bank: ${filters.bank === 'gold' ? 'Gold' : 'Production'}`, active: filters.bank !== 'all', clear: () => setFilters({ ...filters, bank: 'all' }) },
    { key: 'flag', label: `Flags: ${FLAG_FILTERS.find(([v]) => v === filters.flag)?.[1] ?? filters.flag}`, active: (filters.flag ?? 'all') !== 'all', clear: () => setFilters({ ...filters, flag: 'all' as never }) },
    ...conceptCls.map((c) => ({ key: `cc${c}`, label: `Concept class ${c}`, active: true, clear: () => setConceptCls(conceptCls.filter((x) => x !== c)) })),
    ...levelSel.map((l) => ({ key: `lv${l}`, label: `Level ${l}`, active: true, clear: () => setLevelSel(levelSel.filter((x) => x !== l)) })),
    { key: 'setting', label: `Setting: ${setting === 'none' ? 'no setting yet' : data?.settings.get(setting)?.name ?? setting}`, active: setting !== 'all', clear: () => setSetting('all') },
  ]);
  const clearAll = () => { setFilters(NO_FILTERS); setConceptCls([]); setLevelSel([]); setSetting('all'); };
  const proposed = (kind: CatKind, id: string, cls: number | null, via?: string) => (edit ? <ProposedChip kind={kind} id={id} cls={cls} via={via} onOpen={onOpenItem} />
    : <span className="pdot"><ProposedDot onOpen={() => onOpenItem(kind, id)} /><span className="muted small">Proposed</span></span>);

  return (
    <>
      <TopicHead
        title={<>{topic.topic_kind === 'achievers' ? topic.name : <>{numbered(no, topic.name)} <Id>{topic.topic_id}</Id></>}<ClassesPill classes={topic.classes} /></>}
        line={science ? undefined : <>{countsLabel(s)}{gap && <span className="gap"> · ⚠ {gap}</span>}</>}
        details={detailsLine([`Chapter ${topic.chapter_id}`, `Class ${topic.class}`, sources, data && (data.prereqs.length ? `prerequisites ${data.prereqs.length}` : 'no prerequisites'),
          topic.sub_skills && 'sub-skills', !science && data && `${nGroups} clone group${nGroups === 1 ? '' : 's'}`, reviewText(review)])}
        detailsBody={<>
          <div className="small">
            <span className="chapter-name">Chapter {chapter ? <>{numbered(chapterNo, chapter.name)} <Id>{chapter.chapter_id}</Id></> : topic.chapter_id}</span>
            <span className="muted"> · Class {topic.class}
              {topic.topic_kind === 'achievers' ? ' · Achievers (chapter level)' : topic.taught_in_school ? ' · taught in school' : ' · not in NCERT / DAV'}
              {sources && ` · ${sources}`}</span>
          </div>
          <div className="muted small">
            {science ? <span title="Each question once, as the tree counts it (a content row counts links: one question can be linked to several rows)"><strong>{s?.n_questions ?? 0} question{(s?.n_questions ?? 0) === 1 ? '' : 's'}</strong> in this topic</span> : <>{data ? `${data.sets.length} question type${data.sets.length === 1 ? '' : 's'} · ` : ''}{countsLabel(s)}
            {data && <> · <strong>{nGroups} clone group{nGroups === 1 ? '' : 's'}</strong></>}</>}
            {nRevision > 0 && ` · ${nRevision} revision (lower level)`}
            {hiddenHigher > 0 && <span title='Tick "Show higher-level questions" in the bar above to see them'> · {hiddenHigher} above Class {ceiling} not shown (Show higher-level questions)</span>}
            {higher && aboveClass > 0 && <span className="higher-n"> · {aboveClass} above Class {ceiling} (higher level)</span>}
            {topic.status !== 'active' && <strong> · {topic.status}</strong>}
          </div>
          <div className="small prereqs">Prerequisites: {!data ? '…' : data.prereqs.length === 0 ? <span className="muted">—</span>
            : data.prereqs.map((p, i) => <span key={p.prereq_topic_id}>{i > 0 && ' · '}<a href={browseHash({ subject: r.subject, cls: p.class ? String(p.class) : 'all', ch: p.chapter_id, topic: p.prereq_topic_id })}>{p.prereq_topic_id}{p.name ? ` ${p.name}` : ''}</a></span>)}</div>
          {topic.sub_skills && <div className="muted small subskills">Sub-skills: {topic.sub_skills.replace(/\s*;\s*\n?/g, '; ')}</div>}
          <ReviewControl topicId={topic.topic_id} review={review} onSaved={onChanged} />
        </>}
        toolbar={<>
          <button className="link" onClick={edit_('topic', topic.topic_id)}>Edit topic</button>
          {!science && <>
          <button className="link" onClick={edit_('typical_set', null, { topic_id: topic.topic_id })}>+ Question type</button>
          <button className="link" onClick={edit_('pattern', null, { topic_id: topic.topic_id })}>+ Pattern</button>
          <button className="link" onClick={edit_('concept', null, { topic_id: topic.topic_id })}>+ Concept</button></>}
          {topic.status === 'active' && <>
            <span className="sep" aria-hidden>|</span>
            <button className="link strong" onClick={() => setAdding(adding === 'form' ? null : 'form')}>+ Add question</button>
            <button className="link strong" onClick={() => setAdding(adding === 'upload' ? null : 'upload')}>Bulk upload (Excel)</button>
          </>}
        </>} />
      {adding === 'form' && <AddQuestionForm topic={topic} onDone={(id) => { setAdding(null); if (id) { onChanged(); go({ q: id, v: null }); } }} />}
      {adding === 'upload' && <BulkUpload topic={topic} onDone={(changed) => { setAdding(null); if (changed) onChanged(); }} />}
      {form && <CurriculumForm key={`${form.kind}-${form.id}`} kind={form.kind} id={form.id} fixed={form.fixed}
        options={{ typical_set_id: (data?.sets ?? []).map((x) => [x.typical_set_id, `${x.typical_set_id} · ${x.name}`] as [string, string]) }}
        onDone={(saved) => { setForm(null); if (saved) onChanged(); }} />}

      {science ? <>
      <div role="tablist" className="tabs">
        <button role="tab" aria-selected={r.tab !== 'sources'} className={r.tab !== 'sources' ? 'on' : ''} onClick={() => go({ tab: 'content' })}>Content</button>
        <button role="tab" aria-selected={r.tab === 'sources'} className={r.tab === 'sources' ? 'on' : ''} onClick={() => go({ tab: 'sources' })}>
          Chapter sources{nSources !== null ? ` · ${nSources}` : ''}
        </button>
      </div>
      {r.tab === 'sources' ? <SourcesTab chapterId={topic.chapter_id} chapterName={chapter?.name ?? ''} cls={topic.class} topicId={topic.topic_id} />
        : <ScienceView scope={{ topicId: topic.topic_id }} cls={ceiling === null ? 'all' : String(ceiling)} higher={higher} topicNames={new Map([[topic.topic_id, { name: topic.name, no: no ?? null }]])} row={r.row} q={r.q} reload={reload}
            onRow={(row) => go({ row, q: null, v: null, edit: false })} onQuestion={(id) => go({ q: id, v: null, edit: false })} onBack={() => go({ q: null, v: null, edit: false })} onOrder={onOrder} detail={detail}
          walk={{ chapterId: topic.chapter_id, ...walkScope, onGo: (t, id) => go({ topic: t, q: id, row: null, v: null, edit: false }) }} />}
      </> : <>
      <div role="tablist" className="tabs">
        <button role="tab" aria-selected={r.tab === 'types'} className={r.tab === 'types' ? 'on' : ''} onClick={() => go({ tab: 'types' })}>By question type{data ? ` · ${data.sets.filter((x) => x.topic_id === topic.topic_id).length}` : ''}</button>
        <button role="tab" aria-selected={r.tab === 'concepts'} className={r.tab === 'concepts' ? 'on' : ''} onClick={() => go({ tab: 'concepts' })}>
          By concept{data ? ` · ${data.concepts.length}` : ''}
        </button>
        <button role="tab" aria-selected={r.tab === 'sources'} className={r.tab === 'sources' ? 'on' : ''} onClick={() => go({ tab: 'sources' })}>
          Chapter sources{nSources !== null ? ` · ${nSources}` : ''}
        </button>
      </div>
      {r.tab === 'sources' ? <SourcesTab chapterId={topic.chapter_id} chapterName={chapter?.name ?? ''} cls={topic.class} topicId={topic.topic_id} /> : <>

      <FiltersBar chips={chips} onClear={clearAll}
        right={<>{data && <span className="muted small">{qs.length} of {inClass.length} shown</span>}
          {data && lists.length > 0 && <>
            <button className="link small" onClick={() => setOpen(new Set(lists.map((l) => l.id)))}>Expand all</button>
            <button className="link small" onClick={() => setOpen(new Set())}>Collapse all</button>
          </>}</>}>
        <Select label="Difficulty" value={filters.difficulty} onChange={(v) => setFilters({ ...filters, difficulty: v })} options={[['all', 'Difficulty: all'], ['Simple', 'Simple'], ['Medium', 'Medium'], ['Complex', 'Complex']]} />
        <Select label="Status" value={filters.status} onChange={(v) => setFilters({ ...filters, status: v })} options={[['all', 'Status: all'], ...Object.entries(STATUS_FILTER)]} />
        <Select label="Bank" value={filters.bank} onChange={(v) => setFilters({ ...filters, bank: v })} options={[['all', 'Bank: all'], ['production', 'Production'], ['gold', 'Gold']]} />
        <Select label="Flags" value={filters.flag ?? 'all'} onChange={(v) => setFilters({ ...filters, flag: v as never })} options={FLAG_FILTERS} />
        <MultiSelect label="Concept class" options={conceptClassOptions} selected={conceptCls} onChange={setConceptCls} />
        <MultiSelect label="Question Level" options={levelOptions} selected={levelSel} onChange={setLevelSel} />
        {settingsUsed.length > 0 && <Select label="Setting" value={setting} onChange={setSetting}
          options={[['all', 'Setting: all'], ...settingsUsed.map((x) => [x.setting_id, x.name] as [string, string]), ['none', 'No setting yet']]} />}
      </FiltersBar>

      {error && <p className="error">Couldn't load this topic: {error}</p>}
      {!data && !error && <p className="muted">Loading…</p>}
      {data && r.tab === 'types' && (
        groups.length === 0 ? <p className="muted">No questions or question types for this topic yet.</p> : groups.map((g) => {
          const set = data.sets.find((x) => x.typical_set_id === g.setId);
          const main = data.setConcepts.filter((c) => c.typical_set_id === g.setId).sort((a) => (a.role === 'main' ? -1 : 1)).map((c) => c.concept_id);
          const id = g.setId ?? 'none';
          const all = g.patterns.flatMap((p) => p.questions);
          const shown = distinctTexts(all.map((q) => q.text));
          const same = sameWording(all.map((q) => q.text));
          const textOf = new Map(all.map((q, i) => [q.question_id, shown[i]!]));
          const sameOf = new Map(all.map((q, i) => [q.question_id, same[i]!]));
          const sum = summarize(all);
          const pats = g.patterns.filter((p) => p.patternId).map((p) => data.patterns.find((x) => x.pattern_id === p.patternId)).filter((x): x is NonNullable<typeof x> => !!x);
          const setCls = g.setId ? catalogueClass(g.setId, set?.class) : null;
          return (
            <CRow key={id} id={`set:${id}:${topic.topic_id}`} open={open.has(id)} onToggle={() => toggle(id)}
              title={g.setId ? <>{set?.name ?? g.setId} <Id>{g.setId}</Id>{set?.status === 'proposed' ? proposed('typical_set', g.setId, setCls) : statusBadge('typical_set', g.setId)}</> : 'No typical set'}
              facts={set && <><ClassTag cls={setCls} what="question type" /> · {set.parent_visible ? 'parent-visible' : 'hidden from parents'} · {pats.length} pattern{pats.length === 1 ? '' : 's'}</>}
              count={<span title={sum.count ? `${mixLabel(sum)}${statusCountsLabel(sum.byStatus) ? ` · ${statusCountsLabel(sum.byStatus)}` : ''}` : 'No questions yet'}>{countLine(sum.count, { Simple: sum.simple, Medium: sum.medium, Complex: sum.complex })}</span>}
              actions={g.setId && <><a className="small fill-link" href={`#/generate?set=${encodeURIComponent(g.setId)}&topic=${encodeURIComponent(topic.topic_id)}`}>Fill gaps</a>
                <button className="link small" onClick={edit_('typical_set', g.setId)}>Edit</button></>}
              more={<dl className="kv one">
                {set && <div><dt>Question type</dt><dd>{set.parent_visible ? 'parent-visible' : 'hidden from parents'} · {set.status}{set.topic_id && set.topic_id !== topic.topic_id ? ` · set belongs to ${set.topic_id}` : ''}</dd></div>}
                {set?.instruction_pattern && <div><dt>Instruction</dt><dd>"{set.instruction_pattern}"</dd></div>}
                <div><dt>Concepts</dt><dd>{main.length ? main.join(', ') : '—'}</dd></div>
                <div><dt>Patterns</dt><dd>{pats.length ? pats.map((p) => <div key={p.pattern_id}>{p.name} <Id>{p.pattern_id}</Id> · {p.status}{p.target_misconceptions?.length ? ` · targets ${p.target_misconceptions.join(', ')}` : ''}</div>) : '—'}</dd></div>
                <div><dt>Settings</dt><dd>{[...new Set(all.map((q) => q.setting_id).filter(Boolean))].map((sid) => data.settings.get(sid!)?.name ?? sid).join(' · ') || '—'}</dd></div>
                <div><dt>Questions</dt><dd>{sum.count ? <>{mixLabel(sum)}{statusCountsLabel(sum.byStatus) && ` · ${statusCountsLabel(sum.byStatus)}`}</> : 'none yet'}</dd></div>
                <div><dt>Gaps</dt><dd>{gapLabel({ n_questions: sum.count, n_simple: sum.simple, n_medium: sum.medium, n_complex: sum.complex } as never) ?? (sum.count ? 'none' : 'no questions yet')}</dd></div>
              </dl>}>
              {g.count === 0 && <div className="muted small pad">No questions yet{filtered ? ' (with these filters)' : ''}.</div>}
              {g.patterns.map((p) => {
                const pat = data.patterns.find((x) => x.pattern_id === p.patternId);
                return (
                  <div key={p.patternId ?? 'none'}>
                    {(p.patternId || g.patterns.length > 1) && (
                      <div className={`pattern-head small ${selItem === `pattern:${p.patternId}` ? 'sel' : ''}`}>{p.patternId ? <>{pat?.name ?? ''} <Id>{p.patternId}</Id>
                        {pat?.status === 'proposed' ? proposed('pattern', p.patternId, g.setId ? catalogueClass(g.setId, set?.class) : null, 'via its question type') : statusBadge('pattern', p.patternId)}
                        {pat?.target_misconceptions?.length ? <span className="muted"> · targets {pat.target_misconceptions.join(', ')}</span> : null}
                        {edit && <button className="link small" onClick={edit_('pattern', p.patternId)}>Edit</button>}
                        {edit && pat?.status === 'proposed' && <InlineDecide kind="pattern" id={p.patternId} where="in Browse (pattern header)" onDone={(st) => patchStatus('pattern', p.patternId!, st)} />}</> : <span className="muted">No pattern</span>}</div>
                    )}
                    {p.questions.map((q, i) => {
                      const c = clones.get(q.question_id);
                      const first = c && c.size > 1 && c.index === 1 && i > 0 ? true : false;
                      return <div key={q.question_id}>
                        {c && c.size > 1 && c.index === 1 && <div className={`clone-head small ${first ? 'gap' : ''}`}>Clone group · {c.size} interchangeable</div>}
                        <QRow q={q} shown={textOf.get(q.question_id)} same={sameOf.get(q.question_id)} clone={c} setting={q.setting_id ? data.settings.get(q.setting_id)?.name : undefined}
                          ceiling={ceiling}
                          selected={q.question_id === r.q} onPick={() => go({ q: q.question_id, v: null, edit: false })} />
                      </div>;
                    })}
                  </div>
                );
              })}
            </CRow>
          );
        })
      )}
      {data && r.tab === 'concepts' && (
        !data.concepts.length ? <p className="muted">No concepts defined for this topic yet.</p> : <>
          <p className="muted small involvement-note" title="How much each question uses the concept">Involvement: <strong>main</strong> 1.0 · <strong>secondary</strong> 0.5 · <strong>minor</strong> 0.2</p>
          {conceptGroups.map(({ concept: c, qs: list }) => {
            const shown = distinctTexts(list.map((x) => x.q.text));
            const same = sameWording(list.map((x) => x.q.text));
            const sum = summarize(list.map((x) => x.q));
            const cls = catalogueClass(c.concept_id, c.class);
            return (
              <CRow key={c.concept_id} id={`concept:${c.concept_id}`} open={open.has(c.concept_id)} onToggle={() => toggle(c.concept_id)}
                title={<>{c.name} <Id>{c.concept_id}</Id>{c.status === 'proposed' ? proposed('concept', c.concept_id, cls) : statusBadge('concept', c.concept_id)}</>}
                facts={<><ClassTag cls={cls} what="concept" />{c.type ? ` · ${c.type}` : ''}</>}
                count={countLine(sum.count, { Simple: sum.simple, Medium: sum.medium, Complex: sum.complex })}
                actions={<button className="link small" onClick={edit_('concept', c.concept_id)}>Edit</button>}
                more={<dl className="kv one">
                  <div><dt>Type · status</dt><dd>{c.type ?? '—'} · {c.status}</dd></div>
                  <div><dt>Description</dt><dd>{c.description ?? '—'}</dd></div>
                  <div><dt>Questions</dt><dd>{sum.count ? <>{mixLabel(sum)}{statusCountsLabel(sum.byStatus) && ` · ${statusCountsLabel(sum.byStatus)}`}</> : 'none yet'}</dd></div>
                </dl>}>
                {list.length === 0 ? <div className="muted small pad">No questions use this concept{qs.length < data.questions.length ? ' (with these filters)' : ''}.</div>
                  : list.map(({ q, inv }, i) => {
                    const lab = involvementOf(inv);
                    return <QRow key={q.question_id} q={q} shown={shown[i]} same={same[i]} ceiling={ceiling} selected={q.question_id === r.q} onPick={() => go({ q: q.question_id, v: null, edit: false })}
                      extra={<span className="inv" title={lab.title}>{lab.label} {Number(inv).toFixed(1)}</span>} />;
                  })}
              </CRow>
            );
          })}
        </>
      )}
      </>}
      </>}
    </>
  );
}

const STATUS_FILTER: Record<string, string> = { draft: 'Draft', in_review: 'Needs review', approved: 'Approved', rejected: 'Rejected', retired: 'Retired' };

/** Science chapter view (13 Nov 2026): the same three columns over every topic of the chapter, grouped by topic. */
/** Q38 PR 4 (b), PR 4b: the walk's topics = the chapter's topics the TREE shows (core, plus extra ones when "Include extra
 *  topics" is ticked), in the class's order, each with its class ceiling, exactly as the tree counts them. */
function walkTopics(shown: TopicWithStats[], seq: ReturnType<typeof numbersOf> | null, chapterId: string, sel: number[]): WalkTopic[] {
  const rank = (id: string) => seq?.topicRank.get(id) ?? 1e9;
  return shown.filter((t) => t.chapter_id === chapterId && t.status === 'active')
    .sort((a, b) => rank(a.topic_id) - rank(b.topic_id) || a.class - b.class || (a.seq ?? 999) - (b.seq ?? 999) || a.topic_id.localeCompare(b.topic_id))
    .map((t) => ({ topic_id: t.topic_id, ceiling: topicCeiling(t.classes, sel) }));
}

function ChapterView({ r, go, higher, ceiling, data, seq, reload, onOrder, detail, walkScope }: { /** Q38 PR 4 (b) */ walkScope: { topics: WalkTopic[]; higher: boolean }; r: R; go: (p: Partial<R>) => void; higher: boolean; ceiling: number | null; data: Awaited<ReturnType<typeof tree>>; seq: ReturnType<typeof numbersOf> | null; reload: number; onOrder: (ids: string[]) => void; detail: ReactNode }) {
  const ch = data.chapters.find((c) => c.chapter_id === r.ch);
  // topics in the class's order (sequencing), then by class and seq; topics without content rows are kept
  const rank = (id: string) => seq?.topicRank.get(id) ?? 1e9;
  const topics = data.topics.filter((t) => t.chapter_id === r.ch && t.status === 'active')
    .sort((a, b) => rank(a.topic_id) - rank(b.topic_id) || a.class - b.class || (a.seq ?? 999) - (b.seq ?? 999) || a.topic_id.localeCompare(b.topic_id));
  const names = new Map(topics.map((t) => [t.topic_id, { name: t.name, no: seq?.topic.get(t.topic_id) ?? null }]));
  return (
    <>
      <div className="topic-head">
        <h1>{ch ? <>{numbered(seq?.chapter.get(ch.chapter_id), ch.name)} <Id>{ch.chapter_id}</Id></> : r.ch}</h1>
        <div className="muted small">Chapter view · {topics.length} topic{topics.length === 1 ? '' : 's'}{r.cls !== 'all' ? ` in ${classesText(classSel(r.cls))}` : ''} · content rows of every topic in master order, under their topic</div>
      </div>
      <ScienceView scope={{ chapterId: r.ch! }} cls={ceiling === null ? 'all' : String(ceiling)} higher={higher} topicNames={names} row={r.row} q={r.q} reload={reload}
        onRow={(row) => go({ row, q: null, v: null, edit: false })} onQuestion={(id) => go({ q: id, v: null, edit: false })} onBack={() => go({ q: null, v: null, edit: false })} onOrder={onOrder} detail={detail}
        walk={{ chapterId: r.ch!, ...walkScope, onGo: (_t, id) => go({ q: id, row: null, v: null, edit: false }) }} />
    </>
  );
}

function conceptLists(data: Awaited<ReturnType<typeof topicData>>, visible: Set<string>) {
  const byVersion = new Map(data.questions.map((q) => [q.version_id, q]));
  return data.concepts.map((concept) => {
    const links = data.versionConcepts.filter((v) => v.concept_id === concept.concept_id && v.part_label === '');
    const qs = links.map((l) => ({ q: byVersion.get(l.version_id), inv: l.involvement }))
      .filter((x): x is { q: QuestionRow; inv: number } => !!x.q && visible.has(x.q.question_id))
      .sort((a, b) => b.inv - a.inv || a.q.question_id.localeCompare(b.q.question_id));
    return { concept, qs };
  });
}

/** U15: "Classes 4 · 5 · 6" for a topic taught in several classes (teal: one colour per meaning). */
export function ClassesPill({ classes }: { classes: number[] }) {
  const l = classesLabel(classes);
  return l ? <span className="pill-multi" title="This topic is taught in several classes (D2)">{l}</span> : null;
}

function QRow({ q, shown, same, clone, setting, ceiling, selected, onPick, extra }: {
  q: QuestionRow; shown?: string; same?: number; clone?: CloneInfo; setting?: string; /** the class being viewed (null = all) */ ceiling: number | null; selected: boolean; onPick: () => void; extra?: ReactNode;
}) {
  return (
    <button className={`qrow ${selected ? 'sel' : ''}`} onClick={onPick} title={q.text}
      ref={selected ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}>
      <span className="qid mono">{q.question_id}</span>
      <span className="qtext">{shown ?? q.text}</span>
      {same && same > 1 ? <span className="tag same" title="These questions have exactly the same wording; they differ in the figure or the answer">same wording ×{same}</span>
        : clone?.nearIdentical ? <span className="tag same" title="A clone with the same wording apart from the numbers (kept; never removed)">near-identical</span> : null}
      {clone && clone.size > 1 && <span className="muted small nowrap" title="Clones: same pattern, signature and concepts">{clone.index} of {clone.size}</span>}
      {setting && <span className="tag setting" title="Setting (the story or context)">{setting}</span>}
      {q.passage_id && <span className="tag passage-chip" title={`Reading passage ${q.passage_id}: the question is always shown with it`}>{q.passage_id}</span>}
      <LevelTag q={q} ceiling={ceiling} />
      {q.bank === 'gold' && <span className="tag gold">Gold</span>}
      <OriginFlags q={q} compact />
      {extra && <span className="muted small">{extra}</span>}
      <span className={`lvl ${q.math_difficulty ?? ''}`}>{q.math_difficulty ?? '—'}</span>
      <span className={`qstatus small st-${q.retired_at ? 'retired' : q.status}`}>{statusLabel(q)}</span>
    </button>
  );
}

function Select({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <label className="filter">
      <span className="sr-only">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className={value !== 'all' ? 'active' : ''}>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
}

