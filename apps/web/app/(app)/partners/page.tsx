import { api, me as getMe } from '@/lib/api';
import type { Partner } from '@/lib/types';
import { PageHead } from '@/components/ui';
import { PartnersView } from '@/components/features/partners/PartnersView';
import { T } from '@/components/T';

/** The companies Spot asks for prices (agents, shipping lines, airlines, hauliers), and the routes each one covers. Anyone can read; the Owner and coordinators change it. */
export default async function PartnersPage() {
  const [, list] = await Promise.all([getMe(), api<{ items: Partner[] }>('/partners')]);
  return (
    <div className="page">
      <PageHead title={<T>Partners</T>} lead={<T>The agents, shipping lines, airlines and hauliers you ask for prices, and the routes each one covers. When an RFQ is ready, Spot suggests the partners whose routes fit.</T>} />
      <PartnersView partners={list.items} />
    </div>
  );
}
