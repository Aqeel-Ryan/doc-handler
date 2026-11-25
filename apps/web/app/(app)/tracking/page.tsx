import { api, getTr, requireDepartmentFor, t as getT } from '@/lib/api';
import Link from 'next/link';
import type { JobItem } from '@/lib/types';
import { LiveTracking } from '@/components/features/tracking/LiveTracking';
import { TrackSearch } from '@/components/features/tracking/TrackSearch';
import { Card, Details } from '@/components/ui';
import { T } from '@/components/T';

/** Tracking: the shipments that are moving now (each opens its job at the Tracking step). Looking up any container, port events and the live vessel map are one click away under "More tools". */
export default async function TrackingPage({ searchParams }: { searchParams: Promise<{ bad?: string }> }) {
  const { bad } = await searchParams;
  await requireDepartmentFor('tracking');
  const [d, tr] = await Promise.all([getT(), getTr()]);
  const jobs = await api<JobItem[]>('/jobs').catch(() => [] as JobItem[]);
  const moving = jobs.filter((j) => j.status === 'open' && ['operations', 'transport', 'customs'].includes(j.current_department));
  return (
    <>
      <div className="page-head"><h1>{d.tr_title}</h1></div>
      {moving.length === 0 ? <Card className="card-pad"><p className="secondary" style={{ margin: 0 }}><T>No shipment is moving right now.</T></p></Card> : (
        <ul className="task-list" style={{ listStyle: 'none', margin: 0, padding: 0 }} data-testid="moving-list">
          {moving.map((j) => (
            <Card as="li" key={j.id} className="waiting-row">
              <div><b>{j.reference}</b><p dir="auto">{j.customer_name ?? '—'} · {j.origin_port ?? j.origin_country ?? '?'} → {j.destination_port ?? j.destination_country ?? '?'}</p></div>
              <span className="actions"><Link className="button" href={`/jobs/${j.id}?step=tracking`}><T>Open</T></Link></span>
            </Card>
          ))}
        </ul>
      )}
      <div style={{ marginBlockStart: 24 }}>
        <Details label={tr('More tools')}>
          <TrackSearch bad={bad === '1'} />
          <div className="actions" style={{ marginBlockEnd: 16 }}><Link className="button" data-testid="events-link" href="/tracking/events">{d.tr_events_link}</Link></div>
          <h2 className="card-title" style={{ marginBlockStart: 24 }}><T>Vessel position (live)</T></h2>
          <LiveTracking />
        </Details>
      </div>
    </>
  );
}
