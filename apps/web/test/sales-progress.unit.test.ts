import { describe, expect, it } from 'vitest';
import { salesProgress } from '../lib/sales-progress';

type V = Parameters<typeof salesProgress>[0];
const msg = (kind: string, status: string, extra: Record<string, unknown> = {}) => ({ id: `${kind}-${status}-${Math.random()}`, kind, status, replied_at: null, ...extra }) as never;
const quote = (id: string, partner: string, selected = false) => ({ id, partner_name: partner, currency: 'USD', total_amount: 3700, converted: 3700, quote_currency: 'USD', selected }) as never;
const base = (o: Partial<V> & { messages?: unknown[] }): V => ({ stage: 'sourcing', messages: [], quotes: [], selected_id: null, customer_quote: null, partners_on_route: ['A', 'B'], ...o }) as V;
const cq = (status: string) => ({ id: 'c', version: 1, currency: 'USD', cost_amount: 100, margin_pct: 12, sell_amount: 112, valid_until: null, status });

describe('where a Sales job really stands', () => {
  it('before anything is sent: partners are the current step and there is something to do', () => {
    const p = salesProgress(base({ messages: [msg('rfq', 'draft'), msg('rfq', 'draft')] }));
    expect(p.current).toBe('partners');
    expect(p.now).toMatchObject({ tone: 'need', label: { t: 'Requests ready to send' } });
  });
  it('after the requests are sent, Sales is only waiting: not an amber "needs you"', () => {
    const p = salesProgress(base({ messages: [msg('rfq', 'sent', { replied_at: 'x' }), msg('rfq', 'sent')] }));
    expect(p.now).toMatchObject({ tone: 'wait', label: { t: 'Waiting for partners ({replied} of {asked} replied)', v: { replied: 1, asked: 2 } } });
    expect(p.steps[0]!.status).toBe('current');
    expect(p.steps.slice(1).every((s) => s.status === 'todo')).toBe(true);
  });
  it('at compare, choosing a quote is the job; partners is done', () => {
    const p = salesProgress(base({ stage: 'compare', messages: [msg('rfq', 'sent', { replied_at: 'x' })], quotes: [quote('q1', 'Gulf')] }));
    expect(p.current).toBe('compare');
    expect(p.steps.map((s) => s.status)).toEqual(['done', 'current', 'todo', 'todo']);
    expect(p.now.tone).toBe('need');
  });
  it('once a quote is chosen the next thing is the customer quotation, and the choice is named', () => {
    const p = salesProgress(base({ stage: 'compare', quotes: [quote('q1', 'Gulf', true)], selected_id: 'q1' }));
    expect(p.current).toBe('customer');
    expect(p.now.label.t).toBe('Draft the quotation');
    expect(p.steps[1]!.summary).toMatchObject({ v: { partner: 'Gulf', price: 'USD 3,700' } });
  });
  it('a drafted quotation is ready to send; a sent one is waited for', () => {
    const drafted = salesProgress(base({ stage: 'quote', selected_id: 'q1', quotes: [quote('q1', 'Gulf', true)], customer_quote: cq('draft') as never, messages: [msg('customer_quote', 'draft')] }));
    expect(drafted.now).toMatchObject({ tone: 'need', label: { t: 'Quotation ready to send' } });
    const sent = salesProgress(base({ stage: 'awaiting', selected_id: 'q1', quotes: [quote('q1', 'Gulf', true)], customer_quote: cq('sent') as never, messages: [msg('customer_quote', 'sent')] }));
    expect(sent.now).toMatchObject({ tone: 'wait', label: { t: 'Waiting for the customer' } });
  });
  it('when the customer has accepted, the job is NOT "awaiting the customer": the booking confirmation is what is needed', () => {
    const p = salesProgress(base({ stage: 'awaiting', selected_id: 'q1', quotes: [quote('q1', 'Gulf', true)], customer_quote: cq('accepted') as never, messages: [msg('customer_quote', 'sent'), msg('booking_confirmation', 'draft')] }));
    expect(p.current).toBe('booking');
    expect(p.now).toMatchObject({ tone: 'need', label: { t: 'Send the booking confirmation' } });
    expect(p.steps.map((s) => s.status)).toEqual(['done', 'done', 'done', 'current']);
  });
  it('after the booking confirmation is sent everything is done and the job is ready to hand on', () => {
    const p = salesProgress(base({ stage: 'booked', selected_id: 'q1', quotes: [quote('q1', 'Gulf', true)], customer_quote: cq('accepted') as never, messages: [msg('booking_confirmation', 'sent')] }));
    expect(p.current).toBe('handover');
    expect(p.steps.every((s) => s.status === 'done')).toBe(true);
    expect(p.now).toMatchObject({ tone: 'ok', label: { t: 'Booking confirmed: hand the job on' } });
  });
  it('a superseded request does not count as one we are waiting on', () => {
    const p = salesProgress(base({ messages: [msg('rfq', 'superseded'), msg('rfq', 'sent', { replied_at: 'x' })] }));
    expect(p.now.label.v).toEqual({ replied: 1, asked: 1 });
  });
});

