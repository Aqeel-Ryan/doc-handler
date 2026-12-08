import { describe, expect, it } from 'vitest';
import { comparedPrice, convert, INCOTERMS, neededComponents, priceFor, round2, type CustomerRole } from '../src/index.ts';
import { stopsShort } from '../src/compare/coverage.ts';
import { withLimitPlace } from '@spot/sourcing/quote';
import type { PartnerQuoteRead, PartnerReplyRead } from '@spot/sourcing';

// The table of docs/plans/SPOT-PLAN.md section 9, written out by hand: [pay, conditional, stated] per Incoterm and role.
type Row = [string, string, string];
const BUYER: Record<string, Row> = {
  EXW: ['OFDLU', '', 'I'], FCA: ['FDLU', 'O', 'I'], FAS: ['OFDLU', '', 'I'], FOB: ['FDLU', '', 'I'], CFR: ['LU', 'D', 'I'], CIF: ['LU', 'D', 'I'],
  CPT: ['', 'DLU', 'I'], CIP: ['', 'DLU', 'I'], DAP: ['U', '', 'I'], DPU: ['', '', 'I'], DDP: ['U', '', ''],
};
const SELLER: Record<string, Row> = {
  EXW: ['', '', ''], FCA: ['O', '', ''], FAS: ['O', '', ''], FOB: ['O', '', ''], CFR: ['OF', '', ''], CIF: ['OF', '', 'N'],
  CPT: ['OF', 'D', ''], CIP: ['OF', 'D', 'N'], DAP: ['OFDL', '', ''], DPU: ['OFDLU', '', ''], DDP: ['OFDL', '', 'I'],
};
const comp = (pay: string) => [...new Set([...pay].map((p) => (p === 'O' ? 'origin' : p === 'F' ? 'freight' : 'destination')))].sort();

describe('neededComponents follows the Incoterm table, by buyer and seller', () => {
  for (const role of ['buyer', 'seller'] as CustomerRole[]) {
    for (const t of INCOTERMS) {
      it(`${t}, customer is the ${role}`, () => {
        const [pay, cond, stated] = (role === 'buyer' ? BUYER : SELLER)[t]!;
        const n = neededComponents(t, role);
        expect(n.pay.join('')).toBe(pay);
        expect(n.conditional.join('')).toBe(cond);
        expect(n.stated.join('')).toBe(stated);
        expect([...n.needs].sort()).toEqual(comp(pay));
        expect(n.assumption).toBeNull();
        expect(n.askWhatToPrice).toBe(role === 'seller' && t === 'EXW');
      });
    }
  }
  it('CPT and CIP: L is the seller’s only when the destination is beyond the arrival terminal', () => {
    expect(neededComponents('CPT', 'seller', { beyondTerminal: true }).pay.join('')).toBe('OFL');
    expect(neededComponents('CIP', 'seller', { beyondTerminal: true }).conditional.join('')).toBe('D');
  });
  it('the destination tariff may fill a gap only when D is the only destination part', () => {
    expect(neededComponents('DAP', 'seller').tariffMayFill).toBe(false);   // D and L
    expect(neededComponents('FOB', 'buyer').tariffMayFill).toBe(false);    // D L U
    expect(neededComponents('DPU', 'buyer').tariffMayFill).toBe(false);    // nothing needed
    expect(neededComponents('CFR', 'seller').tariffMayFill).toBe(false);
  });
  it('DAT is read as DPU; the old rule’s buyer rows still hold', () => {
    expect(neededComponents('DAT', 'buyer').incoterm).toBe('DPU');
    expect(neededComponents('exw', 'buyer').needs.sort()).toEqual(['destination', 'freight', 'origin']);
    expect(neededComponents('FOB', 'buyer').needs.sort()).toEqual(['destination', 'freight']);
    expect(neededComponents('CIF', 'buyer').needs).toEqual(['destination']);
  });
  it('no Incoterm or an unknown one: freight only, and it says so; no role: buyer, and it says so', () => {
    const none = neededComponents(null, 'buyer');
    expect(none.needs).toEqual(['freight']);
    expect(none.assumption).toMatch(/no Incoterm/);
    const odd = neededComponents('XYZ', 'seller');
    expect(odd.needs).toEqual(['freight']);
    expect(odd.assumption).toMatch(/XYZ/);
    const norole = neededComponents('FOB', null);
    expect(norole.role).toBe('buyer');
    expect(norole.assumption).toMatch(/buyer is assumed/);
  });
  it('a sea term on an air RFQ is flagged, not blocked', () => {
    expect(neededComponents('FOB', 'buyer', { mode: 'AIR' }).warning).toMatch(/sea term/);
    expect(neededComponents('FOB', 'buyer', { mode: 'FCL' }).warning).toBeNull();
    expect(neededComponents('FCA', 'buyer', { mode: 'AIR' }).warning).toBeNull();
  });
});

