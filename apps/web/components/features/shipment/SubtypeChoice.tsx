'use client';
import { apiFetch } from '@/lib/client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { DOC_LABEL } from '@/lib/format';

export interface SubtypeTask {
  id: string;
  reason: {
    message?: string;
    options?: string[];
    candidates?: Array<{ docType: string; confidence: number; source: string }>;
    modelCues?: string[];
    billOfLading?: { familyCues: string[]; draftCues: string[]; finalCues: string[] } | null;
  };
}

/**
 * One-click draft vs final (DECISIONS.md D-25). The fields are already extracted under the shared
 * catalogue; choosing only sets the type, applies the document to the shipment and re-checks it.
 */
export function SubtypeChoice({ documentId, task }: { documentId: string; task: SubtypeTask }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const r = task.reason;
  const bl = r.billOfLading;

  async function choose(docType: string) {
    setBusy(docType);
    setErr(null);
    const res = await apiFetch(`/documents/${documentId}/subtype`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ doc_type: docType }),
    });
    setBusy(null);
    if (!res.ok) return setErr((await res.json().catch(() => null))?.message ?? `HTTP ${res.status}`);
    router.refresh();
  }

  return (
    <div className="notice info subtype">
      <div><b>{r.message}</b></div>
      <dl className="cues">
        {bl?.familyCues?.length ? <><dt>Why a B/L</dt><dd>{bl.familyCues.join(' · ')}</dd></> : null}
        <dt>Draft cues</dt><dd>{bl?.draftCues?.length ? bl.draftCues.join(' · ') : 'none found'}</dd>
        <dt>Final cues</dt><dd>{bl?.finalCues?.length ? bl.finalCues.join(' · ') : 'none found'}</dd>
        {r.candidates?.length ? (
          <><dt>Model</dt><dd>{r.candidates.map((c) => `${DOC_LABEL[c.docType] ?? c.docType} ${c.confidence.toFixed(2)}`).join(' · ')}
            {r.modelCues?.length ? <span className="muted"> — read: {r.modelCues.map((c) => `“${c}”`).join(', ')}</span> : null}</dd></>
        ) : null}
      </dl>
      <div className="actions">
        {(r.options ?? ['draft_bill_of_lading', 'final_bill_of_lading']).map((o) => (
          <button key={o} className="btn primary" disabled={!!busy} onClick={() => choose(o)}>
            {busy === o ? '…' : `It is a ${DOC_LABEL[o] ?? o}`}
          </button>
        ))}
      </div>
      {err && <div className="small" role="alert" style={{ color: 'var(--danger)' }}>{err}</div>}
    </div>
  );
}
