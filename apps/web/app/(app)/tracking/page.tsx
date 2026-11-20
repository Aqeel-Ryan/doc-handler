import { requireDepartmentFor } from '@/lib/api';
import Link from 'next/link';
import { t as getT } from '@/lib/api';
import { LiveTracking } from '@/components/features/tracking/LiveTracking';

/** Tracking (prototype): type a vessel's MMSI and watch its live AIS position and the raw messages aisstream.io sends. */
export default async function TrackingPage() {
  await requireDepartmentFor('tracking');
  const d = await getT();
  return (
    <>
      <div className="page-head"><h1>{d.tr_title}</h1></div>
      <div className="actions" style={{ marginBlockEnd: 16 }}><Link className="button" data-testid="events-link" href="/tracking/events">{d.tr_events_link}</Link></div>
      <LiveTracking />
    </>
  );
}
