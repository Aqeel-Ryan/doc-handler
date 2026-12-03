import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { extractText, fileNameWords } from '../src/index.ts';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const enc = (s: string) => new TextEncoder().encode(s);

const docx = (body: string) => zipSync({ 'word/document.xml': strToU8(`<w:document><w:body>${body}</w:body></w:document>`) });
const xlsx = () => zipSync({
  'xl/sharedStrings.xml': strToU8('<sst><si><t>Rate</t></si><si><t>Jebel Ali &amp; Co</t></si></sst>'),
  'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>1250</v></c></row><row r="2"><c r="A2" t="s"><v>1</v></c></row></sheetData></worksheet>'),
});

async function pdf(text: string | null, pages = 1): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const p = d.addPage([300, 300]);
    if (text) p.drawText(text, { x: 20, y: 150, size: 12, font });
  }
  return d.save();
}

describe('extractText', () => {
  it('reads a PDF text layer', async () => {
    const r = await extractText({ filename: 'q.pdf', mime: 'application/pdf', bytes: await pdf('Ocean freight rate USD 1250 per container to Jebel Ali') });
    expect(r.kind).toBe('pdf');
    expect(r.text).toContain('Ocean freight rate');
    expect(r).toMatchObject({ pages: 1, textLayer: true, scanned: false, truncated: false });
  });

  it('flags a blank-page PDF as scanned', async () => {
    const r = await extractText({ filename: 'scan.pdf', mime: 'application/pdf', bytes: await pdf(null, 2) });
    expect(r).toMatchObject({ kind: 'pdf', pages: 2, textLayer: false, scanned: true, text: '' });
  });

  it('caps pages and sets truncated', async () => {
    const r = await extractText({ filename: 'big.pdf', mime: 'application/pdf', bytes: await pdf('hello world this is a page of text', 205) });
    expect(r.pages).toBe(205);
    expect(r.truncated).toBe(true);
  }, 30_000);

  it('reads docx paragraphs and table rows', async () => {
    const r = await extractText({ filename: 'a.docx', mime: DOCX, bytes: docx('<w:p><w:r><w:t>Quotation</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>FCL</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>900</w:t></w:r></w:p></w:tc></w:tr></w:tbl>') });
    expect(r.kind).toBe('word');
    expect(r.text).toBe('Quotation\nFCL   900');
    expect(r.textLayer).toBe(true);
  });

  it('reads xlsx cells', async () => {
    const r = await extractText({ filename: 'a.xlsx', mime: XLSX, bytes: xlsx() });
    expect(r.kind).toBe('excel');
    expect(r.text).toBe('Rate   1250\nJebel Ali & Co');
  });

  it('reads csv, txt and eml', async () => {
    expect((await extractText({ filename: 'a.csv', mime: 'text/csv', bytes: enc('a,b\n1,2') })).kind).toBe('excel');
    expect((await extractText({ filename: 'a.csv', mime: 'text/csv', bytes: enc('a,b\n1,2') })).text).toBe('a,b\n1,2');
    expect((await extractText({ filename: 'm.eml', mime: 'message/rfc822', bytes: enc('Subject: hi\n\nbody') })).text).toContain('Subject: hi');
    expect((await extractText({ filename: 'n.txt', mime: '', bytes: enc('﻿plain') })).text).toBe('plain');
  });

  it('marks .doc and .xls and unknown types unsupported with a reason', async () => {
    for (const [filename, mime] of [['a.doc', 'application/msword'], ['a.xls', 'application/vnd.ms-excel'], ['a.png', 'image/png']] as const) {
      const r = await extractText({ filename, mime, bytes: enc('x'.repeat(50)) });
      expect(r.kind).toBe('unsupported');
      expect(r.error).toBeTruthy();
      expect(r.text).toBe('');
    }
  });

  it('truncates output at 200,000 characters', async () => {
    const r = await extractText({ filename: 'a.txt', mime: 'text/plain', bytes: enc('x'.repeat(300_000)) });
    expect(r.text.length).toBe(200_000);
    expect(r.truncated).toBe(true);
  });

  it('refuses oversize input', async () => {
    const r = await extractText({ filename: 'a.txt', mime: 'text/plain', bytes: new Uint8Array(20 * 1024 * 1024 + 1) });
    expect(r.error).toMatch(/larger/);
    expect(r.text).toBe('');
  });

  it('refuses a zip with too many entries', async () => {
    const files: Record<string, Uint8Array> = {};
    for (let i = 0; i < 2001; i++) files[`f${i}.txt`] = new Uint8Array(1);
    const r = await extractText({ filename: 'a.docx', mime: DOCX, bytes: zipSync(files) });
    expect(r.error).toMatch(/too many entries/);
    expect(r.text).toBe('');
  });

  it('refuses a zip declaring over 100 MB uncompressed', async () => {
    const big = new Uint8Array(30 * 1024 * 1024);
    const r = await extractText({ filename: 'a.xlsx', mime: XLSX, bytes: zipSync({ a: big, b: big, c: big, d: big }) });
    expect(r.error).toMatch(/100 MB/);
    expect(r.text).toBe('');
  });

  it('never throws on corrupt or empty bytes', async () => {
    const junk = enc('this is not a real file at all, just junk bytes');
    for (const [filename, mime] of [['a.pdf', 'application/pdf'], ['a.docx', DOCX], ['a.xlsx', XLSX]] as const) {
      const r = await extractText({ filename, mime, bytes: junk });
      expect(r.text).toBe('');
      expect(r.error).toBeTruthy();
    }
    const e = await extractText({ filename: 'a.pdf', mime: 'application/pdf', bytes: new Uint8Array(0) });
    expect(e.error).toMatch(/empty/);
  });
});

describe('fileNameWords', () => {
  it('splits a filename without its extension', () => {
    expect(fileNameWords('Bill_of-Lading (final).v2.PDF')).toEqual(['bill', 'of', 'lading', 'final', 'v2']);
    expect(fileNameWords('/tmp/PackingList.xlsx')).toEqual(['packing', 'list']);
    expect(fileNameWords('')).toEqual([]);
  });
});
