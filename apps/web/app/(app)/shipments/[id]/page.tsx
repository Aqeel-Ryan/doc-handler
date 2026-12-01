import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { ShipmentFileView } from '@/components/features/shipment/ShipmentFileView';

/**
 * A shipment file that belongs to a job opens inside the job (its Documents step): this address then redirects there. The job link is only given to someone who may see the job (the API answers
 * null otherwise), so a person who cannot open the job still gets the file exactly as before, under the same permission checks. A file with no job (a plain upload) is shown here.
 */
export default async function ShipmentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { id } = await params;
  const { tab } = await searchParams;
  const job = await api<{ id: string } | null>(`/shipments/${id}/job`).catch(() => null);
  if (job) redirect(`/jobs/${job.id}?step=documents${tab ? `&tab=${encodeURIComponent(tab)}` : ''}`);
  return <ShipmentFileView id={id} tab={tab} />;
}
