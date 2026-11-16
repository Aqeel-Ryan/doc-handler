import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { heuristicEnquiry, looksLikeEnquiry, parsePartnerCsv, PARTNER_TEMPLATE_CSV, PortIndex, readEnquiry, readPartnerQuote, readQuote, heuristicQuote, rankQuotes, totalFor, convert, stripQuoted, parseCsv, parseLooseDate, parseAmount, dateOnly, type JsonReader, type MailText } from '../src/index.ts';

const csv = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../kernel/src/reference-data/unlocode.csv'), 'utf8');
const rows = parseCsv(csv).slice(1).map(([code, country, , name]) => ({ code: code!, country: country!, name: name! }));
const ports = new PortIndex(rows);
const today = new Date('2026-11-12T00:00:00Z');
const ctx = { reader: null, ports, tenantCountry: 'QA', today };
const mail = (subject: string, body: string, from = 'Sara Khan <sara@argus.example>'): MailText => ({ messageId: '<m1@x>', from: 'sara@argus.example', fromName: from.replace(/ <.*/, ''), to: ['sales@noor.test'], subject, body, date: today, inReplyTo: [], references: [] });

describe('text helpers', () => {
  it('parses dates day-first, with names, and a missing year means the next one', () => {
    expect(parseLooseDate('2026-12-05', today)).toBe('2026-12-05');
    expect(parseLooseDate('05/12/2026', today)).toBe('2026-12-05');
    expect(parseLooseDate('5.12.26', today)).toBe('2026-12-05');
    expect(parseLooseDate('20th Nov', today)).toBe('2026-11-20');
    expect(parseLooseDate('3 Jan', today)).toBe('2027-01-03');
    expect(parseLooseDate('Dec 5, 2026', today)).toBe('2026-12-05');
    expect(parseLooseDate('31/02/2026', today)).toBeNull();
    expect(parseLooseDate('soon', today)).toBeNull();
  });
  it('parses amounts in both separators', () => {
    expect(parseAmount('1,850')).toBe(1850);
    expect(parseAmount('1.850,50')).toBe(1850.5);
    expect(parseAmount('1,850.75')).toBe(1850.75);
    expect(parseAmount('12,5')).toBe(12.5);
  });
  it('reads quoted CSV fields and semicolon files', () => {
    expect(parseCsv('a,b\n"x, y","say ""hi"""\n')).toEqual([['a', 'b'], ['x, y', 'say "hi"']]);
    expect(parseCsv('a;b\r\n1;2\r\n')).toEqual([['a', 'b'], ['1', '2']]);
  });
});

describe('dates from the database', () => {
  it('a date column (a Date at local midnight) is that calendar day, not the day before in UTC', () => {
    expect(dateOnly(new Date(2026, 10, 20))).toBe('2026-11-20');
    expect(dateOnly(new Date(2027, 0, 1))).toBe('2027-01-01');
    expect(dateOnly('2026-11-20')).toBe('2026-11-20');
    expect(dateOnly(null)).toBeNull();
  });
});

