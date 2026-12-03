// Round 6 partner-reader rule change (docs/plans/SPOT-PLAN.md, "Round 6: per-container phrasings"): the real-world ways a partner writes "per container" (and the obvious siblings), English and Arabic,
// on the rules path AND the model path. The phrasing table is quote/units.ts, shared by the rules and the check on the model's unit.
import { describe, expect, it } from 'vitest';
import type { JsonReader, JsonTask } from '@spot/kernel';
import type { Mode, PartnerQuoteRead, QuoteReaderContext, ReplyMail } from '../src/contracts.ts';
import { heuristicQuote, readPartnerReply, totalFor, type ModelQuote } from '../src/quote/index.ts';

const TODAY = new Date('2026-12-01T00:00:00Z');
class FakeReader implements JsonReader {
  readonly id = 'fake-model';
  failures = 0;
  constructor(private answer: unknown) {}
  async readJson(_task: JsonTask): Promise<unknown | null> { return this.answer; }
}
const modelAnswer = (o: Partial<ModelQuote> = {}): ModelQuote => ({
  outcome: 'quote', currency: 'USD', unit_amount: 0, unit: 'lump_sum', unit_said: '', transit_days: 0, etd: '', valid_until: '', carrier: '',
  routing: 'none', via_port: '', coverage_from: '', coverage_to: '', covers_to: '', coverage_text: '',
  charges: [], options: [], warnings: [], not_included: [], conditions: '', confidence: 'likely', ...o,
});
const FCL2 = { mode: 'FCL' as Mode, equipment: { container_type: '40HC', count: 2 } };
const mail = (body: string): ReplyMail => ({ subject: 'RE: Rate request', body });
const ctx = (reader: JsonReader | null, lane = FCL2): QuoteReaderContext => ({ reader, today: TODAY, lane, incoterm: null });
const quote = (body: string, lane = FCL2): PartnerQuoteRead => { const r = heuristicQuote(mail(body), TODAY, lane); if (r?.kind !== 'quote') throw new Error(`not a quote: ${JSON.stringify(r)}`); return r; };
const totalOf = (r: PartnerQuoteRead, lane = FCL2) => totalFor(r.unit, r.unit_amount, lane, { weightKg: null, volumeCbm: null });

