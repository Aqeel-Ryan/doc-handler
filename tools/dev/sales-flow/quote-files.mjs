/* global Buffer */
// Makes the partner quotation files the Sales flow test sends: a PDF and a Word (.docx), laid out the way forwarders send them (a table of labelled lines).
// Everything in them is made up.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// pdfkit and jszip belong to a workspace package (module-consistency); borrow its copies instead of adding a dependency to the root.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const need = createRequire(path.join(root, 'packages', 'module-consistency', 'package.json'));
const PDFDocument = need('pdfkit');

/** A minimal .zip writer (deflated entries), enough for a .docx, so no archive library is needed. */
function zipFiles(entries) {
  const local = [], central = [];
  let offset = 0;
  for (const [name, text] of entries) {
    const data = Buffer.from(text, 'utf8'), packed = zlib.deflateRawSync(data), crc = zlib.crc32(data), nm = Buffer.from(name);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0, 6); h.writeUInt16LE(8, 8); h.writeUInt16LE(0, 10); h.writeUInt16LE(0x21, 12);
    h.writeUInt32LE(crc, 14); h.writeUInt32LE(packed.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(nm.length, 26); h.writeUInt16LE(0, 28);
    local.push(h, nm, packed);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0, 8); c.writeUInt16LE(8, 10); c.writeUInt16LE(0, 12); c.writeUInt16LE(0x21, 14);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(packed.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(offset, 42);
    central.push(c, nm);
    offset += 30 + nm.length + packed.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, cd, end]);
}

/** Rows are [label, value] pairs; a row with an empty value is a section heading. */
export function quoteRows(q) {
  return [
    ['Quotation', q.ref], ['Date', q.date], ['To', 'Sales team, Al Noor Building Materials W.L.L.'], ['', ''],
    ['Route', 'Ningbo (CNNGB) to Hamad Port (QAHMD)'], ['Service', q.service], ['Carrier', q.carrier], ['Equipment', "40' High Cube"],
    ['Transit time', `${q.days} days`], ['ETD Ningbo', q.etd], ['', ''],
    ['Ocean freight', `USD ${q.freight} per 40'HC`], ['Origin charges', q.origin], ['Destination charges', q.destination], ['', ''],
    ['Payment terms', q.terms], ['Validity', q.validity], ['Remarks', q.remarks],
  ];
}

export async function makePdf(file, q) {
  await new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 56 });
    const out = fs.createWriteStream(file);
    doc.pipe(out);
    doc.fontSize(20).text(q.company, { continued: false });
    doc.moveDown(0.2).fontSize(10).fillColor('#555').text(q.address).fillColor('#000');
    doc.moveDown(1).fontSize(16).text('RATE QUOTATION');
    doc.moveDown(0.6).fontSize(11);
    // A labelled table: label on the left, value on the same line to the right, long values wrapping inside their own column like a real quotation.
    for (const [k, v] of quoteRows(q)) {
      if (!k && !v) { doc.moveDown(0.4); continue; }
      const y = doc.y;
      doc.font('Helvetica-Bold').text(k, 56, y, { width: 150 });
      const labelEnd = doc.y;
      doc.font('Helvetica').text(v, 215, y, { width: 320 });
      doc.y = Math.max(labelEnd, doc.y) + 3;
      doc.x = 56;
    }
    doc.moveDown(1).fontSize(9).fillColor('#666').text('Rates are subject to space and equipment availability at the time of booking. Made-up quotation for a software test.');
    doc.end();
    out.on('finish', resolve); out.on('error', reject);
  });
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export async function makeDocx(file, q) {
  const p = (text, bold) => `<w:p><w:r>${bold ? '<w:rPr><w:b/></w:rPr>' : ''}<w:t xml:space="preserve">${esc(text)}</w:t></w:r></w:p>`;
  const row = (k, v) => `<w:tr><w:tc><w:tcPr><w:tcW w:w="2600" w:type="dxa"/></w:tcPr>${p(k, true)}</w:tc><w:tc><w:tcPr><w:tcW w:w="6400" w:type="dxa"/></w:tcPr>${p(v)}</w:tc></w:tr>`;
  const body = [p(q.company, true), p(q.address), p('RATE QUOTATION', true),
    `<w:tbl><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4"/><w:bottom w:val="single" w:sz="4"/><w:insideH w:val="single" w:sz="4"/></w:tblBorders></w:tblPr>${quoteRows(q).filter(([k, v]) => k || v).map(([k, v]) => row(k, v)).join('')}</w:tbl>`,
    p('Rates are subject to space and equipment availability at the time of booking. Made-up quotation for a software test.')].join('');
  fs.writeFileSync(file, zipFiles([
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'],
    ['word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`],
  ]));
}

/** The three partners' quotations: Gulfbridge by PDF, Jebel Crest by Word, Najd Meridian in the email itself. Jebel Crest is the cheapest. */
export const PARTNER_QUOTES = {
  gulfbridge: { company: 'Doha Gulfbridge Shipping W.L.L.', address: 'Al Sadd, Doha, Qatar', ref: 'GB-2611-0482', date: '24 November 2026', service: 'Via Jebel Ali transhipment, weekly', carrier: 'MSC', days: 24, etd: '14 December 2026', freight: '1,850', origin: 'THC CNY 560 per container; documents CNY 450 per B/L', destination: 'THC QAR 1,000 per container; DO fee QAR 450', terms: '30 days from invoice', validity: 'Valid until 31 December 2026', remarks: 'All-in freight, BAF included. Subject to space and equipment.' },
  jebelcrest: { company: 'Jebel Crest Freight FZE', address: 'JAFZA, Dubai, United Arab Emirates', ref: 'JC/Q/9917', date: '24 November 2026', service: 'Via Jebel Ali, weekly sailings', carrier: 'ONE (Ocean Network Express)', days: 27, etd: '17 December 2026', freight: '1,720', origin: 'THC USD 85 per container; B/L fee USD 45', destination: 'THC AED 1,200 per container; DO fee AED 350', terms: 'Prepaid', validity: 'Valid until 20 December 2026', remarks: 'BAF and peak season surcharge included. Space subject to confirmation.' },
};
