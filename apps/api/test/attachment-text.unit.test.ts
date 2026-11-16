import { describe, expect, it } from 'vitest';
import { attachmentsToText, PdfTextLayerOcr } from '@marsa/platform';
import { heuristicQuote } from '@marsa/module-workflow';

/** A one-page PDF with a text layer, written by hand (pdf.js rebuilds a missing cross-reference table). */
function pdf(lines: string[]): Uint8Array {
  const content = ['BT', '/F1 11 Tf', ...lines.flatMap((l, i) => [`1 0 0 1 50 ${760 - i * 18} Tm`, `(${l.replace(/[()\\]/g, '')}) Tj`]), 'ET'].join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  objs.forEach((o, i) => { out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  out += `trailer\n<< /Root 1 0 R /Size ${objs.length + 1} >>\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

describe('reading what a partner attached', () => {
  const sheet = ['ABC LOGISTICS OCEAN RATES KR to QA', 'All rates in USD valid until 31/01/2027', '20GP 1,350', '40GP 2,100', '40HC 2,250', 'Transit time 28 days', ...Array(6).fill('Terms and conditions apply to every booking.')];

  it('a PDF rate sheet is read row by row, and the price for the container we asked about is found', async () => {
    const text = await attachmentsToText(new PdfTextLayerOcr(), [{ filename: 'rates.pdf', mimeType: 'application/pdf', bytes: pdf(sheet) }]);
    expect(text).toMatch(/\[rates\.pdf\]/);
    expect(text.split('\n').some((l) => /40HC\s+2,250/.test(l))).toBe(true);
    expect(heuristicQuote({ subject: 'Rates', body: 'attached', attachments: text }, new Date('2026-11-12'), { container_type: '40HC', mode: 'FCL' })).toMatchObject({ unit_amount: 2250, currency: 'USD', unit: 'per_container', valid_until: '2027-01-31' });
  });

  it('a CSV is decoded; logos, tiny files, other types and a broken PDF are skipped without failing the mail', async () => {
    const csv = new TextEncoder().encode(`size,rate\n40HC,2250\n${'x'.repeat(300)}`);
    const text = await attachmentsToText(new PdfTextLayerOcr(), [
      { filename: 'logo.png', mimeType: 'image/png', bytes: new Uint8Array(10), inline: true },
      { filename: 'broken.pdf', mimeType: 'application/pdf', bytes: new Uint8Array(500).fill(7) },
      { filename: 'macro.exe', mimeType: 'application/octet-stream', bytes: new Uint8Array(500) },
      { filename: 'rates.csv', mimeType: 'text/csv', bytes: csv },
    ]);
    expect(text).toMatch(/\[rates\.csv\]\nsize,rate\n40HC,2250/);
    expect(text).not.toMatch(/broken|macro|logo/);
  });
});
