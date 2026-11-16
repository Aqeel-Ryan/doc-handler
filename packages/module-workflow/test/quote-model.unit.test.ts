import { describe, expect, it } from 'vitest';
import { checkModelQuote, numbersIn, QUOTE_SCHEMA, readPartnerQuote, readQuoteWithModel, type ModelQuote } from '../src/sales/quote-model.ts';
import { heuristicQuote } from '../src/sales/quotes.ts';
import { priceCharges, sectionTotals } from '../src/sales/quote-charges.ts';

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
  charges: [
    { section: 'freight', label: 'All-in ocean freight', currency: 'USD', amount: 50, basis: 'per_cbm', basis_said: 'W/M', qty: 7.5, stated_total: 375, all_in: true, part: false },
    { section: 'freight', label: 'BAF', currency: 'USD', amount: 8, basis: 'per_cbm', basis_said: 'W/M', qty: 0, stated_total: 0, all_in: false, part: true },
    { section: 'origin', label: 'CFS / THC', currency: 'USD', amount: 14, basis: 'per_cbm', basis_said: 'W/M', qty: 7.5, stated_total: 105, all_in: false, part: false },
    { section: 'origin', label: 'B/L fee', currency: 'USD', amount: 45, basis: 'per_bl', basis_said: 'B/L', qty: 0, stated_total: 0, all_in: false, part: false },
  ],
  options: [], warnings: ['The 04 Dec sailing arrives after your required date of 27 Dec.'], not_included: ['Destination charges at Hamad Port are NOT included.'], conditions: 'Rates are subject to space.', confidence: 'certain',
};
const reader = (answer: unknown) => ({ id: 'test:sonnet', failures: 0, async readJson() { return answer; } });
const mail = (body: string) => ({ subject: 'RE: Rate request', body });

