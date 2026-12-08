// Round 3.4: the partner-quote reader improvement loop (docs/records/PARTNER-LOOP-3.4.md). Each grounding or rule change, and the two hard rules beside it:
//   1. no wrong money figure (prefer blank: options or nothing);
//   2. coverage is never read as reaching the destination when the reply says it stops short; when the reader is unsure the reading is "not stated".
import { describe, expect, it } from 'vitest';
import type { Mode, PartnerQuoteRead, PartnerReplyRead, QuoteReaderContext, ReplyMail } from '../src/contracts.ts';
import { heuristicQuote, joinSpacedThousands, keepLimited, limitedSaid, limitingLine, limitPlaceOf, partnerWords, readPartnerReply, withLimitPlace, type ModelQuote } from '../src/quote/index.ts';
import { headerAbove } from '../src/quote/rows.ts';
import { productLane } from '../../../fixtures/partner-cases/run.ts';
import { FakeReader, modelAnswer } from './model-kit.ts';

const TODAY = new Date('2026-12-01T00:00:00Z');
const ctx = (reader: FakeReader | null, mode: Mode = 'FCL', equipment: Record<string, unknown> = { container_type: '40HC', count: 1 }, places?: QuoteReaderContext['places']): QuoteReaderContext => ({ reader, today: TODAY, lane: { mode, equipment }, incoterm: null, ...(places ? { places } : {}) });
const mail = (body: string, subject = 'RE: Rate request'): ReplyMail => ({ subject, body });
const viaModel = async (body: string, a: Partial<ModelQuote>, mode: Mode = 'FCL', equipment?: Record<string, unknown>, subject?: string, places?: QuoteReaderContext['places']) =>
  readPartnerReply(mail(body, subject), ctx(new FakeReader(modelAnswer(a)), mode, equipment, places));
/** The lane's places, as the service gives them for a reply about one lane (Shanghai to Hamad; Singapore to a Doha warehouse). */
const SEA_PLACES = { origin: { locode: 'CNSHA', names: ['Shanghai'] }, destination: { locode: 'QAHMD', names: ['Hamad'] } };
const AIR_PLACES = { origin: { locode: 'SGSIN', names: ['Singapore'] }, destination: { locode: 'QADOH', names: ['Doha Industrial Area'] } };
const q = (r: { read: PartnerReplyRead }): PartnerQuoteRead => { if (r.read?.kind !== 'quote') throw new Error(`not a quote: ${JSON.stringify(r.read)}`); return r.read; };
const FCL = { unit: 'per_container' as const, unit_amount: 2000, unit_said: '40HC' };

describe('the partner’s limiting words (coverage.ts LIMITING), new forms', () => {
  it('"airport to airport only", "لغاية ... فقط" and "لا يشمل ... ولا التوصيل" are limiting words', () => {
    expect(limitedSaid('USD 3.15 per kg, SIN to DOH, airport to airport only.')).toBe(true);
    expect(limitedSaid('سعر الشاحنة 3,200 ريال سعودي، لغاية منفذ أبو سمرة الحدودي فقط.')).toBe(true);
    expect(limitedSaid('لا يشمل التخليص الجمركي ولا التوصيل داخل قطر.')).toBe(true);
    expect(limitingLine('Rate USD 900.\nExcl. inland haulage.\nThanks')).toBe('Excl. inland haulage.');
  });
  it('a clause that excludes something else is not a stop short (never across a comma, or a word joined by "و")', () => {
    for (const t of ['Delivery included, duties not included.', 'Delivery included; customs not included', 'لا يشمل التخليص، السعر شامل التوصيل', 'لا يشمل التخليص والسعر شامل التوصيل']) expect(limitedSaid(t), t).toBe(false);
    for (const t of ['Delivery to Doha is not included.', 'لا يشمل التخليص والتوصيل', 'لا يشمل رسوم التخليص ولا التوصيل']) expect(limitedSaid(t), t).toBe(true);
  });
  it('an ordinary reply holds none', () => {
    for (const t of ['USD 1,450 per 40HC, airport to airport.', 'السعر شامل التوصيل', 'Rate valid until 31 Dec 2026, door to door.']) expect(limitedSaid(t)).toBe(false);
    expect(limitingLine('USD 1,450 per 40HC CY/CY')).toBeNull();
  });
});

