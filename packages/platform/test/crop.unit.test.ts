import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import type { BBox } from '@marsa/kernel';
import { INK, png, type Rgb } from '../../../fixtures/agent-cases/whatsapp/files.ts';
import { CROP_MAX_BYTES, cropBox, cropKey, cropRegion, storedCrops } from '../src/ocr/crop.ts';
import { MemoryObjectStore } from '../src/storage/s3.ts';

// The packing list page of eval's reading-check case: 620 x 877, the gross weight held at this bbox (page 1).
const W = 620, H = 877;
const WEIGHT: BBox = { x0: 0.62, y0: 0.41, x1: 0.86, y1: 0.45 };
// The rows just above and below the weight, in colours the weight row never has: a crop must reach neither.
const ROW_ABOVE: BBox = { x0: 0.62, y0: 0.36, x1: 0.86, y1: 0.40 };
const ROW_BELOW: BBox = { x0: 0.62, y0: 0.46, x1: 0.86, y1: 0.50 };
const BLUE: Rgb = [30, 60, 220];
const RED: Rgb = [220, 30, 30];
const boxes = [{ bbox: WEIGHT, color: INK }, { bbox: ROW_ABOVE, color: BLUE }, { bbox: ROW_BELOW, color: RED }];

/** A minimal, valid one-page PDF (W x H points) with filled rectangles; PDF's origin is bottom left. */
function pdfWithBoxes(items: Array<{ bbox: BBox; color: Rgb }>): Uint8Array {
  const ops = items.map(({ bbox: b, color: c }) =>
    `${(c[0] / 255).toFixed(3)} ${(c[1] / 255).toFixed(3)} ${(c[2] / 255).toFixed(3)} rg ${b.x0 * W} ${H - b.y1 * H} ${(b.x1 - b.x0) * W} ${(b.y1 - b.y0) * H} re f`).join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << >> /Contents 4 0 R >>`,
    `<< /Length ${Buffer.byteLength(ops)} >>\nstream\n${ops}\nendstream`,
  ];
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((o, i) => { offsets.push(Buffer.byteLength(body)); body += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(body);
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(body, 'latin1'));
}

/** Counts of dark (the value), blue (row above) and red (row below) pixels in a PNG. */
async function colours(pngBytes: Uint8Array) {
  const { data, info } = await sharp(Buffer.from(pngBytes)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let dark = 0, blue = 0, red = 0;
  for (let i = 0; i < data.length; i += info.channels) {
    const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
    if (r < 80 && g < 80 && b < 80) dark++;
    else if (b > 150 && r < 120 && g < 140) blue++;
    else if (r > 150 && g < 120 && b < 120) red++;
  }
  return { dark, blue, red, pixels: info.width * info.height };
}

const photo = () => png({ kind: 'png', width: W, height: H, boxes });

describe('cropRegion on a photo (eval\'s synthetic page)', () => {
  it('contains the value\'s region, stays under 5 MB, and does not reach the next row', async () => {
    const c = await cropRegion(photo(), 'image/png', 1, WEIGHT);
    expect(c).not.toBeNull();
    // the crop's box holds the whole bbox
    expect(c!.box.left).toBeLessThanOrEqual(Math.floor(WEIGHT.x0 * W));
    expect(c!.box.top).toBeLessThanOrEqual(Math.floor(WEIGHT.y0 * H));
    expect(c!.box.left + c!.box.width).toBeGreaterThanOrEqual(Math.ceil(WEIGHT.x1 * W));
    expect(c!.box.top + c!.box.height).toBeGreaterThanOrEqual(Math.ceil(WEIGHT.y1 * H));
    expect(c!.png.length).toBeLessThan(CROP_MAX_BYTES);
    const k = await colours(c!.png);
    expect(k.dark / k.pixels).toBeGreaterThan(0.6); // mostly the value itself
    expect(k.red).toBe(0); // the row below (often a price on an invoice) is not caught
    expect(k.blue).toBe(0); // nor the row above
  });

  it('a photo has one page; a page 2 is nothing to crop', async () => {
    expect(await cropRegion(photo(), 'image/png', 2, WEIGHT)).toBeNull();
  });

  it('a JPEG photo works the same', async () => {
    const jpeg = new Uint8Array(await sharp(Buffer.from(photo())).jpeg({ quality: 90 }).toBuffer());
    const c = await cropRegion(jpeg, 'image/jpeg', 1, WEIGHT);
    const k = await colours(c!.png);
    expect(k.dark / k.pixels).toBeGreaterThan(0.5);
    expect(k.red).toBe(0);
  });
});

describe('cropRegion on a PDF (hand-written, rendered by pdf.js)', () => {
  it('contains the value\'s region, stays under 5 MB, and does not reach the next row', async () => {
    const c = await cropRegion(pdfWithBoxes(boxes), 'application/pdf', 1, WEIGHT);
    expect(c).not.toBeNull();
    expect(c!.png.length).toBeLessThan(CROP_MAX_BYTES);
    const k = await colours(c!.png);
    expect(k.dark / k.pixels).toBeGreaterThan(0.6);
    expect(k.red).toBe(0);
    expect(k.blue).toBe(0);
  });

  it('a page the PDF does not have is nothing to crop', async () => {
    expect(await cropRegion(pdfWithBoxes(boxes), 'application/pdf', 3, WEIGHT)).toBeNull();
  });
});

describe('nothing to crop', () => {
  it('no bbox, an invalid bbox, or a file that is neither a PDF nor an image', async () => {
    expect(await cropRegion(photo(), 'image/png', 1, null)).toBeNull();
    expect(await cropRegion(photo(), 'image/png', 1, { x0: 0.5, y0: 0.5, x1: 0.5, y1: 0.6 })).toBeNull();
    expect(await cropRegion(photo(), 'image/png', 1, { x0: -0.1, y0: 0.4, x1: 0.5, y1: 1.2 })).toBeNull();
    expect(await cropRegion(new Uint8Array([1, 2, 3]), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 1, WEIGHT)).toBeNull();
  });

  it('the vertical margin is small: the value\'s line plus at most 0.6% of the page', () => {
    const b = cropBox(WEIGHT, W, H);
    expect(Math.floor(WEIGHT.y0 * H) - b.top).toBeLessThanOrEqual(Math.round(0.006 * H));
    expect(b.top + b.height - Math.ceil(WEIGHT.y1 * H)).toBeLessThanOrEqual(Math.round(0.006 * H));
  });
});

describe('storedCrops: made once, kept under the tenant and the version', () => {
  const src = { tenantId: 't-1', versionId: 'ver-1', sourceKey: 'tenants/t-1/raw/abc.png', sourceVersionId: null, mimeType: 'image/png', fieldId: 'fld-1', page: 1, bbox: WEIGHT };

  it('stores the crop at a fixed key and reuses it without rendering again', async () => {
    const store = new MemoryObjectStore();
    await store.put(src.sourceKey, photo(), 'image/png');
    const first = await storedCrops(store).crop(src);
    expect(first).toEqual({ objectKey: cropKey(src), mimeType: 'image/png' });
    expect(first!.objectKey.startsWith('tenants/t-1/card-images/ver-1-fld-1-')).toBe(true);
    expect((await store.get(first!.objectKey)).length).toBeLessThan(CROP_MAX_BYTES);
    // the source is gone: a second call can only succeed by reusing the stored crop
    await store.purge(src.sourceKey);
    expect(await storedCrops(store).crop(src)).toEqual(first);
  });

  it('a different bbox is a different picture', () => {
    expect(cropKey(src)).not.toBe(cropKey({ ...src, bbox: ROW_BELOW }));
  });

  it('nothing to crop stores nothing', async () => {
    const store = new MemoryObjectStore();
    await store.put('x.xlsx', new Uint8Array([1, 2, 3]), 'application/octet-stream');
    expect(await storedCrops(store).crop({ ...src, sourceKey: 'x.xlsx', mimeType: 'application/octet-stream' })).toBeNull();
  });
});
