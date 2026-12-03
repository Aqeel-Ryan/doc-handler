// Round 4 partner-reader rule changes (docs/plans/SPOT-PLAN.md, "Partner reader rule changes, Round 4 fixes"): each phrase, English and Arabic, on the rules path and the model path.
import { describe, expect, it } from 'vitest';
import type { JsonReader, JsonTask } from '@spot/kernel';
import type { Mode, PartnerOptions, PartnerQuoteRead, QuoteReaderContext, ReplyMail } from '../src/contracts.ts';
import { cleanQuote } from '../src/service/replies.ts';
import { COVERAGE_NOT_STATED_TEXT, coverageSaid, heuristicQuote, limitedSaid, readPartnerReply, scheduleWarnings, wordsOf, type ModelQuote } from '../src/quote/index.ts';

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
const ctx = (reader: JsonReader | null, mode: Mode = 'FCL'): QuoteReaderContext => ({ reader, today: TODAY, lane: { mode, equipment: { container_type: '40HC', count: 1 } }, incoterm: null });
const mail = (body: string): ReplyMail => ({ subject: 'RE: Rate request', body });
const rules = (body: string) => heuristicQuote(mail(body), TODAY, { mode: 'FCL', equipment: { container_type: '40HC', count: 1 } });
const quote = (body: string): PartnerQuoteRead => { const r = rules(body); if (r?.kind !== 'quote') throw new Error(`not a quote: ${JSON.stringify(r)}`); return r; };
const viaModel = async (body: string, a: Partial<ModelQuote>) => (await readPartnerReply(mail(body), ctx(new FakeReader(modelAnswer({ unit: 'per_container', unit_amount: 2000, unit_said: '40HC', ...a }))))).read as PartnerQuoteRead;

describe('(a) warnings: schedule caveats, "subject to" surcharges and an expired validity are flagged on BOTH paths', () => {
  const phrases = [
    'ETD subject to vessel space', 'Schedule not guaranteed.', 'Subject to space.', 'Subject to equipment availability.', 'Rate subject to change.',
    'Subject to PSS USD 300 per 40HC.', 'Subject to GRI USD 200.', 'Subject to peak season surcharge USD 300.', 'Subject to PSS/GRI/peak season surcharge USD 150 per container.',
    'الأسعار قابلة للتغيير دون إشعار.', 'الجدول الزمني غير مضمون.', 'الشحن يخضع لتوفر المساحة على الباخرة.', 'يخضع لرسوم موسم الذروة USD 300.', 'السعر رهن بتوفر المعدات.',
  ];
  for (const p of phrases) {
    it(`"${p}": the rules and the model path both carry it as a warning`, async () => {
      const body = `USD 2,000 per 40HC, transit 24 days.\n${p}`;
      expect(quote(body).warnings.join(' ')).toContain(p.replace(/\.$/, ''));
      // the model listed nothing: the reader adds the partner's sentence from the mail itself
      const m = await viaModel(body, {});
      expect(m.kind).toBe('quote');
      expect(m.warnings.join(' ')).toContain(p.replace(/\.$/, ''));
    });
  }
  it('a warning the model did list survives, once', async () => {
    const m = await viaModel('USD 2,000 per 40HC.\nSubject to equipment availability.', { warnings: ['Subject to equipment availability.'] });
    expect(m.warnings.filter((w) => /equipment availability/.test(w))).toHaveLength(1);
  });
  it('no caveat, no warning: an ordinary quote carries none', () => {
    expect(quote('USD 2,000 per 40HC, transit 24 days. Valid until 31 December 2026.').warnings).toEqual([]);
    expect(scheduleWarnings('Payment is due within 30 days. Please subscribe to our newsletter.')).toEqual([]);
  });
  it('a validity already past is a warning on the rules path and on the model path; a validity today or later is not', async () => {
    const body = 'USD 2,000 per 40HC. Valid until 15 November 2026.';
    expect(quote(body).warnings[0]).toMatch(/expired.*2026-11-15/);
    expect((await viaModel(body, { valid_until: '2026-11-15' })).warnings.join(' ')).toMatch(/expired.*2026-11-15/);
    expect(quote('USD 2,000 per 40HC. Valid until 1 December 2026.').warnings).toEqual([]);
    expect(quote('ساري حتى 2026-11-15 السعر USD 2,000 لكل حاوية').warnings.join(' ')).toMatch(/expired/);
  });
  it('the warnings are plain strings of at most 300 characters, the shape the compare reads (every one is the SENDER’s)', async () => {
    const q = quote('USD 2,100 per 40HC, subject to PSS USD 300 per 40HC. Valid until 15 November 2026.\nETD subject to vessel space, schedule not guaranteed.');
    expect(q.warnings.length).toBeGreaterThanOrEqual(2);
    for (const w of q.warnings) { expect(typeof w).toBe('string'); expect(w.length).toBeGreaterThan(0); expect(w.length).toBeLessThanOrEqual(300); }
    // what the service stores (jsonb array of strings) and what the compare builds from it: { code: 'sender_warning', text, from: 'sender' } per entry
    const stored = cleanQuote({ currency: q.currency, unit_amount: q.unit_amount, unit: q.unit, warnings: q.warnings, valid_until: q.valid_until }, true).warnings;
    expect(stored).toEqual(q.warnings);
    const asCompare = stored.map((w) => ({ code: 'sender_warning', text: String(w), from: 'sender' as const }));
    expect(asCompare.every((w) => w.from === 'sender' && w.text.length > 0)).toBe(true);
    expect(asCompare.some((w) => /expired/.test(w.text))).toBe(true);
    expect(asCompare.some((w) => /PSS/.test(w.text))).toBe(true);
    const mq = await viaModel('USD 2,100 per 40HC, subject to PSS USD 300 per 40HC. Valid until 15 November 2026.', { unit_amount: 2100, valid_until: '2026-11-15' });
    expect(cleanQuote({ currency: mq.currency, unit_amount: mq.unit_amount, unit: mq.unit, warnings: mq.warnings }, true).warnings.join(' ')).toMatch(/expired[\s\S]*PSS|PSS[\s\S]*expired/);
  });
});

