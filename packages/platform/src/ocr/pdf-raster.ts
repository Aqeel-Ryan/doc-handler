import { createRequire } from 'node:module';
import path from 'node:path';

/**
 * Renders PDF pages to PNG for OCR (scanned PDFs have no usable text layer). pdf.js draws onto
 * @napi-rs/canvas in Node. Pages are rendered so the longest side is ~2000 px (about 180 dpi on
 * A4), which preprocessImage() then fits to its own range.
 */
const require = createRequire(import.meta.url);
const pdfjsRoot = path.dirname(require.resolve('pdfjs-dist/package.json'));
const TARGET_LONG_SIDE = 2000;

export interface RasterPage {
  page: number;
  png: Uint8Array;
  width: number;
  height: number;
}

/** `longSide`: the pixels of the page's longest side (default 2000, about 180 dpi on A4; the higher-resolution OCR read asks for HIRES_LONG_SIDE, about 290 dpi). */
export const HIRES_LONG_SIDE = 3200;
export async function rasterisePdf(bytes: Uint8Array, opts: { countOnly?: boolean; longSide?: number } = {}): Promise<RasterPage[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(bytes), // pdf.js transfers the buffer; never hand it ours
    standardFontDataUrl: path.join(pdfjsRoot, 'standard_fonts') + path.sep,
    isEvalSupported: false,
    verbosity: 0,
  }).promise;
  const out: RasterPage[] = [];
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      if (opts.countOnly) {
        out.push({ page: p, png: new Uint8Array(), width: 0, height: 0 });
        continue;
      }
      const page = await doc.getPage(p);
      const base = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: (opts.longSide ?? TARGET_LONG_SIDE) / Math.max(base.width, base.height) });
      const w = Math.round(vp.width);
      const h = Math.round(vp.height);
      const factory = (doc as unknown as { canvasFactory: { create(w: number, h: number): { canvas: { toBuffer(t: string): Buffer }; context: unknown } } }).canvasFactory;
      const { canvas, context } = factory.create(w, h);
      const ctx = context as { fillStyle: string; fillRect(x: number, y: number, w: number, h: number): void };
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      await page.render({ canvasContext: context as Parameters<typeof page.render>[0]["canvasContext"], viewport: vp }).promise;
      out.push({ page: p, png: new Uint8Array(canvas.toBuffer('image/png')), width: w, height: h });
      page.cleanup();
    }
  } finally {
    await doc.destroy();
  }
  return out;
}
