'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { Card } from '@/components/ui';
import { T, useTr } from '@/components/T';

export interface LateRequestData {
  id: string; kind: 'change' | 'cancellation'; from_addr: string | null; subject: string | null; level: string; request_text: string;
  verified: boolean; verify_note: string | null; status: 'open' | 'acknowledged' | 'resolved' | 'dismissed'; acknowledged_by: string | null; created_at: string; next_cutoff_at: string | null; escalation: number;
  issuer?: 'carrier' | 'nvocc' | null; carrier_state?: 'not_asked' | 'asked' | 'confirmed' | 'refused'; fee_amount?: number | null; fee_currency?: string | null; fee_payer?: string | null; reason?: string | null;
  carrier_reply?: null | { verdict: 'accepted' | 'refused' | 'unclear'; fee: { amount: number; currency: string } | null; vessel: 'ok' | 'at_risk' | null; needs?: string[]; excerpt: string; from: string | null };
}

/** A customer's change or cancel request on a job that has left Sales: what they wrote, who is on it, and the way to say "I'm on it" or close it. */
export function LateRequestsPanel({ requests, canWork }: { requests: LateRequestData[]; canWork: boolean }) {
  const tr = useTr();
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
      <h3><T>The customer asked for a</T> {open[0]!.kind === 'cancellation' ? tr('cancellation') : tr('change')} <T>after this job left Sales</T></h3>
      {open.map((r) => (
        <div key={r.id}>
          <p><b>{r.from_addr ?? tr('The customer')}</b>{r.verified ? '' : tr(' (could NOT be verified: {v0})', { v0: r.verify_note ?? 'check with the customer' })} <T>wrote</T>{r.next_cutoff_at ? '' : tr(' (next cut-off not known)')}:</p>
          <blockquote>{r.request_text || tr('(no text)')}</blockquote>
          <p>{r.status === 'acknowledged' ? tr('{v0} is on it.', { v0: r.acknowledged_by ?? 'Someone' }) : r.escalation ? tr('Nobody has picked this up yet. It has been escalated.') : tr('Nobody has picked this up yet.')}</p>
          {r.reason && <p><T>Looks like:</T> {r.reason}.</p>}
          {r.issuer && <p><T>Issued by:</T> {r.issuer === 'nvocc' ? tr('us (house B/L): the amendment is ours') : tr('the carrier')}.</p>}
          {r.carrier_state && r.carrier_state !== 'not_asked' && <p><T>Carrier:</T> {r.carrier_state}{r.carrier_state === 'asked' ? tr('. PENDING: the delivery order follows the B/L, not our record.') : '.'}</p>}
          {r.carrier_reply && (
            <div className="carrier-reply">
              <p><b><T>The carrier answered</T>{r.carrier_reply.from ? ` (${r.carrier_reply.from})` : ''}.</b> <T>Read automatically, so check it:</T> {r.carrier_reply.verdict === 'accepted' ? tr('it reads as accepted') : r.carrier_reply.verdict === 'refused' ? tr('it reads as refused') : tr('it is not clear either way')}{r.carrier_reply.fee ? tr(', fee {amount} {currency}', { amount: r.carrier_reply.fee.amount, currency: r.carrier_reply.fee.currency }) : ''}{(r.carrier_reply.needs ?? []).length ? tr('; they ask for {v0}', { v0: (r.carrier_reply.needs ?? []).join(', ') }) : ''}{r.carrier_reply.vessel === 'at_risk' ? tr('; the vessel may be MISSED') : r.carrier_reply.vessel === 'ok' ? tr('; the vessel can still be made') : ''}<T>. Nothing has been recorded from it.</T></p>
              <blockquote>{r.carrier_reply.excerpt}</blockquote>
              {canWork && r.carrier_state !== 'confirmed' && r.carrier_state !== 'refused' && <span className="actions">
                {r.carrier_reply.verdict !== 'refused' && <button className="button" disabled={busy} onClick={() => post(`/late-requests/${r.id}/handling`, { carrier_state: 'confirmed', ...(r.carrier_reply!.fee ? { fee: { amount: r.carrier_reply!.fee.amount, currency: r.carrier_reply!.fee.currency, payer: fee.payer } } : {}) })}><T>Record: carrier confirmed</T>{r.carrier_reply.fee ? tr(' and the fee ({v0})', { v0: fee.payer === 'customer' ? 'customer pays' : 'we absorb it' }) : ''}</button>}
                {r.carrier_reply.verdict !== 'accepted' && <button className="button" disabled={busy} onClick={() => post(`/late-requests/${r.id}/handling`, { carrier_state: 'refused' })}><T>Record: carrier refused</T></button>}
              </span>}
            </div>
          )}
          {canWork && <span className="actions">
            {r.carrier_state !== 'asked' && <button className="button" disabled={busy} onClick={() => post(`/late-requests/${r.id}/handling`, { carrier_state: 'asked' })}><T>Carrier asked</T></button>}
            {r.carrier_state === 'asked' && <button className="button" disabled={busy} onClick={() => post(`/late-requests/${r.id}/handling`, { carrier_state: 'confirmed' })}><T>Carrier confirmed</T></button>}
            {r.carrier_state === 'asked' && <button className="button" disabled={busy} onClick={() => post(`/late-requests/${r.id}/handling`, { carrier_state: 'refused' })}><T>Carrier refused</T></button>}
            {r.status === 'open' && <button className="button" disabled={busy} onClick={() => act(r.id, 'acknowledge')}><T>I’m on it</T></button>}
            <button className="button" disabled={busy} onClick={() => act(r.id, 'resolve')}><T>Mark as handled</T></button>
          </span>}
          {canWork && <span className="actions">
            <input aria-label={tr('Fee amount')} inputMode="decimal" placeholder={tr('Fee')} value={fee.amount} onChange={(e) => setFee({ ...fee, amount: e.target.value })} />
            <input aria-label={tr('Currency')} maxLength={3} value={fee.currency} onChange={(e) => setFee({ ...fee, currency: e.target.value.toUpperCase() })} />
            <select aria-label={tr('Who pays')} value={fee.payer} onChange={(e) => setFee({ ...fee, payer: e.target.value })}><option value="customer"><T>Customer pays</T></option><option value="us"><T>We absorb it</T></option></select>
            <button className="button" disabled={busy || !Number(fee.amount)} onClick={() => post(`/late-requests/${r.id}/handling`, { fee: { amount: Number(fee.amount), currency: fee.currency, payer: fee.payer } })}><T>Record fee</T></button>
            {r.fee_amount ? <button className="button" disabled={busy} onClick={() => post(`/late-requests/${r.id}/fee-notice`, {})}><T>Draft notice to customer</T></button> : null}
          </span>}
        </div>
      ))}
      {err && <p className="form-error" role="alert">{err}</p>}
    </Card>
  );
}
