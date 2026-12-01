import { notFound } from 'next/navigation';
import { api, me as getMe, getTr } from '@/lib/api';
import { SupplierBook, type SupplierRow } from '@/components/features/invoices/SupplierBook';

/** The people saved at each supplier (who a request goes to) and the bank details an Owner or Finance confirmed (what every supplier invoice is compared with). */
export default async function SuppliersPage() {
  const tr = await getTr();
  const me = await getMe();
  if (!me?.user) notFound();
  const rows = await api<SupplierRow[]>('/suppliers');
  const role = String(me.user.role);
  return (
    <>
      <div className="page-head"><h1>{tr('Suppliers')}</h1><p dir="auto">{tr('The people saved at each supplier, and the bank details an Owner or Finance confirmed. An invoice never changes them: different details on an invoice are a critical finding until they are confirmed here, with a reason.')}</p></div>
      <SupplierBook rows={rows} canConfirmBank={role === 'owner' || role === 'finance'} />
    </>
  );
}
