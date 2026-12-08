// A placeholder written in a black box never reaches a person (round 4.1, the owner's option 1: decision 28 applied to images). The model may copy a token from a box; the gateway restores every
// token it issued; and every door an image reading passes through refuses a token that is left: the door of the image reading itself (both readers, every string of the answer), the RFQ door
// (intake's assertNoPlaceholderIn('an RFQ', ...)) and the partner-quote door (sourcing's assertNoPlaceholderIn('a partner quote', ...)), each run here on real image-reading results.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assertNoPlaceholderIn, PlaceholderEscaped, type LocalImageStep, type OcrWord } from '@spot/kernel';
import { buildDictionary, createGateway, fixedDictionary, setUsageSink, type MessagesCreate } from '../../llm/src/index.ts';   // test only: @spot/vision does not depend on @spot/llm
import { OCR_SPELLED_KEY, PLACEHOLDER_LEFT, readEnquiryFromImagesDetailed, readPartnerQuoteFromImagesDetailed } from '../src/index.ts';
import { att, ctx, enquiryAnswer, fakeReader, png, sheet } from './kit.ts';

const DICT = buildDictionary({ customers: [{ id: 'c1', name: 'Gulf Tiles LLC' }], partners: [{ id: 'p1', name: 'Seaway Lines' }], persons: [{ id: 'u1', name: 'Mona Farid', kind: 'CUSTOMER' }] });
const LINE = 'Please quote 2 x 40HC tiles from Shanghai to Jebel Ali FOB, ready 2026-12-20, 24000 kg';
function wordsOf(lines: readonly string[]): OcrWord[] {
  const out: OcrWord[] = [];
  lines.forEach((l, line) => { let x = 0; for (const t of l.split(' ')) { out.push({ text: t, x0: x * 10, y0: line * 20, x1: (x + t.length) * 10, y1: line * 20 + 14, line }); x += t.length + 1; } });
  return out;
}
/** A stub local step: the page shows the customer, a consignee and the partner; the black boxes are not drawn (the bytes are what matter to the gateway). */
const STEP: LocalImageStep = {
  engine: 'doors', ocr: async () => wordsOf(['Gulf Tiles LLC', 'Consignee: Gulf Tiles LLC', 'Attn Mona Farid', 'Carrier: Seaway Lines', LINE]),
  blackOut: async (img, boxes) => ({ mediaType: img.mediaType, data: new Uint8Array([...img.data, boxes.length]) }),
};
const gateway = (answer: unknown) => {
  const client: MessagesCreate = { beta: { messages: { create: async () => ({ content: [{ type: 'text', text: JSON.stringify(answer) }], usage: { input_tokens: 1, output_tokens: 1 } }) } } };
  return createGateway({ mode: 'live', dir: '/nonexistent-cassettes', client, env: {} as never, dictionary: fixedDictionary(DICT), localStep: STEP });
};
const today = new Date('2026-12-01T00:00:00Z');
const quiet = console.error;
beforeEach(() => { setUsageSink(() => undefined); console.error = () => undefined; });
afterEach(() => { setUsageSink(null); console.error = quiet; });

describe('a customer request read from an image', () => {
  it('tokens the model copied from the boxes come back as the names: the reading and the RFQ door hold none', async () => {
    const a = enquiryAnswer({ customer_name: 'CUSTOMER_1', customer_name_evidence: 'CUSTOMER_1', customer_name_file: 1, consignee: 'CUSTOMER_1', consignee_evidence: 'Consignee: CUSTOMER_1', consignee_file: 1 });
    const r = await readEnquiryFromImagesDetailed([att('req.png', png(1))], gateway(a), { today });
    expect(r.result.kind).toBe('read');
    if (r.result.kind !== 'read') return;
    const read = r.result.read;
    expect(read.parties).toEqual([{ role: 'consignee', name: 'Gulf Tiles LLC' }]);
    expect(read.facts.customerName).toBe('Gulf Tiles LLC');
    expect(() => assertNoPlaceholderIn('an RFQ', { name: read.facts.customerName, facts: read.facts })).not.toThrow();
    expect(() => assertNoPlaceholderIn('an image reading', r.result)).not.toThrow();
  });
  it('a token left in the reading (any string: a party, a sentence) is refused at the reading\'s door: nothing is stored or shown', async () => {
    for (const left of [{ consignee: 'OUTSIDE_1', consignee_evidence: 'Consignee: OUTSIDE_1', consignee_file: 1 }, { goods: 'tiles', goods_evidence: `${LINE} for CUSTOMER_PERSON_1`, goods_file: 1 }]) {
      const r = await readEnquiryFromImagesDetailed([att('req.png', png(1))], fakeReader(enquiryAnswer(left)), { today });
      expect(r.result).toMatchObject({ kind: 'unreadable', reason: PLACEHOLDER_LEFT });
    }
  });
  it('the RFQ door would refuse one too (the second line of defence)', () => {
    expect(() => assertNoPlaceholderIn('an RFQ', { name: 'CUSTOMER_1', facts: {} })).toThrow(PlaceholderEscaped);
  });
});