describe('(b) transit without the word "transit", the Arabic "per container" phrase, and declines', () => {
  const transit: Array<[string, number]> = [
    ['USD 1,975 per 40HC, direct sailing, 23 days.', 23], ['USD 2,000 per 40HC. Direct service, 5 days.', 5], ['USD 2,000 per 40HC, 23 days to destination.', 23],
    ['USD 2,000 per 40HC, ETA in 5 days.', 5], ['USD 2,000 per 40HC, direct sailing, 22-25 days.', 25], ['USD 2,300 per 40HC. مدة الشحن 25 يوم.', 25], ['USD 2,300 per 40HC. مدة الرحلة 25 days', 25], ['USD 2,300 per 40HC. مدة النقل 3 أيام', 3],
  ];
  for (const [t, d] of transit) it(`"${t}": ${d} days`, () => expect(quote(t).transit_days).toBe(d));
  it('a number of days that is not the transit time is not read as it', () => {
    expect(quote('USD 2,000 per 40HC. Payment within 30 days. Free time 7 days. Valid for 14 days.').transit_days).toBeNull();
  });
  const arabic: Array<[string, string, number]> = [
    ['سعر الشحن: USD 2,300 لكل حاوية 40HC', 'per_container', 2300], ['السعر USD 2,300 للحاوية الواحدة', 'per_container', 2300], ['السعر USD 2,300 للحاوية 40 قدم', 'per_container', 2300],
    ['السعر USD 1,450 للشاحنة', 'per_truck', 1450], ['السعر USD 3.2 للكيلو', 'per_kg', 3.2], ['السعر USD 95 للطبلية', 'per_pallet', 95],
  ];
  for (const [t, u, a] of arabic) it(`Arabic "${t}": read as ${a} ${u}`, () => expect(quote(t)).toMatchObject({ unit: u, unit_amount: a, currency: expect.any(String) }));
  const declines = ['We will pass on this one.', 'This is not a lane we serve.', 'Sorry, we cannot offer on this.', 'We are unable to quote this lane.', 'We have no space until February.', 'نعتذر عن عدم التمكن من التسعير.', 'نعتذر، هذا الخط لا نخدمه.'];
  for (const d of declines) it(`decline: "${d}"`, async () => {
    expect(rules(`Hello,\n${d}\nRegards`)).toMatchObject({ kind: 'declined', read_by: 'rules' });
    const m = await readPartnerReply(mail(d), ctx(new FakeReader(modelAnswer({ outcome: 'declined', currency: '', unit: 'none' }))));
    expect(m.read).toMatchObject({ kind: 'declined' });
  });
  it('a decline phrase does not override a price in the same mail', () => {
    expect(rules('USD 2,000 per 40HC. We have no space on the 3 Dec sailing but the next one is fine.')).toMatchObject({ kind: 'quote', unit_amount: 2000 });
  });
});

