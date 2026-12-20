import { passageRow, type PassageRow } from './passageApi';
import { questionPassageBlockers } from './passageLogic';
import { PassagePanel } from './Passages';
import { LEVEL_LABEL } from './passageLogic';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { questionDetail, type QuestionDetailData } from './api';
import { browseHash, derivedRows, involvementOf, tierBasisLabel, signatureRows, STATUS_LABEL, subjectOfChapter, TAG_LABEL } from './logic';
import { latestOriginality, officialLink, sourceItems, type OriginalityCheck } from './sourcesApi';
import { questionFromDb } from '../../shared/fromDb.ts';
import { SCIENCE_QUESTION_TYPES } from '../../shared/types.ts';
import { scienceDerive } from '../../shared/science-derive.ts';
import { scienceWarnings } from '../../shared/science-warnings.ts';
import { ScienceDerivedKV } from './ScienceDerivedKV';
import { structureDiff } from '../../shared/save.ts';
import { textsOf } from '../../shared/version.ts';
import { bundleOf, retire, setStatus } from './editApi';
import { supabase } from './supabase';
import { OriginFlags } from './AddQuestions';
import { Id } from './Id';
import { scienceDetail, type ScienceDetail } from './scienceApi';
import { mainRowLook, primaryConfirmedOnApproval, rankLabel, scienceBlockers, writersPick } from './scienceLogic';
import { IMAGE_STATUS_LABEL, ImagePanel } from './ImagePanel';
import type { ImageBrief } from '../../shared/image-brief.ts';
import { approveQuestions, shortReason } from './reviewApi';
import { ItemDecide, PrimaryDecide, SettingDecide } from './Proposals';
import { ScienceReview } from './ScienceReview';
import { EnglishBody, englishBlockersOf, useEnglishInfo } from './English';
import { qLevelText } from './englishLogic';
import { TimeBoxes } from './TimeBoxes';
import { Fold } from './Fold';
import { openFold, useViewPrefs } from './viewPrefs';

/** Images PR (DL-040): the image panel of the version shown (current versions only). */
function imagePanelOf(d: QuestionDetailData, onChanged: () => void) {
  const q = d.question as unknown as { question_id: string; subject: string; bank: string }, v = d.version as unknown as {
    version_id: number; version_no: number; status: string; image_status: string | null; image_path: string | null; figure_description: string | null; image_brief: ImageBrief | null };
  return <ImagePanel key={`image-${v.version_id}`} q={{ question_id: q.question_id, subject: q.subject, bank: q.bank, version_id: v.version_id, version_no: v.version_no, status: v.status,
    image_status: v.image_status, image_path: v.image_path, figure_description: v.figure_description, image_brief: v.image_brief ?? null }} onChanged={onChanged} />;
}

/** A keyboard review command from Browse (D6): A approve · R reject · F needs review. */
export interface ReviewCommand { kind: 'approve' | 'reject' | 'flag'; n: number }