describe('a partner price read from an image', () => {
  it('tokens copied from the boxes come back as names; the partner-quote door holds none', async () => {
    const r = await readPartnerQuoteFromImagesDetailed([att('rates.png', png(1))], gateway(sheet({ carrier: 'PARTNER_1', carrier_evidence: 'Carrier: PARTNER_1', conditions: 'Attn CUSTOMER_PERSON_1' })), ctx());
    expect(r.result.kind).toBe('quote');
    if (r.result.kind !== 'quote') return;
    const q = r.result;
    expect(JSON.stringify(q)).not.toMatch(/PARTNER_1|CUSTOMER_PERSON_1/);
    expect(() => assertNoPlaceholderIn('a partner quote', { carrier: q.carrier, notes: q.notes, evidence: q.evidence, warnings: q.warnings })).not.toThrow();
  });
  it('a token left in the reading is refused at the reading\'s door; the partner-quote door would refuse it too', async () => {
    const r = await readPartnerQuoteFromImagesDetailed([att('rates.png', png(1))], fakeReader(sheet({ carrier: 'PARTNER_1', carrier_evidence: 'Carrier: PARTNER_1' })), ctx());
    expect(r.result).toMatchObject({ kind: 'unreadable', reason: PLACEHOLDER_LEFT });
    expect(() => assertNoPlaceholderIn('a partner quote', { carrier: 'PARTNER_1' })).toThrow(PlaceholderEscaped);
  });
});

describe('the owner\'s ruling on a partner\'s image price', () => {
  it('a carrier restored from the local reader\'s own spelling (not in the records) is named in the evidence; a record\'s name is not', async () => {
    const step: LocalImageStep = { engine: 'carrier', ocr: async () => wordsOf(['Carrier: Bluefin Shiping LLC', 'Agent: Seaway Lines', LINE]), blackOut: async (img, boxes) => ({ mediaType: img.mediaType, data: new Uint8Array([...img.data, boxes.length]) }) };
    const client: MessagesCreate = { beta: { messages: { create: async () => ({ content: [{ type: 'text', text: JSON.stringify(sheet({ carrier: 'OUTSIDE_1', carrier_evidence: 'Carrier: OUTSIDE_1' })) }], usage: { input_tokens: 1, output_tokens: 1 } }) } } };
    const r = await readPartnerQuoteFromImagesDetailed([att('rates.png', png(2))], createGateway({ mode: 'live', dir: '/nonexistent-cassettes', client, env: {} as never, dictionary: fixedDictionary(DICT), localStep: step }), ctx());
    expect(r.result).toMatchObject({ kind: 'quote', carrier: 'Bluefin Shiping LLC', confidence: 'unsure', readFromImage: true });
    expect(r.result.kind === 'quote' ? r.result.evidence[OCR_SPELLED_KEY] : null).toBe('carrier');
    const client2: MessagesCreate = { beta: { messages: { create: async () => ({ content: [{ type: 'text', text: JSON.stringify(sheet({ carrier: 'PARTNER_1', carrier_evidence: 'Agent: PARTNER_1' })) }], usage: { input_tokens: 1, output_tokens: 1 } }) } } };
    const r2 = await readPartnerQuoteFromImagesDetailed([att('rates.png', png(3))], createGateway({ mode: 'live', dir: '/nonexistent-cassettes', client: client2, env: {} as never, dictionary: fixedDictionary(DICT), localStep: step }), ctx());
    expect(r2.result).toMatchObject({ kind: 'quote', carrier: 'Seaway Lines' });
    expect(r2.result.kind === 'quote' ? r2.result.evidence[OCR_SPELLED_KEY] : 'x').toBeUndefined();
  });
});

