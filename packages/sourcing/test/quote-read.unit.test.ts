import { describe, expect, it } from 'vitest';
import { heuristicQuote, priceCharges, readCharges, sectionTotals, type ChargeLine } from '../src/quote/index.ts';
import type { Mode, PartnerQuoteRead } from '../src/contracts.ts';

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
const TODAY = new Date('2026-11-16');
const lane = (mode: Mode = 'LCL', equipment: Record<string, unknown> = {}) => ({ mode, equipment });
const read = (b: string, l = lane('LCL', { cbm: 7.5, kg: 3200 })) => heuristicQuote({ subject: 'RE: Rate request Busan-Hamad LCL // JOB-2026-0001', body: b }, TODAY, l);
const quote = (b: string, l = lane('LCL', { cbm: 7.5, kg: 3200 })) => { const r = read(b, l); if (r?.kind !== 'quote') throw new Error(`not a quote: ${JSON.stringify(r)}`); return r; };

describe('a partner quote that lists the freight in parts and then a total', () => {
  it('takes the all-in total, not the first part, and reads transit, validity, ETD and the conditions', () => {
    expect(read(PACIFIC)).toMatchObject({ kind: 'quote', currency: 'USD', unit_amount: 55, unit: 'per_cbm', transit_days: 22, etd: '2026-12-01', valid_until: '2026-12-15', carrier: 'HMM', confidence: 'likely', read_by: 'rules' });
    expect(quote(PACIFIC).notes).toMatch(/subj to space.*palletized/s);
    expect(quote(PACIFIC).charge_notes).toContain('Destination charges are NOT included.');
  });
  it('local charges (THC, documents, CFS) are not taken as the freight', () => {
    expect(read('Origin local chgs: THC USD 12/cbm, DOC USD 40/BL.\nO/F USD 70/cbm all-in')).toMatchObject({ unit_amount: 70 });
  });
  it('parts with no total are added up and marked uncertain; unrelated different prices are flagged, never silently taken', () => {
    expect(read('O/F USD 46/cbm\nBAF USD 9/cbm')).toMatchObject({ unit_amount: 55, confidence: 'unsure', notes: expect.stringMatching(/Added up the parts/) });
    expect(read('Option A USD 90/cbm\nOption B USD 80/cbm')).toMatchObject({ kind: 'options', options: [{ unit_amount: 90, label: 'Option A USD 90/cbm' }, { unit_amount: 80 }] });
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
    expect(read(han)).toMatchObject({ kind: 'quote', currency: 'USD', unit_amount: 50, unit: 'per_cbm', transit_days: 32, etd: '2026-12-04', valid_until: '2026-11-30', unit_said: 'W/M' });
    expect(read('Rate: USD 60 per R/T')).toMatchObject({ unit_amount: 60, unit: 'per_cbm' });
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
    expect(sectionTotals(x.charges)).toEqual([{ section: 'freight', currency: 'USD', total: 375 }, { section: 'origin', currency: 'USD', total: 180 }]);
    expect(x.charge_notes).toEqual(['Origin local charges are for the shipper’s account.', 'Destination charges are NOT included (for the consignee’s account).']);
  });
  it('Han River: the partner says the sailing misses the required date; kept as a warning, wrapped sentences read whole', () => {
    expect(readCharges(HAN).warnings).toEqual([
      'With cargo ready 26 Nov we miss the 27 Nov sailing (CFS cut-off 23 Nov).',
      'The 04 Dec sailing arrives after your required date of 27 Dec.',
      'Even the 27 Nov sailing would arrive around 29 Dec.',
      'If the 27 Dec date is firm, LCL will not make it.',
      'Rates are subject to space and carrier acceptance at time of booking and to any GRI / PSS announced by the carrier before sailing.', // a "subject to" caveat is a warning (Round 4 rule change)
    ]);
  });
  it('Han River: the LONGER end of "30-32 days" is the transit time, and the conditions do not repeat the charge lines', () => {
    const q = quote(HAN);
    expect(q).toMatchObject({ unit_amount: 50, unit: 'per_cbm', transit_days: 32, routing: 'via_hub', via_port: 'Jebel Ali' });
    expect(q.charges).toHaveLength(4);
    expect(q.warnings).toHaveLength(5);
    expect(q.notes).toMatch(/subject to space/);
    expect(q.notes).toMatch(/Minimum charge applies below 2 cbm/);
    expect(q.notes).toMatch(/excluding insurance/);
    expect(q.notes).not.toMatch(/ORIGIN LOCAL CHARGES/);
  });
  it('Pacific: parts (O/F, BAF) are shown under the all-in line, not added on top; inline origin charges in two currencies', () => {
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
  it('weight or measure: dense cargo is charged on the weight in tonnes, not the volume; 1 cbm minimum', () => {
    expect(priceCharges(readCharges('Ocean freight USD 50 / W/M'), { volume_cbm: 2, weight_kg: 5000, container_count: null }).charges[0]!.total).toBe(250);
    expect(priceCharges(readCharges('Ocean freight USD 50 / W/M'), { volume_cbm: 0.4, weight_kg: 200, container_count: null }).charges[0]!.total).toBe(50);
  });
  it('the new bases: per kg, per truck, per pallet and per AWB are read and priced on this job', () => {
    const x = priceCharges(readCharges('Air freight USD 3.20 / kg\nHandling fee USD 45 / AWB'), { ...JOB, weight_kg: 250, chargeable_kg: 300 });
    expect(x.charges.map((c) => [c.label, c.basis, c.said, c.total])).toEqual([['Air freight', 'per_kg', 'kg', 960], ['Handling fee', 'per_awb', 'AWB', 45]]);
    const t = priceCharges(readCharges('Freight rate QAR 900 per truck\nO/F QAR 40 per pallet'), { ...JOB, trucks: 2, pallets: 6 });
    expect(t.charges.map((c) => [c.basis, c.total])).toEqual([['per_truck', 1800], ['per_pallet', 240]]);
    // no truck count is NOT one truck: the charge has no total and the note says to ask or enter it (a total the partner wrote still stands)
    const none = priceCharges(readCharges('Freight rate QAR 900 per truck\nO/F QAR 40 per pallet'), { ...JOB, trucks: null, pallets: 6 });
    expect(none.charges.map((c) => [c.basis, c.total])).toEqual([['per_truck', null], ['per_pallet', 240]]);
    expect(none.qty_notes).toEqual([{ code: 'charge_qty_missing', params: { label: 'Freight rate', what: 'truck_count' }, section: 'freight' }]);
    expect(sectionTotals(none.charges).find((x) => x.total === 900)).toBeUndefined();
    expect(priceCharges(readCharges('Freight rate QAR 900 per truck = QAR 1800'), { ...JOB, trucks: null }).charges[0]!.total).toBe(1800);
  });
  it('round 3.0: a quantity the RFQ does not state is ASKED, never assumed: per container, per kg, per pallet and per cbm with no figure are not worked out and a note asks a person; a quantity or total the partner wrote still stands', () => {
    const none = { volume_cbm: null, weight_kg: null, container_count: null, chargeable_kg: null, trucks: null, pallets: null };
    const x = priceCharges(readCharges('THC USD 120 per container\nAir freight USD 3.20 / kg\nHandling USD 8 per pallet\nCFS USD 20 / W/M\nDOC USD 40 / BL'), none);
    expect(x.charges.map((c) => [c.basis, c.total])).toEqual([['per_container', null], ['per_kg', null], ['per_pallet', null], ['per_cbm', null], ['per_bl', 40]]);
    expect(x.qty_notes.map((n) => n.params.what)).toEqual(['container_count', 'weight', 'pallet_count', 'volume_and_weight']);
    expect(x.qty_notes.every((n) => n.code === 'charge_qty_missing')).toBe(true);
    expect(sectionTotals(x.charges).reduce((t, s) => t + s.total, 0)).toBe(40);                      // nothing priced for "one" of anything
    // the partner's own quantity or total stands
    expect(priceCharges(readCharges('THC USD 120 per container x 2'), none).charges[0]!.total).toBe(240);
    expect(priceCharges(readCharges('THC USD 120 per container = USD 360'), none).charges[0]!.total).toBe(360);
    // stated quantities are used as before, with no note
    const y = priceCharges(readCharges('THC USD 120 per container\nAir freight USD 3.20 / kg\nHandling USD 8 per pallet'), { ...none, container_count: 2, weight_kg: 100, pallets: 3 });
    expect(y.charges.map((c) => c.total)).toEqual([240, 320, 24]); expect(y.qty_notes).toEqual([]);
  });
  it('round 3.0: the W/M minimum of 1 cbm stays and is SAID when it applies (both figures stated)', () => {
    const small = priceCharges(readCharges('CFS USD 20 / W/M'), { volume_cbm: 0.4, weight_kg: 200, container_count: null });
    expect(small.charges[0]!.total).toBe(20);
    expect(small.qty_notes).toEqual([{ code: 'lcl_minimum', params: { label: 'CFS', wm: '0.4' }, section: 'other' }]);
  });
  it('owner 2026-12-08: a W/M line needs BOTH the volume and the weight: one of them alone is never enough (the other is never 0); the note names what is missing and says W/M needs both', () => {
    const vol = priceCharges(readCharges('CFS USD 20 / W/M'), { volume_cbm: 3, weight_kg: null, container_count: null, mode: 'LCL' });
    expect(vol.charges[0]!.total).toBeNull();
    expect(vol.qty_notes).toEqual([{ code: 'charge_qty_missing', params: { label: 'CFS', what: 'weight', basis: 'wm' }, section: 'other' }]);
    const wt = priceCharges(readCharges('CFS USD 20 / W/M'), { volume_cbm: null, weight_kg: 500, container_count: null, mode: 'LCL' });
    expect(wt.charges[0]!.total).toBeNull();
    expect(wt.qty_notes).toEqual([{ code: 'charge_qty_missing', params: { label: 'CFS', what: 'volume', basis: 'wm' }, section: 'other' }]);
    // on LCL a line the partner wrote "per cbm" is W/M too (as the rate sheets and the tariff charge LCL per cbm)
    expect(priceCharges(readCharges('CFS USD 20 / cbm'), { volume_cbm: 3, weight_kg: null, container_count: null, mode: 'LCL' }).qty_notes[0]!.params).toMatchObject({ what: 'weight', basis: 'wm' });
    // the partner's own quantity or total still stands
    expect(priceCharges(readCharges('CFS USD 20 / W/M = USD 60'), { volume_cbm: 3, weight_kg: null, container_count: null, mode: 'LCL' }).charges[0]!.total).toBe(60);
    // both stated: the greater of cbm and tonnes, as before
    expect(priceCharges(readCharges('CFS USD 20 / W/M'), { volume_cbm: 3, weight_kg: 5000, container_count: null, mode: 'LCL' }).charges[0]!.total).toBe(100);
  });
  it('owner 2026-12-08: a plain per-cbm line off LCL needs the volume and is charged on it; a per-kg line needs the weight; W/M in the partner\'s words is W/M in any mode', () => {
    const fcl = { volume_cbm: 12, weight_kg: null, container_count: 1, mode: 'FCL' };
    expect(priceCharges(readCharges('Handling USD 5 / cbm'), fcl)).toMatchObject({ charges: [{ total: 60 }], qty_notes: [] });
    expect(priceCharges(readCharges('Handling USD 5 / cbm'), { ...fcl, volume_cbm: 12, weight_kg: 30000 }).charges[0]!.total).toBe(60);   // the volume, not W/M
    expect(priceCharges(readCharges('Handling USD 5 / cbm'), { ...fcl, volume_cbm: null, weight_kg: 9000 }).qty_notes).toEqual([{ code: 'charge_qty_missing', params: { label: 'Handling', what: 'volume' }, section: 'other' }]);
    expect(priceCharges(readCharges('Handling USD 0.10 / kg'), { ...fcl, weight_kg: null }).qty_notes[0]!.params.what).toBe('weight');
    expect(priceCharges(readCharges('CFS USD 20 / W/M'), { ...fcl, volume_cbm: 12, weight_kg: null }).qty_notes[0]!.params).toMatchObject({ what: 'weight', basis: 'wm' });
  });
  it('prose with amounts that is not a charge line is left alone; the word "try" is not the lira', () => {
    expect(readCharges('We shipped 3,200 kg last time.\nThe cargo value is USD 40,000.').charges).toEqual([]);
    expect(readCharges('Freight: we try 500 per container').charges).toEqual([]);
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
    expect(x.charges.map((c: ChargeLine) => [c.label, c.amount, !!c.part, c.total])).toEqual([['Ocean freight', 42, true, 315], ['BAF', 8, true, 60], ['All-in ocean freight', 50, false, 375]]);
    expect(sectionTotals(x.charges)).toEqual([{ section: 'freight', currency: 'USD', total: 375 }]);
  });
});

describe('messy real-world quotes: what is and is not the price', () => {
  const rq = (b: string, l = lane('LCL', { cbm: 7.5, kg: 3200 })) => read(b, l) as (PartnerQuoteRead & { kind: 'quote' }) | null;
  const FCL = lane('FCL', { container_type: '40HC', count: 2 });
  it('the freight and local charges on ONE line: the freight is the price, the THC and the documents are other charges', () => {
    const q = rq('O/F: USD 1850/40HC + THC USD 180 + DOC USD 50. T/T 24 days. ETD 28 Nov. Valid 30 Nov.', FCL)!;
    expect(q).toMatchObject({ currency: 'USD', unit_amount: 1850, unit: 'per_container', transit_days: 24, valid_until: '2026-11-30', confidence: 'likely' });
    expect(q.charges.map((c) => [c.section, c.label, c.amount])).toEqual([['freight', 'O/F', 1850], ['other', 'THC', 180], ['other', 'DOC', 50]]);
  });
  it('an expired earlier rate is not the price when a new one is given', () => {
    expect(rq('Our previous quote of USD 60/cbm has expired. New rate USD 65/cbm valid to 15 Dec.')).toMatchObject({ unit_amount: 65, valid_until: '2026-12-15' });
    expect(rq('Same as last time, USD 55/cbm.')).toMatchObject({ unit_amount: 55 });
  });
  it('a minimum is not a second price; a surcharge on top is said beside the rate, not hidden', () => {
    expect(rq('USD 55 w/m, min USD 55')).toMatchObject({ unit_amount: 55, unit: 'per_cbm', confidence: 'likely' });
    const pss = rq('Rate USD1,850/40HC subject to PSS USD 300/cntr from 1 Dec', FCL)!;
    expect(pss).toMatchObject({ unit_amount: 1850 });
    expect(pss.notes).toMatch(/PSS USD 300 on top of the rate/);
  });
  it('several options are flagged, never silently reduced to one; a dotted "3.700" is not guessed', () => {
    expect(read('Option 1: MSC direct USD 2100/40HC 22 days\nOption 2: CMA via JEA USD 1850/40HC 30 days', FCL)).toMatchObject({ kind: 'options', options: [{ currency: 'USD', unit_amount: 2100, unit: 'per_container', unit_said: '40HC' }, { unit_amount: 1850, unit_said: '40HC' }] });
    // "3.700" is 3.7 or 3,700: both are offered as a choice and NOTHING is taken (Round 4 rule change)
    expect(read('All-in USD 3.700 per 40HC', FCL)).toMatchObject({ kind: 'options', reason: 'ambiguous_figure', options: [{ unit_amount: 3.7, label: '3.700 (three point seven)' }, { unit_amount: 3700, label: '3,700 (three thousand seven hundred)' }] });
  });
  it('European decimals, and mails that are not a quote at all', () => {
    expect(rq('EUR 48,50 / cbm')).toMatchObject({ currency: 'EUR', unit_amount: 48.5 });
    for (const b of ['We will revert with rate tomorrow.', 'Please advise cargo dimensions and if stackable so we can quote.', 'Out of office until 20 Nov. For urgent matters call +82 51 555 0142.', 'Sorry we do not have service on this lane.']) expect(rq(b), b).toBeNull();
  });
  it('currencies beyond the Gulf: EGP, THB, AUD, ZAR and the rest of the list are read', () => {
    expect(rq('Rate EGP 12,000 per 40HC all-in', FCL)).toMatchObject({ currency: 'EGP', unit_amount: 12000 });
    expect(rq('THB 900 / cbm', lane('LCL', { cbm: 3, kg: 900 }))).toMatchObject({ currency: 'THB', unit_amount: 900, unit: 'per_cbm' });
    expect(rq('We will try 500 per container next week', FCL)).toBeNull();
  });
  it('a price per truck or per trip: "QR", an all-inclusive figure; an hourly waiting charge is not the price; a lone figure is NOT taken', () => {
    const ftl = lane('FTL', { trucks: 2 });
    expect(rq('We can do it for QAR 900 per trip, Hamad to Industrial Area.', ftl)).toMatchObject({ currency: 'QAR', unit_amount: 900, unit: 'per_truck', unit_said: 'trip' });
    expect(rq('Our price: 1,200 QAR / truck (40ft flatbed). Waiting after 2 hrs free: QAR 150/hr.', ftl)).toMatchObject({ currency: 'QAR', unit_amount: 1200, unit: 'per_truck' });
    expect(rq('QR 850 all inclusive', ftl)).toMatchObject({ currency: 'QAR', unit_amount: 850, unit: 'lump_sum' });
    expect(rq('Truck not available on 1 Dec, can do 2 Dec at QAR 1000.', ftl)).toBeNull();
    expect(rq('950 riyals per container, valid this week.', ftl)).toBeNull();
  });
  it('"01 Dec 12:00" is not the year 2012', () => {
    expect(rq('USD 55/cbm. EARLIEST : ETD 04 Dec (CFS cut-off Tue 01 Dec 12:00)')).toMatchObject({ unit_amount: 55 });
  });
});

describe('a quotation laid out as a table (a PDF or a Word file), with no colons', () => {
  const table = [
    'Quotation   GB-2611-0482', 'Date   24 November 2026', 'Route   Ningbo (CNNGB) to Hamad Port (QAHMD)', 'Service   Via Jebel Ali transhipment, weekly', 'Carrier   MSC',
    "Equipment   40' High Cube", 'Transit time   24 days', 'ETD Ningbo   14 December 2026', "Ocean freight   USD 1,850 per 40'HC", 'Validity   Valid until 31 December 2026',
  ].join('\n');
  it('reads the price, the carrier, the transit time, the ETD, the validity and the stated routing', () => {
    const q = heuristicQuote({ subject: 'Re: [JOB-2026-0013] Rate request', body: 'Please find our quotation attached.', attachments: `[q.pdf]\n${table}` }, new Date('2026-11-24'), lane('FCL', { container_type: '40HC', count: 2 }));
    expect(q).toMatchObject({ kind: 'quote', currency: 'USD', unit_amount: 1850, unit: 'per_container', carrier: 'MSC', transit_days: 24, etd: '2026-12-14', valid_until: '2026-12-31', routing: 'via_hub', via_port: 'Jebel Ali' });
  });
  it('a rate sheet with a row per container size is read for the size asked for, marked unsure', () => {
    const sheet = 'Rates in USD\n20GP   1,400\n40HC   2,200\n';
    expect(heuristicQuote({ subject: 'rates', body: sheet }, TODAY, lane('FCL', { container_type: '40HC', count: 1 }))).toMatchObject({ unit_amount: 2200, unit: 'per_container', confidence: 'unsure' });
    expect(heuristicQuote({ subject: 'rates', body: sheet }, TODAY, lane('FCL', {}))).toBeNull();
  });
  it('does not take a sentence that starts with the word carrier for a carrier', () => {
    const q = heuristicQuote({ subject: 'Rate', body: "Ocean freight USD 1,850 per 40'HC\nCarrier will confirm the vessel after booking." }, new Date('2026-11-24'), lane('FCL', { container_type: '40HC', count: 1 }));
    expect(q && q.kind === 'quote' ? q.carrier : 'not a quote').toBeNull();
  });
  it('the rate basis is kept as the partner wrote it', () => {
    expect(quote(HAN).unit_said).toBe('W/M');
    expect(quote('USD 1850 per 40HC all in', lane('FCL', { container_type: '40HC', count: 1 })).unit_said).toBe('40HC');
  });
});

describe('round 5.0 (docs/records/DESTINATION-CHARGES.md): a destination heading with no amount that SAYS the charges are included is not a "not included" note', () => {
  it('"Destination charges included" leaves no note; "not included", "for consignee account" and a bare heading still do', () => {
    expect(readCharges('O/F USD 1500 per 40HC\nDestination charges included\n').charge_notes).toEqual([]);
    expect(readCharges('O/F USD 1500 per 40HC\nDestination charges: inclusive\n').charge_notes).toEqual([]);
    expect(readCharges('O/F USD 1500 per 40HC\nDestination charges not included\n').charge_notes).toEqual(['Destination charges are NOT included.']);
    expect(readCharges('O/F USD 1500 per 40HC\nDestination charges for consignee account\n').charge_notes).toEqual(['Destination charges are NOT included (for the consignee’s account).']);
    expect(readCharges('O/F USD 1500 per 40HC\nDestination charges:\n').charge_notes).toEqual(['Destination charges are NOT included.']);
  });
});
