import { createRequire } from 'node:module';
import path from 'node:path';
import type { LayoutBlock, LayoutDoc, OcrProvider } from '@marsa/kernel';

/**
 * OcrProvider over the PDF's embedded text layer (pdf.js). Exact text and positions for digital
 * PDFs at zero cost. A PDF with no text layer, or any image, returns needsOcr=true so the pipeline
 * routes it to review rather than guessing; the Azure Document Intelligence adapter (scans,
 * photos, Arabic RTL OCR) plugs in behind the same port — see docs/reference/DECISIONS.md D-06.
 */
const require = createRequire(import.meta.url);
const pdfjsRoot = path.dirname(require.resolve('pdfjs-dist/package.json'));

async function loadPdf(bytes: Uint8Array) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  return pdfjs.getDocument({
    data: new Uint8Array(bytes), // pdf.js transfers the buffer; never hand it ours
    standardFontDataUrl: path.join(pdfjsRoot, 'standard_fonts') + path.sep,
    isEvalSupported: false,
    disableFontFace: true,
    verbosity: 0,
  }).promise;
}

const LINE_TOLERANCE = 2.5; // points

export class PdfTextLayerOcr implements OcrProvider {
  readonly id = 'pdf-text-layer';

  async pageCount(bytes: Uint8Array, mimeType: string): Promise<number> {
    if (mimeType !== 'application/pdf') return 1;
    const doc = await loadPdf(bytes);
    const n = doc.numPages;
    await doc.destroy();
    return n;
  }

  async extract(bytes: Uint8Array, mimeType: string): Promise<LayoutDoc> {
    if (mimeType !== 'application/pdf') {
      return { source: 'ocr', provider: this.id, pageCount: 1, pages: [], needsOcr: true };
    }
    const doc = await loadPdf(bytes);
    const pages: LayoutDoc['pages'] = [];
    let seq = 0;
    let chars = 0;
    try {
      for (let p = 1; p <= doc.numPages; p++) {
        const page = await doc.getPage(p);
        const vp = page.getViewport({ scale: 1 });
        const W = vp.width;
        const H = vp.height;
        const tc = await page.getTextContent();
        type Raw = { text: string; x: number; y: number; w: number; h: number; dir: string };
        const raws: Raw[] = [];
        for (const it of tc.items) {
          if (!('str' in it)) continue;
          const text = it.str.replace(/\s+/g, ' ').trim();
          if (!text) continue;
          const [, , , d, e, f] = it.transform as number[];
          raws.push({ text, x: e!, y: f!, w: it.width, h: it.height || Math.abs(d!) || 10, dir: it.dir });
        }
        // reading order: top-to-bottom lines, left-to-right within a line (RTL blocks keep their own dir)
        raws.sort((a, b) => (Math.abs(a.y - b.y) > LINE_TOLERANCE ? b.y - a.y : a.x - b.x));
        const blocks: LayoutBlock[] = [];
        let line = -1;
        let lastY = Number.POSITIVE_INFINITY;
        for (const r of raws) {
          if (Math.abs(r.y - lastY) > LINE_TOLERANCE) {
            line++;
            lastY = r.y;
          }
          chars += r.text.length;
          blocks.push({
            id: `b${++seq}`,
            page: p,
            text: r.text,
            line,
            dir: r.dir === 'rtl' ? 'rtl' : 'ltr',
            bbox: {
              x0: clamp(r.x / W),
              y0: clamp((H - r.y - r.h) / H),
              x1: clamp((r.x + r.w) / W),
              y1: clamp((H - r.y + r.h * 0.25) / H),
            },
          });
        }
        pages.push({ page: p, width: W, height: H, blocks });
        page.cleanup();
      }
    } finally {
      await doc.destroy();
    }
    // Fewer than ~20 characters per page means a scan with no usable text layer.
    const needsOcr = chars < 20 * Math.max(1, pages.length);
    return { source: 'text_layer', provider: this.id, pageCount: pages.length, pages, needsOcr };
  }
}

function clamp(v: number): number {
  return Math.max(0, Math.min(1, Math.round(v * 10000) / 10000));
}

/** Renders a layout for the model: one line per visual line, each block prefixed with its id. */
export function renderLayoutForModel(layout: LayoutDoc): string {
  const out: string[] = [];
  for (const pg of layout.pages) {
    out.push(`--- page ${pg.page} ---`);
    const byLine = new Map<number, LayoutBlock[]>();
    for (const b of pg.blocks) (byLine.get(b.line) ?? byLine.set(b.line, []).get(b.line)!).push(b);
    for (const [, bs] of [...byLine.entries()].sort((a, b) => a[0] - b[0])) {
      out.push(bs.map((b) => `[${b.id}]${b.dir === 'rtl' ? '(rtl)' : ''} ${b.text}`).join('   '));
    }
  }
  return out.join('\n');
}
