'use client';
import { apiFetch } from '@/lib/client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { DOC_LABEL } from '@/lib/format';
import type { Dict } from '@/lib/i18n';
import type { ReviewItemData } from '@/lib/types';
import { doneHref, itemHref, scopeQuery, type Walk } from '@/lib/walk';
import { withMsg } from '@/lib/flash';
import { SegmentedBar, ValuesBar, segmentStates } from './ReviewProgress';
import { PdfViewer } from './PdfViewer';
import { SubtypeChoice, type SubtypeTask } from './SubtypeChoice';

type BBox = { x0: number; y0: number; x1: number; y1: number };
interface Field {
  id: string | null; path: string; label: string; value_raw: string | null; confidence: number; confidence_reasons: string[];
  source: string; page: number | null; bbox: BBox | null; is_critical: boolean;
  verifications: Array<{ verifier: string; status: string; detail: string | null }>;
}
interface Data {
  document: { id: string; doc_type: string | null; doc_family: string | null; status: string; filename: string; shipment_id: string; shipment_reference: string; page_count: number | null;
    stage_timings: (Record<string, number | null> & { extract_cached?: boolean | null; ocr_source?: string | null }) | null };
  fields: Field[];
  tasks: Array<{ id: string; kind: string; reason: { message?: string; fields?: Array<{ path: string }>; detected?: string; declared?: string } & SubtypeTask['reason'] }>;
  expected: string[];
  /** Display label for each expected path. */
  labels?: Record<string, string>;
}
type Decision = { confirmed: boolean; value?: string | null };

const STATUS_WORD: Record<string, string> = {
  received: 'Received', triage: 'Type not identified', extracting: 'Being read', review: 'To review', applied: 'Values confirmed', match_conflict: 'Check the shipment', rejected: 'Rejected', failed: 'Enter values by hand',
};

/** Causes the system recorded, in words about the document. Anything else stays under "Show details". */
function causeText(reasons: string[]): string | null {
  const out: string[] = [];
  for (const r of reasons) {
    if (/^OCR confidence/.test(r)) out.push('Low scan quality around this value');
    else if (/day\/month order/.test(r)) out.push('Day and month order is not clear on this document');
  }
  return out.length ? out.join(' · ') : null;
}

/** Segments of the progress bar go back to a visited item without a page reload. */
const SegLink: NonNullable<React.ComponentProps<typeof SegmentedBar>['Link']> = ({ children, ...p }) => <Link {...p}>{children}</Link>;

export interface WalkProps { walk: Walk; index: number; total: number; back: { href: string; label: string }; item: ReviewItemData | null }
const THRESHOLD = 0.95;
const LIST_PATHS = new Set(['cargo.hs_codes', 'cargo.containers', 'commercial.lines', 'charges.lines']);

