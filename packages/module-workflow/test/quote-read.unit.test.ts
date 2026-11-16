import { describe, expect, it } from 'vitest';
import { heuristicQuote, stripQuoted } from '../src/sales/quotes.ts';
import { readCarrierReply } from '../src/sales/late-ops.ts';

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
    expect((read(PACIFIC) as { notes: string }).notes).toMatch(/Dest chgs not incl/);
  });
  it('local charges (THC, documents, CFS) are not taken as the freight', () => {
    expect(read('Origin local chgs: THC USD 12/cbm, DOC USD 40/BL.\nO/F USD 70/cbm all-in')).toMatchObject({ unit_amount: 70 });
  });
  it('parts with no total are added up and marked uncertain; unrelated different prices are flagged, never silently taken', () => {
    expect(read('O/F USD 46/cbm\nBAF USD 9/cbm')).toMatchObject({ unit_amount: 55, confidence: 'unsure', notes: expect.stringMatching(/Added up the parts/) });
    expect(read('Option A USD 90/cbm\nOption B USD 80/cbm')).toMatchObject({ confidence: 'unsure', notes: expect.stringMatching(/several prices/) });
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
    expect(read(han)).toMatchObject({ kind: 'quote', currency: 'USD', unit_amount: 50, unit: 'per_cbm', transit_days: 30, etd: '2026-12-04', valid_until: '2026-11-30' });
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