describe('HARD RULE 2: coverage is never read as reaching when the reply says it stops short (model path)', () => {
  it('limiting words outside the model’s phrase still make the reading limited (the whole mail is read)', async () => {
    const r = q(await viaModel('USD 2,000 per 40HC, port to port. Excl. inland haulage to Doha.', { ...FCL, coverage_from: 'port', coverage_to: 'port', coverage_text: 'port to port' }));
    expect(r.coverage).toMatchObject({ from: 'port', to: 'port', limited: true });
  });
  it('the model says door, the mail says delivery is not included: the door end is not taken, the reading is limited', async () => {
    const r = await viaModel('USD 2,000 per 40HC door to door. Excluding delivery to the consignee.', { ...FCL, coverage_from: 'door', coverage_to: 'door', coverage_text: 'door to door' });
    expect(q(r).coverage?.to).not.toBe('door');
    expect(q(r).coverage?.limited).toBe(true);
    expect(r.notes.join(' ')).toMatch(/stops short/);
  });
  it('the model gave no coverage and the mail stops short: the stop short is kept (never "not stated", never door)', async () => {
    expect(q(await viaModel('USD 2,050 per 40HC. Excl. inland haulage. Transit 26 days.', { ...FCL, unit_amount: 2050 })).coverage).toEqual({ from: null, to: 'port', covers_to: null, text: 'USD 2,050 per 40HC. Excl. inland haulage. Transit 26 days.', limited: true });
    expect(q(await viaModel('سعرنا USD 1,950 لكل حاوية 40HC، غير شامل التوصيل.', { ...FCL, unit_amount: 1950 })).coverage).toMatchObject({ to: 'port', limited: true });
    const both = q(await viaModel('USD 2,000 per 40HC, door to door.\nDelivery not included.', FCL)).coverage;
    expect(both?.to).not.toBe('door');
    expect(both?.limited).toBe(true);
  });
  it('with no limiting words and no coverage from the model, coverage stays not stated (null)', async () => {
    expect(q(await viaModel('USD 2,000 per 40HC, transit 25 days.', FCL)).coverage).toBeNull();
  });
  it('many stop-short phrasings: none reads as reaching the door', async () => {
    const stops = ['Excl. inland haulage.', 'Port to port only.', 'Rate up to Jebel Ali only.', 'CY only.', 'Not including delivery.', 'Inland trucking is not included.', 'airport to airport only', 'غير شامل التوصيل', 'السعر حتى ميناء جبل علي فقط', 'لا يشمل التخليص ولا التوصيل'];
    for (const s of stops) {
      const r = q(await viaModel(`USD 2,000 per 40HC door to door. ${s}`, { ...FCL, coverage_from: 'door', coverage_to: 'door', covers_to: 'Doha', coverage_text: 'door to door' }));
      expect(r.coverage?.to, s).not.toBe('door');
      expect(r.coverage?.limited, s).toBe(true);
    }
  });
});

describe('[coverage-case:C] the limit only in a "not included" sentence (model reader)', () => {
  it('the model gives a coverage phrase with no limit; the partner\'s "not included" sentence elsewhere in the mail still makes the reading limited (a stop short, never reaching)', async () => {
    const r = q(await viaModel('USD 2,100 per 40HC ocean freight, port to port.\nNot included: delivery to Doha is not included, duties.', { ...FCL, unit_amount: 2100, coverage_from: 'port', coverage_to: 'port', coverage_text: 'ocean freight, port to port', not_included: ['delivery to Doha is not included'] }));
    expect(r.coverage).toMatchObject({ from: 'port', to: 'port', limited: true });
    expect(r.coverage?.to).not.toBe('door');
  });
});

