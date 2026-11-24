import { describe, expect, it } from 'vitest';
import { heuristicQuote, stripQuoted } from '../src/sales/quotes.ts';
import { readCarrierReply } from '../src/sales/late-ops.ts';
import { comparedPrice, neededComponents, priceCharges, readCharges, sectionTotals } from '../src/sales/quote-charges.ts';
import { rankQuotes } from '../src/sales/quotes.ts';
import { customerQuoteMessage, readReply } from '../src/sales/customer.ts';
import { classifyByRules } from '../src/sales/inbound.ts';
import { parseAmount, parseLooseDate } from '../src/sales/text.ts';
import { readFileSync } from 'node:fs';
import { ENQUIRY_SCHEMA, enquiryFlags, mightBeEnquiry, parseCsv, PortIndex, QUOTE_SCHEMA, readEnquiry, type MailText } from '../src/index.ts';

const PACIFIC = `Hi,

Good day. Pls find our best rate as below.

POL/POD : Busan / Hamad Port
Svc     : LCL, CFS-CFS, direct consol box to Jebel Ali then feeder to Hamad
Cargo   : brake pads 3,200kg / 7.5cbm (non DG)

O/F  USD 46/cbm
BAF  USD 9/cbm
=> USD 55/cbm, min 1cbm. For 7.5cbm total USD 412.50

Carrier : HMM
ETD     : 01 Dec (CFS closing 27 Nov 17:00)
T/T     : abt 22 days, ETA Hamad abt 23 Dec
Validity: till 15 Dec 2026

Origin local chgs (FOB, shipper a/c): THC USD 12/cbm, DOC USD 40/BL,
CFS handling KRW 25,000/cbm. Customs clearance by shipper.
Dest chgs not incl.

Rate subj to space at time of booking. Cargo must be palletized,
max 1.8m height.

Pls revert to confirm booking.

Thanks & Brgds
Ellie Seo
Pacific Cargo Korea Co., Ltd. | Ocean Export Team
Tel +82 51 555 0177`;
const HEADER = `From:    Ellie Seo <ellie.seo@pacificcargo-kr.example>\nTo:      Demo Forwarder <rates@demo-forwarder.example>\nDate:    Sat, 14 Nov 2026 17:05 KST\nSubject: RE: Rate request Busan-Hamad LCL // JOB-2026-0001\n\n`;
const read = (b: string) => heuristicQuote({ subject: 'RE: Rate request Busan-Hamad LCL // JOB-2026-0001', body: b }, new Date('2026-11-16'), { container_type: null, mode: 'LCL' });

describe('a partner quote that lists the freight in parts and then a total', () => {
  it('takes the all-in total, not the first part, and reads transit, validity, ETD and the conditions', () => {
    expect(read(PACIFIC)).toMatchObject({ kind: 'quote', currency: 'USD', unit_amount: 55, unit: 'per_cbm', transit_days: 22, etd: '2026-12-01', valid_until: '2026-12-15', carrier: 'HMM', confidence: 'likely' });
    expect((read(PACIFIC) as { notes: string }).notes).toMatch(/subj to space.*palletized/s);
    expect((read(PACIFIC) as unknown as { extras: { charge_notes: string[] } }).extras.charge_notes).toContain('Destination charges are NOT included.'); // said outright, beside the charges
  });
  it('local charges (THC, documents, CFS) are not taken as the freight', () => {
    expect(read('Origin local chgs: THC USD 12/cbm, DOC USD 40/BL.\nO/F USD 70/cbm all-in')).toMatchObject({ unit_amount: 70 });
  });
  it('parts with no total are added up and marked uncertain; unrelated different prices are flagged, never silently taken', () => {
    expect(read('O/F USD 46/cbm\nBAF USD 9/cbm')).toMatchObject({ unit_amount: 55, confidence: 'unsure', notes: expect.stringMatching(/Added up the parts/) });
    expect(read('Option A USD 90/cbm\nOption B USD 80/cbm')).toMatchObject({ kind: 'options', options: [{ unit_amount: 90, label: 'Option A USD 90/cbm' }, { unit_amount: 80 }] }); // none taken
  });
  it('a header block at the top of the body is the mail’s heading, not quoted history', () => {
    expect(stripQuoted(HEADER + PACIFIC)).toMatch(/best rate as below/);
    expect(read(HEADER + PACIFIC)).toMatchObject({ unit_amount: 55 });
    // But real quoted history below the new text is still cut.
    expect(stripQuoted('Thanks, rate is USD 55/cbm.\n\nFrom: A <a@x.example>\nSent: Mon\nTo: B\nSubject: Rate\n\nUSD 99/cbm')).toBe('Thanks, rate is USD 55/cbm.');
  });
  it('W/M (weight or measure) and R/T are the LCL per-cbm unit: an all-in W/M rate is never read as a lump sum', () => {
    const han = `All-in ocean freight USD 50.00 / W/M x 7.5 = USD 375.00
ORIGIN LOCAL CHARGES (Busan, for shipper's account under FOB)
CFS / THC USD 14.00 / W/M x 7.5 = USD 105.00
B/L fee USD 45.00 / B/L
Export customs clearance USD 30.00 / shipment
Total = USD 180.00
CARRIER : ONE (our consol), T/S Jebel Ali
EARLIEST : ETD 04 Dec 2026 (CFS cut-off Tue 01 Dec 12:00)
TRANSIT : approx. 30-32 days -> ETA Hamad approx. 03-05 Jan 2027
VALIDITY : until 30 Nov 2026`;
    expect(read(han)).toMatchObject({ kind: 'quote', currency: 'USD', unit_amount: 50, unit: 'per_cbm', transit_days: 32, etd: '2026-12-04', valid_until: '2026-11-30' });
    expect(read('Rate: USD 60 per R/T')).toMatchObject({ unit_amount: 60, unit: 'per_cbm' });
  });
});

