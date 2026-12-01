'use client';
import type { ReactNode } from 'react';
import { uiText } from '@/lib/tr';
import { ListBoard, type BoardActivity, type BoardConfig, type BoardKpi, type BoardRow } from './ListBoard';

export type { BoardRow };
export interface BookingActivity { at: string; summary: string; kind: string; booking_id: string; reference: string }
export interface BoardKpis { with_change: number; in_transit: number; delivered_week: number; changes_week: number }

const day = (iso: unknown) => (typeof iso === 'string' ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '');

const CONFIG: BoardConfig = {
  title: uiText('Bookings'), subtitle: uiText('Booking requests from email, checked by the assistant and booked, then followed until delivery.'), refHeader: uiText('Booking'),
  testid: 'booking-row', idAttr: 'data-booking-id', panelKey: 'marsa.bookings.panel', noRows: uiText('No bookings yet. A booking request in the inbox becomes one here.'),
  stages: [
    { key: 'received', label: uiText('Received') }, { key: 'checked', label: uiText('Checked') }, { key: 'booked', label: uiText('Booked') },
    { key: 'in_transit', label: uiText('In transit') }, { key: 'arrived', label: uiText('Arrived') }, { key: 'delivered', label: uiText('Delivered') },
  ],
  statuses: [
    { key: 'to_check', label: uiText('To check'), icon: 'alert', tone: 'to_check' }, { key: 'waiting', label: uiText('Waiting for customer'), icon: 'clock', tone: 'waiting' },
    { key: 'checked', label: uiText('Checked'), icon: 'check', tone: 'checked' }, { key: 'booked', label: uiText('Booked'), icon: 'calendarCheck', tone: 'booked' },
    { key: 'in_transit', label: uiText('In transit'), icon: 'ship', tone: 'in_transit' }, { key: 'arrived', label: uiText('Arrived'), icon: 'anchor', tone: 'arrived' },
    { key: 'delivered', label: uiText('Delivered'), icon: 'check', tone: 'delivered' },
  ],
  filterStatuses: ['to_check', 'waiting'],
  href: (r) => `/bookings/${r.id}`,
  sub: (r, tr, trd) => {
    const missing = (r.missing as string[] | undefined) ?? [];
    const missingCount = (r.missing_count as number | undefined) ?? 0;
    if (r.status === 'to_check') return missingCount > 0 ? `${missingCount} ${tr('to fill in')}: ${missing.slice(0, 2).join(', ')}` : tr('Needs a look');
    if (r.status === 'waiting') return `${missing[0] ?? tr('Details')} ${tr('asked')} ${day(r.asked_at)}`;
    if (r.status === 'checked') return tr('Nothing missing · ready to book');
    if (r.status === 'booked') return r.external_ref ? `${tr('Booked as')} ${String(r.external_ref)}` : tr('Booked');
    return `${trd(CONFIG.statuses.find((s) => s.key === r.status)!.label)} ${day(r.last_at)}`;
  },
};

/** The Bookings screen: the shared list, with the booking stages and the four booking numbers. */
export function BookingsBoard({ rows, activity, kpis, initial, actions }: { rows: BoardRow[]; activity: BookingActivity[]; kpis: BoardKpis; initial: { tab: 'todo' | 'all'; stages: string[]; statuses: string[] }; actions: ReactNode }) {
  const cards: BoardKpi[] = [
    { value: kpis.with_change, label: uiText('With a change'), note: uiText('Reported by carriers'), filter: { changed: true } },
    { value: kpis.in_transit, label: uiText('In transit'), note: uiText('according to the latest event'), filter: { stage: 'in_transit' } },
    { value: kpis.delivered_week, label: uiText('Delivered'), note: uiText('this week'), filter: { stage: 'delivered' } },
    { value: kpis.changes_week, label: uiText('Changes'), note: uiText('from carriers this week') },
  ];
  const feed: BoardActivity[] = activity.map((a) => ({ at: a.at, summary: a.summary, href: `/bookings/${a.booking_id}` }));
  return <ListBoard config={CONFIG} rows={rows} activity={feed} kpis={cards} initial={initial} actions={actions} />;
}
