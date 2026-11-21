// Makes the synthetic corpus for the Phase 3 document types: CMR, air waybill, sea waybill, DG declaration, phytosanitary and health certificates, VGM.
// Every company, vessel and number is made up. Each document is written as a PDF with a text layer, and as four degraded scans: skewed, speckled, low
// resolution, and a phone photo (perspective, shadow, blur, tilt). ground-truth.json holds what each document says, by catalogue path.
//   pnpm fixtures:parity       (deterministic: the same files every run)
import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import { createCanvas } from '@napi-rs/canvas';
import sharp from 'sharp';
import { iso6346CheckDigit } from '@marsa/kernel';

const out = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../test-corpus-parity');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'documents'), { recursive: true });

const box = (owner: string, serial: string) => `${owner}${serial}${iso6346CheckDigit(`${owner}${serial}`)}`;
const C1 = box('MSKU', '123456'), C2 = box('TGHU', '345678');
const SHIPPER = 'NOVA GEAR TRADING CO LTD', CONSIGNEE = 'QATAR SAMPLE IMPORTS WLL';

type Row = [label: string, value: string];
interface Doc { id: string; type: string; title: string; rows: Row[]; table?: { head: string[]; rows: string[][]; xs?: number[] }; truth: Record<string, string | string[]> }

