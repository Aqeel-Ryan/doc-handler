'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { Card } from '@/components/ui';
import { useTr } from '@/components/T';

interface Line { line_no: number; description: string; category: string; amount: number; currency: string; expected_amount: number | null; expected_currency: string | null; expected_source: string | null; result: string | null; diff: number | null; note: string | null; decision: string | null }
export interface Inv { id: string; supplier_name: string; supplier_kind: string; invoice_no: string; currency: string; total: number; status: string; match_status: string; match_note: string | null; job_id: string | null; job_reference: string | null; content_hash: string; lines: Line[] }
const post = (path: string, body: unknown) => apiFetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export function InvoiceDetail({ inv, t }: { inv: Inv; t: Record<string, string> }) {
  const tr = useTr();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [job, setJob] = useState('');
  const [missing, setMissing] = useState<Array<{ label: string; amount: number; currency: string }>>([]);
  const [busy, setBusy] = useState(false);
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
