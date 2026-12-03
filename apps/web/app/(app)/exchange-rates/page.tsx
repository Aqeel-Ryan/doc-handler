import { api } from '@/lib/api';
import { PageHead } from '@/components/ui';
import { T } from '@/components/T';
import { ExchangeRates } from '@/components/features/fx/ExchangeRates';
import type { FxData } from '@/lib/fx';

/** The company's own exchange rates. Everyone who works RFQs reads them; the Owner and coordinators enter them (the API decides, the page only hides the form). */
export default async function Page() {
  const data = await api<FxData>('/fx');
  return (
    <div className="page" data-testid="fx-page">
      <PageHead title={<T>Exchange rates</T>} lead={<T>The rates Spot uses to put prices in different currencies side by side.</T>} />
      <ExchangeRates data={data} />
    </div>
  );
}
