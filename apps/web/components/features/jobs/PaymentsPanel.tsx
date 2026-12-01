'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Card } from '@/components/ui';
import { T, useTr } from '@/components/T';
import { apiFetch, errorText } from '@/lib/client';

export interface PaymentsData {
  payments: Array<{ id: string; purpose: string; declaration_no: string | null; bill_no: string | null; payment_ref: string | null; payee: string; amount: number; currency: string; status: 'requested' | 'approved' | 'paid' | 'cancelled'; requested_by: string; approved_by: string | null; receipt_ref: string | null; posted_at: string | null }>;
  missing_receipts: string[]; advances: Array<{ amount: number; currency: string; reference: string | null; received_on: string }>;
  settings: { advance_threshold: number | null; advance_currency: string | null };
}

/** Payments on this job: a request with its reference, approved by someone else within their limit, paid with a receipt, posted to the job at once. */
export function PaymentsPanel({ jobId, data, canWork }: { jobId: string; data: PaymentsData; canWork: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ purpose: 'port', payee: '', amount: '', currency: 'SAR', ref: '', doc: '' });
  const [receipt, setReceipt] = useState<Record<string, string>>({});
  const call = async (path: string, body: unknown = {}) => {
    setBusy(true); setErr(null);
    const r = await apiFetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    router.refresh();
  };
  const statusText = (s: string) => (s === 'requested' ? tr('waiting for approval') : s === 'approved' ? tr('approved, to pay') : s === 'paid' ? tr('paid') : tr('cancelled'));
  return (
    <Card className="card-pad" data-testid="payments">
      <h2 className="card-title"><T>Payments</T></h2>
      {data.missing_receipts.length > 0 && <div className="notice" role="note" data-testid="missing-receipts"><b><T>Not invoiced until these are paid with a receipt:</T></b> {data.missing_receipts.join(', ')}</div>}
      {data.payments.length === 0 && <p className="muted"><T>No payment requested yet.</T></p>}
      {data.payments.map((p) => (
        <div key={p.id} data-testid="payment" data-status={p.status} style={{ paddingBlock: 6, borderBlockEnd: '1px solid var(--hairline)' }}>
          <b>{p.currency} {p.amount.toLocaleString('en-US')}</b> · <span dir="auto">{p.payee}</span> · {p.purpose}{p.payment_ref ? ` · ${p.payment_ref}` : ''} · {statusText(p.status)}{p.receipt_ref ? ` · ${tr('receipt {ref}', { ref: p.receipt_ref })}` : ''}
          {canWork && p.status === 'requested' && <span className="actions"><button className="button" disabled={busy} onClick={() => call(`/jobs/${jobId}/payments/${p.id}/approve`)} data-testid="pay-approve"><T>Approve</T></button><button className="button" disabled={busy} onClick={() => call(`/jobs/${jobId}/payments/${p.id}/cancel`)}><T>Cancel</T></button></span>}
          {canWork && p.status === 'approved' && <span className="actions"><input className="input" value={receipt[p.id] ?? ''} onChange={(e) => setReceipt({ ...receipt, [p.id]: e.target.value })} placeholder={tr('Receipt reference')} aria-label={tr('Receipt reference')} dir="ltr" data-testid="pay-receipt" /><button className="button" disabled={busy || !(receipt[p.id] ?? '').trim()} onClick={() => call(`/jobs/${jobId}/payments/${p.id}/paid`, { receipt_ref: receipt[p.id] })} data-testid="pay-paid"><T>Mark as paid</T></button></span>}
        </div>
      ))}
      {data.settings.advance_threshold != null && <p className="small muted">{tr('Duties above {amount} wait for the customer’s advance.', { amount: `${data.settings.advance_currency ?? ''} ${data.settings.advance_threshold}` })} {data.advances.length > 0 && tr('Received: {list}', { list: data.advances.map((a) => `${a.currency} ${a.amount}`).join(', ') })}</p>}
      {canWork && (
        <details><summary><T>Ask for a payment</T></summary>
          <div className="form-stack">
            <label className="field"><span><T>What for</T></span><select className="input" value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })}>{['duty', 'vat', 'port', 'terminal', 'line', 'other'].map((x) => <option key={x} value={x}>{x}</option>)}</select></label>
            <label className="field"><span><T>Who is paid</T></span><input className="input" value={f.payee} onChange={(e) => setF({ ...f, payee: e.target.value })} dir="auto" data-testid="pay-payee" /></label>
            <label className="field"><span><T>Amount</T></span><input className="input" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} inputMode="decimal" dir="ltr" data-testid="pay-amount" /></label>
            <label className="field"><span><T>Currency</T></span><input className="input" value={f.currency} maxLength={3} onChange={(e) => setF({ ...f, currency: e.target.value.toUpperCase() })} dir="ltr" /></label>
            <label className="field"><span><T>Payment reference (for example the SADAD bill number)</T></span><input className="input" value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value })} dir="ltr" data-testid="pay-ref" /></label>
            <label className="field"><span><T>Declaration or bill number</T></span><input className="input" value={f.doc} onChange={(e) => setF({ ...f, doc: e.target.value })} dir="ltr" data-testid="pay-doc" /></label>
            <div className="actions"><button className="button primary" disabled={busy || !f.payee || !(Number(f.amount) > 0) || !f.doc} onClick={() => call(`/jobs/${jobId}/payments`, { purpose: f.purpose, payee: f.payee, amount: Number(f.amount), currency: f.currency, payment_ref: f.ref || null, declaration_no: f.doc })} data-testid="pay-request"><T>Ask for this payment</T></button></div>
          </div>
        </details>
      )}
      {err && <p className="form-error" role="alert">{err}</p>}
    </Card>
  );
}
