// Builds three SAMPLE quotation PDFs (English, Arabic, both languages) from a SYNTHETIC quotation, through the real quotation PDF code (quoteHtml + renderQuotePdf), for a person to
// look at the layout. No database is used and no real company, customer or price is in it. It then reads the PDFs back as text and checks what must and must not be on the page.
//   pnpm exec tsx tools/scripts/sample-quotation-pdf.ts
// Writes docs/records/sample-quotation-en.pdf, sample-quotation-ar.pdf and sample-quotation-both.pdf. Needs Chrome or Chromium (see docs/END-CHECKLIST.md).
import fs from 'node:fs';
import path from 'node:path';
import { extractText } from '../../packages/filetext/src/index.ts';
import { closePdfEngine, pdfEngineAvailable, quoteHtml, renderQuotePdf, type PdfLanguage, type QuotePdfData } from '../../packages/quoting/src/pdf/index.ts';
import { EXCLUSION_WORDS } from '../../packages/quoting/src/compare/ack.ts';
import { renderTemplate } from '../../packages/quoting/src/quotation/templates.ts';
import { countText } from '../../packages/kernel/src/arabic-count.ts';

const OUT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../docs/records');
// Things the customer must NEVER see. None of them is in the data below (the quotation data type has no field for them): the check proves the page has none of them.
const SECRETS = { cost: '4,321.09', markup: '12.5%', partner: 'Hidden Partner Lines' };

const base = (language: PdfLanguage): QuotePdfData => ({
  language,
  brand: {
    name: 'Sample Freight Co', nameAr: 'شركة العيّنة للشحن', color: '#0b5d66', contact: 'quotes@sample-freight.example · +000 0000 0000', logo: null,
    termsEn: 'SAMPLE TERMS. Rates are subject to space and equipment. Payment as agreed.', termsAr: 'شروط تجريبية. الأسعار حسب توفر المساحة والمعدات. الدفع حسب الاتفاق.',
  },
  reference: 'SAMPLE-0001', version: 1, date: '2026-12-03', validUntil: '2026-12-10', currency: 'USD', total: 5123.45,
  customer: 'Sample Customer',
  exclusions: [{ en: EXCLUSION_WORDS.destination.en, ar: EXCLUSION_WORDS.destination.ar }],
  legs: [{ mode: 'FCL', origin: 'Shanghai (CNSHA)', destination: 'Hamad Port (QAHMD)', equipment: '2 x 40HC', routing: 'direct' }],
  cargo: { goods: 'Ceramic tiles (sample)', weight: '24,000 kg', volume: '58 cbm', incoterm: 'FOB', readyDate: '2026-12-20', transitDays: 28 },
});

const norm = (s: string) => s.replace(/\s+/g, ' ');
const ARABIC = /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/g;

async function main() {
  if (!(await pdfEngineAvailable())) { console.error('No Chrome or Chromium could be started here, so no PDF can be made. See docs/END-CHECKLIST.md.'); process.exit(1); }
  fs.mkdirSync(OUT, { recursive: true });
  const problems: string[] = [];
  const files: string[] = [];
  try {
    for (const lang of ['en', 'ar', 'both'] as const) {
      const bytes = await renderQuotePdf(base(lang));
      const file = path.join(OUT, `sample-quotation-${lang}.pdf`);
      fs.writeFileSync(file, bytes);
      files.push(file);
      const text = norm(((await extractText({ filename: path.basename(file), mime: 'application/pdf', bytes })) as { text?: string }).text ?? '');
      const need = (ok: boolean, what: string) => { if (!ok) problems.push(`${lang}: ${what}`); };
      need(text.includes('5,123.45'), 'the sell price 5,123.45 is not on the page');
      need(/2026-12-10|10 Dec/.test(text), 'the validity date 2026-12-10 is not on the page');
      if (lang !== 'ar') {
        need(text.includes('Sample Freight Co') && text.includes('Sample Customer'), 'the company or the customer is missing');
        need(text.includes('Destination charges not included'), 'the English exclusion line is missing');
        need(text.includes('Direct'), 'the routing "Direct" is missing');
      }
      if (lang !== 'en') {
        // Chrome's PDF text layer scrambles Arabic (shaped glyphs, wrong letters), so a PDF read-back can only prove that Arabic letters are on the page; the exact Arabic lines are checked in the
        // page's HTML, which is what the PDF is printed from.
        const html = quoteHtml(base(lang));
        need((text.match(ARABIC) ?? []).length > 40, 'the page has too little Arabic text');
        need(html.includes(EXCLUSION_WORDS.destination.ar) && html.includes('مباشر'), 'the Arabic exclusion line or routing word is missing from the page');
      }
      if (lang === 'ar') need(!text.includes('Destination charges not included'), 'the English exclusion line is on the Arabic page');
      for (const [what, secret] of Object.entries(SECRETS)) need(!text.toLowerCase().includes(secret.toLowerCase()), `the ${what} (${secret}) is on the page`);
      need(!/\b(markup|margin|cost price)\b/i.test(text), 'a word about cost or markup is on the page');
    }
  } finally { await closePdfEngine(); }
  // The default quotation email in Arabic and English, with the validity in days (7 days here), so the number agreement is visible without a PDF.
  const mail = (l: 'ar' | 'en') => renderTemplate('quotation', l, { customer_name: 'Sample Trading Co', reference: 'SAMPLE-0001', route: 'Shanghai → Hamad Port', price: 'USD 5,123.45', valid_until: '10 Dec 2026', valid_days: countText(7, 'day', l), signature: 'Sample Freight Co', company_name: 'Sample Freight Co', exclusions: '' });
  const ar28 = [1, 2, 5, 11, 28].map((n) => `${n}: ${countText(n, 'day', 'ar')}`).join('\n');
  const emailFile = path.join(OUT, 'sample-quotation-email-ar.txt');
  fs.writeFileSync(emailFile, `${mail('ar').subject}\n\n${mail('ar').body}\n\n---\nEnglish:\n${mail('en').subject}\n\n${mail('en').body}\n\n---\nTransit time on the PDF is 28 days: "${countText(28, 'day', 'ar')}". The same noun at 1, 2, 5, 11, 28 days:\n${ar28}\n`);
  files.push(emailFile);
  if (problems.length) { console.error(`The sample PDFs failed their checks:\n- ${problems.join('\n- ')}`); process.exit(1); }
  console.log('Sample quotation PDFs (synthetic; checked: price, validity, exclusion line, routing; no cost, markup or partner):');
  for (const f of files) console.log(`  ${f}`);
}
await main();
