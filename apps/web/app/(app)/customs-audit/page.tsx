import { api, me as getMe } from '@/lib/api';
import { CustomsAudit, type AuditData } from '@/components/features/audit/CustomsAudit';
import { T } from '@/components/T';

/** The post-filing audit: findings to resolve (mine, or everyone's for an Owner or Manager), and for them the dashboard, the settings and a customer's audit pack. */
export default async function CustomsAuditPage() {
  const me = await getMe();
  const admin = ['owner', 'manager'].includes(me?.user?.role ?? '');
  const [audits, dashboard, settings] = await Promise.all([
    api<AuditData['audits']>(`/customs/audit${admin ? '?all=1' : ''}`).catch(() => []),
    admin ? api<AuditData['dashboard']>('/customs/audit/dashboard').catch(() => null) : Promise.resolve(null),
    admin ? api<AuditData['settings']>('/customs/audit/settings').catch(() => null) : Promise.resolve(null),
  ]);
  return (
    <>
      <div className="page-head"><h1><T>Audit</T></h1></div>
      <CustomsAudit data={{ audits, dashboard, settings, admin }} />
    </>
  );
}
