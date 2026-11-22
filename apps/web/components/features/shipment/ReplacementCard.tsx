'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { DOC_LABEL } from '@/lib/format';
import { withMsg } from '@/lib/flash';
import type { ReplacementProposal } from '@/lib/types';
import { T, useTr } from '@/components/T';

/** "Does this replace…?": Replace / Keep both / Not related. One click; nothing is replaced until it is pressed. */
export function ReplacementCard({ p, problem, shipmentId }: { p: ReplacementProposal; problem: string | null; shipmentId: string }) {
  const tr = useTr();
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const type = (DOC_LABEL[p.doc_type] ?? 'document').toLowerCase();
  const target = `${type}${p.target_number ? ` ${p.target_number}` : ''} (v${p.target_version})`;
  const question = p.reason === 'chase_thread'
    ? `A new ${type} came in the thread for “${problem ?? 'this problem'}”. Replace ${target}?`
    : p.reason === 'same_number'
      ? `A new ${type} has the same number${p.incoming_number ? ` (${p.incoming_number})` : ''}. Replace ${target}?`
      : `A new ${type}${p.incoming_number ? ` ${p.incoming_number}` : ''} came in. Does it replace ${target}?`;
  async function answer(decision: 'replace' | 'keep_both' | 'not_related') {
    setBusy(decision); setErr(null);
    const r = await apiFetch(`/replacements/${p.id}/decide`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ decision }) });
    setBusy(null);
    if (!r.ok) return setErr(await errorText(r));
    router.replace(withMsg(`/shipments/${shipmentId}`, decision === 'replace' ? 'Replaced. The old version is kept below it.' : decision === 'keep_both' ? 'Both kept.' : 'Left as it is.'));
    router.refresh();
  }
  return (
    <div className="replace-card" role="group" aria-label={tr('Replacement')}>
      <p><b>{question}</b></p>
      <p className="small muted">{p.incoming_filename} <T>· replaces</T> {p.target_filename}</p>
      <div className="replace-actions">
        <button className="button primary" disabled={!!busy} onClick={() => answer('replace')}>{busy === 'replace' ? tr('Replacing…') : tr('Replace')}</button>
        <button className="button" disabled={!!busy} onClick={() => answer('keep_both')}><T>Keep both</T></button>
        <button className="button" disabled={!!busy} onClick={() => answer('not_related')}><T>Not related</T></button>
      </div>
      {err && <p className="form-error" role="alert">{err}</p>}
    </div>
  );
}
