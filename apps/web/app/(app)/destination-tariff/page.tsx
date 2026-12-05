import { api } from '@/lib/api';
import { guard } from '@/lib/guard';
import { PageHead } from '@/components/ui';
import { T } from '@/components/T';
import { TariffView } from '@/components/features/tariff/TariffView';
import type { TariffRow } from '@/lib/tariff';

/** The destination tariff: the company's own charges at the destination. Coordinators read; the Owner changes (the API decides, the page only hides the controls). */
export default async function Page() {
  await guard('ownerOrWorks');
  const data = await api<{ items: TariffRow[]; canEdit: boolean }>('/tariff');
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div className="page" data-testid="tariff-page">
      <PageHead title={<T>Destination tariff</T>} lead={<T>The company’s own charges at the destination port, airport or city, used when a partner does not price them.</T>} />
      <TariffView rows={data.items} canEdit={data.canEdit} today={today} />
    </div>
  );
}
