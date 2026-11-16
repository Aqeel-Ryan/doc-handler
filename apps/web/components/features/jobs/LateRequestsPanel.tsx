'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { Card } from '@/components/ui';

export interface LateRequestData {
  id: string; kind: 'change' | 'cancellation'; from_addr: string | null; subject: string | null; level: string; request_text: string;
  verified: boolean; verify_note: string | null; status: 'open' | 'acknowledged' | 'resolved' | 'dismissed'; acknowledged_by: string | null; created_at: string; next_cutoff_at: string | null; escalation: number;
}

/** A customer's change or cancel request on a job that has left Sales: what they wrote, who is on it, and the way to say "I'm on it" or close it. */
export function LateRequestsPanel({ requests, canWork }: { requests: LateRequestData[]; canWork: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const open = requests.filter((r) => r.status === 'open' || r.status === 'acknowledged');
  if (!open.length) return null;
  async function act(id: string, what: 'acknowledge' | 'resolve') {
    setBusy(true); setErr(null);
    const r = await apiFetch(`/late-requests/${id}/${what}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(what === 'resolve' ? { resolution: 'handled' } : {}) });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    router.refresh();
  }
  return (
    <Card className="late-requests" role="alert">
      <h3>The customer asked for a {open[0]!.kind === 'cancellation' ? 'cancellation' : 'change'} after this job left Sales</h3>
      {open.map((r) => (
        <div key={r.id}>
          <p><b>{r.from_addr ?? 'The customer'}</b>{r.verified ? '' : ` (could NOT be verified: ${r.verify_note ?? 'check with the customer'})`} wrote{r.next_cutoff_at ? '' : ' (next cut-off not known)'}:</p>
          <blockquote>{r.request_text || '(no text)'}</blockquote>
          <p>{r.status === 'acknowledged' ? `${r.acknowledged_by ?? 'Someone'} is on it.` : r.escalation ? 'Nobody has picked this up yet. It has been escalated.' : 'Nobody has picked this up yet.'}</p>
          {canWork && <span className="actions">
            {r.status === 'open' && <button className="button" disabled={busy} onClick={() => act(r.id, 'acknowledge')}>I’m on it</button>}
            <button className="button" disabled={busy} onClick={() => act(r.id, 'resolve')}>Mark as handled</button>
          </span>}
        </div>
      ))}
      {err && <p className="form-error" role="alert">{err}</p>}
    </Card>
  );
}