describe('proposal C (owner, round 4.0): where a LIMITED rate ends, taken from "<place> only" or a route end, only ever a stop short', () => {
  it('"<place> only" after a comma and the end of a written route beside "airport to airport only" are taken, and the reading stays limited', async () => {
    const aMail = 'Our best rate is USD 2,450 per 40HC ocean freight, port to port, Jebel Ali only. Excl. inland haulage.';
    const aModel = { ...FCL, unit_amount: 2450, coverage_from: 'port' as const, coverage_to: 'port' as const, covers_to: 'Jebel Ali', coverage_text: 'port to port, Jebel Ali only' };
    const a = q(await viaModel(aMail, aModel, 'FCL', undefined, undefined, SEA_PLACES));
    expect(a.coverage).toMatchObject({ from: 'port', to: 'port', covers_to: 'Jebel Ali', limited: true });
    const bMail = 'We quote USD 3.15 per kg chargeable, SIN to DOH, airport to airport only.';
    const bModel = { unit: 'per_kg' as const, unit_amount: 3.15, unit_said: 'per kg chargeable', coverage_from: 'airport' as const, coverage_to: 'airport' as const, covers_to: 'DOH', coverage_text: 'airport to airport only' };
    const b = q(await viaModel(bMail, bModel, 'AIR', { chargeable_kg: 210 }, undefined, AIR_PLACES));
    expect(b.coverage).toMatchObject({ from: 'airport', to: 'airport', covers_to: 'DOH', limited: true });
    // [B2, round 4.0 W3] WITHOUT the lane's places (a reply about two lanes, or no lane known) no place is taken: the own-end check cannot run, so the reading stays limited with no place
    expect(q(await viaModel(aMail, aModel)).coverage).toMatchObject({ from: 'port', to: 'port', covers_to: null, limited: true });
    expect(q(await viaModel(bMail, bModel, 'AIR', { chargeable_kg: 210 })).coverage).toMatchObject({ covers_to: null, limited: true });
  });
  it('never a reaching reading: a route end with no limiting words ("door to door Sharjah - Doha", "FRA - DOH airport to airport") is NOT taken', async () => {
    const d = q(await viaModel('USD 1,800 per truck, door to door Sharjah - Doha.', { unit: 'per_truck', unit_amount: 1800, unit_said: 'per truck', coverage_from: 'door', coverage_to: 'door', coverage_text: 'door to door Sharjah - Doha' }, 'FTL', { trucks: 1 }));
    expect(d.coverage?.covers_to ?? null).toBeNull();
    expect(d.coverage?.limited).toBeUndefined();
    const a = q(await viaModel('Air freight FRA - DOH airport to airport USD 2.35 per kg.', { unit: 'per_kg', unit_amount: 2.35, unit_said: 'per kg', coverage_from: 'airport', coverage_to: 'airport', coverage_text: 'FRA - DOH airport to airport' }, 'AIR', { chargeable_kg: 320 }));
    expect(a.coverage?.covers_to ?? null).toBeNull();
  });
  it('never the lane’s destination: a place that names it is not taken (the rate stays limited, with no place)', () => {
    const read: PartnerReplyRead = { kind: 'quote', currency: 'USD', unit_amount: 2450, unit: 'per_container', transit_days: null, etd: null, valid_until: null, carrier: null, notes: null, routing: null, via_port: null,
      coverage: { from: 'port', to: 'port', covers_to: null, text: 'port to port, Doha only', limited: true }, charges: [], charge_notes: [], warnings: [], confidence: 'sure', read_by: 'model' } as unknown as PartnerReplyRead;
    const text = 'USD 2,450 per 40HC, port to port, Doha only. Excl. inland haulage.';
    const places = { origin: { locode: 'CNSHA', names: ['Shanghai'] }, destination: { locode: 'QADOH', names: ['Doha'] } };
    expect((withLimitPlace(read, text, places) as PartnerQuoteRead).coverage).toMatchObject({ covers_to: null, limited: true });
    expect(withLimitPlace(read, text)).toBe(read);   // [B2] no places: the reading is returned unchanged
    const elsewhere = { origin: places.origin, destination: { locode: 'QAMES', names: ['Mesaieed'] } };
    expect((withLimitPlace(read, text, elsewhere) as PartnerQuoteRead).coverage).toMatchObject({ covers_to: 'Doha', limited: true });
    // through the code the place resolves to
    expect((withLimitPlace(read, text, { ...places, destination: { locode: 'QADOH', names: ['Doha Port'] }, codeOf: (w) => (w === 'Doha' ? 'QADOH' : null) }) as PartnerQuoteRead).coverage?.covers_to).toBeNull();
  });
  it('a reading that is not limited is never given a place; nor are words that are not a place ("valid for Hapag Lloyd only", amounts in words, a country)', () => {
    expect(limitPlaceOf('Rate valid for Hapag Lloyd only. Excl. inland haulage.')).toBeNull();
    expect(limitPlaceOf('Total USD Two Thousand Four Hundred Only. Excl. delivery.')).toBeNull();
    expect(limitPlaceOf('Port to port, Qatar only. Excl. delivery.', new Set(['qatar']))).toBeNull();
    expect(limitPlaceOf('Excl. delivery to Doha only.')).toBeNull();   // a clause that excludes something names what is NOT covered
    expect(limitPlaceOf('Rate is up to DOH airport only.')).toBe('DOH');
  });
  it('a delivery-word place is kept ("up to Jebel Ali only")', async () => {
    const r = q(await viaModel('USD 2,000 per 40HC, rate up to Jebel Ali only.', { ...FCL, coverage_to: 'port', covers_to: 'Jebel Ali', coverage_text: 'rate up to Jebel Ali only' }));
    expect(r.coverage).toMatchObject({ to: 'port', covers_to: 'Jebel Ali', limited: true });
  });
});

