// Round 5.0: the table of docs/records/DESTINATION-CHARGES.md as a pure function (destination-case.ts), every row; the partner's words on destination charges; the exact exclusion lines.
// The whole flow of each row (comparison, mark, acknowledgement, quotation) is destination-rows.db.test.ts.
import { describe, expect, it } from 'vitest';
import { destinationOutcome, destinationWordsOf, type DestCase } from '../src/compare/destination-case.ts';
import { comparedPrice, neededComponents, type PricedInput, type TariffOffer } from '../src/compare/components.ts';
import { ackSatisfied, exclusionLines, exclusionText, unpricedItems } from '../src/compare/ack.ts';
import { reasonText } from '../src/reasons.ts';

const base: DestCase = { ours: true, priced: null, words: null, reach: 'not_stated', tariff: 'none' };
const row = (c: Partial<DestCase>) => destinationOutcome({ ...base, ...c });

describe('destinationOutcome: one outcome per row of DESTINATION-CHARGES.md', () => {
  const ENDS = ['reaches', 'stated', 'not_stated'] as const;
  it('[dest-row:N] destination not ours: nothing priced, nothing stated, whatever the words, the end or the tariff', () => {
    for (const words of [null, 'included', 'not_included', 'both'] as const) for (const reach of ['reaches', 'stops_short', 'stated', 'not_stated'] as const) {
      expect(row({ ours: false, words, reach, tariff: 'priced' })).toMatchObject({ row: 'N', by: 'not_ours', chargesExcluded: false, stopChargesExcluded: false, deliveryExcluded: false, ask: null, complete: true });
    }
  });
  it('[dest-row:P1] lines (or a person\'s tick), not stopping short: priced by the partner, tariff never used', () => {
    for (const reach of ENDS) for (const tariff of ['priced', 'none'] as const) expect(row({ priced: 'lines', reach, tariff, words: 'not_included' })).toMatchObject({ row: 'P1', by: 'partner', from: 'quote', chargesExcluded: false, deliveryExcluded: false, complete: true });
    expect(row({ priced: 'covered', reach: 'reaches' })).toMatchObject({ row: 'P1', from: 'covered' });
  });
  it('[dest-row:P2] lines and a stop short: the lines are the charges at the stop; the destination\'s own charges are our tariff, else stated; the delivery stated', () => {
    expect(row({ priced: 'lines', reach: 'stops_short', tariff: 'priced' })).toMatchObject({ row: 'P2', by: 'partner', own: 'tariff', chargesExcluded: false, stopChargesExcluded: false, deliveryExcluded: true, complete: false });
    expect(row({ priced: 'lines', reach: 'stops_short' })).toMatchObject({ row: 'P2', own: 'not_included', chargesExcluded: true, deliveryExcluded: true });
  });
  it('[dest-row:I1] says included: priced by the partner (no tariff); the only words that settle the charges as the partner\'s', () => {
    for (const reach of ENDS) expect(row({ words: 'included', reach, tariff: 'priced' })).toMatchObject({ row: 'I1', by: 'partner', from: 'included', complete: true });
  });
  it('[dest-row:I2] says included, stops short: included at the stop; the destination\'s own charges are our tariff, else stated; the delivery stated', () => {
    expect(row({ words: 'included', reach: 'stops_short', tariff: 'priced' })).toMatchObject({ row: 'I2', by: 'partner', from: 'included', own: 'tariff', chargesExcluded: false, deliveryExcluded: true, complete: false });
    expect(row({ words: 'included', reach: 'stops_short' })).toMatchObject({ row: 'I2', own: 'not_included', chargesExcluded: true });
    expect(row({ answer: 'included', reach: 'stops_short' })).toMatchObject({ row: 'I2', own: 'not_included', chargesExcluded: true });
  });
  it('[dest-row:X1] says not included, a tariff line: priced by our tariff, never stated as not included', () => {
    for (const reach of ENDS) expect(row({ words: 'not_included', reach, tariff: 'priced' })).toMatchObject({ row: 'X1', by: 'tariff', chargesExcluded: false, complete: true });
  });
  it('[dest-row:X2] says not included, no tariff line: stated as not included', () => {
    for (const tariff of ['none', 'unpriced'] as const) expect(row({ words: 'not_included', reach: 'reaches', tariff })).toMatchObject({ row: 'X2', by: 'not_included', chargesExcluded: true, deliveryExcluded: false, complete: false });
  });
  it('[dest-row:R1] reaches (door), nothing said of the charges, a tariff line: ASKED by name (never assumed); included -> the partner\'s price; not included -> our tariff', () => {
    expect(row({ reach: 'reaches', tariff: 'priced' })).toMatchObject({ row: 'R1', by: 'ask', ask: 'charges', chargesExcluded: false, complete: false });
    expect(row({ reach: 'reaches', tariff: 'priced', answer: 'included' })).toMatchObject({ row: 'R1', by: 'partner', from: 'included', complete: true, ask: null });
    expect(row({ reach: 'reaches', tariff: 'priced', answer: 'not_included' })).toMatchObject({ row: 'R1', by: 'tariff', chargesExcluded: false, complete: true });
  });
  it('[dest-row:R2] reaches, nothing said, no tariff line: asked; not included -> stated', () => {
    for (const tariff of ['none', 'unpriced'] as const) expect(row({ reach: 'reaches', tariff })).toMatchObject({ row: 'R2', by: 'ask', ask: 'charges', complete: false });
    expect(row({ reach: 'reaches', answer: 'not_included' })).toMatchObject({ row: 'R2', by: 'not_included', chargesExcluded: true, complete: false });
    expect(row({ reach: 'reaches', answer: 'included' })).toMatchObject({ row: 'R2', by: 'partner', from: 'included', complete: true });
  });
  it('[dest-row:E1] a port end that is the destination, a tariff line: asked by name; not included -> our tariff, included -> the partner', () => {
    expect(row({ reach: 'stated', tariff: 'priced' })).toMatchObject({ row: 'E1', by: 'ask', ask: 'charges', chargesExcluded: false, complete: false });   // main session: asked, as R1 and Q1
    expect(row({ reach: 'stated', tariff: 'priced', answer: 'not_included' })).toMatchObject({ row: 'E1', by: 'tariff', chargesExcluded: false, complete: true, ask: null });
    expect(row({ reach: 'stated', tariff: 'priced', answer: 'included' })).toMatchObject({ row: 'E1', by: 'partner', from: 'included', complete: true });
  });
  it('[dest-row:E2] a port end that is the destination, no tariff line: asked like R2 and Q2 (port-to-port words do not settle the port charges either way); not included -> stated', () => {
    expect(row({ reach: 'stated' })).toMatchObject({ row: 'E2', by: 'ask', ask: 'charges', complete: false });
    expect(row({ reach: 'stated', answer: 'not_included' })).toMatchObject({ row: 'E2', by: 'not_included', chargesExcluded: true, complete: false });
    expect(row({ reach: 'stated', answer: 'included' })).toMatchObject({ row: 'E2', by: 'partner', from: 'included', complete: true });
  });
  it('[dest-row:Q1] not stated, a tariff line: asked by name; included -> the partner\'s price; not included -> our tariff', () => {
    expect(row({ tariff: 'priced' })).toMatchObject({ row: 'Q1', by: 'ask', ask: 'charges', complete: false });
    expect(row({ tariff: 'priced', answer: 'included' })).toMatchObject({ row: 'Q1', by: 'partner', complete: true });
    expect(row({ tariff: 'priced', answer: 'not_included' })).toMatchObject({ row: 'Q1', by: 'tariff', chargesExcluded: false, complete: true });
  });
  it('[dest-row:Q2] not stated, no tariff line: asked; not included -> stated', () => {
    expect(row({})).toMatchObject({ row: 'Q2', by: 'ask', ask: 'charges', complete: false });
    expect(row({ answer: 'not_included' })).toMatchObject({ row: 'Q2', by: 'not_included', chargesExcluded: true, complete: false });
  });
  it('[dest-row:S1] stops short, nothing said, a tariff line: our tariff keeps the destination\'s charges; only the delivery is stated', () => {
    expect(row({ reach: 'stops_short', tariff: 'priced' })).toMatchObject({ row: 'S1', by: 'tariff', chargesExcluded: false, stopChargesExcluded: false, deliveryExcluded: true, complete: false });
  });
  it('[dest-row:S2] stops short, nothing said, no tariff line: "Destination charges not included" and the delivery', () => {
    expect(row({ reach: 'stops_short' })).toMatchObject({ row: 'S2', by: 'not_included', chargesExcluded: true, stopChargesExcluded: false, deliveryExcluded: true, complete: false });
  });
  it('[dest-row:S3] stops short, says not included, a tariff line: our tariff for the destination; the charges at the stop and the delivery stated', () => {
    expect(row({ reach: 'stops_short', words: 'not_included', tariff: 'priced' })).toMatchObject({ row: 'S3', by: 'tariff', chargesExcluded: false, stopChargesExcluded: true, deliveryExcluded: true, complete: false });
  });
  it('[dest-row:S4] stops short, says not included, no tariff line: the destination\'s charges, the charges at the stop and the delivery stated', () => {
    expect(row({ reach: 'stops_short', words: 'not_included' })).toMatchObject({ row: 'S4', by: 'not_included', chargesExcluded: true, stopChargesExcluded: true, deliveryExcluded: true, complete: false });
  });
  it('[dest-row:C1] contradictory words: asked (the person reads both); the tariff never used', () => {
    for (const tariff of ['priced', 'none'] as const) expect(row({ words: 'both', reach: 'reaches', tariff })).toMatchObject({ row: 'C1', by: 'ask', ask: 'words', chargesExcluded: true, complete: false });
  });
  it('[dest-row:C2] contradictory words and a stop short: asked for the charges at the stop, the delivery stated', () => {
    expect(row({ words: 'both', reach: 'stops_short', tariff: 'priced' })).toMatchObject({ row: 'C2', by: 'ask', ask: 'words', own: 'tariff', chargesExcluded: false, stopChargesExcluded: true, deliveryExcluded: true, complete: false });
    expect(row({ words: 'both', reach: 'stops_short' })).toMatchObject({ row: 'C2', own: 'not_included', chargesExcluded: true });
  });
  const all: DestCase[] = [];
  for (const ours of [true, false]) for (const priced of [null, 'lines', 'covered'] as const) for (const words of [null, 'included', 'not_included', 'both'] as const)
    for (const reach of ['reaches', 'stops_short', 'stated', 'not_stated'] as const) for (const tariff of ['priced', 'unpriced', 'none'] as const) all.push({ ours, priced, words, reach, tariff });
  it('nothing is assumed: only lines, a person\'s tick or the word "included" make the partner price the charges; a tariff-priced row never states the charges as not included', () => {
    for (const c of all) {
      const o = destinationOutcome(c);
      if (o.by === 'partner') expect(c.priced !== null || c.words === 'included', JSON.stringify(c)).toBe(true);   // with no answer: only the partner's own word
      if (c.reach !== 'stops_short' && !c.priced && c.words === null) expect(o.ask, JSON.stringify(c)).toBe(c.ours ? 'charges' : null);   // silence on the charges is always asked
      if (o.by === 'tariff' || o.by === 'not_ours' || (o.by === 'partner' && o.own !== 'not_included')) expect(o.chargesExcluded, JSON.stringify(c)).toBe(false);
      // second W3 review: on a stop short nothing about the destination's own charges is left unsaid: they are priced (our tariff, or the partner's for S-rows' tariff) or stated
      if (c.ours && c.reach === 'stops_short') expect(o.own === 'tariff' || o.by === 'tariff' || o.chargesExcluded, JSON.stringify(c)).toBe(true);
      if (o.by === 'tariff') expect(c.tariff).toBe('priced');
      if (o.stopChargesExcluded) expect(c.reach === 'stops_short' && (c.words === 'not_included' || c.words === 'both'), JSON.stringify(c)).toBe(true);
    }
  });
  it('a No never moves the price beyond what is shown: who prices the destination is the same before and after the rate is found to stop short (an unanswered charges question cannot be chosen, so it is answered first)', () => {
    for (const c0 of all) for (const answer of [null, 'included', 'not_included'] as const) {
      const c = { ...c0, answer };
      if (c.reach === 'stops_short' || (answer && (c.words !== null || c.priced !== null))) continue;   // the charges question is only ever asked on rows R and Q
      const before = destinationOutcome(c), after = destinationOutcome({ ...c, reach: 'stops_short' });
      if (before.ask === 'charges') continue;
      expect(after.by, JSON.stringify(c)).toBe(before.by);
      expect(after.from, JSON.stringify(c)).toBe(before.from);
      // the only cost a No adds is our tariff for the destination's own charges where the partner's lines or words now stand for the stop (P2, I2, C2): the screen shows it, the choice checks it
      if (after.own === 'tariff') expect(before.by === 'partner' || before.by === 'ask', JSON.stringify(c)).toBe(true);
    }
  });
});

