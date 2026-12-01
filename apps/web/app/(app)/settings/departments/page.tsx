import { notFound } from 'next/navigation';
import { api, me as getMe } from '@/lib/api';
import { DepartmentSettings } from '@/components/features/setup/DepartmentSettings';
import type { DepartmentsData } from '@/components/features/setup/DepartmentEditor';
import { BackLink } from '@/components/layout/BackLink';
import { T } from '@/components/T';

/** The Owner's view of how the company is organised: change which kinds of work share a department, at any time. */
export default async function DepartmentsPage() {
  const me = await getMe();
  if (!me?.permissions.includes('team.manage')) notFound();
  const data = await api<DepartmentsData>('/company/departments');
  return (
    <>
      <BackLink href="/settings"><T>Settings</T></BackLink>
      <div className="page-head"><h1><T>Departments</T></h1></div>
      <DepartmentSettings data={data} />
    </>
  );
}
