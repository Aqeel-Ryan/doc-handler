import { api } from '@/lib/api';
import type { TriageList as TriageData } from '@/lib/types';
import { PageHead } from '@/components/ui';
import { TriageList } from '@/components/features/triage/TriageList';
import { T } from '@/components/T';

export default async function TriagePage() {
  const data = await api<TriageData>('/triage');
  return (
    <div className="page">
      <PageHead title={<T>Mail that needs a person</T>} lead={<T>Mail Spot could not turn into an RFQ by itself, with the reason. Nothing here is dropped.</T>} />
      <TriageList initial={data.items} />
    </div>
  );
}
