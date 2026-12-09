import { api, getTr } from '@/lib/api';
import { guard } from '@/lib/guard';
import type { AuditEntry } from '@/lib/types';
import { EmptyState, Latin, PageHead } from '@/components/ui';
import { T } from '@/components/T';

const when = (v: unknown) => { const d = new Date(String(v ?? '')); return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 16).replace('T', ' '); };

/** The audit log: the Admin reads the security and set-up events, the Owner the business events, neither the other's (anyone else gets the plain not-found page). The shape of an entry is not fixed in the contract yet, so each row shows what it has. */
export default async function AuditPage({ searchParams }: { searchParams: Promise<{ before?: string }> }) {
  const me = await guard((u) => u.role === 'owner' || u.role === 'admin');
  const { before } = await searchParams;
  const tr = await getTr();
  const r = await api<AuditEntry[] | { items?: AuditEntry[]; entries?: AuditEntry[] }>(`/audit${before ? `?before=${encodeURIComponent(before)}` : ''}`);
  const rows: AuditEntry[] = Array.isArray(r) ? r : (r.items ?? r.entries ?? []);
  return (
    <div className="page">
      <PageHead title={<T>Audit log</T>} lead={me.user.role === 'admin' ? <T>Security and set-up: who signed in, who was invited, which settings changed. Newest first.</T> : <T>The business: who did what on RFQs, quotations, customers, partners and policy. Newest first.</T>} />
      {rows.length === 0 ? <div className="card"><EmptyState title={<T>Nothing recorded yet.</T>} icon="history" /></div> : (
        <div className="data-table"><div className="table-wrap">
          <table className="stack-table" aria-label={tr('Audit trail')} data-testid="audit-table">
            <thead><tr><th><T>When</T></th><th><T>Who</T></th><th><T>What</T></th></tr></thead>
            <tbody>{rows.map((e) => (
              <tr key={String(e.id)}>
                <td className="nowrap"><span dir="ltr">{when(e.at ?? e.createdAt)}</span></td>
                <td><Latin>{String(e.actor ?? e.actorName ?? '')}</Latin></td>
                <td><Latin>{String(e.summary ?? e.what ?? e.action ?? '')}</Latin></td>
              </tr>
            ))}</tbody>
          </table>
        </div></div>
      )}
    </div>
  );
}
