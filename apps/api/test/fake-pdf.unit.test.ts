import { describe, expect, it } from 'vitest';
import { extractText } from '../../../packages/filetext/src/index.ts';
import { sniff } from '@spot/vision';
import { scannedPdf, TEXT_PDF_WORD, textPdf } from '../src/modules/inbox/fake-pdf.ts';

// The two PDFs of the browser tests are generated, not committed: they must be real PDFs (a cross-reference table with true offsets), the text one with a text layer, the scan with none.
describe('the generated PDFs of the fake mailbox', () => {
  it('both are PDFs by their bytes (what the attachment route judges by), under 50 KB', () => {
    for (const b of [textPdf(), scannedPdf()]) { expect(sniff(new Uint8Array(b))).toBe('pdf'); expect(b.length).toBeLessThan(50_000); expect(b.subarray(0, 5).toString('latin1')).toBe('%PDF-'); expect(b.toString('latin1').trimEnd().endsWith('%%EOF')).toBe(true); }
  });
  it('the cross-reference table points at every object (true byte offsets)', () => {
    for (const b of [textPdf(), scannedPdf()]) {
      const t = b.toString('latin1');
      const start = Number(/startxref\n(\d+)/.exec(t)![1]);
      expect(t.slice(start, start + 4)).toBe('xref');
      const entries = [...t.slice(start).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
      expect(entries.length).toBeGreaterThanOrEqual(5);
      entries.forEach((off, i) => expect(t.slice(off, off + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
    }
  });
  it('the text PDF has a text layer with the known word; the scan has pages and no text', async () => {
    const t = await extractText({ filename: 'a.pdf', mime: 'application/pdf', bytes: new Uint8Array(textPdf()) });
    expect(t.text).toContain(TEXT_PDF_WORD);
    expect(t.scanned).toBe(false);
    const s = await extractText({ filename: 'a.pdf', mime: 'application/pdf', bytes: new Uint8Array(scannedPdf()) });
    expect(s.text.trim()).toBe('');
    expect(s.scanned).toBe(true);
  });
});
