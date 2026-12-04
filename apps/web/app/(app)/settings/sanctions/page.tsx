import Link from 'next/link';
import { api, apiMaybe } from '@/lib/api';
import { OpenMatches, type OpenMatch } from '@/components/features/sanctions/OpenMatches';
import type { SanctionsListsData } from '@/components/features/sanctions/sanctions';
import { SanctionsSettings } from '@/components/features/sanctions/SanctionsSettings';
import { PageHead } from '@/components/ui';
import { T } from '@/components/T';

export default async function SanctionsSettingsPage() {
  const data = await api<SanctionsListsData>('/sanctions/lists');
  const open = await apiMaybe<{ items: OpenMatch[] }>('/sanctions/open-hits');   // only the Owner and the reviewers get it
  return (
    <div className="page narrow">
      <PageHead title={<T>Sanctions lists</T>} lead={<T>Your own lists, loaded by hand, and how old they are. Only the Owner loads them.</T>} />
      {open && <OpenMatches items={open.items} />}
      <SanctionsSettings data={data} />
      <p><Link href="/settings" className="task-link"><T>Back to settings</T></Link></p>
    </div>
  );
}