// keepLimited is NOT wired into correctQuote (change D reverted at the W3 review: a person's correction stores what they set; a proposal for the owner). The helper stays, tested here.
describe('keepLimited (unused helper: change D, a proposal for the owner)', () => {
  const limited = { from: 'port' as const, to: 'port' as const, covers_to: 'Jebel Ali', text: 'up to Jebel Ali only', limited: true };
  it('a corrected coverage stays limited; an emptied one keeps the limit and its words', () => {
    expect(keepLimited(limited, { from: 'port', to: 'door', covers_to: 'Doha', text: null })).toEqual({ from: 'port', to: 'door', covers_to: 'Doha', text: 'up to Jebel Ali only', limited: true });
    expect(keepLimited(limited, null)).toEqual({ from: null, to: null, covers_to: null, text: 'up to Jebel Ali only', limited: true });
  });
  it('a reading that was not limited is corrected as the person typed it', () => {
    const next = { from: 'door' as const, to: 'door' as const, covers_to: 'Doha', text: null };
    expect(keepLimited({ ...limited, limited: undefined }, next)).toEqual(next);
    expect(keepLimited(null, null)).toBeNull();
  });
});

describe('warnings: the model’s own condition sentence that is a schedule or price caveat is also a warning', () => {
  it('"ETD subject to vessel space" put in conditions is carried as a warning, once', async () => {
    const body = 'USD 2,200 per 40HC, transit 25 days.\nETD subject to vessel space, schedule not guaranteed.';
    const r = q(await viaModel(body, { ...FCL, unit_amount: 2200, conditions: 'ETD subject to vessel space, schedule not guaranteed.' }));
    expect(r.warnings).toEqual(['ETD subject to vessel space, schedule not guaranteed.']);
    const both = q(await viaModel(body, { ...FCL, unit_amount: 2200, conditions: 'ETD subject to vessel space, schedule not guaranteed.', warnings: ['ETD subject to vessel space, schedule not guaranteed.'] }));
    expect(both.warnings).toHaveLength(1);
  });
  it('"subject to PSS USD 300" in conditions is a warning; the price stays 2,100 (the PSS is not added)', async () => {
    const r = q(await viaModel('USD 2,100 per 40HC, subject to PSS USD 300 per 40HC. Transit 25 days.', { ...FCL, unit_amount: 2100, conditions: 'USD 2,100 per 40HC, subject to PSS USD 300 per 40HC.' }));
    expect(r.unit_amount).toBe(2100);
    expect(r.warnings.join(' ')).toMatch(/PSS/);
  });
  it('a plain condition is not a warning, and nothing is added that the model did not copy', async () => {
    expect(q(await viaModel('USD 95 per pallet (min 3 pallets).', { unit: 'per_pallet', unit_amount: 95, unit_said: 'pallet', conditions: 'min 3 pallets' }, 'LTL', { pallets: 6 })).warnings).toEqual([]);
    expect(q(await viaModel('USD 2,200 per 40HC.\nSchedule not guaranteed.', { ...FCL, unit_amount: 2200 })).warnings).toEqual([]);
  });
});

