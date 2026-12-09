// Makes the synthetic sample files of the guide tester's file box (tools/dev/guide-tester-files/): `pnpm exec tsx tools/dev/guide-files-make.ts`. Every name and figure is invented.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const dir = path.resolve(import.meta.dirname, 'guide-tester-files');
fs.mkdirSync(dir, { recursive: true });
const css = 'body{font-family:Helvetica,Arial,sans-serif;margin:40px;color:#222} table{border-collapse:collapse;margin-top:14px} td,th{border:1px solid #888;padding:6px 12px;text-align:left} h1{font-size:22px} .small{color:#555;font-size:12px}';
const quote = `<html><style>${css} body{background:#eeeae0;transform:rotate(-1.2deg)}</style><body><h1>SEAWAY LINES - RATE QUOTATION</h1><p>Rates desk: Wei Rates, rates@seaway-lines.test</p>
<p>Port to port, direct service</p><table><tr><th>Description</th><th>Rate</th></tr><tr><td>Ocean freight Shanghai - Hamad 40HC</td><td>USD 1,150 per container</td></tr></table><p>Transit time 24 days</p><p>Valid until 31 December 2099</p><p>Port to port</p>
<p class="small">Origin charges and destination charges are not included. Subject to space and equipment.</p></body></html>`;
const enquiry = `<html><style>${css} body{background:#f2f2f2;transform:rotate(0.8deg)}</style><body><h1>ENQUIRY - AL NOOR TRADING</h1><p>Please quote: 1 x 40HC, Shanghai to Hamad, ceramic tiles, 18 tons, FOB. Ready 20 December.</p><p>Contact: Ahmed Saleh, ahmed@alnoor-trading.test</p></body></html>`;
const sheet = `<html><style>${css}</style><body><h1>PARTNER RATE SHEET - CHINA TO QATAR</h1><p class="small">Valid until 31 December 2099. Prices in USD.</p><table><tr><th>Partner</th><th>Mode</th><th>Route</th><th>Rate</th><th>Transit</th></tr>
<tr><td>Seaway Lines</td><td>FCL</td><td>Shanghai to Hamad</td><td>USD 1,200 per 40HC</td><td>26 days</td></tr><tr><td>Consol Express</td><td>LCL</td><td>Shanghai to Hamad</td><td>USD 55 per cbm, minimum 1 cbm</td><td>32 days</td></tr>
<tr><td>Skyline Air Cargo</td><td>Air</td><td>Shanghai to Doha</td><td>USD 4.20 per kg, minimum 100 kg</td><td>3 days</td></tr></table></body></html>`;
const packing = `<html><style>${css}</style><body><h1>PACKING LIST</h1><p>Shipper: Foshan Example Ceramics Co. Consignee: Al Noor Trading, Doha.</p><table><tr><th>Goods</th><th>Pieces</th><th>Gross weight</th><th>Volume</th></tr><tr><td>Ceramic tiles 60x60</td><td>900 cartons</td><td>18,000 kg</td><td>26 cbm</td></tr></table></body></html>`;
const b = await chromium.launch({ channel: 'chrome', headless: true });
const p = await b.newPage({ viewport: { width: 820, height: 520 } });
for (const [name, html] of [['scanned-partner-quote.jpg', quote], ['customer-enquiry-scan.jpg', enquiry]] as const) {
  await p.setContent(html); await p.screenshot({ path: path.join(dir, name), type: 'jpeg', quality: 70 });
}
for (const [name, html] of [['partner-rate-sheet.pdf', sheet], ['packing-list.pdf', packing]] as const) {
  await p.setContent(html); await p.pdf({ path: path.join(dir, name), format: 'A4' });
}
await b.close();
console.log(fs.readdirSync(dir).join('\n'));