describe('the carrier’s answer to a late change: only what is plainly there', () => {
  it('accepted, refused, and unclear when it says both or neither', () => {
    expect(readCarrierReply('Confirmed, B/L will be revised.').verdict).toBe('accepted');
    expect(readCarrierReply('Sorry, it is too late, we cannot amend after sailing.').verdict).toBe('refused');
    expect(readCarrierReply('We can amend the consignee but cannot change the POD.').verdict).toBe('unclear');
    expect(readCarrierReply('Please send the LOI first.').verdict).toBe('unclear');
  });
  it('the fee is read from a line about a fee, and "no charge" means none', () => {
    expect(readCarrierReply('OK. Amendment fee USD 75 applies.').fee).toEqual({ amount: 75, currency: 'USD' });
    expect(readCarrierReply('Accepted. A correction charge of 50 EUR will be billed.').fee).toEqual({ amount: 50, currency: 'EUR' });
    expect(readCarrierReply('Accepted, booking 1234 for 2 x 40HC.').fee).toBeNull(); // numbers that are not a fee
    expect(readCarrierReply('Confirmed, no charge this time (normally USD 75).').fee).toBeNull();
  });
  it('whether the vessel can still be made', () => {
    expect(readCarrierReply('Accepted but cargo will be rolled to the next vessel.').vessel).toBe('at_risk');
    expect(readCarrierReply('Accepted, cargo can still make the vessel.').vessel).toBe('ok');
    expect(readCarrierReply('Accepted.').vessel).toBeNull();
  });
});

const HAN = `All-in ocean freight USD 50.00 / W/M x 7.5 = USD 375.00
ORIGIN LOCAL CHARGES (Busan, for shipper's account under FOB)
CFS / THC USD 14.00 / W/M x 7.5 = USD 105.00
B/L fee USD 45.00 / B/L
Export customs clearance USD 30.00 / shipment
Total = USD 180.00
CARRIER : ONE (our consol), T/S Jebel Ali
SAILING : weekly, ETD Friday
EARLIEST : ETD 04 Dec 2026 (CFS cut-off Tue 01 Dec 12:00)
TRANSIT : approx. 30-32 days -> ETA Hamad approx. 03-05 Jan 2027
VALIDITY : until 30 Nov 2026, for cargo ready before 01 Dec
Please note:

With cargo ready 26 Nov we miss the 27 Nov sailing (CFS cut-off 23 Nov).
The 04 Dec sailing arrives after your required date of 27 Dec.
Even the 27 Nov sailing would arrive around 29 Dec. If the 27 Dec date
is firm, LCL will not make it. We can quote airfreight on request.
Destination charges at Hamad Port (THC, D/O, delivery) are NOT included
and are for consignee's account per local tariff.
Rates are subject to space and carrier acceptance at time of booking
and to any GRI / PSS announced by the carrier before sailing.
Minimum charge applies below 2 cbm. Cargo to be palletised and marked.
Rates are excluding insurance.
Please confirm if you would like to proceed so we can release the booking
and the CFS delivery instructions.
Best regards,
Minjun Park`;
const JOB = { volume_cbm: 7.5, weight_kg: 3200, container_count: null };