describe('the parts and the total', () => {
  const T = 'pls find our rates, per container:\n\nO/F          USD 650\nBAF          USD 120\nTHC (origin) USD 180\n-------------------\nTOTAL        USD 950 per 20GP';
  const part = (section: 'freight' | 'origin' | 'other', label: string, amount: number) => ({ section, label, currency: 'USD', amount, basis: 'per_container' as const, basis_said: '', qty: 0, stated_total: 0, all_in: false, part: true, evidence: '' });
  it('the freight parts alone do not add up but all the parts the model marks do: no warning', async () => {
    const r = q(await viaModel(T, { unit: 'per_container', unit_amount: 950, unit_said: '20GP', charges: [part('freight', 'O/F', 650), part('freight', 'BAF', 120), part('origin', 'THC (origin)', 180), { ...part('freight', 'TOTAL', 950), all_in: true, part: false }] }, 'FCL', { container_type: '20GP', count: 2 }));
    expect(r.unit_amount).toBe(950);
    expect(r.warnings).toEqual([]);
  });
  it('the parts add up to neither: the warning stays (a real mismatch is never hidden)', async () => {
    const r = q(await viaModel(T, { unit: 'per_container', unit_amount: 950, unit_said: '20GP', charges: [part('freight', 'O/F', 650), part('freight', 'BAF', 120), { ...part('freight', 'TOTAL', 950), all_in: true, part: false }] }, 'FCL', { container_type: '20GP', count: 2 }));
    expect(r.warnings.join(' ')).toMatch(/do not add up/);
  });
});

describe('a table’s TOTAL row takes the unit and currency of its caption', () => {
  const T = 'Please see our quotation, door to door Sharjah - Doha, per truck (AED):\n\nFreight          2,100\nBorder charges     250\nEscort             150\n------------------------\nTOTAL            2,700\n\nTransit 4 days.';
  it('the caption is found above a ruled line', () => {
    expect(headerAbove(T, 'TOTAL            2,700')).toBe('Please see our quotation, door to door Sharjah - Doha, per truck (AED):');
  });
  it('the total is read as AED 2,700 per truck; the lines that do not add up to it are said beside the price', async () => {
    const r = await viaModel(T, { currency: 'AED', unit: 'per_truck', unit_amount: 2700, unit_said: 'per truck', price_evidence: 'TOTAL            2,700', coverage_from: 'door', coverage_to: 'door', covers_to: 'Doha', coverage_text: 'door to door Sharjah - Doha',
      charges: [
        { section: 'freight', label: 'Freight', currency: 'AED', amount: 2100, basis: 'per_truck', basis_said: '', qty: 0, stated_total: 0, all_in: false, part: true, evidence: '' },
        { section: 'other', label: 'Border charges', currency: 'AED', amount: 250, basis: 'per_truck', basis_said: '', qty: 0, stated_total: 0, all_in: false, part: true, evidence: '' },
        { section: 'other', label: 'Escort', currency: 'AED', amount: 150, basis: 'per_truck', basis_said: '', qty: 0, stated_total: 0, all_in: false, part: true, evidence: '' },
        { section: 'freight', label: 'TOTAL', currency: 'AED', amount: 2700, basis: 'per_truck', basis_said: '', qty: 0, stated_total: 0, all_in: true, part: false, evidence: 'TOTAL            2,700' },
      ] }, 'FTL', { trucks: 1 }, 'Sharjah > Doha FTL quotation');
    expect(q(r)).toMatchObject({ currency: 'AED', unit: 'per_truck', unit_amount: 2700, coverage: { from: 'door', to: 'door', covers_to: null } });
    expect(q(r).charge_notes.join(' ')).toMatch(/add up to 2500/);
  });
  it('a total row that names its own unit does not take the caption’s', async () => {
    const t = 'Rates per container (USD):\n\n40HC     1,450\n-------------\nTOTAL for 2 x 40HC  2,900';
    const r = await viaModel(t, { unit: 'per_container', unit_amount: 2900, unit_said: '40HC', price_evidence: 'TOTAL for 2 x 40HC  2,900' }, 'FCL', { container_type: '40HC', count: 2 });
    expect(r.read?.kind === 'quote' && r.read.unit === 'per_container' && r.read.unit_amount === 2900).toBe(false);
  });
  it('a TOTAL row under a per-container caption that adds DIFFERENT sizes is not read as one per-container price', async () => {
    const t = 'Rates per container (USD), Jebel Ali - Dammam:\n\n20GP     1,200\n40HC     1,450\n-------------\nTOTAL    2,650';
    const r = await viaModel(t, { unit: 'per_container', unit_amount: 2650, unit_said: '', price_evidence: 'TOTAL    2,650' }, 'FCL', { container_type: '40HC', count: 1 });
    expect(r.read?.kind === 'quote' && r.read.unit === 'per_container' && r.read.unit_amount === 2650).toBe(false);
  });
});

