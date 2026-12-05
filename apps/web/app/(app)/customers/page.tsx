import { api, me as getMe } from '@/lib/api';
import { worksRfqs } from '@/lib/roles';
import { guard } from '@/lib/guard';
import type { Customer } from '@/lib/types';
import { PageHead } from '@/components/ui';
import { CustomersView } from '@/components/features/customers/CustomersView';
import { T } from '@/components/T';

export default async function CustomersPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await guard('ownerOrWorks');   // coordinators work them; the Owner reads them to set standing terms
  const { q = '' } = await searchParams;
  const me = await getMe();
  const list = await api<Customer[]>(`/customers?q=${encodeURIComponent(q)}`);
  return (
    <div className="page">
      <PageHead title={<T>Customers</T>} lead={<T>The companies you quote, and the people to write to at each.</T>} />
      <CustomersView customers={list} q={q} canAdd={worksRfqs(me.user)} />
    </div>
  );
}
