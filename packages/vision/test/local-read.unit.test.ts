// The local reading step end to end, with the real OCR (Tesseract, eng+ara, in-process) and the real gateway over a fake client (decision 70, round 4.1):
// a crisp rendered image with a known customer name, address and phone has those boxes blacked out and the amount untouched; both readings (first and second) send only the blacked-out image;
// a text PDF goes as text only, never as an image; an image-only page goes as an image; a PDF with a scanned page sends EVERY page as an image (one form per PDF, round 5.1b).
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { canvasModule } from '@spot/filetext';
import { buildDictionary, createGateway, fixedDictionary, setUsageSink, type MessagesCreate, type UsageEntry } from '../../llm/src/index.ts';   // test only: @spot/vision does not depend on @spot/llm
import { closeLocalOcr, ocrWords, prepareImages, readEnquiryFromImagesDetailed, secondReadingOfEnquiry, VISION_READ_TASK, VISION_SECOND_TASK } from '../src/index.ts';
import { att, enquiryAnswer, fakeReader, pdfOf } from './kit.ts';

const DICT = buildDictionary({
  customers: [{ id: 'c1', name: 'Al Noor Trading' }], partners: [], persons: [{ id: 'u1', name: 'Mona Farid', kind: 'CUSTOMER' }],
  ownDomains: ['marsa.example'], emails: [{ address: 'mona@alnoor.test', kind: 'CUSTOMER' }],
});
const W = 1400, H = 560;
const LINES = ['Customer: Al Noor Trading', 'Attn: Mona Farid', 'Email: mona@alnoor.test', 'Tel: +974 4412 3456', 'Rate USD 1,450 per 40HC Shanghai to Jebel Ali'];
type Box = { x0: number; y0: number; x1: number; y1: number };
/** The test page, and where the parts the test looks at were drawn. */
async function page(): Promise<{ png: Uint8Array; at: Record<'name' | 'email' | 'phone' | 'amount' | 'place', Box> }> {
  const { createCanvas } = canvasModule();
  const c = createCanvas(W, H);
  const x = c.getContext('2d');
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, W, H);
  x.fillStyle = '#000000'; x.font = '40px sans-serif';
  const at: Record<string, Box> = {};
  const mark = (line: number, part: string, key: string) => {
    const l = LINES[line]!, i = l.indexOf(part), y = 80 + line * 100;
    const x0 = 40 + x.measureText(l.slice(0, i)).width, x1 = x0 + x.measureText(part).width;
    at[key] = { x0: Math.round(x0) + 2, y0: y - 28, x1: Math.round(x1) - 2, y1: y + 4 };
  };
  LINES.forEach((l, i) => x.fillText(l, 40, 80 + i * 100));
  mark(1, 'Mona Farid', 'name'); mark(2, 'mona@alnoor.test', 'email'); mark(3, '+974 4412 3456', 'phone'); mark(4, 'USD 1,450', 'amount'); mark(4, 'Jebel Ali', 'place');
  return { png: new Uint8Array(await c.encode('png')), at: at as never };
}
async function pixels(png: Uint8Array): Promise<{ data: Uint8ClampedArray; w: number }> {
  const { loadImage, createCanvas } = canvasModule();
  const img = await loadImage(Buffer.from(png));
  const c = createCanvas(img.width, img.height);
  const x = c.getContext('2d'); x.drawImage(img, 0, 0);
  return { data: x.getImageData(0, 0, img.width, img.height).data, w: img.width };
}
const darkShare = (p: { data: Uint8ClampedArray; w: number }, b: Box) => {
  let dark = 0, n = 0;
  for (let y = b.y0; y < b.y1; y++) for (let x = b.x0; x < b.x1; x++) { const i = (y * p.w + x) * 4; n++; if (p.data[i]! + p.data[i + 1]! + p.data[i + 2]! < 90) dark++; }
  return dark / n;
};
const same = (a: { data: Uint8ClampedArray; w: number }, b: { data: Uint8ClampedArray; w: number }, r: Box) => {
  for (let y = r.y0 - 6; y < r.y1 + 6; y++) for (let x = r.x0 - 4; x < r.x1 + 4; x++) { const i = (y * a.w + x) * 4; if (a.data[i] !== b.data[i] || a.data[i + 1] !== b.data[i + 1] || a.data[i + 2] !== b.data[i + 2]) return false; }
  return true;
};

const usage: UsageEntry[] = [];
beforeEach(() => { usage.length = 0; setUsageSink((e) => { usage.push(e); }); });
afterEach(() => setUsageSink(null));
afterAll(async () => { await closeLocalOcr(); });

