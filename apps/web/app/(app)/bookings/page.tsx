import Link from 'next/link';
import { api, t as getT } from '@/lib/api';
import { BookingActions, type BookingListRow } from '@/components/features/bookings/BookingActions';
import { Card, EmptyState, IconDisc } from '@/components/ui';

type Counts = { to_review: number; waiting_client: number; ready: number };
const TABS = ['to_review', 'waiting_client', 'ready'] as const;

/** Bookings, in the three tabs of the brief: To review, Waiting on client, Ready to book. */
export default async function BookingsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab: raw } = await searchParams;
  const tab = (TABS as readonly string[]).includes(raw ?? '') ? (raw as (typeof TABS)[number]) : 'to_review';
  const [d, counts, rows] = await Promise.all([getT(), api<Counts>('/bookings/counts'), api<BookingListRow[]>(`/bookings?tab=${tab}`)]);
  const label = { to_review: d.bk_to_review, waiting_client: d.bk_waiting, ready: d.bk_ready };
  return (
    <>
      <div className="page-head">
        <h1>{d.bk_title}</h1>
        <p>{d.bk_intro}</p>
        <BookingActions mode="new" label={d.bk_new} />
        <Link className="button" data-testid="clients-link" href="/clients">{d.cl_title}</Link>
      </div>
      <div className="actions" role="tablist" aria-label={d.bk_title} style={{ marginBlockEnd: 16 }}>
        {TABS.map((k) => <Link key={k} role="tab" aria-selected={tab === k} data-testid={`tab-${k}`} className={`button ${tab === k ? 'primary' : ''}`} href={`/bookings?tab=${k}`}>{label[k]} ({counts[k]})</Link>)}
      </div>
      {rows.length === 0 ? <EmptyState title={d.bk_none}>{d.bk_none_hint}</EmptyState> : (
        <ul className="task-list" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {rows.map((b) => (
            <Card as="li" key={b.id} className="waiting-row" data-testid="booking-row" data-booking-id={b.id}>
              <IconDisc tone={b.status === 'ready' ? 'ok' : 'need'} icon="file" />
              <div>
                <b dir="auto">{b.reference} · {b.client_name ?? d.bk_unknown_client}</b>
                <p dir="auto">{[b.origin_port, b.destination_port].filter(Boolean).join(' → ') || '—'} · {b.commodity ?? '—'}{b.missing.length ? ` · ${d.bk_missing}: ${b.missing.map((m) => m.label).join(', ')}` : ''}</p>
              </div>
              <span className="actions"><Link className="button" href={`/bookings/${b.id}`}>{d.bk_open}</Link></span>
            </Card>
          ))}
        </ul>
      )}
    </>
  );
}
