'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import type { AccountsViewData } from '@/lib/types';
import { fmtInZone } from '@/lib/format';
import { Card, StatusPill } from '@/components/ui';
import { MessageList } from '@/components/features/jobs/SalesPanel';

const money = (n: number, c: string) => `${c} ${n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** The money of a job: what it costs, what the customer owes, the invoice, payments, and the profit. Accounts' and the Owner's alone. MARSA moves no money. */
export function AccountsPanel({ jobId, v }: { jobId: string; v: AccountsViewData }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const l = v.ledger;
  const inv = v.invoice;
  async function call(key: string, path: string, body?: unknown, method = 'POST') {
    setBusy(key);
    setErr(null);
    const r = await apiFetch(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
    setBusy(null);
    if (!r.ok) { setErr(await errorText(r)); router.refresh(); return null; }
    router.refresh();
    return r.json().catch(() => ({}));
  }
  const f = (fn: (d: FormData) => void) => (e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); fn(new FormData(e.currentTarget)); };
  const s = (d: FormData, k: string) => String(d.get(k) ?? '').trim() || null;
  const canSend = v.mailbox.connected && v.mailbox.can_send;
  const canInvoiceEdit = v.can_work && (!inv || inv.status === 'draft');
  return (
    <div className="stack">
      {v.can_work && !canSend && v.messages.some((m) => m.status === 'draft') && <p className="notice" role="note" style={{ margin: 0 }}>{v.mailbox.connected ? 'Allow MARSA to send from your mailbox first.' : 'Connect your mailbox to send.'} <Link href="/account">Account → Your email</Link></p>}
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <Card className="card-pad">
        <h2 className="card-title" style={{ marginBlockEnd: 8 }}>Margin set by Sales</h2>
        {v.sales_margin ? (
          <>
            <p style={{ margin: 0 }}><b>{v.sales_margin.pct}%</b> added to cost {v.sales_margin.custom ? `(custom; the company default is ${v.sales_margin.default_pct}%)` : '(the company default)'}.</p>
            <p className="small muted" style={{ margin: '4px 0 0' }}>Confirmed by {v.sales_margin.set_by ?? 'Sales'}{v.sales_margin.set_at ? ` on ${fmtInZone(v.sales_margin.set_at)}` : ''}.{v.sales_margin.note ? ` Note: ${v.sales_margin.note}` : ''}</p>
          </>
        ) : <p className="secondary" style={{ margin: 0 }}>Sales has not confirmed a margin for this shipment. Costs Sales did not quote (haulage) are billed with the company default.</p>}
      </Card>
      <Card className="card-pad">
        <h2 className="card-title" style={{ marginBlockEnd: 8 }}>Charges and profit</h2>
        {l.profit != null
          ? <p style={{ margin: '0 0 12px' }}>Customer owes <b>{money(l.receivable!, l.currency)}</b> · costs <b>{money(l.payable!, l.currency)}</b> · profit <b style={{ color: l.profit >= 0 ? 'var(--ok-text)' : 'var(--danger)' }}>{money(l.profit, l.currency)}</b>{l.margin_pct != null ? ` (${l.margin_pct}%)` : ''}</p>
          : <p className="notice" role="alert">The profit cannot be worked out: there is no exchange rate for {l.unconverted.join(', ')}.</p>}
        <div className="table-wrap"><table>
          <thead><tr><th>Charge</th><th>Who</th><th>Amount</th><th>Status</th><th><span className="visually-hidden">Actions</span></th></tr></thead>
          <tbody>{l.charges.map((c) => (
            <tr key={c.id}>
              <td>{c.description}<div className="small muted">{c.direction === 'receivable' ? 'Charged to the customer' : 'Cost'} · {c.kind}</div></td>
              <td>{c.counterparty ?? '—'}</td>
              <td><b>{money(c.amount, c.currency)}</b></td>
              <td className="small">{c.direction === 'payable' ? (c.settled_at ? <StatusPill tone="ok">Paid{c.settled_ref ? ` · ${c.settled_ref}` : ''}</StatusPill> : c.supplier_invoice_ref ? <StatusPill tone="wait">Invoice {c.supplier_invoice_ref}</StatusPill> : <StatusPill tone="need">Awaiting their invoice</StatusPill>) : '—'}</td>
              <td className="action-col">
                {v.can_work && c.direction === 'payable' && !c.settled_at && (
                  <form className="actions" style={{ justifyContent: 'flex-end' }} onSubmit={f((d) => call(`si-${c.id}`, `/jobs/${jobId}/accounts/supplier-invoice/${c.id}`, { ref: s(d, 'ref') }))}>
                    {!c.supplier_invoice_ref && <input className="input" name="ref" placeholder="Their invoice no." style={{ inlineSize: 150 }} />}
                    {!c.supplier_invoice_ref && <button className="button" type="submit" disabled={!!busy}>Record</button>}
                    <button className="button" type="button" disabled={!!busy} onClick={() => call(`pay-${c.id}`, `/jobs/${jobId}/accounts/pay-supplier/${c.id}`, {})}>Paid</button>
                  </form>
                )}
              </td>
            </tr>))}
          </tbody>
        </table></div>
        {canInvoiceEdit && (
          <form className="form-stack" style={{ marginBlockStart: 14 }} onSubmit={f((d) => call('charge', `/jobs/${jobId}/accounts/charges`, { kind: String(d.get('kind')), direction: String(d.get('dir')), description: s(d, 'desc') ?? '', counterparty: s(d, 'who'), amount: Number(d.get('amount')), currency: String(d.get('cur') ?? 'USD') }))}>
            <b>Add a charge or a cost</b>
            <div className="grid-2">
              <label className="field"><span>What</span><input className="input" name="desc" required /></label>
              <label className="field"><span>Who</span><input className="input" name="who" /></label>
              <div className="grid-2" style={{ gap: 8 }}><label className="field"><span>Amount</span><input className="input" name="amount" type="number" min={0} step="any" required /></label><label className="field"><span>Currency</span><input className="input" name="cur" maxLength={3} defaultValue={l.currency} /></label></div>
              <div className="grid-2" style={{ gap: 8 }}>
                <label className="field"><span>Is it</span><select className="input" name="dir"><option value="receivable">Charged to the customer</option><option value="payable">A cost we pay</option></select></label>
                <label className="field"><span>Kind</span><select className="input" name="kind"><option value="handling">Handling</option><option value="other">Other</option><option value="freight">Freight</option><option value="transport">Transport</option><option value="duty">Duty</option></select></label>
              </div>
            </div>
            <div><button className="button" type="submit" disabled={!!busy}>Add</button></div>
          </form>
        )}
      </Card>
      <Card className="card-pad">
        <div className="actions" style={{ justifyContent: 'space-between', marginBlockEnd: 8 }}>
          <h2 className="card-title" style={{ margin: 0 }}>Invoice{inv ? ` ${inv.invoice_no}` : ''}</h2>
          {inv && <StatusPill tone={inv.status === 'paid' ? 'ok' : inv.status === 'issued' ? 'wait' : 'need'}>{inv.status === 'draft' ? 'Draft' : inv.status === 'issued' ? 'Issued' : 'Paid'}</StatusPill>}
        </div>
        {!inv && <p className="secondary" style={{ marginBlockStart: 0 }}>MARSA drafts the invoice from the charges as soon as the job is in Accounts.</p>}
        {inv && <p style={{ margin: '0 0 8px' }}><b>{money(inv.total, inv.currency)}</b>{inv.due_date ? ` · due ${inv.due_date}` : ''}{inv.paid_amount > 0 ? ` · paid ${money(inv.paid_amount, inv.currency)}` : ''}</p>}
        {v.can_work && !inv && <button className="button primary" disabled={!!busy} onClick={() => call('inv', `/jobs/${jobId}/accounts/invoice`)}>Draft the invoice now</button>}
        {v.can_work && inv?.status === 'draft' && <button className="button" disabled={!!busy} onClick={() => call('inv', `/jobs/${jobId}/accounts/invoice`)}>Rebuild from the charges</button>}
        {v.messages.length > 0 && <div style={{ marginBlockStart: 12 }}><MessageList messages={v.messages} canWork={v.can_work} open={open} setOpen={setOpen} call={call} busy={busy} canSend={canSend} /></div>}
        {v.payments.length > 0 && <ul style={{ margin: '12px 0 0', paddingInlineStart: 20 }}>{v.payments.map((p, i) => <li key={i}>{money(p.amount, inv?.currency ?? l.currency)} received {String(p.received_on).slice(0, 10)}{p.reference ? ` (${p.reference})` : ''}</li>)}</ul>}
        {v.can_work && inv?.status === 'issued' && (
          <form className="form-stack" style={{ marginBlockStart: 12 }} onSubmit={f((d) => call('pay', `/jobs/${jobId}/accounts/payment`, { amount: Number(d.get('amount')), reference: s(d, 'ref'), received_on: s(d, 'on') }))}>
            <div className="grid-2">
              <label className="field"><span>Payment received</span><input className="input" name="amount" type="number" min={0} step="any" defaultValue={Math.round((inv.total - inv.paid_amount) * 100) / 100} required /></label>
              <div className="grid-2" style={{ gap: 8 }}><label className="field"><span>Reference</span><input className="input" name="ref" /></label><label className="field"><span>Date</span><input className="input" name="on" type="date" /></label></div>
            </div>
            <div><button className="button primary" type="submit" disabled={!!busy}>Record the payment</button></div>
          </form>
        )}
      </Card>
    </div>
  );
}