describe('HARD RULE 1, rules: a space between the thousands, and "<size> rate - <price>"', () => {
  it('joinSpacedThousands joins only a figure right beside its currency that is not a count', () => {
    expect(joinSpacedThousands('rate is 1 450 AED per truck')).toBe('rate is 1450 AED per truck');
    expect(joinSpacedThousands('AED 1 450 per truck')).toBe('AED 1450 per truck');
    expect(joinSpacedThousands('USD 12 500.50 lump sum')).toBe('USD 12500.50 lump sum');
    expect(joinSpacedThousands('option 2 100 USD per cbm')).toBe('option 2 100 USD per cbm');
    expect(joinSpacedThousands('no. 3 450 USD')).toBe('no. 3 450 USD');
    expect(joinSpacedThousands('2 x 1 450 USD')).toBe('2 x 1 450 USD');
    expect(joinSpacedThousands('transit 3 450 days')).toBe('transit 3 450 days');
  });
  it('joins across ONE space, no-break space or thin space only; never a tab, two spaces, or a count column', () => {
    expect(joinSpacedThousands('1\u00a0450 AED')).toBe('1450 AED');
    expect(joinSpacedThousands('EUR 1\u202f480')).toBe('EUR 1480');
    expect(joinSpacedThousands('EUR 1\u2009480')).toBe('EUR 1480');
    expect(joinSpacedThousands('rate per truck 1 450 AED')).toBe('rate per truck 1450 AED');
    for (const t of ['Trucks\t3\t450 USD', 'Trucks\t3 450 USD', 'rate 1\t450 AED', 'AED 1\t450', 'AED 1  450', 'Pallets 4 120 USD', 'Trucks: 3 450 USD', '3 trucks 450 USD', '| 2 | 1 450 USD |']) expect(joinSpacedThousands(t), t).toBe(t);
  });
  it('a tab-separated row is read on its tabs, never joined after the spaces are collapsed: no wrong figure', () => {
    const lane = { mode: 'FTL' as Mode, equipment: { trucks: 3 } };
    const tab = heuristicQuote(mail('Trucks\t3\t450 USD per truck\nTransit 2 days.'), TODAY, lane);
    expect(tab?.kind === 'quote' && tab.unit_amount === 3450).toBe(false);
    const pallets = heuristicQuote(mail('Pallets 4 120 USD per pallet'), TODAY, { mode: 'LTL', equipment: { pallets: 4 } });
    expect(pallets?.kind === 'quote' && pallets.unit_amount === 4120).toBe(false);
    expect(heuristicQuote(mail('Rate: 1 450 AED per truck'), TODAY, lane)).toMatchObject({ kind: 'quote', unit_amount: 1450 });
  });
  it('the rules read "1 450 AED per truck" as 1,450, so the model’s 1,450 is not met by a cross-check of 450', async () => {
    const rules = heuristicQuote(mail('rate is 1 450 AED per truck, Jebel Ali to your warehouse in Doha. Transit 3 days.'), TODAY, { mode: 'FTL', equipment: { trucks: 1 } });
    expect(rules).toMatchObject({ kind: 'quote', currency: 'AED', unit: 'per_truck', unit_amount: 1450 });
  });
  it('a count before the figure: the rules do not join it, so a model reading of 2,100 is NOT taken (the cross-check disagrees; nothing is taken)', async () => {
    const r = await viaModel('Option 2 100 USD per truck, transit 3 days.', { currency: 'USD', unit: 'per_truck', unit_amount: 2100, unit_said: 'truck', price_evidence: 'Option 2 100 USD per truck, transit 3 days.' }, 'FTL', { trucks: 1 });
    expect(r.read?.kind).not.toBe('quote');
  });
  it('"40HC rate - USD 3100 all in" is per container; "2 x 40HC rate USD 2,900" is not', () => {
    expect(heuristicQuote(mail('Pls see subject for the rate.', 'RE: RFQ 40HC rate - USD 3100 all in'), TODAY, { mode: 'FCL', equipment: { container_type: '40HC', count: 1 } })).toMatchObject({ kind: 'quote', unit: 'per_container', unit_amount: 3100 });
    const two = heuristicQuote(mail('2 x 40HC rate USD 2,900'), TODAY, { mode: 'FCL', equipment: { container_type: '40HC', count: 2 } });
    expect(two?.kind === 'quote' && two.unit === 'per_container' && two.unit_amount === 2900).toBe(false);
    const other = heuristicQuote(mail('20GP rate - USD 1,200'), TODAY, { mode: 'FCL', equipment: { container_type: '40HC', count: 1 } });
    expect(other?.kind === 'quote' && other.unit === 'per_container' && other.unit_amount === 1200).toBe(false);
  });
});