describe('convert', () => {
  const rates = new Map([['USD>QAR', 3.64], ['EUR>USD', 1.1]]);
  it('same currency is unchanged; direct; inverse', () => {
    expect(convert(100, 'USD', 'USD', rates)).toBe(100);
    expect(convert(100, 'USD', 'QAR', rates)).toBeCloseTo(364, 6);
    expect(convert(364, 'QAR', 'USD', rates)).toBeCloseTo(100, 6);
  });
  it('through USD when both legs exist (the old behaviour); no rate is null, never a guess', () => {
    expect(convert(100, 'EUR', 'QAR', rates)).toBeCloseTo(400.4, 6);
    expect(convert(100, 'GBP', 'QAR', rates)).toBeNull();
    expect(convert(100, 'GBP', 'USD', new Map())).toBeNull();
  });
});

describe('priceFor: the margin is a markup on cost, as in the old system', () => {
  it('golden numbers, worked by hand', () => {
    expect(priceFor(1000, 12)).toBe(1120);            // 1000 + 12% of 1000
    expect(priceFor(1234.57, 12)).toBe(1382.72);      // 1382.7184
    expect(priceFor(3321.5, 8.5)).toBe(3603.83);      // 3321.5 * 1.085 = 3603.8275
    expect(priceFor(100, 0)).toBe(100);
    expect(priceFor(200, 99.99)).toBe(399.98);
  });
  it('rounds half up to 2 decimals', () => {
    expect(round2(1.005)).toBe(1.01);
    expect(round2(2.675)).toBe(2.68);
    expect(round2(0.125)).toBe(0.13);
    expect(priceFor(10.05, 0)).toBe(10.05);
    expect(priceFor(100.5, 1)).toBe(101.51);          // 100.5 * 1.01 = 101.505, half up
  });
  it('refuses a cost that is not above zero and a margin outside 0..100', () => {
    expect(() => priceFor(0, 10)).toThrow();
    expect(() => priceFor(100, -1)).toThrow();
    expect(() => priceFor(100, 100)).toThrow();
  });
});

describe('comparedPrice', () => {
  const same = (a: number, from: string) => (from === 'USD' ? a : null);
  // round 5.0: a stated port end (row E of DESTINATION-CHARGES.md) with a person's "Not included" answer (E1 is asked): the destination charges are a gap nobody priced, settled by the words (silence would be asked, rows R and Q)
  const base = { freight: { amount: 1000, currency: 'USD' }, sections: [], chargeNotes: [] as string[], reach: 'stated' as const, destAnswer: 'not_included' as const };
  it('a part the Incoterm makes ours that nobody priced is missing, never cheaper; the destination reason names the tariff', () => {
    const c = comparedPrice(neededComponents('FOB', 'buyer'), base, same, 'USD');
    expect(c.components.freight).toMatchObject({ state: 'priced', amount: 1000 });
    expect(c.components.destination.state).toBe('missing');
    expect(c.reasons).toHaveLength(1);
    expect(c.reasons[0]).toMatchObject({ code: 'part_missing', component: 'destination' });
    expect(c.reasons[0]!.text).toContain('No tariff line matches this port, mode and size.');
  });
  it('sums only what the Incoterm makes ours; the rest is shown as not needed', () => {
    const q = { ...base, sections: [{ section: 'origin' as const, currency: 'USD', total: 150 }, { section: 'destination' as const, currency: 'USD', total: 300 }] };
    const c = comparedPrice(neededComponents('FOB', 'buyer'), q, same, 'USD');
    expect(c.price).toBe(1300);
    expect(c.components.origin.state).toBe('not_needed');
    expect(c.reasons).toEqual([]);
    expect(comparedPrice(neededComponents('EXW', 'buyer'), q, same, 'USD').price).toBe(1450);
    expect(comparedPrice(neededComponents('FOB', 'seller'), q, same, 'USD').price).toBe(150);
  });
  it('no exchange rate: not priced, with a reason', () => {
    const c = comparedPrice(neededComponents('CIF', 'seller'), { ...base, freight: { amount: 900, currency: 'EUR' } }, same, 'USD');
    expect(c.reasons.map((r) => r.code)).toContain('no_rate');
    expect(c.components.freight.amount).toBeNull();
  });
});

