import { describe, expect, it } from 'vitest';
import { seedReferenceData, type ShipmentContext } from '@marsa/kernel';
import {
  arithmeticVerifier, containerNumberVerifier, currencyVerifier, dateSanityVerifier, hsFormatVerifier, ibanVerifier,
  imoVerifier, iso6346CheckDigit, placeVerifier, scacVerifier, unlocodeVerifier, weightPlausibilityVerifier,
} from '../src/verify/tier-a.ts';

const ctx: ShipmentContext = { tenantId: 't', shipmentId: 's', jurisdiction: 'QA', now: new Date('2026-01-10T00:00:00Z') };
const ref = seedReferenceData();

describe('ISO 6346', () => {
  it('computes check digits', () => {
    expect(iso6346CheckDigit('KOCU490569')).toBe(4); // from the real Globelink B/L
    expect(iso6346CheckDigit('CSQU305438')).toBe(3); // ISO 6346 worked example
  });
  it('verifies the B/L container and fails the arrival-notice typo', async () => {
    expect((await containerNumberVerifier.verify('KOCU4905694', ctx)).status).toBe('verified');
    const bad = await containerNumberVerifier.verify('KOCU4905697', ctx);
    expect(bad.status).toBe('failed');
    expect(bad.detail).toMatch(/is 4, document shows 7/);
  });
  it('rejects malformed numbers and wrong category letters', async () => {
    expect((await containerNumberVerifier.verify('KOCU490569', ctx)).status).toBe('failed');
    expect((await containerNumberVerifier.verify('KOCA4905694', ctx)).status).toBe('failed');
  });
});

describe('IMO', () => {
  it('validates the 7-digit check digit', async () => {
    expect((await imoVerifier.verify('IMO 9074729', ctx)).status).toBe('verified');
    expect((await imoVerifier.verify('9074728', ctx)).status).toBe('failed');
    expect((await imoVerifier.verify('907472', ctx)).status).toBe('failed');
  });
});

describe('IBAN', () => {
  it('validates mod-97 and Qatar length 29', async () => {
    expect((await ibanVerifier.verify('QA58 DOHB 0000 1234 5678 90AB CDEF G', ctx)).status).toBe('verified');
    expect((await ibanVerifier.verify('QA58DOHB00001234567890ABCDEFH', ctx)).status).toBe('failed');
    expect((await ibanVerifier.verify('QA58DOHB00001234567890ABCDEF', ctx)).detail).toMatch(/29 characters/);
    expect((await ibanVerifier.verify('GB82 WEST 1234 5698 7654 32', ctx)).status).toBe('verified');
  });
});

describe('reference tables are honest about coverage', () => {
  it('UN/LOCODE: hit verified, miss in a partial table is cannot_verify', async () => {
    expect((await unlocodeVerifier(ref).verify('QAHMD', ctx)).status).toBe('verified');
    expect((await unlocodeVerifier(ref).verify('ZZZZZ', ctx)).status).toBe('cannot_verify');
    expect((await unlocodeVerifier(ref).verify('QA1', ctx)).status).toBe('failed');
  });
  it('resolves printed place names', async () => {
    expect(ref.placeByName('DUBAI (JEBEL ALI)')?.code).toBe('AEJEA');
    expect(ref.placeByName('BUSAN, KOREA')?.code).toBe('KRPUS');
    expect(ref.placeByName('HAMAD')?.code).toBe('QAHMD');
    expect(ref.placeByName('HAMAD, QATAR')?.code).toBe('QAHMD');
    expect((await placeVerifier(ref).verify('ATLANTIS', ctx)).status).toBe('cannot_verify');
  });
  it('SCAC and ISO 4217', async () => {
    expect((await scacVerifier(ref).verify('MAEU', ctx)).status).toBe('verified');
    expect((await scacVerifier(ref).verify('ABCD', ctx)).status).toBe('cannot_verify');
    expect((await currencyVerifier(ref).verify('QAR', ctx)).status).toBe('verified');
    expect((await currencyVerifier(ref).verify('US$', ctx)).status).toBe('failed');
  });
  it('USD/QAR rate is stored data, not a constant', () => {
    expect(ref.fxRate('USD', 'QAR', '2026-01-17')?.rate).toBe(3.64);
  });
});

describe('HS format', () => {
  it('validates digit count per jurisdiction only', async () => {
    expect((await hsFormatVerifier.verify('8708.99', ctx)).status).toBe('verified');
    expect((await hsFormatVerifier.verify('8708.29', ctx)).status).toBe('verified'); // valid format, wrong for these goods: not our call
    expect((await hsFormatVerifier.verify('87089', ctx)).status).toBe('failed');
    expect((await hsFormatVerifier.verify('7708.99', ctx)).status).toBe('failed'); // chapter 77 is reserved
  });
});

function view(fields: Record<string, unknown>) {
  const entries = Object.entries(fields).map(([path, norm], i) => ({ path, id: `f${i}`, raw: String(i), norm, confidence: 1 }));
  return {
    docType: 'commercial_invoice' as const,
    get: (p: string) => entries.find((e) => e.path === p),
    list: (prefix: string) => entries.filter((e) => e.path.startsWith(prefix)),
  };
}
const n = (v: number) => ({ t: 'number', v });
const d = (v: string) => ({ t: 'date', v });

describe('cross-field verifiers', () => {
  it('arithmetic: Argus invoice lines sum to the total', async () => {
    const r = await arithmeticVerifier.verify(view({
      'commercial.total_amount': n(4850),
      'commercial.lines[0].quantity': n(40), 'commercial.lines[0].unit_price': n(62), 'commercial.lines[0].amount': n(2480),
      'commercial.lines[1].quantity': n(25), 'commercial.lines[1].unit_price': n(48), 'commercial.lines[1].amount': n(1200),
      'commercial.lines[2].quantity': n(60), 'commercial.lines[2].unit_price': n(19.5), 'commercial.lines[2].amount': n(1170),
    }), ctx);
    expect(r.every((x) => x.outcome.status === 'verified')).toBe(true);
    expect(r).toHaveLength(4);
  });
  it('arithmetic: catches a total that does not add up', async () => {
    const r = await arithmeticVerifier.verify(view({ 'charges.total_amount': n(1000), 'charges.lines[0].amount': n(611.52), 'charges.lines[1].amount': n(203.4) }), ctx);
    expect(r[0]!.outcome.status).toBe('failed');
  });
  it('weights: gross < net and implausible density fail', async () => {
    const r = await weightPlausibilityVerifier.verify(view({ 'cargo.gross_weight_kg': n(100), 'cargo.net_weight_kg': n(150), 'cargo.volume_cbm': n(50) }), ctx);
    expect(r.map((x) => x.outcome.status)).toEqual(['failed', 'failed']);
  });
  it('dates: ETA before ETD and cut-off after ETD fail; > 2 years out fails', async () => {
    const r = await dateSanityVerifier.verify(view({
      'routing.etd': d('2026-01-17'), 'routing.eta_pod': d('2026-01-10'),
      'cutoffs.si': { t: 'datetime', v: { date: '2026-01-18', time: '12:00' } }, 'dates.issue_date': d('2029-01-01'),
    }), ctx);
    expect(r.filter((x) => x.outcome.status === 'failed')).toHaveLength(3);
  });
});
