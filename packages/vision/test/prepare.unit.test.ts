import { describe, expect, it } from 'vitest';
import { prepareImages, VISION_LIMITS } from '../src/index.ts';
import { canvasModule } from '@spot/filetext';
import { att, jpeg, pdfOf, png } from './kit.ts';

const solid = async (color: string, fmt: 'webp' | 'gif'): Promise<Uint8Array> => { const { createCanvas } = canvasModule(); const c = createCanvas(20, 10); const x = c.getContext('2d'); x.fillStyle = color; x.fillRect(0, 0, 20, 10); return new Uint8Array(await c.encode(fmt)); };

describe('prepareImages', () => {
  it('accepts JPEG, PNG, WebP and GIF by their bytes, whatever the name says; a WebP or GIF is sent as its first frame, a PNG (round 4.1)', async () => {
    const webp = await solid('#ff0000', 'webp');
    const gif = await solid('#ff0000', 'gif');
    const p = await prepareImages([att('a.png', jpeg()), att('b.jpg', png()), att('c.webp', webp), att('d.gif', gif)]);
    expect(p.files.map((f) => f.image?.mediaType)).toEqual(['image/jpeg', 'image/png', 'image/png', 'image/png']);
    expect(p.results.every((r) => r.status === 'read')).toBe(true);
    expect(p.reads).toBe(4);
    const broken = await prepareImages([att('x.gif', new Uint8Array([...Buffer.from('GIF89a'), 1, 1]))]);
    expect(broken.results[0]).toMatchObject({ status: 'not_read', reason: 'not read: the image could not be opened here' });
  });
  it('a GIF with two frames: only the first frame is read and sent (what the local reading read is what the model gets)', async () => {
    const red = await solid('#ff0000', 'gif'), blue = await solid('#0000ff', 'gif');
    const body = (g: Uint8Array) => { const flags = g[10]!; const gct = flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0; return g.subarray(13 + gct, g.length - 1); };   // without header, palette, trailer
    const two = new Uint8Array([...red.subarray(0, red.length - 1), ...body(blue), 0x3b]);
    const p = await prepareImages([att('anim.gif', two)]);
    const { loadImage, createCanvas } = canvasModule();
    const img = await loadImage(Buffer.from(p.files[0]!.image!.data));
    const c = createCanvas(img.width, img.height); const x = c.getContext('2d'); x.drawImage(img, 0, 0);
    const px = x.getImageData(5, 5, 1, 1).data;
    expect([px[0], px[1], px[2]]).toEqual([255, 0, 0]);
  });
  it('6 images: the 6th is reported "not read: over the limit", never dropped silently', async () => {
    const p = await prepareImages(Array.from({ length: 6 }, (_, i) => att(`p${i + 1}.jpg`, jpeg(i))));
    expect(p.files).toHaveLength(5);
    expect(p.results).toHaveLength(6);
    expect(p.results[5]).toMatchObject({ filename: 'p6.jpg', status: 'not_read', reason: expect.stringMatching(/^not read: over the limit/) });
  });
  it('a scanned PDF\'s pages are rendered to images here, never sent as a document (round 4.1); 11 pages is over the limit; pages add up across files', async () => {
    const one = await prepareImages([att('s.pdf', await pdfOf(3))]);
    expect(one.files[0]).toMatchObject({ kind: 'pdf', pages: 3 });
    expect(one.files[0]!.document).toBeUndefined();
    expect(one.files[0]!.images!.map((i) => i.mediaType)).toEqual(['image/jpeg', 'image/jpeg', 'image/jpeg']);
    expect(Array.from(one.files[0]!.images![0]!.data.slice(0, 3))).toEqual([0xff, 0xd8, 0xff]);
    expect(one.reads).toBe(3);
    const big = await prepareImages([att('big.pdf', await pdfOf(11))]);
    expect(big.files).toHaveLength(0);
    expect(big.results[0]).toMatchObject({ status: 'not_read', reason: expect.stringMatching(/over the limit.*11/) });
    const two = await prepareImages([att('a.pdf', await pdfOf(6)), att('b.pdf', await pdfOf(6))]);
    expect(two.results.map((r) => r.status)).toEqual(['read', 'not_read']);
    expect(VISION_LIMITS.maxPages).toBe(10);
  });
  it('a PDF with a text layer goes to the text path, not to the model', async () => {
    const p = await prepareImages([att('t.pdf', await pdfOf(1, 'Rates'))]);
    expect(p.files).toHaveLength(0);
    expect(p.results[0]).toMatchObject({ status: 'text' });
  });
  it('refuses an image over 5 MB, wrong magic bytes, a damaged PDF and an unsupported type, each with its reason', async () => {
    const huge = new Uint8Array(5 * 1024 * 1024 + 1); huge.set(jpeg());
    const p = await prepareImages([att('huge.jpg', huge), att('fake.png', new Uint8Array([1, 2, 3, 4, 5])), att('bad.pdf', new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 1])), att('sheet.xlsx', new Uint8Array([0x50, 0x4b, 3, 4])), att('x.heic', new Uint8Array([0, 0, 0, 0x18, ...Buffer.from('ftypheic')]))]);
    expect(p.files).toHaveLength(0);
    const why = p.results.map((r) => r.reason);
    expect(why[0]).toMatch(/not read: the file is 5(\.\d+)? MB, over the 5 MB limit/);
    expect(why[1]).toMatch(/damaged|not really/);
    expect(why[2]).toMatch(/PDF/);
    expect(why[3]).toMatch(/cannot be read as an image/);
    expect(why[4]).toMatch(/HEIC/);
  });
});
