'use client';
import { apiFetch } from '@/lib/client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DOC_LABEL, reasonText } from '@/lib/format';
import type { Dict } from '@/lib/i18n';
import { PdfViewer } from '@/components/features/shipment/PdfViewer';
import { SubtypeChoice, type SubtypeTask } from '@/components/features/shipment/SubtypeChoice';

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
}
type Decision = { confirmed: boolean; value?: string | null };

const STATUS_WORD: Record<string, string> = {
  received: 'received', triage: 'type unknown', extracting: 'being read', review: 'needs a person to check', applied: 'checked', match_conflict: 'wrong shipment?', rejected: 'rejected', failed: 'could not be read',
};
const THRESHOLD = 0.95;
const LIST_PATHS = new Set(['cargo.hs_codes', 'cargo.containers', 'commercial.lines', 'charges.lines']);

/** `aside`: what to do about this document (its problems), shown above the values in the right-hand column. */
export function Workbench({ data, d, focusField, aside }: { data: Data; d: Dict; focusField?: string; aside?: React.ReactNode }) {
  const router = useRouter();
  const started = useRef(Date.now());
  const [elapsed, setElapsed] = useState(0);
  const [showDetails, setShowDetails] = useState(false);
  const fields = useMemo<Field[]>(() => {
    const present = new Set(data.fields.map((f) => f.path.replace(/\[\d+\].*$/, '')));
    // Expected scalar fields with no value yet: shown empty so a reviewer can key them in.
    const missing = data.expected.filter((p) => !present.has(p) && !LIST_PATHS.has(p)).map<Field>((p) => ({
      id: null, path: p, label: p.split('.').pop()!.replace(/_/g, ' '), value_raw: null, confidence: 0, confidence_reasons: ['not found on the document'],
      source: 'none', page: null, bbox: null, is_critical: false, verifications: [],
    }));
    return [...data.fields, ...missing];
  }, [data]);
  const firstAttention = Math.max(0, fields.findIndex((f) => f.id === focusField || (f.id && f.confidence < THRESHOLD)));
  const [active, setActive] = useState(firstAttention);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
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
  const decide = useCallback((path: string, dec: Decision) => setDecisions((m) => ({ ...m, [path]: dec })), []);

  const submit = useCallback(async () => {
    const list = Object.entries(decisions).map(([path, dec]) => (dec.value === undefined ? { path } : { path, value: dec.value }));
    if (list.length === 0) return setMsg('Nothing confirmed or corrected yet.');
    setBusy(true);
    const r = await apiFetch(`/documents/${data.document.id}/review`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ decisions: list }),
    });
    setBusy(false);
    if (!r.ok) return setMsg((await r.json()).message ?? 'Failed');
    setMsg(`Saved ${list.length} field(s) in ${elapsed}s.`);
    router.refresh();
    setDecisions({});
  }, [decisions, data.document.id, elapsed, router]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (triage) return;
      if (editing) {
        if (e.key === 'Escape') { setEditing(false); e.preventDefault(); }
        return;
      }
      if (!cur) return;
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); submit(); return; }
      switch (e.key) {
        case 'j': case 'ArrowDown': setActive((a) => Math.min(a + 1, fields.length - 1)); e.preventDefault(); break;
        case 'k': case 'ArrowUp': setActive((a) => Math.max(a - 1, 0)); e.preventDefault(); break;
        case 'Enter':
          if (cur.value_raw !== null) { decide(cur.path, { confirmed: true }); setActive((a) => Math.min(a + 1, fields.length - 1)); }
          else { setDraft(''); setEditing(true); }
          e.preventDefault(); break;
        case 'e': setDraft(decisions[cur.path]?.value ?? cur.value_raw ?? ''); setEditing(true); e.preventDefault(); break;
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
  }, [cur, editing, fields, decide, submit, decisions, triage]);

  async function saveType() {
    setBusy(true);
    const r = await apiFetch(`/documents/${data.document.id}/type`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ doc_type: docType }) });
    setBusy(false);
    if (r.ok) { setMsg('Type set; extracting…'); router.refresh(); } else setMsg((await r.json()).message);
  }

  const pending = fields.filter((f) => f.id && f.confidence < THRESHOLD && !decisions[f.path]).length;
  const fileUrl = `/api/proxy/documents/${data.document.id}/file`;

  return (
    <>
      <div className="page-head">
        <h1>{data.document.doc_type ? DOC_LABEL[data.document.doc_type] : data.document.doc_family === 'bill_of_lading' ? 'Bill of lading (draft or final?)' : 'Unclassified document'}</h1>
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
      {data.tasks.filter((t) => t.kind !== 'classification_triage' && t.kind !== 'subtype_choice').map((t) => (
        <div key={t.id} className="notice">{t.reason.message}</div>
      ))}
      {triage && (
        <div className="notice info">
          <div style={{ marginBlockEnd: 8 }}>{reasonText(triage.reason.message, data.document.doc_type)}</div>
          <form className="inline" onSubmit={(e) => { e.preventDefault(); saveType(); }}>
            <select value={docType} onChange={(e) => setDocType(e.target.value)} aria-label={d.documentType}>
              <option value="" disabled>{d.documentType}</option>
              {Object.entries(DOC_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <button className="btn primary" disabled={!docType || busy}>{d.confirm}</button>
          </form>
        </div>
      )}
      <div className="workbench">
        <PdfViewer url={fileUrl} page={cur?.page ?? 1} bbox={cur?.bbox ?? null} />
        <div className="workbench-side">
          {aside}
          <div className="panel fields">
            <div className="hint">
              <span><span className="kbd">j</span>/<span className="kbd">k</span> move</span>
              <span><span className="kbd">↵</span> {d.confirm}</span>
              <span><span className="kbd">e</span> edit</span>
              <span><span className="kbd">x</span> clear</span>
              <span><span className="kbd">⇧A</span> confirm all ≥ {THRESHOLD}</span>
              <span><span className="kbd">⌘↵</span> {d.submit}</span>
            </div>
            {fields.map((f, i) => {
              const dec = decisions[f.path];
              const shown = dec?.value !== undefined ? dec.value : f.value_raw;
              const low = f.confidence < THRESHOLD && !dec;
              const failed = f.verifications.filter((v) => v.status === 'failed');
              return (
                <div
                  key={f.path}
                  ref={(el) => { rows.current[i] = el; }}
                  className={`frow ${i === active ? 'active' : ''} ${low ? 'low' : ''} ${dec ? 'done' : ''}`}
                  onClick={() => setActive(i)}
                >
                  <div>
                    <div className="label">{f.label} {f.is_critical && <span className="pill small">important</span>} {showDetails && <span className="mono muted">{f.path}</span>}</div>
                    {editing && i === active ? (
                      <input
                        autoFocus
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            decide(f.path, { confirmed: true, value: draft.trim() === '' ? null : draft });
                            setEditing(false);
                            setActive((a) => Math.min(a + 1, fields.length - 1));
                            e.preventDefault();
                          }
                        }}
                      />
                    ) : (
                      <div className="value">{shown ?? <span className="muted">—</span>}</div>
                    )}
                  </div>
                  <div style={{ textAlign: 'end' }}>
                    <span className={`pill ${dec ? 'ok' : low ? 'flag' : 'tick'}`}>{dec ? (dec.value !== undefined ? 'corrected' : 'confirmed') : showDetails ? f.confidence.toFixed(2) : low ? 'check this' : 'looks right'}</span>
                    {failed.length > 0 && <div className="small" style={{ color: 'var(--danger)' }}>{showDetails ? `${failed.map((v) => v.verifier).join(', ')} failed` : 'a check failed'}</div>}
                  </div>
                  {low && f.confidence_reasons?.length > 0 && <div className="reasons">{f.confidence_reasons.join(' · ')}</div>}
                  {failed.length > 0 && i === active && <div className="reasons" style={{ color: 'var(--danger)' }}>{failed.map((v) => v.detail).join(' · ')}</div>}
                </div>
              );
            })}
            <div className="body" style={{ display: 'flex', gap: 10, alignItems: 'center', position: 'sticky', bottom: 0, background: 'var(--panel)', borderBlockStart: '1px solid var(--line)' }}>
              <button className="btn primary" disabled={busy || triage !== undefined || subtype !== undefined} title={subtype ? 'Choose draft or final first' : undefined} onClick={submit}>{d.submit}</button>
              <span className="small muted">{Object.keys(decisions).length} decided · {pending} below {THRESHOLD}</span>
              {msg && <span className="small">{msg}</span>}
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
