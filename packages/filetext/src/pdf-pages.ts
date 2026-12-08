import { createRequire } from 'node:module';
import path from 'node:path';

/**
 * PDFs page by page, on our own server (decision 70, round 4.1): which pages have a text layer (their text goes to the model as shielded TEXT, never as an image) and which have none (a scan:
 * the page is rendered to an image here and goes through the local reading step like any image). pdf.js renders with @napi-rs/canvas (a direct dependency of this package, the same copy
 * pdf.js loads in Node). No network, no filesystem writes.
 */
const require = createRequire(import.meta.url);
const pdfjsRoot = path.dirname(require.resolve('pdfjs-dist/package.json'));

/** A page with fewer non-space characters than this has no usable text layer and is treated as an image (the same threshold extractText uses per page). */
export const MIN_TEXT_CHARS_PER_PAGE = 20;

export type CanvasModule = any;
let canvasMod: CanvasModule | null = null;
/** @napi-rs/canvas (decode, draw, encode), the same copy pdf.js renders with. */
export function canvasModule(): CanvasModule {
  canvasMod ??= require('@napi-rs/canvas');
  return canvasMod;
}

export interface PdfPageText { page: number; text: string; chars: number; hasText: boolean }

async function open(bytes: Uint8Array) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    standardFontDataUrl: path.join(pdfjsRoot, 'standard_fonts') + path.sep,
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: 0,
  } as Parameters<typeof pdfjs.getDocument>[0]);
  return { task, doc: await task.promise };
}

const LINE_TOLERANCE = 2.5;

/** Every page's text layer (lines top to bottom, left to right) and whether it counts as text. Throws on a damaged file. */
export async function pdfPageTexts(bytes: Uint8Array, maxPages: number): Promise<{ pages: number; perPage: PdfPageText[] }> {
  const { task, doc } = await open(bytes);
  try {
    const perPage: PdfPageText[] = [];
    for (let p = 1; p <= Math.min(doc.numPages, maxPages); p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const raws: { text: string; x: number; y: number }[] = [];
      let chars = 0;
      for (const it of tc.items) {
        if (!('str' in it)) continue;
        const text = it.str.replace(/\s+/g, ' ').trim();
        if (!text) continue;
        const t = it.transform as number[];
        raws.push({ text, x: t[4]!, y: t[5]! });
        chars += text.replace(/\s/g, '').length;
      }
      raws.sort((a, b) => (Math.abs(a.y - b.y) > LINE_TOLERANCE ? b.y - a.y : a.x - b.x));
      const lines: string[] = [];
      let cur: string[] = [], lastY = Number.POSITIVE_INFINITY;
      for (const r of raws) { if (Math.abs(r.y - lastY) > LINE_TOLERANCE) { if (cur.length) lines.push(cur.join('   ')); cur = []; lastY = r.y; } cur.push(r.text); }
      if (cur.length) lines.push(cur.join('   '));
      perPage.push({ page: p, text: lines.join('\n'), chars, hasText: chars >= MIN_TEXT_CHARS_PER_PAGE });
      page.cleanup();
    }
    return { pages: doc.numPages, perPage };
  } finally {
    await task.destroy();
  }
}

/**
 * One page rendered to a JPEG (a scan is a photo of paper: JPEG keeps it small). The longest side is about `longSide` pixels (default 2000: enough for the OCR and the model).
 * Throws on any failure.
 */
export async function renderPdfPage(bytes: Uint8Array, pageNo: number, longSide = 2000): Promise<Uint8Array> {
  const { createCanvas } = canvasModule();
  const { task, doc } = await open(bytes);
  try {
    const page = await doc.getPage(pageNo);
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(4, longSide / Math.max(base.width, base.height));
    const vp = page.getViewport({ scale });
    const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, canvas, viewport: vp } as never).promise;
    page.cleanup();
    return new Uint8Array(await canvas.encode('jpeg', 88));
  } finally {
    await task.destroy();
  }
}
