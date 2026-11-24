import type { SalesViewData } from '@/lib/types';
import { uiText } from '@/lib/tr';

/**
 * Where a Sales job really stands, worked out once from what is on the job (what was sent, answered, chosen, quoted, accepted), so the header, the step headings and the list of
 * steps can never disagree. A step is done, current (with what is needed from Sales, or what is being waited for) or not yet. The wording is marked with uiText so it is translated.
 */
export type StepKey = 'partners' | 'compare' | 'customer' | 'booking';
export type Tone = 'need' | 'wait' | 'ok' | 'neutral';
export interface Msg { t: string; v?: Record<string, string | number> }
export interface StepState { key: StepKey; number: number; title: string; status: 'done' | 'current' | 'todo'; tone: Tone; chip: Msg; summary: Msg | null }
export interface Progress { steps: StepState[]; current: StepKey | 'handover'; /** The job has gone on to another department: every step is history. */ left: boolean; now: { label: Msg; tone: Tone } }
const SALES_STAGES = ['enquiry', 'sourcing', 'compare', 'quote', 'awaiting', 'booked'];

const TITLE: Record<StepKey, string> = { partners: uiText('Partner quotes'), compare: uiText('Compare and choose'), customer: uiText('Quote the customer'), booking: uiText('Booking') };
const money = (n: number, c: string) => `${c} ${n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;

export function salesProgress(v: Pick<SalesViewData, 'stage' | 'messages' | 'quotes' | 'selected_id' | 'customer_quote' | 'partners_on_route'> & Partial<Pick<SalesViewData, 'missing' | 'open_questions'>>): Progress {
  const live = (m: { status?: string }) => !['superseded', 'cancelled'].includes(String(m.status));
  const msgs = v.messages as Array<(typeof v.messages)[number] & { status?: string }>;
  const rfq = msgs.filter((m) => m.kind === 'rfq' && live(m));
  const rfqDrafts = rfq.filter((m) => m.status === 'draft' || m.status === 'failed');
  const asked = rfq.filter((m) => m.status === 'sent' || m.status === 'sending').length;
  const replied = rfq.filter((m) => m.replied_at).length;
  const cq = v.customer_quote;
  const cqMsg = msgs.filter((m) => m.kind === 'customer_quote' && live(m)).at(-1);
  const bookingMsg = msgs.filter((m) => m.kind === 'booking_confirmation' && live(m)).at(-1);
  const bookingSent = bookingMsg?.status === 'sent' || v.stage === 'booked';
  const chosen = v.quotes.find((q) => q.id === v.selected_id);
  const accepted = cq?.status === 'accepted';
  const quoteIn = v.quotes.length > 0;
  // Details that decide the partners' price are missing or unclear: the requests wait for the customer's answers.
  const blocked = (v.missing ?? []).some((m) => m.blocking) || (v.open_questions ?? []).length > 0;
  const ask = msgs.filter((m) => m.kind === 'enquiry_clarification' && live(m)).at(-1);

  // Which step is current: the first one not finished.
  const partnersDone = v.stage !== 'enquiry' && v.stage !== 'sourcing';
  const compareDone = !!v.selected_id;
  const customerDone = accepted;
  const current: Progress['current'] = !partnersDone ? 'partners' : !compareDone ? 'compare' : !customerDone ? 'customer' : !bookingSent ? 'booking' : 'handover';
  const order: StepKey[] = ['partners', 'compare', 'customer', 'booking'];
  const done: Record<StepKey, boolean> = { partners: partnersDone, compare: compareDone, customer: customerDone, booking: bookingSent };

  const chip: Record<StepKey, Msg> = {
    partners: done.partners ? { t: uiText('Quotes in') }
      : rfqDrafts.length > 0 ? { t: uiText('Requests ready to send') }
      : rfq.length === 0 && blocked ? (ask?.status === 'sent' ? { t: uiText('Waiting for the customer\'s answers') } : ask ? { t: uiText('Questions ready to send') } : { t: uiText('Details missing') })
      : rfq.length === 0 ? { t: uiText('Not started') }
      : { t: uiText('Waiting for partners ({replied} of {asked} replied)'), v: { replied, asked } },
    compare: done.compare ? { t: uiText('Chosen') } : current === 'compare' ? { t: uiText('Choose a quote') } : { t: uiText('Not yet') },
    customer: done.customer ? { t: uiText('Accepted') }
      : current !== 'customer' ? { t: uiText('Not yet') }
      : !cq ? { t: uiText('Draft the quotation') }
      : cq.status === 'draft' || cqMsg?.status === 'draft' ? { t: uiText('Quotation ready to send') }
      : { t: uiText('Waiting for the customer') },
    booking: done.booking ? { t: uiText('Booking confirmed') } : current === 'booking' ? { t: bookingMsg ? uiText('Send the booking confirmation') : uiText('Prepare the booking confirmation') } : { t: uiText('Not yet') },
  };
  const tone: Record<StepKey, Tone> = {
    partners: done.partners ? 'ok' : rfqDrafts.length > 0 ? 'need' : rfq.length === 0 && blocked ? (ask?.status === 'sent' ? 'wait' : 'need') : rfq.length === 0 ? 'neutral' : 'wait',
    compare: done.compare ? 'ok' : current === 'compare' ? 'need' : 'neutral',
    customer: done.customer ? 'ok' : current !== 'customer' ? 'neutral' : !cq || cq.status === 'draft' || cqMsg?.status === 'draft' ? 'need' : 'wait',
    booking: done.booking ? 'ok' : current === 'booking' ? 'need' : 'neutral',
  };
  const summary: Record<StepKey, Msg | null> = {
    partners: rfq.length === 0 ? (v.partners_on_route.length ? { t: uiText('{n} partners cover this route'), v: { n: v.partners_on_route.length } } : null) : { t: uiText('{asked} requests sent, {replied} replied, {quotes} quotes read'), v: { asked, replied, quotes: v.quotes.length } },
    compare: chosen ? { t: uiText('Chosen: {partner}, {price}'), v: { partner: chosen.partner_name, price: chosen.converted != null ? money(chosen.converted, chosen.quote_currency) : money(chosen.total_amount, chosen.currency) } } : quoteIn ? { t: uiText('{n} quotes to compare'), v: { n: v.quotes.length } } : null,
    customer: cq ? { t: uiText('Quotation v{version}: {price}'), v: { version: cq.version, price: money(cq.sell_amount, cq.currency) } } : null,
    booking: bookingSent ? { t: uiText('The booking confirmation was sent') } : null,
  };
  const steps: StepState[] = order.map((key, i) => ({ key, number: i + 1, title: TITLE[key], status: done[key] ? 'done' : current === key ? 'current' : 'todo', tone: tone[key], chip: chip[key], summary: summary[key] }));

  const now: Progress['now'] = current === 'handover'
    ? { label: { t: uiText('Booking confirmed: hand the job on') }, tone: 'ok' }
    : current === 'customer' && accepted ? { label: chip.booking, tone: 'need' }
    : { label: chip[current], tone: tone[current] };
  return { steps, current, left: !SALES_STAGES.includes(v.stage), now };
}
