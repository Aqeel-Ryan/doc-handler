// The owner's ruling (round 4.1): "A name restored from the local reader's own spelling, because it is not in the records, is shown as read from an image and needs the person's confirmation, like
// every other image reading. Add a test." End to end with a database: the local step blacks out a consignee that is in no record (found by its legal form, the OCR's spelling "Servces"), the model
// copies the token from the box, the gateway restores the OCR's spelling and notes it; the reading marks the party and the field `spelling: 'image_ocr'`; on the RFQ the field is read from an image
// (`by: 'image'`), in "Still need you" (group 'need', never a confirmed group), and only the person's tick confirms it. A record's name read in the same image is restored to the record's spelling.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LocalImageStep, OcrWord } from '@spot/kernel';
import { confirmImageRfq, imageReadView, markImageRead } from '@spot/intake/service';
import { buildDictionary, createGateway, fixedDictionary, setUsageSink, type MessagesCreate } from '../../llm/src/index.ts';   // test only: @spot/vision does not depend on @spot/llm
import { addPlaces, appDb, cleanup, mkRfq, withTenant, world } from '../../sourcing/test/service-kit.ts';
import { readEnquiryFromImagesDetailed } from '../src/index.ts';
import { att, enquiryAnswer, png } from './kit.ts';

const worlds: string[] = [];
beforeAll(async () => { await addPlaces(); setUsageSink(() => undefined); });
afterAll(async () => { setUsageSink(null); await cleanup(worlds); });

const LINE = 'Please quote 2 x 40HC tiles from Shanghai to Jebel Ali FOB, ready 2026-12-20, 24000 kg';
function wordsOf(lines: readonly string[]): OcrWord[] {
  const out: OcrWord[] = [];
  lines.forEach((l, line) => { let x = 0; for (const t of l.split(' ')) { out.push({ text: t, x0: x * 10, y0: line * 20, x1: (x + t.length) * 10, y1: line * 20 + 14, line, pass: 0 }); x += t.length + 1; } });
  return out;
}
const STEP: LocalImageStep = {
  engine: 'ocr-spelled', ocr: async () => wordsOf(['Customer: Gulf Tiles LLC', 'Consignee: Gulf Clearing Servces WLL', LINE]),
  blackOut: async (img, boxes) => ({ mediaType: img.mediaType, data: new Uint8Array([...img.data, boxes.length]) }),
};
const DICT = buildDictionary({ customers: [{ id: 'c1', name: 'Gulf Tiles L.L.C.' }] });

describe('a name restored from the local reader\'s own spelling', () => {
  it('is marked, stored as read from an image, shown in "Still need you", and confirmed only by the person\'s tick', async () => {
    // the model copies the tokens it sees in the boxes (OUTSIDE_1: the consignee, not in the records; CUSTOMER_1: the customer, a record)
    const answer = enquiryAnswer({ consignee: 'OUTSIDE_1', consignee_evidence: 'Consignee: OUTSIDE_1', consignee_file: 1, customer_name: 'CUSTOMER_1', customer_name_evidence: 'Customer: CUSTOMER_1', customer_name_file: 1 });
    const client: MessagesCreate = { beta: { messages: { create: async () => ({ content: [{ type: 'text', text: JSON.stringify(answer) }], usage: { input_tokens: 1, output_tokens: 1 } }) } } };
    const reader = createGateway({ mode: 'live', dir: '/nonexistent-cassettes', client, env: {} as never, dictionary: fixedDictionary(DICT), localStep: STEP });
    const r = await readEnquiryFromImagesDetailed([att('request.png', png(1))], reader, { today: new Date('2026-12-01T00:00:00Z') });
    expect(r.result.kind).toBe('read');
    if (r.result.kind !== 'read') return;
    const read = r.result.read;
    // the OCR's own spelling comes back (not in the records) and is marked; the record's name comes back in the record's spelling and is not
    expect(read.parties).toEqual([{ role: 'consignee', name: 'Gulf Clearing Servces WLL', spelling: 'image_ocr' }]);
    const field = (n: string) => read.fields.find((f) => f.name === n) as (typeof read.fields)[number] & { spelling?: string };
    expect(field('consignee')).toMatchObject({ value: 'Gulf Clearing Servces WLL', spelling: 'image_ocr' });
    expect(field('customer_name')).toMatchObject({ value: 'Gulf Tiles L.L.C.' });
    expect(field('customer_name').spelling).toBeUndefined();

    const w = await world(worlds);
    await withTenant(appDb(), w.t, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      await tx.query(`INSERT INTO rfq_party (tenant_id, rfq_id, role, name, source, read_by, created_by) VALUES (app_current_tenant(), $1, 'consignee', $2, 'mail', 'image', 'system:intake')`, [rfq.id, read.parties[0]!.name]);
      await markImageRead(tx, rfq.id, read.fields, 'system:intake');
      const before = (await imageReadView(tx, rfq.id, true))!;
      expect(before.fields.find((f) => f.name === 'consignee')).toMatchObject({ value: 'Gulf Clearing Servces WLL', by: 'image', group: 'need', proofHow: null });
      expect(before.confirmed).toBe(false);
      await confirmImageRfq(tx, `user:${w.user}`, rfq.id);
      const after = (await imageReadView(tx, rfq.id, true))!;
      expect(after.confirmed).toBe(true);
      expect(after.confirmedBy?.id).toBe(w.user);
    });
  });
});
