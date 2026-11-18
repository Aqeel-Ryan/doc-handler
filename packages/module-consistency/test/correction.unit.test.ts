import { describe, expect, it } from 'vitest';
import { correctionMessage, deadlineZone, fmtDeadline, knownTo, problemSentence, type ProblemFacts } from '../src/findings/correction.ts';

const now = new Date('2026-08-20T00:00:00Z');
const weight: ProblemFacts = {
  fieldPath: 'cargo.gross_weight_kg',
  subject: { docType: 'packing_list', docNo: 'PL-44482', raw: '27,240.00', num: 27240 },
  others: [
    { docType: 'commercial_invoice', raw: '27,800.00 kg', num: 27800 },
    { docType: 'booking_confirmation', raw: '27,800.00 kg', num: 27800 },
    { docType: 'customs_declaration', raw: '27,800.00 kg', num: 27800 },
    { docType: 'arrival_notice', raw: '27,800.00 kg', num: 27800 },
    { docType: 'draft_bill_of_lading', raw: '27,800.00 kg', num: 27800 },
  ],
};
const base = {
  recipientRole: 'shipper', reference: 'MRS-4448', senderName: 'Aisha Rahman', now,
  refs: { invoiceNo: 'INV-44482', bookingNo: 'COSU6244801', blNo: null }, deadline: null, problems: [weight],
};

describe('correction request to the party that issued the document', () => {
  it('reads like the owner’s target message', () => {
    const m = correctionMessage(base);
    expect(m.subject).toBe('Packing list PL-44482: gross weight to correct (invoice INV-44482)');
    expect(m.body).toBe([
      'Hello,', '',
      'For invoice INV-44482, booking COSU6244801: the packing list shows a gross weight of 27,240.00 kg, while your commercial invoice and the booking confirmation show 27,800.00 kg.', '',
      'Please send a corrected packing list, or reply if 27,240.00 kg is the right weight.', '',
      'Thank you,', 'Aisha Rahman', 'Our ref: MRS-4448',
    ].join('\n'));
  });

  it('never cites a document the recipient does not see (customs declaration, arrival notice to a shipper)', () => {
    const only = { ...weight, others: weight.others.filter((o) => ['customs_declaration', 'arrival_notice'].includes(o.docType)) };
    const s = problemSentence('shipper', only);
    expect(s).not.toMatch(/customs|arrival/);
    expect(s).toBe('the packing list shows a gross weight of 27,240.00 kg, while the other shipment documents show 27,800.00 kg');
    expect(knownTo('shipper', 'customs_declaration')).toBeNull();
    expect(knownTo('shipper', 'commercial_invoice')).toBe('issued');
    expect(knownTo('shipper', 'booking_confirmation')).toBe('received');
  });

  it('adds the deadline only when code has one still ahead', () => {
    const ahead = correctionMessage({ ...base, deadline: { at: new Date('2026-08-30T02:00:00Z'), tz: 'Asia/Shanghai' } });
    expect(ahead.body).toContain('We need it before 30 Aug 2026, 10:00.');
    const passed = correctionMessage({ ...base, deadline: { at: new Date('2026-08-01T02:00:00Z'), tz: 'Asia/Shanghai' } });
    expect(passed.body).not.toContain('We need it');
  });

  it('no tolerance or percentage, a unit on every number', () => {
    const m = correctionMessage(base);
    expect(m.body).not.toMatch(/%|tolerance/);
    for (const n of m.body.match(/\d[\d,]*\.\d+\b(?! ?kg)/g) ?? []) throw new Error(`number without a unit: ${n}`);
  });

  it('several problems for one party are one message, theirs first, ours last', () => {
    const count: ProblemFacts = {
      fieldPath: 'cargo.package_count', subject: { docType: 'packing_list', docNo: 'PL-44482', raw: '604 Pallets', num: 604 },
      others: [{ docType: 'commercial_invoice', raw: '640 Pallets', num: 640 }],
    };
    const m = correctionMessage({ ...base, problems: [weight, count] });
    expect(m.subject).toBe('2 corrections to your documents (invoice INV-44482)');
    expect(m.body).toContain('- The packing list shows a package count of 604 Pallets, while your commercial invoice shows 640 Pallets.');
    expect(m.body.split('\n').at(-1)).toBe('Our ref: MRS-4448');
  });

  it('reads the deadline’s zone from its basis, and writes dates as 14 Oct 2026', () => {
    expect(deadlineZone('6h before the SI cut-off (30 Aug, 10:00 Asia/Shanghai)')).toBe('Asia/Shanghai');
    expect(deadlineZone('ETA at port of discharge not yet known')).toBeNull();
    expect(fmtDeadline(new Date('2026-10-14T06:00:00Z'), 'Asia/Qatar')).toBe('14 Oct 2026, 09:00');
  });
});