// [phrase, unit, amount, total for 2 x 40HC]
const pc = (t: string, amount = 1450): [string, string, number, number] => [t, 'per_container', amount, amount * 2];
const ENGLISH: Array<[string, string, number, number | null]> = [
  pc('USD 1,450/40HC'), pc('Ocean freight USD 1450 / 40HC'), pc('USD 1,450 / cntr'), pc('USD 1,450 per cntr'), pc('USD 1,450 p/cntr'), pc('USD 1,450 p/ctr'), pc('USD 1,450 /box'), pc('USD 1,450 per box'),
  pc('USD 1,450 per 20GP'), pc("USD 1,450 per 40' HQ"), pc('USD 1,450 per 40ft HC'), pc('USD 1,450 per 40 ft'), pc('USD 1,450 per FEU'), pc('USD 1,450 per TEU'), pc('USD 1,450 each 40HC'),
  pc('USD 1,450 per unit (40HC)'), pc('USD 1,450 per equipment'), pc('USD 1,450 per container load'), pc('USD 1,450 per FCL'), pc('USD 1,450 per full container'),
  pc('USD 1,450 for 40HC'), pc('USD 1,450 for each 40HC'), pc('USD 1,450 per 1x40HC'), pc('USD 1,450 per 1 x 40HC'), pc('USD 1,450 per one container'),
  pc('USD 1,450 all-in per 40HC'), pc('USD 1,450 all inclusive per container'), pc('USD 1,450 nett per 40HC'),
  pc('Rates in USD. 1450 per 40HC'), pc('All rates in USD: 1450/40HC'),
  pc('Rate per container: USD 1,450'), pc('Rate per 40HC is USD 1,450'), pc('Price per container - USD 1,450'), pc('Per container rate: 1,450 USD'),
  pc('1 x 40HC = USD 1,450'), pc('1x40HC: USD 1,450'),
  pc('USD 1,450 x 2 containers = USD 2,900'), pc('USD 1,450 x 2 x 40HC = USD 2,900'),
  pc('Ocean freight USD 1450 /40HC + BAF USD 120 /40HC'), // the BAF is a surcharge on top (noted), as before
];
// A price for N containers is a total for the shipment, not a price per container.
const TOTALS: Array<[string, number]> = [
  ['Total for 2 x 40HC USD 2,900', 2900], ['Total for 2 x 40HC: USD 2,900', 2900], ['2 x 40HC = USD 2,900', 2900], ['USD 2,900 for 2 x 40HC', 2900], ['USD 2,900 total for 2 x 40HC', 2900], ['All-in 2 x 40HC USD 2,900', 2900],
];
const ARABIC: Array<[string, string, number, number | null]> = [
  ['السعر USD 1,450 لكل حاوية', 'per_container', 1450, 2900], ['السعر USD 1,450 للحاوية', 'per_container', 1450, 2900], ['السعر USD 1,450 للحاوية الواحدة', 'per_container', 1450, 2900],
  ['السعر USD 1,450 للحاوية 40 قدم', 'per_container', 1450, 2900], ['السعر USD 1,450 لكل حاوية 40 قدم', 'per_container', 1450, 2900], ['السعر USD 1,450 لكل كونتينر', 'per_container', 1450, 2900],
  ['السعر USD 1,450 للكونتينر', 'per_container', 1450, 2900], ['السعر USD 1,450 للحاوية الـ40', 'per_container', 1450, 2900], ['السعر USD 1,450 لكل وحدة 40 قدم', 'per_container', 1450, 2900],
  ['سعر الحاوية: USD 1,450', 'per_container', 1450, 2900], ['سعر الحاوية الواحدة 1450 دولار', 'per_container', 1450, 2900], ['حاوية 40 قدم بسعر 1450 دولار', 'per_container', 1450, 2900],
  ['السعر لحاوية 40HC: 1450 دولار', 'per_container', 1450, 2900], ['السعر ١٤٥٠ دولار للحاوية', 'per_container', 1450, 2900], ['السعر USD ١٬٤٥٠ لكل حاوية 40 قدم', 'per_container', 1450, 2900],
  ['السعر 1450 دولار أمريكي للحاوية', 'per_container', 1450, 2900], ['السعر ١٤٥٠ درهم للحاوية', 'per_container', 1450, 2900],
  // the siblings
  ['السعر USD 12 للمتر المكعب', 'per_cbm', 12, null], ['السعر USD 3.2 للكيلو', 'per_kg', 3.2, null], ['السعر USD 1,450 للشاحنة', 'per_truck', 1450, null],
  ['السعر USD 95 للمنصة', 'per_pallet', 95, null], ['السعر USD 95 للبالتة', 'per_pallet', 95, null], ['السعر USD 95 للطبلية', 'per_pallet', 95, null],
];

describe('per-container phrasings (English): the unit, the amount and the total for 2 x 40HC, on the rules and on the model path', () => {
  for (const [t, unit, amount, total] of ENGLISH) {
    it(`"${t}"`, async () => {
      const body = `Dear team,\n${t}\nTransit 24 days.`;
      const r = quote(body);
      expect(r).toMatchObject({ unit, unit_amount: amount, read_by: 'rules' });
      expect(totalOf(r)).toBe(total);
      const m = (await readPartnerReply(mail(body), ctx(new FakeReader(modelAnswer({ unit: unit as ModelQuote['unit'], unit_amount: amount, unit_said: '40HC' }))))).read as PartnerQuoteRead;
      expect(m).toMatchObject({ kind: 'quote', unit, unit_amount: amount });
    });
  }
  it('what the rules say the partner wrote is kept as the unit_said (a container, a 40HC, a FEU)', () => {
    expect(quote('USD 1,450 p/cntr').unit_said).toBe('container');
    expect(quote("USD 1,450 per 40' HQ").unit_said).toBe("40HC");
    expect(quote('USD 1,450 per 40ft HC').unit_said).toBe('40HC');
    expect(quote('USD 1,450 per FEU').unit_said).toBe('FEU');
    expect(quote('USD 1,450 per unit (40HC)').unit_said).toBe('40HC');
  });
});

