// English E4 (plan docs/plan-2026-11-28-english-grammar.md §5; Sambit 29 Nov 2026): the English screens, with the same
// look and behaviour as Math and Science (same tree, pinned / unpinned, the detail pane resized with the drag splitter).
//   EnglishTopicView  the topic's English questions: filters (item type, level, tier, concept, regional flag, status, run,
//                     warnings), a Concepts tab and Coverage per concept × class (questions per level and item type)
//   EnglishBody       the question detail: English fields only, warnings inline, concept notes (rule, regional rule, notes)
//   EnglishForm       add / edit with only the English fields; concept picker with involvement; misconception picker from
//                     the tested concepts' items; warnings and blockers inline; explicit Save
//   ConceptScreen     #/concepts/<id>: everything about one Grammar concept and the questions that use it
// Hidden for English (§4): Math difficulty, working memory, strategy / type / insight, Solution 2, trick, typical set,
// experiment, linked content rows.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ENGLISH_FORMATS, englishBlockers, englishDerive, englishWarnings, INVOLVEMENTS, levelLabel, REGIONAL_RULE_LABEL, REGIONAL_RULES, tierOf,
  WORD_SET_RE, WRONG_TAG_LABEL, WRONG_TAGS, type RegionalRule,
} from '../../shared/english.ts';
import { SETTING_FAMILIARITY } from '../../shared/types.ts';
import type { Chapter, QuestionDetailData, TopicReview, TopicWithStats } from './api';
import { questionDetail } from './api';
import { CurriculumForm } from './CurriculumForms';
import {
  conceptPage, conceptsByIds, englishTopicData, englishVersionInfo, findConcepts, itemsOf, itemTypes, saveEnglish, saveGrammarConcept, settingsList, topicConcepts,
  type EnglishRow, type EnglishSave, type EnglishVersionInfo, type GrammarConcept, type Item, type ItemType,
} from './englishApi';
import { BLANK_CONCEPT, byTwinGroup, twinSizes, conceptPayload, conceptProblems, countsText, coverage, draftOf, englishFilter, NO_ENGLISH_FILTER, parseList, parseTiles, qLevelText, resizeOptions, splitWords, type ConceptDraft, type EnglishFilter } from './englishLogic';
import { CRow, FiltersBar, ProposedDot, TopicHead } from './Middle';
import { chipsOf, detailsLine, reviewText } from './viewLogic';
import { useViewPrefs } from './viewPrefs';
import { Id } from './Id';
import { browseHash, classesLabel, STATUS_LABEL, statusLabel, subjectOfChapter } from './logic';
import { numbered } from '../../shared/sequence.ts';
import { MultiSelect } from './MultiSelect';
import { OriginFlags } from './AddQuestions';
import { ReviewControl } from './ReviewStatus';
import { SourcesTab } from './Sources';
import { LevelTag } from './Tags';

const LEVELS = [1, 2, 3, 4, 5] as const;
const lvlText = (n: number | null | undefined) => (n ? `${n} · ${levelLabel('grammar', n)}` : '—');
const yn = (b: boolean | null | undefined) => (b === null || b === undefined ? '—' : b ? 'Y' : 'N');
const ruleText = (r: string | null | undefined) => (r ? REGIONAL_RULE_LABEL[r as RegionalRule] ?? r : '—');

// ================================================================ the topic view
type Tab = 'questions' | 'concepts' | 'coverage' | 'sources';
/** Which concept rows are open (in place, with their questions), per topic; remembered (best effort). */
function useOpenSet(key: string) {
  const [open, setOpenState] = useState<Set<string>>(() => { try { return new Set(JSON.parse(localStorage.getItem(key) ?? '[]') as string[]); } catch { return new Set(); } });
  const setOpen = (x: Set<string>) => { setOpenState(x); try { localStorage.setItem(key, JSON.stringify([...x])); } catch { /* best effort */ } };
  return [open, setOpen] as const;
}
const ENG_STATUS: Record<string, string> = { draft: 'Draft', in_review: 'Needs review', approved: 'Approved', rejected: 'Rejected', retired: 'Retired' };

