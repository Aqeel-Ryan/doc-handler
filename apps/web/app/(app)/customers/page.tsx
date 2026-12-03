import { api } from '@/lib/api';
import type { Customer } from '@/lib/types';
import { PageHead } from '@/components/ui';
import { CustomersView } from '@/components/features/customers/CustomersView';
import { T } from '@/components/T';

export default async function CustomersPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q = '' } = await searchParams;
  const list = await api<Customer[]>(`/customers?q=${encodeURIComponent(q)}`);
  return (
    <div className="page">
      <PageHead title={<T>Customers</T>} lead={<T>The companies you quote, and the people to write to at each.</T>} />
      <CustomersView customers={list} q={q} />
    </div>
  );
}
