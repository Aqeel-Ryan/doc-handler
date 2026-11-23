import { requireDepartmentFor } from '@/lib/api';
import Link from 'next/link';
import { t as getT } from '@/lib/api';
import { LiveTracking } from '@/components/features/tracking/LiveTracking';
import { TrackSearch } from '@/components/features/tracking/TrackSearch';
import { T } from '@/components/T';

/** Tracking (prototype): type a vessel's MMSI and watch its live AIS position and the raw messages aisstream.io sends. */
export default async function TrackingPage({ searchParams }: { searchParams: Promise<{ bad?: string }> }) {
  const { bad } = await searchParams;
  await requireDepartmentFor('tracking');
  const d = await getT();
  return (
    <>
      <div className="page-head"><h1>{d.tr_title}</h1></div>
      <TrackSearch bad={bad === '1'} />
      <div className="actions" style={{ marginBlockEnd: 16 }}><Link className="button" data-testid="events-link" href="/tracking/events">{d.tr_events_link}</Link></div>
      <h2 className="card-title" style={{ marginBlockStart: 24 }}><T>Vessel position (live)</T></h2>
      <LiveTracking />
    </>
  );
}
