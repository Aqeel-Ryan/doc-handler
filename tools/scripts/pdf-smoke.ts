// Renders a bilingual quotation PDF with the same code the API uses (headless Chromium, embedded Noto Sans and Noto Naskh Arabic) and checks that the mixed Arabic and Latin text came out.
// Run inside the production API image to prove Chromium is really there:
//   docker run --rm marsa-api pnpm exec tsx tools/scripts/pdf-smoke.ts [/tmp/quote-smoke.pdf]
// Exit code 0 only if a valid PDF was made and every Latin token (40HC, QAHMD, references, amounts, company names) and shaped Arabic is in its text layer.
import fs from 'node:fs';
import { PdfTextLayerOcr } from '@marsa/platform';
import { closePdfEngine, renderQuotePdf } from '@marsa/module-workflow';

const sample = {
  brand: { name: 'Gulf Gate Logistics W.L.L', nameAr: 'غلف غيت للخدمات اللوجستية', color: '#0b5d66', contact: 'الدوحة · sales@example.com', termsEn: null, termsAr: 'وفق الحجز رقم BK-26-00017.', logo: null },
  quote: { reference: 'Q-26-00042', version: 2, date: '2026-11-20', validUntil: '2026-12-05', currency: 'QAR', total: 18450.5 },
  customer: 'شركة Argus Middle East W.L.L للتجارة',
  shipment: { mode: 'FCL', origin: 'Jebel Ali (AEJEA)', destination: 'ميناء حمد QAHMD', container: '2 x 40HC', cargo: 'قطع غيار Bosch طراز X-200', incoterm: 'FOB', readyDate: '2026-12-01', transitDays: 7 },
  lines: [{ labelEn: 'Ocean freight', labelAr: 'الشحن البحري 2 × 40HC', amount: 14200.25 }, { labelEn: 'Destination charges', labelAr: 'رسوم الوجهة في QAHMD', amount: 4250.25 }],
  notesAr: ['حاوية 40HC من AEJEA إلى QAHMD، المرجع Q-26-00042، بمبلغ QAR 18,450.50 لشركة Argus Middle East W.L.L.'],
};
const out = process.argv[2] ?? '/tmp/quote-smoke.pdf';
try {
  const bytes = await renderQuotePdf(sample);
  fs.writeFileSync(out, bytes);
  if (bytes.subarray(0, 5).toString() !== '%PDF-') throw new Error('not a PDF');
  const layout = await new PdfTextLayerOcr().extract(new Uint8Array(bytes), 'application/pdf');
  const text = layout.pages.flatMap((p) => p.blocks.map((b) => b.text)).join(' ');
  const missing = ['40HC', 'QAHMD', 'AEJEA', 'Q-26-00042', 'QAR 18,450.50', 'Argus Middle East W.L.L', 'X-200', 'BK-26-00017', 'Bosch'].filter((t) => !text.includes(t));
  if (missing.length) throw new Error(`missing from the PDF text: ${missing.join(', ')}`);
  if (!/[\uFE70-\uFEFF]/.test(text)) throw new Error('no shaped Arabic in the PDF text');
  console.log(`ok: ${bytes.length} bytes, ${layout.pageCount} page(s), ${out}; Latin tokens and shaped Arabic present (chromium: ${process.env.PLAYWRIGHT_BROWSERS_PATH ?? process.env.PDF_CHROMIUM_PATH ?? 'default'})`);
  process.exitCode = 0;
} catch (e) {
  console.error(`FAILED: ${(e as Error).message}`);
  process.exitCode = 1;
} finally {
  await closePdfEngine();
}
