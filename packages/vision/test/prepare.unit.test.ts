import { describe, expect, it } from 'vitest';
import { prepareImages, VISION_LIMITS } from '../src/index.ts';
import { att, jpeg, pdfOf, png } from './kit.ts';

describe('prepareImages', () => {
  it('accepts JPEG, PNG, WebP and GIF by their bytes, whatever the name says', async () => {
    const webp = new Uint8Array([...Buffer.from('RIFF'), 1, 0, 0, 0, ...Buffer.from('WEBP'), 0]);
    const gif = new Uint8Array([...Buffer.from('GIF89a'), 1, 1]);
    const p = await prepareImages([att('a.png', jpeg()), att('b.jpg', png()), att('c.webp', webp), att('d.gif', gif)]);
    expect(p.files.map((f) => f.image?.mediaType)).toEqual(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
    expect(p.results.every((r) => r.status === 'read')).toBe(true);
    expect(p.reads).toBe(4);
  });
  it('6 images: the 6th is reported "not read: over the limit", never dropped silently', async () => {
    const p = await prepareImages(Array.from({ length: 6 }, (_, i) => att(`p${i + 1}.jpg`, jpeg(i))));
    expect(p.files).toHaveLength(5);
    expect(p.results).toHaveLength(6);
    expect(p.results[5]).toMatchObject({ filename: 'p6.jpg', status: 'not_read', reason: expect.stringMatching(/^not read: over the limit/) });
  });
  it('a scanned PDF is sent as a document; 11 pages is over the limit; pages add up across files', async () => {
    const one = await prepareImages([att('s.pdf', await pdfOf(3))]);
    expect(one.files[0]).toMatchObject({ kind: 'pdf', pages: 3 });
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
