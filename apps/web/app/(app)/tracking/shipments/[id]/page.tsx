import { notFound } from 'next/navigation';
import { api, me as getMe, requireDepartmentFor, t as getT } from '@/lib/api';
import { VoyagePanel, type Voyage } from '@/components/features/shipment/VoyagePanel';
import { ShipmentTracking, type Milestone, type Pre } from '@/components/features/tracking/ShipmentTracking';

export default async function ShipmentTrackingPage({ params }: { params: Promise<{ id: string }> }) {
  await requireDepartmentFor('tracking');
  const { id } = await params;
  const [d, me] = await Promise.all([getT(), getMe()]);
  let data;
  try { data = await Promise.all([api<Milestone[]>(`/shipments/${id}/milestones`), api<{ rows: Pre[]; history: Array<{ what: string; version: number }> }>(`/shipments/${id}/prenotifications`), api<{ shipment: { reference: string } }>(`/shipments/${id}`)]); }
  catch (e) { if ((e as { status?: number }).status === 404) notFound(); throw e; }
  const voyage = await api<Voyage>(`/shipments/${id}/voyage`).catch(() => null);
  const labels = Object.fromEntries(Object.entries(d).filter(([k]) => /^(tr|tm)_/.test(k))) as Record<string, string>;
  return <ShipmentTracking id={id} reference={data[2].shipment.reference} t={labels} milestones={data[0]} pre={data[1]} canWork={!!me?.permissions.includes('finding.resolve')} canExport={!!me?.permissions.includes('booking.push')} voyageSlot={voyage?.enabled ? <VoyagePanel shipmentId={id} voyage={voyage} canEdit={!!me?.permissions.includes('document.upload')} /> : null} />;
}
