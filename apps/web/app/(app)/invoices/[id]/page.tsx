import { notFound } from 'next/navigation';
import { api, t as getT } from '@/lib/api';
import { InvoiceDetail, type Inv, type InvFinding, type InvRequest } from '@/components/features/invoices/InvoiceDetail';

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let inv: Inv & { findings?: InvFinding[]; supplier_request?: InvRequest | null };
  try { inv = await api<Inv & { findings?: InvFinding[]; supplier_request?: InvRequest | null }>(`/invoices/purchase/${id}`); } catch (e) { if ((e as { status?: number }).status === 404) notFound(); throw e; }
  const d = await getT();
  const t = Object.fromEntries(Object.entries(d).filter(([k]) => /^iv_/.test(k))) as Record<string, string>;
  return (<><div className="page-head"><h1>{t.iv_title}</h1></div><InvoiceDetail inv={inv} t={t} findings={inv.findings ?? []} request={inv.supplier_request ?? null} /></>);
}
