import Link from 'next/link';
import { operatorApi } from '@/lib/api';
import { fmtDay } from '@/lib/format';
import { Card, EmptyState, StatusPill } from '@/components/ui';
import { NewCompany } from '@/components/features/operator/OperatorParts';

interface Company { id: string; name: string | null; status: 'active' | 'suspended' | 'closed' | 'purged'; status_reason: string | null; purge_after: string | null; created_at: string; people: number; owners: Array<{ id: string; email: string; displayName: string }> }
const TONE = { active: 'ok', suspended: 'need', closed: 'neutral', purged: 'neutral' } as const;

/** Every company on the platform, its status and its Owners. */
export default async function OperatorHome() {
  const companies = await operatorApi<Company[]>('/companies');
  return (
    <>
      <div className="page-head"><h1>Companies</h1></div>
      <NewCompany />
      {companies.length === 0 ? <Card><EmptyState title="No companies yet." icon="box" /></Card> : (
        <Card>
          <div className="table-wrap"><table>
            <thead><tr><th>Company</th><th>Status</th><th>People</th><th>Owners</th><th>Registered</th><th><span className="visually-hidden">Open</span></th></tr></thead>
            <tbody>{companies.map((c) => (
              <tr key={c.id}>
                <td><b>{c.name}</b></td>
                <td><StatusPill tone={TONE[c.status]}>{c.status}</StatusPill>{c.status === 'closed' && c.purge_after && <div className="small muted">deleted after {fmtDay(c.purge_after)}</div>}</td>
                <td>{c.people}</td>
                <td className="small">{c.owners.map((o) => o.email).join(', ') || '—'}</td>
                <td className="small nowrap">{fmtDay(c.created_at)}</td>
                <td style={{ textAlign: 'end' }}><Link className="button" href={`/operator/companies/${c.id}`}>Open</Link></td>
              </tr>
            ))}</tbody>
          </table></div>
        </Card>
      )}
    </>
  );
}