describe('every charge a quote gives is itemised, and the partner’s own warnings are kept', () => {
  it('Han River: the freight, each origin local charge with its basis and total, who pays, what is not included', () => {
    const x = priceCharges(readCharges(HAN), JOB);
    expect(x.charges.map((c) => [c.section, c.label, c.amount, c.basis, c.total])).toEqual([
      ['freight', 'All-in ocean freight', 50, 'per_cbm', 375],
      ['origin', 'CFS / THC', 14, 'per_cbm', 105],
      ['origin', 'B/L fee', 45, 'per_bl', 45],
      ['origin', 'Export customs clearance', 30, 'per_shipment', 30],
    ]);
    expect(sectionTotals(x.charges)).toEqual([{ section: 'freight', currency: 'USD', total: 375 }, { section: 'origin', currency: 'USD', total: 180 }]); // their "Total = USD 180" is checked, not added again
    expect(x.charge_notes).toEqual(['Origin local charges are for the shipper’s account.', 'Destination charges are NOT included (for the consignee’s account).']);
  });
  it('Han River: the partner says the sailing misses the required date; that is kept as a warning, with wrapped sentences read whole', () => {
    const w = readCharges(HAN).warnings;
    expect(w).toEqual([
      'With cargo ready 26 Nov we miss the 27 Nov sailing (CFS cut-off 23 Nov).',
      'The 04 Dec sailing arrives after your required date of 27 Dec.',
      'Even the 27 Nov sailing would arrive around 29 Dec.',
      'If the 27 Dec date is firm, LCL will not make it.',
    ]);
  });
  it('Han River: the LONGER end of "30-32 days" is the transit time, and the conditions no longer repeat the charge lines', () => {
    const q = read(HAN) as { transit_days: number; notes: string; unit_amount: number; unit: string; extras: { charges: unknown[] } };
    expect(q).toMatchObject({ unit_amount: 50, unit: 'per_cbm', transit_days: 32 });
    expect(q.extras.charges).toHaveLength(4);
    expect(q.notes).toMatch(/subject to space/);
    expect(q.notes).toMatch(/Minimum charge applies below 2 cbm/);
    expect(q.notes).toMatch(/excluding insurance/);
    expect(q.notes).not.toMatch(/ORIGIN LOCAL CHARGES/);
  });
  it('Pacific: parts (O/F, BAF) are shown under the all-in line, not added on top; inline origin charges in two currencies; destination not included', () => {
    const x = priceCharges(readCharges(PACIFIC), JOB);
    expect(x.charges.filter((c) => c.section === 'freight').map((c) => [c.label, c.amount, !!c.part, !!c.all_in, c.total])).toEqual([['O/F', 46, true, false, 345], ['BAF', 9, true, false, 67.5], ['All-in', 55, false, true, 412.5]]);
    expect(x.charges.filter((c) => c.section === 'origin').map((c) => [c.label, c.currency, c.amount, c.basis, c.total])).toEqual([['THC', 'USD', 12, 'per_cbm', 90], ['DOC', 'USD', 40, 'per_bl', 40], ['CFS handling', 'KRW', 25000, 'per_cbm', 187500]]);
    expect(sectionTotals(x.charges)).toEqual([{ section: 'freight', currency: 'USD', total: 412.5 }, { section: 'origin', currency: 'USD', total: 130 }, { section: 'origin', currency: 'KRW', total: 187500 }]);
    expect(x.charge_notes).toEqual(['Origin local charges are for the shipper’s account.', 'Destination charges are NOT included.']);
    expect(x.warnings).toEqual([]);
  });
  it('the partner’s quantity or arithmetic that does not match is said, because the total will move', () => {
    expect(priceCharges(readCharges('Ocean freight USD 50 / W/M x 7.5 = USD 375'), { volume_cbm: 9, weight_kg: 1000, container_count: null }).charge_notes).toEqual(['Ocean freight: the partner priced 7.5 cbm (W/M), the job has 9: the total will change.']);
    expect(priceCharges(readCharges('Ocean freight USD 50 / W/M x 7.5 = USD 395'), JOB).charge_notes[0]).toMatch(/arithmetic does not add up \(50 x 7.5 is 375, they wrote 395\)/);
    expect(readCharges('ORIGIN CHARGES\nTHC USD 100 / shipment\nDOC USD 40 / BL\nTotal = USD 150').charge_notes).toEqual(['The partner’s origin total (USD 150) does not match their lines (USD 140): check with them.']);
  });
  it('weight or measure: dense cargo is charged on the weight in tonnes, not the volume', () => {
    expect(priceCharges(readCharges('Ocean freight USD 50 / W/M'), { volume_cbm: 2, weight_kg: 5000, container_count: null }).charges[0]!.total).toBe(250);
    expect(priceCharges(readCharges('Ocean freight USD 50 / W/M'), { volume_cbm: 0.4, weight_kg: 200, container_count: null }).charges[0]!.total).toBe(50); // 1 cbm minimum
  });
  it('prose with amounts that is not a charge line is left alone', () => {
    expect(readCharges('We shipped 3,200 kg last time.\nThe cargo value is USD 40,000.').charges).toEqual([]);
  });
  it('a formatted list that arrives as "1." and "*" on their own lines (as real mail does) is read as the partner wrote it', () => {
    const real = `Ocean freight USD 42.00 / W/M
BAF USD 8.00 / W/M
----------------------------------------
All-in ocean freight USD 50.00 / W/M x 7.5 = USD 375.00
Please note:

  1.
With cargo ready 26 Nov we miss the 27 Nov sailing (CFS cut-off 23 Nov).
     *
The 04 Dec sailing arrives after your required date of 27 Dec.
  2.
Destination charges at Hamad Port (THC, D/O, delivery) are NOT included
     *
and are for consignee's account per local tariff.
  3.
Rates are excluding insurance.`;
    const x = priceCharges(readCharges(real), JOB);
    expect(x.warnings).toEqual(['With cargo ready 26 Nov we miss the 27 Nov sailing (CFS cut-off 23 Nov).', 'The 04 Dec sailing arrives after your required date of 27 Dec.']);
    expect(x.charge_notes).toEqual(['Destination charges are NOT included (for the consignee’s account).']);
    expect(x.charges.map((c) => [c.label, c.amount, !!c.part, c.total])).toEqual([['Ocean freight', 42, true, 315], ['BAF', 8, true, 60], ['All-in ocean freight', 50, false, 375]]);
    expect(sectionTotals(x.charges)).toEqual([{ section: 'freight', currency: 'USD', total: 375 }]); // the parts are not added on top of the all-in
  });
});

