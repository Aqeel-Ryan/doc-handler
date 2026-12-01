import { describe, expect, it } from 'vitest';
import { DEFAULT_CALENDAR } from '../src/followups/calendar.ts';
import { classifyDocReply, labelDocReply, namedDocs, parseDate } from '../src/followups/reply.ts';

const ARRIVED = new Date('2026-11-25T07:00:00Z'); // Wednesday 25 Nov, 10:00 in Doha
const cls = (body: string, subject = 'Re: Documents for AB1') => classifyDocReply({ subject, body }, ARRIVED, DEFAULT_CALENDAR);

describe('reading a customer’s answer, rules first (English)', () => {
  it('a promise with a date becomes a date, with the words it came from', () => {
    expect(cls('Hi, I will send the invoice in 2 days.')).toMatchObject({ kind: 'promise', date: '2026-11-27', quote: expect.stringContaining('in 2 days'), docs: ['commercial_invoice'] });
    expect(cls('We will send everything by Sunday')).toMatchObject({ kind: 'promise', date: '2026-11-29' });
    expect(cls('Tomorrow, I promise.')).toMatchObject({ kind: 'promise', date: '2026-11-26' });
    expect(cls('Will get you the packing list on 29 Nov')).toMatchObject({ kind: 'promise', date: '2026-11-29', docs: ['packing_list'] });
    expect(cls('Sending by 2026-12-03')).toMatchObject({ kind: 'promise', date: '2026-12-03' });
  });
  it('a vague promise is not given a date', () => {
    for (const t of ['Will send soon', 'I will get it to you next week', 'in a few days']) expect(cls(t)).toMatchObject({ kind: 'vague', date: null });
  });
  it('already sent, cannot provide, a question, an out-of-office', () => {
    expect(cls('I already sent it last week, please check your inbox.')).toMatchObject({ kind: 'already_sent' });
    expect(cls('We do not have a certificate of origin for this one.')).toMatchObject({ kind: 'cannot_provide', docs: ['certificate_of_origin'] });
    expect(cls('The supplier will send the B/L directly. Please contact Wang at the factory.')).toMatchObject({ kind: 'cannot_provide' });
    expect(cls('Which consignee name should appear on the packing list?')).toMatchObject({ kind: 'question' });
    expect(cls('I am out of office until 3 December with limited access to email.', 'Automatic reply: Documents')).toMatchObject({ kind: 'out_of_office', date: '2026-12-03' });
  });
  it('quoted history is ignored, and text that decides nothing is left to the model', () => {
    expect(cls('Thanks.\n\nOn Tue, 24 Nov 2026, Sara wrote:\n> please send the invoice by tomorrow')).toBeNull();
  });
});

describe('reading a customer’s answer, rules first (Arabic)', () => {
  it('a promise: بعد يومين, غدا, a weekday', () => {
    expect(cls('سنرسل الفاتورة بعد يومين')).toMatchObject({ kind: 'promise', date: '2026-11-27', docs: ['commercial_invoice'] });
    expect(cls('سنرسل قائمة التعبئة غداً')).toMatchObject({ kind: 'promise', date: '2026-11-26', docs: ['packing_list'] });
    expect(cls('سوف نرسل المستندات يوم الأحد')).toMatchObject({ kind: 'promise', date: '2026-11-29' });
    expect(cls('سنرسلها بعد ٣ أيام')).toMatchObject({ kind: 'promise', date: '2026-11-28' });
  });
  it('vague, already sent, cannot provide, question, out of office', () => {
    expect(cls('سنرسلها قريباً')).toMatchObject({ kind: 'vague' });
    expect(cls('تم إرسال الفاتورة الأسبوع الماضي')).toMatchObject({ kind: 'already_sent' });
    expect(cls('لا يوجد لدينا شهادة منشأ، المورد سيرسل')).toMatchObject({ kind: 'cannot_provide' });
    expect(cls('هل تريدون النسخة الأصلية؟')).toMatchObject({ kind: 'question' });
    expect(cls('أنا خارج المكتب وسأعود في 3/12', 'رد تلقائي')).toMatchObject({ kind: 'out_of_office', date: '2026-12-03' });
  });
});

describe('dates and names', () => {
  it('worked out from the day the mail arrived', () => {
    expect(parseDate('by next Sunday', '2026-11-29')?.date).toBe('2026-12-06');
    expect(parseDate('on Sunday', '2026-11-29')?.date).toBe('2026-11-29');
    expect(parseDate('nothing here', '2026-11-29')).toBeNull();
    expect(namedDocs('the B/L and the certificate of origin')).toEqual(['draft_bill_of_lading', 'final_bill_of_lading', 'certificate_of_origin']);
  });
});

describe('the model is asked only when the rules cannot decide; its quote must be in the reply', () => {
  const llm = (out: unknown) => ({ id: 'fake', structure: async () => { throw new Error('no'); }, classify: async () => { throw new Error('no'); }, generate: async () => ({ status: 'ok', output: out }) }) as never;
  it('accepts a label whose quote is in the reply, drops a quote that is not, and turns a promise without a date into a vague one', async () => {
    const mail = { subject: 'Re', body: 'Let me check with my colleague and revert to you.' };
    expect(await labelDocReply(llm({ label: 'question', quote: 'Let me check with my colleague' }), 'm', mail, ARRIVED, DEFAULT_CALENDAR)).toMatchObject({ kind: 'question', quote: 'Let me check with my colleague', by: 'model' });
    expect((await labelDocReply(llm({ label: 'question', quote: 'invented words' }), 'm', mail, ARRIVED, DEFAULT_CALENDAR)).quote).toBeNull();
    expect(await labelDocReply(llm({ label: 'promise', quote: 'revert to you' }), 'm', mail, ARRIVED, DEFAULT_CALENDAR)).toMatchObject({ kind: 'vague', date: null });
    expect(await labelDocReply({ id: 'x' } as never, 'm', mail, ARRIVED, DEFAULT_CALENDAR)).toMatchObject({ kind: 'other' });
  });
});
