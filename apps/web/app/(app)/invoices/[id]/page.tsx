import { notFound } from 'next/navigation';
import { api, me as getMe, t as getT } from '@/lib/api';
import { InvoiceDetail, type BankDetails, type Inv, type InvFinding, type InvRequest } from '@/components/features/invoices/InvoiceDetail';

type Full = Inv & { findings?: InvFinding[]; supplier_request?: InvRequest | null; bank?: BankDetails | null; supplier_bank?: (BankDetails & { confirmed_by?: string; confirm_reason?: string | null }) | null };

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let inv: Full;
  try { inv = await api<Full>(`/invoices/purchase/${id}`); } catch (e) { if ((e as { status?: number }).status === 404) notFound(); throw e; }
  const [d, me] = await Promise.all([getT(), getMe()]);
  const t = Object.fromEntries(Object.entries(d).filter(([k]) => /^iv_/.test(k))) as Record<string, string>;
  const role = String(me?.user?.role ?? '');
  return (<><div className="page-head"><h1>{t.iv_title}</h1></div><InvoiceDetail inv={inv} t={t} findings={inv.findings ?? []} request={inv.supplier_request ?? null} bankOnInvoice={inv.bank ?? null} bankOnFile={inv.supplier_bank ?? null} canConfirmBank={role === 'owner' || role === 'finance'} /></>);
}