const DOCS: Doc[] = [
  { id: 'CMR-101', type: 'cmr', title: 'CMR CONSIGNMENT NOTE',
    rows: [['CMR No', 'CMR-SYN-101'], ['Date', '12-Sep-2026'], ['Sender', SHIPPER], ['Consignee', CONSIGNEE], ['Carrier', 'SAMPLE ROAD HAULAGE LLC'], ['Place of taking over', 'DAMMAM'], ['Place of delivery', 'DOHA'], ['Vehicle', 'TRK 4471 / TRL 9902'], ['Packages', '50 CARTONS'], ['Gross weight', '600 KGS'], ['Goods', 'AUTO PARTS']],
    truth: { 'refs.document_no': 'CMR-SYN-101', 'parties.shipper_name': SHIPPER, 'parties.consignee_name': CONSIGNEE, 'parties.carrier_name': 'SAMPLE ROAD HAULAGE LLC', 'cargo.package_count': '50', 'cargo.gross_weight_kg': '600', 'refs.vehicle_reg': 'TRK 4471' } },
  { id: 'AWB-102', type: 'air_waybill', title: 'AIR WAYBILL',
    rows: [['MAWB No', '157-12345675'], ['HAWB No', 'HAWB-SYN-77'], ['Shipper', SHIPPER], ['Consignee', CONSIGNEE], ['Airline', 'SAMPLE AIRLINES CARGO'], ['Airport of departure', 'ICN'], ['Airport of destination', 'DOH'], ['Flight', 'QR 8123 / 13-Sep-2026'], ['No of pieces', '50'], ['Gross weight', '600 KGS'], ['Chargeable weight', '720 KGS'], ['Handling', 'GEN, HEA'], ['Nature of goods', 'AUTO PARTS']],
    truth: { 'refs.mawb_no': '157-12345675', 'refs.hawb_no': 'HAWB-SYN-77', 'parties.shipper_name': SHIPPER, 'parties.consignee_name': CONSIGNEE, 'routing.airport_departure': 'ICN', 'routing.airport_destination': 'DOH', 'cargo.pieces': '50', 'cargo.gross_weight_kg': '600', 'cargo.chargeable_weight_kg': '720' } },
  { id: 'SWB-103', type: 'sea_waybill', title: 'SEA WAYBILL',
    rows: [['Waybill No', 'SWB-SYN-3001'], ['Shipper', SHIPPER], ['Consignee', CONSIGNEE], ['Vessel', 'MSC AURORA'], ['Voyage', 'FA441W'], ['Port of loading', 'BUSAN'], ['Port of discharge', 'HAMAD PORT'], ['Packages', '50 CARTONS'], ['Gross weight', '600 KGS'], ['Description', 'AUTO PARTS'], ['Issue date', '15-Sep-2026']],
    table: { head: ['Container', 'Seal', 'Type'], rows: [[C1, 'SL1001', '40HC'], [C2, 'SL1002', '40HC']] },
    truth: { 'refs.bl_no': 'SWB-SYN-3001', 'parties.shipper_name': SHIPPER, 'parties.consignee_name': CONSIGNEE, 'routing.vessel': 'MSC AURORA', 'routing.voyage': 'FA441W', 'routing.pol': 'BUSAN', 'routing.pod': 'HAMAD PORT', 'cargo.package_count': '50', 'cargo.gross_weight_kg': '600', 'cargo.containers.number': [C1, C2], 'cargo.containers.seal': ['SL1001', 'SL1002'] } },
  { id: 'DGD-104', type: 'dg_declaration', title: 'DANGEROUS GOODS DECLARATION',
    rows: [['Declaration No', 'DGD-SYN-104'], ['Booking No', 'BKG-SYN-77'], ['Shipper', SHIPPER], ['Vessel', 'MSC AURORA'], ['Voyage', 'FA441W'], ['Port of loading', 'BUSAN'], ['Port of discharge', 'HAMAD PORT'], ['Packages', '50 CARTONS'], ['Gross weight', '600 KGS'], ['Date', '14-Sep-2026']],
    table: { head: ['UN No', 'Proper shipping name', 'Class', 'PG', 'Flash point'], rows: [['UN1760', 'CORROSIVE LIQUID, N.O.S.', '8', 'II', ''], ['UN1993', 'FLAMMABLE LIQUID, N.O.S.', '3', 'III', '23 C c.c.']], xs: [60, 230, 760, 870, 990] },
    truth: { 'refs.document_no': 'DGD-SYN-104', 'parties.shipper_name': SHIPPER, 'cargo.package_count': '50', 'cargo.gross_weight_kg': '600', 'dg.items.un_number': ['UN1760', 'UN1993'], 'dg.items.class': ['8', '3'], 'dg.items.packing_group': ['II', 'III'] } },
  { id: 'PHY-105', type: 'phytosanitary_certificate', title: 'PHYTOSANITARY CERTIFICATE',
    rows: [['Certificate No', 'PHY-SYN-105'], ['Date', '10-Sep-2026'], ['Exporter', SHIPPER], ['Consignee', CONSIGNEE], ['Country of origin', 'REPUBLIC OF KOREA'], ['Description', 'WOODEN PALLETS'], ['Issuing authority', 'SAMPLE PLANT QUARANTINE SERVICE'], ['Valid until', '10-Oct-2026'], ['Treatment', 'HEAT TREATMENT 56 C 30 MIN'], ['Packages', '50 CARTONS'], ['Gross weight', '600 KGS']],
    truth: { 'refs.document_no': 'PHY-SYN-105', 'parties.shipper_name': SHIPPER, 'parties.consignee_name': CONSIGNEE, 'commercial.country_of_origin': 'REPUBLIC OF KOREA', 'cert.issuing_authority': 'SAMPLE PLANT QUARANTINE SERVICE', 'cert.valid_until': '10-Oct-2026' } },
  { id: 'HLT-106', type: 'health_certificate', title: 'HEALTH CERTIFICATE',
    rows: [['Certificate No', 'HLT-SYN-106'], ['Date', '10-Sep-2026'], ['Exporter', SHIPPER], ['Consignee', CONSIGNEE], ['Country of origin', 'REPUBLIC OF KOREA'], ['Description', 'FROZEN FISH FILLETS'], ['Issuing authority', 'SAMPLE VETERINARY SERVICE'], ['Valid until', '10-Oct-2026'], ['Packages', '50 CARTONS'], ['Gross weight', '600 KGS']],
    truth: { 'refs.document_no': 'HLT-SYN-106', 'parties.shipper_name': SHIPPER, 'parties.consignee_name': CONSIGNEE, 'commercial.country_of_origin': 'REPUBLIC OF KOREA', 'cert.issuing_authority': 'SAMPLE VETERINARY SERVICE' } },
  { id: 'VGM-107', type: 'vgm_declaration', title: 'VERIFIED GROSS MASS DECLARATION',
    rows: [['Booking No', 'BKG-SYN-77'], ['Shipper', SHIPPER], ['VGM', '4,620 KGS'], ['Tare', '3,900 KGS'], ['Method', 'METHOD 2'], ['Date', '14-Sep-2026']],
    table: { head: ['Container', 'Seal'], rows: [[C1, 'SL1001'], [C2, 'SL1002']] },
    truth: { 'refs.booking_no': 'BKG-SYN-77', 'parties.shipper_name': SHIPPER, 'cargo.vgm_kg': '4620', 'cargo.tare_kg': '3900', 'cargo.containers.number': [C1, C2], 'cargo.containers.seal': ['SL1001', 'SL1002'] } },
  // Supplier invoices (what a carrier, a terminal and a haulier bill us). The "Your ref" is a job reference the tests create; amounts are the agreed ones plus small, deliberate differences.
  { id: 'SIN-108', type: 'supplier_invoice', title: 'FREIGHT INVOICE',
    rows: [['Invoice No', 'GSL-INV-26-0412'], ['Date', '14-Sep-2026'], ['Issued by', 'GULF STAR SHIPPING LINE LLC'], ['Bill to', 'DEMO FORWARDER W.L.L'], ['Your ref', 'J-26-00777'], ['Booking No', 'BKG-SYN-77'], ['Vessel', 'MSC AURORA FA441W'], ['Currency', 'USD']],
    table: { head: ['Description', 'Qty', 'Amount'], rows: [['Ocean freight 40HC', '2', '3,600.00'], ['Bunker adjustment factor', '2', '420.00'], ['Documentation fee', '1', '60.00'], ['TOTAL USD', '', '4,080.00']], xs: [60, 760, 960] },
    truth: { 'parties.supplier_name': 'GULF STAR SHIPPING LINE LLC', 'refs.document_no': 'GSL-INV-26-0412', 'dates.issue_date': '14-Sep-2026', 'refs.job_reference': 'J-26-00777', 'refs.booking_no': 'BKG-SYN-77', 'charges.currency': 'USD', 'charges.total_amount': '4080.00',
      'invoice.lines.description': ['Ocean freight 40HC', 'Bunker adjustment factor', 'Documentation fee'], 'invoice.lines.amount': ['3600.00', '420.00', '60.00'] } },
  { id: 'SIN-109', type: 'supplier_invoice', title: 'TERMINAL INVOICE',
    rows: [['Invoice No', 'SPT-26-8891'], ['Date', '16-Sep-2026'], ['Issued by', 'SAMPLE PORT TERMINAL SERVICES WLL'], ['Bill to', 'DEMO FORWARDER W.L.L'], ['Your ref', 'J-26-00777'], ['B/L No', 'SWB-SYN-3001'], ['Container', C1], ['Currency', 'QAR']],
    table: { head: ['Description', 'Qty', 'Amount'], rows: [['Terminal handling charge 40HC', '2', '1,820.00'], ['Storage 3 days', '3', '600.00'], ['Customs duty paid on behalf of consignee', '1', '1,250.00'], ['TOTAL QAR', '', '3,670.00']], xs: [60, 760, 960] },
    truth: { 'parties.supplier_name': 'SAMPLE PORT TERMINAL SERVICES WLL', 'refs.document_no': 'SPT-26-8891', 'dates.issue_date': '16-Sep-2026', 'refs.job_reference': 'J-26-00777', 'refs.bl_no': 'SWB-SYN-3001', 'cargo.containers.number': [C1], 'charges.currency': 'QAR', 'charges.total_amount': '3670.00',
      'invoice.lines.description': ['Terminal handling charge 40HC', 'Storage 3 days', 'Customs duty paid on behalf of consignee'], 'invoice.lines.amount': ['1820.00', '600.00', '1250.00'] } },
  { id: 'SIN-110', type: 'supplier_invoice', title: 'HAULAGE INVOICE',
    rows: [['Invoice No', 'SRH-5521'], ['Date', '18-Sep-2026'], ['Issued by', 'SAMPLE ROAD HAULAGE LLC'], ['Bill to', 'DEMO FORWARDER W.L.L'], ['Your ref', 'J-26-00777'], ['Container', C1], ['Currency', 'QAR']],
    table: { head: ['Description', 'Qty', 'Amount'], rows: [['Trucking Hamad Port to Doha warehouse', '2', '1,400.00'], ['Waiting time 4 hours', '4', '300.00'], ['TOTAL QAR', '', '1,700.00']], xs: [60, 760, 960] },
    truth: { 'parties.supplier_name': 'SAMPLE ROAD HAULAGE LLC', 'refs.document_no': 'SRH-5521', 'dates.issue_date': '18-Sep-2026', 'refs.job_reference': 'J-26-00777', 'cargo.containers.number': [C1], 'charges.currency': 'QAR', 'charges.total_amount': '1700.00',
      'invoice.lines.description': ['Trucking Hamad Port to Doha warehouse', 'Waiting time 4 hours'], 'invoice.lines.amount': ['1400.00', '300.00'] } },
];

