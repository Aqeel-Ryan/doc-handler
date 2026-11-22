import { notFound } from 'next/navigation';
import { me as getMe } from '@/lib/api';
import { JobForm } from '@/components/features/jobs/JobForm';
import { Card } from '@/components/ui';
import { T } from '@/components/T';

/** A new enquiry by hand. Most arrive by email and appear on their own; this is for a phone call or a walk-in. */
export default async function NewJobPage() {
  const me = await getMe();
  if (!me?.permissions.includes('job.create') || !me.departments.includes('sales')) notFound();
  return (
    <>
      <div className="page-head"><h1><T>New enquiry</T></h1></div>
      <Card className="card-pad"><JobForm /></Card>
    </>
  );
}
