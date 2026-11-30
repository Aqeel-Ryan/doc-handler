'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import type { AccountsViewData } from '@/lib/types';
import { fmtInZone } from '@/lib/format';
import { Card, StatusPill } from '@/components/ui';
import { MessageList } from '@/components/features/jobs/SalesPanel';
import { T, useTr } from '@/components/T';

const money = (n: number, c: string) => `${c} ${n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** The money of a job: what it costs, what the customer owes, the invoice, payments, and the profit. Accounts' and the Owner's alone. MARSA moves no money. */
export function AccountsPanel({ jobId, v }: { jobId: string; v: AccountsViewData }) {
  const tr = useTr();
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
      {v.can_work && !canSend && v.messages.some((m) => m.status === 'draft') && <p className="notice" role="note" style={{ margin: 0 }}>{v.mailbox.connected ? tr('Allow MARSA to send from your mailbox first.') : tr('Connect your mailbox to send.')} <Link href="/account"><T>Account → Your email</T></Link></p>}
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <Card className="card-pad">
        <h2 className="card-title" style={{ marginBlockEnd: 8 }}><T>Margin set by Sales</T></h2>
        {v.sales_margin ? (
          <>
            <p style={{ margin: 0 }}><b>{v.sales_margin.pct}%</b> <T>added to cost</T> {v.sales_margin.custom ? tr('(custom; the company default is {default_pct}%)', { default_pct: v.sales_margin.default_pct }) : tr('(the company default)')}.</p>
            <p className="small muted" style={{ margin: '4px 0 0' }}><T>Confirmed by</T> {v.sales_margin.set_by ?? tr('Sales')}{v.sales_margin.set_at ? tr(' on {v0}', { v0: fmtInZone(v.sales_margin.set_at) }) : ''}.{v.sales_margin.note ? tr(' Note: {note}', { note: v.sales_margin.note }) : ''}</p>
          </>
        ) : <p className="secondary" style={{ margin: 0 }}><T>Sales has not confirmed a margin for this shipment. Costs Sales did not quote (haulage) are billed with the company default.</T></p>}
      </Card>
      <Card className="card-pad">
        <h2 className="card-title" style={{ marginBlockEnd: 8 }}><T>Charges and profit</T></h2>
        {l.profit != null
          ? <p style={{ margin: '0 0 12px' }}><T>Customer owes</T> <b>{money(l.receivable!, l.currency)}</b> <T>· costs</T> <b>{money(l.payable!, l.currency)}</b> <T>· profit</T> <b style={{ color: l.profit >= 0 ? 'var(--ok-text)' : 'var(--danger)' }}>{money(l.profit, l.currency)}</b>{l.margin_pct != null ? ` (${l.margin_pct}%)` : ''}</p>
          : <p className="notice" role="alert"><T>The profit cannot be worked out: there is no exchange rate for</T> {l.unconverted.join(', ')}.</p>}
        <div className="table-wrap"><table>
          <thead><tr><th><T>Charge</T></th><th><T>Who</T></th><th><T>Amount</T></th><th><T>Status</T></th></tr></thead>
          <tbody>{l.charges.map((c) => (
            <tr key={c.id}>
              <td>{c.description}<div className="small muted">{c.direction === 'receivable' ? tr('Charged to the customer') : tr('Cost')} · {c.kind}</div>
                {v.can_work && c.direction === 'payable' && !c.settled_at && (
                  <form className="actions" style={{ justifyContent: 'flex-start', marginBlockStart: 8, flexWrap: 'wrap' }} onSubmit={f((d) => call(`si-${c.id}`, `/jobs/${jobId}/accounts/supplier-invoice/${c.id}`, { ref: s(d, 'ref') }))}>
                    {!c.supplier_invoice_ref && <input className="input" name="ref" placeholder={tr('Their invoice no.')} style={{ inlineSize: 150 }} />}
                    {!c.supplier_invoice_ref && <button className="button" type="submit" disabled={!!busy}><T>Record</T></button>}
                    <button className="button" type="button" disabled={!!busy} onClick={() => call(`pay-${c.id}`, `/jobs/${jobId}/accounts/pay-supplier/${c.id}`, {})}><T>Paid</T></button>
                  </form>
                )}</td>
              <td>{c.counterparty ?? '—'}</td>
              <td><b>{money(c.amount, c.currency)}</b></td>
              <td className="small">{c.recharge_status === 'needs_approval' ? (
                <div data-testid="recharge-pending">
                  <StatusPill tone="need"><T>To recharge to the customer: needs approval</T></StatusPill>
                  {v.can_decide_recharge && (
                    <form className="actions" style={{ justifyContent: 'flex-start', marginBlockStart: 6, flexWrap: 'wrap' }} onSubmit={(e) => e.preventDefault()}>
                      <input className="input" name={`why-${c.id}`} placeholder={tr('Reason (needed to decline)')} aria-label={tr('Reason (needed to decline)')} data-testid="recharge-note" />
                      <button className="button primary" type="button" disabled={!!busy} data-testid="recharge-approve" onClick={() => call(`rc-${c.id}`, `/jobs/${jobId}/accounts/charges/${c.id}/recharge`, { decision: 'approve' })}><T>Approve recharging</T></button>
                      <button className="button" type="button" disabled={!!busy} data-testid="recharge-decline" onClick={(e) => { const note = (e.currentTarget.form?.elements.namedItem(`why-${c.id}`) as HTMLInputElement | null)?.value ?? ''; void call(`rc-${c.id}`, `/jobs/${jobId}/accounts/charges/${c.id}/recharge`, { decision: 'decline', note }); }}><T>Decline</T></button>
                    </form>
                  )}
                </div>
              ) : c.recharge_status === 'approved' ? <StatusPill tone="ok"><T>Approved for the customer's invoice</T></StatusPill>
                : c.recharge_status === 'declined' ? <span data-testid="recharge-declined"><StatusPill tone="wait"><T>Declined: not recharged</T></StatusPill>{c.recharge_note ? <div className="small muted" dir="auto">{c.recharge_note}</div> : null}</span>
                : c.direction === 'payable' ? (c.settled_at ? <StatusPill tone="ok"><T>Paid</T>{c.settled_ref ? ` · ${c.settled_ref}` : ''}</StatusPill> : c.supplier_invoice_ref ? <StatusPill tone="wait"><T>Invoice</T> {c.supplier_invoice_ref}</StatusPill> : <StatusPill tone="need"><T>Awaiting their invoice</T></StatusPill>) : '—'}</td>
            </tr>))}
          </tbody>
        </table></div>
        {canInvoiceEdit && (
          <form className="form-stack" style={{ marginBlockStart: 14 }} onSubmit={f((d) => call('charge', `/jobs/${jobId}/accounts/charges`, { kind: String(d.get('kind')), direction: String(d.get('dir')), description: s(d, 'desc') ?? '', counterparty: s(d, 'who'), amount: Number(d.get('amount')), currency: String(d.get('cur') ?? 'USD') }))}>
            <b><T>Add a charge or a cost</T></b>
            <div className="grid-2">
              <label className="field"><span><T>What</T></span><input className="input" name="desc" required /></label>
              <label className="field"><span><T>Who</T></span><input className="input" name="who" /></label>
              <div className="grid-2" style={{ gap: 8 }}><label className="field"><span><T>Amount</T></span><input className="input" name="amount" type="number" min={0} step="any" required /></label><label className="field"><span><T>Currency</T></span><input className="input" name="cur" maxLength={3} defaultValue={l.currency} /></label></div>
              <div className="grid-2" style={{ gap: 8 }}>
                <label className="field"><span><T>Is it</T></span><select className="input" name="dir"><option value="receivable"><T>Charged to the customer</T></option><option value="payable"><T>A cost we pay</T></option></select></label>
                <label className="field"><span><T>Kind</T></span><select className="input" name="kind"><option value="handling"><T>Handling</T></option><option value="other"><T>Other</T></option><option value="freight"><T>Freight</T></option><option value="diversion"><T>Diversion surcharge (needs approval)</T></option><option value="transport"><T>Transport</T></option><option value="duty"><T>Duty</T></option></select></label>
              </div>
            </div>
            <div><button className="button" type="submit" disabled={!!busy}><T>Add</T></button></div>
          </form>
        )}
      </Card>
      <Card className="card-pad">
        <div className="actions" style={{ justifyContent: 'space-between', marginBlockEnd: 8 }}>
          <h2 className="card-title" style={{ margin: 0 }}><T>Invoice</T>{inv ? ` ${inv.invoice_no}` : ''}</h2>
          {inv && <StatusPill tone={inv.status === 'paid' ? 'ok' : inv.status === 'issued' ? 'wait' : 'need'}>{inv.status === 'draft' ? tr('Draft') : inv.status === 'issued' ? tr('Issued') : tr('Paid')}</StatusPill>}
        </div>
        {!inv && <p className="secondary" style={{ marginBlockStart: 0 }}><T>MARSA drafts the invoice from the charges as soon as the job is in Accounts.</T></p>}
        {inv && <p style={{ margin: '0 0 8px' }}><b>{money(inv.total, inv.currency)}</b>{inv.due_date ? tr(' · due {due_date}', { due_date: inv.due_date }) : ''}{inv.paid_amount > 0 ? tr(' · paid {v0}', { v0: money(inv.paid_amount, inv.currency) }) : ''}</p>}
        {v.can_work && !inv && <button className="button primary" disabled={!!busy} onClick={() => call('inv', `/jobs/${jobId}/accounts/invoice`)}><T>Draft the invoice now</T></button>}
        {v.can_work && inv?.status === 'draft' && <button className="button" disabled={!!busy} onClick={() => call('inv', `/jobs/${jobId}/accounts/invoice`)}><T>Rebuild from the charges</T></button>}
        {v.messages.length > 0 && <div style={{ marginBlockStart: 12 }}><MessageList messages={v.messages} canWork={v.can_work} open={open} setOpen={setOpen} call={call} busy={busy} canSend={canSend} /></div>}
        {v.payments.length > 0 && <ul style={{ margin: '12px 0 0', paddingInlineStart: 20 }}>{v.payments.map((p, i) => <li key={i}>{money(p.amount, inv?.currency ?? l.currency)} <T>received</T> {String(p.received_on).slice(0, 10)}{p.reference ? ` (${p.reference})` : ''}</li>)}</ul>}
        {v.can_work && inv?.status === 'issued' && (
          <form className="form-stack" style={{ marginBlockStart: 12 }} onSubmit={f((d) => call('pay', `/jobs/${jobId}/accounts/payment`, { amount: Number(d.get('amount')), reference: s(d, 'ref'), received_on: s(d, 'on') }))}>
            <div className="grid-2">
              <label className="field"><span><T>Payment received</T></span><input className="input" name="amount" type="number" min={0} step="any" defaultValue={Math.round((inv.total - inv.paid_amount) * 100) / 100} required /></label>
              <div className="grid-2" style={{ gap: 8 }}><label className="field"><span><T>Reference</T></span><input className="input" name="ref" /></label><label className="field"><span><T>Date</T></span><input className="input" name="on" type="date" /></label></div>
            </div>
            <div><button className="button primary" type="submit" disabled={!!busy}><T>Record the payment</T></button></div>
          </form>
        )}
      </Card>
    </div>
  );
}