describe('(c) a dotted figure d.ddd: both readings, nothing taken', () => {
  const body = 'USD 3.700 per container, direct sailing, transit 21 days.';
  it('the rules return options, labelled both ways, with the reason', () => {
    const r = rules(body) as PartnerOptions;
    expect(r).toMatchObject({ kind: 'options', reason: 'ambiguous_figure', read_by: 'rules' });
    expect(r.options.map((o) => [o.label, o.unit_amount, o.currency, o.unit])).toEqual([['3.700 (three point seven)', 3.7, 'USD', 'per_container'], ['3,700 (three thousand seven hundred)', 3700, 'USD', 'per_container']]);
    expect(r.why).toMatch(/3\.700.*3\.7 or 3,700/);
  });
  it('the model reading 3700 (or 3.7) is NOT taken either: the same two options come back', async () => {
    for (const amount of [3700, 3.7]) {
      const r = (await readPartnerReply(mail(body), ctx(new FakeReader(modelAnswer({ unit: 'per_container', unit_amount: amount, transit_days: 21, routing: 'direct' }))))).read as PartnerOptions;
      expect(r).toMatchObject({ kind: 'options', reason: 'ambiguous_figure' });
      expect(r.options).toHaveLength(2);
    }
  });
  it('not ambiguous: 3,700; 3.70; 3.7; a leading-zero decimal 0.350 per kg; a thousands figure with decimals; two dotted figures are not "d.ddd" alone', () => {
    for (const b of ['USD 3,700 per container', 'USD 3.70 per container', 'USD 3.7 per container', 'USD 1.250,00 per container']) expect(rules(b)).not.toMatchObject({ reason: 'ambiguous_figure' });
    expect(rules('USD 0.350 per kg')).toMatchObject({ kind: 'quote', unit_amount: 0.35, unit: 'per_kg' });
    expect(rules('EUR 1.850 per 40HC')).toMatchObject({ kind: 'options', reason: 'ambiguous_figure' });
  });
  it('words for the labels', () => { expect(wordsOf(3700)).toBe('three thousand seven hundred'); expect(wordsOf(1850)).toBe('one thousand eight hundred fifty'); expect(wordsOf(12)).toBe('twelve'); });
});

