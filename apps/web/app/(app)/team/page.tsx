import { notFound } from 'next/navigation';
import { api, me as getMe } from '@/lib/api';
import { fmtInZone } from '@/lib/format';
import { Coordinators, type CoordinatorData } from '@/components/features/team/Coordinators';
import { InviteForm, RevokeInvite, ServiceLogins, UserRow, type TeamData } from '@/components/features/team/Team';
import { Card } from '@/components/ui';
import Link from 'next/link';
import { BulkInvite } from '@/components/features/setup/BulkInvite';
import { T, TD } from '@/components/T';

const GRANT_WORD: Record<string, string> = { yes: 'Yes', no: '—', customer_on_shipment: 'Own customers', templates_only: 'Templates', add_on_shipment: 'Add only' };
const PERM_WORD: Record<string, string> = {
  'shipment.view': 'See shipments', 'shipment.create': 'Add shipments and documents', 'document.upload': 'Upload documents', 'finding.resolve': 'Close problems',
  'message.draft': 'Write messages', 'message.approve_send': 'Approve and send messages', 'data.export': 'Export data', 'audit.view': 'See the audit log',
  'settings.templates_rules': 'Change templates and rules', 'assignment.manage': 'Add or remove people on a shipment', 'team.manage': 'Manage the team', 'records.purge': 'Delete old records',
  'job.view': 'See jobs in their department', 'job.create': 'Start a job', 'job.work': 'Work a job', 'job.handoff': 'Hand a job to the next department', 'partner.manage': 'Manage freight partners',
};

/** Team and roles (Owner only). */
export default async function TeamPage() {
  const me = await getMe();
  if (!me?.permissions.includes('team.manage')) notFound();
  const t = await api<TeamData>('/team');
  const co = await api<{ assignments: Array<{ coordinator_id: string; sales_manager_id: string }>; coordinator_sees_margins: boolean }>('/team/coordinators');
  const active = t.users.filter((u) => u.status === 'active');
  const coData: CoordinatorData = {
    coordinators: active.filter((u) => u.role === 'sales_coordinator').map((u) => ({ id: u.id, display_name: u.display_name })),
    managers: active.filter((u) => u.role === 'sales_manager').map((u) => ({ id: u.id, display_name: u.display_name })),
    assignments: co.assignments, coordinator_sees_margins: co.coordinator_sees_margins,
  };
  return (
    <>
      <div className="page-head"><h1><T>Team and roles</T></h1></div>
      <div className="stack">
        <Card className="card-pad">
          <h2 className="card-title" style={{ marginBlockEnd: 12 }}><T>Invite someone</T></h2>
          <InviteForm roles={t.roles} departments={t.company_departments} functions={t.departments} />
          {t.invites.length > 0 && (
            <>
              <h3 style={{ marginBlock: '20px 8px', fontSize: 17 }}><T>Invites not used yet</T></h3>
              <ul className="people-list">
                {t.invites.map((i) => (
                  <li key={i.id}><span>{i.email} · <TD>{t.roles.find((r) => r.role === i.role)?.label ?? ''}</TD>{i.department_name ? ` · ${i.department_name}` : ''} <T>· expires</T> {fmtInZone(i.expires_at)}</span><RevokeInvite id={i.id} /></li>
                ))}
              </ul>
            </>
          )}
        </Card>
        <Card className="card-pad">
          <h2 className="card-title" style={{ marginBlockEnd: 12 }}><T>Add many people at once</T></h2>
          <BulkInvite departments={t.company_departments} />
          <p className="small muted" style={{ marginBlockEnd: 0 }}><T>Departments are set up in</T> <Link href="/settings/departments" className="task-link"><T>Settings &gt; Departments</T></Link>.</p>
        </Card>
        <Card>
          <div className="card-pad" style={{ paddingBlockEnd: 0 }}><h2 className="card-title"><T>People</T></h2>
            <p className="secondary"><T>Customers are never users. The last Owner cannot be removed or changed.</T></p></div>
          <div className="table-wrap"><table>
            <thead><tr><th><T>Person</T></th><th><T>Role</T></th><th><T>Department</T></th><th><T>Shipments</T></th><th><T>Status</T></th><th><span className="visually-hidden"><T>Actions</T></span></th></tr></thead>
            <tbody>{t.users.map((u) => <UserRow key={u.id} u={u} roles={t.roles} departments={t.company_departments} isSelf={u.id === me.user?.id} />)}</tbody>
          </table></div>
        </Card>
        <Card className="card-pad">
          <h2 className="card-title" style={{ marginBlockEnd: 12 }}><T>Sales coordinators</T></h2>
          <Coordinators d={coData} />
        </Card>
        <Card className="card-pad">
          <h2 className="card-title"><T>Service logins</T></h2>
          <p className="secondary"><T>For other systems that upload documents. They show in the audit log as &ldquo;service: name&rdquo;. They can never send messages, manage people or delete records.</T></p>
          <ServiceLogins services={t.services} grantable={t.service_permissions} />
        </Card>
        <Card>
          <div className="card-pad" style={{ paddingBlockEnd: 0 }}><h2 className="card-title"><T>What each role can do</T></h2></div>
          <div className="table-wrap role-grid"><table>
            <thead><tr><th><T>Permission</T></th>{t.roles.map((r) => <th key={r.role}>{r.label}</th>)}</tr></thead>
            <tbody>{t.matrix.map((m) => (
              <tr key={m.permission}><td>{PERM_WORD[m.permission] ?? m.permission}</td>{t.roles.map((r) => <td key={r.role}>{GRANT_WORD[m.grants[r.role] ?? 'no']}</td>)}</tr>
            ))}</tbody>
          </table></div>
          <p className="small muted card-pad" style={{ margin: 0 }}><T>A team member sees only the jobs in their own department; Owners and Managers see every department. Sales managers see only the shipments they are on; everyone else sees every shipment. The Owner can change this per person above.</T></p>
        </Card>
      </div>
    </>
  );
}
