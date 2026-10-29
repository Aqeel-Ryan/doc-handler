import { notFound } from 'next/navigation';
import { api, me as getMe } from '@/lib/api';
import { fmtInZone } from '@/lib/format';
import { InviteForm, RevokeInvite, ServiceLogins, UserRow, type TeamData } from '@/components/features/team/Team';
import { Card } from '@/components/ui';

const GRANT_WORD: Record<string, string> = { yes: 'Yes', no: '—', customer_on_shipment: 'Own customers', templates_only: 'Templates', add_on_shipment: 'Add only' };
const PERM_WORD: Record<string, string> = {
  'shipment.view': 'See shipments', 'shipment.create': 'Add shipments and documents', 'document.upload': 'Upload documents', 'finding.resolve': 'Close problems',
  'message.draft': 'Write messages', 'message.approve_send': 'Approve and send messages', 'data.export': 'Export data', 'audit.view': 'See the audit log',
  'settings.templates_rules': 'Change templates and rules', 'assignment.manage': 'Add or remove people on a shipment', 'team.manage': 'Manage the team', 'records.purge': 'Delete old records',
};

/** Team and roles (Owner only). */
export default async function TeamPage() {
  const me = await getMe();
  if (!me?.permissions.includes('team.manage')) notFound();
  const t = await api<TeamData>('/team');
  return (
    <>
      <div className="page-head"><h1>Team and roles</h1></div>
      <div className="stack">
        <Card className="card-pad">
          <h2 className="card-title" style={{ marginBlockEnd: 12 }}>Invite someone</h2>
          <InviteForm roles={t.roles} />
          {t.invites.length > 0 && (
            <>
              <h3 style={{ marginBlock: '20px 8px', fontSize: 17 }}>Invites not used yet</h3>
              <ul className="people-list">
                {t.invites.map((i) => (
                  <li key={i.id}><span>{i.email} · {t.roles.find((r) => r.role === i.role)?.label} · expires {fmtInZone(i.expires_at)}</span><RevokeInvite id={i.id} /></li>
                ))}
              </ul>
            </>
          )}
        </Card>
        <Card>
          <div className="card-pad" style={{ paddingBlockEnd: 0 }}><h2 className="card-title">People</h2>
            <p className="secondary">Customers are never users. The last Owner cannot be removed or changed.</p></div>
          <div className="table-wrap"><table>
            <thead><tr><th>Person</th><th>Role</th><th>Shipments</th><th>Status</th><th><span className="visually-hidden">Actions</span></th></tr></thead>
            <tbody>{t.users.map((u) => <UserRow key={u.id} u={u} roles={t.roles} isSelf={u.id === me.user?.id} />)}</tbody>
          </table></div>
        </Card>
        <Card className="card-pad">
          <h2 className="card-title">Service logins</h2>
          <p className="secondary">For other systems that upload documents. They show in the audit log as &ldquo;service: name&rdquo;. They can never send messages, manage people or delete records.</p>
          <ServiceLogins services={t.services} grantable={t.service_permissions} />
        </Card>
        <Card>
          <div className="card-pad" style={{ paddingBlockEnd: 0 }}><h2 className="card-title">What each role can do</h2></div>
          <div className="table-wrap role-grid"><table>
            <thead><tr><th>Permission</th>{t.roles.map((r) => <th key={r.role}>{r.label}</th>)}</tr></thead>
            <tbody>{t.matrix.map((m) => (
              <tr key={m.permission}><td>{PERM_WORD[m.permission] ?? m.permission}</td>{t.roles.map((r) => <td key={r.role}>{GRANT_WORD[m.grants[r.role] ?? 'no']}</td>)}</tr>
            ))}</tbody>
          </table></div>
          <p className="small muted card-pad" style={{ margin: 0 }}>Sales managers see only the shipments they are on; everyone else sees every shipment. The Owner can change this per person above.</p>
        </Card>
      </div>
    </>
  );
}