describe('(d) coverage: a delivery place only from delivery words; "limited" only from the partner’s limiting words', () => {
  it('delivery places are kept', () => {
    for (const [t, place] of [['DAP Doha', 'Doha'], ['delivered to Doha', 'Doha'], ['door delivery Riyadh', 'Riyadh'], ['final delivery Jebel Ali', 'Jebel Ali'], ['rate to Doha door', 'Doha'], ['up to Hamad Port', 'Hamad Port'], ['until Jebel Ali', 'Jebel Ali']] as const) expect(coverageSaid(t)?.covers_to, t).toBe(place);
  });
  it('a place that is merely mentioned is not a coverage', () => {
    expect(coverageSaid('Shanghai to Hamad, 2 x 40HC')).toBeNull();
    expect(coverageSaid('Our office in Doha will help. Sailing from Shanghai to Hamad Port.')).toBeNull();
  });
  it('"DAP Doha. Valid until ..." gives Doha, not "Doha. Valid"; a signature "QAR 5,000,000" is never a place', () => {
    expect(coverageSaid('SAR 210 per pallet, DAP Doha. Valid until 31 December 2026.')).toMatchObject({ covers_to: 'Doha' });
    expect(coverageSaid('Insured up to QAR 5,000,000.')).toBeNull();
    expect(coverageSaid('up to USD 500,000 cargo insurance')).toBeNull();
  });
  it('limited is set from the partner’s own limiting words, English and Arabic, and only then', () => {
    for (const t of ['Rate valid up to Jebel Ali only', 'up to Jebel Ali only', 'rate valid to Jebel Ali only', 'Excluding delivery to Doha', 'excl. inland', 'Excluding inland haulage', 'port to port only', 'CY only', 'السعر حتى ميناء جبل علي فقط', 'السعر غير شامل التوصيل']) {
      expect(limitedSaid(t), t).toBe(true);
      expect(coverageSaid(t)?.limited, t).toBe(true);
    }
    for (const t of ['port to port', 'DAP Doha', 'door to door', 'delivered to Doha', 'up to Hamad Port', 'CY/CY basis', 'شامل التوصيل']) {
      expect(coverageSaid(t)?.limited, t).toBeUndefined();
      expect(limitedSaid(t), t).toBe(false);
    }
  });
  it('covers_to stays populated as before for the limiting cases (compare reads covers_to today)', () => {
    expect(coverageSaid('Rate valid up to Jebel Ali only')).toMatchObject({ to: 'port', covers_to: 'Jebel Ali', limited: true });
    expect(coverageSaid('Excl. delivery to Doha')).toMatchObject({ to: 'port', covers_to: 'Doha', limited: true });
    expect(coverageSaid('Excluding inland haulage')).toMatchObject({ to: 'port', covers_to: null, limited: true });
    expect(coverageSaid('CY only')).toMatchObject({ to: 'port', limited: true });
    expect(coverageSaid('السعر غير شامل التوصيل')).toMatchObject({ to: 'port', limited: true });
    expect(coverageSaid('السعر حتى ميناء جبل علي فقط')).toMatchObject({ to: 'port', limited: true });
  });
  it('"delivery to Doha is not included" is not a delivery place', () => {
    const c = coverageSaid('Rate up to Jebel Ali. Onward delivery to Doha is not included.');
    expect(c?.covers_to).toBe('Jebel Ali');
    expect(coverageSaid('Onward delivery to Doha is not included.')?.covers_to ?? null).toBeNull();
  });
  it('rules path: the quote carries limited, and an unlimited quote does not', () => {
    expect(quote('USD 2,300 per 40HC. Rate valid up to Jebel Ali only, onward delivery to Doha is not included.').coverage).toMatchObject({ to: 'port', covers_to: 'Jebel Ali', limited: true });
    expect(quote('USD 2,300 per 40HC, port to port.').coverage?.limited).toBeUndefined();
    expect(quote('USD 2,300 per 40HC.').coverage).toBeNull();
  });
  it('model path: the model’s place is dropped when the phrase only mentions it, limited comes only from the partner’s words', async () => {
    const mention = await viaModel('USD 2,000 per 40HC. Shipment goes Shanghai to Hamad, with a stop at Colombo.', { coverage_to: 'port', covers_to: 'Hamad', coverage_text: 'Shanghai to Hamad' });
    expect(mention.coverage?.covers_to ?? null).toBeNull();
    expect(mention.coverage?.limited).toBeUndefined();
  });
  it('the text for "not stated" is one constant', () => { expect(COVERAGE_NOT_STATED_TEXT).toBe('Coverage not stated (taken as the lane asked)'); });
});
