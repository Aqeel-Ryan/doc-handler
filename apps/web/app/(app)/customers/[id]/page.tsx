import Link from 'next/link';
import { api, apiMaybe, me as getMe } from '@/lib/api';
import { worksRfqs } from '@/lib/roles';
import { guard } from '@/lib/guard';
import type { Customer, Team } from '@/lib/types';
import { Latin, PageHead } from '@/components/ui';
import { CustomerView } from '@/components/features/customers/CustomerView';
import { CustomerMargins, type CustomerMarginItem } from '@/components/features/customers/CustomerMargins';
import { T } from '@/components/T';

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  await guard('ownerOrWorks');
  const { id } = await params;
  const customer = await api<Customer>(`/customers/${encodeURIComponent(id)}`);
  const me = await getMe();
  const team = worksRfqs(me.user) ? await apiMaybe<Team>('/team') : null;   // the coordinators an account can be handed to
  const people = (team?.users ?? []).filter((u) => u.status === 'active').map((u) => ({ id: u.id, name: u.displayName }));
  // decision 77: the signed-in coordinator's own remembered margins for this customer (nobody else has this card: the API answers 404 to anyone who does not work RFQs)
  const margins = worksRfqs(me.user) ? await apiMaybe<{ items: CustomerMarginItem[] }>(`/customers/${encodeURIComponent(id)}/margins`) : null;
  return (
    <div className="page narrow">
      <PageHead title={<Latin>{customer.name}</Latin>} lead={<Link href="/customers" className="task-link"><T>Back to customers</T></Link>} />
      <CustomerView customer={customer} canSetTerms={customer.canSetTerms === true} meId={me.user.id} people={people} />
      {margins && <CustomerMargins customerId={customer.id} items={margins.items} />}
    </div>
  );
}
