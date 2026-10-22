import { notFound } from 'next/navigation';
import { me as getMe, t } from '@/lib/api';
import { Guided } from '@/components/features/guided/Guided';

/** Guided first shipment: add the shipment, add the documents, MARSA checks them, read and send. */
export default async function GuidedPage({ searchParams }: { searchParams: Promise<{ step?: string; shipment?: string }> }) {
  const me = await getMe();
  if (!me?.permissions.includes('shipment.create')) notFound();
  const { step, shipment } = await searchParams;
  const d = await t();
  return <Guided d={d} step={Math.min(4, Math.max(1, Number(step) || 1))} shipmentId={shipment ?? null} canSend={me.permissions.includes('message.approve_send')} />;
}
