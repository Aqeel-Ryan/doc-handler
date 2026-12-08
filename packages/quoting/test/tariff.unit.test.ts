import { describe, expect, it } from 'vitest';
import { comparedPrice, equipmentKeyOf, neededComponents, priceTariffLines, type TariffBasis, type TariffLine, type TariffOffer } from '../src/index.ts';

const line = (basis: TariffBasis, amount: number, over: Partial<TariffLine> = {}): TariffLine => ({
  id: `${basis}-${amount}`, locode: 'QAHMD', mode: 'FCL', equipmentKey: null, label: basis, amount, currency: 'USD', basis, validFrom: '2026-01-01', validTo: null, note: null, createdBy: 'u', active: true, ...over,
});

describe('priceTariffLines: each basis multiplies by what the RFQ holds (golden numbers, by hand)', () => {
  it('per container: 120.00 x 2 containers = 240.00; one B/L, one shipment, one AWB are 1', () => {
    const r = priceTariffLines([line('per_container', 120), line('per_bl', 35), line('per_shipment', 50.5), line('per_awb', 25)], { mode: 'FCL', equipment: { containerType: '40HC', count: 2 } });
    expect(r.priced.map((p) => [p.basis, p.quantity, p.total])).toEqual([['per_container', 2, 240], ['per_bl', 1, 35], ['per_shipment', 1, 50.5], ['per_awb', 1, 25]]);
    expect(r.totals).toEqual([{ currency: 'USD', total: 350.5 }]);
    expect(r.unpriced).toEqual([]);
  });
  it('LCL per cbm: the greater of cbm and tonnes, never under 1: 7.5 cbm / 3 t -> 7.5; 3 cbm / 9 t -> 9; 0.4 cbm / 100 kg -> 1', () => {
    const l = [line('per_cbm', 10, { mode: 'LCL' })];
    expect(priceTariffLines(l, { mode: 'LCL', equipment: { cbm: 7.5, kg: 3000 } }).priced[0]).toMatchObject({ quantity: 7.5, total: 75 });
    expect(priceTariffLines(l, { mode: 'LCL', equipment: {}, volumeCbm: 3, weightKg: 9000 }).priced[0]).toMatchObject({ quantity: 9, total: 90 });
    expect(priceTariffLines(l, { mode: 'LCL', equipment: { cbm: 0.4, kg: 100 } }).priced[0]).toMatchObject({ quantity: 1, total: 10 });
    // round 3.0: the minimum stays and is marked with the cargo's own W/M figure (said by the comparison); not marked at 1 or more
    expect(priceTariffLines(l, { mode: 'LCL', equipment: { cbm: 0.4, kg: 100 } }).priced[0]!.minimum_wm).toBe(0.4);
    expect(priceTariffLines(l, { mode: 'LCL', equipment: { cbm: 7.5, kg: 3000 } }).priced[0]!.minimum_wm).toBeUndefined();
  });
  it('per kg uses the chargeable weight, then the cargo weight; per truck and per pallet use the lane count', () => {
    expect(priceTariffLines([line('per_kg', 0.5, { mode: 'AIR' })], { mode: 'AIR', equipment: { chargeable_kg: 450 }, weightKg: 400 }).priced[0]!.total).toBe(225);
    expect(priceTariffLines([line('per_kg', 0.5, { mode: 'AIR' })], { mode: 'AIR', equipment: {}, weightKg: 400 }).priced[0]!.total).toBe(200);
    expect(priceTariffLines([line('per_truck', 300, { mode: 'FTL' })], { mode: 'FTL', equipment: { trucks: 3 } }).priced[0]!.total).toBe(900);
    expect(priceTariffLines([line('per_pallet', 20, { mode: 'LTL' })], { mode: 'LTL', equipment: { pallets: 4 } }).priced[0]!.total).toBe(80);
  });
  it('a basis the RFQ cannot supply is left unpriced and said, never guessed; totals are per currency', () => {
    const r = priceTariffLines([line('per_container', 100), line('per_kg', 1), line('per_bl', 40, { currency: 'QAR' }), line('per_bl', 10)], { mode: 'FCL', equipment: { containerType: '40HC' } });
    expect(r.unpriced.map((u) => u.basis)).toEqual(['per_container', 'per_kg']);
    expect(r.unpriced[0]!.why).toMatch(/containers/);
    expect(r.totals).toEqual([{ currency: 'QAR', total: 40 }, { currency: 'USD', total: 10 }]);
  });
  it('owner 2026-12-08: an LCL per-cbm line is W/M and needs BOTH the volume and the weight (one of them is never enough, the other never 0); off LCL a per-cbm line needs the volume and is charged on it', () => {
    const l = [line('per_cbm', 10, { mode: 'LCL' })];
    expect(priceTariffLines(l, { mode: 'LCL', equipment: {}, volumeCbm: 3 }).unpriced[0]).toMatchObject({ what: 'weight', why: 'the RFQ has no weight' });
    expect(priceTariffLines(l, { mode: 'LCL', equipment: {}, weightKg: 900 }).unpriced[0]).toMatchObject({ what: 'volume', why: 'the RFQ has no volume' });
    expect(priceTariffLines(l, { mode: 'LCL', equipment: {} }).unpriced[0]).toMatchObject({ what: 'volume_and_weight' });
    expect(priceTariffLines(l, { mode: 'LCL', equipment: {}, weightKg: 900 }).priced).toEqual([]);
    expect(priceTariffLines([line('per_cbm', 10)], { mode: 'FCL', equipment: { count: 1 }, volumeCbm: 25, weightKg: 30000 }).priced[0]).toMatchObject({ quantity: 25, total: 250 });
    expect(priceTariffLines([line('per_cbm', 10)], { mode: 'FCL', equipment: { count: 1 }, weightKg: 30000 }).unpriced[0]).toMatchObject({ what: 'volume' });
    expect(priceTariffLines([line('per_kg', 1)], { mode: 'FCL', equipment: { count: 1 }, volumeCbm: 25 }).unpriced[0]).toMatchObject({ what: 'weight' });
  });
  it('the size key of an RFQ: 40 HC, 40hq and 40\'HC are 40HC; only FCL has one', () => {
    expect(equipmentKeyOf('FCL', { container_type: '40 hq' })).toBe('40HC');
    expect(equipmentKeyOf('FCL', { containerType: "40'HC" })).toBe('40HC');
    expect(equipmentKeyOf('FCL', {})).toBeNull();
    expect(equipmentKeyOf('LCL', { container_type: '40HC' })).toBeNull();
  });
});