describe('reading an enquiry from an email', () => {
  it('a plain-English request becomes a job', () => {
    const e = heuristicEnquiry(mail('Rate request Busan to Doha', 'Hi,\n\nPlease quote for 2 x 40HC from Busan to Hamad port. Cargo: auto parts. Cargo ready 20th Nov. Incoterm FOB.\nTotal weight 18 tons.\n\nRegards\nSara'), ctx)!;
    expect(e).toMatchObject({
      origin_country: 'KR', origin_port: 'Busan', destination_country: 'QA', destination_port: 'Hamad', mode: 'FCL', container_count: 2, container_type: '40HC',
      commodity: 'auto parts', ready_date: '2026-11-20', incoterm: 'FOB', direction: 'import', customer_name: 'Sara Khan', customer_email: 'sara@argus.example',
    });
    // "18 tons" is taken as metric tonnes for a Qatar company, and that is recorded (to be stated to the customer), with the other reading kept.
    expect(e.weight_kg).toBe(18000);
    expect(e.assumptions).toEqual([expect.objectContaining({ field: 'weight_kg', taken: expect.objectContaining({ value: '18000' }), alternatives: [expect.objectContaining({ value: '16329' })] })]);
  });
  it('LCL by volume, country names, and an export is recognised from our own country', () => {
    const e = heuristicEnquiry(mail('Enquiry', 'Dear team, we need a quotation for LCL shipment from Qatar to India, 6.5 cbm, 1,200 kgs. Goods: dates and sweets.'), ctx)!;
    expect(e).toMatchObject({ origin_country: 'QA', destination_country: 'IN', mode: 'LCL', volume_cbm: 6.5, weight_kg: 1200, direction: 'export' });
  });
  it('"Shanghai - Jebel Ali" with no "from", and neither end is us: transit', () => {
    const e = heuristicEnquiry(mail('FCL rates', 'Need your best rate Shanghai - Jebel Ali for 1x20GP'), ctx)!;
    expect(e).toMatchObject({ origin_country: 'CN', destination_country: 'AE', container_type: '20GP', mode: 'FCL', direction: 'transit' });
  });
  it('a mail with no route is not a job, and newsletters and no-reply mail are never read', () => {
    expect(heuristicEnquiry(mail('Quote please', 'Can you send me your rates? Thanks'), ctx)).toBeNull();
    expect(looksLikeEnquiry({ from: 'no-reply@carrier.example', subject: 'Rate update', body: 'new rates for container' })).toBe(false);
    expect(looksLikeEnquiry({ from: 'a@b.com', subject: 'Our newsletter', body: 'container rates fall. Unsubscribe here' })).toBe(false);
    expect(looksLikeEnquiry({ from: 'a@b.com', subject: 'Lunch?', body: 'Are you free on Friday' })).toBe(false);
  });
  it('the model is used when it answers well, and ignored when it does not', async () => {
    const good: JsonReader = { id: 'test-model', readJson: async () => ({ is_enquiry: true, customer_name: 'Argus', direction: null, mode: 'LCL', origin_country: 'kr', origin_port: 'Busan', destination_country: 'QA', destination_port: null, commodity: null, container_type: null, container_count: null, weight_kg: null, volume_cbm: 3, incoterm: null, ready_date: null, required_by: null, confidence: 'certain' }) };
    const e = (await readEnquiry(mail('Rates', 'LCL from Busan to Doha 3 cbm'), { ...ctx, reader: good }))!;
    expect(e).toMatchObject({ read_by: 'test-model', origin_country: 'KR', mode: 'LCL', volume_cbm: 3, direction: 'import', confidence: 'certain' });
    const not: JsonReader = { id: 'm', readJson: async () => ({ is_enquiry: false, confidence: 'certain', customer_name: null, direction: null, mode: null, origin_country: null, origin_port: null, destination_country: null, destination_port: null, commodity: null, container_type: null, container_count: null, weight_kg: null, volume_cbm: null, incoterm: null, ready_date: null, required_by: null }) };
    expect(await readEnquiry(mail('Rates', 'LCL from Busan to Doha 3 cbm'), { ...ctx, reader: not })).toBeNull();
    const bad: JsonReader = { id: 'm', readJson: async () => ({ nonsense: true }) };
    expect((await readEnquiry(mail('Rates', 'LCL from Busan to Doha 3 cbm'), { ...ctx, reader: bad }))?.read_by).toBe('rules');
    const down: JsonReader = { id: 'm', readJson: async () => { throw new Error('network'); } };
    expect((await readEnquiry(mail('Rates', 'LCL from Busan to Doha 3 cbm'), { ...ctx, reader: down }))?.read_by).toBe('rules');
  });
});