describe('blacking out with the real OCR', () => {
  it('the name, the address and the phone are black in their boxes; the amount and the place are untouched; both readings send only that image; the usage rows hold counts only', async () => {
    const { png, at } = await page();
    const calls: Array<Record<string, any>> = [];
    const client: MessagesCreate = { beta: { messages: { create: async (p) => { calls.push(p); return { content: [{ type: 'text', text: JSON.stringify(enquiryAnswer()) }], usage: { input_tokens: 10, output_tokens: 5 } }; } } } };
    const reader = createGateway({ mode: 'live', dir: '/nonexistent-cassettes', client, env: {} as never, dictionary: fixedDictionary(DICT) });
    const files = [att('request.png', png)];
    const today = new Date('2026-12-01T00:00:00Z');
    const first = await readEnquiryFromImagesDetailed(files, reader, { today });
    expect(first.result.kind).toBe('read');
    await secondReadingOfEnquiry(await prepareImages(files), reader, { today }, first);
    expect(calls).toHaveLength(2);   // the first reading and the second (vision-read-second)
    const sent = calls.map((c) => Buffer.from((c.messages[0].content as Array<Record<string, any>>)[0]!.source.data, 'base64'));
    expect(sent[0]!.equals(sent[1]!)).toBe(true);                  // the second reading (vision-read-second) gets the same blacked-out image
    expect(Buffer.from(png).equals(sent[0]!)).toBe(false);
    const before = await pixels(png), after = await pixels(new Uint8Array(sent[0]!));
    for (const k of ['name', 'email', 'phone'] as const) expect(darkShare(after, at[k]), k).toBeGreaterThan(0.6);   // black, with the white placeholder written in it
    // the names cannot be read locally any more; the placeholders written in the boxes can (the model copies them, the gateway restores them)
    const seen = (await ocrWords({ mediaType: 'image/png', data: new Uint8Array(sent[0]!) })).map((w) => w.text).join(' ');
    for (const gone of ['Mona', 'Farid', 'alnoor', '4412']) expect(seen).not.toContain(gone);
    // legible: the white tokens read back (Tesseract reads dark on light, so the image is inverted first)
    const { createCanvas } = canvasModule();
    const inv = createCanvas(W, H), ix = inv.getContext('2d');
    const id = ix.createImageData(W, H);
    for (let i = 0; i < after.data.length; i += 4) { id.data[i] = 255 - after.data[i]!; id.data[i + 1] = 255 - after.data[i + 1]!; id.data[i + 2] = 255 - after.data[i + 2]!; id.data[i + 3] = 255; }
    ix.putImageData(id, 0, 0);
    const labels = (await ocrWords({ mediaType: 'image/png', data: new Uint8Array(await inv.encode('png')) })).map((w) => w.text).join(' ');
    const plain = labels.replace(/[^A-Z0-9]/g, '');   // Tesseract drops the underscores; the model reads them (a misread token is refused by the gateway)
    for (const label of ['CUSTOMER1', 'CUSTOMEREMAIL1', 'OUTSIDEPHONE1']) expect(plain).toContain(label);
    for (const k of ['amount', 'place'] as const) expect(same(before, after, at[k]), k).toBe(true);
    expect(usage.map((u) => u.task)).toEqual([VISION_READ_TASK, VISION_SECOND_TASK]);
    for (const u of usage) {
      expect(u.blackedOut).toMatchObject({ CUSTOMER_PERSON: 1, CUSTOMER_EMAIL: 1, OUTSIDE_PHONE: 1 });
      expect(Object.keys(u.blackedOut!).every((k) => /^[A-Z_]+$/.test(k))).toBe(true);
      expect(JSON.stringify(u)).not.toMatch(/Mona|Farid|alnoor|4412|Noor/);
    }
  }, 60_000);
});

describe('PDFs page by page', () => {
  it('a text PDF goes as text only: no image is made and the model is not asked', async () => {
    const p = await prepareImages([att('rates.pdf', await pdfOf(2, 'Rates'))]);
    expect(p.files).toHaveLength(0);
    expect(p.results[0]).toMatchObject({ status: 'text', kind: 'pdf' });
    const r = fakeReader(enquiryAnswer());
    await readEnquiryFromImagesDetailed([att('rates.pdf', await pdfOf(2, 'Rates'))], r, { today: new Date('2026-12-01T00:00:00Z') });
    expect(r.tasks).toHaveLength(0);
  });
  it('an image-only page goes as an image (rendered here), never as a PDF document', async () => {
    const r = fakeReader(enquiryAnswer());
    await readEnquiryFromImagesDetailed([att('scan.pdf', await pdfOf(1))], r, { today: new Date('2026-12-01T00:00:00Z') });
    expect(r.tasks).toHaveLength(1);
    expect(r.tasks[0]!.documents).toBeUndefined();
    expect(r.tasks[0]!.images!.map((i) => i.mediaType)).toEqual(['image/jpeg']);
  });
  it('a PDF with a text page and a scanned page: ONE FORM, every page as an image (round 5.1b, G1: a call never mixes text and image pages of one PDF)', async () => {
    const d = await PDFDocument.create();
    const f = await d.embedFont(StandardFonts.Helvetica);
    d.addPage().drawText('Rate sheet page 1: Shanghai to Jebel Ali USD 1,450 per 40HC', { x: 20, y: 700, size: 10, font: f });
    d.addPage();
    const r = fakeReader(enquiryAnswer());
    const p = await prepareImages([att('mixed.pdf', new Uint8Array(await d.save()))]);
    expect(p.files[0]).toMatchObject({ kind: 'pdf', pages: 2 });
    expect(p.files[0]!.images).toHaveLength(2);
    expect(p.files[0]!.pageText).toBeUndefined();
    await readEnquiryFromImagesDetailed(p, r, { today: new Date('2026-12-01T00:00:00Z') });
    expect(r.tasks[0]!.images).toHaveLength(2);
    expect(r.tasks[0]!.documents).toBeUndefined();
    expect(r.tasks[0]!.text).not.toMatch(/its text layer/);
  });
});
