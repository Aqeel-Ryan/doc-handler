// Round 4.0 (batch 4), the coverage part, pure: places match EXACTLY or by an alias a person confirmed (samePlace), what "reaches the destination" is for our tariff, and the tariff gate.
import { describe, expect, it } from 'vitest';
import { isDestination, reachesDestination, samePlace, stopsShort, type DestinationFacts } from '../src/compare/coverage.ts';
import { comparedPrice, neededComponents, type TariffOffer } from '../src/compare/components.ts';

const DIC: DestinationFacts = { locode: 'AEDIC', names: ['Dubai Industrial City'], mode: 'FCL', functions: '--3-----' };

describe('samePlace: exactly (normalised) or by a confirmed alias, never by a part of the name', () => {
  it('[coverage-case:dubai] "Dubai" does not match "Dubai Industrial City", either way; the rate that ends at Dubai stops short of it', () => {
    expect(samePlace('Dubai', ['Dubai Industrial City'])).toBe(false);
    expect(samePlace('Dubai Industrial City', ['Dubai'])).toBe(false);
    expect(stopsShort({ from: 'port', to: 'door', covers_to: 'Dubai', text: 'delivered Dubai' }, DIC)).toMatchObject({ params: { stops: 'Dubai', dest: 'Dubai Industrial City' } });
    expect(reachesDestination({ from: 'port', to: 'door', covers_to: 'Dubai', text: 'delivered Dubai' }, DIC)).toBe(false);
  });
  it('the same words once normalised match: case, accents, the kind-of-place words ("port", "airport", "terminal"...), a trailing country, a name in brackets', () => {
    expect(samePlace('JEBEL ALI PORT', ['Jebel Ali'])).toBe(true);
    expect(samePlace('Port of Hamad', ['Hamad'])).toBe(true);
    expect(samePlace('Hamad International Airport', ['hamad international'])).toBe(true);
    expect(samePlace('Dubai Industrial City', ['dubai industrial city'])).toBe(true);
    expect(samePlace('Doha, Qatar', ['Doha'])).toBe(true);
    expect(samePlace('Hamad Port', ['Doha (Hamad Port)'])).toBe(true);
    expect(samePlace('Jebel Ali, Dubai', ['Jebel Ali'])).toBe(false);   // a second place is not dropped: only a country is
    expect(samePlace('Hamad', ['BGN/PCGN1956 - HAMAD'])).toBe(true);
  });
  it('[B3, round 4.0 W3] words that name ANOTHER place are not ignored: a free zone, an inland container depot, a city, "international"', () => {
    expect(samePlace('Jebel Ali', ['Jebel Ali Free Zone'])).toBe(false);
    expect(samePlace('Jebel Ali Free Zone', ['Jebel Ali'])).toBe(false);
    expect(samePlace('Dubai', ['Dubai Inland Container Depot'])).toBe(false);
    expect(samePlace('Dubai Industrial City', ['dubai industrial'])).toBe(false);
    expect(samePlace('Dubai International', ['Dubai'])).toBe(false);
    expect(stopsShort({ from: 'port', to: 'port', covers_to: 'Jebel Ali', text: 'port to port Jebel Ali' }, { locode: 'AEJAZ', names: ['Jebel Ali Free Zone'], mode: 'FCL', functions: null })).toMatchObject({ params: { stops: 'Jebel Ali' } });
  });
  it('an alias matches only when a person confirmed it for the destination\'s own locode', () => {
    const aliases = new Map([['dic', 'AEDIC'], ['dxb', 'AEDXB']]);
    expect(isDestination('DIC', { ...DIC, aliases })).toBe(true);
    expect(isDestination('DXB', { ...DIC, aliases })).toBe(false);
    expect(isDestination('DIC', DIC)).toBe(false);   // no confirmed alias: no match
  });
});

describe('our tariff never fills a destination the partner\'s price already covers', () => {
  const HAMAD: DestinationFacts = { locode: 'QAHMD', names: ['Hamad'], mode: 'FCL', functions: '1-------' };
  it('what reaches the destination: a door end, or the destination named with no port or airport end; never a limited, short or silent reading', () => {
    expect(reachesDestination({ from: 'door', to: 'door', covers_to: null, text: 'door to door' }, HAMAD)).toBe(true);
    expect(reachesDestination({ from: null, to: null, covers_to: 'Hamad', text: 'delivered Hamad' }, HAMAD)).toBe(true);
    expect(reachesDestination({ from: 'port', to: 'port', covers_to: 'Hamad', text: 'port to port Hamad' }, HAMAD)).toBe(false);   // a port end: the port's charges are not in it
    expect(reachesDestination({ from: 'door', to: 'door', covers_to: null, text: 'door to door', limited: true }, HAMAD)).toBe(false);
    expect(reachesDestination({ from: null, to: null, covers_to: 'Jebel Ali', text: 'delivered Jebel Ali' }, HAMAD)).toBe(false);
    expect(reachesDestination(null, HAMAD)).toBe(false);
  });
  // Round 5.0 (DESTINATION-CHARGES.md R1, S1), updated on the main session's order: a door reading alone does not say the destination charges are covered, so our tariff fills them (asked through
  // the coverage question); a rate that stops short keeps our tariff for the destination's own charges (the cost does not drop after a No).
  it('comparedPrice: with `reaches` (R1) or nothing (Q1) the charges are asked, then our tariff fills on "not included"; with `reachDenied` (a No: stops short) it keeps them (S1)', () => {
    const need = neededComponents('FOB', 'buyer');
    const tariff: TariffOffer = { found: true, totals: [{ currency: 'USD', total: 240 }], unpriced: [] };
    const input = { freight: { amount: 800, currency: 'USD' }, sections: [], chargeNotes: [] };
    const conv = (a: number) => a;
    expect(comparedPrice(need, { ...input, reaches: true }, conv, 'USD', tariff)).toMatchObject({ price: 800, reasons: [{ code: 'dest_charges_ask' }] });   // R1: asked (W3 review of round 5.0)
    expect(comparedPrice(need, { ...input, reaches: true, destAnswer: 'not_included' }, conv, 'USD', tariff)).toMatchObject({ price: 1040, reasons: [], components: { destination: { state: 'filled', from: 'tariff', amount: 240 } } });
    expect(comparedPrice(need, { ...input, reachDenied: true }, conv, 'USD', tariff)).toMatchObject({ price: 1040, reasons: [], components: { destination: { state: 'filled', from: 'tariff' } } });
    expect(comparedPrice(need, input, conv, 'USD', tariff)).toMatchObject({ price: 800, reasons: [{ code: 'dest_charges_ask' }] });   // Q1: asked
    expect(comparedPrice(need, { ...input, destAnswer: 'not_included' }, conv, 'USD', tariff)).toMatchObject({ price: 1040, components: { destination: { state: 'filled', from: 'tariff', amount: 240 } } });
  });
});
