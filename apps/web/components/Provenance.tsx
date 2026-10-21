'use client';
import { apiFetch } from '@/lib/client';
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { DOC_LABEL } from '@/lib/format';

/** "Why do you think this is valid?" — document, page, region, confidence, and what each verifier said. */
interface Prov {
  field: { id: string; label: string; path: string; value_raw: string; confidence: number; confidence_reasons: string[]; page: number | null;
    bbox: { x0: number; y0: number; x1: number; y1: number } | null; source: string; doc_type: string; document_id: string; filename: string;
    version_no: number; model: string | null; prompt_version: string | null; extracted_at: string | null };
  verifications: Array<{ verifier_id: string; status: string; detail: string | null; source: string; checked_at: string }>;
  history: Array<{ id: string; value_raw: string; confidence: number; source: string; created_at: string; superseded_at: string | null }>;
}

const Ctx = createContext<(fieldId: string) => void>(() => {});
export const useProvenance = () => useContext(Ctx);

export function ProvenanceProvider({ children }: { children: React.ReactNode }) {
  const [id, setId] = useState<string | null>(null);
  const [data, setData] = useState<Prov | null>(null);
  const open = useCallback((fieldId: string) => setId(fieldId), []);
  useEffect(() => {
    if (!id) return;
    setData(null);
    apiFetch(`/fields/${id}/provenance`).then((r) => r.json()).then(setData);
  }, [id]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && setId(null);
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  return (
    <Ctx.Provider value={open}>
      {children}
      {id && (
        <aside className="prov" role="dialog" aria-label="Provenance">
          <header>
            <b>{data?.field.label ?? '…'}</b>
            <button className="btn small" onClick={() => setId(null)}>Close</button>
          </header>
          {data && (
            <>
              <section>
                <div className="mono" style={{ fontSize: 15 }}>{data.field.value_raw}</div>
              </section>
              <section>
                <dl>
                  <dt>Document</dt><dd><a href={`/review/${data.field.document_id}?field=${data.field.id}`}>{DOC_LABEL[data.field.doc_type] ?? data.field.doc_type}</a> · v{data.field.version_no}</dd>
                  <dt>File</dt><dd className="mono">{data.field.filename}</dd>
                  <dt>Page</dt><dd>{data.field.page ?? '—'}</dd>
                  <dt>Region</dt><dd className="mono">{data.field.bbox ? `${pct(data.field.bbox.x0)},${pct(data.field.bbox.y0)} → ${pct(data.field.bbox.x1)},${pct(data.field.bbox.y1)}` : '—'}</dd>
                  <dt>Confidence</dt><dd>{data.field.confidence.toFixed(2)}{data.field.confidence_reasons?.length ? ` — ${data.field.confidence_reasons.join('; ')}` : ''}</dd>
                  <dt>Source</dt><dd>{data.field.source === 'human' ? 'Confirmed by a person' : [data.field.model ?? 'model', data.field.prompt_version].filter(Boolean).join(' · ')}</dd>
                </dl>
              </section>
              <section>
                <div className="small muted" style={{ marginBlockEnd: 6 }}>Verifiers</div>
                {data.verifications.length === 0 && <div className="small muted">No verifier applies to this field.</div>}
                {data.verifications.map((v) => (
                  <div key={v.verifier_id} className="ev" style={{ marginBlockEnd: 4 }}>
                    <span className={`pill ${v.status === 'verified' ? 'ok' : v.status === 'failed' ? 'danger' : ''}`}>{v.status.replace('_', ' ')}</span>
                    <span className="mono small">{v.verifier_id}</span>
                    <span className="small">{v.detail}</span>
                  </div>
                ))}
              </section>
              {data.history.length > 1 && (
                <section>
                  <div className="small muted" style={{ marginBlockEnd: 6 }}>History</div>
                  {data.history.map((h) => (
                    <div key={h.id} className="small"><span className="mono">{h.value_raw}</span> · {h.source} · {h.confidence} {h.superseded_at ? '(superseded)' : '(current)'}</div>
                  ))}
                </section>
              )}
            </>
          )}
        </aside>
      )}
    </Ctx.Provider>
  );
}
const pct = (n: number) => `${Math.round(n * 100)}%`;