describe('comparedPrice with our destination tariff', () => {
  const usd = (a: number, from: string) => (from === 'USD' ? a : from === 'QAR' ? a / 3.64 : null);
  // round 5.0: a stated port end (row E of DESTINATION-CHARGES.md) with a person's "Not included" answer (E1 is asked): the tariff fills the gap without a question (silence would be asked, rows R and Q)
  const base = { freight: { amount: 1000, currency: 'USD' }, sections: [], chargeNotes: [] as string[], reach: 'stated' as const, destAnswer: 'not_included' as const };
  const offer: TariffOffer = { found: true, totals: [{ currency: 'USD', total: 120 }], unpriced: [] };
  it('FOB, CIF and EXW buyer cells fill the destination from our tariff, say so, and the option is complete', () => {
    for (const [term, extra, want] of [['FOB', 0, 1120], ['CIF', 0, 120], ['EXW', 150, 1270]] as const) {   // CIF buyer: the freight is the seller's, only the destination is ours
      const q = term === 'EXW' ? { ...base, sections: [{ section: 'origin' as const, currency: 'USD', total: extra }] } : base;
      const c = comparedPrice(neededComponents(term, 'buyer'), q, usd, 'USD', offer);
      expect(c.reasons, term).toEqual([]);
      expect(c.components.destination).toMatchObject({ state: 'filled', amount: 120, from: 'tariff', note: 'Destination charges: our tariff, USD 120.00' });
      expect(c.price, term).toBe(want);
    }
  });
  it('a tariff in another currency is converted at the rate: QAR 364.00 at 3.64 is USD 100.00', () => {
    const c = comparedPrice(neededComponents('FOB', 'buyer'), base, usd, 'USD', { found: true, totals: [{ currency: 'QAR', total: 364 }], unpriced: [] });
    expect(c.components.destination).toMatchObject({ state: 'filled', amount: 100 });
  });
  it("a partner's own destination charges always win: the tariff is not added", () => {
    const q = { ...base, sections: [{ section: 'destination' as const, currency: 'USD', total: 300 }] };
    const c = comparedPrice(neededComponents('FOB', 'buyer'), q, usd, 'USD', offer);
    expect(c.components.destination).toMatchObject({ state: 'priced', amount: 300, from: 'quote' });
    expect(c.price).toBe(1300);
  });
  it('no exchange rate for the tariff currency: not filled, and the reason says so', () => {
    const c = comparedPrice(neededComponents('FOB', 'buyer'), base, usd, 'USD', { found: true, totals: [{ currency: 'EUR', total: 100 }], unpriced: [] });
    expect(c.components.destination.state).toBe('missing');
    expect(c.reasons).toEqual([expect.objectContaining({ code: 'no_rate', component: 'destination', text: expect.stringContaining('our destination tariff cannot be priced in USD') })]);
  });
  it('a tariff line the RFQ cannot price is not used, and the reason names it', () => {
    const c = comparedPrice(neededComponents('FOB', 'buyer'), base, usd, 'USD', { found: true, totals: [], unpriced: ['THC (the RFQ does not say how many containers)'] });
    expect(c.components.destination.state).toBe('missing');
    expect(c.reasons[0]!.text).toContain('Our tariff has a line that cannot be worked out');
  });
  it('no tariff offer: the gap stays, ending with the no-line sentence; where the destination is not ours there is no fill', () => {
    expect(comparedPrice(neededComponents('FOB', 'buyer'), base, usd, 'USD', null).reasons[0]!.text.endsWith('No tariff line matches this port, mode and size.')).toBe(true);
    const c = comparedPrice(neededComponents('DAP', 'seller'), base, usd, 'USD', offer);   // seller DAP: D is ours to pay too, so it fills; DDP buyer pays only U (a destination part) so it fills as well
    expect(c.components.destination.state).toBe('filled');
    const n = comparedPrice(neededComponents('FOB', 'seller'), base, usd, 'USD', offer);   // FOB seller: only the origin is the customer's
    expect(n.components.destination.state).toBe('not_needed');
  });
});
