import { notFound } from 'next/navigation';
import { api, me as getMe, t as getT } from '@/lib/api';
import { worksTracking } from '@/lib/roles';
import { VoyagePanel, type Voyage } from '@/components/features/shipment/VoyagePanel';
import { ShipmentTracking, type Milestone, type Pre } from '@/components/features/tracking/ShipmentTracking';

/**
 * Where one shipment is: the voyage legs, the milestones and the pre-notifications. Shown on its own at /tracking/shipments/[id] (a file with no job) and INSIDE its job as the Tracking step.
 * Only the departments that work tracking see it (the same rule as the page); anyone else gets nothing here.
 */
export async function TrackingStep({ id }: { id: string }) {
  const [d, me] = await Promise.all([getT(), getMe()]);
  if (!worksTracking(me)) return null;
  let data;
  try { data = await Promise.all([api<Milestone[]>(`/shipments/${id}/milestones`), api<{ rows: Pre[]; history: Array<{ what: string; version: number }> }>(`/shipments/${id}/prenotifications`), api<{ shipment: { reference: string } }>(`/shipments/${id}`)]); }
  catch (e) { if ((e as { status?: number }).status === 404) notFound(); throw e; }
  const voyage = await api<Voyage>(`/shipments/${id}/voyage`).catch(() => null);
  const labels = Object.fromEntries(Object.entries(d).filter(([k]) => /^(tr|tm)_/.test(k))) as Record<string, string>;
  return <ShipmentTracking id={id} reference={data[2].shipment.reference} t={labels} milestones={data[0]} pre={data[1]} canWork={!!me?.permissions.includes('finding.resolve')} canExport={!!me?.permissions.includes('booking.push')} voyageSlot={voyage?.enabled ? <VoyagePanel shipmentId={id} voyage={voyage} canEdit={!!me?.permissions.includes('document.upload')} /> : null} />;
}
