import { notFound } from 'next/navigation';
import { getTr, me as getMe } from '@/lib/api';
import { JobForm } from '@/components/features/jobs/JobForm';
import { Card } from '@/components/ui';

/**
 * A new job by hand, from the entry point of a module the company has: Sales' enquiry (a phone call or a walk-in), a customs request, a delivery request, a charge to bill, or a job from
 * documents or a booking. Most jobs arrive by email, from documents or from the company's TMS and appear on their own.
 */
export default async function NewJobPage({ searchParams }: { searchParams: Promise<{ start?: string }> }) {
  const me = await getMe();
  const tr = await getTr();
  if (!me?.permissions.includes('job.create')) notFound();
  const want = (await searchParams).start ?? null;
  const has = (m: string) => me.modules.includes(m);
  const ENTRIES: Record<string, { module: string; endpoint: string; title: string }> = {
    customs: { module: 'customs', endpoint: '/jobs/customs-request', title: tr('New customs request') },
    transport: { module: 'transport', endpoint: '/jobs/delivery-request', title: tr('New delivery request') },
    accounts: { module: 'accounts', endpoint: '/jobs/from-charge', title: tr('New job to bill') },
    ops_docs: { module: 'ops_docs', endpoint: '/jobs/from-documents', title: tr('New job from documents or a booking') },
    sales: { module: 'sales', endpoint: '/jobs', title: tr('New enquiry') },
  };
  const choice = want && ENTRIES[want] && has(ENTRIES[want]!.module) ? ENTRIES[want]! : has('sales') && me.departments.includes('sales') && !want ? ENTRIES.sales! : null;
  if (!choice) notFound();
  return (
    <>
      <div className="page-head"><h1 data-testid="new-job-title">{choice.title}</h1></div>
      <Card className="card-pad"><JobForm endpoint={choice.endpoint} /></Card>
    </>
  );
}
