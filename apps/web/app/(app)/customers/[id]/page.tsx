import Link from 'next/link';
import { api, apiMaybe, me as getMe } from '@/lib/api';
import type { Customer, Team } from '@/lib/types';
import { Latin, PageHead } from '@/components/ui';
import { CustomerView } from '@/components/features/customers/CustomerView';
import { T } from '@/components/T';

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const customer = await api<Customer>(`/customers/${encodeURIComponent(id)}`);
  const me = await getMe();
  const owner = me.user.role === 'owner';
  const team = owner ? await apiMaybe<Team>('/team') : null;
  const people = (team?.users ?? []).filter((u) => u.status === 'active').map((u) => ({ id: u.id, name: u.displayName }));
  return (
    <div className="page narrow">
      <PageHead title={<Latin>{customer.name}</Latin>} lead={<Link href="/customers" className="task-link"><T>Back to customers</T></Link>} />
      <CustomerView customer={customer} isOwner={owner} meId={me.user.id} people={people} />
    </div>
  );
}
