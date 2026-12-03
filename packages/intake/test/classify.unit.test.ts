import { describe, expect, it } from 'vitest';
import { classifyMail, claimedValues, CLASSIFY_SCHEMA, MAIL_KINDS } from '../src/index.ts';
import { FakeReader, ctx } from './fixtures/ports.ts';

const answer = (o: Record<string, unknown> = {}) => ({
  kind: 'new_enquiry', customer_name: '', mode: 'none', origin: '', destination: '', goods: '', container_type: '', container_count: 0, trucks: 0, truck_type: '', pallets: 0, pieces: 0,
  weight_kg: 0, volume_cbm: 0, incoterm: '', ready_date: '', needed_by: '', transshipment: 'none', via_hub: '', confidence: 'likely', unsure_fields: [], ...o,
});
const mail = (body: string, subject = 'Help') => ({ from: 'buyer@argus.example', fromName: 'Buyer', subject, body });
const run = (a: unknown, body: string) => classifyMail(mail(body), ctx({ reader: new FakeReader(a) }));

describe('the classifier: what it may and may not do', () => {
  it('the schema stays inside the API limit on optional fields (none are optional)', () => {
    expect(Object.keys(CLASSIFY_SCHEMA.properties).filter((k) => !CLASSIFY_SCHEMA.required.includes(k))).toEqual([]);   // the API refuses a schema with many optional fields (limit 24)
    expect(MAIL_KINDS).toContain('unclear');
  });

  it('turns a card into an RFQ only when it says new enquiry AND every value it read is in the mail', async () => {
    const body = 'We want to send one machine from Shanghai to Doha, about 6 tons, FOB.';
    const r = await run(answer({ origin: 'Shanghai', destination: 'Doha', weight_kg: 6000, incoterm: 'FOB' }), body);
    expect(r).toMatchObject({ status: 'opinion', kind: 'new_enquiry', ungrounded: [] });
    expect(r.status === 'opinion' && r.read).toMatchObject({ readBy: 'model', origin: { text: 'Shanghai' }, dest: { text: 'Doha' }, cargo: { weightKg: 6000, incoterm: 'FOB' } });
  });

  it('one value that is not in the mail refuses the promotion: the card stays, and the invented field is named', async () => {
    const body = 'We want to send one machine from Shanghai to Doha, about 6 tons.';
    const r = await run(answer({ origin: 'Shanghai', destination: 'Doha', weight_kg: 6000, incoterm: 'CIF', container_count: 3 }), body);
    expect(r).toMatchObject({ status: 'opinion', kind: 'new_enquiry', read: null });
    expect(r.status === 'opinion' && r.ungrounded.sort()).toEqual(['container_count', 'incoterm']);
  });

  it('"new enquiry" with nothing that reads as a lane stays a card', async () => {
    const r = await run(answer({ goods: 'machine' }), 'Please help with a machine, thanks.');
    expect(r).toMatchObject({ status: 'opinion', read: null });
  });

  it('"probably not an RFQ" keeps the card and labels it; the kinds that are not enquiries all label', async () => {
    for (const kind of ['answer_to_questions', 'partner_rates', 'invoice_or_bill', 'auto_reply', 'other_business']) {
      expect(await run(answer({ kind }), 'whatever')).toMatchObject({ status: 'opinion', kind, label: 'probably_not_rfq', read: null });
    }
    expect(await run(answer({ kind: 'unclear' }), 'whatever')).toMatchObject({ status: 'opinion', kind: 'unclear', label: null, read: null });
  });

  it('it can never produce noise: no result carries a noise outcome', async () => {
    for (const kind of MAIL_KINDS) { const r = await run(answer({ kind }), 'x'); expect(JSON.stringify(r)).not.toMatch(/noise/i); }
  });

  it('a failed call is not an opinion: no label, no change', async () => {
    expect(await run('fail', 'x')).toEqual({ status: 'failed' });
    expect(await run(null, 'x')).toEqual({ status: 'failed' });
    expect(await run({ kind: 'not a kind' }, 'x')).toEqual({ status: 'failed' });
    expect(await classifyMail(mail('x'), ctx({ reader: null }))).toEqual({ status: 'failed' });
  });

  it('claimedValues lists only what the model claimed', () => {
    expect(claimedValues(answer({ origin: 'A', weight_kg: 5 }) as never, { originText: 'A' })).toEqual([{ field: 'origin', ok: true }, { field: 'weight_kg', ok: false }]);
  });
});
