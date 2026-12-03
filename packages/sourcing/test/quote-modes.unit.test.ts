import { describe, expect, it } from 'vitest';
import type { JsonReader } from '@spot/kernel';
import { FakeReader, modelAnswer } from './model-kit.ts';
import type { Mode, PartnerQuoteRead, QuoteReaderContext, ReplyMail } from '../src/contracts.ts';
import { readPartnerReply, type ModelQuote } from '../src/quote/index.ts';

const TODAY = new Date('2026-11-16');
const ctx = (mode: Mode, equipment: Record<string, unknown>, reader: JsonReader | null = null): QuoteReaderContext => ({ reader, today: TODAY, lane: { mode, equipment }, incoterm: null });
const mail = (body: string, extra: Partial<ReplyMail> = {}): ReplyMail => ({ subject: 'RE: Rate request', body, ...extra });
const rules = async (body: string, mode: Mode, equipment: Record<string, unknown> = {}) => (await readPartnerReply(mail(body), ctx(mode, equipment))).read as PartnerQuoteRead;
const viaModel = async (body: string, mode: Mode, answer: Partial<ModelQuote>, equipment: Record<string, unknown> = {}) => {
  const r = await readPartnerReply(mail(body), ctx(mode, equipment, new FakeReader(modelAnswer(answer))));
  return { ...r, q: r.read as PartnerQuoteRead };
};

describe('the five modes, read by the rules and by the model', () => {
  const cases: Array<{ name: string; mode: Mode; equipment: Record<string, unknown>; body: string; unit: string; amount: number; said: string }> = [
    { name: 'FCL per container', mode: 'FCL', equipment: { container_type: '40HC', count: 2 }, body: 'Ocean freight USD 2,150 per 40HC all-in. T/T 24 days.', unit: 'per_container', amount: 2150, said: '40HC' },
    { name: 'LCL per cbm', mode: 'LCL', equipment: { cbm: 5, kg: 1200 }, body: 'LCL rate USD 65 per cbm all-in. T/T 22 days.', unit: 'per_cbm', amount: 65, said: 'cbm' },
    { name: 'AIR per kg', mode: 'AIR', equipment: { chargeable_kg: 300 }, body: 'Air freight rate USD 3.20 per kg, min USD 150. T/T 3 days.', unit: 'per_kg', amount: 3.2, said: 'kg' },
    { name: 'FTL per truck', mode: 'FTL', equipment: { trucks: 2 }, body: 'We quote QAR 1,200 per truck all-in. T/T 2 days.', unit: 'per_truck', amount: 1200, said: 'truck' },
    { name: 'LTL per pallet', mode: 'LTL', equipment: { pallets: 6 }, body: 'Our LTL price is QAR 180 per pallet all-in. T/T 3 days.', unit: 'per_pallet', amount: 180, said: 'pallet' },
  ];
  for (const c of cases) {
    it(`${c.name}: the rules read it`, async () => {
      expect(await rules(c.body, c.mode, c.equipment)).toMatchObject({ kind: 'quote', unit: c.unit, unit_amount: c.amount, unit_said: c.said, read_by: 'rules' });
    });
    it(`${c.name}: the model reads it and the rules agree`, async () => {
      const cur = /QAR/.test(c.body) ? 'QAR' : 'USD';
      const r = await viaModel(c.body, c.mode, { currency: cur, unit: c.unit as ModelQuote['unit'], unit_amount: c.amount, unit_said: c.said }, c.equipment);
      expect(r).toMatchObject({ usedModel: true, modelFailed: false });
      expect(r.q).toMatchObject({ kind: 'quote', unit: c.unit, unit_amount: c.amount, read_by: 'rules+model' });
    });
  }
  it('a rate in the model’s answer that is in a unit the rules cannot see is still checked against the mail', async () => {
    // "per kg" priced by the model, the rules read a per_container price from the same mail: a disagreement, nothing is taken
    const r = await viaModel('Rate USD 3.20 per kg and USD 3.20 per 40HC', 'AIR', { unit: 'per_kg', unit_amount: 3.2, unit_said: 'kg' });
    expect(r.q.kind).not.toBe('quote');
  });
});