describe('messy real-world quotes: what is and is not the price', () => {
  const T = new Date('2026-11-16');
  const rq = (b: string, hint: Parameters<typeof heuristicQuote>[2] = { container_type: null, mode: null }) => heuristicQuote({ subject: 'RE: request', body: b }, T, hint) as unknown as { kind: string; currency: string; unit_amount: number; unit: string; confidence: string; notes: string | null; valid_until: string | null; transit_days: number | null; extras: { charges: Array<{ section: string; label: string; amount: number }> } } | null;
  it('the freight and local charges on ONE line: the freight is the price, the THC and the documents are other charges', () => {
    const q = rq('O/F: USD 1850/40HC + THC USD 180 + DOC USD 50. T/T 24 days. ETD 28 Nov. Valid 30 Nov.', { container_type: '40HC', mode: 'FCL' })!;
    expect(q).toMatchObject({ currency: 'USD', unit_amount: 1850, unit: 'per_container', transit_days: 24, valid_until: '2026-11-30', confidence: 'likely' });
    expect(q.extras.charges.map((c) => [c.section, c.label, c.amount])).toEqual([['freight', 'O/F', 1850], ['other', 'THC', 180], ['other', 'DOC', 50]]);
  });
  it('an expired earlier rate is not the price when a new one is given', () => {
    expect(rq('Our previous quote of USD 60/cbm has expired. New rate USD 65/cbm valid to 15 Dec.')).toMatchObject({ unit_amount: 65, valid_until: '2026-12-15' });
    expect(rq('Same as last time, USD 55/cbm.')).toMatchObject({ unit_amount: 55 }); // the only rate there is
  });
  it('a minimum is not a second price; a surcharge on top is said beside the rate, not hidden', () => {
    expect(rq('USD 55 w/m, min USD 55')).toMatchObject({ unit_amount: 55, unit: 'per_cbm', confidence: 'likely' });
    const pss = rq('Rate USD1,850/40HC subject to PSS USD 300/cntr from 1 Dec', { container_type: '40HC', mode: 'FCL' })!;
    expect(pss).toMatchObject({ unit_amount: 1850 });
    expect(pss.notes).toMatch(/PSS USD 300 on top of the rate/);
  });
  it('several options are flagged, never silently reduced to one; a dotted "3.700" is not guessed', () => {
    expect(rq('Option 1: MSC direct USD 2100/40HC 22 days\nOption 2: CMA via JEA USD 1850/40HC 30 days', { container_type: '40HC', mode: 'FCL' })).toMatchObject({ kind: 'options', options: [{ currency: 'USD', unit_amount: 2100, unit: 'per_container', unit_said: '40HC' }, { unit_amount: 1850, unit_said: '40HC' }] }); // the first is NOT taken
    expect(rq('All-in USD 3.700 per 40HC', { container_type: '40HC', mode: 'FCL' })).toMatchObject({ confidence: 'unsure', notes: expect.stringMatching(/could be 3.7 or 3700/) });
  });
  it('European decimals, and mails that are not a quote at all', () => {
    expect(rq('EUR 48,50 / cbm')).toMatchObject({ currency: 'EUR', unit_amount: 48.5 });
    for (const b of ['We will revert with rate tomorrow.', 'Please advise cargo dimensions and if stackable so we can quote.', 'Out of office until 20 Nov. For urgent matters call +82 51 555 0142.']) expect(rq(b), b).toBeNull();
    expect(rq('Sorry we do not have service on this lane.')).toBeNull();
  });
  it('HAULAGE: per trip or per truck, "QR", an all-inclusive figure, and a lone figure (marked to check); an hourly waiting charge is not the price', () => {
    const h = { container_type: null, mode: null, purpose: 'haulage' as const };
    expect(rq('We can do it for QAR 900 per trip, Hamad to Industrial Area.', h)).toMatchObject({ currency: 'QAR', unit_amount: 900 });
    expect(rq('Our price: 1,200 QAR / truck (40ft flatbed). Waiting after 2 hrs free: QAR 150/hr.', h)).toMatchObject({ currency: 'QAR', unit_amount: 1200 });
    expect(rq('QR 850 all inclusive', h)).toMatchObject({ currency: 'QAR', unit_amount: 850, unit: 'lump_sum' });
    expect(rq('Truck not available on 1 Dec, can do 2 Dec at QAR 1000.', h)).toMatchObject({ currency: 'QAR', unit_amount: 1000, unit: 'lump_sum', confidence: 'unsure' });
    expect(rq('950 riyals per container, valid this week.', h)).toBeNull(); // Qatari or Saudi riyals: not guessed, a person enters it
    expect(rq('Truck not available on 1 Dec, can do 2 Dec at QAR 1000.')).toBeNull(); // a lone figure is only taken as a price for haulage
  });
  it('amounts and dates as people write them', () => {
    expect(["1,850", "1.850,00", "1 850", "1'850", "12,5", "1,234,567.89"].map((a) => parseAmount(a))).toEqual([1850, 1850, 1850, 1850, 12.5, 1234567.89]);
    expect(['4-Dec-2026', '4 Dec 26', 'end Nov', 'end of November 2026', '1st December 2026', '15 Jan'].map((d) => parseLooseDate(d, T))).toEqual(['2026-12-04', '2026-12-04', '2026-11-30', '2026-11-30', '2026-12-01', '2027-01-15']);
    expect(['Friday', 'wk 49', 'asap'].map((d) => parseLooseDate(d, T))).toEqual([null, null, null]); // not guessed
    expect(rq('USD 55/cbm. EARLIEST : ETD 04 Dec (CFS cut-off Tue 01 Dec 12:00)')).toMatchObject({ unit_amount: 55 }); // "01 Dec 12:00" is not the year 2012
  });
});

