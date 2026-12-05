import { deflateSync } from 'node:zlib';

/**
 * Two tiny PDFs, generated here (no binary is committed), for the browser tests' fake mailbox: a TEXT PDF (one page, Helvetica text with a known sentence) and a SCANNED-style PDF (one page that is
 * only a picture: an image XObject of black "text lines" on white, no text at all). Both are valid enough for Chrome's viewer and pdf.js: a real cross-reference table with true byte offsets.
 */
export const TEXT_PDF_WORD = 'Zanzibar';
export const TEXT_PDF_LINE = `Booking confirmation ${TEXT_PDF_WORD} 4471`;

function assemble(objects: Array<string | Buffer>): Buffer {
  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  const offsets: number[] = [];
  let at = parts[0]!.length;
  objects.forEach((o, i) => {
    offsets.push(at);
    const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`, 'latin1'), Buffer.isBuffer(o) ? o : Buffer.from(o, 'latin1'), Buffer.from('\nendobj\n', 'latin1')]);
    parts.push(b); at += b.length;
  });
  const xref = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`, ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`)].join('');
  parts.push(Buffer.from(`${xref}trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${at}\n%%EOF\n`, 'latin1'));
  return Buffer.concat(parts);
}
const stream = (dict: string, data: Buffer): Buffer => Buffer.concat([Buffer.from(`<<${dict}/Length ${data.length}>>\nstream\n`, 'latin1'), data, Buffer.from('\nendstream', 'latin1')]);

/** A one-page A6-ish PDF with real text (a text layer): "Booking confirmation Zanzibar 4471", large, black on white. */
export function textPdf(): Buffer {
  const content = Buffer.from(`BT /F1 26 Tf 24 150 Td (${TEXT_PDF_LINE}) Tj 0 -34 Td /F1 16 Tf (Shipper: Gulf Trade) Tj ET`, 'latin1');
  return assemble([
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 420 220]/Resources<</Font<</F1 5 0 R>>>>/Contents 4 0 R>>',
    stream('', content),
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
  ]);
}

/** A one-page PDF that is ONLY a picture (a 'scan': dark bars like lines of print on a white page, drawn as an image, no text operators at all). */
export function scannedPdf(): Buffer {
  const w = 210, h = 110;
  const raw = Buffer.alloc(w * h, 255);   // DeviceGray, 8 bit
  for (let line = 0; line < 7; line++) {
    const y0 = 14 + line * 13;
    for (let y = y0; y < y0 + 6; y++) for (let x = 14; x < w - 14 - (line % 3) * 28; x++) if (((x * 7 + line * 3) % 11) > 2) raw[y * w + x] = 20;
  }
  const content = Buffer.from('q 420 0 0 220 0 0 cm /Im0 Do Q', 'latin1');
  return assemble([
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 420 220]/Resources<</XObject<</Im0 5 0 R>>>>/Contents 4 0 R>>',
    stream('', content),
    stream(`/Type/XObject/Subtype/Image/Width ${w}/Height ${h}/ColorSpace/DeviceGray/BitsPerComponent 8/Filter/FlateDecode`, deflateSync(raw)),
  ]);
}
