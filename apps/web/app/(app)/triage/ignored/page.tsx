import { api } from '@/lib/api';
import type { IgnoredList as IgnoredData } from '@/lib/types';
import { PageHead } from '@/components/ui';
import { IgnoredList } from '@/components/features/triage/IgnoredList';
import { T } from '@/components/T';

export default async function IgnoredPage() {
  const data = await api<IgnoredData>('/triage/ignored');
  return (
    <div className="page">
      <PageHead title={<T>Mail not read as RFQs</T>} lead={<T>These were not turned into RFQs: automatic mail, invoices, and mail with no shipping words. Nothing is deleted. Rows leave this list after 14 days.</T>} />
      <IgnoredList initial={data.items} othersCounts={data.othersCounts} />
    </div>
  );
}