describe('the customer’s answer to a quotation: only a plain yes moves the job', () => {
  const r = (b: string) => readReply({ subject: 'RE: Quotation', body: b }, null);
  it('a plain yes is accepted', async () => {
    for (const b of ['Please proceed.', 'Ok go ahead with booking', 'Approved. PO 4500123 attached.', 'Confirm', 'No problem, please proceed', 'Please proceed. When does it sail?', 'موافق، يرجى المتابعة']) expect(await r(b), b).toBe('accepted');
  });
  it('a refusal is declined, including "can’t accept"', async () => {
    for (const b of ['Not accepted', 'We will not proceed, thanks', "We can't accept this price", 'We cannot proceed with this.', 'We went with another forwarder.', 'غير موافق']) expect(await r(b), b).toBe('declined');
  });
  it('a yes with a condition, a counter-offer or price push-back is a question for a person, never an automatic yes or no', async () => {
    for (const b of ['We accept, but can you reduce by 5%?', 'Agreed subject to delivery by 20 Dec', 'Too expensive, can you do better?', 'OK only if you include insurance', 'Any discount for 2 containers?', 'Confirmed provided the rate includes THC']) expect(await r(b), b).toBe('question');
  });
  it('a mail that says nothing about the quotation is left for a person', async () => {
    for (const b of ['Noted, will revert', 'Pls hold, awaiting consignee confirmation', 'Thanks']) expect(await r(b), b).toBeNull();
  });
});

describe('what a customer’s mail on a job is: more ways of asking for a change, and a question is not a change', () => {
  const k = (b: string) => classifyByRules({ subject: 'RE: JOB-2026-0001', body: b, attachmentNames: [] }).kinds;
  it('changes asked for in plain words', () => {
    for (const b of ['Kindly revise consignee as attached', 'Hold cargo at port until further notice', 'Customer wants to add 2 more pallets', 'Wrong HS code on the draft, should be 8708.30', 'We need it earlier, can you airfreight part of it', 'Please delay the shipment by a week']) expect(k(b), b).toContain('amendment');
  });
  it('"Vessel delayed?" asks where things stand; it does not ask for a change', () => {
    expect(k('Vessel delayed?')).toEqual(['status_question']);
    expect(k('Is the shipment delayed again')).not.toContain('amendment');
  });
});