// ── layout, shared by the PDF and the picture so they say the same thing ──
const W = 1240, H = 1754;
function layout(d: Doc) {
  const items: Array<{ text: string; x: number; y: number; size: number; bold?: boolean; grey?: boolean }> = [];
  let y = 90;
  items.push({ text: d.title, x: 60, y, size: 38, bold: true }); y += 90;
  for (const [l, v] of d.rows) { items.push({ text: l, x: 60, y, size: 22, grey: true }); items.push({ text: v, x: 430, y, size: 26 }); y += 54; }
  if (d.table) {
    y += 30;
    const cols = d.table.head.length, cw = (W - 120) / cols;
    const X = (i: number) => d.table!.xs?.[i] ?? 60 + i * cw;
    d.table.head.forEach((h, i) => items.push({ text: h, x: X(i), y, size: 20, grey: true })); y += 44;
    for (const r of d.table.rows) { r.forEach((c, i) => items.push({ text: c, x: X(i), y, size: 25 })); y += 50; }
  }
  items.push({ text: 'Made-up document for software testing. Not a real shipment.', x: 60, y: H - 70, size: 18, grey: true });
  return items;
}
function pdf(d: Doc): Promise<Buffer> {
  return new Promise((resolve) => {
    const doc = new PDFDocument({ size: [W * 0.6, H * 0.6], margin: 0 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c)).on('end', () => resolve(Buffer.concat(chunks)));
    for (const it of layout(d)) doc.font(it.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(it.size * 0.6).fillColor(it.grey ? '#555555' : '#111111').text(it.text, it.x * 0.6, (it.y - it.size * 0.8) * 0.6, { lineBreak: false });
    doc.end();
  });
}
function picture(d: Doc): Buffer {
  const canvas = createCanvas(W, H);
  const g = canvas.getContext('2d');
  g.fillStyle = '#fbfaf6'; g.fillRect(0, 0, W, H);
  g.strokeStyle = '#999'; g.lineWidth = 2; g.strokeRect(30, 30, W - 60, H - 60);
  for (const it of layout(d)) { g.font = `${it.bold ? 'bold ' : ''}${it.size}px sans-serif`; g.fillStyle = it.grey ? '#555' : '#111'; g.fillText(it.text, it.x, it.y); }
  return canvas.toBuffer('image/png');
}

// ── degradations (seeded, so the files never change) ──
let seed = 20261120;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const gauss = () => (rnd() + rnd() + rnd() + rnd() - 2) * 1.73;
async function raw(png: Buffer) { const r = await sharp(png).grayscale().raw().toBuffer({ resolveWithObject: true }); return { d: Buffer.from(r.data), w: r.info.width, h: r.info.height }; }
const back = (d: Buffer, w: number, h: number) => sharp(d, { raw: { width: w, height: h, channels: 1 } }).png().toBuffer();
const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
const skew = (png: Buffer) => sharp(png).rotate(4, { background: '#f4f4f0' }).png().toBuffer();
async function speckle(png: Buffer) { const { d, w, h } = await raw(png); for (let i = 0; i < d.length; i++) d[i] = clamp(d[i]! + gauss() * 22); return back(d, w, h); }
const lowDpi = (png: Buffer) => sharp(png).resize({ width: 520 }).jpeg({ quality: 55 }).toBuffer().then((b) => sharp(b).png().toBuffer());
/** A phone photo: the page seen at an angle (trapezoid), unevenly lit, slightly blurred and tilted. */
async function photo(png: Buffer) {
  const { d, w, h } = await raw(png);
  const o = Buffer.alloc(w * h, 235);
  const top = 0.07; // the top edge is 14% narrower than the bottom
  for (let y = 0; y < h; y++) {
    const t = y / h, scale = 1 - top * 2 * (1 - t), x0 = (w * (1 - scale)) / 2;
    for (let x = 0; x < w; x++) {
      const sx = (x - x0) / scale, sy = y + (x - w / 2) * 0.03; // a slight twist in the vertical
      if (sx < 0 || sx >= w - 1 || sy < 0 || sy >= h - 1) continue;
      const ix = Math.floor(sx), iy = Math.floor(sy), fx = sx - ix, fy = sy - iy;
      const v = d[iy * w + ix]! * (1 - fx) * (1 - fy) + d[iy * w + ix + 1]! * fx * (1 - fy) + d[(iy + 1) * w + ix]! * (1 - fx) * fy + d[(iy + 1) * w + ix + 1]! * fx * fy;
      o[y * w + x] = clamp(v * (1 - 0.35 * ((x / w + y / h) / 2)) + gauss() * 6);
    }
  }
  return sharp(await back(o, w, h)).blur(1.1).rotate(-2.5, { background: '#e8e6e0' }).png().toBuffer();
}

const VARIANTS: Array<[string, (p: Buffer) => Promise<Buffer>]> = [['scan-skew', skew], ['scan-speckle', speckle], ['scan-lowdpi', lowDpi], ['scan-photo', photo]];
const truth: Array<{ file: string; doc_type: string; document: string; variant: string; scanned: boolean; fields: Record<string, string | string[]> }> = [];
for (const d of DOCS) {
  fs.writeFileSync(path.join(out, 'documents', `${d.id}_${d.type}.pdf`), await pdf(d));
  truth.push({ file: `${d.id}_${d.type}.pdf`, doc_type: d.type, document: d.id, variant: 'pdf', scanned: false, fields: d.truth });
  const base = picture(d);
  for (const [name, fn] of VARIANTS) {
    const file = `${d.id}_${d.type}.${name}.png`;
    fs.writeFileSync(path.join(out, 'documents', file), await fn(base));
    truth.push({ file, doc_type: d.type, document: d.id, variant: name, scanned: true, fields: d.truth });
  }
}
fs.writeFileSync(path.join(out, 'ground-truth.json'), `${JSON.stringify(truth, null, 1)}\n`);
fs.writeFileSync(path.join(out, 'README.md'), `---\ntype: reference\nstatus: current\nsummary: "Made-up documents of the seven Phase 3 types (CMR, air waybill, sea waybill, DG declaration, phytosanitary and health certificates, VGM): a PDF and four degraded scans each, with ground truth."\ntags: [marsa/fixtures]\n---\n# Parity corpus (synthetic)\n\nEvery company, vessel and number here is made up. ${DOCS.length} documents, each as a PDF with a text layer and four scans: skewed 4 degrees, speckled, low resolution (520 px wide, JPEG), and a phone photo (perspective, uneven light, blur, tilt). \`ground-truth.json\` lists what each says by catalogue path. Regenerate with \`pnpm fixtures:parity\` (same files every time). Read by the accuracy gate \`packages/module-consistency/test/parity.golden.test.ts\`.\n`);
console.log(`wrote ${truth.length} files to ${out}`);