describe('routing: only the partner’s own words, kept on the rules path and on the model path', () => {
  it('rules path: "via Jebel Ali", "transshipment at Salalah", "direct service", and nothing when not said', async () => {
    expect(await rules('USD 2,000 per 40HC via Jebel Ali', 'FCL')).toMatchObject({ routing: 'via_hub', via_port: 'Jebel Ali' });
    expect(await rules('USD 2,000 per 40HC, transshipment at Salalah', 'FCL')).toMatchObject({ routing: 'via_hub', via_port: 'Salalah' });
    expect(await rules('USD 2,000 per 40HC, direct service', 'FCL')).toMatchObject({ routing: 'direct', via_port: null });
    expect(await rules('USD 2,000 per 40HC', 'FCL')).toMatchObject({ routing: null, via_port: null });
    expect(await rules('USD 2,000 per 40HC. No direct service, sorry, we will advise.', 'FCL')).toMatchObject({ routing: null });
    expect(await rules('USD 2,000 per 40HC, details via email', 'FCL')).toMatchObject({ routing: null });
  });
  it('model path: the routing the model read survives (the old code lost it) when the mail says it and the rules cannot', async () => {
    const body = 'We can do it at USD 1,950 per 40HC, shipment will connect through Jebel Ali hub.';
    const noRules = await rules(body, 'FCL');
    expect(noRules).toMatchObject({ routing: null });
    const r = await viaModel(body, 'FCL', { unit: 'per_container', unit_amount: 1950, unit_said: '40HC', routing: 'via_hub', via_port: 'Jebel Ali' });
    expect(r.q).toMatchObject({ kind: 'quote', routing: 'via_hub', via_port: 'Jebel Ali' });
  });
  it('model path (the order changed: the model reads, the code checks): the routing comes from the model through its sentence; the rules no longer fill it in', async () => {
    const body = 'USD 1,950 per 40HC via Salalah';
    const r = await viaModel(body, 'FCL', { unit: 'per_container', unit_amount: 1950, unit_said: '40HC', routing: 'via_hub', via_port: 'Salalah' });
    expect(r.q).toMatchObject({ routing: 'via_hub', via_port: 'Salalah', evidence: { routing: body } });
    const none = await viaModel(body, 'FCL', { unit: 'per_container', unit_amount: 1950, unit_said: '40HC' });
    expect(none.q).toMatchObject({ kind: 'quote', routing: null, via_port: null });
  });
  it('model path: a transshipment port that is not in the mail is dropped, and said; "direct" with no such words is dropped', async () => {
    const body = 'USD 1,950 per 40HC all-in';
    const a = await viaModel(body, 'FCL', { unit: 'per_container', unit_amount: 1950, routing: 'via_hub', via_port: 'Colombo' });
    expect(a.q).toMatchObject({ kind: 'quote', routing: null, via_port: null, confidence: 'unsure' });
    expect(a.notes.join(' ')).toMatch(/routing the model gave \(via_hub\) has no sentence that is in the mail/);
    const a2 = await viaModel(body, 'FCL', { unit: 'per_container', unit_amount: 1950, routing: 'via_hub', via_port: 'Colombo', routing_evidence: 'USD 1,950 per 40HC all-in' });
    expect(a2.q).toMatchObject({ routing: null, via_port: null });
    expect(a2.notes.join(' ')).toMatch(/does not name the hub/);
    const b = await viaModel(body, 'FCL', { unit: 'per_container', unit_amount: 1950, routing: 'direct', routing_evidence: 'USD 1,950 per 40HC all-in' });
    expect(b.q).toMatchObject({ routing: null });
    expect(b.notes.join(' ')).toMatch(/does not use direct words/);
  });
});