describe('a job that has gone on to another department', () => {
  it('is history: every step is done and none is open', () => {
    const p = salesProgress(base({ stage: 'file_opened', selected_id: 'q1', quotes: [quote('q1', 'Gulf', true)], customer_quote: cq('accepted') as never, messages: [msg('booking_confirmation', 'sent')] }));
    expect(p.left).toBe(true);
    expect(p.steps.every((s) => s.status === 'done')).toBe(true);
  });
});

describe('an enquiry with details missing (the requests wait for the customer)', () => {
  const blocked = (messages: unknown[]) => salesProgress(base({ stage: 'enquiry', messages, missing: [{ field: 'origin_port', label: 'Port of loading', question: 'q', blocking: true }] } as never));
  it('says so instead of "not started": questions to send, then waiting for the answers', () => {
    expect(blocked([]).now).toMatchObject({ tone: 'need', label: { t: 'Details missing' } });
    expect(blocked([msg('enquiry_clarification', 'draft')]).now).toMatchObject({ tone: 'need', label: { t: 'Questions ready to send' } });
    expect(blocked([msg('enquiry_clarification', 'sent')]).now).toMatchObject({ tone: 'wait', label: { t: "Waiting for the customer's answers" } });
  });
});

describe('tariff codes are written with their dots', () => {
  it('12 digits become 6908.90.00.0000; anything else is left alone', async () => {
    const { formatHs } = await import('../lib/words');
    expect(formatHs('690890000000')).toBe('6908.90.00.0000');
    expect(formatHs('6908.90.00.0000')).toBe('6908.90.00.0000');
    expect(formatHs('6908')).toBe('6908');
    expect(formatHs(null)).toBe('');
  });
});

describe('a time typed into a datetime-local box is read in the zone the screens show', () => {
  it('10:00 in Qatar (UTC+3) is 07:00 UTC, and is shown back as 10:00', async () => {
    const { localToIso, fmtInZone } = await import('../lib/format');
    expect(localToIso('2026-11-20T10:00')).toBe('2026-11-20T07:00:00.000Z');
    expect(fmtInZone(localToIso('2026-11-20T10:00'))).toBe('20 Nov 2026, 10:00');
    // A zone with summer time: London in July is UTC+1, in January UTC+0.
    expect(localToIso('2026-07-01T10:00', 'Europe/London')).toBe('2026-07-01T09:00:00.000Z');
    expect(localToIso('2026-01-15T10:00', 'Europe/London')).toBe('2026-01-15T10:00:00.000Z');
  });
});

describe('old Word and Excel files are named, so a person is told why a price was not read', () => {
  it('lists .doc, .xls and .ppt, not .docx, .xlsx or PDF', async () => {
    const { legacyOfficeFiles } = await import('../lib/words');
    expect(legacyOfficeFiles(['rates.xls', 'Quote.DOC', 'quote.docx', 'sheet.xlsx', 'q.pdf'])).toEqual(['rates.xls', 'Quote.DOC']);
    expect(legacyOfficeFiles(undefined)).toEqual([]);
  });
});