export function QuestionDetail({ id, versionNo, onVersion, onEdit, reloadKey = 0, onChanged, command, onAdvance }: {
  id: string; versionNo: number | null; onVersion: (v: number | null) => void; onEdit?: () => void; reloadKey?: number; onChanged?: () => void;
  command?: ReviewCommand | null; onAdvance?: () => void;
}) {
  const [d, setD] = useState<QuestionDetailData | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [compare, setCompare] = useState<number | null>(null);
  useEffect(() => {
    setD(undefined); setError(null);
    questionDetail(id, versionNo).then(setD).catch((e) => setError(e.message));
  }, [id, versionNo, reloadKey, tick]);
  // Science (0035): content rows, ranks and items, loaded here so Approve knows the Science blockers too
  const sciVid = d && d.question.subject === 'science' ? d.version.version_id : null;
  const [sx, setSx] = useState<ScienceDetail | null>(null);
  const [sxErr, setSxErr] = useState<string | null>(null);
  useEffect(() => { setSx(null); setSxErr(null); if (sciVid) scienceDetail(sciVid).then(setSx).catch((e) => setSxErr(e.message)); }, [sciVid, tick]);
  // English E4 (0056): derived values, warnings, concept notes and items, so Approve knows the English blockers too
  const { x: ex, err: exErr } = useEnglishInfo(d ?? null, tick);
  // Passage model (0065): a passage question's passage state, so Approve says why it is off (the database checks it too)
  const pid = d ? ((d.question as unknown as { passage_id?: string | null }).passage_id ?? null) : null;
  const [prow, setProw] = useState<PassageRow | null>(null);
  useEffect(() => { setProw(null); if (pid) passageRow(pid).then(setProw).catch(() => setProw(null)); }, [pid, tick]);

  if (error) return <p className="error">Couldn't load {id}: {error}</p>;
  if (d === undefined) return <p className="muted">Loading {id}…</p>;
  if (d === null) return <p>Question {id} doesn't exist.</p>;

  const { question: q, version: v } = d;
  const passageId = (q as unknown as { passage_id?: string | null }).passage_id ?? null;
  const isCurrent = v.version_no === q.current_version;
  const labelOf = (part: string) => (part ? `(${part}) ` : '');
  const answerBlocks = d.parts.length
    ? d.parts.map((p) => ({ part: p.part_label, text: p.text, format: p.format, correct: p.correct, accepted: p.accepted }))
    : [{ part: '', text: null as string | null, format: v.format, correct: v.correct ?? '', accepted: v.accepted }];

  const refresh = () => { setTick((t) => t + 1); onChanged?.(); };
  // Clean reading view §4: question first (header, actions, preview), then folded sections with remembered pins
  const history = <HistoryFold d={d} compare={compare} setCompare={setCompare} onVersion={onVersion} />;
  const sources = <SourcesFold d={d} />;
  return (
    <div className="detail">
      <div className="detail-head">
        <div>
          <div className="detail-id">{q.question_id}{q.bank === 'gold' && <span className="tag gold">Gold · never published</span>}
            {/* Q4 (15 Nov 2026): the question's own Level, not its topic's classes */}
            <span className={`tag level lv-here${q.level === null ? ' lv-unset' : ''}`} title={q.level === null ? `No Level yet: its topic's class ${d.effectiveLevel} is used` : `Level ${q.level}: written for class ${q.level}`}>{q.level === null ? `Level — (class ${d.effectiveLevel} used)` : `Level ${q.level}`}</span>
            {/* Q44: English shows its question level with the label next to the class Level ("Q-level 3 · Complex") */}
            {q.subject === 'grammar' && <span className="tag qlevel" title="English question level (1–3 School · 4 Achiever · 5 Super Achiever)">{qLevelText((v as unknown as { question_level: number | null }).question_level) ?? 'Q-level —'}</span>}
            {/* Q47: a surplus passing question, a twin of the one kept for its slot */}
            {q.subject === 'grammar' && (q as unknown as { is_extra?: boolean }).is_extra && <span className="tag extra" title="Extra: a surplus passing question, imported as a twin of the one kept for its slot">Extra</span>}
            {/* Passage model (0065): a passage question is always shown with its passage */}
            {passageId && <a className="tag passage-chip" href={`#/passage/${passageId}`} title="Reading passage of this question">{passageId}</a>}
            {passageId && (v as unknown as { comprehension_level?: string | null }).comprehension_level && <span className="tag">{LEVEL_LABEL[(v as unknown as { comprehension_level: string }).comprehension_level]}</span>}</div>
          <div className="muted small">{q.file_key ? `${q.file_key} · ` : ''}{v.format}</div>
        </div>
        <div className="muted small right">
          <span className={`qstatus st-${q.retired_at ? 'retired' : v.status}`}>{q.retired_at ? 'Retired' : STATUS_LABEL[v.status] ?? v.status}</span> · v{v.version_no}{!isCurrent && <> of {q.current_version}</>}
          {q.approved_version && q.approved_version !== v.version_no ? <> · approved v{q.approved_version}</> : null}
        </div>
      </div>
      {q.subject === 'science' ? <ScienceBody d={d} x={sx} err={sxErr} isCurrent={isCurrent} onVersion={onVersion} onSaved={refresh} history={history}
        actions={isCurrent ? <Actions key={v.version_id} d={d} onEdit={onEdit} onChanged={refresh} command={command} onAdvance={onAdvance}
          extra={q.bank === 'production' ? (sx ? scienceBlockersOf(d, sx) : ['checking its content rows…']) : []}
          fixes={sx ? <PendingFixes d={d} x={sx} onDone={refresh} /> : null} /> : null} />
        : q.subject === 'grammar' ? <>{passageId && <PassagePanel id={passageId} />}<EnglishBody d={d} x={ex} err={exErr} isCurrent={isCurrent} onVersion={onVersion} h={{ Section, KV, Fold, Warnings: WarningsFold, history, sources, pending: isCurrent && d.flags ? <PendingBanners f={d.flags} gold={q.bank === 'gold'} /> : null, nPending: pendingCount(d) }}
            actions={isCurrent ? <Actions key={v.version_id} d={d} onEdit={onEdit} onChanged={refresh} command={command} onAdvance={onAdvance}
              extra={q.bank === 'production' ? (ex ? [...englishBlockersOf(d, ex), ...(passageId ? questionPassageBlockers(prow, passageId, (v as unknown as { reading: number | null }).reading) : [])] : ['checking its English fields…']) : []} /> : null} /></> : <>
      {!isCurrent && <div className="notice small">You're looking at an older version. <button className="link" onClick={() => onVersion(null)}>Show current (v{q.current_version})</button></div>}
      {isCurrent && <Actions key={v.version_id} d={d} onEdit={onEdit} onChanged={refresh} command={command} onAdvance={onAdvance} />}

      <div className="preview">
        <div className="eyebrow">Preview (as the child sees it)</div>
        <div className="stem">{v.text}</div>
        {v.image_path && <FigureImage path={v.image_path} alt={v.figure_description ?? 'Figure'} />}
        {v.figure_description && (
          <div className="figure small">
            <span className="tag">{IMAGE_STATUS_LABEL[v.image_status ?? 'needs_image'] ?? 'Image'}</span> {v.figure_description}
          </div>
        )}
        {answerBlocks.map((a) => {
          const opts = d.options.filter((o) => o.part_label === a.part);
          const wrong = d.wrong.filter((w) => w.part_label === a.part);
          return (
            <div key={a.part || 'q'} className="answer-block">
              {a.text && <div className="part-text">{a.text}</div>}
              {opts.length > 0 ? (
                <div className="options">
                  {opts.map((o) => {
                    const w = wrong.find((x) => x.value === o.text || x.option_position === o.position);
                    return (
                      <div key={o.position} className={`option ${o.is_correct ? 'correct' : ''}`}>
                        <span className="opt-label">{String.fromCharCode(64 + o.position)} · {o.text}{o.is_correct ? ' ✓' : ''}</span>
                        <span className="small muted">{o.is_correct ? 'Correct' : w ? <Tag w={w} d={d} /> : <span className="untagged">Not tagged</span>}</span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="typed small">
                  {a.format === 'Typed-time' && <div className="time-preview"><TimeBoxes value={a.correct ?? ''} /> <span className="muted">two boxes, hh : mm (checked per box: 3 = 03; no a.m./p.m.)</span></div>}
                  {a.text ? '' : labelOf(a.part)}Answer: <strong>{a.correct}</strong> <span className="muted">({a.format}{a.accepted?.length ? `; also accepted: ${a.accepted.join(', ')}` : ''})</span>
                  {wrong.length > 0 && (
                    <ul className="wrong-list">{wrong.map((w, i) => <li key={i}><strong>{w.value}</strong> — <Tag w={w} d={d} /></li>)}</ul>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <Fold id="solution" byDefault title="Solution 1" summary={d.solutions.some((s) => s.slot === 1 && s.text.trim()) ? (d.solutions.some((s) => s.slot === 2) ? '+ a second way' : null) : <span className="warn-text">empty</span>}>
        {d.solutions.map((s) => (
          <div key={s.slot} className="small sol">
            {s.slot === 2 && <span className="muted">{s.type ?? 'Second way'}{s.strategy ? ` · ${s.strategy}` : ''}: </span>}
            <span className="prewrap">{s.text}</span>
          </div>
        ))}
      </Fold>
      <Fold id="hints" title="Hints" summary={d.hints.length ? `${d.hints.length} · after a wrong answer` : 'none'}>
        {d.hints.length ? <ol className="hints small">{d.hints.map((h) => <li key={h.level} className="prewrap">{h.text}</li>)}</ol> : <div className="muted small">None.</div>}
      </Fold>
      <Fold id="image" title="Image" summary={v.image_status ? IMAGE_STATUS_LABEL[v.image_status] ?? v.image_status : v.figure_description ? 'figure described' : 'none'}>
        {isCurrent ? imagePanelOf(d, refresh) : <div className="muted small">{v.figure_description ?? 'No figure.'}</div>}
      </Fold>
      <Fold id="attributes" title="Attributes" summary={d.flags?.attributes_pending && q.bank === 'production' ? <span className="warn-text">pending</span> : [v.math_difficulty, v.tier && `tier ${v.tier}`, v.strategy !== null && `strategy ${v.strategy}`].filter(Boolean).join(' · ') || null}>
        <Section title="Placement">
          <div className="placement small">
            <div><span className="muted">Level</span> <strong>{q.level ?? '—'}</strong>{q.level ? ` (written for class ${q.level})` : ` (not set yet; class ${q.class} is used)`}</div>
            <div><span className="muted">Appears in</span>{' '}
              {d.placements.length === 0 ? <strong className="error">no class: the level is above every class its topic is in</strong>
                : d.placements.map((pl, i) => <span key={pl.class}>{i > 0 && ' · '}
                  <a href={browseHash({ subject: subjectOfChapter(q.chapter_id), cls: String(pl.class), ch: q.chapter_id, topic: q.topic_id, q: q.question_id })}>Class {pl.class}</a>
                  <span className="muted"> ({pl.is_home ? 'home' : 'revision'})</span></span>)}
            </div>
            <div><span className="muted">Setting</span> {d.setting ? <><SettingDecide setting={d.setting} onDone={refresh} />
              {q.setting_confidence && <span className="muted"> · {q.setting_confidence} confidence</span>}{q.setting_note && <span className="muted"> · {q.setting_note}</span>}</> : <span className="muted">—</span>}</div>
            <div><span className="muted">Clone group</span>{' '}
              {d.clones.length > 1 ? <>{d.clones.findIndex((c) => c.question_id === q.question_id) + 1} of {d.clones.length} clones ·{' '}
                {d.clones.filter((c) => c.question_id !== q.question_id).slice(0, 8).map((c, i) => <span key={c.question_id}>{i > 0 && ', '}<a href={`#/q/${c.question_id}`}>{c.question_id}</a></span>)}
                {d.clones.length > 9 && ' …'}</>
                : <span className="muted">{q.pattern_id ? 'no clones (unique signature in its pattern)' : '— (no pattern)'}</span>}</div>
          </div>
          <KV one rows={[
            { k: 'Chapter', v: d.topic ? <>{d.topic.cms_chapters?.name ?? ''} <Id>{d.topic.chapter_id}</Id></> : q.chapter_id },
            { k: 'Topic', v: d.topic ? <>{d.topic.name} <Id>{d.topic.topic_id}</Id></> : (v.topic_id ?? q.topic_id) },
            { k: 'Class', v: `${q.class}${q.class_override ? ` (shown in class ${q.class_override})` : ''}` },
            { k: 'Clone batch', v: q.clone_batch_id ?? '—' },
            { k: 'Duration', v: v.duration_s ? `${v.duration_s} s` : '—' },
            ...(q.placement_note ? [{ k: 'Placement note', v: q.placement_note }] : []),
          ]} />
        </Section>
        <div className="tint-box signature">
          <div className="tint-title">Signature — review</div>
          <KV rows={signatureRows(v, d.insightName)} />
        </div>
        <div className="tint-box derived">
          <div className="tint-title">Derived <span className="muted small">(computed on save)</span></div>
          <KV rows={derivedRows(v, tierBasisLabel(q as { level?: number | null; class_override?: number | null; class: number }))} />
        </div>
        <TaggingNotes v={v} />
      </Fold>
      <Fold id="concepts" title="Concepts & pattern" summary={[d.concepts.filter((c) => Number(c.involvement) === 1).map((c) => c.concept_id).join(', '), d.pattern?.pattern_id].filter(Boolean).join(' · ') || 'none'}>
        <KV one rows={[
          { k: 'Typical set', v: d.set ? `${d.set.typical_set_id} · ${d.set.name}${d.set.status === 'proposed' ? ' · PROPOSED (not approved)' : ''}` : '—' },
          { k: 'Pattern', v: d.pattern ? `${d.pattern.pattern_id} · ${d.pattern.name}${d.pattern.status === 'proposed' ? ' · PROPOSED (not approved)' : ''}` : '—' },
        ]} />
        <div className="eyebrow">Concepts · involvement (main 1.0 · secondary 0.5 · minor 0.2)</div>
        {d.concepts.length === 0 ? <div className="muted small">None.</div> : (
          <ul className="plain small">
            {[...d.concepts].sort((a, b) => a.part_label.localeCompare(b.part_label) || b.involvement - a.involvement).map((c) => (
              <li key={`${c.part_label}-${c.concept_id}`}>
                {c.part_label && <span className="muted">({c.part_label}) </span>}
                <span className="mono">{c.concept_id}</span> {d.conceptNames.get(c.concept_id)?.name ?? ''}<Proposed status={d.conceptNames.get(c.concept_id)?.status} />{' '}
                <span className="muted inv" title={involvementOf(c.involvement).title}>{involvementOf(c.involvement).label} {Number(c.involvement).toFixed(1)}</span>
              </li>
            ))}
          </ul>
        )}
      </Fold>
      {sources}
      <WarningsFold n={pendingCount(d)}>{isCurrent && d.flags ? <PendingBanners f={d.flags} gold={q.bank === 'gold'} /> : null}</WarningsFold>
      {history}
      </>}
    </div>
  );
}

/** Pending flags that explain a blocked approval (shown in Warnings). */
function pendingCount(d: QuestionDetailData): number {
  const f = d.flags;
  if (!f) return 0;
  const gold = d.question.bank === 'gold';
  return (f.originality_pending ? 1 : 0) + (!gold && f.image_pending ? 1 : 0) + (!gold && f.attributes_pending ? 1 : 0);
}

/** Warnings: review warnings (never block) and the pending flags (they block approval). */
export function WarningsFold({ n, children }: { n: number; children: ReactNode }) {
  return <Fold id="warnings" title="Warnings" tone={n ? 'warn' : undefined} summary={n ? <span className="warn-text">{n}</span> : 'none'}>{n ? children : <div className="muted small">None.</div>}</Fold>;
}

function TaggingNotes({ v }: { v: QuestionDetailData['version'] }) {
  return (
    <Section title={`Tagging${v.tagged_by ? ` (by ${v.tagged_by})` : ''}`}>
      {v.tagging_summary && <div className="small prewrap">{v.tagging_summary}</div>}
      {v.tagging_why && Object.keys(v.tagging_why).length > 0 ? (
        <ul className="plain small">{Object.entries(v.tagging_why).map(([k, w]) => <li key={k}><strong>{k}</strong> <span className="muted">({w.confidence})</span>: {w.why}</li>)}</ul>
      ) : !v.tagging_summary && <div className="muted small">No tagging notes.</div>}
      {v.author_notes && <div className="small"><span className="muted">Author notes:</span> {v.author_notes}</div>}
    </Section>
  );
}

/** Sources & originality: source refs (citations only), the Mac book check, and the gold record. */
function SourcesFold({ d, children }: { d: QuestionDetailData; children?: ReactNode }) {
  return (
    <Fold id="sources" title="Sources & originality" summary={`${d.refs.length} ref${d.refs.length === 1 ? '' : 's'}${d.flags?.originality_pending ? ' · originality pending' : ''}`}>
      {children}
      <Section title="Source refs (internal, never published)">
        {d.refs.length === 0 ? <div className="muted small">None.</div> : <Refs refs={d.refs} />}
        <BookCheck versionId={d.version.version_id} bank={d.question.bank} />
      </Section>
      {d.gold && (
        <Section title="Gold set">
          <KV rows={[
            { k: 'Use', v: d.gold.use === 'prompt_example' ? 'Prompt example' : 'Test only' },
            ...(d.gold.old_qid ? [{ k: 'Old IDs', v: d.gold.old_qid }] : []),
            ...(d.gold.review_verdict ? [{ k: 'Verdict', v: d.gold.review_verdict }] : []),
          ]} />
          {d.gold.final_reasoning && <div className="small prewrap"><span className="muted">Final reasoning:</span> {d.gold.final_reasoning}</div>}
          {d.gold.review_notes && <div className="small prewrap"><span className="muted">Review notes:</span> {d.gold.review_notes}</div>}
        </Section>
      )}
    </Fold>
  );
}

/** History: versions (with compare) and the audit log. */
function HistoryFold({ d, compare, setCompare, onVersion }: { d: QuestionDetailData; compare: number | null; setCompare: (n: number | null) => void; onVersion: (v: number | null) => void }) {
  const q = d.question, v = d.version;
  return (
    <Fold id="history" title="History" summary={`${d.versions.length} version${d.versions.length === 1 ? '' : 's'} · ${d.reviews.length} change${d.reviews.length === 1 ? '' : 's'}`}>
      <Section title="Versions">
        <ul className="plain small">
          {d.versions.map((x) => (
            <li key={x.version_no}>
              {x.version_no === v.version_no ? <strong>v{x.version_no}</strong> : <button className="link" onClick={() => onVersion(x.version_no === q.current_version ? null : x.version_no)}>v{x.version_no}</button>}
              {' '}· {STATUS_LABEL[x.status] ?? x.status} · {x.created_from} · {new Date(x.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
              {x.edited_at && <span className="muted"> · edited</span>}
              {x.version_no !== v.version_no && <> · <button className="link" onClick={() => setCompare(compare === x.version_no ? null : x.version_no)}>{compare === x.version_no ? 'hide comparison' : `compare with v${v.version_no}`}</button></>}
            </li>
          ))}
        </ul>
        {compare !== null && <Compare id={q.question_id} a={compare} b={v.version_no} />}
      </Section>
      <Section title="Audit log">
        {d.reviews.length === 0 ? <div className="muted small">Nothing logged yet.</div> : (
          <ul className="plain small">{d.reviews.map((r) => (
            <li key={r.review_id}>{new Date(r.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} {r.target_id.split(' ')[1] ? ` · ${r.target_id.split(' ')[1]}` : ''} · {ACTION_LABEL[r.action] ?? r.action.replace(/_/g, ' ')} · {r.by_label}{r.reason ? <span className="muted"> — {r.reason}</span> : null}{r.action === 'import_update' && r.field_diff ? <span className="muted"> ({Object.entries(r.field_diff as Record<string, { before: unknown; after: unknown }>).map(([k, x]) => `${k} ${String(x.before ?? '—')} → ${String(x.after ?? '—')}`).join(', ')})</span> : null}</li>
          ))}</ul>
        )}
      </Section>
    </Fold>
  );
}

/** Source refs resolved to their citations (book, page, section, item; never the item's text). */
function Refs({ refs }: { refs: QuestionDetailData['refs'] }) {
  const [items, setItems] = useState<Awaited<ReturnType<typeof sourceItems>> | null>(null);
  const [sources, setSources] = useState<Map<string, { source_id: string; title: string; kind: 'pdf' | 'scanned_pdf' | 'web'; url: string | null; page_offset: number }>>(new Map());
  useEffect(() => {
    sourceItems(refs.map((r) => r.ref_id)).then(async (it) => {
      setItems(it);
      const ids = [...new Set(it.map((x) => x.source_id))];
      if (!ids.length) return;
      const { data } = await supabase.from('cms_sources').select('source_id, title, kind, url, page_offset').in('source_id', ids);
      setSources(new Map((data ?? []).map((x) => [x.source_id, x])));
    }).catch(() => setItems([]));
  }, [refs.map((r) => r.ref_id).join()]);
  return (
    <ul className="plain small">
      {refs.map((r) => {
        const it = items?.find((x) => x.ref_id === r.ref_id);
        const src = it ? sources.get(it.source_id) : undefined;
        const link = src && it?.page ? officialLink(src, it.page + src.page_offset) : null;
        return (
          <li key={r.ref_id + r.relation} className="ref">
            <span className="mono">{r.ref_id}</span> · {r.relation.replace('_', ' ')}
            {items === null ? null : !it ? <span className="muted"> · not in the CMS yet</span> : (
              <>
                {src && <> · {src.title}</>}{it.page ? `, p${it.page}` : ''}{it.section ? ` · §${it.section}` : ''}{it.item_label ? ` · ${it.item_label}` : ''}
                {link && <> <a href={link} target="_blank" rel="noopener noreferrer">official ↗</a></>}
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** The local originality check of this version (run on Sambit's Mac; citations and scores only). */
/** "NCERT-class-6-chapter-4 p7" (a PDF page) → "Curiosity … Ch 4, p.67" (the printed page, as Taught in shows it);
 *  "… PDF p.7" when the page can't be converted; a book item ID stays as it is. */
async function bookPage(ref: string): Promise<string> {
  const m = ref.match(/^(\S+) p(\d+)$/);
  if (!m) return ref;
  const { data } = await supabase.from('cms_sources').select('title, page_offset').eq('source_id', m[1]!).maybeSingle();
  const pdf = Number(m[2]);
  if (!data) return `${m[1]}, PDF p.${pdf}`;
  const printed = pdf - Number(data.page_offset ?? 0);
  return printed > 0 ? `${data.title}, p.${printed}` : `${data.title}, PDF p.${pdf}`;
}

function BookCheck({ versionId, bank }: { versionId: number; bank: string }) {
  const [c, setC] = useState<OriginalityCheck | null | undefined>(undefined);
  const [ov, setOv] = useState<{ field: string; status: string; reason: string }[]>([]);
  const [where, setWhere] = useState<string | null>(null);
  useEffect(() => {
    latestOriginality(versionId).then((x) => { setC(x); if (x?.closest_ref) bookPage(x.closest_ref).then(setWhere).catch(() => setWhere(null)); }).catch(() => setC(undefined));
    supabase.from('cms_override_requests').select('field, status, reason').eq('version_id', versionId).order('request_id').then(({ data }) => setOv(data ?? []));
  }, [versionId]);
  if (bank === 'gold' || c === undefined) return null; // best-effort; gold is never published
  const when = c ? new Date(c.checked_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  return (
    <div className={`small book-check ${c?.result ?? 'none'}`}>
      Book check: {!c ? <span className="muted">not run yet · on your Mac: <span className="mono">npm run check:originality -- --unchecked</span></span>
        : c.result === 'clear' ? <>clear ({when}; closest {where ?? c.closest_ref}, {c.similarity})</>
        : c.result === 'near_copy' ? <strong>near-copy{c.field && c.field !== 'text' ? ` (${c.field})` : ''} of {where ?? c.closest_ref} (similarity {c.similarity}{c.same_numbers ? ', same numbers in the same order' : ''}; {when}) · rewrite it before approving</strong>
        : c.result === 'flagged' ? <strong>close{c.field && c.field !== 'text' ? ` (${c.field})` : ''} to {where ?? c.closest_ref} (similarity {c.similarity}{c.same_numbers ? ', same numbers' : ''}; {when}) · make sure it is original</strong>
        : c.result === 'not_applicable' ? <span className="muted">not applicable (no source): English Grammar is generated from concept rules ({when})</span>
        : <span className="muted">no book for this chapter on your Mac ({when})</span>}
      {ov.map((o, i) => <div key={i}>Override of the {o.field}: <strong>{o.status === 'pending' ? 'requested, waiting for you (Review → Overrides)' : o.status}</strong> <span className="muted">— {o.reason}</span></div>)}
    </div>
  );
}

function Tag({ w, d }: { w: QuestionDetailData['wrong'][number]; d: QuestionDetailData }) {
  const m = w.misconception_id ? d.misconceptions.get(w.misconception_id) : null;
  const c = w.target_concept_id ? d.conceptNames.get(w.target_concept_id) : null;
  return (
    <span title={w.why ?? undefined}>
      {TAG_LABEL[w.tag] ?? w.tag}
      {w.misconception_id && <> · <span className="mono">{w.misconception_id}</span>{m ? ` ${m.description}` : ''}<Proposed status={m?.status} /></>}
      {w.target_concept_id && <> · <span className="mono">{w.target_concept_id}</span>{c ? ` ${c.name}` : ''}<Proposed status={c?.status} /></>}
      {w.why && !m && <span className="muted"> · {w.why}</span>}
    </span>
  );
}

const ACTION_LABEL: Record<string, string> = { submit: 'needs review', withdraw: 'review flag cleared', reject: 'rejected', approve: 'approved', import_update: 'updated by import' };

/**
 * D6 (12 Nov 2026): Edit · Needs review · Approve · Reject on the current version. Needs review
 * takes an optional note; Reject needs a comment; both show in the Review tab. Nothing is
 * deleted and there is no Retire button here (a question retired earlier can be restored).
 * Keyboard (from Browse): A / R / F; after a keyboard action Browse moves to the next question.
 */
function Actions({ d, onEdit, onChanged, command, onAdvance, extra, fixes }: { d: QuestionDetailData; onEdit?: () => void; onChanged: () => void; command?: ReviewCommand | null; onAdvance?: () => void;
  /** Science (0035): Solution 1, primary row, misconception items */ extra?: string[]; /** Q38 PR 4 (d): its pending proposals with one-click fixes */ fixes?: ReactNode }) {
  const [ask, setAsk] = useState<null | 'reject' | 'flag' | 'restore' | 'override'>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [override, setOverride] = useState(false);
  const [check, setCheck] = useState<OriginalityCheck | null>(null);
  const viaKey = useRef(false);
  const mounted = useRef(Date.now());
  const q = d.question, v = d.version;
  const { edit, setMode } = useViewPrefs();
  const [overrides, setOverrides] = useState<{ field: string; status: string }[]>([]);
  useEffect(() => {
    setCheck(null); setOverride(false); latestOriginality(v.version_id).then(setCheck).catch(() => setCheck(null));
    supabase.from('cms_override_requests').select('field, status').eq('version_id', v.version_id).then(({ data }) => setOverrides(data ?? []));
  }, [v.version_id]);
  // an override approved one by one in Review → Overrides covers the near-copy (the SQL checks it too)
  const overridden = overrides.some((o) => o.status === 'approved' && (!check?.field || o.field === check.field));
  const nearCopy = check?.result === 'near_copy' && !overridden;
  const open = v.status === 'draft' || v.status === 'in_review';
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true); setErr(null);
    try {
      await f(); setAsk(null); setReason('');
      const advance = viaKey.current; viaKey.current = false;
      onChanged();
      if (advance) onAdvance?.();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  // 13 Nov 2026: "Approved" means ready for the app: no approval while the book check, the picture
  // (production only) or the attributes are pending. The SQL trigger enforces the same rules.
  // Images PR (0049): a production picture still to check blocks approval (Science adds it through `extra`)
  const blockers = [...approvalBlockers(d.flags, q.bank), ...(q.subject !== 'science' && q.bank === 'production' && v.image_status === 'to_check' ? ['image to check'] : []), ...(extra ?? [])];
  // OL-044 (Q38 PR 4): a generated question is approved through cms_approve_questions, which also confirms its proposed primary
  const approveOne = async () => {
    if (d.flags?.created_from !== 'generation') return setStatus(q.question_id, v.version_no, 'approve', null);
    const r = await approveQuestions([q.question_id], null);
    if (r.blocked[0]) throw new Error(`Can't approve yet: ${shortReason(r.blocked[0].reason)}.`);
  };
  const approve = () => (blockers.length ? setErr(`Can't approve yet: ${blockers.join('; ')}.`) : nearCopy ? setAsk('override') : run(approveOne));
  useEffect(() => {
    if (!command || command.n < mounted.current || busy || q.retired_at || !open) return;
    viaKey.current = true;
    if (command.kind === 'approve') approve();
    else if (command.kind === 'reject') { setReason(''); setAsk('reject'); }
    else if (command.kind === 'flag' && v.status === 'draft') { setReason(''); setAsk('flag'); }
  }, [command?.n]); // eslint-disable-line react-hooks/exhaustive-deps

  if (q.retired_at) {
    return (
      <div className="actions">
        <span className="muted small">Retired (hidden from coverage and Publish; nothing is deleted).</span>
        {ask === 'restore' ? null : <button className="secondary" onClick={() => setAsk('restore')}>Restore…</button>}
        {ask === 'restore' && <Reason label="Why restore it?" value={reason} set={setReason} busy={busy} go={() => run(() => retire(q.question_id, false, reason))} cancel={() => setAsk(null)} />}
        {err && <div className="error small">{err}</div>}
      </div>
    );
  }
  const gen = q.bank === 'production' && q.subject === 'math';
  const moreItems = [
    v.status === 'draft' && { key: 'flag', label: 'Needs review…', title: 'F', run: () => { viaKey.current = false; setAsk(ask === 'flag' ? null : 'flag'); } },
    v.status === 'in_review' && { key: 'clear', label: '⚑ Needs review · clear', title: 'Clear the Needs review flag (back to draft)', run: () => run(() => setStatus(q.question_id, v.version_no, 'withdraw', null)) },
    open && { key: 'reject', label: 'Reject…', title: 'R', run: () => { viaKey.current = false; setAsk(ask === 'reject' ? null : 'reject'); } },
    gen && { key: 'gen', label: 'Generate similar…', title: 'Open the generator with this question', run: () => { location.hash = `#/generate?q=${encodeURIComponent(q.question_id)}`; } },
  ].filter((x): x is { key: string; label: string; title: string; run: () => void } => !!x);
  return (
    <div className="actions">
      {onEdit && <button className="secondary" onClick={onEdit}>Edit</button>}
      {open && <button className={`approve ${blockers.length ? 'blocked' : ''}`} disabled={busy || blockers.length > 0} aria-disabled={busy || blockers.length > 0} title={blockers.length ? `Can't approve yet: ${blockers.join('; ')}` : 'A'} onClick={() => { viaKey.current = false; approve(); }}>Approve{nearCopy ? '…' : ''}</button>}
      {v.status === 'in_review' && <span className="tag flag-on" title="Flagged Needs review">⚑ Needs review</span>}
      {moreItems.length > 0 && <MoreMenu items={moreItems} busy={busy} />}
      {open && blockers.length > 0 && <span className="muted small blockers">Approve is off until: {blockers.join(' · ')}</span>}
      {open && fixes && (edit ? fixes : <span className="muted small read-hint"><span className="amber-dot" aria-hidden /> Proposals to decide: switch to <button className="link small" onClick={() => setMode('edit')}>Edit</button></span>)}
      {v.status === 'approved' && <span className="muted small">Approved. Edit makes a new version (a typo fix keeps this one).</span>}
      {v.status === 'rejected' && <span className="muted small">Rejected. Edit to make a new version.</span>}
      {ask === 'flag' && <Reason label="Needs review: note (optional; shown in the Review tab)" optional value={reason} set={setReason} busy={busy} go={() => run(() => setStatus(q.question_id, v.version_no, 'submit', reason.trim() || null))} cancel={() => { viaKey.current = false; setAsk(null); }} />}
      {ask === 'reject' && <Reason label="Why reject it? (required; kept with the version and shown in the Review tab)" value={reason} set={setReason} busy={busy} go={() => run(() => setStatus(q.question_id, v.version_no, 'reject', reason))} cancel={() => { viaKey.current = false; setAsk(null); }} />}
      {ask === 'override' && (
        <div className="reason override">
          <div className="small error">Near-copy of {check?.closest_ref} (similarity {check?.similarity}{check?.same_numbers ? ', same numbers in the same order' : ''}). Approve only if you have compared it with the book yourself.</div>
          <label className="check small"><input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} /> override: reviewed, not a copy</label>
          <label className="small">Why is it not a copy? (logged)<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
          <button className="approve" disabled={busy || !override || !reason.trim()} onClick={() => run(() => setStatus(q.question_id, v.version_no, 'approve', reason, true))}>Approve with override</button>{' '}
          <button className="link" onClick={() => { viaKey.current = false; setAsk(null); setOverride(false); }}>Cancel</button>
        </div>
      )}
      {err && <div className="error small">{err}</div>}
    </div>
  );
}

/** "More ▾": the less frequent actions (Needs review, Reject, Generate similar…). Escape or a click outside closes it. */
function MoreMenu({ items, busy }: { items: { key: string; label: string; title: string; run: () => void }[]; busy: boolean }) {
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
    <span className="more-menu" ref={box}>
      <button type="button" className="secondary" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>More ▾</button>
      {open && <div className="more-list" role="menu">{items.map((i) => (
        <button key={i.key} type="button" role="menuitem" disabled={busy} title={i.title} onClick={() => { setOpen(false); i.run(); }}>{i.label}</button>))}</div>}
    </span>
  );
}

function Reason({ label, value, set, busy, go, cancel, optional }: { label: string; value: string; set: (s: string) => void; busy: boolean; go: () => void; cancel: () => void; optional?: boolean }) {
  const ok = optional || !!value.trim();
  return (
    <div className="reason">
      <label className="small">{label}<input autoFocus value={value} onChange={(e) => set(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && ok && !busy) { e.preventDefault(); go(); } if (e.key === 'Escape') { e.preventDefault(); cancel(); } }} /></label>
      <button disabled={busy || !ok} onClick={go}>Confirm</button> <button className="link" onClick={cancel}>Cancel</button>
      <span className="muted small">Enter to confirm · Esc to cancel</span>
    </div>
  );
}

/** U1: our own figure image, through /api/files (a 5-minute signed link). Best effort. */
export function FigureImage({ path, alt }: { path: string; alt: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setSrc(null); setFailed(false);
    if (!path.startsWith('figures/')) { setFailed(true); return; }
    fetch(`/api/files/sign?key=${encodeURIComponent(path)}`, { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: { url: string }) => setSrc(j.url)).catch(() => setFailed(true));
  }, [path]);
  if (failed) return <div className="figure-img missing small muted">Figure image {path} isn't available here{import.meta.env.DEV ? ' (start the local file service: npm run dev:files)' : ''}.</div>;
  if (!src) return <div className="figure-img small muted">Loading the figure…</div>;
  return <div className="figure-img"><img src={src} alt={alt} onError={() => setFailed(true)} /></div>;
}

/** Field-by-field comparison of two versions, using the shared structure and texts. */
function Compare({ id, a, b }: { id: string; a: number; b: number }) {
  const [rows, setRows] = useState<{ k: string; before: string; after: string }[] | null>(null);
  useEffect(() => {
    Promise.all([questionDetail(id, a), questionDetail(id, b)]).then(([x, y]) => {
      if (!x || !y) { setRows([]); return; }
      const qa = questionFromDb(bundleOf(x)), qb = questionFromDb(bundleOf(y));
      const ta = textsOf(qa), tb = textsOf(qb);
      const out = structureDiff(qa, qb).map((k) => {
        const pick = (q: typeof qa) => JSON.stringify(k.split('.').reduce<unknown>((o, p) => (o as Record<string, unknown> | undefined)?.[p], q as unknown) ?? null);
        return { k, before: pick(qa), after: pick(qb) };
      });
      for (const k of new Set([...Object.keys(ta), ...Object.keys(tb)])) if (ta[k] !== tb[k]) out.push({ k, before: ta[k] ?? '—', after: tb[k] ?? '—' });
      setRows(out);
    }).catch(() => setRows([]));
  }, [id, a, b]);
  if (!rows) return <div className="muted small">Comparing…</div>;
  return (
    <div className="compare small">
      <div className="muted">v{a} → v{b}{rows.length === 0 ? ': no differences' : ''}</div>
      {rows.map((r) => <div key={r.k}><span className="muted">{r.k}:</span> <del>{r.before}</del> → <ins>{r.after}</ins></div>)}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <div className="dsec"><div className="eyebrow">{title}</div>{children}</div>;
}

/** Catalogue items proposed by the book pipeline (migration 0018): usable as tags, not approved. */
export function Proposed({ status }: { status?: string | null }) {
  return status === 'proposed' ? <span className="tag proposed" title="Proposed by the book pipeline; not approved yet">Proposed</span> : null;
}

function KV({ rows, one }: { rows: { k: string; v: ReactNode }[]; one?: boolean }) {
  return <dl className={`kv${one ? ' one' : ''}`}>{rows.map((r) => <div key={r.k}><dt>{r.k}</dt><dd>{r.v}</dd></div>)}</dl>;
}

/** 13 Nov 2026: what is still open on a question added by hand or uploaded. */
/** Why a version can't be approved yet ("Approved" = ready for the app). Pictures and attributes don't apply to gold. */
function approvalBlockers(f: QuestionDetailData['flags'], bank: string): string[] {
  if (!f) return [];
  const out: string[] = [];
  if (f.originality_pending) out.push('originality check pending (runs on the Mac)');
  if (bank === 'production' && f.image_pending) out.push('picture pending');
  if (bank === 'production' && f.attributes_pending) out.push('attributes pending');
  return out;
}

function PendingBanners({ f, gold }: { f: NonNullable<QuestionDetailData['flags']>; gold: boolean }) {
  const added = f.created_from === 'manual' || f.created_from === 'upload';
  if (!added && !f.originality_pending && (gold || (!f.image_pending && !f.attributes_pending))) return null;
  return (
    <div className="pending-banners small">
      {added && <div className="origin-line"><OriginFlags q={f} /></div>}
      {!gold && f.attributes_pending && <div className="banner pending">Attributes pending: the signature and derived fields are not evaluated yet, so this question is left out of clone groups and can't be approved. Edit it and fill in the signature to evaluate them.</div>}
      {!gold && f.image_pending && <div className="banner pending">Image pending: a picture is needed and not added yet (see the figure description), so it can't be approved.</div>}
      {f.originality_pending && <div className="banner pending orig">Originality pending: the book check has not run yet, so it can't be approved. It runs on the Mac: <span className="mono">npm run check:originality -- --pending</span>.</div>}
    </div>
  );
}

// ---------------------------------------------------------------- Science (13 Nov 2026; docs/science-plan.md §4)
const PENDING = <span className="muted">Pending</span>;
const SCIENCE_ATTRS: { k: string; col: 'reading' | 'steps' | 'inhibition' | 'has_irrelevant_info' | 'visual'; label: string }[] = [
  { k: 'Reading load', col: 'reading', label: '1–5' }, { k: 'Steps', col: 'steps', label: 'count' }, { k: 'Misconception pull', col: 'inhibition', label: 'inhibition 0–3' },
  { k: 'Irrelevant info', col: 'has_irrelevant_info', label: 'yes / no' }, { k: 'Visual', col: 'visual', label: '0–3' },
];

/** Column (c) for a Science question: Linked content first, then attributes, preview, safety, taught in, buttons. */
/** Science approval blockers (0035) from the loaded detail; the SQL trigger enforces the same. */
function scienceBlockersOf(d: QuestionDetailData, x: ScienceDetail): string[] {
  const item = (rowId: string | null, no: number | null) => (rowId ? x.items.find((i) => i.row_id === rowId && i.item_no === no) ?? { status: 'missing' } : null);
  // OL-044: a generated question's single proposed primary is confirmed by Approve itself, so it doesn't block it
  const confirmsPrimary = primaryConfirmedOnApproval(d.flags?.created_from, x.links);
  // Images PR (0049): a picture still to check blocks approval (Image needed is in the general blockers)
  const toCheck = d.question.bank === 'production' && d.version.image_status === 'to_check' ? ['image to check (mark it OK in Image)'] : [];
  return [...toCheck, ...scienceBlockers({
    solution1: d.solutions.find((s) => s.slot === 1)?.text ?? null, links: x.links, misconceptionText: x.version.misconception_targeted,
    misconception: item(x.version.misconception_row_id, x.version.misconception_item_no),
    wrongItems: [...x.wrongItems.values()].map((r) => { const [rowId, no] = r.split(' #'); return item(rowId!, Number(no))!; }),
    typeSet: !!x.version.science_question_type,
    conceptErrorRowsOk: [...x.wrongTags.values()].filter((t) => t.startsWith('concept_error|')).every((t) => x.links.some((l) => l.row_id === t.split('|')[1])),
  }).filter((b) => !(confirmsPrimary && b === 'primary row not confirmed'))];
}

/** Q38 PR 4 (d): an open question's pending proposals, next to "Approve is off until…", each with a one-click fix. */
function PendingFixes({ d, x, onDone }: { d: QuestionDetailData; x: ScienceDetail; onDone: () => void }) {
  const q = d.question, v = d.version;
  const proposed = x.links.find((l) => l.rank === 'primary' && l.rank_proposed);
  // the engine's warnings of a generated question: a warning about the row choice is the third reason (same as Browse)
  const [genWarnings, setGenWarnings] = useState<string[]>([]);
  useEffect(() => {
    if (d.flags?.created_from !== 'generation') { setGenWarnings([]); return; }
    supabase.from('cms_generation_items').select('warnings').eq('question_id', q.question_id).then(({ data }) =>
      setGenWarnings((data ?? []).flatMap((g) => ((g.warnings ?? []) as { kind?: string; reason?: string }[]).map((w) => [w.kind, w.reason].filter(Boolean).join(': ')))));
  }, [q.question_id, d.flags?.created_from]);
  const look = mainRowLook({ topic_id: q.topic_id, level: (q.level as number | null) ?? null, effective_level: (q.level as number | null) ?? q.class, links: x.links },
    new Map(x.links.filter((l) => l.row).map((l) => [l.row_id, { topic_id: l.row!.topic_id, row_class: l.row!.row_class }])), genWarnings);
  const rejected = x.links.filter((l) => l.primary_rejected);
  const noPrimary = !x.links.some((l) => l.rank === 'primary');
  const itemOf = (rowId: string, no: number) => x.items.find((i) => i.row_id === rowId && i.item_no === no);
  const refs = [...new Set([...(x.version.misconception_row_id ? [`${x.version.misconception_row_id} #${x.version.misconception_item_no}`] : []), ...x.wrongItems.values()])];
  const items = refs.map((r) => { const [rowId, no] = r.split(' #'); return itemOf(rowId!, Number(no)); }).filter((i): i is NonNullable<typeof i> => !!i && i.status === 'needs_review');
  const setting = d.setting && d.setting.status !== 'active' ? d.setting : null;
  const toLinks = () => { openFold('detail:concepts'); setTimeout(() => document.querySelector('.tint-box.linked')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60); };
  if (!proposed && !(noPrimary && rejected.length) && !items.length && !setting) return null;
  return (
    <div className="pending-fixes small" aria-label="Pending proposals">
      <span className="muted">Pending:</span>
      {/* 25 Nov 2026: the amber Confirm / Change / Reject only when the main row needs a look; otherwise plain text */}
      {proposed && (look.length || !primaryConfirmedOnApproval(d.flags?.created_from, x.links)
        ? <span className="fix" title={look.length ? `Main row needs a look: ${look.join('; ')}` : undefined}><PrimaryDecide questionId={q.question_id} versionNo={v.version_no} rowId={proposed.row_id} state="proposed" onChange={toLinks} onDone={onDone} />
          {look.length > 0 && <span className="main-row look"> needs a look: {look.join('; ')}</span>}</span>
        : <span className="fix main-row">Main row: {proposed.row_id}{writersPick({ created_from: d.flags?.created_from, science_question_type: x.version.science_question_type }) && " · writer's pick"} ·{' '}
          <button className="link small" onClick={toLinks}>Change</button> <span className="muted">(Approve confirms it)</span></span>)}
      {noPrimary && rejected.map((l) => <span key={l.row_id} className="fix"><PrimaryDecide questionId={q.question_id} versionNo={v.version_no} rowId={l.row_id} state="rejected" onDone={onDone} />
        <button className="link small" onClick={toLinks}>pick a primary in Linked content</button></span>)}
      {items.map((i) => <span key={`${i.row_id}#${i.item_no}`} className="fix"><span className="pstate proposed"><span className="pstate-label">Item {i.row_id} #{i.item_no} · needs review</span>
        <ItemDecide rowId={i.row_id} itemNo={i.item_no} status={i.status} onDone={onDone} /></span></span>)}
      {setting && <span className="fix"><span className="muted">Setting </span><SettingDecide setting={setting} onDone={onDone} /></span>}
    </div>
  );
}

/** Q29 + Q31 (0042): derived values and review warnings of a Science version, from the loaded detail (same TS as Edit). */
function scienceOf(d: QuestionDetailData, x: ScienceDetail) {
  const v = d.version as unknown as Record<string, unknown>;
  const sig = { science_question_type: x.version.science_question_type, reading: (v.reading as number | null) ?? null, steps: (v.steps as number | null) ?? null,
    inhibition: (v.inhibition as number | null) ?? null, has_irrelevant_info: (v.has_irrelevant_info as boolean | null) ?? null,
    has_hidden_idea: x.version.has_hidden_idea, setting_familiarity: x.version.setting_familiarity, setting_id: (d.question as { setting_id?: string | null }).setting_id ?? null };
  const rows = x.links.map((l) => ({ row_id: l.row_id, role: l.role, rank: l.rank, source: l.row?.source ?? null, chapter_role: l.row?.chapter_role ?? null,
    row_class: l.row?.row_class ?? null, safety: l.row?.safety ?? null, question_use: l.row?.question_use ?? null }));
  const derived = scienceDerive({ ...sig, links: rows, wrongTags: d.wrong.filter((w) => w.part_label === '').map((w) => w.tag) });
  return { derived, warnings: scienceWarnings({ ...sig, level: (d.question.level as number | null) ?? null, rows, derived }) };
}

function ScienceBody({ d, x, err, isCurrent, onVersion, onSaved, actions, history }: { d: QuestionDetailData; x: ScienceDetail | null; err: string | null; isCurrent: boolean;
  onVersion: (v: number | null) => void; onSaved: () => void; actions: ReactNode; history: ReactNode }) {
  const { question: q, version: v } = d;
  const { edit, setMode } = useViewPrefs();
  const itemText = (r: string | null, n: number | null) => (r ? x?.items.find((i) => i.row_id === r && i.item_no === n) : undefined);
  const open = isCurrent && (v.status === 'draft' || v.status === 'in_review') && !q.retired_at;
  const vr = v as unknown as Record<string, unknown>;
  const attr = (c: (typeof SCIENCE_ATTRS)[number]['col']) => (vr[c] === null || vr[c] === undefined ? PENDING : typeof vr[c] === 'boolean' ? (vr[c] ? 'yes' : 'no') : String(vr[c]));
  const subj = subjectOfChapter(q.chapter_id);
  // Clean reading view §4: actions · preview (+ safety) · folded Solution 1 (open) · Hints · Image · Attributes · Linked content
  // · Sources & originality · Warnings · History. Every field of the earlier layout is in one of the folds.
  const hasCites = !!x && (x.citations.length > 0 || !!x.version.confidence);
  const yn = (b: boolean | null | undefined) => (b === null || b === undefined ? '—' : b ? 'yes' : 'no');
  const sci = x ? scienceOf(d, x) : null;
  const sol1 = d.solutions.find((s) => s.slot === 1)?.text;
  const primary = x?.links.find((l) => l.rank === 'primary');
  const nWarn = (sci?.warnings.length ?? 0) + pendingCount(d);
  return (
    <>
      {!isCurrent && <div className="notice small">You're looking at an older version. <button className="link" onClick={() => onVersion(null)}>Show current (v{q.current_version})</button></div>}
      {actions}
      {err && <p className="error small">Couldn't load the linked content: {err}</p>}

      <div className="preview">
        <div className="eyebrow">Preview (as the child sees it){x?.version.display_format ? ` · ${x.version.display_format}` : ''}</div>
        <div className="stem">{v.text}</div>
        {v.image_path && <FigureImage path={v.image_path} alt={v.figure_description ?? 'Figure'} />}
        {v.format === 'Typed-time' && <div className="typed small"><TimeBoxes value={v.correct ?? ''} /> <span className="muted">Typed-time · answer {v.correct}{v.accepted?.length ? `; also accepted: ${v.accepted.join(', ')}` : ''}</span></div>}
        <div className="options">
          {d.options.filter((o) => o.part_label === '').map((o) => (
            <div key={o.position} className={`option ${o.is_correct ? 'correct' : ''}`}><span className="opt-label">{String.fromCharCode(64 + o.position)} · {o.text}{o.is_correct ? ' ✓' : ''}</span>
              {x?.wrongItems.get(o.position) ? <span className="muted small mono" title={x.items.find((i) => `${i.row_id} #${i.item_no}` === x.wrongItems.get(o.position))?.text}> → {x.wrongItems.get(o.position)}</span>
                : x?.wrongTags.get(o.position) ? <span className="muted small"> → {TAG_LABEL[x.wrongTags.get(o.position)!.split('|')[0]!] ?? x.wrongTags.get(o.position)!.split('|')[0]}{x.wrongTags.get(o.position)!.split('|')[1] ? <span className="mono"> {x.wrongTags.get(o.position)!.split('|')[1]}</span> : null}</span> : null}</div>
          ))}
        </div>
      </div>
      {x?.version.safety_note && <div className="small banner safety">{x.version.safety_note}</div>}

      <Fold id="solution" byDefault title="Solution 1" summary={sol1 ? null : <span className="warn-text">empty</span>}>
        {sol1 ? <div className="small prewrap">{sol1}</div> : <div className="small warn-text">Empty: approval needs the answer + short reasoning from its content rows.</div>}
      </Fold>
      <Fold id="hints" title="Hints" summary={d.hints.length ? `${d.hints.length}` : 'none'}>
        {d.hints.length ? <ol className="hints small">{d.hints.map((h) => <li key={h.level} className="prewrap">{h.text}</li>)}</ol> : <div className="muted small">None.</div>}
      </Fold>
      <Fold id="image" title="Image" summary={v.image_status ? IMAGE_STATUS_LABEL[v.image_status] ?? v.image_status : 'none'}>
        {isCurrent ? imagePanelOf(d, onSaved) : v.figure_description ? <div className="figure small prewrap"><span className="tag">{IMAGE_STATUS_LABEL[v.image_status ?? 'needs_image'] ?? 'Image'}</span> {v.figure_description}</div> : <div className="muted small">No figure.</div>}
      </Fold>
      <Fold id="attributes" title="Attributes" summary={d.flags?.attributes_pending && q.bank === 'production' ? <span className="warn-text">pending</span>
        : [x?.version.science_question_type && `Type ${x.version.science_question_type}`, sci?.derived.tier, d.setting ? d.setting.name : 'bare'].filter(Boolean).join(' · ')}>
        {/* Q30 (0042): Science attributes in form order; derived values read-only */}
        <div className="tint-box signature">
          <div className="tint-title">Attributes{d.flags?.attributes_pending ? <span className="muted small"> · pending</span> : ''}</div>
          <KV rows={[
            { k: 'Science question type', v: x?.version.science_question_type ? `${x.version.science_question_type} · ${SCIENCE_QUESTION_TYPES[x.version.science_question_type as 1]}` : <span className="warn-text">Not set (needed to approve)</span> },
            { k: 'Setting', v: d.setting ? <SettingDecide setting={d.setting} onDone={onSaved} /> : <span className="muted">bare (no setting)</span> },
            { k: 'Setting familiarity', v: x?.version.setting_familiarity ?? '—' },
            { k: 'Hidden idea', v: yn(x?.version.has_hidden_idea) },
            { k: 'Experiment', v: yn(x?.version.has_experiment) },
            ...SCIENCE_ATTRS.map((a) => ({ k: a.k, v: attr(a.col) })),
            { k: 'Level (class)', v: q.level ?? '—' },
            { k: 'Old tier (legacy)', v: <span className="muted" title="The authored L1–L3 tier is retired (Q27); kept read-only">{x?.version.science_tier_legacy ?? x?.version.level_tier ?? '—'}</span> },
          ]} />
        </div>
        {sci && <div className="tint-box derived">
          <div className="tint-title">Derived <span className="muted small">· read-only</span></div>
          <ScienceDerivedKV d={sci.derived} storedTier={(v as unknown as { tier: string | null }).tier ?? null} />
        </div>}
        <Section title="Level / class and placement">
          <KV one rows={[
            { k: 'Level (class)', v: q.level ? `${q.level} (written for class ${q.level})` : '—' },
            { k: 'Class', v: String(q.class) },
            { k: 'Chapter', v: d.topic ? <>{d.topic.cms_chapters?.name ?? ''} <Id>{d.topic.chapter_id}</Id></> : q.chapter_id },
            { k: 'Topic', v: d.topic ? <>{d.topic.name} <Id>{d.topic.topic_id}</Id></> : q.topic_id },
          ]} />
        </Section>
        <TaggingNotes v={v} />
      </Fold>
      <Fold id="concepts" title="Linked content" summary={!x ? '…' : `${primary ? `main row ${primary.row_id}${primary.rank_proposed ? ' (proposed)' : ''} · ` : ''}${x.links.filter((l) => l.role === 'direct').length} direct${x.links.some((l) => l.role === 'supporting') ? ` · ${x.links.filter((l) => l.role === 'supporting').length} supporting` : ''}`}>
        {x && (x.version.misconception_row_id || x.version.misconception_targeted || x.version.misconception_targeted_legacy) && <Section title="Misconception targeted">
          {x.version.misconception_row_id ? <div className="small">{itemText(x.version.misconception_row_id, x.version.misconception_item_no)?.text ?? '—'}{' '}
            {itemText(x.version.misconception_row_id, x.version.misconception_item_no)?.status === 'needs_review' && <span className="tag proposed">Needs review</span>}
            <span className="mono muted small">{x.version.misconception_row_id} #{x.version.misconception_item_no}</span></div>
            : x.version.misconception_targeted ? <div className="small">{x.version.misconception_targeted} <span className="tag mismatch">Free text</span></div>
            : <div className="muted small">None.</div>}
          {x.version.misconception_targeted_legacy && <div className="muted small">Before 16 Nov: “{x.version.misconception_targeted_legacy}”</div>}
        </Section>}
        <div className="tint-box linked">
          <div className="tint-title">Linked content{x ? ` · ${x.links.filter((l) => l.role === 'direct').length} direct · ${x.links.filter((l) => l.role === 'supporting').length} supporting` : ''}
            <span className="muted small"> · weights: primary 1.0 · secondary 0.5 · supporting 0</span></div>
          {!x ? <div className="muted small">Loading…</div> : x.links.length === 0 ? <div className="muted small">No content rows linked.</div> : (
            <ul className="plain linked-rows">
              {x.links.map((l) => (
                <li key={l.row_id} className={`linked-row ${l.role}`}>
                  <div className="small"><span className={`tag role-${l.role} rank-${l.rank}${l.rank_proposed ? ' rank-proposed' : ''}`} title={l.role === 'direct' ? 'tests this row' : 'uses it as background'}>{rankLabel(l)}</span>
                    {l.row && <> <span className="muted">{l.row.type} · {l.row.chapter_role} · {l.row.source === 'Claude-added' ? <span className="tag claude">Claude-added</span> : `Book · ${l.row.found_in === 'Both' ? 'NCERT + DAV' : l.row.found_in === 'DAV only' ? 'DAV' : l.row.found_in ?? '—'}`}</span>
                      {l.row.question_use !== 'OK' && <span className="tag use">{l.row.question_use}</span>}</>}
                    {' '}<a className="small" href={browseHash({ subject: subj, cls: String(l.row?.row_class ?? 'all'), topic: l.row?.topic_id ?? q.topic_id, row: l.row_id, q: q.question_id, tab: 'content' })}><Id>{l.row_id}</Id></a></div>
                  {l.row ? <div className="linked-text">{l.row.content}</div> : <div className="muted small">Row not found.</div>}
                  {(x.items.filter((i) => i.row_id === l.row_id && i.status !== 'retired')).map((i) => (
                    <div key={i.item_no} className="small"><span className="muted">Misconception</span> <span className="mono muted">#{i.item_no}</span> {i.text}
                      {i.status === 'needs_review' && <span className="tag proposed">Needs review</span>}</div>))}
                </li>
              ))}
            </ul>
          )}
        </div>
        {open && x && (edit ? <ScienceReview key={`${v.version_id}-${x.links.map((l) => l.rank + l.rank_proposed).join()}-${x.version.misconception_row_id}`} questionId={q.question_id} versionNo={v.version_no} versionId={v.version_id} status={v.status} x={x}
          options={d.options.filter((o) => o.part_label === '')} solution1={sol1 ?? null} onSaved={onSaved}
          derived={sci?.derived ?? null} warnings={sci?.warnings ?? []} />
          : <div className="muted small read-hint">Review the links, ranks, type and misconception: switch to <button className="link small" onClick={() => setMode('edit')}>Edit</button></div>)}
      </Fold>
      <SourcesFold d={d}>{hasCites && <>
        <Section title="Taught in (citations)">
          {x!.citations.length > 0 && <ul className="plain small">{x!.citations.map((c, i) => (
            <li key={i}>{c.for_row_id && <span className="mono muted">{c.for_row_id}: </span>}{x!.sources.get(c.source_id)?.title ?? c.source_id}, p.{c.page_from}{c.page_to !== c.page_from ? `–${c.page_to}` : ''}
              {/^Claude-added/.test(c.raw) && <span className="muted"> (Claude-added, extends this page)</span>}</li>))}</ul>}
          {x!.version.confidence && <div className="muted small">Confidence: {x!.version.confidence}</div>}
        </Section></>}
      </SourcesFold>
      <WarningsFold n={nWarn}>
        {/* Q31 (0042): review warnings never block approval */}
        {sci && sci.warnings.length > 0 && <div className="tint-box warn-box">
          <div className="tint-title">Review warnings <span className="muted small">· never block approval</span></div>
          <ul className="small">{sci.warnings.map((w, i) => <li key={i} className="warn">{w}</li>)}</ul>
        </div>}
        {isCurrent && d.flags && <PendingBanners f={d.flags} gold={q.bank === 'gold'} />}
      </WarningsFold>
      {history}
    </>
  );
}