describe('coverage: where the rate stops, from the partner’s own words, on both paths', () => {
  it('rules path, English', async () => {
    expect((await rules('USD 2,000 per 40HC, door to door', 'FCL')).coverage).toEqual({ from: 'door', to: 'door', covers_to: null, text: 'door to door' });
    expect((await rules('USD 2,000 per 40HC port to port', 'FCL')).coverage).toMatchObject({ from: 'port', to: 'port' });
    expect((await rules('USD 3.2 per kg, airport to airport', 'AIR')).coverage).toMatchObject({ from: 'airport', to: 'airport', text: 'airport to airport' });
    expect((await rules('USD 2,000 per 40HC DAP Riyadh', 'FCL')).coverage).toMatchObject({ to: 'door', covers_to: 'Riyadh' });
  });
  it('rules path, Arabic', async () => {
    expect((await rules('السعر USD 2,000 per 40HC من الباب إلى الباب', 'FCL')).coverage).toMatchObject({ from: 'door', to: 'door', text: 'من الباب إلى الباب' });
    expect((await rules('USD 2,000 per 40HC من ميناء إلى ميناء', 'FCL')).coverage).toMatchObject({ from: 'port', to: 'port' });
    expect((await rules('USD 2,000 per 40HC شامل التوصيل', 'FCL')).coverage).toMatchObject({ from: null, to: 'door' });
  });
  it('null when the mail does not say; never inferred from the mode, the lane or the Incoterm', async () => {
    for (const mode of ['FCL', 'LCL', 'AIR', 'FTL', 'LTL'] as const) {
      const r = await readPartnerReply(mail('Rate USD 1,200 per truck all-in'), { reader: null, today: TODAY, lane: { mode, equipment: {} }, incoterm: 'DAP' });
      expect((r.read as PartnerQuoteRead | null)?.coverage ?? null).toBeNull();
    }
    expect((await rules('USD 2,000 per 40HC, valid until further notice, up to 30 days', 'FCL')).coverage).toBeNull();
  });
  it('model path: coverage the model read is kept when its phrase is in the mail and the rules read nothing; its PLACE only when the phrase states a delivery place', async () => {
    const body = 'USD 2,000 per 40HC. Our rate covers the move from the shipper’s factory gate to Dammam Dry Port.';
    expect((await rules(body, 'FCL')).coverage).toBeNull();
    const r = await viaModel(body, 'FCL', { unit: 'per_container', unit_amount: 2000, unit_said: '40HC', coverage_from: 'door', coverage_to: 'port', covers_to: 'Dammam Dry Port', coverage_text: 'from the shipper’s factory gate to Dammam Dry Port' });
    // a place that is merely mentioned is not where the rate stops (Round 4 rule change): from and to stay, the place does not
    expect(r.q.coverage).toEqual({ from: 'door', to: 'port', covers_to: null, text: 'from the shipper’s factory gate to Dammam Dry Port' });
    expect(r.notes.join(' ')).toMatch(/not stated in the sentence as where it is delivered or stops/);
  });
  it('model path: the place is kept when the mail states it as a delivery place (delivered to, final delivery, up to)', async () => {
    for (const phrase of ['delivered to Dammam Dry Port', 'final delivery Dammam Dry Port', 'up to Dammam Dry Port']) {
      const body = `USD 2,000 per 40HC, ${phrase}.`;
      const r = await viaModel(body, 'FCL', { unit: 'per_container', unit_amount: 2000, unit_said: '40HC', coverage_to: 'port', covers_to: 'Dammam Dry Port', coverage_text: phrase });
      // the rules already read these words themselves: either way the place is kept
      expect(r.q.coverage?.covers_to, phrase).toBe('Dammam Dry Port');
    }
  });
  it('model path (the order changed): a start or an end the partner’s phrase does not say is dropped, never corrected; one it does say is kept', async () => {
    const wrong = await viaModel('USD 2,000 per 40HC, port to port', 'FCL', { unit: 'per_container', unit_amount: 2000, unit_said: '40HC', coverage_from: 'door', coverage_to: 'door', coverage_text: 'port to port' });
    expect(wrong.q.coverage).toBeNull();
    expect(wrong.notes.join(' ')).toMatch(/start of the rate the model gave \(door\) is not what its sentence says \(port\)/);
    const right = await viaModel('USD 2,000 per 40HC, port to port', 'FCL', { unit: 'per_container', unit_amount: 2000, unit_said: '40HC', coverage_from: 'port', coverage_to: 'port', coverage_text: 'port to port' });
    expect(right.q.coverage).toMatchObject({ from: 'port', to: 'port' });
  });
  it('model path: a phrase or a place that is not in the mail is dropped, never kept as a guess', async () => {
    const body = 'USD 2,000 per 40HC all-in';
    const a = await viaModel(body, 'FCL', { unit: 'per_container', unit_amount: 2000, coverage_from: 'door', coverage_to: 'door', coverage_text: 'door to door service' });
    expect(a.q.coverage).toBeNull();
    expect(a.notes.join(' ')).toMatch(/coverage the model gave.*not written in the mail/);
    const b = await viaModel('USD 2,000 per 40HC, delivery by trucking only until the inland depot', 'FCL', { unit: 'per_container', unit_amount: 2000, coverage_to: 'door', covers_to: 'Riyadh', coverage_text: 'until the inland depot' });
    expect(b.q.coverage).toBeNull(); // the phrase has no word that says a door, and the place Riyadh is not in it
    expect(b.notes.join(' ')).toMatch(/end of the rate the model gave \(door\)/);
  });
  it('model path: from/to with no phrase from the mail are not kept (nothing is inferred)', async () => {
    const r = await viaModel('USD 2,000 per 40HC all-in', 'FCL', { unit: 'per_container', unit_amount: 2000, coverage_to: 'port' });
    expect(r.q.coverage).toBeNull();
  });
});