describe('the carrier’s answer: a condition is not a yes', () => {
  it('"we regret… needs LOI and USD 100 fee" is not a refusal and not agreed: it says what they need', () => {
    expect(readCarrierReply('We regret B/L already released, amendment needs LOI and USD 100 fee.')).toMatchObject({ verdict: 'unclear', fee: { amount: 100, currency: 'USD' }, needs: ['a letter of indemnity (LOI)'] });
    expect(readCarrierReply('We can amend once the full set of original B/L is surrendered.')).toMatchObject({ verdict: 'unclear', needs: ['the original B/Ls returned'] });
    expect(readCarrierReply('Can amend, no problem. Charges as per tariff.')).toMatchObject({ verdict: 'accepted', fee: null, needs: ['a fee per their tariff (amount not stated)'] });
    expect(readCarrierReply('Not possible after manifest submission.')).toMatchObject({ verdict: 'refused', needs: [] });
  });
});

describe('enquiries as customers write them (rules, no model)', () => {
  const csv = readFileSync(new URL('../../kernel/src/reference-data/unlocode.csv', import.meta.url), 'utf8');
  const ports = new PortIndex(parseCsv(csv).slice(1).map(([code, country, , name]) => ({ code: code!, country: country!, name: name! })));
  const ctx = { reader: null, ports, tenantCountry: 'QA', today: new Date('2026-11-16') };
  const mail = (body: string): MailText => ({ messageId: '<a@b>', from: 'sara@argus.example', fromName: 'Sara', to: ['sales@x'], subject: 'Rate request', body, date: new Date(), inReplyTo: [], references: [] });
  const rd = async (b: string) => (await readEnquiry(mail(b), ctx))!;
  it('a weight or volume given PER UNIT is multiplied by the units, and said as an assumption the customer sees', async () => {
    const a = await rd('Pls quote 2x40HC Busan to Hamad, auto parts, 18 tons each, ready 25 Nov, FOB.');
    expect(a).toMatchObject({ container_count: 2, container_type: '40HC', weight_kg: 36000, ready_date: '2026-11-25' });
    expect(a.assumptions.find((x) => x.field === 'weight_kg')).toMatchObject({ taken: { value: '36000' }, alternatives: [{ value: '18000', label: '18,000 kg in total' }] });
    const b = await rd('LCL 3 pallets 120x100x150cm each, 450 kg per pallet, Hamburg to Hamad. EXW.');
    expect(b).toMatchObject({ mode: 'LCL', weight_kg: 1350, volume_cbm: 5.4 }); // the volume worked out from the dimensions, and said
    expect(b.assumptions.map((x) => x.field).sort()).toEqual(['volume_cbm', 'weight_kg']);
    expect((await rd('LCL Busan to Hamad, 3,200 kg, 7.5 cbm')).assumptions.filter((x) => ['weight_kg', 'volume_cbm'].includes(x.field))).toEqual([]); // totals stay totals
  });
  it('"ready 26/11" is a day and a month', async () => {
    expect(await rd('Kindly quote for 7.5 CBM / 3,200 KGS brake pads ex Busan to Hamad Port, cargo ready 26/11, required at destination by 27 Dec.')).toMatchObject({ ready_date: '2026-11-26', required_by: '2026-12-27', weight_kg: 3200, volume_cbm: 7.5 });
  });
  it('what a person must check is flagged, never dropped: dangerous goods, reefer, two container sizes, two shipments, air', async () => {
    const f = (b: string) => enquiryFlags(b, ports);
    expect(f('Quote DG cargo class 3 UN1263 paint, 4 pallets, Jebel Ali to Hamad')[0]).toMatch(/Dangerous goods are mentioned/);
    expect(f('brake pads, non-DG, asbestos-free')).toEqual([]);
    expect(f('40ft reefer -18C frozen chicken')[0]).toMatch(/Temperature-controlled cargo/);
    expect(f('Need rate for 1 x 20GP + 1 x 40HC from Shanghai to Doha')[0]).toMatch(/More than one container size is asked for \(1 x 20GP, 1 x 40HC\)/);
    expect(f('Rate for 1x40HC Busan-Hamad and also 1x20GP Qingdao-Hamad please').join(' ')).toMatch(/More than one route is asked for \(Busan to Hamad; Qingdao to Hamad\)/);
    expect(f('Please quote airfreight 250 kg from Busan to Doha')).toEqual([]); // air is read as an AIR job now (enquiry-air-road.unit.test.ts), not flagged as sea
    expect(f('LCL from Busan to Hamad, 3 cbm')).toEqual([]);
    expect((await rd('Need rate for 1 x 20GP + 1 x 40HC from Shanghai to Hamad. CIF.')).flags![0]).toMatch(/More than one container size/); // on the reading itself
  });
  it('someone plainly asking for a price is put in front of a person even when the rules cannot place it', () => {
    const m = (b: string) => mightBeEnquiry({ from: 'a@b.example', subject: 'Enquiry', body: b }, ports);
    expect(m('Can you ship a 40ft reefer -18C frozen chicken from Santos to Hamad?')).toMatch(/asks for a price/);
    expect(m('RFQ: 500 cartons, 12 kg each, Mumbai - Nhava Sheva to Santos')).toMatch(/names no port in our table|could not be read/);
    expect(m('Thanks for the update, have a nice weekend.')).toBeNull();
    expect(m('Our newsletter: container rates are up this week. Unsubscribe here.')).toBeNull();
  });
});