describe('a hand-entered price says what it covers', () => {
  const same = (a: number, from: string) => (from === 'USD' ? a : null);
  const typed = { freight: { amount: 1000, currency: 'USD' }, sections: [], chargeNotes: [] as string[] };
  const cov = (origin: boolean, freight: boolean, destination: boolean) => ({ ...typed, covers: { origin, freight, destination } });
  const go = (term: string, role: 'buyer' | 'seller', q: Parameters<typeof comparedPrice>[1]) => comparedPrice(neededComponents(term, role), q, same, 'USD');
  const dLine = { section: 'destination' as const, currency: 'USD', total: 300 };
  const oLine = { section: 'origin' as const, currency: 'USD', total: 150 };

  it('FOB, customer the buyer (needs freight + destination): complete only when destination is ticked or has a line', () => {
    expect(go('FOB', 'buyer', cov(false, true, false)).reasons.map((r) => r.component)).toEqual(['destination']);
    const ok = go('FOB', 'buyer', cov(false, true, true));
    expect(ok.reasons).toEqual([]);
    expect(ok.price).toBe(1000);                                          // the typed price covers it: not added twice
    expect(ok.components.destination).toMatchObject({ state: 'priced', amount: null, from: 'covered' });
    expect(ok.components.freight).toMatchObject({ state: 'priced', amount: 1000, from: 'quote' });
    const withLine = go('FOB', 'buyer', { ...cov(false, true, false), sections: [dLine] });
    expect(withLine.reasons).toEqual([]);
    expect(withLine.price).toBe(1300);
    expect(withLine.components.destination).toMatchObject({ state: 'priced', amount: 300, from: 'quote' });
  });
  it('a ticked box that also has a charge line is priced by the line, not counted twice', () => {
    const c = go('FOB', 'buyer', { ...cov(false, true, true), sections: [dLine] });
    expect(c.price).toBe(1300);
    expect(c.components.destination.from).toBe('quote');
  });
  it('EXW, customer the buyer (needs origin + freight + destination): every box or line is needed', () => {
    expect(go('EXW', 'buyer', cov(false, true, false)).reasons.map((r) => r.component)).toEqual(['origin', 'destination']);
    expect(go('EXW', 'buyer', cov(true, true, false)).reasons.map((r) => r.component)).toEqual(['destination']);
    expect(go('EXW', 'buyer', { ...cov(true, true, false), sections: [dLine] }).reasons).toEqual([]);
    const all = go('EXW', 'buyer', cov(true, true, true));
    expect(all.reasons).toEqual([]);
    expect(all.price).toBe(1000);
    expect(go('EXW', 'buyer', { ...cov(false, true, false), sections: [oLine, dLine] }).price).toBe(1450);
  });
  it('CIF buyer (freight + destination) and DAP buyer (destination only): destination decides', () => {
    expect(go('CIF', 'buyer', cov(false, true, false)).reasons.map((r) => r.component)).toEqual(['destination']);
    expect(go('CIF', 'buyer', cov(false, true, true)).reasons).toEqual([]);
    expect(go('DAP', 'buyer', cov(false, true, false)).reasons.map((r) => r.component)).toEqual(['destination']);
    expect(go('DAP', 'buyer', cov(false, true, true)).reasons).toEqual([]);
    expect(go('DDP', 'buyer', cov(false, false, true)).reasons.map((r) => r.component)).toEqual([]);
  });
  it('seller side: FOB needs origin only, CIF origin and freight', () => {
    expect(go('FOB', 'seller', cov(false, true, false)).reasons.map((r) => r.component)).toEqual(['origin']);
    expect(go('FOB', 'seller', cov(true, true, false)).reasons).toEqual([]);
    expect(go('CIF', 'seller', cov(false, true, false)).reasons.map((r) => r.component)).toEqual(['origin']);
    expect(go('CIF', 'seller', cov(true, true, false)).reasons).toEqual([]);
  });
  it('freight unticked: the typed price belongs to the first other ticked box, and the freight is missing', () => {
    const c = go('FOB', 'seller', cov(true, false, false));
    expect(c.components.origin).toMatchObject({ state: 'priced', amount: 1000 });
    expect(c.components.freight.state).toBe('not_needed');                // FOB seller needs only the origin
    expect(c.reasons).toEqual([]);
    expect(go('CIF', 'seller', cov(true, false, false)).reasons.map((r) => r.component)).toEqual(['freight']);   // CIF seller needs the freight too
    const d = go('DAP', 'buyer', cov(false, false, true));
    expect(d.components.destination).toMatchObject({ state: 'priced', amount: 1000, from: 'quote' });
    expect(d.reasons).toEqual([]);
  });
  it('a quote read from a mail (covers null) is judged on its lines only, as before', () => {
    expect(go('FOB', 'buyer', { ...typed, covers: null }).reasons.map((r) => r.component)).toEqual(['destination']);
  });
  it('no exchange rate for the typed price: nothing is claimed as covered', () => {
    const c = go('FOB', 'buyer', { ...cov(false, true, true), freight: { amount: 900, currency: 'EUR' } });
    expect(c.reasons.map((r) => r.code)).toContain('no_rate');
    expect(c.components.destination.state).toBe('missing');
  });
  it('lines a person typed under freight or other are added to the freight', () => {
    const c = go('CIF', 'seller', { ...cov(true, true, false), freightExtras: [{ currency: 'USD', total: 80 }] });
    expect(c.components.freight.amount).toBe(1080);
    expect(c.price).toBe(1080);
  });
});

