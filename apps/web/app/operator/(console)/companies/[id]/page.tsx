import { notFound } from 'next/navigation';
import { operatorApi } from '@/lib/api';
import { fmtDay, fmtInZone } from '@/lib/format';
import { BackLink } from '@/components/layout/BackLink';
import { VerticalTabs } from '@/components/features/operator/VerticalTabs';
import { ReasonAction } from '@/components/features/operator/OperatorParts';
import { Card, StatusPill } from '@/components/ui';
import { CompanyBilling, type Invoice, type Usage } from '@/components/features/operator/OperatorBilling';

interface Detail {
  company: { tenant_id: string; name: string | null; status: 'active' | 'suspended' | 'closed' | 'purged'; status_reason: string | null; status_by: string | null; status_at: string | null; purge_after: string | null; purged_at: string | null; created_at: string };
  users: Array<{ id: string; email: string; display_name: string; role: string; status: string; deactivated_reason: string | null; department: string | null }>;
  trail: Array<{ at: string; actor: string; action: string; data: Record<string, unknown> }>;
  retention_days: number;
}
const WHY: Record<string, string> = { left: 'left on their own', owner: 'deactivated by an Owner', operator: 'deactivated by the operator', company_closed: 'company closed' };

export default async function OperatorCompany({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let d: Detail;
  try { d = await operatorApi<Detail>(`/companies/${id}`); } catch (e) { if ((e as { status?: number }).status === 404) notFound(); throw e; }
  const c = d.company;
  const billing = c.status === 'purged' ? null : await Promise.all([operatorApi<Usage>(`/companies/${id}/usage`), operatorApi<Array<{ code: string; name: string; active: boolean }>>('/plans'), operatorApi<Invoice[]>(`/companies/${id}/invoices`)]);
  const base = `/operator/companies/${id}`;
  return (
    <>
      <BackLink href="/operator">Companies</BackLink>
      <div className="page-head"><h1>{c.name}</h1><StatusPill tone={c.status === 'active' ? 'ok' : c.status === 'suspended' ? 'need' : 'neutral'}>{c.status}</StatusPill></div>
      <VerticalTabs tabs={[
        { key: 'company', label: 'Company', content: (
        <Card className="card-pad">
          <h2 className="card-title">Company</h2>
          <dl className="confirm-grid" style={{ marginBlockStart: 12 }}>
            <dt>Registered</dt><dd>{fmtDay(c.created_at)}</dd>
            {c.status_reason && <><dt>Reason</dt><dd>{c.status_reason}{c.status_by ? ` (${c.status_by})` : ''}</dd></>}
            {c.status === 'closed' && c.purge_after && <><dt>Data deleted</dt><dd>after {fmtDay(c.purge_after)}, by <code>pnpm companies:purge</code></dd></>}
            {c.purged_at && <><dt>Data deleted</dt><dd>{fmtDay(c.purged_at)}</dd></>}
          </dl>
          <div className="actions" style={{ marginBlockStart: 16 }}>
            {c.status === 'active' && <ReasonAction label="Suspend" path={`${base}/suspend`} help="Everyone is signed out and nobody can sign in until you reopen it. Nothing is deleted." />}
            {c.status === 'active' && <ReasonAction label="Close" danger path={`${base}/close`} help={`Deactivates every account. The data is kept ${d.retention_days} days, then can be deleted.`} />}
            {(c.status === 'suspended' || c.status === 'closed') && <ReasonAction label="Reopen" path={`${base}/reopen`} help="Restores access. People the closure deactivated come back; people who left stay left." />}
          </div>
        </Card>) },
        ...(billing ? [{ key: 'plan', label: 'Plan & usage', content: <Card className="card-pad"><h2 className="card-title">Plan, usage and invoices</h2><CompanyBilling id={id} usage={billing[0]} plans={billing[1]} invoices={billing[2]} /></Card> }] : []),
        ...(c.status !== 'purged' ? [{ key: 'people', label: 'People', content: (
          <Card>
            <div className="card-pad" style={{ paddingBlockEnd: 0 }}><h2 className="card-title">People</h2></div>
            <div className="table-wrap"><table>
              <thead><tr><th>Person</th><th>Role</th><th>Department</th><th>Status</th><th><span className="visually-hidden">Actions</span></th></tr></thead>
              <tbody>{d.users.map((u) => (
                <tr key={u.id}>
                  <td><b>{u.display_name}</b><div className="small muted">{u.email}</div></td>
                  <td>{u.role}</td>
                  <td className="small">{u.department ?? '—'}</td>
                  <td>{u.status === 'active' ? <StatusPill tone="ok">Active</StatusPill> : <><StatusPill tone="neutral" icon="pause">Deactivated</StatusPill><div className="small muted">{u.deactivated_reason ? WHY[u.deactivated_reason] : ''}</div></>}</td>
                  <td style={{ textAlign: 'end' }}>
                    {c.status === 'active' && (u.status === 'active'
                      ? <ReasonAction label="Deactivate" danger small path={`${base}/users/${u.id}/deactivate`} help={u.role === 'owner' ? 'This person is an Owner. They are signed out at once, even if they are the last Owner.' : 'They are signed out at once.'} />
                      : u.deactivated_reason !== 'company_closed' && <ReasonAction label="Reactivate" small path={`${base}/users/${u.id}/reactivate`} help="They can sign in again." />)}
                  </td>
                </tr>
              ))}</tbody>
            </table></div>
          </Card>) }] : []),
        { key: 'trail', label: 'What operators did here', content: (
        <Card>
          <div className="card-pad" style={{ paddingBlockEnd: 0 }}><h2 className="card-title">What operators did here</h2></div>
          {d.trail.length === 0 ? <p className="secondary card-pad" style={{ margin: 0 }}>Nothing yet.</p> : (
            <div className="table-wrap"><table>
              <thead><tr><th>When</th><th>Who</th><th>What</th><th>Why</th></tr></thead>
              <tbody>{d.trail.map((t, i) => <tr key={i}><td className="small nowrap">{fmtInZone(t.at)}</td><td className="small">{t.actor}</td><td>{t.action}</td><td className="small">{String(t.data.reason ?? '')}</td></tr>)}</tbody>
            </table></div>
          )}
        </Card>) },
      ]} />
    </>
  );
}
