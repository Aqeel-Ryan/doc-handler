import { redirect } from 'next/navigation';
import { api, requireDepartmentFor } from '@/lib/api';
import { TrackingStep } from '@/components/features/tracking/TrackingStep';

/** A file that belongs to a job is tracked inside the job (Tracking step); only a file with no job is tracked here. The department check is the same as before. */
export default async function ShipmentTrackingPage({ params }: { params: Promise<{ id: string }> }) {
  await requireDepartmentFor('tracking');
  const { id } = await params;
  const job = await api<{ id: string } | null>(`/shipments/${id}/job`).catch(() => null);
  if (job) redirect(`/jobs/${job.id}?step=tracking`);
  return <TrackingStep id={id} />;
}
