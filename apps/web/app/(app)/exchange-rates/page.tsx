import { api } from '@/lib/api';
import { guard } from '@/lib/guard';
import { PageHead } from '@/components/ui';
import { T } from '@/components/T';
import { ExchangeRates } from '@/components/features/fx/ExchangeRates';
import type { FxData } from '@/lib/fx';

/** The company's own exchange rates. Coordinators read and enter them (the API decides, the page only hides the form). */
export default async function Page() {
  await guard('works');
  const data = await api<FxData>('/fx');
  return (
    <div className="page" data-testid="fx-page">
      <PageHead title={<T>Exchange rates</T>} lead={<T>The rates Spot uses to put prices in different currencies side by side.</T>} />
      <ExchangeRates data={data} />
    </div>
  );
}