export function EnglishTopicView({ topic, no, chapterNo, chapter, review, tab, q, reload, ceiling, higher, go, onOrder, onChanged }: {
  topic: TopicWithStats; no: string | null; chapterNo: string | null; chapter?: Chapter; review?: TopicReview; tab: string; q: string | null; reload: number;
  /** the highest selected class the topic is in (null = all classes) */ ceiling: number | null; higher: boolean;
  go: (p: { q?: string | null; v?: number | null; edit?: boolean; tab?: 'types' | 'concepts' | 'sources' | 'content' }) => void;
  onOrder: (ids: string[]) => void; onChanged: () => void;
}) {
  const { edit } = useViewPrefs();
  /** + Add question: false = closed, true = plain, a concept ID = with that concept central (from its row) */
  const [adding, setAdding] = useState<boolean | string>(false);
  /** Q43: the concept form (null id = a new concept) */
  const [conceptForm, setConceptForm] = useState<{ id: string | null } | null>(null);
  const [data, setData] = useState<Awaited<ReturnType<typeof englishTopicData>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [f, setF] = useState<EnglishFilter>(NO_ENGLISH_FILTER);
  const [editTopic, setEditTopic] = useState(false);
  const [showRetired, setShowRetired] = useState(false);
  const [open, setOpen] = useOpenSet(`cms.open.${topic.topic_id}.econcepts`);
  // the English tabs reuse the URL's tab values: types → Questions, concepts → Concepts, content → Coverage, sources → sources
  const t: Tab = tab === 'concepts' ? 'concepts' : tab === 'content' ? 'coverage' : tab === 'sources' ? 'sources' : 'questions';
  useEffect(() => { setError(null); englishTopicData(topic.topic_id).then(setData).catch((e) => setError(e.message)); }, [topic.topic_id, reload]);
  const inClass = useMemo(() => (data ? data.questions.filter((x) => ceiling === null || x.effective_level <= ceiling || higher) : []), [data, ceiling, higher]);
  const shown = useMemo(() => englishFilter(inClass, f), [inClass, f]);
  const usesOf = (cid: string) => inClass.filter((x) => x.concepts.some((k) => k.concept_id === cid))
    .sort((a, b) => (b.concepts.find((k) => k.concept_id === cid)?.involvement ?? 0) - (a.concepts.find((k) => k.concept_id === cid)?.involvement ?? 0) || a.question_id.localeCompare(b.question_id));
  // ↓↑: the Questions list, or (Concepts tab) the questions of the open concept rows, in order
  const order = useMemo(() => (t === 'questions' ? shown.map((x) => x.question_id)
    : t === 'concepts' && data ? [...new Set(data.topicConcepts.filter((c) => open.has(c.concept_id)).flatMap((c) => usesOf(c.concept_id).map((x) => x.question_id)))] : []),
  [shown, t, data, open, inClass]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { onOrder(order); }, [order, onOrder]);
  useEffect(() => () => onOrder([]), [onOrder]);
  // a question opened from elsewhere opens its central concept's row
  useEffect(() => {
    if (!q || t !== 'concepts' || !data) return;
    const x = inClass.find((y) => y.question_id === q);
    const home = x?.concepts.find((k) => k.involvement === 1)?.concept_id;
    if (home && !open.has(home) && !data.topicConcepts.some((c) => open.has(c.concept_id) && usesOf(c.concept_id).some((y) => y.question_id === q))) setOpen(new Set([...open, home]));
  }, [q, t, data]); // eslint-disable-line react-hooks/exhaustive-deps
  const runs = useMemo(() => [...new Set(inClass.map((x) => x.run_code).filter((x): x is string => !!x))].sort(), [inClass]);
  const typeName = (id: string | null) => data?.itemTypes.find((x) => x.item_type_id === id)?.name ?? id ?? '—';
  const count = (pred: (x: EnglishRow) => boolean) => inClass.filter(pred).length;
  const tabBtn = (id: Tab, label: string, url: 'types' | 'concepts' | 'content' | 'sources') =>
    <button role="tab" aria-selected={t === id} className={t === id ? 'on' : ''} onClick={() => go({ tab: url })}>{label}</button>;
  const chips = chipsOf([
    ...f.itemTypes.map((v) => ({ key: `it${v}`, label: v === 'none' ? 'No item type' : `Item type ${v}`, active: true, clear: () => setF({ ...f, itemTypes: f.itemTypes.filter((x) => x !== v) }) })),
    ...f.levels.map((v) => ({ key: `lv${v}`, label: v === 'none' ? 'No Q-level' : qLevelText(Number(v)) ?? v, active: true, clear: () => setF({ ...f, levels: f.levels.filter((x) => x !== v) }) })),
    { key: 'tier', label: `Tier: ${f.tier}`, active: f.tier !== 'all', clear: () => setF({ ...f, tier: 'all' }) },
    { key: 'concept', label: `Concept ${f.concept}`, active: f.concept !== 'all', clear: () => setF({ ...f, concept: 'all' }) },
    { key: 'regional', label: f.regional === 'flagged' ? 'Regional flag' : 'No regional flag', active: f.regional !== 'all', clear: () => setF({ ...f, regional: 'all' }) },
    { key: 'status', label: `Status: ${ENG_STATUS[f.status] ?? f.status}`, active: f.status !== 'all', clear: () => setF({ ...f, status: 'all' }) },
    { key: 'run', label: f.run === 'none' ? 'Not generated' : `Run ${f.run}`, active: f.run !== 'all', clear: () => setF({ ...f, run: 'all' }) },
    { key: 'warnings', label: f.warnings === 'with' ? 'With warnings' : 'No warnings', active: f.warnings !== 'all', clear: () => setF({ ...f, warnings: 'all' }) },
    { key: 'twins', label: f.twins === 'grouped' ? 'In a twin group' : f.twins === 'extras' ? 'Extras' : f.twins === 'single' ? 'Not in a twin group' : `Twin group ${f.twins}`,
      active: f.twins !== 'all', clear: () => setF({ ...f, twins: 'all' }) },
  ]);
  const nWarn = count((x) => x.warnings.length > 0);
  const twinN = twinSizes(inClass);
  const toggle = (id: string) => { const n = new Set(open); if (n.has(id)) n.delete(id); else n.add(id); setOpen(n); };
  return (
    <>
      <TopicHead
        title={<>{numbered(no, topic.name)} <Id>{topic.topic_id}</Id>{classesLabel(topic.classes) && <span className="pill-multi" title="This topic is taught in several classes (D2)">{classesLabel(topic.classes)}</span>}</>}
        details={detailsLine([`Chapter ${topic.chapter_id}`, `Class ${topic.class}`, topic.sub_skills && 'sub-skills', `${inClass.length} Q${inClass.length === 1 ? '' : 's'}`,
          data && `${data.topicConcepts.length} concept${data.topicConcepts.length === 1 ? '' : 's'}`, `${nWarn} warning${nWarn === 1 ? '' : 's'}`, reviewText(review)])}
        detailsBody={<>
          <div className="small">
            <span className="chapter-name">Chapter {chapter ? <>{numbered(chapterNo, chapter.name)} <Id>{chapter.chapter_id}</Id></> : topic.chapter_id}</span>
            <span className="muted"> · English · Class {topic.class}{topic.classes.length > 1 ? ` · taught in ${topic.classes.join(', ')}` : ''}</span>
          </div>
          <div className="muted small"><strong>{inClass.length} question{inClass.length === 1 ? '' : 's'}</strong>
            {data && <> · {data.topicConcepts.length} concept{data.topicConcepts.length === 1 ? '' : 's'} · {count((x) => x.status === 'in_review')} need review · {nWarn} with warnings</>}
            {topic.status !== 'active' && <strong> · {topic.status}</strong>}</div>
          {topic.sub_skills && <div className="muted small subskills">Sub-skills: {topic.sub_skills.replace(/\s*;\s*\n?/g, '; ')}</div>}
          <ReviewControl topicId={topic.topic_id} review={review} onSaved={onChanged} />
        </>}
        toolbar={<>
          <button className="link" onClick={() => setEditTopic(true)}>Edit topic</button>
          {topic.status === 'active' && <><span className="sep" aria-hidden>|</span><button className="link strong" onClick={() => setAdding(adding ? false : true)}>+ Add question</button>
            <button className="link strong" onClick={() => setConceptForm(conceptForm?.id === null ? null : { id: null })}>+ Add concept</button></>}
        </>} />
      {adding && <EnglishForm key={String(adding)} topic={topic} prefillConcept={typeof adding === 'string' ? adding : undefined} onDone={(id) => { setAdding(false); if (id) { onChanged(); go({ q: id, v: null, edit: false }); } }} />}
      {editTopic && <CurriculumForm kind="topic" id={topic.topic_id} onDone={(saved) => { setEditTopic(false); if (saved) onChanged(); }} />}
      {conceptForm && <ConceptForm key={conceptForm.id ?? 'new'} topic={topic} conceptId={conceptForm.id} onDone={(id) => { setConceptForm(null); if (id) { onChanged(); if (t !== 'concepts') go({ tab: 'concepts' }); setOpen(new Set([...open, id])); } }} />}
      <div role="tablist" className="tabs">
        {tabBtn('questions', `Questions${data ? ` · ${inClass.length}` : ''}`, 'types')}
        {tabBtn('concepts', `Concepts${data ? ` · ${data.topicConcepts.length}` : ''}`, 'concepts')}
        {tabBtn('coverage', 'Coverage', 'content')}
        {tabBtn('sources', 'Chapter sources', 'sources')}
      </div>
      {error && <p className="error">Couldn't load this topic: {error}</p>}
      {!data && !error && <p className="muted">Loading…</p>}
      {t === 'sources' && <SourcesTab chapterId={topic.chapter_id} chapterName={chapter?.name ?? ''} cls={topic.class} topicId={topic.topic_id} />}
      {data && t === 'questions' && <>
        <FiltersBar chips={chips} onClear={() => setF(NO_ENGLISH_FILTER)} right={<span className="muted small">{shown.length} of {inClass.length} shown</span>}>
          <MultiSelect label="Item type" options={[...new Set(inClass.map((x) => x.item_type_id ?? 'none'))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
            .map((id) => ({ value: id, label: id === 'none' ? 'No item type' : `${id} · ${typeName(id)}`, count: count((x) => (x.item_type_id ?? 'none') === id) }))} selected={f.itemTypes} onChange={(v) => setF({ ...f, itemTypes: v })} />
          <MultiSelect label="Q-level" options={[...LEVELS.map(String), 'none'].filter((l) => count((x) => (x.question_level ? String(x.question_level) : 'none') === l))
            .map((l) => ({ value: l, label: l === 'none' ? 'No Q-level' : qLevelText(Number(l))!, count: count((x) => (x.question_level ? String(x.question_level) : 'none') === l) }))} selected={f.levels} onChange={(v) => setF({ ...f, levels: v })} />
          <Sel label="Tier" value={f.tier} onChange={(v) => setF({ ...f, tier: v as EnglishFilter['tier'] })} options={[['all', 'Tier: all'], ['School', 'School'], ['Achiever', 'Achiever'], ['Super Achiever', 'Super Achiever']]} />
          <Sel label="Concept" value={f.concept} onChange={(v) => setF({ ...f, concept: v })}
            options={[['all', 'Concept: all'], ...[...new Set(inClass.flatMap((x) => x.concepts.map((c) => c.concept_id)))].sort().map((id) => [id, `${id} · ${data.concepts.get(id)?.name ?? ''}`] as [string, string])]} />
          <Sel label="Regional" value={f.regional} onChange={(v) => setF({ ...f, regional: v as EnglishFilter['regional'] })} options={[['all', 'Regional: all'], ['flagged', 'Regional flag'], ['not', 'No regional flag']]} />
          <Sel label="Status" value={f.status} onChange={(v) => setF({ ...f, status: v as EnglishFilter['status'] })} options={[['all', 'Status: all'], ...Object.entries(ENG_STATUS)]} />
          {runs.length > 0 && <Sel label="Run" value={f.run} onChange={(v) => setF({ ...f, run: v })} options={[['all', 'Run: all'], ...runs.map((r) => [r, r] as [string, string]), ['none', 'Not generated']]} />}
          <Sel label="Warnings" value={f.warnings} onChange={(v) => setF({ ...f, warnings: v as EnglishFilter['warnings'] })} options={[['all', 'Warnings: all'], ['with', 'With warnings'], ['without', 'No warnings']]} />
          {twinN.size > 0 && <Sel label="Twins" value={f.twins} onChange={(v) => setF({ ...f, twins: v })} options={[['all', 'Twins: all'],
            ['grouped', `In a twin group · ${count((x) => !!x.twin_group_id)}`], ['extras', `Extras · ${count((x) => x.is_extra)}`], ['single', `Not in a twin group · ${count((x) => !x.twin_group_id)}`],
            ...[...twinN.entries()].sort((a, b) => a[0].localeCompare(b[0], 'en', { numeric: true })).map(([g, n]) => [g, `${g} · ${n}`] as [string, string])]} />}
        </FiltersBar>
        {shown.length === 0 ? <p className="muted">{inClass.length ? 'No questions with these filters.' : 'No English questions for this topic yet.'}</p>
          : (f.twins !== 'all' ? byTwinGroup(shown) : shown).map((x) => <EnglishQRow key={x.question_id} x={x} typeName={typeName(x.item_type_id)} ceiling={ceiling} selected={x.question_id === q}
            onPick={() => go({ q: x.question_id, v: null, edit: false })} twins={x.twin_group_id ? twinN.get(x.twin_group_id) : undefined}
            onTwins={x.twin_group_id ? () => setF({ ...NO_ENGLISH_FILTER, twins: x.twin_group_id! }) : undefined} />)}
      </>}
      {data && t === 'concepts' && <>
        {edit && <div className="list-actions small">
          {topic.status === 'active' && <button className="secondary small-btn" onClick={() => setConceptForm({ id: null })}>+ Add concept</button>}
          {data.retired.length > 0 && <button className="link small" onClick={() => setShowRetired(!showRetired)}>{showRetired ? 'Hide' : 'Show'} retired ({data.retired.length})</button>}
        </div>}
        <ConceptRows concepts={data.topicConcepts} items={data.items} uses={usesOf} typeName={typeName} ceiling={ceiling} q={q} open={open} onToggle={toggle}
          onPick={(id) => go({ q: id, v: null, edit: false })} onEdit={(id) => setConceptForm({ id })} onAdd={topic.status === 'active' ? (id) => setAdding(id) : undefined} />
        {edit && showRetired && data.retired.map((c) => <div key={c.concept_id} className="crow closed retired-concept small"><div className="crow-head static">
          <span className="crow-main"><span className="crow-line"><span className="crow-title"><a href={`#/concepts/${encodeURIComponent(c.concept_id)}`}>{c.name}</a> <Id>{c.concept_id}</Id> <span className="tag gone">Retired</span></span></span></span>
          <span className="crow-right"><button className="link small" onClick={() => setConceptForm({ id: c.concept_id })}>Edit or restore…</button></span></div></div>)}
      </>}
      {data && t === 'coverage' && <Coverage concepts={data.topicConcepts} questions={inClass} itemTypes={data.itemTypes} />}
    </>
  );
}

/** Q47: a twin group and its members (this question marked), with stem, question level, status and Extra. */
function TwinList({ tg, twins, self }: { tg: string; twins: EnglishVersionInfo['twins']; self: string }) {
  const others = twins.filter((t) => t.question_id !== self);
  return (
    <div className="twin-list small">
      <span className="mono nowrap">{tg}</span> <span className="muted">· {twins.length} question{twins.length === 1 ? '' : 's'}{others.length ? '' : ' (no other member yet)'}</span>
      {others.length > 0 && <ul className="plain small">{others.map((t) => (
        <li key={t.question_id}><a href={`#/q/${encodeURIComponent(t.question_id)}`} className="mono">{t.question_id}</a>{t.is_extra && <span className="tag extra">Extra</span>}
          <span className="twin-stem"> {t.text.length > 70 ? `${t.text.slice(0, 70)}…` : t.text}</span>
          <span className="muted"> · {qLevelText(t.question_level) ?? 'Q-level —'} · {t.retired_at ? 'Retired' : STATUS_LABEL[t.status] ?? t.status}</span></li>))}</ul>}
    </div>
  );
}

function EnglishQRow({ x, typeName, ceiling, selected, onPick, extra, twins, onTwins }: { x: EnglishRow; typeName: string; ceiling: number | null; selected: boolean; onPick: () => void; extra?: ReactNode;
  /** Q47: members of its twin group (in this topic); click shows just that group */ twins?: number; onTwins?: () => void }) {
  return (
    <button className={`qrow ${selected ? 'sel' : ''}`} onClick={onPick} title={x.text} ref={selected ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}>
      <span className="qid mono">{x.question_id}</span>
      <span className="qtext">{x.text}</span>
      {x.warnings.length > 0 && <span className="tag mismatch" title={x.warnings.join(', ')}>⚠ {x.warnings.length}</span>}
      {x.flagged && <span className="tag setting" title="A tested concept has the regional flag (UK/India vs US)">Regional</span>}
      {x.run_code && <span className="muted small nowrap" title="Generation run">{x.run_code}</span>}
      {x.is_extra && <span className="tag extra" title="Extra: a surplus passing question, a twin of the one kept for its slot">Extra</span>}
      {x.twin_group_id && <span className="tag twin" role="button" tabIndex={0} title={`Twin group ${x.twin_group_id}${onTwins ? ' · click to show just this group' : ''}`}
        onClick={(e) => { if (onTwins) { e.stopPropagation(); onTwins(); } }} onKeyDown={(e) => { if (onTwins && e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); onTwins(); } }}>Twins ×{twins ?? 1}</span>}
      {extra && <span className="muted small nowrap">{extra}</span>}
      <span className="tag" title={`Item type ${x.item_type_id ?? 'not set'}: ${typeName}`}>{x.item_type_id ?? 'IT —'}</span>
      <LevelTag q={x} ceiling={ceiling} />
      <OriginFlags q={x} compact />
      {/* Q44: the English question level with its label, next to the class Level */}
      <span className={`lvl eng-l${x.question_level ?? 0}`} title={x.tier ?? 'No question level yet'}>{qLevelText(x.question_level) ?? 'Q-level —'}</span>
      <span className={`qstatus small st-${x.retired_at ? 'retired' : x.status}`}>{statusLabel(x)}</span>
    </button>
  );
}

/** Q42 (clean reading view §3): each concept as a compact row: title · ID, the rule on a second line; click → it opens in
 *  place with its questions; ▸ more = every remaining field; the title opens the concept page. Rows with 0 questions stay. */
function ConceptRows({ concepts, items, uses, typeName, ceiling, q, open, onToggle, onPick, onEdit, onAdd }: { concepts: GrammarConcept[]; items: Item[]; uses: (id: string) => EnglishRow[];
  typeName: (id: string | null) => string; ceiling: number | null; q: string | null; open: Set<string>; onToggle: (id: string) => void; onPick: (id: string) => void;
  onEdit: (id: string) => void; onAdd?: (conceptId: string) => void }) {
  if (!concepts.length) return <p className="muted">No concepts for this topic yet.</p>;
  return (
    <div className="eng-concepts">
      <p className="muted small involvement-note">Involvement: <strong>central</strong> 1.0 · <strong>secondary</strong> 0.5 · <strong>minor</strong> 0.2. Open a concept for its questions; ▸ more for every field; the name opens its page.</p>
      {concepts.map((c) => {
        const qs = uses(c.concept_id);
        const its = items.filter((i) => i.concept_id === c.concept_id);
        const live = its.filter((i) => i.status !== 'retired');
        const inv = (x: EnglishRow) => Number(x.concepts.find((k) => k.concept_id === c.concept_id)?.involvement ?? 0);
        return (
          <CRow key={c.concept_id} id={`econcept:${c.concept_id}`} open={open.has(c.concept_id)} onToggle={() => onToggle(c.concept_id)} selected={qs.some((x) => x.question_id === q)}
            title={<><a href={`#/concepts/${encodeURIComponent(c.concept_id)}`} onClick={(e) => e.stopPropagation()} title="Open the concept page">{c.name}</a> <Id>{c.concept_id}</Id>
              {c.status === 'proposed' && <span className="pdot"><ProposedDot /><span className="muted small">Proposed</span></span>}
              {c.regional_flag && <span className="tag setting" title={c.regional_note ?? ''}>Regional · {ruleText(c.regional_item_rule)}</span>}
              {c.is_exception && <span className="tag">Exception</span>}</>}
            facts={<>first taught Class {c.class}{c.frequency ? ` · ${c.frequency}` : ''} · {live.length} misconception{live.length === 1 ? '' : 's'}</>}
            sub={c.rule ? <><span className="muted">Rule</span> {c.rule}</> : <span className="warn-text">No rule</span>}
            count={`${qs.length} Q${qs.length === 1 ? '' : 's'}`}
            actions={<><button className="link small" onClick={() => onEdit(c.concept_id)}>Edit concept</button>
              {onAdd && <button className="link small strong" onClick={() => onAdd(c.concept_id)}>+ Add question</button>}</>}
            more={<dl className="kv one">
              <div><dt>Examples</dt><dd className="prewrap">{c.examples ?? '—'}</dd></div>
              <div><dt>First taught</dt><dd>Class {c.class}</dd></div>
              <div><dt>Classes</dt><dd>{c.classes?.length ? c.classes.join(', ') : '—'}</dd></div>
              <div><dt>Frequency</dt><dd>{c.frequency ?? '—'}</dd></div>
              <div><dt>Exception</dt><dd>{yn(c.is_exception)}</dd></div>
              <div><dt>Regional</dt><dd>{c.regional_flag ? <>{ruleText(c.regional_item_rule)}{c.regional_note ? <> · {c.regional_note}</> : null}{c.regional_other_forms?.length ? <> · other forms: <strong>{c.regional_other_forms.join(', ')}</strong></> : null}</> : 'No flag'}</dd></div>
              <div><dt>Misconceptions</dt><dd>{its.length ? <ol className="plain-ol">{its.map((i) => <li key={i.misconception_id} value={i.item_no} className={i.status === 'retired' ? 'muted' : ''}>{i.description} <Id>{i.misconception_id}</Id>{i.status !== 'active' ? ` (${i.status})` : ''}</li>)}</ol> : '—'}</dd></div>
              <div><dt>Secondary topics</dt><dd>{c.secondary_topic_ids?.length ? c.secondary_topic_ids.join(', ') : '—'}</dd></div>
              <div><dt>Source</dt><dd>{c.source_note ?? '—'}</dd></div>
              <div><dt>Notes</dt><dd className="prewrap">{c.notes ?? '—'}</dd></div>
              {c.check_notes && <div><dt>Check notes</dt><dd className="prewrap">{c.check_notes}</dd></div>}
              <div><dt>Aliases</dt><dd>{c.aliases?.length ? c.aliases.join(', ') : '—'}</dd></div>
              <div><dt>Page</dt><dd><a href={`#/concepts/${encodeURIComponent(c.concept_id)}`}>Open the concept page ↗</a></dd></div>
            </dl>}>
            {qs.length === 0 ? <div className="muted small pad">No questions use this concept yet.</div>
              : qs.map((x) => <EnglishQRow key={x.question_id} x={x} typeName={typeName(x.item_type_id)} ceiling={ceiling} selected={x.question_id === q} onPick={() => onPick(x.question_id)}
                extra={`${inv(x) === 1 ? 'central' : inv(x) === 0.5 ? 'secondary' : 'minor'} ${inv(x).toFixed(1)}`} />)}
          </CRow>
        );
      })}
    </div>
  );
}

/** Coverage per concept × class: questions per level and item type; empty cells show the gap. */
export function Coverage({ concepts, questions, itemTypes: types }: { concepts: GrammarConcept[]; questions: EnglishRow[]; itemTypes: ItemType[] }) {
  const rows = coverage(concepts, questions);
  const classes = [...new Set(rows.flatMap((r) => [...r.cells.keys()]))].sort((a, b) => a - b);
  if (!concepts.length) return <p className="muted">No concepts for this topic yet.</p>;
  return (
    <div className="eng-coverage">
      <p className="muted small">Questions using each concept, by the class they are written for (Level). In each cell: count (central 1.0 in bold), then levels L1–L5 and item types. A dash = a class the concept is taught in with no questions yet.</p>
      <table className="cov-table">
        <thead><tr><th>Concept</th>{classes.map((c) => <th key={c}>Class {c}</th>)}<th>All</th></tr></thead>
        <tbody>{rows.map((r) => {
          const c = concepts.find((x) => x.concept_id === r.concept_id)!;
          return (
            <tr key={r.concept_id}>
              <th scope="row"><a href={`#/concepts/${encodeURIComponent(r.concept_id)}`}>{c.name}</a> <Id>{r.concept_id}</Id></th>
              {classes.map((cls) => {
                const cell = r.cells.get(cls);
                const taught = (c.classes?.length ? c.classes : [c.class]).includes(cls);
                if (!cell || cell.n === 0) return <td key={cls} className={taught ? 'gap' : 'na'} title={taught ? 'Taught in this class; no questions yet' : 'Not taught in this class'}>{taught ? '—' : ''}</td>;
                return <td key={cls} title={`${cell.n} question(s); ${cell.central} with the concept central (1.0)`}>
                  <strong>{cell.central}</strong>{cell.n > cell.central ? <span className="muted"> + {cell.n - cell.central}</span> : null}
                  <div className="muted small">{countsText(cell.byLevel, 'L')}</div>
                  <div className="muted small" title={Object.keys(cell.byItemType).map((k) => `${k} ${types.find((t) => t.item_type_id === k)?.name ?? ''}`).join('; ')}>{countsText(cell.byItemType)}</div>
                </td>;
              })}
              <td><strong>{r.total}</strong></td>
            </tr>
          );
        })}</tbody>
      </table>
    </div>
  );
}

function Sel({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <label className="filter"><span className="sr-only">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className={value !== 'all' ? 'active' : ''}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
    </label>
  );
}

// ================================================================ concept notes (shown to the author and the reviewer)
export function ConceptNotes({ c, involvement, open: initial = false }: { c: GrammarConcept; involvement?: number; open?: boolean }) {
  const [open, setOpen] = useState(initial);
  const warn = c.regional_item_rule === 'never_test' || !!c.notes?.match(/never test/i);
  return (
    <div className={`concept-note ${warn ? 'warn' : ''}`}>
      <button className="link small" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? '▾' : '▸'} <span className="mono">{c.concept_id}</span> {c.name}</button>
      {involvement !== undefined && <span className="muted small inv"> · {Number(involvement) === 1 ? 'central' : Number(involvement) === 0.5 ? 'secondary' : 'minor'} {Number(involvement).toFixed(1)}</span>}
      {c.regional_flag && <span className="tag setting">Regional · {ruleText(c.regional_item_rule)}</span>}
      {warn && <span className="tag mismatch" title={c.notes ?? ''}>Never test</span>}
      {open && <dl className="kv one small">
        <div><dt>Rule</dt><dd className="prewrap">{c.rule ?? '—'}</dd></div>
        {c.examples && <div><dt>Examples</dt><dd className="prewrap">{c.examples}</dd></div>}
        <div><dt>Exception</dt><dd>{yn(c.is_exception)}</dd></div>
        {c.regional_flag && <div><dt>Regional</dt><dd>{ruleText(c.regional_item_rule)}{c.regional_note ? <> · {c.regional_note}</> : null}{c.regional_other_forms?.length ? <> · other forms: <strong>{c.regional_other_forms.join(', ')}</strong></> : null}</dd></div>}
        {c.notes && <div><dt>Notes</dt><dd className="prewrap">{c.notes}</dd></div>}
        {c.check_notes && <div><dt>Check notes</dt><dd className="prewrap">{c.check_notes}</dd></div>}
      </dl>}
    </div>
  );
}