/** `aside`: what to do about this document (its problems), shown above the values in the right-hand column. */
export function Workbench({ data, d, focusField, aside, review }: { data: Data; d: Dict; focusField?: string; aside?: React.ReactNode; review?: WalkProps }) {
  const router = useRouter();
  const started = useRef(Date.now());
  const [elapsed, setElapsed] = useState(0);
  const [showDetails, setShowDetails] = useState(false);
  const fields = useMemo<Field[]>(() => {
    const present = new Set(data.fields.map((f) => f.path.replace(/\[\d+\].*$/, '')));
    // Expected scalar fields with no value yet: shown empty so a reviewer can key them in.
    const missing = data.expected.filter((p) => !present.has(p) && !LIST_PATHS.has(p)).map<Field>((p) => ({
      id: null, path: p, label: data.labels?.[p] ?? p.split('.').pop()!.replace(/_/g, ' '), value_raw: null, confidence: 0, confidence_reasons: ['not found on the document'],
      source: 'none', page: null, bbox: null, is_critical: false, verifications: [],
    }));
    return [...data.fields, ...missing];
  }, [data]);
  const item = review?.item ?? null;
  // The values that need a decision: from the review item when walking, else anything below the threshold.
  const attention = useMemo(() => new Set<string>(item
    ? [...item.values.map((v) => v.path), ...item.to_enter.map((v) => v.path)]
    : fields.filter((f) => f.id && f.confidence < THRESHOLD).map((f) => f.path)), [item, fields]);
  const firstAttention = Math.max(0, fields.findIndex((f) => f.id === focusField || attention.has(f.path)));
  const [active, setActive] = useState(firstAttention);
  // Expected values the document does not have and nobody has to enter: folded away under one line.
  const notFound = (f: Field) => f.id === null && !attention.has(f.path);
  const notFoundCount = fields.filter(notFound).length;
  const firstNotFound = fields.findIndex(notFound); // the padded rows come last
  const [showNotFound, setShowNotFound] = useState(false);
  // The value being corrected, by path: moving to another row (Tab, click, j/k) leaves the edit instead of carrying its text along.
  const [editingPath, setEditingPath] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
  const [skipped, setSkipped] = useState<Record<string, true>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const triage = data.tasks.find((t) => t.kind === 'classification_triage');
  const subtype = data.tasks.find((t) => t.kind === 'subtype_choice');
  const [docType, setDocType] = useState(triage?.reason.detected ?? data.document.doc_type ?? '');
  const rows = useRef<Array<HTMLDivElement | null>>([]);

  useEffect(() => {
    const t = setInterval(() => setElapsed(Math.round((Date.now() - started.current) / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  // Block body: newer Chrome returns a Promise from scrollIntoView, and React would treat it as the cleanup.
  useEffect(() => {
    // Scroll only the field list, never the page: scrollIntoView also scrolled the window, so the
    // screen opened halfway down with the document out of view.
    const row = rows.current[active];
    const box = row?.closest<HTMLElement>('.fields');
    if (row && box) {
      const r = row.getBoundingClientRect(), b = box.getBoundingClientRect();
      if (r.top < b.top) box.scrollTop -= b.top - r.top;
      else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom;
    }
  }, [active]);

  const cur = fields[active];
  // Moving onto a folded value (j/k) opens the section, so the active row is never hidden.
  const curNotFound = !!cur && cur.id === null && !attention.has(cur.path);
  useEffect(() => { if (curNotFound) setShowNotFound(true); }, [curNotFound]);
  const editing = editingPath !== null && editingPath === cur?.path;
  const decide = useCallback((path: string, dec: Decision) => {
    setDecisions((m) => ({ ...m, [path]: dec }));
    setSkipped((m) => { if (!m[path]) return m; const n = { ...m }; delete n[path]; return n; });
  }, []);
  const skip = useCallback((path: string) => setSkipped((m) => ({ ...m, [path]: true })), []);
  const moveOn = useCallback((from: number) => {
    // Next value that still needs a decision (not confirmed, corrected or skipped), after this one, then from the top.
    // The value just handled counts as handled even though its state has not landed yet. Stay put when nothing is left.
    const handled = fields[from]?.path;
    const open = fields.map((f, i) => ({ f, i })).filter(({ f, i }) => i !== from && f.path !== handled && attention.has(f.path) && !decisions[f.path] && !skipped[f.path]);
    const target = open.find(({ i }) => i > from) ?? open[0];
    if (target) setActive(target.i);
  }, [fields, attention, decisions, skipped]);

  /** Saves the decisions made so far. Returns false when the server refused (the message says why). */
  const save = useCallback(async (): Promise<boolean> => {
    const list = Object.entries(decisions).map(([path, dec]) => (dec.value === undefined ? { path } : { path, value: dec.value }));
    if (list.length === 0) return true;
    setBusy(true);
    const r = await apiFetch(`/documents/${data.document.id}/review`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ decisions: list }),
    });
    setBusy(false);
    if (!r.ok) { setMsg((await r.json().catch(() => null))?.message ?? 'The values could not be saved. Try again.'); return false; }
    setDecisions({});
    return true;
  }, [decisions, data.document.id]);

  /** Save, then go to the next item of the walk (or the summary). Nothing here reloads the page. */
  const next = useCallback(async (leaveOpen: boolean) => {
    if (!review) { if (await save()) { setMsg(`Saved ${Object.keys(decisions).length} value(s).`); router.refresh(); } return; }
    if (!leaveOpen && !(await save())) return;
    setBusy(true);
    const here = data.document.id;
    const r = await apiFetch(`/review-items${scopeQuery(review.walk, here)}`);
    const open: ReviewItemData[] = r.ok ? await r.json() : [];
    setBusy(false);
    const stillOpen = open.some((i) => i.document_id === here);
    const left = leaveOpen || stillOpen;
    const w: Walk = { ...review.walk, seen: [...review.walk.seen.filter((x) => x !== here), here], skip: left ? [...review.walk.skip.filter((x) => x !== here), here] : review.walk.skip.filter((x) => x !== here) };
    const upcoming = review.walk.scope === 'doc' ? undefined : open.find((i) => !w.seen.includes(i.document_id));
    const said = left ? 'Skipped for now. It stays in Review.' : 'Saved.';
    router.push(withMsg(upcoming ? itemHref(upcoming.document_id, w) : doneHref(w), said));
  }, [review, save, decisions, data.document.id, router]);

  const submit = useCallback(() => { void next(false); }, [next]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (triage) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (editing) {
        if (e.key === 'Escape') { setEditingPath(null); e.preventDefault(); }
        return;
      }
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (!cur) return;
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); submit(); return; }
      switch (e.key) {
        case 'j': case 'ArrowDown': setActive((a) => Math.min(a + 1, fields.length - 1)); e.preventDefault(); break;
        case 'k': case 'ArrowUp': setActive((a) => Math.max(a - 1, 0)); e.preventDefault(); break;
        case 'Enter':
          if (tag === 'BUTTON' || tag === 'A') break; // a focused button does its own thing
          if (cur.value_raw !== null) { decide(cur.path, { confirmed: true }); moveOn(active); }
          else { setDraft(''); setEditingPath(cur.path); }
          e.preventDefault(); break;
        case 'e': setDraft(decisions[cur.path]?.value ?? cur.value_raw ?? ''); setEditingPath(cur.path); e.preventDefault(); break;
        case 's': if (attention.has(cur.path)) { skip(cur.path); moveOn(active); } break;
        case 'x': if (cur.id) decide(cur.path, { confirmed: true, value: null }); break;
        case 'A':
          if (e.shiftKey) {
            setDecisions((m) => {
              const n = { ...m };
              for (const f of fields) if (f.id && f.confidence >= THRESHOLD && !n[f.path]) n[f.path] = { confirmed: true };
              return n;
            });
          }
          break;
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cur, editing, fields, decide, skip, moveOn, active, submit, decisions, triage, attention]);

  async function saveType() {
    setBusy(true);
    const r = await apiFetch(`/documents/${data.document.id}/type`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ doc_type: docType }) });
    setBusy(false);
    if (r.ok) { setMsg('Type saved. Reading the document…'); router.refresh(); } else setMsg((await r.json()).message);
  }
  async function markChecked(taskId: string) {
    setBusy(true);
    const r = await apiFetch(`/review-tasks/${taskId}/complete`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({}) });
    setBusy(false);
    if (r.ok) { setMsg('Marked as checked.'); router.refresh(); } else setMsg((await r.json().catch(() => null))?.message ?? 'Try again.');
  }

  const total = attention.size;
  const done = [...attention].filter((p) => decisions[p] || (item && !item.values.some((v) => v.path === p) && !item.to_enter.some((v) => v.path === p))).length;
  const skippedN = [...attention].filter((p) => skipped[p] && !decisions[p]).length;
  const fileUrl = `/api/proxy/documents/${data.document.id}/file`;
  const docTitle = data.document.doc_type ? DOC_LABEL[data.document.doc_type] : data.document.doc_family === 'bill_of_lading' ? 'Bill of lading' : 'Document type not identified';
  const docNo = item?.document_no;

  return (
    <>
      {review && (
        <div className="review-head">
          <Link className="back-link" href={review.back.href}>{`← ${review.back.label === 'Back to Review' ? 'Review' : review.back.label}`}</Link>
          <SegmentedBar
            states={segmentStates(review.walk.seen, review.walk.skip, review.index, review.total)} index={review.index} Link={SegLink}
            hrefs={review.walk.seen.slice(0, review.index - 1).map((id, i) => itemHref(id, { ...review.walk, seen: review.walk.seen.slice(0, i), skip: review.walk.skip.filter((x) => x !== id) }))}
          />
        </div>
      )}
      <div className="page-head">
        <h1>{docTitle}{docNo ? ` ${docNo}` : ''}</h1>
        <a className="muted" href={`/shipments/${data.document.shipment_id}`}>{data.document.shipment_reference}</a>
        <span className="mono small muted">{data.document.filename}</span>
        <span className={`pill ${data.document.status}`}>{STATUS_WORD[data.document.status] ?? data.document.status}</span>
        <label className="small" style={{ display: 'inline-flex', gap: 8, alignItems: 'center', minBlockSize: 44, marginInlineStart: 'auto' }}>
          <input type="checkbox" checked={showDetails} onChange={(e) => setShowDetails(e.target.checked)} style={{ inlineSize: 20, blockSize: 20 }} />
          Show details
        </label>
      </div>
      {showDetails && (
        <p className="mono small muted" style={{ marginBlockStart: -8 }}>
          {data.document.stage_timings?.total_s != null && (
            <span title={stageTitle(data.document.stage_timings)}>processed in {data.document.stage_timings.total_s.toFixed(1)} s · {stageTitle(data.document.stage_timings)} · </span>
          )}
          <span title="your review time; target under 40 s per document">your time {elapsed}s</span>
        </p>
      )}
      {subtype && <SubtypeChoice documentId={data.document.id} task={subtype} />}
      {data.tasks.filter((t) => t.kind !== 'classification_triage' && t.kind !== 'subtype_choice' && t.kind !== 'extraction_review').map((t) => (
        <div key={t.id} className="notice" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ flex: 1, minInlineSize: 200 }}>{t.reason.message}</span>
          {t.kind === 'manual_verification' && !(t.reason as { kind?: string }).kind?.startsWith('cannot') && <button className="button" disabled={busy} onClick={() => markChecked(t.id)}>Mark as checked</button>}
          {t.kind === 'match_conflict' && <button className="button" disabled={busy} onClick={() => markChecked(t.id)}>Keep on this shipment</button>}
        </div>
      ))}
      {triage && (
        <div className="notice info">
          <div style={{ marginBlockEnd: 8 }}><b>Document type not identified.</b> Select the type to continue.{item?.closest && DOC_LABEL[item.closest] ? ` Closest match: ${DOC_LABEL[item.closest]}.` : ''}</div>
          <form className="inline" onSubmit={(e) => { e.preventDefault(); saveType(); }}>
            <select value={docType} onChange={(e) => setDocType(e.target.value)} aria-label={d.documentType}>
              <option value="" disabled>{d.documentType}</option>
              {Object.entries(DOC_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <button className="btn primary" disabled={!docType || busy}>Save type</button>
          </form>
        </div>
      )}
      <div className="workbench">
        <PdfViewer url={fileUrl} page={cur?.page ?? 1} bbox={cur?.bbox ?? null} />
        <div className="workbench-side">
          {aside}
          <div className="panel fields">
            {total > 0 && (
              <div className="values-head">
                <div className="values-title">
                  <b>{item?.to_enter.length ? 'Values to enter' : 'Values to confirm'} · {done} of {total}</b>
                  {skippedN > 0 && <span className="small muted">{skippedN} skipped</span>}
                </div>
                <ValuesBar done={done} total={total} label="Values confirmed in this item" />
              </div>
            )}
            <div className="hint">
              <span><span className="kbd">↵</span> {d.confirm}</span>
              <span><span className="kbd">Tab</span> next value</span>
              <span><span className="kbd">e</span> correct</span>
              <span><span className="kbd">s</span> skip for now</span>
              <span><span className="kbd">⌘↵</span> save and next</span>
            </div>
            {fields.map((f, i) => {
              const toggle = i === firstNotFound && (
                <button key="not-found" type="button" className="not-found-toggle" aria-expanded={showNotFound} onClick={() => setShowNotFound((v) => !v)}>
                  <span aria-hidden>{showNotFound ? '▾' : '▸'}</span> Not found in the document ({notFoundCount})
                  <span className="small muted">{showNotFound ? 'Hide' : 'Show to add a value'}</span>
                </button>
              );
              if (notFound(f) && !showNotFound) return toggle || null;
              const dec = decisions[f.path];
              const shown = dec?.value !== undefined ? dec.value : f.value_raw;
              const isAttn = attention.has(f.path);
              const low = isAttn && !dec && !skipped[f.path];
              const failed = f.verifications.filter((v) => v.status === 'failed');
              const cause = low ? causeText(f.confidence_reasons ?? []) : null;
              const row = (
                <div
                  key={f.path}
                  data-not-found={notFound(f) || undefined}
                  ref={(el) => { rows.current[i] = el; }}
                  tabIndex={isAttn ? 0 : -1}
                  onFocus={() => { if (isAttn) setActive(i); }}
                  className={`frow ${i === active ? 'active' : ''} ${low ? 'low' : ''} ${dec ? 'done' : ''} ${skipped[f.path] && !dec ? 'skipped' : ''}`}
                  onClick={() => setActive(i)}
                >
                  <div>
                    <div className="label">{f.label} {f.is_critical && <span className="pill small">important</span>} {f.page ? <span className="muted">· page {f.page}</span> : null} {showDetails && <span className="mono muted">{f.path}</span>}</div>
                    {editingPath === f.path && i === active ? (
                      <input
                        autoFocus
                        value={draft}
                        aria-label={`${f.label}: correct value`}
                        onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            decide(f.path, { confirmed: true, value: draft.trim() === '' ? null : draft });
                            setEditingPath(null);
                            moveOn(i);
                            e.preventDefault();
                          }
                        }}
                      />
                    ) : (
                      <div className="value">{shown ?? <span className="muted">—</span>}</div>
                    )}
                    {notFound(f) && shown == null && <div className="small muted">Not found in the document</div>}
                  </div>
                  <div style={{ textAlign: 'end' }}>
                    {isAttn && <span className={`pill ${dec ? 'ok' : skipped[f.path] ? '' : 'flag'}`}>{dec ? (dec.value !== undefined ? 'Corrected' : 'Confirmed') : skipped[f.path] ? 'Skipped' : 'To confirm'}</span>}
                    {showDetails && !isAttn && <span className="pill tick">{f.confidence.toFixed(2)}</span>}
                    {failed.length > 0 && <div className="small" style={{ color: 'var(--danger)' }}>{showDetails ? `${failed.map((v) => v.verifier).join(', ')} failed` : 'Reported under Problems after you confirm'}</div>}
                  </div>
                  {isAttn && !dec && (
                    <div className="value-actions">
                      {f.value_raw !== null && <button type="button" tabIndex={-1} className="btn small primary" onClick={(e) => { e.stopPropagation(); decide(f.path, { confirmed: true }); moveOn(i); }}>Confirm</button>}
                      <button type="button" tabIndex={-1} className="btn small" onClick={(e) => { e.stopPropagation(); setActive(i); setDraft(f.value_raw ?? ''); setEditingPath(f.path); }}>Correct</button>
                      {!skipped[f.path] && <button type="button" tabIndex={-1} className="btn small" onClick={(e) => { e.stopPropagation(); skip(f.path); moveOn(i); }}>Skip for now</button>}
                    </div>
                  )}
                  {cause && <div className="reasons">{cause}</div>}
                  {showDetails && low && f.confidence_reasons?.length > 0 && <div className="reasons mono">{f.confidence_reasons.join(' · ')}</div>}
                  {failed.length > 0 && i === active && showDetails && <div className="reasons" style={{ color: 'var(--danger)' }}>{failed.map((v) => v.detail).join(' · ')}</div>}
                </div>
              );
              return toggle ? [toggle, row] : row;
            })}
            <div className="body" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', position: 'sticky', bottom: 0, background: 'var(--panel)', borderBlockStart: '1px solid var(--line)' }}>
              <button className="btn primary" disabled={busy || triage !== undefined || subtype !== undefined} title={subtype ? 'Choose draft or final first' : undefined} onClick={submit}>{review ? 'Save and next' : 'Save'}</button>
              {review && <button className="btn" disabled={busy} onClick={() => { void next(true); }}>Skip item</button>}
              <span className="small muted">{Object.keys(decisions).length} decided{total ? ` · ${total - done - skippedN} to confirm` : ''}</span>
              {msg && <span className="small" role="status">{msg}</span>}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

const STAGE_LABEL: Record<string, string> = {
  cleanup_s: 'Image cleanup', ocr_s: 'OCR', classify_s: 'Classification', extract_s: 'Field extraction',
  vision_s: 'Vision cross-check', validators_s: 'Validators',
};
/** Hover text: seconds per pipeline stage, stages that did not run left out. */
function stageTitle(t: Record<string, number | null> & { extract_cached?: boolean | null; ocr_source?: string | null }): string {
  const lines = Object.entries(STAGE_LABEL).flatMap(([k, label]) => {
    if (k === 'extract_s' && t.extract_cached) return [`${label}: cached (no model call)`];
    return t[k] == null ? [] : [`${label}: ${t[k]!.toFixed(1)} s`];
  });
  return [...lines, t.ocr_source ? `Text from ${t.ocr_source}` : null].filter(Boolean).join('\n');
}
