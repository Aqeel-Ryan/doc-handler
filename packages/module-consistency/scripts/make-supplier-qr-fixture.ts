// Makes the made-up supplier invoices that the emailed-invoice reading and the checks are tested on (Saudi clearing agent; every name, VAT number and account is invented). Deterministic.
//   SIN-201  the page photographed at an angle: an e-invoice QR to decode from the image, the seller's VAT number, bank details, a government (FASAH) fee line charged without VAT. All correct.
//   SIN-202  arithmetic and VAT per line wrong, the VAT total not the sum of the lines          SIN-203  a government fee carrying VAT, and two "per shipment" lines with different quantities
//   SIN-204  a QR that disagrees with the printed total and VAT number, and a malformed VAT number   SIN-205  bank details different from the ones confirmed   SIN-206  a cost the customer was already invoiced without
//   pnpm fixtures:supplier-qr      writes fixtures/supplier-invoice-qr/
import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';
import PDFDocument from 'pdfkit';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import sharp from 'sharp';
import { encodeZatcaQr } from '@marsa/kernel';

const out = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../fixtures/supplier-invoice-qr');
fs.mkdirSync(out, { recursive: true });


interface Inv {
  id: string; no: string; jobRef: string; vatNo: string; bank: { holder: string; bank: string; iban: string; swift: string };
  /** description, qty, unit price, amount (before VAT), vat percent, vat, charged per */
  lines: string[][]; vatTotal: string; subtotal: string; total: string; qr: { total: string; vat: string; vatNo?: string } | null; photo?: boolean; truth: Record<string, unknown>;
  /** a page that says only TAX INVOICE (and its Arabic), whoever issued it; who issued it and to whom; the buyer's VAT number as printed */
  title?: string; arabic?: boolean; seller?: string; billTo?: string; buyerVat?: string;
}
const SUPPLIER = 'GULF CLEARANCE SERVICES CO', VAT_OK = '300000000000003';
const BANK1 = { holder: SUPPLIER, bank: 'SAMPLE NATIONAL BANK', iban: 'SA0380000000608010167519', swift: 'SMPLSARI' };
const BANK2 = { holder: SUPPLIER, bank: 'SAMPLE NATIONAL BANK', iban: 'SA4420000001234567891234', swift: 'SMPLSARI' };
export const INVOICES: Inv[] = [
  { id: 'SIN-201', no: 'GCS-26-3318', jobRef: 'J-26-00201', vatNo: VAT_OK, bank: BANK1, vatTotal: '150.00', subtotal: '1,150.00', total: '1,300.00', qr: { total: '1300.00', vat: '150.00' }, photo: true,
    lines: [['Customs clearance service', '1', '800.00', '800.00', '15', '120.00', ''], ['Documentation and delivery order', '1', '200.00', '200.00', '15', '30.00', ''], ['FASAH fee (government)', '1', '150.00', '150.00', '0', '0.00', '']], truth: {} },
  { id: 'SIN-202', no: 'GCS-26-3319', jobRef: 'J-26-00202', vatNo: VAT_OK, bank: BANK1, vatTotal: '150.00', subtotal: '1,000.00', total: '1,140.00', qr: null,
    lines: [['Terminal handling', '2', '450.00', '1,000.00', '15', '140.00', '']], truth: {} },
  { id: 'SIN-203', no: 'GCS-26-3320', jobRef: 'J-26-00203', vatNo: VAT_OK, bank: BANK1, vatTotal: '150.00', subtotal: '1,000.00', total: '1,150.00', qr: null,
    lines: [['Documentation', '1', '100.00', '100.00', '15', '15.00', 'per shipment'], ['Customs clearance', '3', '200.00', '600.00', '15', '90.00', 'per shipment'], ['Port dues (government fee)', '1', '300.00', '300.00', '15', '45.00', '']], truth: {} },
  { id: 'SIN-204', no: 'GCS-26-3321', jobRef: 'J-26-00204', vatNo: '30000000000003', bank: BANK1, vatTotal: '150.00', subtotal: '1,150.00', total: '1,300.00', qr: { total: '1400.00', vat: '150.00', vatNo: VAT_OK },
    lines: [['Customs clearance service', '1', '800.00', '800.00', '15', '120.00', ''], ['Documentation and delivery order', '1', '200.00', '200.00', '15', '30.00', ''], ['FASAH fee (government)', '1', '150.00', '150.00', '0', '0.00', '']], truth: {} },
  { id: 'SIN-205', no: 'GCS-26-3322', jobRef: 'J-26-00205', vatNo: VAT_OK, bank: BANK2, vatTotal: '120.00', subtotal: '800.00', total: '920.00', qr: null,
    lines: [['Customs clearance service', '1', '800.00', '800.00', '15', '120.00', '']], truth: {} },
  { id: 'SIN-206', no: 'GCS-26-3323', jobRef: 'J-26-00206', vatNo: VAT_OK, bank: BANK1, vatTotal: '60.00', subtotal: '400.00', total: '460.00', qr: null,
    lines: [['Demurrage', '1', '400.00', '400.00', '15', '60.00', '']], truth: {} },
];
// Direction by VAT number: the same plain title on three pages. The company's own number in these tests is OWN_VAT.
export const OWN_VAT = '311111111111113';
const PLAIN = { title: 'TAX INVOICE', arabic: true };
export const DIRECTION_INVOICES: Inv[] = [
  { ...INVOICES[0]!, ...PLAIN, id: 'SIN-207', no: 'GCS-26-3330', jobRef: 'J-26-00207', qr: null, photo: false, buyerVat: OWN_VAT },
  { ...INVOICES[0]!, ...PLAIN, id: 'OWN-301', no: 'DF-26-0901', jobRef: 'J-26-00301', seller: 'DEMO FORWARDER CO', vatNo: OWN_VAT, billTo: 'ARGUS TRADING', buyerVat: '322222222222223', qr: null, photo: false,
    bank: { holder: 'DEMO FORWARDER CO', bank: 'SAMPLE NATIONAL BANK', iban: 'SA4420000001234567891234', swift: 'SMPLSARI' } },
  { ...INVOICES[0]!, ...PLAIN, id: 'SIN-208', no: 'GCS-26-3331', jobRef: 'J-26-00208', vatNo: '', qr: null, photo: false },
];
INVOICES.push(...DIRECTION_INVOICES);
const DATE = '22-Sep-2026', STAMP = '2026-09-22T09:30:00Z', CUSTOMER = 'DEMO FORWARDER CO', CURRENCY = 'SAR';