// ================================================================ the question detail (English)
type FoldProps = { id: string; title: ReactNode; summary?: ReactNode; byDefault?: boolean; tone?: 'warn' | 'attn'; children: ReactNode };
/** Helpers from QuestionDetail (passed in, so the two files don't import each other). */
type DetailHelpers = { Section: (p: { title: string; children: ReactNode }) => ReactNode; KV: (p: { rows: { k: string; v: ReactNode }[]; one?: boolean }) => ReactNode;
  Fold: (p: FoldProps) => ReactNode; Warnings: (p: { n: number; children: ReactNode }) => ReactNode;
  /** the shared Sources & originality and History folds */ sources: ReactNode; history: ReactNode; pending: ReactNode; nPending: number };
export function useEnglishInfo(d: QuestionDetailData | null, tick: number) {
  const [x, setX] = useState<EnglishVersionInfo | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const vid = d && d.question.subject === 'grammar' ? d.version.version_id : null;
  useEffect(() => {
    setX(null); setErr(null);
    if (!d || !vid) return;
    const v = d.version as unknown as { item_type_id: string | null; run_id: number | null };
    const tg = (d.question as unknown as { twin_group_id?: string | null }).twin_group_id ?? null;
    englishVersionInfo(vid, d.concepts.map((c) => c.concept_id), v.item_type_id, v.run_id, tg).then(setX).catch((e) => setErr(e.message));
  }, [vid, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  return { x, err };
}
/** Approval blockers of an English version (the SQL trigger enforces the same). */
export function englishBlockersOf(d: QuestionDetailData, x: EnglishVersionInfo): string[] {
  const v = d.version as unknown as { question_level: number | null; item_type_id: string | null; misconception_targeted: string | null; misconception_id: string | null; word_tiles: string[] | null; correction: string | null };
  return englishBlockers({ question_level: v.question_level, item_type_id: v.item_type_id, itemTypeRetired: x.itemType?.status === 'retired', concepts: d.concepts,
    solution1: d.solutions.find((s) => s.slot === 1)?.text, misconception_targeted: v.misconception_targeted, misconception_id: v.misconception_id,
    testedItems: new Set(x.items.filter((i) => i.status === 'active').map((i) => i.misconception_id)), wrong: d.wrong, format: d.version.format, correct: d.version.correct,
    word_tiles: v.word_tiles, correction: v.correction });
}

export function EnglishBody({ d, x, err, isCurrent, onVersion, actions, h }: { d: QuestionDetailData; x: EnglishVersionInfo | null; err: string | null; isCurrent: boolean;
  onVersion: (v: number | null) => void; actions: ReactNode; h: DetailHelpers }) {
  const { Section, KV } = h;
  const q = d.question, v = d.version as QuestionDetailData['version'] & { question_level: number | null; item_type_id: string | null; word_set_id: string | null; regional_item_rule: string | null;
    misconception_id: string | null; word_tiles: string[] | null; correction: string | null; reading: number | null; steps: number | null; inhibition: number | null; visual: number | null;
    has_irrelevant_info: boolean | null; is_pure_fact: boolean | null; has_hidden_idea: boolean | null; setting_familiarity: string | null };
  const tg = (q as unknown as { twin_group_id?: string | null }).twin_group_id ?? null;
  const opts = d.options.filter((o) => o.part_label === '');
  const item = (id: string | null | undefined) => (id ? x?.items.find((i) => i.misconception_id === id) : undefined);
  const tagText = (w: QuestionDetailData['wrong'][number]) => <>{WRONG_TAG_LABEL[w.tag] ?? w.tag}
    {w.tag === 'misconception' && w.misconception_id ? <> · <span className="mono">{w.misconception_id}</span> {item(w.misconception_id)?.description ?? ''}</> : null}
    {w.tag === 'concept_error' && w.target_concept_id ? <> → <span className="mono">{w.target_concept_id}</span></> : null}
    {w.why ? <span className="muted"> — {w.why}</span> : null}</>;
  const flagged = x ? [...x.concepts.values()].filter((c) => c.regional_flag) : [];
  const { Fold, Warnings } = h;
  const sol1 = d.solutions.find((s) => s.slot === 1 && s.text.trim());
  const central = d.concepts.filter((c) => Number(c.involvement) === 1).map((c) => c.concept_id);
  const nWarn = (x?.warnings.length ?? 0) + h.nPending;
  // Clean reading view §4: actions · preview · folded Solution 1 (open) · Hints · Image · Attributes · Concepts tested
  // · Sources & originality · Warnings · History
  return (
    <>
      {!isCurrent && <div className="notice small">You're looking at an older version. <button className="link" onClick={() => onVersion(null)}>Show current (v{q.current_version})</button></div>}
      {actions}
      {err && <p className="error small">Couldn't load the English details: {err}</p>}
      <div className="preview">
        <div className="eyebrow">Preview (as the child sees it)</div>
        <div className="stem">{v.text}</div>
        {v.format === 'Reorder-words' && <div className="tiles">{(v.word_tiles ?? []).map((t, i) => <span key={i} className="tile">{t}</span>)}</div>}
        {v.format === 'Spot-the-error' && <div className="tiles">{(v.word_tiles ?? []).map((t, i) => <span key={i} className={`tile ${t === v.correct ? 'wrong-word' : ''}`}>{t}</span>)}</div>}
        {opts.length > 0 ? (
          <div className="options">{opts.map((o) => {
            const w = d.wrong.find((y) => y.option_position === o.position || y.value === o.text);
            return <div key={o.position} className={`option ${o.is_correct ? 'correct' : ''}`}>
              <span className="opt-label">{String.fromCharCode(64 + o.position)} · {o.text}{o.is_correct ? ' ✓' : ''}</span>
              <span className="small muted">{o.is_correct ? 'Correct' : w ? tagText(w) : <span className="untagged">Not tagged</span>}</span>
            </div>;
          })}</div>
        ) : (
          <div className="typed small">
            {v.format === 'Spot-the-error' ? <>Wrong word: <strong>{v.correct}</strong> → correction <strong>{v.correction}</strong></> : <>Answer: <strong>{v.correct}</strong></>}
            <span className="muted"> ({v.format}{v.accepted?.length ? `; also accepted: ${v.accepted.join(', ')}` : ''})</span>
            {d.wrong.length > 0 && <ul className="wrong-list">{d.wrong.map((w, i) => <li key={i}><strong>{w.value}</strong> — {tagText(w)}</li>)}</ul>}
          </div>
        )}
      </div>
      <Fold id="solution" byDefault title="Solution 1" summary={sol1 ? null : <span className="warn-text">empty</span>}>
        {d.solutions.filter((s) => s.slot === 1).map((s) => <div key={s.slot} className="small sol prewrap">{s.text}</div>)}
        {!sol1 && <div className="warn-text small">Empty (needed to approve)</div>}
      </Fold>
      <Fold id="hints" title="Hints" summary={d.hints.length ? `${d.hints.length} · hint 1 = the rule's name` : 'none'}>
        {d.hints.length ? <ol className="hints small">{d.hints.map((hh) => <li key={hh.level} className="prewrap">{hh.text}</li>)}</ol> : <div className="muted small">None.</div>}
      </Fold>
      <Fold id="image" title="Image" summary={v.figure_description ? (v.image_status === 'needs_image' ? 'picture needed' : 'figure described') : 'none'}>
        {v.figure_description ? <div className="figure small prewrap">{v.figure_description}</div> : <div className="muted small">No picture.</div>}
      </Fold>
      <Fold id="attributes" title="Attributes (English)" summary={d.flags?.attributes_pending ? <span className="warn-text">pending</span>
        : [v.item_type_id, x?.level?.tier ?? tierOf(v.question_level), d.setting ? d.setting.setting_id : 'bare', v.regional_item_rule && ruleText(v.regional_item_rule)].filter(Boolean).join(' · ')}>
        <div className="tint-box signature">
          <div className="tint-title">Attributes (English)</div>
          <KV rows={[
            { k: 'Question level', v: v.question_level ? lvlText(v.question_level) : <span className="warn-text">Not set (needed to approve)</span> },
            { k: 'Item type', v: v.item_type_id ? <>{v.item_type_id} · {x?.itemType?.name ?? ''}{x?.itemType?.status === 'retired' ? ' (retired)' : ''}</> : <span className="warn-text">Not set (needed to approve)</span> },
            { k: 'Reading', v: v.reading ?? '—' }, { k: 'Steps', v: v.steps ?? '—' }, { k: 'Inhibition', v: v.inhibition ?? '—' }, { k: 'Visual', v: v.visual ?? '—' },
            { k: 'Irrelevant info', v: yn(v.has_irrelevant_info) }, { k: 'IsPureFact', v: yn(v.is_pure_fact) }, { k: 'Hidden idea', v: yn(v.has_hidden_idea) },
            { k: 'Setting', v: d.setting ? <>{d.setting.name} <Id>{d.setting.setting_id}</Id></> : 'Bare (none)' }, { k: 'Setting familiarity', v: v.setting_familiarity ?? '—' },
            { k: 'Word set', v: v.word_set_id ?? '—' },
            { k: 'Regional item rule', v: <>{ruleText(v.regional_item_rule)}{flagged.length ? <span className="muted"> · flagged: {flagged.map((c) => c.concept_id).join(', ')}</span> : null}</> },
            { k: 'Expected duration', v: v.duration_s ? `${v.duration_s} s` : '—' },
          ]} />
        </div>
        <div className="tint-box derived">
          <div className="tint-title">Derived <span className="muted small">(computed)</span></div>
          <KV rows={[
            { k: 'Tier', v: x?.level?.tier ?? tierOf(v.question_level) ?? '—' },
            { k: 'Load', v: x?.derived?.load != null ? `${x.derived.load} (${x.derived.load_driver === 'reading' ? 'reading' : 'steps'})` : '—' },
            { k: 'Trap level', v: x?.derived?.trap_level ?? '—' },
            { k: 'Markers', v: x?.derived ? `${x.derived.markers}${x.derived.marker_list.length ? ` · ${x.derived.marker_list.join(', ')}` : ''}` : '—' },
            // Q47 (0061): clone key = primary concept | question level | item type
            { k: 'Clone key', v: x?.derived?.clone_key ? <><span className="mono nowrap">{x.derived.clone_key}</span>{d.clones.length > 1 ? <> · {d.clones.length} with this key: {d.clones.filter((c) => c.question_id !== q.question_id).slice(0, 6).map((c, i) => <span key={c.question_id}>{i > 0 && ', '}<a href={`#/q/${c.question_id}`}>{c.question_id}</a></span>)}</> : ' · no clones'}</> : <span className="muted">— (central concept, question level and item type needed)</span> },
          ]} />
        </div>
        <Section title="Placement">
          <KV one rows={[
            { k: 'Level', v: q.level ? `${q.level} (written for class ${q.level})` : `— (class ${q.class} used)` },
            { k: 'Appears in', v: d.placements.length ? d.placements.map((pl, i) => <span key={pl.class}>{i > 0 && ' · '}<a href={browseHash({ subject: subjectOfChapter(q.chapter_id), cls: String(pl.class), ch: q.chapter_id, topic: q.topic_id, q: q.question_id })}>Class {pl.class}</a><span className="muted"> ({pl.is_home ? 'home' : 'revision'})</span></span>) : <strong className="error">no class</strong> },
            { k: 'Topic', v: d.topic ? <>{d.topic.name} <Id>{d.topic.topic_id}</Id></> : q.topic_id },
            { k: 'Chapter', v: d.topic ? <>{d.topic.cms_chapters?.name ?? ''} <Id>{d.topic.chapter_id}</Id></> : q.chapter_id },
            ...(x?.runCode ? [{ k: 'Generation run', v: <a href={`#/review?run=${encodeURIComponent(x.runCode)}`}>{x.runCode}</a> }] : []),
          ]} />
        </Section>
        {/* Q47: twin group (near-copies on the same primary concept) and its members */}
        <Section title="Twin group">{tg ? <TwinList tg={tg} twins={x?.twins ?? []} self={q.question_id} /> : <span className="muted small">Not in a twin group</span>}</Section>
      </Fold>
      <Fold id="concepts" title="Concepts tested" summary={d.concepts.length ? `${central.join(', ') || '—'} · central 1.0${d.concepts.length > central.length ? ` · +${d.concepts.length - central.length} more` : ''}` : <span className="warn-text">none</span>}>
        <div className="muted small">Involvement: central 1.0 · secondary 0.5 · minor 0.2</div>
        {d.concepts.length === 0 ? <div className="warn-text small">None (a central 1.0 concept is needed to approve)</div>
          : [...d.concepts].sort((a, b) => b.involvement - a.involvement).map((c) => {
            const k = x?.concepts.get(c.concept_id);
            return k ? <ConceptNotes key={c.concept_id} c={k} involvement={c.involvement} open={c.involvement === 1} />
              : <div key={c.concept_id} className="small"><span className="mono">{c.concept_id}</span> {c.involvement}</div>;
          })}
        <div className="small"><span className="muted">Misconception targeted:</span> {v.misconception_id ? <><span className="mono">{v.misconception_id}</span> {item(v.misconception_id)?.description ?? ''}</> : '—'}</div>
      </Fold>
      {h.sources}
      <Warnings n={nWarn}>
        {x && x.warnings.length > 0 && (
          <div className="sci-warnings notice small" role="note">
            <strong>Review warnings</strong> <span className="muted">(never block approval)</span>
            <ul>{x.warnings.map((w, i) => <li key={i} className={`eng-warn ${w.code}`}>{w.message}</li>)}</ul>
          </div>
        )}
        {isCurrent && d.flags && (d.flags.attributes_pending || d.flags.originality_pending) && <div className="notice small">
          {d.flags.originality_pending && <div>Originality check pending (runs on the Mac: <code>npm run check:originality -- --pending</code>).</div>}
          {d.flags.attributes_pending && <div>Attributes pending: set every driver (Reading, Steps, Inhibition, Visual, Irrelevant info, IsPureFact, Hidden idea, Setting familiarity).</div>}
        </div>}
      </Warnings>
      {h.history}
    </>
  );
}

// ================================================================ add / edit
interface WrongState { tag: string; misconception_id: string; target_concept_id: string; why: string }
const blankWrong: WrongState = { tag: '', misconception_id: '', target_concept_id: '', why: '' };
export function EnglishForm({ topic, questionId, onDone, prefillConcept }: { topic?: { topic_id: string; name: string; class: number; chapter_id: string }; questionId?: string; onDone: (savedId: string | null) => void;
  /** clean reading view: "+ Add question" on a concept row starts with that concept central (1.0) */ prefillConcept?: string }) {
  const [d, setD] = useState<QuestionDetailData | null | undefined>(questionId ? undefined : null);
  const [types, setTypes] = useState<ItemType[]>([]);
  const [settings, setSettings] = useState<{ setting_id: string; name: string; subject: string; status: string }[]>([]);
  const [local, setLocal] = useState<GrammarConcept[]>([]);
  const [conceptMap, setConceptMap] = useState<Map<string, GrammarConcept>>(new Map());
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  // fields
  const [topicId, setTopicId] = useState(topic?.topic_id ?? '');
  const [level, setLevel] = useState(topic?.class ?? 1);
  const [text, setText] = useState('');
  const [format, setFormat] = useState<string>('MCQ-4');
  const [options, setOptions] = useState(resizeOptions([], 'MCQ-4'));
  const [wrong, setWrong] = useState<Record<number, WrongState>>({});
  const [typedWrong, setTypedWrong] = useState<(WrongState & { value: string })[]>([]);
  const [correct, setCorrect] = useState('');
  const [accepted, setAccepted] = useState('');
  const [tiles, setTiles] = useState('');
  const [correction, setCorrection] = useState('');
  const [qLevel, setQLevel] = useState<number | null>(null);
  const [itemType, setItemType] = useState('');
  const [concepts, setConcepts] = useState<{ concept_id: string; involvement: number }[]>(prefillConcept ? [{ concept_id: prefillConcept, involvement: 1 }] : []);
  const [misc, setMisc] = useState('');
  const [drv, setDrv] = useState<{ reading: number | null; steps: number | null; inhibition: number | null; visual: number | null; irrelevant_info: boolean | null; is_pure_fact: boolean | null; hidden_idea: boolean | null }>(
    { reading: null, steps: 1, inhibition: null, visual: 0, irrelevant_info: false, is_pure_fact: false, hidden_idea: false });
  const [settingId, setSettingId] = useState('');
  const [familiarity, setFamiliarity] = useState('Bare');
  const [wordSet, setWordSet] = useState('');
  const [rule, setRule] = useState<string | null>(null);
  const [ruleTouched, setRuleTouched] = useState(false);
  const [duration, setDuration] = useState<number | null>(30);
  const [hints, setHints] = useState(['', '', '']);
  const [sol1, setSol1] = useState('');
  const [pic, setPic] = useState(false);
  const [figure, setFigure] = useState('');
  const [notes, setNotes] = useState('');
  const [reason, setReason] = useState('');
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<GrammarConcept[]>([]);

  useEffect(() => { itemTypes().then(setTypes).catch(() => setTypes([])); settingsList().then(setSettings).catch(() => setSettings([])); }, []);
  useEffect(() => { if (questionId) questionDetail(questionId, null).then(setD).catch((e) => setErr(e.message)); }, [questionId]);
  // load an existing question into the form
  useEffect(() => {
    if (!d) return;
    const v = d.version as unknown as Record<string, unknown>;
    setTopicId(d.question.topic_id); setLevel(d.question.level ?? d.question.class); setText(d.version.text); setFormat(d.version.format);
    const opts = d.options.filter((o) => o.part_label === '').map((o) => ({ text: o.text, correct: o.is_correct }));
    setOptions(opts.length ? opts : resizeOptions([], d.version.format));
    const w: Record<number, WrongState> = {}; const tw: (WrongState & { value: string })[] = [];
    for (const x of d.wrong) {
      const s = { tag: x.tag, misconception_id: x.misconception_id ?? '', target_concept_id: x.target_concept_id ?? '', why: x.why ?? '' };
      if (x.option_position) w[x.option_position] = s; else tw.push({ ...s, value: x.value });
    }
    setWrong(w); setTypedWrong(tw);
    setCorrect(d.version.correct ?? ''); setAccepted((d.version.accepted ?? []).join('\n')); setTiles(((v.word_tiles as string[] | null) ?? []).join(' / ')); setCorrection((v.correction as string) ?? '');
    setQLevel((v.question_level as number | null) ?? null); setItemType((v.item_type_id as string) ?? ''); setConcepts(d.concepts.map((c) => ({ concept_id: c.concept_id, involvement: Number(c.involvement) })));
    setMisc((v.misconception_id as string) ?? '');
    setDrv({ reading: v.reading as number | null, steps: v.steps as number | null, inhibition: v.inhibition as number | null, visual: v.visual as number | null,
      irrelevant_info: v.has_irrelevant_info as boolean | null, is_pure_fact: v.is_pure_fact as boolean | null, hidden_idea: v.has_hidden_idea as boolean | null });
    setSettingId(d.question.setting_id ?? ''); setFamiliarity((v.setting_familiarity as string) ?? 'Bare'); setWordSet((v.word_set_id as string) ?? '');
    setRule((v.regional_item_rule as string | null) ?? null); setRuleTouched(true); setDuration(d.version.duration_s ?? null);
    setHints([0, 1, 2].map((i) => d.hints[i]?.text ?? '')); setSol1(d.solutions.find((s) => s.slot === 1)?.text ?? '');
    setPic(d.version.image_status === 'needs_image'); setFigure(d.version.figure_description ?? ''); setNotes(d.version.author_notes ?? '');
  }, [d]);
  useEffect(() => { if (topicId) topicConcepts(topicId).then(setLocal).catch(() => setLocal([])); }, [topicId]);
  // the tested concepts' full records and items (for the picker, the notes and the warnings)
  const ids = concepts.map((c) => c.concept_id).join(',');
  useEffect(() => {
    const list = concepts.map((c) => c.concept_id);
    conceptsByIds(list).then(setConceptMap).catch(() => setConceptMap(new Map()));
    itemsOf(list).then(setItems).catch(() => setItems([]));
  }, [ids]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const t = setTimeout(() => { findConcepts(search).then(setFound).catch(() => setFound([])); }, 250); return () => clearTimeout(t); }, [search]);
  // the regional item rule follows a flagged central concept until it is set by hand
  const central = concepts.filter((c) => c.involvement === 1).map((c) => conceptMap.get(c.concept_id)).filter((c): c is GrammarConcept => !!c);
  const ruleFrom = central.find((c) => c.regional_flag);
  useEffect(() => { if (!ruleTouched) setRule(ruleFrom?.regional_item_rule ?? null); }, [ruleFrom?.concept_id, ruleTouched]); // eslint-disable-line react-hooks/exhaustive-deps

  const hasOptions = ['MCQ-4', 'MCQ-3', 'True/False'].includes(format);
  const tileList = format === 'Spot-the-error' ? splitWords(tiles.replace(/\s*\/\s*/g, ' ')) : parseTiles(tiles);
  const activeItems = items.filter((i) => i.status !== 'retired');
  const payloadWrong: EnglishSave['wrong'] = hasOptions
    ? Object.entries(wrong).filter(([pos, w]) => w.tag && !options[Number(pos) - 1]?.correct).map(([pos, w]) => ({ position: Number(pos), tag: w.tag,
        misconception_id: w.tag === 'misconception' ? w.misconception_id || null : null, target_concept_id: w.tag === 'concept_error' ? w.target_concept_id || null : null, why: w.why || null }))
    : typedWrong.filter((w) => w.value.trim() && w.tag).map((w) => ({ value: w.value.trim(), tag: w.tag, misconception_id: w.tag === 'misconception' ? w.misconception_id || null : null,
        target_concept_id: w.tag === 'concept_error' ? w.target_concept_id || null : null, why: w.why || null }));
  const payload: EnglishSave = {
    mode: d ? 'edit' : 'create', question_id: d?.question.question_id, base_version_no: d?.question.current_version, topic_id: topicId, level, reason: reason.trim() || null,
    setting_id: settingId || null, text: text.trim(), format, options: hasOptions ? options : [], correct: hasOptions ? null : correct.trim() || null,
    accepted: hasOptions ? [] : parseList(accepted), word_tiles: format === 'Reorder-words' || format === 'Spot-the-error' ? tileList : null,
    correction: format === 'Spot-the-error' ? correction.trim() || null : null, question_level: qLevel, item_type_id: itemType || null, ...drv,
    setting_familiarity: familiarity || null, word_set_id: wordSet.trim() || null, regional_item_rule: rule, misconception_id: misc || null, duration_s: duration,
    picture_needed: pic, figure_description: figure.trim() || null, author_notes: notes.trim() || null, concepts, wrong: payloadWrong,
    hints: hints.map((x) => x.trim()).filter(Boolean), solution_1: sol1.trim(),
  };
  // live warnings and blockers (warnings never block Save or approval)
  const wc = concepts.map((c) => ({ ...c, ...(conceptMap.get(c.concept_id) ?? {}) }));
  const warnings = englishWarnings({ question_level: qLevel, has_hidden_idea: drv.hidden_idea, inhibition: drv.inhibition, concepts: wc as never,
    wrongOptions: hasOptions ? options.filter((o) => !o.correct).map((o) => o.text) : typedWrong.map((w) => w.value) });
  const blockers = englishBlockers({ question_level: qLevel, item_type_id: itemType || null, concepts, solution1: sol1, misconception_id: misc || null,
    testedItems: new Set(activeItems.map((i) => i.misconception_id)), wrong: payloadWrong.map((w) => ({ tag: w.tag, misconception_id: w.misconception_id, target_concept_id: w.target_concept_id ?? (concepts.find((c) => c.involvement === 1)?.concept_id ?? null) })),
    format, correct: format === 'Spot-the-error' ? correct : hasOptions ? options.find((o) => o.correct)?.text ?? null : correct, word_tiles: tileList, correction });
  const derived = englishDerive({ question_level: qLevel, reading: drv.reading, steps: drv.steps, inhibition: drv.inhibition, has_hidden_idea: drv.hidden_idea, setting_familiarity: familiarity,
    setting_id: settingId || null, item_type_id: itemType || null, concepts, wrongTags: payloadWrong.map((w) => w.tag) });
  const problems = [
    !text.trim() && 'question text', !topicId && 'topic', hasOptions && options.some((o) => !o.text.trim()) && 'an option is empty',
    !hasOptions && !correct.trim() && (format === 'Spot-the-error' ? 'the wrong word' : 'the correct answer'),
    concepts.length > 0 && !concepts.some((c) => c.involvement === 1) && 'a central (1.0) concept',
    wordSet.trim() && !WORD_SET_RE.test(wordSet.trim()) && 'word set ID must look like WS-…',
  ].filter((x): x is string => !!x);
  const save = async () => {
    setBusy(true); setErr(null);
    try { const r = await saveEnglish(payload); onDone(r.question_id); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  if (d === undefined) return <p className="muted">Loading {questionId}…</p>;
  const itemPick = (value: string, set: (v: string) => void, label: string) => (
    <select value={value} onChange={(e) => set(e.target.value)} aria-label={label}>
      <option value="">— pick an item of a tested concept —</option>
      {activeItems.map((i) => <option key={i.misconception_id} value={i.misconception_id}>{i.misconception_id} · {i.description}</option>)}
    </select>);
  const tagPick = (w: WrongState, set: (w: WrongState) => void, label: string) => <>
    <select value={w.tag} onChange={(e) => set({ ...w, tag: e.target.value })} aria-label={label}><option value="">Not tagged</option>{WRONG_TAGS.map((t) => <option key={t} value={t}>{WRONG_TAG_LABEL[t]}</option>)}</select>
    {w.tag === 'misconception' && itemPick(w.misconception_id, (v) => set({ ...w, misconception_id: v }), `${label} misconception`)}
    {w.tag === 'concept_error' && <select value={w.target_concept_id} onChange={(e) => set({ ...w, target_concept_id: e.target.value })} aria-label={`${label} concept`}>
      <option value="">central concept</option>{concepts.map((c) => <option key={c.concept_id} value={c.concept_id}>{c.concept_id}</option>)}</select>}
    <input placeholder="why (optional)" value={w.why} onChange={(e) => set({ ...w, why: e.target.value })} />
  </>;
  const num = (v: string) => (v === '' ? null : Number(v));
  const ynSel = (k: 'irrelevant_info' | 'is_pure_fact' | 'hidden_idea', label: string) => (
    <label className="field"><span>{label}</span><select value={drv[k] === null ? '' : drv[k] ? 'Y' : 'N'} onChange={(e) => setDrv({ ...drv, [k]: e.target.value === '' ? null : e.target.value === 'Y' })}>
      <option value="">—</option><option value="N">N</option><option value="Y">Y</option></select></label>);
  return (
    <div className="add-form card eng-form">
      <div className="add-head"><h3>{d ? `Edit ${d.question.question_id} (v${d.question.current_version}${['draft', 'in_review'].includes(d.version.status) ? ', changed in place' : ', saved as a new version'})` : `Add an English question to ${topic?.topic_id} · ${topic?.name}`}</h3>
        <span className="muted small">{d ? 'Explicit Save; every change is logged before → after' : 'Saved as Needs review · Manual · attributes and originality pending'}</span></div>
      <div className="row-fields">
        <label className="field"><span>Level <b>*</b> <span className="muted">(class it is written for)</span></span><select value={level} onChange={(e) => setLevel(Number(e.target.value))}>{[1, 2, 3, 4, 5, 6].map((c) => <option key={c} value={c}>Class {c}</option>)}</select></label>
        <label className="field"><span>Question level <span className="muted">(approval needs it)</span></span><select value={qLevel ?? ''} onChange={(e) => setQLevel(num(e.target.value))}><option value="">—</option>{LEVELS.map((l) => <option key={l} value={l}>{lvlText(l)}</option>)}</select></label>
        <label className="field"><span>Item type <span className="muted">(approval needs it)</span></span><select value={itemType} onChange={(e) => setItemType(e.target.value)}><option value="">—</option>
          {types.filter((t) => t.status === 'active' || t.item_type_id === itemType).map((t) => <option key={t.item_type_id} value={t.item_type_id}>{t.item_type_id} · {t.name}</option>)}</select></label>
        <label className="field"><span>Format <b>*</b></span><select value={format} onChange={(e) => { setFormat(e.target.value); setOptions(resizeOptions(options, e.target.value)); }}>{ENGLISH_FORMATS.map((x) => <option key={x}>{x}</option>)}</select></label>
      </div>
      <label className="field"><span>Question text <b>*</b></span><textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} /></label>
      {hasOptions && <div className="field"><span>Options <b>*</b> <span className="muted">(tick the correct one; tag wrong ones only where confident)</span></span>
        {options.map((o, i) => <div key={i} className="opt-row">
          <input type="radio" name="eng-correct" checked={o.correct} onChange={() => setOptions(options.map((x, j) => ({ ...x, correct: j === i })))} aria-label={`Option ${'ABCD'[i]} is correct`} />
          <span className="mono">{'ABCD'[i]}</span>
          <input value={o.text} disabled={format === 'True/False'} onChange={(e) => setOptions(options.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} aria-label={`Option ${'ABCD'[i]}`} />
          {!o.correct && tagPick(wrong[i + 1] ?? blankWrong, (w) => setWrong({ ...wrong, [i + 1]: w }), `Option ${'ABCD'[i]} tag`)}
        </div>)}</div>}
      {(format === 'Reorder-words' || format === 'Spot-the-error') && <label className="field"><span>{format === 'Reorder-words' ? 'Word tiles (as shown, separated by /)' : 'The sentence (its words are split for tapping)'} <b>*</b></span>
        <input value={tiles} onChange={(e) => setTiles(e.target.value)} placeholder={format === 'Reorder-words' ? 'kite / flies / Meena / a' : "The dog wagged it's tail happily."} />
        <span className="tiles small">{tileList.map((t, i) => <span key={i} className={`tile ${format === 'Spot-the-error' && t === correct ? 'wrong-word' : ''}`}>{t}</span>)}</span></label>}
      {!hasOptions && <div className="row-fields">
        {format === 'Spot-the-error' ? <>
          <label className="field"><span>Wrong word (to tap) <b>*</b></span><select value={correct} onChange={(e) => setCorrect(e.target.value)}><option value="">—</option>{tileList.map((t, i) => <option key={i} value={t}>{t}</option>)}</select></label>
          <label className="field"><span>Correction <b>*</b></span><input value={correction} onChange={(e) => setCorrection(e.target.value)} /></label>
        </> : <label className="field"><span>Correct answer <b>*</b></span><input value={correct} onChange={(e) => setCorrect(e.target.value)} /></label>}
        <label className="field"><span>Also accepted <span className="muted">(one per line: spellings, contractions)</span></span><textarea rows={2} value={accepted} onChange={(e) => setAccepted(e.target.value)} /></label>
      </div>}
      {!hasOptions && <div className="field"><span>Tagged wrong answers <span className="muted">(optional)</span></span>
        {typedWrong.map((w, i) => <div key={i} className="opt-row"><input value={w.value} placeholder="wrong answer" onChange={(e) => setTypedWrong(typedWrong.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
          {tagPick(w, (nw) => setTypedWrong(typedWrong.map((x, j) => (j === i ? { ...nw, value: x.value } : x))), `Wrong answer ${i + 1} tag`)}
          <button className="link small" onClick={() => setTypedWrong(typedWrong.filter((_, j) => j !== i))}>Remove</button></div>)}
        <button className="link small" onClick={() => setTypedWrong([...typedWrong, { ...blankWrong, value: '' }])}>+ Wrong answer</button></div>}

      <fieldset className="field"><span>Concepts tested <span className="muted">(involvement 1.0 central · 0.5 · 0.2; at least one 1.0)</span></span>
        {concepts.map((c, i) => <div key={c.concept_id} className="opt-row">
          <select value={c.involvement} onChange={(e) => setConcepts(concepts.map((x, j) => (j === i ? { ...x, involvement: Number(e.target.value) } : x)))} aria-label={`Involvement of ${c.concept_id}`}>{INVOLVEMENTS.map((n) => <option key={n} value={n}>{n.toFixed(1)}</option>)}</select>
          <span className="grow">{conceptMap.get(c.concept_id) ? <ConceptNotes c={conceptMap.get(c.concept_id)!} /> : <span className="mono">{c.concept_id}</span>}</span>
          <button className="link small" onClick={() => setConcepts(concepts.filter((_, j) => j !== i))}>Remove</button></div>)}
        <div className="concept-picks">
          {local.filter((c) => !concepts.some((x) => x.concept_id === c.concept_id)).map((c) => <button key={c.concept_id} className="link small left" onClick={() => setConcepts([...concepts, { concept_id: c.concept_id, involvement: concepts.some((x) => x.involvement === 1) ? 0.5 : 1 }])}>
            + <span className="mono">{c.concept_id}</span> {c.name}{c.regional_flag ? ' · regional' : ''}</button>)}
        </div>
        <input placeholder="Find another Grammar concept (ID, name or old NEW-xx ID)" value={search} onChange={(e) => setSearch(e.target.value)} />
        {found.filter((c) => !concepts.some((x) => x.concept_id === c.concept_id)).slice(0, 8).map((c) => <button key={c.concept_id} className="link small left" onClick={() => { setConcepts([...concepts, { concept_id: c.concept_id, involvement: concepts.some((x) => x.involvement === 1) ? 0.5 : 1 }]); setSearch(''); }}>
          + <span className="mono">{c.concept_id}</span> {c.name}{c.aliases?.length ? <span className="muted"> ({c.aliases.join(', ')})</span> : null}</button>)}
      </fieldset>
      <label className="field"><span>Misconception targeted <span className="muted">(an item of a tested concept; no free text)</span></span>{itemPick(misc, setMisc, 'Misconception targeted')}</label>

      <div className="row-fields">
        <label className="field"><span>Reading (1–5)</span><select value={drv.reading ?? ''} onChange={(e) => setDrv({ ...drv, reading: num(e.target.value) })}><option value="">—</option>{[1, 2, 3, 4, 5].map((n) => <option key={n}>{n}</option>)}</select></label>
        <label className="field"><span>Steps</span><input type="number" min={1} max={20} value={drv.steps ?? ''} onChange={(e) => setDrv({ ...drv, steps: num(e.target.value) })} /></label>
        <label className="field"><span>Inhibition (0–3)</span><select value={drv.inhibition ?? ''} onChange={(e) => setDrv({ ...drv, inhibition: num(e.target.value) })}><option value="">—</option>{[0, 1, 2, 3].map((n) => <option key={n}>{n}</option>)}</select></label>
        <label className="field"><span>Visual (0–3)</span><select value={drv.visual ?? ''} onChange={(e) => setDrv({ ...drv, visual: num(e.target.value) })}><option value="">—</option>{[0, 1, 2, 3].map((n) => <option key={n}>{n}</option>)}</select></label>
        {ynSel('irrelevant_info', 'Irrelevant info')}{ynSel('is_pure_fact', 'IsPureFact')}{ynSel('hidden_idea', 'Hidden idea')}
      </div>
      <div className="row-fields">
        <label className="field"><span>Setting <span className="muted">(blank = bare)</span></span><select value={settingId} onChange={(e) => setSettingId(e.target.value)}><option value="">Bare (none)</option>
          {settings.map((s) => <option key={s.setting_id} value={s.setting_id}>{s.name} · {s.setting_id}{s.status === 'proposed' ? ' (proposed)' : ''}</option>)}</select></label>
        <label className="field"><span>Setting familiarity</span><select value={familiarity} onChange={(e) => setFamiliarity(e.target.value)}>{SETTING_FAMILIARITY.map((x) => <option key={x}>{x}</option>)}</select></label>
        <label className="field"><span>Regional item rule {ruleFrom && !ruleTouched ? <span className="muted">(copied from {ruleFrom.concept_id})</span> : null}</span>
          <select value={rule ?? ''} onChange={(e) => { setRuleTouched(true); setRule(e.target.value || null); }}><option value="">—</option>{REGIONAL_RULES.map((r) => <option key={r} value={r}>{REGIONAL_RULE_LABEL[r]}</option>)}</select></label>
        <label className="field"><span>Expected duration</span><select value={duration ?? ''} onChange={(e) => setDuration(num(e.target.value))}><option value="">—</option>{[30, 60, 90, 120].map((n) => <option key={n} value={n}>{n} s</option>)}</select></label>
      </div>
      <div className="row-fields">{hints.map((x, i) => <label key={i} className="field"><span>Hint {i + 1}{i === 0 ? <span className="muted"> (the rule's name)</span> : null}</span><input value={x} onChange={(e) => setHints(hints.map((y, j) => (j === i ? e.target.value : y)))} /></label>)}</div>
      <label className="field"><span>Solution 1 <span className="muted">(approval needs it: the rule + why the key wrong options are wrong; stay inside the concept's rule)</span></span><textarea rows={3} value={sol1} onChange={(e) => setSol1(e.target.value)} /></label>
      <button className="link small left" onClick={() => setMore(!more)} aria-expanded={more}>{more ? '▾' : '▸'} More (optional): word set, picture, notes</button>
      {more && <div className="more-fields">
        <label className="field"><span>Word set ID <span className="muted">(WS-…, free text until the word lists exist)</span></span><input value={wordSet} onChange={(e) => setWordSet(e.target.value)} /></label>
        <label className="check small"><input type="checkbox" checked={pic} onChange={(e) => setPic(e.target.checked)} /> Picture needed</label>
        {pic && <label className="field"><span>Figure description <b>*</b></span><textarea rows={2} value={figure} onChange={(e) => setFigure(e.target.value)} /></label>}
        <label className="field"><span>Author notes</span><textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
      </div>}
      <div className="save-box small">
        <div><strong>Derived:</strong> tier {derived.tier ?? '—'} · load {derived.load ?? '—'} · trap {derived.trapLevel} · markers {derived.markers}{derived.markerList.length ? ` (${derived.markerList.join(', ')})` : ''} · clone group {derived.cloneGroup ?? '—'}</div>
        {warnings.length > 0 && <div className="sci-warnings" role="note"><strong>Review warnings</strong> <span className="muted">(never block)</span><ul>{warnings.map((w, i) => <li key={i} className={`eng-warn ${w.code}`}>{w.message}</li>)}</ul></div>}
        {blockers.length > 0 && <div className="muted">Saves fine; approval waits for: {blockers.join(' · ')}</div>}
        {d && <label className="field"><span>Reason for the change <span className="muted">(optional; logged)</span></span><input value={reason} onChange={(e) => setReason(e.target.value)} /></label>}
      </div>
      {problems.length > 0 && <ul className="error small add-errors">{problems.map((p) => <li key={p}>Missing: {p}</li>)}</ul>}
      {err && <p className="error small">{err}</p>}
      <div className="form-actions"><button disabled={busy || problems.length > 0} onClick={save}>{busy ? 'Saving…' : 'Save'}</button><button className="link" onClick={() => onDone(null)}>Cancel</button></div>
    </div>
  );
}

// ================================================================ Q43: add / edit an English concept
/** Add (ID from the key registry, kind grammar_concept) or edit a concept and its misconception items. Explicit Save;
 *  items are added / edited / retired, never deleted, numbers never reused; Retire only when no open or approved question
 *  tests it as central (the SQL checks); Approved on save; audited before → after (migration 0058). */
export function ConceptForm({ topic, conceptId, onDone }: { topic: { topic_id: string; name: string; class: number }; conceptId: string | null; onDone: (savedId: string | null) => void }) {
  const [d, setD] = useState<ConceptDraft | null>(conceptId ? null : BLANK_CONCEPT(topic.class));
  const [status, setStatus] = useState<string>('active');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [nUses, setNUses] = useState<number | null>(null);
  useEffect(() => {
    if (!conceptId) return;
    conceptPage(conceptId).then((p) => {
      if (!p) { setErr(`Concept ${conceptId} doesn't exist.`); return; }
      setD(draftOf(p.concept, p.items)); setStatus(p.concept.status);
      setNUses(p.questions.filter((q) => !q.retired_at && q.involvement === 1 && ['draft', 'in_review', 'approved'].includes(q.status)).length);
    }).catch((e) => setErr(e.message));
  }, [conceptId]);
  if (!d) return <div className="add-form card"><p className="muted">{err ?? `Loading ${conceptId}…`}</p></div>;
  const set = (patch: Partial<ConceptDraft>) => setD({ ...d, ...patch });
  const problems = conceptProblems(d);
  const run = async (f: () => Promise<{ concept_id: string }>) => {
    setBusy(true); setErr(null);
    try { const r = await f(); onDone(r.concept_id); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const save = () => run(() => saveGrammarConcept(conceptPayload(d, conceptId ? { action: 'edit', concept_id: conceptId } : { action: 'create', topic_id: topic.topic_id }, reason)));
  const item = (i: number, patch: Partial<ConceptDraft['items'][number]>) => set({ items: d.items.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  return (
    <div className="add-form card concept-form">
      <div className="add-head"><h3>{conceptId ? <>Edit concept {conceptId}{status === 'retired' && <span className="tag gone">Retired</span>}</> : <>Add an English concept to {topic.topic_id} · {topic.name}</>}</h3>
        <span className="muted small">{conceptId ? 'Explicit Save; every change is logged before → after' : `The ID is given on Save from the key registry: the next free ${topic.topic_id}-Cnn (never reused)`} · Approved on save</span></div>
      <div className="row-fields">
        <label className="field grow"><span>Name <b>*</b></span><input value={d.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <label className="field"><span>First taught <b>*</b></span><select value={d.cls} onChange={(e) => { const c = Number(e.target.value); set({ cls: c, classes: d.classes.includes(c) ? d.classes : [...d.classes, c].sort() }); }}>
          {[1, 2, 3, 4, 5, 6].map((c) => <option key={c} value={c}>Class {c}</option>)}</select></label>
        <fieldset className="field"><span>Classes</span><span className="class-checks">{[1, 2, 3, 4, 5, 6].map((c) => <label key={c} className="check small">
          <input type="checkbox" checked={d.classes.includes(c)} disabled={c === d.cls} onChange={(e) => set({ classes: e.target.checked ? [...d.classes, c].sort() : d.classes.filter((x) => x !== c) })} /> {c}</label>)}</span></fieldset>
      </div>
      <label className="field"><span>Rule <b>*</b> <span className="muted">(one or two sentences, as the child is taught it)</span></span><textarea rows={2} value={d.rule} onChange={(e) => set({ rule: e.target.value })} /></label>
      <label className="field"><span>Examples</span><textarea rows={2} value={d.examples} onChange={(e) => set({ examples: e.target.value })} /></label>
      <div className="row-fields">
        <label className="field"><span>Frequency</span><select value={d.frequency} onChange={(e) => set({ frequency: e.target.value as ConceptDraft['frequency'] })}><option value="">—</option><option>Common</option><option>Less common</option></select></label>
        <label className="field"><span>Exception</span><select value={d.exception} onChange={(e) => set({ exception: e.target.value as ConceptDraft['exception'] })}><option value="">—</option><option value="N">N</option><option value="Y">Y</option></select></label>
        <label className="field"><span>Regional (UK / India vs US)</span><select value={d.regionalRule} onChange={(e) => set({ regionalRule: e.target.value as ConceptDraft['regionalRule'] })}>
          <option value="">No flag</option>{REGIONAL_RULES.map((r) => <option key={r} value={r}>{REGIONAL_RULE_LABEL[r]}</option>)}</select></label>
      </div>
      {d.regionalRule && <div className="row-fields">
        <label className="field grow"><span>Regional note</span><input value={d.regionalNote} onChange={(e) => set({ regionalNote: e.target.value })} /></label>
        <label className="field grow"><span>Other forms <span className="muted">(US forms, comma-separated; for the review warning)</span></span><input value={d.otherForms} onChange={(e) => set({ otherForms: e.target.value })} /></label>
      </div>}
      <fieldset className="field"><span>Misconception items <span className="muted">(numbered; edit or retire, never deleted; numbers are never reused; at least one active)</span></span>
        <ol className="plain-ol item-edit">{d.items.map((i, k) => <li key={i.item_no ?? `new-${k}`} className={i.status === 'retired' ? 'retired' : ''}>
          <span className="mono muted">{i.item_no !== undefined ? `#${i.item_no}` : 'new'}</span>
          <input value={i.text} disabled={i.status === 'retired'} placeholder="What the child wrongly thinks or does" onChange={(e) => item(k, { text: e.target.value })} aria-label={`Misconception item ${i.item_no ?? 'new'}`} />
          {i.item_no === undefined ? <button className="link small" onClick={() => set({ items: d.items.filter((_, j) => j !== k) })}>Remove</button>
            : <button className="link small" onClick={() => item(k, { status: i.status === 'retired' ? 'active' : 'retired' })}>{i.status === 'retired' ? 'Restore' : 'Retire'}</button>}
        </li>)}</ol>
        <button className="link small left" onClick={() => set({ items: [...d.items, { text: '', status: 'active' }] })}>+ Add misconception item</button>
      </fieldset>
      <div className="row-fields">
        <label className="field grow"><span>Secondary topics <span className="muted">(topic IDs, comma-separated)</span></span><input value={d.secondary} onChange={(e) => set({ secondary: e.target.value })} /></label>
        <label className="field grow"><span>Aliases <span className="muted">(old IDs, searchable)</span></span><input value={d.aliases} onChange={(e) => set({ aliases: e.target.value })} /></label>
      </div>
      <label className="field"><span>Source <span className="muted">(labels and citations only: never book text)</span></span><input value={d.sourceNote} onChange={(e) => set({ sourceNote: e.target.value })} /></label>
      <label className="field"><span>Notes</span><textarea rows={2} value={d.notes} onChange={(e) => set({ notes: e.target.value })} /></label>
      {(conceptId || d.checkNotes) && <label className="field"><span>Check notes</span><textarea rows={2} value={d.checkNotes} onChange={(e) => set({ checkNotes: e.target.value })} /></label>}
      <label className="field"><span>Reason for the change <span className="muted">(optional; logged)</span></span><input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      {problems.length > 0 && <ul className="error small add-errors">{problems.map((x) => <li key={x}>Missing: {x}</li>)}</ul>}
      {err && <p className="error small">{err}</p>}
      <div className="form-actions">
        <button disabled={busy || problems.length > 0} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
        <button className="link" onClick={() => onDone(null)}>Cancel</button>
        {conceptId && <span className="spacer" />}
        {conceptId && status !== 'retired' && <button className="link small danger" disabled={busy || (nUses ?? 0) > 0}
          title={(nUses ?? 0) > 0 ? `It is the central (1.0) concept of ${nUses} open or approved question(s): move or retire those first` : 'Retire hides the concept; nothing is deleted and its ID stays'}
          onClick={() => run(() => saveGrammarConcept({ action: 'retire', concept_id: conceptId, reason: reason.trim() || null }))}>Retire concept{(nUses ?? 0) > 0 ? ` (central in ${nUses})` : ''}</button>}
        {conceptId && status === 'retired' && <button className="secondary" disabled={busy} onClick={() => run(() => saveGrammarConcept({ action: 'restore', concept_id: conceptId, reason: reason.trim() || null }))}>Restore concept</button>}
      </div>
    </div>
  );
}

// ================================================================ #/concepts/<id>
export function ConceptScreen({ id }: { id: string }) {
  const [p, setP] = useState<Awaited<ReturnType<typeof conceptPage>> | undefined>(undefined);
  const [err, setErr] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => { setP(undefined); conceptPage(id).then(setP).catch((e) => setErr(e.message)); }, [id, tick]);
  if (err) return <main><p className="error">Couldn't load {id}: {err}</p></main>;
  if (p === undefined) return <main><p className="muted">Loading {id}…</p></main>;
  if (p === null) return <main><p>Concept {id} doesn't exist. <a href="#/">Home</a></p></main>;
  const c = p.concept;
  const topicLink = (t: { topic_id: string; name: string; class: number; chapter_id: string }) => <a href={browseHash({ subject: subjectOfChapter(t.chapter_id), cls: String(t.class), ch: t.chapter_id, topic: t.topic_id, tab: 'concepts' })}>{t.name}</a>;
  const live = p.questions.filter((q) => !q.retired_at);
  return (
    <main className="wide concept-page">
      <div className="topic-head">
        <h1>{c.name} <Id>{c.concept_id}</Id>{c.regional_flag && <span className="tag setting">Regional · {ruleText(c.regional_item_rule)}</span>}{c.status !== 'active' && <span className="tag">{c.status}</span>}</h1>
        <div className="small">{p.topic ? <>Topic {topicLink(p.topic)} <Id>{p.topic.topic_id}</Id></> : null}{c.aliases?.length ? <span className="muted"> · old IDs {c.aliases.join(', ')}</span> : null}</div>
        {/* Q43: Edit on the concept page (a detail page, like the question pane: shown in Read and Edit mode) */}
        {c.subject === 'grammar' && !editing && <div className="actions"><button className="secondary" onClick={() => setEditing(true)}>{c.status === 'retired' ? 'Edit or restore…' : 'Edit concept'}</button></div>}
      </div>
      {editing && p.topic && <ConceptForm topic={p.topic} conceptId={c.concept_id} onDone={(saved) => { setEditing(false); if (saved) setTick((t) => t + 1); }} />}
      <dl className="kv one">
        <div><dt>Rule</dt><dd className="prewrap">{c.rule ?? '—'}</dd></div>
        <div><dt>Examples</dt><dd className="prewrap">{c.examples ?? '—'}</dd></div>
        <div><dt>First taught</dt><dd>Class {c.class}</dd></div>
        <div><dt>Classes</dt><dd>{c.classes?.join(', ') ?? '—'}</dd></div>
        <div><dt>Frequency</dt><dd>{c.frequency ?? '—'}</dd></div>
        <div><dt>Exception</dt><dd>{yn(c.is_exception)}</dd></div>
        <div><dt>Regional</dt><dd>{c.regional_flag ? <>{ruleText(c.regional_item_rule)}{c.regional_note ? <> · {c.regional_note}</> : null}{c.regional_other_forms?.length ? <> · other forms: <strong>{c.regional_other_forms.join(', ')}</strong></> : null}</> : 'No flag'}</dd></div>
        <div><dt>Misconceptions</dt><dd>{p.items.length ? <ol className="plain-ol">{p.items.map((i) => <li key={i.misconception_id} className={i.status === 'retired' ? 'muted' : ''}>{i.description} <Id>{i.misconception_id}</Id>{i.status !== 'active' ? ` (${i.status})` : ''}</li>)}</ol> : '—'}</dd></div>
        <div><dt>Secondary topics</dt><dd>{p.secondary.length ? p.secondary.map((t, i) => <span key={t.topic_id}>{i > 0 && ' · '}{topicLink(t)} <Id>{t.topic_id}</Id></span>) : '—'}</dd></div>
        <div><dt>Notes</dt><dd className="prewrap">{c.notes ?? '—'}</dd></div>
        {c.check_notes && <div><dt>Check notes</dt><dd className="prewrap">{c.check_notes}</dd></div>}
        {c.source_note && <div><dt>Sources (labels)</dt><dd>{c.source_note}</dd></div>}
      </dl>
      <h2 className="small-h">Questions using it · {live.length}</h2>
      {live.length === 0 ? <p className="muted">No questions use this concept yet.</p> : <div className="concept-qs">{live.map((q) => (
        <a key={q.question_id} className="qrow" href={`#/q/${q.question_id}`} title={q.text}>
          <span className="qid mono">{q.question_id}</span><span className="qtext">{q.text}</span>
          <span className="muted small inv">{q.involvement === 1 ? 'central' : q.involvement === 0.5 ? 'secondary' : 'minor'} {q.involvement.toFixed(1)}</span>
          <span className="tag">{q.item_type_id ?? 'IT —'}</span>
          <span className="lvl">{qLevelText(q.question_level) ?? 'Q-level —'}</span>
          <span className={`qstatus small st-${q.status}`}>{statusLabel(q)}</span>
        </a>))}</div>}
    </main>
  );
}
