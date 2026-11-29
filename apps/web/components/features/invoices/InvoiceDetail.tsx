'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { Card } from '@/components/ui';
import { useTr } from '@/components/T';

interface Line { line_no: number; description: string; category: string; amount: number; currency: string; expected_amount: number | null; expected_currency: string | null; expected_source: string | null; result: string | null; diff: number | null; note: string | null; decision: string | null }
export interface Inv { id: string; supplier_name: string; supplier_kind: string; invoice_no: string; currency: string; total: number; status: string; match_status: string; match_note: string | null; job_id: string | null; job_reference: string | null; content_hash: string; lines: Line[] }
export interface InvFinding { id: string; rule_id: string; subject_key: string; severity: 'critical' | 'high' | 'medium' | 'info'; title: string; detail: string; decision: 'accepted' | 'overridden' | null; decision_reason: string | null }
export interface InvRequest { status: string; to_addrs: string[]; subject: string; body: string; content_hash: string; replied_at: string | null; error: string | null; contacts: Array<{ id: string | null; name: string | null; email: string; source: string }> }
export interface BankDetails { holder?: string | null; iban?: string | null; account?: string | null; bank?: string | null; swift?: string | null }
const post = (path: string, body: unknown) => apiFetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export function InvoiceDetail({ inv, t, findings = [], request = null, bankOnInvoice = null, bankOnFile = null, canConfirmBank = false }: { inv: Inv; t: Record<string, string>; findings?: InvFinding[]; request?: InvRequest | null; bankOnInvoice?: BankDetails | null; bankOnFile?: (BankDetails & { confirmed_by?: string; confirm_reason?: string | null }) | null; canConfirmBank?: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [job, setJob] = useState('');
  const [missing, setMissing] = useState<Array<{ label: string; amount: number; currency: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [contact, setContact] = useState('');
  const [bankReason, setBankReason] = useState('');
  async function go(fn: () => Promise<Response>, after?: (b: any) => void) { setBusy(true); setErr(null); const r = await fn(); setBusy(false); if (!r.ok) return setErr(await errorText(r)); after?.(await r.json().catch(() => ({}))); router.refresh(); }
  const needs = ['over', 'under', 'unexpected', 'not_compared'];
  return (
    <Card className="card-pad">
      <p style={{ margin: 0 }}><b dir="auto">{inv.supplier_name}</b> · {inv.invoice_no} · {inv.currency} {inv.total.toLocaleString('en-US')} · <span data-testid="invoice-status">{inv.status}</span></p>
      <p className="small muted" style={{ margin: '4px 0 8px' }} dir="auto">{inv.job_reference ? <>{t.iv_job}: <Link href={`/jobs/${inv.job_id}`}>{inv.job_reference}</Link> · </> : null}{t[`iv_${inv.match_status}`]}{inv.match_note ? `: ${inv.match_note}` : ''}</p>
      {inv.status !== 'posted' && inv.match_status !== 'matched' && (
        <div className="actions"><input className="input" name="assign-job" placeholder={tr('job id')} value={job} onChange={(e) => setJob(e.target.value)} /><button className="button" disabled={busy || !job} onClick={() => go(() => post(`/invoices/purchase/${inv.id}/assign`, { job_id: job }))}>{t.iv_assign}</button></div>
      )}
      {inv.status !== 'posted' && inv.job_id && <div className="actions" style={{ marginBlock: 8 }}><button className="button" data-testid="check-invoice" disabled={busy} onClick={() => go(() => post(`/invoices/purchase/${inv.id}/check`, {}), (b) => setMissing(b.missing ?? []))}>{t.iv_check}</button></div>}
      {request && ['draft', 'failed'].includes(request.status) && (
        <div className="notice" data-testid="supplier-request">
          <b>{tr('This invoice matches no job. A request to the supplier is drafted. You choose who it goes to, read it, and send it; the send needs your approval, like every message.')}</b>
          {request.contacts.length === 0 && <p className="small" data-testid="no-contact">{tr('Nobody is saved as a contact for this supplier. Add one to send the request. MARSA never takes an address from an incoming mail.')}</p>}
          {request.contacts.map((c) => (
            <label key={c.email} className="small" style={{ display: 'block' }}><input type="checkbox" name="request-to" checked={request.to_addrs.includes(c.email)} disabled={busy}
              onChange={(e) => { const next = e.target.checked ? [...request.to_addrs, c.email] : request.to_addrs.filter((x) => x !== c.email); if (next.length) void go(() => post(`/invoices/purchase/${inv.id}/request/recipients`, { emails: next })); }} /> <span dir="auto">{c.name ? `${c.name} · ` : ''}{c.email}</span></label>
          ))}
          <div className="actions">
            <input className="input" name="new-contact" type="email" dir="ltr" placeholder={tr('Email of a contact at the supplier')} value={contact} onChange={(e) => setContact(e.target.value)} />
            <button className="button" data-testid="save-contact" disabled={busy || !contact} onClick={() => go(() => post('/suppliers/contacts', { supplier_name: inv.supplier_name, email: contact }), () => setContact(''))}>{tr('Save contact')}</button>
          </div>
          <p className="small" dir="auto" style={{ whiteSpace: 'pre-wrap' }}>{request.to_addrs.length ? `${tr('To')}: ${request.to_addrs.join(', ')}\n` : ''}{request.subject}\n\n{request.body}</p>
          {request.error && <p className="form-error" role="alert">{request.error}</p>}
          <button className="button primary" disabled={busy || request.to_addrs.length === 0} data-testid="send-request" onClick={() => go(() => post(`/invoices/purchase/${inv.id}/request/send`, { content_hash: request.content_hash }))}>{tr('Approve and send')}</button>
        </div>
      )}
      {request && request.status === 'sent' && <p className="small" data-testid="request-sent" role="status">{request.replied_at ? tr('The supplier answered. Read the reply in the Inbox, then assign the invoice.') : tr('The request was sent to the supplier. Their answer comes to the Inbox.')}</p>}
      {bankOnInvoice && (bankOnInvoice.iban || bankOnInvoice.account) && (
        <div className="notice" data-testid="bank-compare" style={{ marginBlock: 8 }}>
          <b>{tr('Bank details on this invoice')}</b>: <span dir="ltr">{[bankOnInvoice.holder, bankOnInvoice.iban ?? bankOnInvoice.account, bankOnInvoice.bank, bankOnInvoice.swift].filter(Boolean).join(' · ')}</span>
          <br /><b>{tr('Confirmed bank details')}</b>: {bankOnFile ? <span dir="ltr">{[bankOnFile.holder, bankOnFile.iban ?? bankOnFile.account, bankOnFile.bank, bankOnFile.swift].filter(Boolean).join(' · ')}</span> : tr('none yet')}
          {canConfirmBank && inv.status !== 'posted' && (!bankOnFile || (bankOnFile.iban ?? bankOnFile.account) !== (bankOnInvoice.iban ?? bankOnInvoice.account)) && (
            <div className="actions">
              {bankOnFile && <input className="input" name="bank-reason" dir="auto" placeholder={tr('Why these details replace the confirmed ones')} value={bankReason} onChange={(e) => setBankReason(e.target.value)} />}
              <button className="button" data-testid="confirm-new-bank" disabled={busy || (!!bankOnFile && bankReason.trim().length < 5)} onClick={() => go(() => post(`/invoices/purchase/${inv.id}/bank/confirm`, { reason: bankReason }), () => setBankReason(''))}>{tr('Confirm new details')}</button>
            </div>
          )}
        </div>
      )}
      {findings.length > 0 && (
        <div data-testid="invoice-findings" style={{ marginBlock: 8 }}>
          <h3 style={{ marginBlock: '8px 4px' }}>{tr('Checks on the invoice')}</h3>
          <ul style={{ margin: 0, paddingInlineStart: 20 }}>{findings.map((f) => (
            <li key={f.id} data-testid="invoice-finding" data-rule={f.rule_id} data-severity={f.severity} data-decision={f.decision ?? ''}>
              <b>{f.severity === 'critical' ? '‼ ' : f.severity === 'high' ? '! ' : ''}<span dir="auto">{f.title}</span></b>
              <div className="small" dir="auto">{f.detail}</div>
              {f.decision ? <div className="small muted">{f.decision === 'accepted' ? tr('Accepted') : tr('Overridden')}{f.decision_reason ? `: ${f.decision_reason}` : ''}</div>
                : inv.status !== 'posted' && f.severity !== 'info' && <span className="actions">
                  <button className="button" onClick={() => go(() => post(`/invoices/purchase/${inv.id}/findings/${f.id}/decide`, { decision: 'accepted' }))}>{tr('Accept')}</button>
                  <button className="button" onClick={() => { const reason = window.prompt(tr('Why is it all right?')); if (reason) void go(() => post(`/invoices/purchase/${inv.id}/findings/${f.id}/decide`, { decision: 'overridden', reason })); }}>{tr('Override with a reason')}</button>
                  {f.rule_id === 'SUP.cost_not_billed' && <button className="button primary" data-testid="bill-late-cost" onClick={() => go(() => post(`/invoices/purchase/${inv.id}/bill-late-cost`, {}))}>{tr('Bill it to the customer')}</button>}
                </span>}
            </li>))}</ul>
        </div>
      )}
      <table data-testid="invoice-lines"><thead><tr><th>#</th><th>{t.iv_desc}</th><th>{t.iv_cat}</th><th>{t.iv_amount}</th><th>{t.iv_agreed}</th><th>{t.iv_result}</th><th /></tr></thead><tbody>
        {inv.lines.map((l) => (
          <tr key={l.line_no} data-testid="invoice-line" data-result={l.result ?? ''} data-decision={l.decision ?? ''}>
            <td>{l.line_no}</td><td dir="auto">{l.description}</td><td>{l.category}</td><td>{l.currency} {l.amount.toLocaleString('en-US')}</td>
            <td>{l.expected_amount != null ? `${l.expected_currency} ${l.expected_amount.toLocaleString('en-US')}` : ''}<div className="small muted" dir="auto">{l.expected_source}</div></td>
            <td>{l.result ? t[`iv_r_${l.result}`] : ''}{l.note ? <div className="small muted" dir="auto">{l.note}</div> : null}</td>
            <td>{inv.status !== 'posted' && l.result && needs.includes(l.result) && (
              <span className="actions"><button className={`button ${l.decision === 'accept' ? 'primary' : ''}`} onClick={() => go(() => post(`/invoices/purchase/${inv.id}/lines/${l.line_no}/decide`, { decision: 'accept' }))}>{t.iv_accept}</button>
                <button className={`button ${l.decision === 'dispute' ? 'danger' : ''}`} onClick={() => go(() => post(`/invoices/purchase/${inv.id}/lines/${l.line_no}/decide`, { decision: 'dispute' }))}>{t.iv_dispute}</button></span>)}
              {l.decision && <div className="small">{l.decision}</div>}</td>
          </tr>))}
      </tbody></table>
      {missing.length > 0 && <p className="small" data-testid="invoice-missing"><b>{t.iv_missing}:</b> {missing.map((m) => `${m.label} (${m.currency} ${m.amount})`).join('; ')}</p>}
      {inv.status === 'checked' && (
        <div style={{ marginBlockStart: 12 }}>
          <p className="small muted">{t.iv_post_note}</p>
          <button className="button primary" data-testid="post-invoice" disabled={busy} onClick={() => go(() => post(`/invoices/purchase/${inv.id}/post`, { content_hash: inv.content_hash }))}>{t.iv_post}</button>
        </div>
      )}
      {inv.status === 'posted' && <p role="status">{t.iv_posted}</p>}
      {err && <p className="form-error" role="alert">{err}</p>}
    </Card>
  );
}
