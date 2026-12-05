import { api } from '@/lib/api';
import { guard } from '@/lib/guard';
import { PageHead } from '@/components/ui';
import { T } from '@/components/T';
import { RatesView } from '@/components/features/rates/RatesView';
import type { SheetRow } from '@/lib/rates';

/** The company's own rate sheets: upload (checked first), activate, view the lines. Coordinators manage them (the API decides, the page only hides the controls). */
export default async function Page() {
  await guard('works');
  const data = await api<{ items: SheetRow[]; canManage: boolean }>('/rates/sheets');
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div className="page" data-testid="rates-page">
      <PageHead title={<T>Rate sheets</T>} lead={<T>Your own price lists: FCL, LCL, air with weight breaks, full and part truck loads, their charges and the GCC border crossings.</T>} />
      <RatesView sheets={data.items} canManage={data.canManage} today={today} />
    </div>
  );
}
