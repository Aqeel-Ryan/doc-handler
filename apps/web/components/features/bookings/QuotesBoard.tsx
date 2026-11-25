'use client';
import type { ReactNode } from 'react';
import { uiText } from '@/lib/tr';
import { ListBoard, type BoardActivity, type BoardConfig, type BoardKpi, type BoardRow } from './ListBoard';

export interface QuoteActivity { at: string; summary: string; kind: string; job_id: string; reference: string }
export interface QuoteKpis { to_handle: number; waiting: number; accepted: number; median_hours: number | null }

const CONFIG: BoardConfig = {
  title: uiText('Quotes'), subtitle: uiText('Requests from the mailboxes. New and incomplete on top.'), refHeader: uiText('Request'),
  testid: 'quote-row', idAttr: 'data-job-id', panelKey: 'marsa.quotes.panel', noRows: uiText('No quote requests yet. A rate request in the inbox becomes one here.'),
  stages: [
    { key: 'enquiry', label: uiText('Enquiry') }, { key: 'sourcing', label: uiText('Getting prices') }, { key: 'compare', label: uiText('Compare') },
    { key: 'quote', label: uiText('Quote') }, { key: 'awaiting', label: uiText('Awaiting customer') }, { key: 'booked', label: uiText('Booked') },
  ],
  statuses: [
    { key: 'to_check', label: uiText('To check'), icon: 'alert', tone: 'to_check' }, { key: 'price_known', label: uiText('Price known'), icon: 'check', tone: 'checked' },
    { key: 'sent', label: uiText('Quote sent'), icon: 'clock', tone: 'waiting' }, { key: 'accepted', label: uiText('Accepted'), icon: 'check', tone: 'delivered' },
    { key: 'lost', label: uiText('Lost'), icon: 'ban', tone: 'lost' },
  ],
  filterStatuses: ['to_check', 'price_known', 'sent'],
  allocation: true,
  href: (r) => `/jobs/${r.id}`,
  sub: (r, tr) => {
    const prices = (r.prices as number | undefined) ?? 0;
    const drafts = (r.drafts as number | undefined) ?? 0;
    if (r.status === 'to_check') return r.stage === 'sourcing' ? tr('Getting partner prices') : prices > 0 ? `${prices} ${tr('prices in')}` : tr('Check the details and start sourcing');
    if (r.status === 'price_known') return r.stage === 'quote' || drafts > 0 ? tr('Ready to send') : tr('Compare the prices');
    if (r.status === 'sent') return tr('Waiting for approval');
    if (r.status === 'accepted') return r.in_sales ? tr('Ready to book') : tr('Booking created');
    return tr('Closed without a booking');
  },
};

/** The Quotes screen: the shared list, with the quote stages and the four numbers a sales person watches. */
export function QuotesBoard({ rows, activity, kpis, initial, actions, meId }: { meId?: string; rows: BoardRow[]; activity: QuoteActivity[]; kpis: QuoteKpis; initial: { tab: 'todo' | 'all'; stages: string[]; statuses: string[] }; actions: ReactNode }) {
  const hours = kpis.median_hours == null ? '—' : `${kpis.median_hours < 10 ? kpis.median_hours.toFixed(1) : Math.round(kpis.median_hours)} h`;
  const cards: BoardKpi[] = [
    { value: kpis.to_handle, label: uiText('To handle'), note: uiText('new or incomplete'), filter: { status: 'to_check' } },
    { value: kpis.waiting, label: uiText('Waiting for approval'), note: uiText('quote sent'), filter: { status: 'sent' } },
    { value: kpis.accepted, label: uiText('Accepted'), note: uiText('ready to book'), filter: { status: 'accepted' } },
    { value: hours, label: uiText('To quote'), note: uiText('median this week') },
  ];
  const feed: BoardActivity[] = activity.map((a) => ({ at: a.at, summary: a.summary, href: `/jobs/${a.job_id}` }));
  return <ListBoard config={CONFIG} rows={rows} activity={feed} kpis={cards} initial={initial} actions={actions} meId={meId} />;
}
