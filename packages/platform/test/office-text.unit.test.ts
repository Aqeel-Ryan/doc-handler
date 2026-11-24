import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { docxToText, unzipEntries, xlsxToText } from '../src/ocr/office-text.ts';

/** A small .zip (deflated entries) for the tests. */
function zip(entries: Array<[string, string]>): Uint8Array {
  const local: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of entries) {
    const data = Buffer.from(text, 'utf8'), packed = zlib.deflateRawSync(data), crc = zlib.crc32(data), nm = Buffer.from(name);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8); h.writeUInt32LE(crc, 14); h.writeUInt32LE(packed.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(nm.length, 26);
    local.push(h, nm, packed);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10); c.writeUInt32LE(crc, 16); c.writeUInt32LE(packed.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(offset, 42);
    central.push(c, nm);
    offset += 30 + nm.length + packed.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...local, cd, end]));
}
const cell = (t: string) => `<w:tc><w:p><w:r><w:t>${t}</w:t></w:r></w:p></w:tc>`;

describe('the text of Word and Excel attachments', () => {
  it('reads a Word quotation table row by row, so "label   value" lines read like a PDF', () => {
    const doc = `<w:document><w:body><w:p><w:r><w:t>RATE QUOTATION</w:t></w:r></w:p><w:tbl>
      <w:tr>${cell('Ocean freight')}${cell('USD 1,720 per 40&apos;HC')}</w:tr>
      <w:tr>${cell('Validity')}${cell('Valid until 20 December 2026 &amp; subject to space')}</w:tr></w:tbl></w:body></w:document>`;
    const text = docxToText(zip([['word/document.xml', doc]]));
    expect(text.split('\n')).toEqual(['RATE QUOTATION', "Ocean freight   USD 1,720 per 40'HC", 'Validity   Valid until 20 December 2026 & subject to space']);
  });
  it('reads an Excel rate sheet: shared strings, numbers and inline strings, one line per row', () => {
    const shared = '<sst><si><t>Carrier</t></si><si><t>ONE</t></si><si><t>Rate USD</t></si></sst>';
    const sheet = '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>2</v></c></row><row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2"><v>1720</v></c><c r="C2" t="inlineStr"><is><t>FCL</t></is></c></row></sheetData></worksheet>';
    expect(xlsxToText(zip([['xl/sharedStrings.xml', shared], ['xl/worksheets/sheet1.xml', sheet]]))).toBe('Carrier   Rate USD\nONE   1720   FCL');
  });
  it('gives nothing for a file that is not a zip, and never throws', () => {
    expect(docxToText(new Uint8Array([1, 2, 3, 4]))).toBe('');
    expect(xlsxToText(new Uint8Array(0))).toBe('');
  });
  it('skips an entry that claims to be larger than the limit', () => {
    const z = zip([['word/document.xml', 'x']]);
    const buf = Buffer.from(z);
    const cd = buf.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    buf.writeUInt32LE(50 * 1024 * 1024, cd + 24);
    expect(unzipEntries(new Uint8Array(buf), () => true).size).toBe(0);
  });
});
