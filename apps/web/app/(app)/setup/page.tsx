import { notFound, redirect } from 'next/navigation';
import { api, me as getMe } from '@/lib/api';
import { SetupWizard } from '@/components/features/setup/SetupWizard';
import type { DepartmentsData } from '@/components/features/setup/DepartmentEditor';

/** First-run setup for a new company's Owner. Once departments are confirmed this page sends the Owner on; changes live in Settings. */
export default async function SetupPage() {
  const me = await getMe();
  if (!me?.permissions.includes('team.manage')) notFound();
  if (me.setup && !me.setup.needs_setup) redirect('/settings/departments');
  const data = await api<DepartmentsData>('/company/departments');
  return <SetupWizard data={data} company={me.tenant.name} />;
}
