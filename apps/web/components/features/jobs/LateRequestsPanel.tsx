'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { Card } from '@/components/ui';

export interface LateRequestData {
  id: string; kind: 'change' | 'cancellation'; from_addr: string | null; subject: string | null; level: string; request_text: string;
  verified: boolean; verify_note: string | null; status: 'open' | 'acknowledged' | 'resolved' | 'dismissed'; acknowledged_by: string | null; created_at: string; next_cutoff_at: string | null; escalation: number;
  issuer?: 'carrier' | 'nvocc' | null; carrier_state?: 'not_asked' | 'asked' | 'confirmed' | 'refused'; fee_amount?: number | null; fee_currency?: string | null; fee_payer?: string | null; reason?: string | null;
}

/** A customer's change or cancel request on a job that has left Sales: what they wrote, who is on it, and the way to say "I'm on it" or close it. */
export function LateRequestsPanel({ requests, canWork }: { requests: LateRequestData[]; canWork: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [fee, setFee] = useState({ amount: '', currency: 'USD', payer: 'customer' });
  const open = requests.filter((r) => r.status === 'open' || r.status === 'acknowledged');
  if (!open.length) return null;
  async function act(id: string, what: 'acknowledge' | 'resolve') {
    setBusy(true); setErr(null);
    const r = await apiFetch(`/late-requests/${id}/${what}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(what === 'resolve' ? { resolution: 'handled' } : {}) });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    router.refresh();
  }
  async function post(path: string, body: unknown) {
    setBusy(true); setErr(null);
    const r = await apiFetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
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
          {r.reason && <p>Looks like: {r.reason}.</p>}
          {r.issuer && <p>Issued by: {r.issuer === 'nvocc' ? 'us (house B/L): the amendment is ours' : 'the carrier'}.</p>}
          {r.carrier_state && r.carrier_state !== 'not_asked' && <p>Carrier: {r.carrier_state}{r.carrier_state === 'asked' ? '. PENDING: the delivery order follows the B/L, not our record.' : '.'}</p>}
          {canWork && <span className="actions">
            {r.carrier_state !== 'asked' && <button className="button" disabled={busy} onClick={() => post(`/late-requests/${r.id}/handling`, { carrier_state: 'asked' })}>Carrier asked</button>}
            {r.carrier_state === 'asked' && <button className="button" disabled={busy} onClick={() => post(`/late-requests/${r.id}/handling`, { carrier_state: 'confirmed' })}>Carrier confirmed</button>}
            {r.carrier_state === 'asked' && <button className="button" disabled={busy} onClick={() => post(`/late-requests/${r.id}/handling`, { carrier_state: 'refused' })}>Carrier refused</button>}
            {r.status === 'open' && <button className="button" disabled={busy} onClick={() => act(r.id, 'acknowledge')}>I’m on it</button>}
            <button className="button" disabled={busy} onClick={() => act(r.id, 'resolve')}>Mark as handled</button>
          </span>}
          {canWork && <span className="actions">
            <input aria-label="Fee amount" inputMode="decimal" placeholder="Fee" value={fee.amount} onChange={(e) => setFee({ ...fee, amount: e.target.value })} />
            <input aria-label="Currency" maxLength={3} value={fee.currency} onChange={(e) => setFee({ ...fee, currency: e.target.value.toUpperCase() })} />
            <select aria-label="Who pays" value={fee.payer} onChange={(e) => setFee({ ...fee, payer: e.target.value })}><option value="customer">Customer pays</option><option value="us">We absorb it</option></select>
            <button className="button" disabled={busy || !Number(fee.amount)} onClick={() => post(`/late-requests/${r.id}/handling`, { fee: { amount: Number(fee.amount), currency: fee.currency, payer: fee.payer } })}>Record fee</button>
            {r.fee_amount ? <button className="button" disabled={busy} onClick={() => post(`/late-requests/${r.id}/fee-notice`, {})}>Draft notice to customer</button> : null}
          </span>}
        </div>
      ))}
      {err && <p className="form-error" role="alert">{err}</p>}
    </Card>
  );
}
