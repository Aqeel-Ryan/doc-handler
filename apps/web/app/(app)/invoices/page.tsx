import Link from 'next/link';
import { api, t as getT } from '@/lib/api';
import { Card } from '@/components/ui';
import { EmailInvoices } from '@/components/features/invoices/EmailInvoices';
import { InvoiceForm } from '@/components/features/invoices/InvoiceForm';

interface Row { id: string; supplier_kind: string; supplier_name: string; invoice_no: string; currency: string; total: number; match_status: string; status: string; job_reference: string | null; differing: number }

export default async function InvoicesPage() {
  const [d, rows, intake] = await Promise.all([getT(), api<Row[]>('/invoices/purchase'), api<Array<{ id: string; outcome: string; note: string; filename: string | null; shipment_id: string | null; shipment_reference: string | null }>>('/invoices/intake')]);
  const t = Object.fromEntries(Object.entries(d).filter(([k]) => /^iv_/.test(k))) as Record<string, string>;
  return (
    <>
      <div className="page-head"><h1>{t.iv_title}</h1><p dir="auto">{t.iv_intro}</p></div>
      <Card className="card-pad" style={{ marginBlockEnd: 16 }}>
        {rows.length === 0 ? <p data-testid="no-invoices">{t.iv_none}</p> : (
          <table><thead><tr><th>{t.iv_supplier}</th><th>{t.iv_no}</th><th>{t.iv_job}</th><th>{t.iv_total}</th><th>{t.iv_diff}</th><th>{t.iv_status}</th></tr></thead>
            <tbody>{rows.map((r) => <tr key={r.id} data-testid="purchase-invoice" data-status={r.status}><td dir="auto"><Link href={`/invoices/${r.id}`}>{r.supplier_name}</Link></td><td>{r.invoice_no}</td><td>{r.job_reference ?? t[`iv_${r.match_status}`]}</td><td>{r.currency} {r.total.toLocaleString('en-US')}</td><td>{r.differing || ''}</td><td>{r.status}</td></tr>)}</tbody></table>
        )}
      </Card>
      <EmailInvoices t={t} intake={intake} />
      <InvoiceForm t={t} />
    </>
  );
}
