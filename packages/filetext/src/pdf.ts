import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const pdfjsRoot = path.dirname(require.resolve('pdfjs-dist/package.json'));
const LINE_TOLERANCE = 2.5;

export interface PdfText { text: string; pages: number; chars: number; truncated: boolean }

/** The embedded text layer of a PDF, in reading order (lines top to bottom, left to right). No rendering, no OCR. */
export async function pdfText(bytes: Uint8Array, maxPages: number, maxChars: number, deadline: number): Promise<PdfText> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes), // pdf.js transfers the buffer; never hand it ours
    standardFontDataUrl: path.join(pdfjsRoot, 'standard_fonts') + path.sep,
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: 0,
  } as Parameters<typeof pdfjs.getDocument>[0]);
  const doc = await task.promise;
  try {
    const total = doc.numPages;
    const limit = Math.min(total, maxPages);
    let truncated = total > maxPages;
    const lines: string[] = [];
    let chars = 0; // non-space characters seen, for the scan check
    let size = 0;
    for (let p = 1; p <= limit; p++) {
      if (Date.now() > deadline) { truncated = true; break; }
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const raws: { text: string; x: number; y: number }[] = [];
      for (const it of tc.items) {
        if (!('str' in it)) continue;
        const text = it.str.replace(/\s+/g, ' ').trim();
        if (!text) continue;
        const t = it.transform as number[];
        raws.push({ text, x: t[4]!, y: t[5]! });
        chars += text.replace(/\s/g, '').length;
      }
      raws.sort((a, b) => (Math.abs(a.y - b.y) > LINE_TOLERANCE ? b.y - a.y : a.x - b.x));
      let cur: string[] = [];
      let lastY = Number.POSITIVE_INFINITY;
      const flush = () => { if (cur.length) { const l = cur.join('   '); lines.push(l); size += l.length + 1; cur = []; } };
      for (const r of raws) {
        if (Math.abs(r.y - lastY) > LINE_TOLERANCE) { flush(); lastY = r.y; }
        cur.push(r.text);
      }
      flush();
      page.cleanup();
      if (size > maxChars) { truncated = true; break; }
    }
    return { text: lines.join('\n'), pages: total, chars, truncated };
  } finally {
    await task.destroy();
  }
}