const W = 1240, H = 1754;
const arabicFont = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../module-workflow/assets/fonts/NotoNaskhArabic-Regular.ttf');
type Item = { text: string; x: number; y: number; size: number; bold?: boolean; grey?: boolean; ar?: boolean };
async function qrPng(i: Inv): Promise<Buffer | null> {
  if (!i.qr) return null;
  const payload = encodeZatcaQr({ seller: SUPPLIER, vatNo: i.qr.vatNo ?? i.vatNo, timestamp: STAMP, total: i.qr.total, vat: i.qr.vat });
  return QRCode.toBuffer(payload, { errorCorrectionLevel: 'M', margin: 2, width: 360, type: 'png' });
}
function items(i: Inv): Item[] {
  const out: Item[] = [];
  const t = (text: string, x: number, y: number, size = 26, bold = false, grey = false) => out.push({ text, x, y, size, bold, grey });
  t(i.title ?? 'CUSTOMS CLEARANCE TAX INVOICE', 60, 100, 40, true); if (i.arabic) out.push({ text: 'فاتورة ضريبية', x: 700, y: 100, size: 36, ar: true }); t(i.seller ?? SUPPLIER, 60, 150, 28, true); if (i.vatNo) t(`VAT No ${i.vatNo}`, 60, 190, 24);
  const rows: Array<[string, string]> = [['Invoice No', i.no], ['Date', DATE], ['Bill to', i.billTo ?? CUSTOMER], ...(i.buyerVat ? [['Customer VAT No', i.buyerVat] as [string, string]] : []), ['Your ref', i.jobRef], ['Currency', CURRENCY]];
  let y = 270; for (const [l, v] of rows) { t(l, 60, y, 22, false, true); t(v, 330, y); y += 50; }
  y += 30;
  const X = [60, 470, 560, 690, 830, 960, 1060];
  ['Description', 'Qty', 'Unit price', 'Amount', 'VAT %', 'VAT', 'Per'].forEach((h, k) => t(h, X[k]!, y, 20, false, true)); y += 46;
  for (const r of i.lines) { r.forEach((cell, k) => cell && t(cell, X[k]!, y, 24)); y += 50; }
  y += 20;
  t('Subtotal', 700, y, 24, false, true); t(i.subtotal, 860, y, 24); y += 46;
  t('VAT total', 700, y, 24, false, true); t(i.vatTotal, 860, y, 24); y += 50;
  t(`TOTAL ${CURRENCY}`, 700, y, 28, true); t(i.total, 900, y, 28, true); y += 90;
  t('Bank details', 60, y, 22, false, true); y += 44;
  t(`Account name  ${i.bank.holder}`, 60, y, 24); y += 42; t(`Bank  ${i.bank.bank}`, 60, y, 24); y += 42; t(`IBAN  ${i.bank.iban}`, 60, y, 24); y += 42; t(`SWIFT  ${i.bank.swift}`, 60, y, 24);
  t('Made-up document for software testing. Not a real invoice.', 60, H - 70, 18, false, true);
  return out;
}
async function page(i: Inv): Promise<Buffer> {
  const c = createCanvas(W, H), g = c.getContext('2d');
  g.fillStyle = '#fbfaf6'; g.fillRect(0, 0, W, H);
  g.strokeStyle = '#999'; g.lineWidth = 2; g.strokeRect(30, 30, W - 60, H - 60);
  for (const it of items(i)) { g.font = `${it.bold ? 'bold ' : ''}${it.size}px sans-serif`; g.fillStyle = it.grey ? '#555' : '#111'; g.fillText(it.text, it.x, it.y); }
  const q = await qrPng(i); if (q) g.drawImage(await loadImage(q), W - 60 - 360, H - 140 - 360);
  return c.toBuffer('image/png');
}
async function pdf(i: Inv): Promise<Buffer> {
  const q = await qrPng(i);
  return new Promise((resolve) => {
    const doc = new PDFDocument({ size: [W * 0.6, H * 0.6], margin: 0 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c)).on('end', () => resolve(Buffer.concat(chunks)));
    doc.registerFont('ar', arabicFont);
    for (const it of items(i)) doc.font(it.ar ? 'ar' : it.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(it.size * 0.6).fillColor(it.grey ? '#555555' : '#111111').text(it.text, it.x * 0.6, (it.y - it.size * 0.8) * 0.6, { lineBreak: false });
    if (q) doc.image(q, (W - 60 - 360) * 0.6, (H - 140 - 360) * 0.6, { width: 360 * 0.6 });
    doc.end();
  });
}

// A phone photo: the page seen at an angle (trapezoid), unevenly lit, slightly blurred and tilted (the same degradation as the parity corpus, seeded so the file never changes).
let seed = 20261129;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const gauss = () => (rnd() + rnd() + rnd() + rnd() - 2) * 1.73;
const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
async function photo(png: Buffer): Promise<Buffer> {
  const r = await sharp(png).grayscale().raw().toBuffer({ resolveWithObject: true });
  const d = r.data, w = r.info.width, h = r.info.height;
  const o = Buffer.alloc(w * h, 235);
  const top = 0.07;
  for (let y = 0; y < h; y++) {
    const tt = y / h, scale = 1 - top * 2 * (1 - tt), x0 = (w * (1 - scale)) / 2;
    for (let x = 0; x < w; x++) {
      const sx = (x - x0) / scale, sy = y + (x - w / 2) * 0.03;
      if (sx < 0 || sx >= w - 1 || sy < 0 || sy >= h - 1) continue;
      const ix = Math.floor(sx), iy = Math.floor(sy), fx = sx - ix, fy = sy - iy;
      const v = d[iy * w + ix]! * (1 - fx) * (1 - fy) + d[iy * w + ix + 1]! * fx * (1 - fy) + d[(iy + 1) * w + ix]! * (1 - fx) * fy + d[(iy + 1) * w + ix + 1]! * fx * fy;
      o[y * w + x] = clamp(v * (1 - 0.35 * ((x / w + y / h) / 2)) + gauss() * 6);
    }
  }
  return sharp(o, { raw: { width: w, height: h, channels: 1 } }).blur(1.1).rotate(-2.5, { background: '#e8e6e0' }).png().toBuffer();
}


const kindOf = (i: Inv) => (i.id.startsWith('OWN') ? 'own_invoice' : 'supplier_invoice');
for (const i of INVOICES) {
  if (i.photo) fs.writeFileSync(path.join(out, `${i.id}_supplier_invoice.scan-photo.png`), await photo(await page(i)));
  else fs.writeFileSync(path.join(out, `${i.id}_${kindOf(i)}.pdf`), await pdf(i));
}
const list = INVOICES.map((i) => `- \`${i.id}_${kindOf(i)}.${i.photo ? 'scan-photo.png' : 'pdf'}\` (${i.no}, our ref ${i.jobRef})`).join('\n');
fs.writeFileSync(path.join(out, 'README.md'), `---\ntype: reference\nstatus: current\nsummary: "Made-up supplier invoices of a Saudi clearing agent, one per supplier-invoice check: an angled phone photo with an e-invoice QR, a FASAH fee without VAT and bank details, and five PDFs that each carry one fault. Generated by pnpm fixtures:supplier-qr."\ntags: [marsa/test, marsa/accounts]\n---\n# Supplier invoices for the email checks (made up)\n\nEvery name, number and account is invented (the VAT number and the IBANs are test numbers); each page says so. Made by \`pnpm fixtures:supplier-qr\` (deterministic). Read by the test \`apps/api/test/supplier-invoice-email-checks.db.test.ts\` through the document pipeline with recorded model output and recorded OCR; the recordings were made on 29 Nov 2026 on these documents only, see [[docs/records/RECORDING-USAGE]].\n\n${list}\n\nSIN-201 is the page seen at an angle, unevenly lit and slightly blurred, with the Saudi e-invoice QR bottom right; its FASAH fee (150.00) carries no VAT. SIN-202: 2 x 450 printed as 1,000.00, VAT 140.00 on 1,000.00 at 15%, VAT total printed 150.00. SIN-203: a port due (a government fee) carrying 45.00 VAT, two lines charged per shipment with quantities 1 and 3. SIN-204: the QR holds a total of 1,400.00 against the printed 1,300.00 and the right VAT number, while the printed VAT number has 14 digits. SIN-205: another IBAN than SIN-201's. SIN-206: a demurrage cost of 400.00 + 60.00 VAT. Direction by VAT number (the company's own number in the tests is 311111111111113): SIN-207, titled only TAX INVOICE and its Arabic, from another company with VAT number 300000000000003, billed to the company: a supplier's invoice. OWN-301, the same plain title, issued by DEMO FORWARDER CO with the company's own number: our own invoice. SIN-208, the same plain title with no VAT number anywhere: direction unconfirmed.\n`);
console.log(`wrote ${INVOICES.length} invoices to ${out}`);