describe('a forwarded offer is the reply (text.ts partnerWords)', () => {
  const fwd = 'مرحباً، نحيل لكم عرض زميلنا أدناه.\n\n---------- رسالة محولة ----------\nمن: قسم التسعير <pricing@x.test>\n\nالسعر 120 دولار لكل بالتة (pallet) من الكويت إلى الدوحة. صالح حتى 31/12/2026.\n';
  it('kept when the partner’s own words hold no figure', () => {
    expect(partnerWords(fwd)).toContain('السعر 120 دولار');
    expect(partnerWords(fwd)).not.toContain('pricing@x.test');
    expect(partnerWords('Please see below.\n\n---------- Forwarded message ----------\nFrom: Ops <ops@y.test>\nSubject: rate\n\nUSD 95 per pallet.')).toContain('USD 95 per pallet.');
  });
  it('not kept when the partner’s own words already hold a figure, or when there is no forwarded message', () => {
    expect(partnerWords('Our rate is USD 100 per pallet.\n\n---------- Forwarded message ----------\nFrom: a <a@b.test>\n\nUSD 95 per pallet.')).not.toContain('USD 95');
    expect(partnerWords('Thanks, noted.\n\nOn Mon, 1 Dec 2026 at 10:00, Ali <ali@x.test> wrote:\n> USD 95 per pallet')).toBe('Thanks, noted.');
  });
  it('a price written only in the forwarded part is offered to a person, never taken as a single price (model path and rules path)', async () => {
    const body = 'Please see our colleague’s offer below.\n\n---------- Forwarded message ----------\nFrom: Ops <ops@y.test>\nSubject: rate\n\nUSD 95 per pallet, Kuwait to Doha, 5 days.';
    const r = await viaModel(body, { currency: 'USD', unit: 'per_pallet', unit_amount: 95, unit_said: 'pallet', price_evidence: 'USD 95 per pallet, Kuwait to Doha, 5 days.' }, 'LTL', { pallets: 5 }, 'Fwd: LTL Kuwait Doha');
    expect(r.read).toMatchObject({ kind: 'options', options: [{ currency: 'USD', unit_amount: 95, unit: 'per_pallet' }] });
    expect(r.read?.kind === 'options' ? r.read.why : '').toMatch(/forwarded/);
    const rules = await readPartnerReply(mail(body, 'Fwd: LTL Kuwait Doha'), ctx(null, 'LTL', { pallets: 5 }));
    expect(rules.read?.kind).toBe('options');
  });
  it('a price in the partner’s own words stays a quote (a forward below it is not read)', async () => {
    const body = 'Our rate is USD 100 per pallet.\n\n---------- Forwarded message ----------\nFrom: a <a@b.test>\n\nUSD 95 per pallet.';
    const r = await viaModel(body, { currency: 'USD', unit: 'per_pallet', unit_amount: 100, unit_said: 'pallet', price_evidence: 'Our rate is USD 100 per pallet.' }, 'LTL', { pallets: 5 });
    expect(q(r)).toMatchObject({ unit_amount: 100 });
  });
});

describe('the harness works a total out on the product’s lane keys (fixtures/partner-cases/run.ts productLane)', () => {
  it('maps the fresh and held-out sets’ own spellings, and leaves the product’s keys alone', () => {
    expect(productLane({ mode: 'AIR', equipment: { chargeableWeightKg: 320 } }).equipment).toMatchObject({ chargeable_kg: 320 });
    expect(productLane({ mode: 'FTL', equipment: { count: 1 } }).equipment).toMatchObject({ trucks: 1 });
    expect(productLane({ mode: 'FCL', equipment: { containerType: '40HC', count: 2 } }).equipment).toMatchObject({ container_type: '40HC', count: 2 });
    expect(productLane({ mode: 'FCL', equipment: { count: 2 } }).equipment.trucks).toBeUndefined();
    expect(productLane({ mode: 'AIR', equipment: { chargeable_kg: 100, chargeableWeightKg: 320 } }).equipment.chargeable_kg).toBe(100);
  });
});