describe('the model reads a partner quote; the rules check it', () => {
  it('numbers written in a mail, as numbers: "30-32", "25,000", "1.850,00"', () => {
    const n = numbersIn('30-32 days, KRW 25,000/cbm, USD 1.850,00, 7.5 cbm');
    for (const x of [30, 32, 25000, 1850, 7.5]) expect(n).toContain(x);
  });
  it('the schema stays inside what the API accepts (no nullable fields)', () => {
    expect(JSON.stringify(QUOTE_SCHEMA)).not.toMatch(/"anyOf"|"type":\[/);
  });
  it('AGREEMENT: the model’s full structure is taken, with its charges, basis, warnings and what is not included', async () => {
    const r = await readQuoteWithModel(mail(HAN), { reader: reader(base), today: TODAY });
    expect(r.usedModel).toBe(true);
    expect(r.checks).toEqual({ blocking: [], notes: [] });
    expect(r.read).toMatchObject({ kind: 'quote', currency: 'USD', unit_amount: 50, unit: 'per_cbm', unit_said: 'W/M', transit_days: 32, etd: '2026-12-04', valid_until: '2026-11-30', confidence: 'certain', read_by: 'test:sonnet' });
    const x = (r.read as { extras: { charges: Array<{ section: string; label: string; part?: boolean }>; warnings: string[]; charge_notes: string[] } }).extras;
    expect(x.charges.map((c) => [c.section, c.label, !!c.part])).toEqual([['freight', 'All-in ocean freight', false], ['freight', 'BAF', true], ['origin', 'CFS / THC', false], ['origin', 'B/L fee', false]]);
    expect(x.warnings).toEqual(['The 04 Dec sailing arrives after your required date of 27 Dec.']);
    expect(x.charge_notes).toContain('Destination charges at Hamad Port are NOT included.');
    const priced = priceCharges({ charges: x.charges as never, warnings: [], charge_notes: [] }, { volume_cbm: 7.5, weight_kg: 3200, container_count: null });
    expect(sectionTotals(priced.charges)).toEqual([{ section: 'freight', currency: 'USD', total: 375 }, { section: 'origin', currency: 'USD', total: 150 }]);
  });
  it('AN INVENTED FIGURE: a rate that is not in the mail is never taken; both readings go to a person', async () => {
    const r = await readQuoteWithModel(mail(HAN), { reader: reader({ ...base, unit_amount: 52 }), today: TODAY });
    expect(r.read).toMatchObject({ kind: 'options', why: expect.stringMatching(/rate the model returned \(52\) does not appear in the mail/) });
    expect((r.read as { options: Array<{ unit_amount: number; label: string }> }).options.map((o) => [o.unit_amount, o.label])).toEqual([[52, 'Read by the model'], [50, 'Read by the rules']]);
  });
  it('THE MODEL AND THE RULES READ DIFFERENT PRICES (the model took the first part of a rate): nobody decides', async () => {
    const pacific = 'O/F USD 46/cbm\nBAF USD 9/cbm\n=> USD 55/cbm, min 1cbm. For 7.5cbm total USD 412.50\nT/T abt 22 days';
    const wrong = { ...base, unit_amount: 46, unit_said: 'cbm', charges: [], transit_days: 22, etd: '', valid_until: '', warnings: [], not_included: [], conditions: '' };
    const r = await readQuoteWithModel(mail(pacific), { reader: reader(wrong), today: TODAY });
    expect(r.read).toMatchObject({ kind: 'options', why: expect.stringMatching(/model read USD 46 per cbm and the rules read USD 55 per cbm/) });
    expect((r.read as { options: unknown[] }).options).toHaveLength(2);
  });
  it('THE MODEL CALLS IT A REFUSAL BUT THE RULES READ A PRICE: the price is offered to a person, not dropped', async () => {
    const r = await readQuoteWithModel(mail('Rate USD 55/cbm, but subject to space we cannot confirm.'), { reader: reader({ ...base, outcome: 'declined', unit_amount: 0, unit: 'none', currency: '', charges: [], warnings: [], not_included: [], conditions: 'cannot confirm' }), today: TODAY });
    expect(r.read).toMatchObject({ kind: 'options', why: expect.stringMatching(/reads this as a refusal, but the rules read a price/) });
  });
  it('SEVERAL OPTIONS: the model lists them, none is chosen; a price that is not in the mail blocks them', async () => {
    const body = 'Option 1: MSC direct USD 2100/40HC 22 days\nOption 2: CMA via JEA USD 1850/40HC 30 days';
    const opts = [{ currency: 'USD', unit_amount: 2100, unit: 'per_container' as const, unit_said: '40HC', label: 'MSC direct' }, { currency: 'USD', unit_amount: 1850, unit: 'per_container' as const, unit_said: '40HC', label: 'CMA via JEA' }];
    const ok = await readQuoteWithModel(mail(body), { reader: reader({ ...base, outcome: 'options', unit_amount: 0, unit: 'none', charges: [], options: opts }), today: TODAY });
    expect(ok.read).toMatchObject({ kind: 'options', options: [{ unit_amount: 2100, label: 'MSC direct' }, { unit_amount: 1850 }] });
    expect((ok.read as { why?: string }).why).toBeUndefined();
    const bad = await readQuoteWithModel(mail(body), { reader: reader({ ...base, outcome: 'options', unit_amount: 0, unit: 'none', charges: [], options: [opts[0]!, { ...opts[1]!, unit_amount: 1700 }] }), today: TODAY });
    expect((bad.read as { why?: string }).why).toMatch(/option's price \(1700\) does not appear/);
  });
  it('the rest is checked and said, but does not block: parts that do not add up, a sailing date in the past, a line total that is not in the mail', () => {
    const text = 'All-in USD 50 per W/M\nOcean USD 40 per W/M\nBAF USD 8 per W/M\nETD 01 Oct 2026\nvalid until 30 Nov 2026';
    const c = checkModelQuote({ ...base, etd: '2026-10-01', charges: [
      { ...base.charges[0]!, qty: 0, stated_total: 0 },
      { ...base.charges[1]!, label: 'Ocean', amount: 40, part: true }, { ...base.charges[1]!, amount: 8, part: true },
      { ...base.charges[2]!, amount: 14, stated_total: 105 },
    ] }, text, heuristicQuote(mail(text), TODAY), TODAY);
    expect(c.blocking).toEqual([]);
    expect(c.notes.join(' | ')).toMatch(/parts \(40 \+ 8 = 48\) do not add up to the all-in rate \(50\)/);
    expect(c.notes.join(' | ')).toMatch(/sailing date \(2026-10-01\) is already in the past/);
    expect(c.notes.join(' | ')).toMatch(/\(USD 14\) is not in the mail/);
  });
  it('a partner warning the rules can see and the model left out is added, and said', async () => {
    const r = await readQuoteWithModel(mail(HAN), { reader: reader({ ...base, warnings: [] }), today: TODAY });
    expect(r.checks!.notes.join(' ')).toMatch(/The mail warns “The 04 Dec sailing arrives after your required date of 27 Dec\.”: the model did not list it/);
    expect((r.read as { confidence: string; extras: { warnings: string[] } }).confidence).toBe('unsure');
    expect((r.read as { extras: { warnings: string[] } }).extras.warnings).toEqual(['The 04 Dec sailing arrives after your required date of 27 Dec.']);
  });
  it('A FORMAT THE RULES CANNOT READ: the model reads it, and it stands because every figure is in the mail', async () => {
    const body = 'We can move the box at 1850 USD flat. ETD 28 Nov.';
    expect(heuristicQuote(mail(body), TODAY, { container_type: '40HC', mode: 'FCL' })).toBeNull();
    const m = { ...base, unit_amount: 1850, unit: 'per_container' as const, unit_said: '40HC', transit_days: 0, etd: '2026-11-28', valid_until: '', charges: [], warnings: [], not_included: [], conditions: '' };
    const r = await readPartnerQuote(mail(body), { reader: reader(m), today: TODAY, hint: { container_type: '40HC', mode: 'FCL' } });
    expect(r.by).toBe('model');
    expect(r.read).toMatchObject({ kind: 'quote', unit_amount: 1850, unit: 'per_container', unit_said: '40HC', transit_days: null, etd: '2026-11-28' });
  });
  it('THE MODEL IS DOWN, OR ANSWERS BADLY: the rules read, as before, and it says so', async () => {
    const down = await readPartnerQuote(mail(HAN), { reader: reader(null), today: TODAY });
    expect(down.by).toBe('rules');
    expect(down.read).toMatchObject({ kind: 'quote', unit_amount: 50 });
    const bad = await readPartnerQuote(mail(HAN), { reader: reader({ outcome: 'quote' }), today: TODAY });
    expect(bad.by).toBe('rules');
    expect((await readPartnerQuote(mail(HAN), { reader: null, today: TODAY })).by).toBe('rules');
  });
  it('a mail with no price: the model says other and the rules agree: nothing to read', async () => {
    const r = await readPartnerQuote(mail('Please advise the cargo dimensions so we can quote.'), { reader: reader({ ...base, outcome: 'other', unit_amount: 0, unit: 'none', currency: '', charges: [], warnings: [], not_included: [], conditions: '' }), today: TODAY });
    expect(r).toMatchObject({ by: 'model', read: null });
  });
  it('the partner’s own subtotal is not another charge (a real Sonnet reading returned "Origin local charges total: 180" as a line, which doubled the origin charges)', async () => {
    const withTotal = { ...base, charges: [...base.charges, { section: 'origin', label: 'Origin local charges total', currency: 'USD', amount: 150, basis: 'flat', basis_said: '', qty: 0, stated_total: 0, all_in: false, part: false }] };
    const text = `${HAN}\nTotal = USD 150`;
    const r = await readQuoteWithModel(mail(text), { reader: reader(withTotal), today: TODAY });
    const x = (r.read as { extras: { charges: Array<{ label: string }>; charge_notes: string[] } }).extras;
    expect(x.charges.map((c) => c.label)).not.toContain('Origin local charges total');
    expect(x.charge_notes).toContain('The partner’s own origin total is USD 150: it is not added again.');
    const priced = priceCharges({ charges: x.charges as never, warnings: [], charge_notes: [] }, { volume_cbm: 7.5, weight_kg: 3200, container_count: null });
    expect(sectionTotals(priced.charges).find((t) => t.section === 'origin')!.total).toBe(150); // 105 + 45, once
  });
});
