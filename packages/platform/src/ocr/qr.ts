import * as jsqrModule from 'jsqr';
import sharp from 'sharp';
import { rasterisePdf } from './pdf-raster.ts';

/**
 * Decodes a QR code printed on a document from its PAGE IMAGES (jsQR), so the text is exactly what the code holds, never what a model thought it saw.
 * A PDF is rendered page by page; a picture is turned upright by its EXIF orientation. Each page is tried as it is, then enlarged, then stretched in contrast and sharpened
 * (a phone photo of a page: tilted, unevenly lit, soft). Pure code, no model. Returns the first code found, or null; a page that cannot be rendered is skipped.
 */
// jsQR is a CommonJS module whose default export is the function (its typings say so too); under ESM that is the module's default property.
const jsQR = ((jsqrModule as unknown as { default?: unknown }).default ?? jsqrModule) as typeof import('jsqr').default;
export interface QrFound { text: string; page: number }
const WIDTHS = [0, 1600, 2400, 1000];

async function tryPage(png: Buffer): Promise<string | null> {
  const meta = await sharp(png, { failOn: 'none' }).metadata();
  for (const w of WIDTHS) {
    for (const prep of ['plain', 'contrast'] as const) {
      let img = sharp(png, { failOn: 'none' });
      if (w && meta.width && w !== meta.width) img = img.resize({ width: w, kernel: 'lanczos3' });
      if (prep === 'contrast') img = img.greyscale().normalise().sharpen();
      const { data, info } = await img.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      const r = jsQR(new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength), info.width, info.height, { inversionAttempts: 'attemptBoth' });
      if (r?.data) return r.data;
    }
  }
  return null;
}

export async function decodeQr(bytes: Uint8Array, mimeType: string | null): Promise<QrFound | null> {
  const pages: Array<{ page: number; png: Buffer }> = [];
  try {
    if (mimeType === 'application/pdf') for (const p of (await rasterisePdf(bytes, { longSide: 2400 })).slice(0, 6)) pages.push({ page: p.page, png: Buffer.from(p.png) });
    else if (mimeType?.startsWith('image/')) pages.push({ page: 1, png: await sharp(Buffer.from(bytes), { failOn: 'none' }).rotate().png().toBuffer() });
  } catch { return null; }
  for (const p of pages) {
    try { const text = await tryPage(p.png); if (text) return { text, page: p.page }; } catch { /* this page cannot be read as an image: try the next */ }
  }
  return null;
}