describe('the partner\'s words on the destination charges (destinationWordsOf)', () => {
  it('reads "not included", "included", both, or nothing, clause by clause; only words that name the destination charges', () => {
    expect(destinationWordsOf(['Destination charges are NOT included (for the consignee’s account).'])).toBe('not_included');
    expect(destinationWordsOf(['DTHC for consignee account'])).toBe('not_included');
    expect(destinationWordsOf(['USD 1,500 per 40HC all in, DTHC included'])).toBe('included');
    expect(destinationWordsOf(['Door to door, destination charges inclusive'])).toBe('included');
    expect(destinationWordsOf(['DTHC included, duties not included'])).toBe('included');   // duties are not the destination charges
    expect(destinationWordsOf(['Destination charges included', 'Destination charges are NOT included.'])).toBe('both');
    expect(destinationWordsOf(['Our all-in rate is USD 1,000 for the whole shipment, port to port.', null, ''])).toBeNull();
    expect(destinationWordsOf(['Delivery not included'])).toBeNull();   // the delivery is the coverage, not the charges
    expect(destinationWordsOf(['رسوم الوجهة غير شاملة'])).toBe('not_included');
  });
});

describe('comparedPrice follows the table; the exclusions name exactly what is not priced', () => {
  const need = neededComponents('FOB', 'buyer');
  const conv = (a: number) => a;
  const tariff: TariffOffer = { found: true, totals: [{ currency: 'USD', total: 240 }], unpriced: [] };
  const q: PricedInput = { freight: { amount: 800, currency: 'USD' }, sections: [], chargeNotes: [] };
  it('S1: a rate that stops short keeps our tariff; S3 adds the charges at the stop; X1 fills by the tariff; I1 takes nothing; R1/R2 ask, then follow the answer', () => {
    expect(comparedPrice(need, { ...q, reach: 'stops_short' }, conv, 'USD', tariff)).toMatchObject({ price: 1040, reasons: [], components: { destination: { state: 'filled', from: 'tariff', amount: 240 } } });
    // P2: the partner's lines are the charges at the stop; our tariff adds the destination's own; without a tariff line they are stated
    expect(comparedPrice(need, { ...q, sections: [{ section: 'destination', currency: 'USD', total: 50 }], reach: 'stops_short' }, conv, 'USD', tariff)).toMatchObject({ price: 1090, reasons: [], components: { destination: { state: 'priced', from: 'quote', amount: 290 } } });
    expect(comparedPrice(need, { ...q, sections: [{ section: 'destination', currency: 'USD', total: 50 }], reach: 'stops_short' }, conv, 'USD', null)).toMatchObject({ price: 850, reasons: [{ code: 'part_missing', params: { own: '1', row: 'P2' } }] });
    expect(comparedPrice(need, { ...q, reach: 'stops_short', destWords: 'included' }, conv, 'USD', tariff)).toMatchObject({ price: 1040, reasons: [], components: { destination: { state: 'priced', from: 'included', amount: 240 } } });
    expect(comparedPrice(need, { ...q, reach: 'stops_short', destWords: 'both' }, conv, 'USD', tariff)).toMatchObject({ price: 1040, reasons: [{ code: 'dest_words_differ' }], components: { destination: { state: 'filled', from: 'tariff', amount: 240 } } });
    expect(comparedPrice(need, { ...q, reach: 'stops_short', destWords: 'not_included' }, conv, 'USD', tariff)).toMatchObject({ price: 1040, reasons: [{ code: 'stop_charges_excluded', params: { row: 'S3' } }] });
    expect(comparedPrice(need, { ...q, reach: 'reaches', destWords: 'not_included' }, conv, 'USD', tariff)).toMatchObject({ price: 1040, reasons: [], components: { destination: { state: 'filled', from: 'tariff', amount: 240 } } });
    expect(comparedPrice(need, { ...q, reach: 'stated', destWords: 'included' }, conv, 'USD', tariff)).toMatchObject({ price: 800, reasons: [], components: { destination: { state: 'priced', from: 'included', amount: null } } });
    expect(comparedPrice(need, { ...q, reach: 'reaches' }, conv, 'USD', tariff)).toMatchObject({ price: 800, reasons: [{ code: 'dest_charges_ask', params: { row: 'R1', tariff: '240.00', currency: 'USD' } }] });
    expect(comparedPrice(need, { ...q, reach: 'reaches', destAnswer: 'not_included' }, conv, 'USD', tariff)).toMatchObject({ price: 1040, reasons: [], components: { destination: { state: 'filled', from: 'tariff' } } });
    expect(comparedPrice(need, { ...q, reach: 'reaches', destAnswer: 'included' }, conv, 'USD', tariff)).toMatchObject({ price: 800, reasons: [], components: { destination: { state: 'priced', from: 'included' } } });
    expect(comparedPrice(need, { ...q, reach: 'reaches' }, conv, 'USD', null)).toMatchObject({ price: 800, reasons: [{ code: 'dest_charges_ask', params: { row: 'R2' } }] });
    expect(comparedPrice(need, { ...q, reach: 'reaches', destAnswer: 'not_included' }, conv, 'USD', null)).toMatchObject({ price: 800, reasons: [{ code: 'part_missing', component: 'destination', params: { row: 'R2' } }] });
    expect(comparedPrice(need, { ...q, reach: 'reaches', destWords: 'both' }, conv, 'USD', tariff).reasons).toMatchObject([{ code: 'dest_words_differ', component: 'destination', params: { row: 'C1' } }]);
  });
  it('the exclusion lines: the charges at the stop and the delivery from it, by place and lane, in English and Arabic; the plain words when no place is named', () => {
    const reasons: Array<{ code: string; component: string; params: Record<string, string> }> = [
      { code: 'stop_charges_excluded', component: 'destination', params: { component: 'destination', at: 'Jebel Ali' } },
      { code: 'stops_short', component: 'destination', params: { stops: 'Jebel Ali', dest: 'Hamad' } },
    ];
    const u = unpricedItems(reasons);
    expect(u.items[0]).toMatchObject({ component: 'destination', parts: [{ kind: 'charges', at: 'Jebel Ali' }, { kind: 'delivery', from: 'Jebel Ali', to: 'Hamad' }], text: 'Destination charges at Jebel Ali are not priced; Delivery from Jebel Ali to Hamad is not priced' });
    const ex = exclusionLines(u.items);
    expect(ex).toEqual([{ component: 'destination', code: 'not_included', at: 'Jebel Ali' }, { component: 'destination', code: 'delivery_not_included', from: 'Jebel Ali', to: 'Hamad' }]);
    expect(ex.map((e) => exclusionText(e, 'en'))).toEqual(['Destination charges at Jebel Ali not included', 'Delivery from Jebel Ali to Hamad not included']);
    expect(ex.map((e) => exclusionText(e, 'ar'))).toEqual(['رسوم الوجهة في Jebel Ali غير مشمولة', 'التوصيل من Jebel Ali إلى Hamad غير مشمول']);
    // a stop with no name: the plain charges line and the delivery to the destination; a lane on two lanes
    const v = exclusionLines(unpricedItems([{ code: 'part_missing', component: 'destination', params: { component: 'destination' } }, { code: 'stops_short', component: 'destination', params: { dest: 'Hamad', kind: 'port', leg: '2' } }]).items);
    expect(v.map((e) => exclusionText(e, 'en'))).toEqual(['Destination charges not included', 'Delivery to Hamad not included (lane 2)']);
    // second W3 review: on two lanes, lane 1 stops short of the join and lane 2 asks the charges question: two items, the delivery line kept and ticked on its own
    const two = unpricedItems([{ code: 'stops_short', component: 'destination', params: { stops: 'Jebel Ali', dest: 'Dammam', leg: '1' } }, { code: 'dest_charges_ask', component: 'destination', params: { dest: 'Riyadh', quote: 'q2', leg: '2' } }]).items;
    expect(two.map((i) => ({ ask: !!i.ask, text: i.text }))).toEqual([{ ask: false, text: 'Delivery from Jebel Ali to Dammam is not priced (lane 1)' }, { ask: true, text: 'The partner’s price does not say whether destination charges at Riyadh are included' }]);
    expect(ackSatisfied(two, ['destination:not_included']).missing.map((i) => i.ask ? 'ask' : 'delivery')).toEqual(['delivery']);   // the answer alone does not tick the delivery
    expect(ackSatisfied(two, ['destination']).missing.map((i) => i.ask ? 'ask' : 'delivery')).toEqual(['ask']);                   // the tick alone does not answer the question
    expect(ackSatisfied(two, ['destination', 'destination:included']).ok).toBe(true);
    // third W3 review: a stop with no name keeps its own words, never the plain destination wording (our tariff may price the destination's own)
    const un = unpricedItems([{ code: 'stop_charges_excluded', component: 'destination', params: { at_stop: '1' } }, { code: 'stops_short', component: 'destination', params: { dest: 'Hamad', said: 'delivery not included' } }]);
    expect(un.items[0]!.text).toBe('Destination charges where the rate stops are not priced; Delivery to Hamad is not priced');
    expect(exclusionLines(un.items).map((e) => exclusionText(e, 'en'))).toEqual(['Destination charges where the rate stops not included', 'Delivery to Hamad not included']);
    expect(exclusionLines(un.items).map((e) => exclusionText(e, 'ar'))).toEqual(['رسوم الوجهة حيث ينتهي السعر غير مشمولة', 'التوصيل إلى Hamad غير مشمول']);
    // S4: the destination's own charges, the charges at the stop and the delivery
    const s4 = exclusionLines(unpricedItems([{ code: 'stop_charges_excluded', component: 'destination', params: { at: 'Jebel Ali' } }, { code: 'part_missing', component: 'destination', params: { component: 'destination' } }, { code: 'stops_short', component: 'destination', params: { stops: 'Jebel Ali', dest: 'Hamad' } }]).items);
    expect(s4.map((e) => exclusionText(e, 'en'))).toEqual(['Destination charges not included', 'Destination charges at Jebel Ali not included', 'Delivery from Jebel Ali to Hamad not included']);
    // a gap at the destination itself keeps the plain words (exactly the destination charges)
    expect(exclusionLines(unpricedItems([{ code: 'part_missing', component: 'destination', params: { component: 'destination' } }]).items)).toEqual([{ component: 'destination', code: 'not_included' }]);
    expect(reasonText('stop_charges_excluded', { at: 'Jebel Ali' }, 'en')).toBe('The partner says the destination charges at Jebel Ali, where its rate stops, are not included.');
  });
});
