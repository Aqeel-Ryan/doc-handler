import { notFound } from 'next/navigation';
import { api, me as getMe } from '@/lib/api';
import { actionLabel } from '@/lib/audit-labels';
import { fmtInZone } from '@/lib/format';
import { Card } from '@/components/ui';

interface Entry { id: string; at: string; actor: string; actor_name?: string; actor_unverified?: boolean; action: string; entity: string; entity_id: string | null; data: Record<string, unknown> }

/** Audit log (Owner, Manager, Viewer). Entries recorded before sign-in existed are marked "unverified". */
export default async function AuditPage() {
  const me = await getMe();
  if (!me?.permissions.includes('audit.view')) notFound();
  const rows = await api<Entry[]>('/audit');
  return (
    <>
      <div className="page-head"><h1>Audit log</h1></div>
      <p className="secondary">The latest 200 entries. Names marked “unverified” were typed into old requests before sign-in existed; they were never checked.</p>
      <Card>
        <div className="table-wrap"><table>
          <thead><tr><th>When</th><th>Who</th><th>What</th><th>About</th></tr></thead>
          <tbody>{rows.map((e) => (
            <tr key={e.id}>
              <td className="small">{fmtInZone(e.at)}</td>
              <td>{e.actor_name ?? e.actor}{e.actor_unverified && <span className="unverified">unverified</span>}</td>
              <td>{actionLabel(e.action, e.data)}</td>
              <td className="small muted mono">{e.entity}{e.entity_id ? ` ${e.entity_id.slice(0, 8)}` : ''}</td>
            </tr>
          ))}</tbody>
        </table></div>
      </Card>
    </>
  );
}
