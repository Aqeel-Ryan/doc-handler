import { notFound } from 'next/navigation';
import { api, me as getMe } from '@/lib/api';
import { worksRfqs } from '@/lib/roles';
import type { IgnoredList as IgnoredData } from '@/lib/types';
import { PageHead } from '@/components/ui';
import { IgnoredList } from '@/components/features/triage/IgnoredList';
import { T } from '@/components/T';

export default async function IgnoredPage() {
  if (!worksRfqs((await getMe()).user)) notFound();
  const data = await api<IgnoredData>('/triage/ignored');
  return (
    <div className="page">
      <PageHead title={<T>Mail not read as RFQs</T>} lead={<T>These were not turned into RFQs: automatic mail, invoices, and mail with no shipping words. Nothing is deleted. Rows leave this list 14 days after Spot took the mail in. They are yours alone, unless they came to the common mailbox.</T>} />
      <IgnoredList initial={data.items} />
    </div>
  );
}
