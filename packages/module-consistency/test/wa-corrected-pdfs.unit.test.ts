/**
 * EV2b, offline (no model): the 4 synthetic corrected packing lists in fixtures/synthetic-v2/wa-corrections are what
 * fixtures/agent-cases/whatsapp/pdf.ts makes, byte for byte; their text layer reads back every value; and the title
 * heuristic types each one packing_list with no model call. That is what keeps the recording at 4 calls (one
 * extraction per PDF, no classify call).
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PdfTextLayerOcr } from '@marsa/platform';
import { CLASSIFY_THRESHOLD, classifyHeuristic } from '../src/extract/classify.ts';
import { CORRECTED, packingListPdf } from '../../../fixtures/agent-cases/whatsapp/pdf.ts';
import { PDF_DIR } from '../../../fixtures/agent-cases/whatsapp/make-pdfs.ts';

const ocr = new PdfTextLayerOcr();

describe.each(Object.entries(CORRECTED))('the corrected packing list %s', (_name, c) => {
  const bytes = packingListPdf(c.spec);

  it('is generated in code, the same bytes every time, and matches the file on disk', () => {
    expect(Buffer.from(packingListPdf(c.spec)).equals(Buffer.from(bytes))).toBe(true);
    expect([...bytes.slice(0, 4)]).toEqual([0x25, 0x50, 0x44, 0x46]); // %PDF
    const file = path.join(PDF_DIR, c.file);
    expect(fs.existsSync(file), `${file}: run pnpm exec tsx fixtures/agent-cases/whatsapp/make-pdfs.ts`).toBe(true);
    expect(Buffer.from(fs.readFileSync(file)).equals(Buffer.from(bytes))).toBe(true);
  });

  it('has a text layer with every value printed, on one page, needing no OCR', async () => {
    expect(await ocr.pageCount(bytes, 'application/pdf')).toBe(1);
    const layout = await ocr.extract(bytes, 'application/pdf');
    expect(layout).toMatchObject({ source: 'text_layer', needsOcr: false, pageCount: 1 });
    const text = layout.pages.flatMap((p) => p.blocks.map((b) => b.text)).join(' ');
    for (const v of [c.spec.documentNo, c.spec.issueDate, c.spec.consignee, `${c.spec.grossKg} KGS`, `${c.spec.netKg} KGS`, `${c.spec.volumeCbm} CBM`, `${c.spec.packages} CTNS`]) {
      expect(text, v).toContain(v);
    }
    expect(text).not.toMatch(/IBAN|[A-Z]{2}\d{2}\s?[A-Z0-9]{4}\s?\d{4}/); // no bank details anywhere
  });

  it('the title heuristic types it packing_list, so no classify call is made', async () => {
    const h = classifyHeuristic(await ocr.extract(bytes, 'application/pdf'));
    expect(h.docType).toBe('packing_list');
    expect(h.confidence).toBeGreaterThanOrEqual(CLASSIFY_THRESHOLD);
  });
});