describe('a price for N containers is a TOTAL for the shipment (lump_sum), never a price per container', () => {
  for (const [t, amount] of TOTALS) {
    it(`"${t}"`, async () => {
      const r = quote(`Hello,\n${t}\nTransit 24 days.`);
      expect(r).toMatchObject({ unit: 'lump_sum', unit_amount: amount });
      expect(r.unit_said).toBe('total for 2 x 40HC');
      expect(totalOf(r)).toBe(2900); // the shipment total is the figure itself: it is not doubled
      // the model agrees: the check holds
      const m = (await readPartnerReply(mail(`Hello,\n${t}`), ctx(new FakeReader(modelAnswer({ unit: 'lump_sum', unit_amount: amount, unit_said: 'total' }))))).read as PartnerQuoteRead;
      expect(m).toMatchObject({ kind: 'quote', unit: 'lump_sum', unit_amount: amount });
    });
  }
  it('"2 x 40HC: USD 1,450" says neither "total" nor "=": it is not read as a total', () => { expect(heuristicQuote(mail('2 x 40HC: USD 1,450'), TODAY, FCL2)).not.toMatchObject({ unit: 'lump_sum' }); });
  it('the BAF on top is kept as a note, not added', () => { expect(quote('Ocean freight USD 1450 /40HC + BAF USD 120 /40HC').notes).toMatch(/BAF USD 120 on top/); });
  it('the model that calls a total a per-container price disagrees with the rules: nothing is taken', async () => {
    const r = await readPartnerReply(mail('Total for 2 x 40HC USD 2,900'), ctx(new FakeReader(modelAnswer({ unit: 'per_container', unit_amount: 2900, unit_said: '40HC' }))));
    expect(r.read).toMatchObject({ kind: 'options' }); // nothing is taken; a person chooses
    expect(r.notes.join(' ')).toMatch(/model read USD 2,900 per 40HC and the rules read USD 2,900 per total for 2 x 40HC/);
  });
});

describe('per-container phrasings (Arabic), Arabic-Indic digits, and the siblings', () => {
  for (const [t, unit, amount, total] of ARABIC) {
    it(`"${t}"`, async () => {
      const r = quote(`مرحبا،\n${t}\nمدة الشحن 24 يوم`);
      expect(r).toMatchObject({ unit, unit_amount: amount, read_by: 'rules' });
      expect(totalOf(r, unit === 'per_container' ? FCL2 : FCL2)).toBe(total);
      const m = (await readPartnerReply(mail(`مرحبا،\n${t}`), ctx(new FakeReader(modelAnswer({ currency: r.currency, unit: unit as ModelQuote['unit'], unit_amount: amount, unit_said: 'x' }))))).read as PartnerQuoteRead;
      expect(m).toMatchObject({ kind: 'quote', unit, unit_amount: amount });
    });
  }
  it('the sibling units give their totals on their own lanes', () => {
    expect(totalFor('per_truck', 1450, { mode: 'FTL', equipment: { trucks: 2 } }, { weightKg: null, volumeCbm: null })).toBe(2900);
    expect(totalFor('per_pallet', 95, { mode: 'LTL', equipment: { pallets: 4 } }, { weightKg: null, volumeCbm: null })).toBe(380);
    expect(totalFor('per_cbm', 12, { mode: 'LCL', equipment: { cbm: 5, kg: 800 } }, { weightKg: 800, volumeCbm: 5 })).toBe(60);
    expect(totalFor('per_kg', 3.2, { mode: 'AIR', equipment: { chargeable_kg: 100 } }, { weightKg: 100, volumeCbm: null })).toBe(320);
  });
});

describe('what is NOT a per-container price stays as it was', () => {
  it('a rate sheet with rows for several sizes is left to the table reader, which picks the lane\'s row', () => {
    const r = heuristicQuote(mail('Rates in USD\n20GP: 1,200\n40GP: 2,000\n40HC: 2,200'), TODAY, FCL2);
    expect(r).toMatchObject({ kind: 'quote', unit: 'per_container', unit_amount: 2200 });
  });
  it('a row for another size than the lane asked is not taken', () => { expect(heuristicQuote(mail('40HC: USD 2,200'), TODAY, { mode: 'FCL', equipment: { container_type: '20GP', count: 1 } })).toBeNull(); });
  it('"USD 50 for 20 days" is not a container price', () => { expect(heuristicQuote(mail('Storage USD 50 for 20 days after free time'), TODAY, FCL2)).toBeNull(); });
  it('a bare figure with no currency anywhere in the mail is not a price', () => { expect(heuristicQuote(mail('1450 per 40HC'), TODAY, FCL2)).toBeNull(); });
});