describe('a decline, an options mail, a disagreement and a failed call', () => {
  it('a decline: by the rules, and by the model', async () => {
    expect((await readPartnerReply(mail('We regret to inform you that we are unable to offer on this lane.'), ctx('FCL', {}))).read).toMatchObject({ kind: 'declined', read_by: 'rules' });
    const r = await viaModel('Sorry, no space on this lane until January.', 'FCL', { outcome: 'declined', unit: 'none', currency: '', conditions: 'no space on this lane until January' });
    expect(r.read).toMatchObject({ kind: 'declined', reason: 'no space on this lane until January', read_by: 'model' });
  });
  it('an options mail: the rules take none; the model’s list is shown without choosing', async () => {
    const body = 'Option 1: MSC direct USD 2100/40HC 22 days\nOption 2: CMA via JEA USD 1850/40HC 30 days';
    expect((await readPartnerReply(mail(body), ctx('FCL', { container_type: '40HC', count: 1 }))).read).toMatchObject({ kind: 'options', options: [{ unit_amount: 2100 }, { unit_amount: 1850 }] });
    const r = await viaModel(body, 'FCL', { outcome: 'options', unit: 'none', options: [{ currency: 'USD', unit_amount: 2100, unit: 'per_container', unit_said: '40HC', label: 'MSC direct', evidence: '' }, { currency: 'USD', unit_amount: 1850, unit: 'per_container', unit_said: '40HC', label: 'CMA via JEA', evidence: '' }] });
    expect(r.read).toMatchObject({ kind: 'options', options: [{ unit_amount: 2100 }, { unit_amount: 1850 }] });
  });
  it('a price disagreement between the rules and the model takes NOTHING, and says why', async () => {
    const r = await viaModel('Rate USD 2,200 per 40HC valid to 30 Nov', 'FCL', { unit: 'per_container', unit_amount: 30, unit_said: '40HC' });
    expect(r.q.kind).toBe('options');
    expect(r.read).toMatchObject({ kind: 'options', read_by: 'model+rules disagree', why: expect.stringMatching(/model read USD 30 .* rules read USD 2,200/) });
    expect(r.notes.join(' ')).toMatch(/model read USD 30/);
  });
  it('a failed model call: the rules stand and modelFailed is true', async () => {
    const reader = new FakeReader('fail');
    const r = await readPartnerReply(mail('Rate USD 2,200 per 40HC via Jebel Ali, door to door'), ctx('FCL', { container_type: '40HC', count: 1 }, reader));
    expect(r).toMatchObject({ usedModel: false, modelFailed: true, read: { kind: 'quote', unit_amount: 2200, routing: 'via_hub', via_port: 'Jebel Ali', coverage: { from: 'door', to: 'door' }, read_by: 'rules' } });
  });
});

describe('no quote is ever produced from a number that is not in the mail', () => {
  const body = 'Rate USD 2,200 per 40HC valid to 30 Nov. Transit 24 days.';
  it('an invented rate, with the rules reading none: nothing at all', async () => {
    const r = await viaModel('We can do it, please book. Thanks.', 'FCL', { unit: 'per_container', unit_amount: 2100, unit_said: '40HC' });
    expect(r.read).toBeNull();
    expect(r.notes.join(' ')).toMatch(/sentence the model gave for the price .* is not in the mail: the price was dropped/);
  });
  it('an invented rate, with the rules reading one: only the rules’ price is offered, and never as a quote', async () => {
    const r = await viaModel(body, 'FCL', { unit: 'per_container', unit_amount: 2100, unit_said: '40HC' });
    expect(r.q.kind).toBe('options');
    expect((r.q as unknown as { options: Array<{ unit_amount: number }> }).options.map((o) => o.unit_amount)).toEqual([2200]);
  });
  it('a rate that is right but in a currency the mail never names is not taken', async () => {
    const r = await viaModel('Rate 2,200 per 40HC', 'FCL', { currency: 'SEK', unit: 'per_container', unit_amount: 2200 });
    expect(r.q.kind).not.toBe('quote');
  });
  it('an invented option price is not shown', async () => {
    const r = await viaModel(body, 'FCL', { outcome: 'options', unit: 'none', options: [{ currency: 'USD', unit_amount: 1111, unit: 'per_container', unit_said: '', label: 'a', evidence: '' }, { currency: 'USD', unit_amount: 2200, unit: 'per_container', unit_said: '', label: 'b', evidence: '' }] });
    expect((r.q as unknown as { options: Array<{ unit_amount: number }> }).options.map((o) => o.unit_amount)).toEqual([2200]);
  });
  it('attachment text is read too: a price only in the attachment is in the mail', async () => {
    const m = mail('Please see attached.', { attachments: 'Ocean freight USD 1,850 per 40HC. Carrier MSC' });
    const r = await readPartnerReply(m, ctx('FCL', { container_type: '40HC', count: 1 }));
    expect(r.read).toMatchObject({ kind: 'quote', unit_amount: 1850 });
    const viaAttach = await readPartnerReply(m, ctx('FCL', { container_type: '40HC', count: 1 }, new FakeReader(modelAnswer({ unit: 'per_container', unit_amount: 1850, unit_said: '40HC' }))));
    expect(viaAttach.read).toMatchObject({ kind: 'quote', unit_amount: 1850, read_by: 'rules+model' });
  });
});
