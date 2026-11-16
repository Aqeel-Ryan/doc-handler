import Link from 'next/link';
import { notFound } from 'next/navigation';
import { api, me as getMe } from '@/lib/api';
import type { ReceivableData } from '@/lib/types';
import { AccountsSettingsForm } from '@/components/features/jobs/AccountsSettings';
import { Card, EmptyState, StatusPill } from '@/components/ui';

/** Credit control: every invoice that has gone out and is not paid, most overdue first. MARSA drafts the reminders; a person sends them. */
export default async function ReceivablesPage() {
  const me = await getMe();
  if (!me?.departments.includes('accounts')) notFound();
  const [rows, settings] = await Promise.all([api<ReceivableData[]>('/accounts/receivables'), api<{ credit_days: number; payment_instructions: string | null }>('/accounts/settings')]);
  const total = rows.reduce<Record<string, number>>((m, r) => ({ ...m, [r.currency]: Math.round(((m[r.currency] ?? 0) + r.outstanding) * 100) / 100 }), {});
  return (
    <>
      <div className="page-head"><h1>Receivables</h1></div>
      <div className="stack">
        <Card>
          <div className="card-pad" style={{ paddingBlockEnd: 0 }}>
            <h2 className="card-title">Owed to you</h2>
            <p className="secondary">{rows.length ? Object.entries(total).map(([c, n]) => `${c} ${n.toLocaleString('en-US')}`).join(' · ') : 'Nothing is owed.'}</p>
          </div>
          {rows.length === 0 ? <EmptyState title="No unpaid invoices." icon="check" /> : (
            <div className="table-wrap"><table>
              <thead><tr><th>Job</th><th>Customer</th><th>Invoice</th><th>Outstanding</th><th>Due</th></tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.invoice_no}>
                  <td><Link className="task-link" href={`/jobs/${r.job_id}`}><b>{r.reference}</b></Link></td><td>{r.customer_name ?? '—'}</td><td className="mono">{r.invoice_no}</td>
                  <td><b>{r.currency} {r.outstanding.toLocaleString('en-US')}</b></td>
                  <td>{r.due_date ?? '—'} {r.days_overdue > 0 ? <StatusPill tone="need">{r.days_overdue} days overdue</StatusPill> : <StatusPill tone="ok">Not due</StatusPill>}</td>
                </tr>))}
              </tbody>
            </table></div>
          )}
        </Card>
        <Card className="card-pad"><h2 className="card-title" style={{ marginBlockEnd: 8 }}>Credit terms</h2><AccountsSettingsForm s={settings} /></Card>
      </div>
    </>
  );
}
