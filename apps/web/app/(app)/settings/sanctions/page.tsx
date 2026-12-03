import Link from 'next/link';
import { api } from '@/lib/api';
import type { SanctionsListsData } from '@/components/features/sanctions/sanctions';
import { SanctionsSettings } from '@/components/features/sanctions/SanctionsSettings';
import { PageHead } from '@/components/ui';
import { T } from '@/components/T';

export default async function SanctionsSettingsPage() {
  const data = await api<SanctionsListsData>('/sanctions/lists');
  return (
    <div className="page narrow">
      <PageHead title={<T>Sanctions lists</T>} lead={<T>Your own lists, loaded by hand, and how old they are. Only the Owner loads them.</T>} />
      <SanctionsSettings data={data} />
      <p><Link href="/settings" className="task-link"><T>Back to settings</T></Link></p>
    </div>
  );
}