describe('reading a partner quote', () => {
  const q = (body: string) => heuristicQuote({ subject: 'RE: [JOB-2026-0001] Rate request', body }, today);
  it('per container, with transit, sailing date, validity and line', () => {
    expect(q('Hi, our rate is USD 1,850 per 40HC all-in. Transit 28 days. ETD 25 Nov. Valid until 30/11/2026. Carrier: MSC')).toMatchObject({
      kind: 'quote', currency: 'USD', unit_amount: 1850, unit: 'per_container', transit_days: 28, etd: '2026-11-25', valid_until: '2026-11-30', carrier: 'MSC',
    });
  });
  it('per cbm, and the symbol or trailing currency', () => {
    expect(q('We can offer $85/cbm for LCL.')).toMatchObject({ currency: 'USD', unit_amount: 85, unit: 'per_cbm' });
    expect(q('Rate: 1.250,00 EUR per container')).toMatchObject({ currency: 'EUR', unit_amount: 1250, unit: 'per_container' });
  });
  it('a lump sum', () => {
    expect(q('Total all-in USD 3,700 for the shipment.')).toMatchObject({ currency: 'USD', unit_amount: 3700, unit: 'lump_sum' });
  });
  it('a refusal is a refusal, and chit-chat is nothing', () => {
    expect(q('Sorry, we regret to inform you we have no space on that lane this month.')).toMatchObject({ kind: 'declined' });
    expect(q('Thanks, received. We will revert shortly.')).toBeNull();
  });
  it('does not read our own quoted request as the partner’s price', () => {
    const body = 'Will revert tomorrow.\n\nOn Tue, 10 Nov 2026 at 10:00, Noor Freight wrote:\n> We expect around USD 900 per 40HC';
    expect(stripQuoted(body)).toBe('Will revert tomorrow.');
    expect(q(body)).toBeNull();
  });
  it('the model’s answer is used when valid and checked; an invalid one falls back to the rules', async () => {
    const full = { outcome: 'quote', currency: 'usd', unit_amount: 1900, unit: 'per_container', unit_said: '40HC', transit_days: 30, etd: '', valid_until: '', carrier: 'ONE', charges: [], options: [], warnings: [], not_included: [], conditions: '', confidence: 'certain' };
    const m: JsonReader = { id: 'test-model', readJson: async () => full };
    expect((await readPartnerQuote({ subject: 's', body: 'Our rate is USD 1900 per 40HC, transit 30 days, carrier ONE.' }, { reader: m, today })).read).toMatchObject({ kind: 'quote', currency: 'USD', unit_amount: 1900, read_by: 'test-model' });
    // The model says there is no price but the rules read one: nobody decides.
    const other: JsonReader = { id: 'm', readJson: async () => ({ ...full, outcome: 'other', currency: '', unit_amount: 0, unit: 'none', unit_said: '', transit_days: 0, carrier: '' }) };
    expect((await readPartnerQuote({ subject: 's', body: 'USD 5 per cbm' }, { reader: other, today })).read).toMatchObject({ kind: 'options' });
    const bad: JsonReader = { id: 'm', readJson: async () => 'garbage' };
    expect(await readPartnerQuote({ subject: 's', body: 'USD 1,850 per 40HC' }, { reader: bad, today })).toMatchObject({ by: 'rules', read: { read_by: 'rules', unit_amount: 1850 } });
  });
});

describe('reading a rate sheet', () => {
  const sheet = `ABC LOGISTICS - OCEAN RATES KR > QA
All rates in USD, valid until 31/01/2027
Size     Rate
20GP     1,350
40GP     2,100
40HC     2,250
LCL per cbm   85
Transit time 28 days`;
  const q = (hint: { container_type: string | null; mode: string | null }, extra = '') => heuristicQuote({ subject: 'Rates', body: 'Please find our rates attached.', attachments: sheet + extra }, today, hint);
  it('picks the row for the container type we asked about, and marks it for a check', () => {
    expect(q({ container_type: '40HC', mode: 'FCL' })).toMatchObject({ kind: 'quote', currency: 'USD', unit_amount: 2250, unit: 'per_container', confidence: 'unsure', transit_days: 28, valid_until: '2027-01-31' });
    expect(q({ container_type: '20GP', mode: 'FCL' })).toMatchObject({ unit_amount: 1350 });
    expect(q({ container_type: '40GP', mode: 'FCL' })).toMatchObject({ unit_amount: 2100 });
  });
  it('an LCL job takes the per-cbm rate', () => {
    expect(q({ container_type: null, mode: 'LCL' })).toMatchObject({ unit_amount: 85, unit: 'per_cbm' });
  });
  it('a size that is not on the sheet is not guessed', () => {
    expect(q({ container_type: '45HC', mode: 'FCL' })).toBeNull();
  });
  it('a plain sentence in the email still wins over the table', () => {
    expect(heuristicQuote({ subject: 'x', body: 'Our best is USD 2,000 per 40HC', attachments: sheet }, today, { container_type: '40HC', mode: 'FCL' })).toMatchObject({ unit_amount: 2000, confidence: 'likely' });
  });
  it('the model is told what we asked for and shown the sheet', async () => {
    let seen = '';
    const reader: JsonReader = { id: 'm', readJson: async (t) => { seen = t.text; return null; } };
    await readPartnerQuote({ subject: 's', body: 'see attached', attachments: sheet }, { reader, today, hint: { container_type: '40HC', mode: 'FCL' } });
    expect(seen).toMatch(/We asked for: FCL 40HC/);
    expect(seen).toMatch(/Attachment text[\s\S]*40HC {5}2,250/);
  });
});