describe('stopsShort judges a quote against the end of the lane it prices', () => {
  const joinEnd = { locode: 'AEJEA', names: ['Jebel Ali'], mode: 'FCL', functions: '1-------' };
  const upTo = (covers_to: string | null) => ({ from: 'port' as const, to: 'port' as const, covers_to, text: 'up to Jebel Ali only', limited: true });
  it('a limited rate that names the end of lane 1 is complete for lane 1 (interLane), and still stops short on the final destination or on a single lane', () => {
    expect(stopsShort(upTo('Jebel Ali'), { ...joinEnd, interLane: true })).toBeNull();
    expect(stopsShort(upTo('Jebel Ali'), joinEnd)).not.toBeNull();
    expect(stopsShort(upTo('Jebel Ali'), { ...joinEnd, interLane: false })).not.toBeNull();
  });
  it('limiting words for another place than the lane end, or with no place, still stop short on lane 1', () => {
    expect(stopsShort(upTo('Salalah'), { ...joinEnd, interLane: true })?.params.stops).toBe('Salalah');
    expect(stopsShort(upTo(null), { ...joinEnd, interLane: true })?.params.limited).toBe('1');
  });
  it('[4.0 W3] a place proposal C supplied is never the lane\'s own end: codeOf null, lane names ["Jebel Ali Port"], "Jebel Ali only" on lane 1 of two stays short', () => {
    const read = { kind: 'quote', currency: 'USD', unit_amount: 1450, unit: 'per_container', transit_days: null, etd: null, valid_until: null, carrier: null, notes: null, routing: null, via_port: null,
      coverage: { from: 'port', to: 'port', covers_to: null, text: 'Jebel Ali only', limited: true }, charges: [], charge_notes: [], warnings: [], confidence: 'likely', read_by: 'rules' } as unknown as PartnerReplyRead;
    const places = { origin: { locode: 'CNSHA', names: ['Shanghai'] }, destination: { locode: 'AEJEA', names: ['Jebel Ali Port'] }, codeOf: () => null };
    const cov = (withLimitPlace(read, 'USD 1,450 per 40HC, port to port, Jebel Ali only. Excl. inland haulage.', places) as PartnerQuoteRead).coverage!;
    expect(cov).toMatchObject({ covers_to: 'Jebel Ali', limited: true, covers_to_from: 'limit_words' });
    const lane1 = { locode: 'AEJEA', names: ['Jebel Ali Port'], mode: 'FCL', functions: '1-------', interLane: true };
    expect(stopsShort(cov, lane1)?.params.limited).toBe('1');
    // the same place read from the mail itself (no C mark) is still the end of lane 1
    expect(stopsShort({ ...cov, covers_to_from: undefined }, lane1)).toBeNull();
  });
  it('a stated "delivery not included" stops short on lane 1 too', () => {
    expect(stopsShort({ from: null, to: null, covers_to: 'Jebel Ali', text: 'Delivery not included', limited: true }, { ...joinEnd, interLane: true })).not.toBeNull();
  });
});

describe('stopsShort uses only what the coverage says', () => {
  const dest = { locode: 'QAHMD', names: ['Hamad', 'Hamad Port'], mode: 'FCL', functions: '1-------' };
  it('null coverage: no judgement', () => expect(stopsShort(null, dest)).toBeNull());
  it('a place that is the destination: fine; another place: stops short', () => {
    expect(stopsShort({ from: 'port', to: 'port', covers_to: 'Hamad Port, Qatar'.split(',')[0]!, text: null }, dest)).toBeNull();
    expect(stopsShort({ from: 'port', to: 'port', covers_to: 'Dammam', text: null }, dest)?.text).toContain('Dammam');
  });
  it('text that excludes delivery; a port rate to a place that is not a port', () => {
    expect(stopsShort({ from: null, to: null, covers_to: null, text: 'Delivery not included' }, dest)).not.toBeNull();
    expect(stopsShort({ from: 'port', to: 'port', covers_to: null, text: null }, { ...dest, functions: '--3-----' })).not.toBeNull();
    expect(stopsShort({ from: 'port', to: 'port', covers_to: null, text: null }, dest)).toBeNull();
  });
});
