'use client';
import { certaintyWord } from '@/lib/words';
import { apiFetch } from '@/lib/client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { DOC_LABEL } from '@/lib/format';
import { T, useTr } from '@/components/T';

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
  const tr = useTr();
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
        {bl?.familyCues?.length ? <><dt><T>Why a B/L</T></dt><dd>{bl.familyCues.join(' · ')}</dd></> : null}
        <dt><T>Draft cues</T></dt><dd>{bl?.draftCues?.length ? bl.draftCues.join(' · ') : tr('none found')}</dd>
        <dt><T>Final cues</T></dt><dd>{bl?.finalCues?.length ? bl.finalCues.join(' · ') : tr('none found')}</dd>
        {r.candidates?.length ? (
          <><dt><T>Best guesses</T></dt><dd>{r.candidates.map((c) => `${DOC_LABEL[c.docType] ?? c.docType} (${certaintyWord(c.confidence)})`).join(' · ')}
            {r.modelCues?.length ? <span className="muted"> <T>— read:</T> {r.modelCues.map((c) => `“${c}”`).join(', ')}</span> : null}</dd></>
        ) : null}
      </dl>
      <div className="actions">
        {(r.options ?? ['draft_bill_of_lading', 'final_bill_of_lading']).map((o) => (
          <button key={o} className="btn primary" disabled={!!busy} onClick={() => choose(o)}>
            {busy === o ? '…' : tr('It is a {v0}', { v0: DOC_LABEL[o] ?? o })}
          </button>
        ))}
      </div>
      {err && <div className="small" role="alert" style={{ color: 'var(--danger)' }}>{err}</div>}
    </div>
  );
}
