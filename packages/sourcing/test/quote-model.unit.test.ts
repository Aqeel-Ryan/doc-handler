import { describe, expect, it } from 'vitest';
import type { JsonReader, JsonTask } from '@spot/kernel';
import type { PartnerQuoteRead, QuoteReaderContext, ReplyMail } from '../src/contracts.ts';
import { checkModelQuote, heuristicQuote, numbersIn, priceCharges, QUOTE_SCHEMA, readPartnerReply, sectionTotals, type ChargeLine, type ModelQuote } from '../src/quote/index.ts';

const TODAY = new Date('2026-11-16');
const HAN = `All-in ocean freight USD 50.00 / W/M x 7.5 = USD 375.00
BAF USD 8.00 / W/M
ORIGIN LOCAL CHARGES (Busan, for shipper's account under FOB)
CFS / THC USD 14.00 / W/M x 7.5 = USD 105.00
B/L fee USD 45.00 / B/L
TRANSIT : approx. 30-32 days
EARLIEST : ETD 04 Dec 2026
VALIDITY : until 30 Nov 2026
Please note:

The 04 Dec sailing arrives after your required date of 27 Dec.
Destination charges at Hamad Port are NOT included.
Rates are subject to space.`;

const base: ModelQuote = {
  outcome: 'quote', currency: 'USD', unit_amount: 50, unit: 'per_cbm', unit_said: 'W/M', transit_days: 32, etd: '2026-12-04', valid_until: '2026-11-30', carrier: '',
  routing: 'none', via_port: '', coverage_from: '', coverage_to: '', covers_to: '', coverage_text: '',
  charges: [
    { section: 'freight', label: 'All-in ocean freight', currency: 'USD', amount: 50, basis: 'per_cbm', basis_said: 'W/M', qty: 7.5, stated_total: 375, all_in: true, part: false },
    { section: 'freight', label: 'BAF', currency: 'USD', amount: 8, basis: 'per_cbm', basis_said: 'W/M', qty: 0, stated_total: 0, all_in: false, part: true },
    { section: 'origin', label: 'CFS / THC', currency: 'USD', amount: 14, basis: 'per_cbm', basis_said: 'W/M', qty: 7.5, stated_total: 105, all_in: false, part: false },
    { section: 'origin', label: 'B/L fee', currency: 'USD', amount: 45, basis: 'per_bl', basis_said: 'B/L', qty: 0, stated_total: 0, all_in: false, part: false },
  ],
  options: [], warnings: ['The 04 Dec sailing arrives after your required date of 27 Dec.', 'Rates are subject to space.'], not_included: ['Destination charges at Hamad Port are NOT included.'], conditions: 'Rates are subject to space.', confidence: 'certain',
};

/** A fake JsonReader: the pattern of packages/intake/test/fixtures/ports.ts. 'fail' counts as a failed call (an API error). */
class FakeReader implements JsonReader {
  readonly id = 'fake-model';
  failures = 0;
  calls: JsonTask[] = [];
  constructor(private answer: unknown | null | 'fail') {}
  async readJson(task: JsonTask): Promise<unknown | null> {
    this.calls.push(task);
    if (this.answer === 'fail') { this.failures++; return null; }
    return this.answer;
  }
}
const laneLcl = { mode: 'LCL' as const, equipment: { cbm: 7.5, kg: 3200 } };
const ctx = (reader: JsonReader | null, lane: QuoteReaderContext['lane'] = laneLcl): QuoteReaderContext => ({ reader, today: TODAY, lane, incoterm: null });
const mail = (body: string, extra: Partial<ReplyMail> = {}): ReplyMail => ({ subject: 'RE: Rate request', body, ...extra });
const readWith = (answer: unknown, body: string, lane?: QuoteReaderContext['lane']) => readPartnerReply(mail(body), ctx(new FakeReader(answer), lane));

