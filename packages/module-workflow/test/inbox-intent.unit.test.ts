import { describe, expect, it } from 'vitest';
import { INTENTS, readerSorter, sortMail } from '../src/inbox/index.ts';

const m = (subject: string, body = '', o: { from?: string; files?: string[]; internal?: string[] } = {}) => sortMail({ from: o.from ?? 'sara@customer.example', subject, body, attachmentNames: o.files, internalDomains: o.internal });

describe('sorting mail into ten kinds', () => {
  const cases: Array<[string, ReturnType<typeof m>['intent'], ReturnType<typeof m>]> = [
    ['pre-alert', 'pre_alert', m('Pre-alert: MSKU4471880 sailing 12 Dec')],
    ['booking confirmation', 'booking_confirmation', m('Booking confirmed - 249871553', 'Please find your booking confirmation')],
    ['B/L instruction', 'bl_instruction', m('BL instructions MRS-4471', 'Please issue the bill of lading as per our shipping instruction')],
    ['booking request', 'booking_request', m('Booking request: 2x40HC Jebel Ali to Nhava Sheva')],
    ['rate request', 'rate_request', m('Rates please', 'Kindly quote 20ft from Busan to Hamad')],
    ['status enquiry', 'status_enquiry', m('Status of MRS-4448?', 'Where is my container?')],
    ['complaint', 'complaint', m('Complaint about damaged cargo', 'The pallets arrived damaged and this is unacceptable')],
    ['documents sent', 'document_delivery', m('Documents for MRS-4448', 'Please find attached the invoice', { files: ['invoice.pdf', 'packing list.pdf'] })],
    ['internal', 'internal', m('Lunch and the roster', 'see you at 12', { from: 'sam@noor.test', internal: ['noor.test'] })],
    ['not a shipment', 'not_shipment', m('Our newsletter', 'Unsubscribe here', { from: 'no-reply@vendor.example' })],
  ];
  it.each(cases)('%s', (_n, intent, got) => { expect(got.intent).toBe(intent); expect(got.reasons.length).toBeGreaterThan(0); });
  it('covers all ten kinds', () => expect(new Set(cases.map((c) => c[1]))).toEqual(new Set(INTENTS)));

  it('Arabic', () => {
    expect(m('طلب عرض سعر', 'نرغب بعرض سعر لشحن حاوية').intent).toBe('rate_request');
    expect(m('أين شحنتي؟', 'متى تصل الشحنة؟').intent).toBe('status_enquiry');
    expect(m('تأكيد الحجز').intent).toBe('booking_confirmation');
    expect(m('شكوى بخصوص الشحنة', 'البضاعة تالف').intent).toBe('complaint');
  });
  it('the most specific kind wins: a confirmation is not a booking request, a pre-alert is not a rate request', () => {
    expect(m('Booking confirmation', 'we confirm your booking request and the rate').intent).toBe('booking_confirmation');
    expect(m('Pre-alert', 'rates as agreed').intent).toBe('pre_alert');
  });
  it('priority: urgent when it says so or is a complaint; low for automatic and internal mail', () => {
    expect(m('URGENT: where is MRS-4448?').priority).toBe('urgent');
    expect(m('Rates', 'need a quote asap').priority).toBe('urgent');
    expect(m('عاجل: عرض سعر').priority).toBe('urgent');
    expect(m('Complaint', 'this is unacceptable').priority).toBe('urgent');
    expect(m('Rates', 'quote please').priority).toBe('normal');
    expect(m('x', 'unsubscribe', { from: 'no-reply@x.example' }).priority).toBe('low');
    expect(m('roster', '', { from: 'a@noor.test', internal: ['noor.test'] }).priority).toBe('low');
  });
  it('a customer on a webmail address is not "internal"; only our own domain is', () => {
    expect(m('Rates please', 'quote', { from: 'someone@gmail.com', internal: ['noor.test'] }).intent).toBe('rate_request');
  });
});

describe('the model sorter accepts only a valid answer', () => {
  const sorter = (answer: unknown) => readerSorter({ id: 'fake-model', readJson: async () => answer });
  const facts = { from: 'a@b.co', subject: 's', body: 'b' };
  it('takes a valid kind and priority', async () => expect(await sorter({ intent: 'rate_request', priority: 'urgent' })(facts)).toEqual({ intent: 'rate_request', priority: 'urgent', model: 'fake-model' }));
  it('anything else is nothing', async () => {
    for (const bad of [null, {}, { intent: 'sql', priority: 'urgent' }, { intent: 'rate_request', priority: 'whenever' }, 'text']) expect(await sorter(bad)(facts)).toBeNull();
    expect(await readerSorter({ id: 'x', readJson: async () => { throw new Error('down'); } })(facts)).toBeNull();
  });
});

describe('found while measuring against the recorded model answers (docs/records/MAIL-SORTING-EVAL.md)', () => {
  it('a carrier\'s booking confirmation from a no-reply address is still a booking confirmation; a no-reply mail about nothing is not a shipment', () => {
    expect(m('Booking confirmed - 249871553', 'Please find your booking confirmation 249871553', { from: 'noreply@carrier.example' }).intent).toBe('booking_confirmation');
    expect(m('Our newsletter', 'Latest news', { from: 'no-reply@vendor.example' }).intent).toBe('not_shipment');
  });
  it('a question about where a shipment is wins over a mention of "booking confirmation" in a reply', () => {
    expect(m('Re: your booking confirmation', 'Thanks for the booking confirmation. Could you tell us the ETA at Hamad? Is the vessel on time?').intent).toBe('status_enquiry');
  });
});
