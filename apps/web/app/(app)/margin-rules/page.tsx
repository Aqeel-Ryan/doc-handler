import { api, apiMaybe } from '@/lib/api';
import { PageHead } from '@/components/ui';
import { T } from '@/components/T';
import { MarginRules, type Rule } from '@/components/features/compare/MarginRules';

/** Margin rules: what is suggested to add to a partner's price. Coordinators read; the Owner changes (the API decides, the page only hides the controls). */
export default async function Page() {
  const [data, customers] = await Promise.all([
    api<{ items: Rule[]; defaultPct: number; minimumPct: Record<string, number | null>; canEdit: boolean }>('/margin-rules'),
    apiMaybe<Array<{ id: string; name: string }>>('/customers'),
  ]);
  return (
    <div className="page" data-testid="margin-rules-page">
      <PageHead title={<T>Margin rules</T>} lead={<T>How much is suggested on top of a partner’s price, by mode, route or customer.</T>} />
      <MarginRules rules={data.items} defaultPct={data.defaultPct} minimum={data.minimumPct} canEdit={data.canEdit} customers={(customers ?? []).map((c) => ({ id: c.id, name: c.name }))} />
    </div>
  );
}
