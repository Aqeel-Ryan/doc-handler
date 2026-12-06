import { api, apiMaybe } from '@/lib/api';
import { guard } from '@/lib/guard';
import { PageHead } from '@/components/ui';
import { T } from '@/components/T';
import { MarginRules, type Rule } from '@/components/features/compare/MarginRules';
import type { MarkupNumbers } from '@/components/features/compare/MarkupNote';

/** Margin rules: what is suggested to add to a partner's price. Coordinators read; the Owner changes (the API decides, the page only hides the controls). */
export default async function Page() {
  await guard('ownerOrWorks');
  const [data, customers] = await Promise.all([
    api<{ items: Rule[]; defaultPct: number | null; defaultExample: MarkupNumbers | null; exampleCost: number; minimumPct: Record<string, number | null>; canEdit: boolean }>('/margin-rules'),
    apiMaybe<Array<{ id: string; name: string }>>('/customers'),
  ]);
  return (
    <div className="page" data-testid="margin-rules-page">
      <PageHead title={<T>Markup rules</T>} lead={<T>How much is suggested on top of the cost (a markup on cost), by mode, route or customer.</T>} />
      <MarginRules rules={data.items} defaultPct={data.defaultPct} defaultExample={data.defaultExample} exampleCost={data.exampleCost} minimum={data.minimumPct} canEdit={data.canEdit} customers={(customers ?? []).map((c) => ({ id: c.id, name: c.name }))} />
    </div>
  );
}