describe('the model reads a partner quote; the rules check it', () => {
  it('numbers written in a mail, as numbers: "30-32", "25,000", "1.850,00"', () => {
    const n = numbersIn('30-32 days, KRW 25,000/cbm, USD 1.850,00, 7.5 cbm');
    for (const x of [30, 32, 25000, 1850, 7.5]) expect(n).toContain(x);
  });
  it('the task is named exactly partner-quote, and the model sees the mail and what we asked for', async () => {
    const reader = new FakeReader(base);
    await readPartnerReply(mail(HAN), ctx(reader));
    expect(reader.calls).toHaveLength(1);
    expect(reader.calls[0]!.name).toBe('partner-quote');
    expect(reader.calls[0]!.text).toMatch(/We asked for: LCL 7.5 cbm 3200 kg/);
    expect(reader.calls[0]!.text).toContain('Destination charges at Hamad Port are NOT included.');
  });
  it('AGREEMENT: the model’s full structure is taken, with its charges, basis, warnings and what is not included', async () => {
    const r = await readWith(base, HAN);
    expect(r).toMatchObject({ usedModel: true, modelFailed: false, notes: [] });
    expect(r.read).toMatchObject({ kind: 'quote', currency: 'USD', unit_amount: 50, unit: 'per_cbm', unit_said: 'W/M', transit_days: 32, etd: '2026-12-04', valid_until: '2026-11-30', confidence: 'certain', read_by: 'rules+model' });
    const q = r.read as PartnerQuoteRead;
    expect(q.charges.map((c) => [c.section, c.label, !!(c as ChargeLine).part])).toEqual([['freight', 'All-in ocean freight', false], ['freight', 'BAF', true], ['origin', 'CFS / THC', false], ['origin', 'B/L fee', false]]);
    expect(q.warnings).toEqual(['The 04 Dec sailing arrives after your required date of 27 Dec.', 'Rates are subject to space.']);
    expect(q.charge_notes).toContain('Destination charges at Hamad Port are NOT included.');
    const priced = priceCharges({ charges: q.charges as ChargeLine[], warnings: [], charge_notes: [] }, { volume_cbm: 7.5, weight_kg: 3200, container_count: null });
    expect(sectionTotals(priced.charges)).toEqual([{ section: 'freight', currency: 'USD', total: 375 }, { section: 'origin', currency: 'USD', total: 150 }]);
  });
  it('AN INVENTED FIGURE: a rate that is not in the mail is never taken and never shown as a price; the rules’ own reading goes to a person', async () => {
    const r = await readWith({ ...base, unit_amount: 52 }, HAN);
    expect(r.read).toMatchObject({ kind: 'options', why: expect.stringMatching(/rate the model returned \(52\) does not appear in the mail/) });
    expect((r.read as { options: Array<{ unit_amount: number; label: string }> }).options.map((o) => [o.unit_amount, o.label])).toEqual([[50, 'Read by the rules']]);
  });
  it('THE MODEL AND THE RULES READ DIFFERENT PRICES (the model took the first part of a rate): nobody decides', async () => {
    const pacific = 'O/F USD 46/cbm\nBAF USD 9/cbm\n=> USD 55/cbm, min 1cbm. For 7.5cbm total USD 412.50\nT/T abt 22 days';
    const wrong = { ...base, unit_amount: 46, unit_said: 'cbm', charges: [], transit_days: 22, etd: '', valid_until: '', warnings: [], not_included: [], conditions: '' };
    const r = await readWith(wrong, pacific);
    expect(r.read).toMatchObject({ kind: 'options', why: expect.stringMatching(/model read USD 46 per cbm and the rules read USD 55 per cbm/) });
    expect((r.read as { options: unknown[] }).options).toHaveLength(2);
  });
  it('THE MODEL CALLS IT A REFUSAL BUT THE RULES READ A PRICE: the price is offered to a person, not dropped', async () => {
    const r = await readWith({ ...base, outcome: 'declined', unit_amount: 0, unit: 'none', currency: '', charges: [], warnings: [], not_included: [], conditions: 'cannot confirm' }, 'Rate USD 55/cbm, but subject to space we cannot confirm.');
    expect(r.read).toMatchObject({ kind: 'options', why: expect.stringMatching(/reads this as a refusal, but the rules read a price/) });
  });
  it('SEVERAL OPTIONS: the model lists them, none is chosen; a price that is not in the mail is not shown', async () => {
    const body = 'Option 1: MSC direct USD 2100/40HC 22 days\nOption 2: CMA via JEA USD 1850/40HC 30 days';
    const opts = [{ currency: 'USD', unit_amount: 2100, unit: 'per_container' as const, unit_said: '40HC', label: 'MSC direct' }, { currency: 'USD', unit_amount: 1850, unit: 'per_container' as const, unit_said: '40HC', label: 'CMA via JEA' }];
    const o = { ...base, outcome: 'options' as const, unit_amount: 0, unit: 'none' as const, charges: [] };
    const ok = await readWith({ ...o, options: opts }, body);
    expect(ok.read).toMatchObject({ kind: 'options', options: [{ unit_amount: 2100, label: 'MSC direct' }, { unit_amount: 1850 }] });
    expect((ok.read as { why?: string }).why).toBeUndefined();
    const bad = await readWith({ ...o, options: [opts[0]!, { ...opts[1]!, unit_amount: 1700 }] }, body);
    expect((bad.read as { why?: string }).why).toMatch(/option's price \(1700\) does not appear/);
    expect((bad.read as { options: Array<{ unit_amount: number }> }).options.map((x) => x.unit_amount)).toEqual([2100]);
  });
  it('the rest is checked and said, but does not block: parts that do not add up, a sailing date in the past, a line total that is not in the mail', () => {
    const text = 'All-in USD 50 per W/M\nOcean USD 40 per W/M\nBAF USD 8 per W/M\nETD 01 Oct 2026\nvalid until 30 Nov 2026';
    const c = checkModelQuote({ ...base, etd: '2026-10-01', charges: [
      { ...base.charges[0]!, qty: 0, stated_total: 0 },
      { ...base.charges[1]!, label: 'Ocean', amount: 40, part: true }, { ...base.charges[1]!, amount: 8, part: true },
      { ...base.charges[2]!, amount: 14, stated_total: 105 },
    ] }, text, heuristicQuote(mail(text), TODAY, laneLcl), TODAY);
    expect(c.blocking).toEqual([]);
    expect(c.notes.join(' | ')).toMatch(/parts \(40 \+ 8 = 48\) do not add up to the all-in rate \(50\)/);
    expect(c.notes.join(' | ')).toMatch(/sailing date \(2026-10-01\) is already in the past/);
    expect(c.notes.join(' | ')).toMatch(/\(USD 14\) is not in the mail/);
  });
  it('a partner warning the rules can see and the model left out is added, and said', async () => {
    const r = await readWith({ ...base, warnings: [] }, HAN);
    expect(r.notes.join(' ')).toMatch(/The mail warns “The 04 Dec sailing arrives after your required date of 27 Dec\.”: the model did not list it/);
    expect(r.read).toMatchObject({ kind: 'quote', confidence: 'unsure', warnings: ['The 04 Dec sailing arrives after your required date of 27 Dec.', 'Rates are subject to space.'] });
  });
  it('A FORMAT THE RULES CANNOT READ: the model reads it, and it stands because every figure is in the mail', async () => {
    const body = 'We can move the box at 1850 USD flat. ETD 28 Nov.';
    const lane = { mode: 'FCL' as const, equipment: { container_type: '40HC', count: 1 } };
    expect(heuristicQuote(mail(body), TODAY, lane)).toBeNull();
    const m = { ...base, unit_amount: 1850, unit: 'per_container' as const, unit_said: '40HC', transit_days: 0, etd: '2026-11-28', valid_until: '', charges: [], warnings: [], not_included: [], conditions: '' };
    const r = await readWith(m, body, lane);
    expect(r.usedModel).toBe(true);
    expect(r.read).toMatchObject({ kind: 'quote', unit_amount: 1850, unit: 'per_container', unit_said: '40HC', transit_days: null, etd: '2026-11-28', read_by: 'model' });
  });
  it('a mail with no price: the model says other and the rules agree: nothing to read', async () => {
    const r = await readWith({ ...base, outcome: 'other', unit_amount: 0, unit: 'none', currency: '', charges: [], warnings: [], not_included: [], conditions: '' }, 'Please advise the cargo dimensions so we can quote.');
    expect(r).toMatchObject({ usedModel: true, read: null });
  });
  it('the model says there is no price but the rules read one: nothing is taken, the rules’ reading goes to a person', async () => {
    const r = await readWith({ ...base, outcome: 'other', unit_amount: 0, unit: 'none', currency: '', charges: [], warnings: [], not_included: [], conditions: '' }, 'USD 55/cbm all-in');
    expect(r.read).toMatchObject({ kind: 'options', why: expect.stringMatching(/model says this mail contains no price/) });
  });
  it('the partner’s own subtotal is not another charge (a real reading returned "Origin local charges total: 180" as a line, which doubled the origin charges)', async () => {
    const withTotal = { ...base, charges: [...base.charges, { section: 'origin', label: 'Origin local charges total', currency: 'USD', amount: 150, basis: 'flat', basis_said: '', qty: 0, stated_total: 0, all_in: false, part: false }] };
    const r = await readWith(withTotal, `${HAN}\nTotal = USD 150`);
    const q = r.read as PartnerQuoteRead;
    expect(q.charges.map((c) => c.label)).not.toContain('Origin local charges total');
    expect(q.charge_notes).toContain('The partner’s own origin total is USD 150: it is not added again.');
    const priced = priceCharges({ charges: q.charges as ChargeLine[], warnings: [], charge_notes: [] }, { volume_cbm: 7.5, weight_kg: 3200, container_count: null });
    expect(sectionTotals(priced.charges).find((t) => t.section === 'origin')!.total).toBe(150);
  });
});

describe('without a usable model: the rules’ reading stands', () => {
  it('no reader: the rules read, the model is not used and did not fail', async () => {
    const r = await readPartnerReply(mail(HAN), ctx(null));
    expect(r).toMatchObject({ usedModel: false, modelFailed: false, read: { kind: 'quote', unit_amount: 50, read_by: 'rules' } });
  });
  it('a FAILED model call is not an opinion: the rules’ reading stands and modelFailed says so', async () => {
    const reader = new FakeReader('fail');
    const r = await readPartnerReply(mail(HAN), ctx(reader));
    expect(reader.failures).toBe(1);
    expect(r).toMatchObject({ usedModel: false, modelFailed: true, read: { kind: 'quote', unit_amount: 50, read_by: 'rules' } });
    // ...and a failed call never turns a mail with no price into "declined" or into a quote
    expect(await readPartnerReply(mail('Please advise the cargo dimensions.'), ctx(new FakeReader('fail')))).toMatchObject({ read: null, modelFailed: true });
  });
  it('a reader that throws counts as a failure', async () => {
    const reader: JsonReader = { id: 'x', async readJson() { throw new Error('boom'); } };
    expect(await readPartnerReply(mail(HAN), ctx(reader))).toMatchObject({ usedModel: false, modelFailed: true, read: { unit_amount: 50 } });
  });
  it('an answer that does not fit the structure is no opinion either (but not a failure)', async () => {
    expect(await readWith({ outcome: 'quote' }, HAN)).toMatchObject({ usedModel: false, modelFailed: false, read: { kind: 'quote', unit_amount: 50, read_by: 'rules' } });
    expect(await readWith(null, HAN)).toMatchObject({ usedModel: false, modelFailed: false, read: { read_by: 'rules' } });
  });
});

/** The API refuses a schema with too many optional fields (a property not in `required`, or a union). Same rule as @spot/llm's optionalFieldCount; sourcing may not import @spot/llm, so it is repeated here. */
const MAX_OPTIONAL_FIELDS = 24;
function optionalFieldCount(schema: unknown): number {
  let n = 0;
  const walk = (s: unknown): void => {
    if (Array.isArray(s)) { s.forEach(walk); return; }
    if (!s || typeof s !== 'object') return;
    const o = s as Record<string, unknown>;
    const props = o.properties;
    if (props && typeof props === 'object') {
      const required = new Set(Array.isArray(o.required) ? (o.required as string[]) : []);
      for (const k of Object.keys(props)) if (!required.has(k)) n++;
    }
    for (const v of Object.values(o)) walk(v);
  };
  walk(schema);
  return n;
}

describe('the schema sent to the model stays inside what the API accepts', () => {
  it('has no more than 24 optional fields (every property is required; "" and 0 mean not stated), and no unions', () => {
    expect(optionalFieldCount(QUOTE_SCHEMA)).toBeLessThanOrEqual(MAX_OPTIONAL_FIELDS);
    expect(optionalFieldCount(QUOTE_SCHEMA)).toBe(0);
    expect(JSON.stringify(QUOTE_SCHEMA)).not.toMatch(/"anyOf"|"type":\[/);
    expect(optionalFieldCount({ type: 'object', properties: { a: {}, b: {} }, required: ['a'] })).toBe(1); // the counter really counts
  });
  it('the model schema carries the new units, routing and coverage', () => {
    const p = QUOTE_SCHEMA.properties as Record<string, { enum?: string[] }>;
    expect(p.unit!.enum).toEqual(['per_container', 'per_cbm', 'per_kg', 'per_truck', 'per_pallet', 'lump_sum', 'none']);
    for (const k of ['routing', 'via_port', 'coverage_from', 'coverage_to', 'covers_to', 'coverage_text']) expect(p[k]).toBeDefined();
  });
});
