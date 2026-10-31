import { LiveTracking } from '@/components/features/tracking/LiveTracking';

/** Tracking (prototype): type a vessel's MMSI and watch its live AIS position and the raw messages aisstream.io sends. */
export default function TrackingPage() {
  return (
    <>
      <div className="page-head"><h1>Tracking</h1></div>
      <LiveTracking />
    </>
  );
}