describe('the compared price follows the Incoterm; a quote missing a needed part is incomplete, never cheaper', () => {
  const same = (a: number, c: string) => (c === 'USD' ? a : c === 'KRW' ? Math.round(a / 14) / 100 : null);
  const han = priceCharges(readCharges(HAN), JOB);
  const full = priceCharges(readCharges(`All-in ocean freight USD 50.00 / W/M x 7.5 = USD 375.00
ORIGIN CHARGES
THC USD 105 / shipment
DESTINATION CHARGES
THC and D/O USD 120 / shipment`), JOB);
  it('which parts each Incoterm needs', () => {
    expect(neededComponents('EXW').needs).toEqual(['origin', 'freight', 'destination']);
    expect(neededComponents('fob').needs).toEqual(['freight', 'destination']);
    expect(neededComponents('FCA').needs).toEqual(['freight', 'destination']);
    expect(neededComponents('CIF').needs).toEqual(['destination']);
    expect(neededComponents('CFR').needs).toEqual(['destination']);
    expect(neededComponents(null)).toMatchObject({ needs: ['freight'], rule: expect.stringMatching(/No Incoterm/) });
    expect(neededComponents('DAP')).toMatchObject({ needs: ['freight'], rule: expect.stringMatching(/no rule for this Incoterm/) });
  });
  it('a complete quote: EXW adds origin + freight + destination, FOB freight + destination, CIF destination only', () => {
    const f = { amount: 375, currency: 'USD' };
    expect(comparedPrice('EXW', f, full, same)).toMatchObject({ total: 600, incomplete: [] });
    expect(comparedPrice('FOB', f, full, same)).toMatchObject({ total: 495, incomplete: [] });
    expect(comparedPrice('CIF', f, full, same)).toMatchObject({ total: 120, incomplete: [] });
  });
  it('Han River under FOB: the destination charges are not quoted, so it is INCOMPLETE (the partner even says so)', () => {
    const c = comparedPrice('FOB', { amount: 375, currency: 'USD' }, han, same);
    expect(c).toMatchObject({ total: 375, incomplete: ['Incomplete: no destination charges quoted (the partner says they are not included) and none in our destination tariff'] });
    expect(c.parts).toEqual([{ component: 'freight', amount: 375 }, { component: 'destination', amount: null }]);
    expect(comparedPrice('EXW', { amount: 375, currency: 'USD' }, han, same)).toMatchObject({ total: 555, incomplete: [expect.stringMatching(/no destination charges/)] }); // origin 180 + freight 375, still incomplete
  });
  it('an incomplete quote is never the suggestion, however low its figure; a price entered by hand is taken as the whole price', () => {
    const q = (id: string, compared: number, incomplete: string[] = []) => ({ id, partner_id: id, currency: 'USD', total_amount: compared, transit_days: 20, etd: null, valid_until: null, compared, incomplete });
    const r = rankQuotes([q('cheap-but-incomplete', 375, ['Incomplete: no destination charges quoted']), q('complete', 495)], { ready_date: null, required_by: null }, '2026-11-16', 'USD', new Map());
    expect(r.best!.quote.id).toBe('complete');
    expect(r.ranked.map((x) => [x.quote.id, x.eligible])).toEqual([['complete', true], ['cheap-but-incomplete', false]]);
    expect(rankQuotes([q('a', 375, ['Incomplete: no destination charges quoted'])], { ready_date: null, required_by: null }, '2026-11-16', 'USD', new Map()).best).toBeNull();
    expect(comparedPrice('FOB', { amount: 520, currency: 'USD' }, { charges: [], charge_notes: [] }, same, true)).toMatchObject({ total: 520, incomplete: [] });
  });
  it('the rate basis is kept as the partner wrote it', () => {
    expect((read(HAN) as { unit_said?: string }).unit_said).toBe('W/M');
    expect((read('USD 1850 per 40HC all in') as { unit_said?: string }).unit_said).toBe('40HC');
    expect((heuristicQuote({ subject: '', body: 'QAR 900 per trip' }, new Date('2026-11-16'), { container_type: null, mode: null, purpose: 'haulage' }) as { unit_said?: string }).unit_said).toBe('trip');
    expect(han.charges.map((c) => c.basis_said)).toEqual(['W/M', 'W/M', 'B/L', 'shipment']);
  });
});