describe('what a quote comes to, and which is cheapest', () => {
  const job = { container_count: 2, volume_cbm: 0.4, mode: 'FCL' };
  it('total for the job', () => {
    expect(totalFor('per_container', 1850, job)).toBe(3700);
    expect(totalFor('per_cbm', 85, job)).toBe(85); // 1 cbm minimum
    expect(totalFor('per_cbm', 85, { ...job, volume_cbm: 6.5 })).toBe(552.5);
    expect(totalFor('lump_sum', 3700, job)).toBe(3700);
  });
  const rates = new Map([['USD>QAR', 3.64], ['EUR>USD', 1.1]]);
  it('converts directly, inversely and through USD', () => {
    expect(convert(100, 'USD', 'QAR', rates)).toBeCloseTo(364);
    expect(convert(364, 'QAR', 'USD', rates)).toBeCloseTo(100);
    expect(convert(100, 'EUR', 'QAR', rates)).toBeCloseTo(400.4);
    expect(convert(100, 'JPY', 'USD', rates)).toBeNull();
    expect(convert(5, 'USD', 'USD', rates)).toBe(5);
  });
  const mk = (id: string, total: number, extra: Partial<Parameters<typeof rankQuotes>[0][number]> = {}) => ({ id, partner_id: id, partner_name: id, currency: 'USD', total_amount: total, transit_days: 30, etd: '2026-11-25', valid_until: '2026-12-31', ...extra });
  it('the cheapest quote that fits the dates wins; cheaper ones that do not fit are shown with why', () => {
    const { ranked, best } = rankQuotes([
      mk('dear', 4000), mk('cheap-too-early', 3000, { etd: '2026-11-10' }), mk('cheap-expired', 3100, { valid_until: '2026-11-01' }),
      mk('cheap-late', 3200, { etd: '2026-12-20', transit_days: 40 }), mk('ok', 3600), mk('euro', 3000, { currency: 'EUR' }),
    ], { ready_date: '2026-11-20', required_by: '2027-01-15' }, '2026-11-12', 'USD', rates);
    // EUR 3,000 is USD 3,300 at 1.10: cheaper than 'ok' (3,600), so the euro quote wins on price.
    expect(best?.quote.id).toBe('euro');
    expect(best?.converted).toBe(3300);
    expect(ranked.map((r) => r.quote.id)).toEqual(['euro', 'ok', 'dear', 'cheap-too-early', 'cheap-expired', 'cheap-late']);
    const why = (id: string) => ranked.find((r) => r.quote.id === id)!.reasons.join(' ');
    expect(why('cheap-too-early')).toMatch(/before the cargo is ready/);
    expect(why('cheap-expired')).toMatch(/Expired/);
    expect(why('cheap-late')).toMatch(/after the 2027-01-15 deadline/);
  });
  it('same price: the faster boat; unknown currency is flagged, not guessed; no eligible quote means no best', () => {
    const r = rankQuotes([mk('slow', 3000, { transit_days: 35 }), mk('fast', 3000, { transit_days: 25 })], { ready_date: null, required_by: null }, '2026-11-12', 'USD', rates);
    expect(r.best?.quote.id).toBe('fast');
    const j = rankQuotes([mk('yen', 400000, { currency: 'JPY' })], { ready_date: null, required_by: null }, '2026-11-12', 'USD', rates);
    expect(j.best).toBeNull();
    expect(j.ranked[0]!.reasons[0]).toMatch(/No exchange rate from JPY to USD/);
  });
  it('a quote with no sailing date is allowed but noted', () => {
    const r = rankQuotes([mk('weekly', 3000, { etd: null })], { ready_date: '2026-11-20', required_by: null }, '2026-11-12', 'USD', rates);
    expect(r.best?.quote.id).toBe('weekly');
    expect(r.best?.notes).toContain('Sailing date not confirmed');
  });
});

describe('partner CSV', () => {
  it('the template reads cleanly: one partner can serve several lanes', () => {
    const r = parsePartnerCsv(PARTNER_TEMPLATE_CSV);
    expect(r.problems).toEqual([]);
    expect(r.rows).toHaveLength(3);
    expect(r.rows[2]).toMatchObject({ name: 'Gulf Line', kind: 'shipping_line', emails: ['pricing@gulfline.example', 'ops@gulfline.example'], origin_country: 'CN', origin_port: null, mode: 'FCL' });
  });
  it('country names work; bad rows are reported by line and the rest still load', () => {
    const r = parsePartnerCsv('Partner,Email,Origin Country,Destination Country,Mode\nA,a@a.com,South Korea,Qatar,\nB,not-mail,KR,QA,FCL\nC,c@c.com,Narnia,QA,\nD,d@d.com,KR,QA,SEA\n,e@e.com,KR,QA,');
    expect(r.rows.map((x) => [x.name, x.origin_country, x.destination_country, x.mode])).toEqual([['A', 'KR', 'QA', null]]);
    expect(r.problems.map((p) => p.line)).toEqual([3, 4, 5, 6]);
    expect(r.problems[0]!.message).toMatch(/not an email/);
  });
  it('a file without the needed columns says which', () => {
    const r = parsePartnerCsv('Foo,Bar\n1,2');
    expect(r.rows).toEqual([]);
    expect(r.problems.map((p) => p.message).join(' ')).toMatch(/partner.*email.*origin country.*destination country/);
  });
});