describe('schemas sent to the model stay inside what the API accepts', () => {
  // The API refuses a schema with more than 16 optional (union-typed) fields. The enquiry schema once had 19: every live read failed, silently.
  const unions = (schema: unknown): number => {
    let n = 0;
    const walk = (o: unknown) => { if (!o || typeof o !== 'object') return; const r = o as Record<string, unknown>; if (Array.isArray(r.anyOf) || Array.isArray(r.oneOf) || Array.isArray(r.type)) n++; for (const v of Object.values(r)) (Array.isArray(v) ? v : [v]).forEach(walk); };
    walk(schema);
    return n;
  };
  it('enquiry and partner-quote schemas have at most 16 optional fields', () => {
    expect(unions(ENQUIRY_SCHEMA)).toBeLessThanOrEqual(16);
    expect(unions(QUOTE_SCHEMA)).toBeLessThanOrEqual(16);
    expect(unions(ENQUIRY_SCHEMA)).toBeGreaterThan(10); // the counter really counts
  });
});

describe('a quotation laid out as a table (a PDF or a Word file), with no colons', () => {
  const table = [
    'Quotation   GB-2611-0482', 'Date   24 November 2026', 'Route   Ningbo (CNNGB) to Hamad Port (QAHMD)', 'Service   Via Jebel Ali transhipment, weekly', 'Carrier   MSC',
    "Equipment   40' High Cube", 'Transit time   24 days', 'ETD Ningbo   14 December 2026', "Ocean freight   USD 1,850 per 40'HC", 'Validity   Valid until 31 December 2026',
  ].join('\n');
  it('reads the price, the carrier, the transit time, the ETD and the validity', () => {
    const q = heuristicQuote({ subject: 'Re: [JOB-2026-0013] Rate request', body: 'Please find our quotation attached.', attachments: `[q.pdf]\n${table}` }, new Date('2026-11-24'), { purpose: 'freight', container_type: '40HC', mode: 'FCL' });
    expect(q).toMatchObject({ kind: 'quote', currency: 'USD', unit_amount: 1850, unit: 'per_container', carrier: 'MSC', transit_days: 24, etd: '2026-12-14', valid_until: '2026-12-31' });
  });
  it('does not take a sentence that starts with the word carrier for a carrier', () => {
    const q = heuristicQuote({ subject: 'Rate', body: "Ocean freight USD 1,850 per 40'HC\nCarrier will confirm the vessel after booking." }, new Date('2026-11-24'), { purpose: 'freight', container_type: '40HC', mode: 'FCL' });
    expect(q && q.kind === 'quote' ? q.carrier : 'not a quote').toBeNull();
  });
});

describe('the container size flag', () => {
  const flags = (text: string) => enquiryFlags(text, new PortIndex([]));
  const sizeFlag = (text: string) => flags(text).some((f) => /More than one container size/.test(f));
  it('does not fire when one container is written twice, with and without its type', () => {
    expect(sizeFlag("Subject: Rate request: 2 x 40'HC porcelain tiles\nEquipment: 2 x 40' High Cube")).toBe(false);
    expect(sizeFlag("We need 2 x 40' for tiles. Equipment: 2 x 40HC")).toBe(false);
  });
  it('still fires for two different sizes, or two different types of one size', () => {
    expect(sizeFlag('1 x 20GP and 1 x 40HC please')).toBe(true);
    expect(sizeFlag('2 x 40HC and 2 x 40GP')).toBe(true);
    expect(sizeFlag("2 x 40' high cube and 1 x 40' standard")).toBe(true);
  });
});

describe('the quotation email says how long the journey is and when it sails, when the partner said so', () => {
  const job = { reference: 'JOB-2026-0014', origin_country: 'CN', origin_port: 'Ningbo', destination_country: 'QA', destination_port: 'Hamad', mode: 'FCL', container_type: '40HC', container_count: 2, commodity: 'Tiles', incoterm: 'FOB' } as never;
  it('adds the transit time and the sailing date after the price', () => {
    const m = customerQuoteMessage(job, { currency: 'USD', sell_amount: 4897.85, valid_until: '2026-11-30', transit_days: 24, etd: '2026-12-14' }, 'Demo Forwarder', 'Khalid');
    const lines = m.body.split('\n');
    const at = lines.findIndex((l) => l.startsWith('Total freight charge'));
    expect(lines.slice(at, at + 4)).toEqual(['Total freight charge: USD 4,897.85', 'Transit time: about 24 days', "Estimated sailing: 14 Dec 2026, subject to the carrier's schedule", 'This quotation is valid until 30 Nov 2026.']);
  });
  it('leaves both lines out when the partner gave neither', () => {
    const m = customerQuoteMessage(job, { currency: 'USD', sell_amount: 100, valid_until: null }, 'Demo Forwarder', null);
    expect(m.body).not.toMatch(/Transit time|Estimated sailing/);
  });
});
