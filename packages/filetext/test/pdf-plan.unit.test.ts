// Round 5.1b (decision 70; the owner's ruling of 9 Dec 2026): each page of a text PDF goes as the rebuilt table text, as the plain text, or as an image, by a confidence rule; and the model's text of a
// PDF page is built only through this path.
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { extractText, planPdfPages, lowConfidence, planCounts } from '../src/index.ts';
import { ADDENDUM_HEAD, rebuiltAddendum } from '../src/pdf-tables.ts';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const sheet = (id: string) => new Uint8Array(fs.readFileSync(path.join(ROOT, 'fixtures/rate-sheets', `${id}.pdf`)));
const kinds = async (id: string) => (await planPdfPages(sheet(id), 20)).plan.map((p) => `${p.kind}:${p.reason}`);

describe('which way a page goes', () => {
  it('a clean table (merged origin names, group headers over equipment columns) is rebuilt', async () => {
    expect(await kinds('rs01')).toEqual(['rebuilt:table rebuilt with confidence']);
    const pl = await planPdfPages(sheet('rs01'), 20);
    const p = pl.plan[0]!;
    // option A: today's plain text first, byte for byte; then the head and the rebuilt lines; a figure carries only its own column header, the group once in the legend line
    expect(p.text.startsWith(pl.perPage[0]!.text)).toBe(true);
    expect(p.text).toContain(`\n\n${ADDENDUM_HEAD}\nColumns: Ocean freight (USD): 20GP, 40GP, 40HC.\n`);
    expect(p.text).toContain('Shanghai | Hamad Port | 20GP: 1,420 | 40GP: 2,300 | 40HC: 2,350 | Valid to: 31/12/2026');   // the merged name on every row it spans
    expect(p.text).toContain('Ningbo | Hamad Port | 20GP: 1,400* | 40GP: 2,260* | 40HC: 2,310*');
  });
  it('a table continued on a second page WITH its header repeated: both pages rebuilt; WITHOUT it: the second page is an image', async () => {
    expect(await kinds('rs03')).toEqual(['rebuilt:table rebuilt with confidence', 'rebuilt:table rebuilt with confidence']);
    // page 2 has no header of its own: it is an image, and ONE FORM PER PDF makes page 1 an image too
    expect((await kinds('rs04')).map((k) => k.split(':')[0])).toEqual(['image', 'image']);
    expect((await kinds('rs04'))[0]).toMatch(/one form per PDF/);
    expect((await kinds('rs04'))[1]).toMatch(/split across pages/);
  });
  it('a page with rotated text is an image', async () => {
    expect(await kinds('rs05')).toEqual(['image:rotated text']);
    expect(await kinds('rs09')).toEqual(['image:rotated text']);
  });
  it('a merged name that cannot be tied to its rows (a tie between the row above and the row below) is an image', async () => {
    expect(await kinds('rs07')).toEqual(['image:a merged name that cannot be tied to its rows']);
  });
  it('a page with no table keeps the plain text; a page with no text layer is an image (and, one form per PDF, so is every page of its PDF)', async () => {
    const d = await PDFDocument.create();
    const f = await d.embedFont(StandardFonts.Helvetica);
    d.addPage().drawText('Dear Marsa, please find our rates for December attached. Regards, the rates desk of the carrier.', { x: 20, y: 700, size: 10, font: f });
    const plan = await planPdfPages(new Uint8Array(await d.save()), 20);
    expect(plan.plan.map((p) => p.kind)).toEqual(['plain']);
    expect(plan.plan[0]!.text).toBe(plan.perPage[0]!.text);   // the plain text, byte for byte
    expect(planCounts(plan.plan)).toEqual({ rebuilt: 0, plain: 1, image: 0 });
    d.addPage();
    const two = await planPdfPages(new Uint8Array(await d.save()), 20);
    expect(two.plan.map((p) => p.kind)).toEqual(['image', 'image']);
    expect(two.plan[1]!.reason).toBe('no text layer');
  });
  it('the confidence rule: each failing fact gives its reason, and a clean page none', () => {
    const ok = { rows: 5, turned: false, headerless: 0, fromPrev: 0, ties: 0, unfilled: 0, dupHeaders: 0 };
    expect(lowConfidence(ok)).toBeNull();
    expect(lowConfidence({ ...ok, turned: true })).toBe('rotated text');
    expect(lowConfidence({ ...ok, fromPrev: 3 })).toMatch(/split across pages/);
    expect(lowConfidence({ ...ok, headerless: 1 })).toMatch(/column cannot be told/);
    expect(lowConfidence({ ...ok, ties: 1 })).toMatch(/merged name/);
    expect(lowConfidence({ ...ok, unfilled: 1 })).toMatch(/merged name/);
    expect(lowConfidence({ ...ok, dupHeaders: 1 })).toMatch(/one header/);
  });
});

describe('one form per PDF, and no header word in a figure\'s tag', () => {
  it('a PDF with a table page and a scanned page is all images; a plain page with a scanned page too', async () => {
    const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
    d.addPage().drawText('Dear Marsa, rates follow on the next page. Regards, the desk of the carrier here.', { x: 20, y: 700, size: 10, font: f });
    d.addPage();
    const plan = await planPdfPages(new Uint8Array(await d.save()), 20);
    expect(plan.plan.map((p) => p.kind)).toEqual(['image', 'image']);
    expect(plan.plan[0]!.reason).toMatch(/one form per PDF/);
    for (const id of ['rs01', 'rs02', 'rs03', 'rs04', 'rs05', 'rs06', 'rs07', 'rs08', 'rs09', 'rs10', 'rs11', 'rs12', 'rs13', 'rs14', 'rs15']) {
      const k = (await planPdfPages(sheet(id), 20)).plan.map((p) => p.kind);
      expect(k.includes('image') && k.some((x) => x !== 'image'), id).toBe(false);   // never text and image pages of one PDF
    }
  });
  it('a group header word ("Flat rack") never reaches a figure\'s tag: it is in the legend line only', async () => {
    const p = (await planPdfPages(sheet('rs13'), 20)).plan[0]!;
    const add = p.text.slice(p.text.indexOf(ADDENDUM_HEAD) + ADDENDUM_HEAD.length).split('\n').filter(Boolean);
    expect(add[0]).toBe('Columns: Open top: 20OT, 40OT. Flat rack: 20FR, 40FR.');
    const lines = add.slice(1);
    expect(lines.length).toBeGreaterThan(5);
    for (const l of lines) expect(l, l).not.toMatch(/flat|open top/i);
    expect(lines.some((l) => l.includes('| 40FR: 3,400 |'))).toBe(true);
  });
  it('a leaf header shared by two columns is tagged with its position; a group is written once', () => {
    const cell = (path: string[], v: string) => `${path.join('\u0001')}\u0003${v}`;
    const row = (name: string, a: string, b: string, c: string) => `\u0002${name} | ${cell(['Freight (USD)', 'Min'], a)} | ${cell(['Surcharge (USD)', 'Min'], b)} | ${cell(['Surcharge (USD)', 'Rate'], c)}`;
    const out = rebuiltAddendum(`title line\n${row('Doha', '85', '12', '3')}\n${row('Dubai', '75', '10', '2')}\nnote line`);
    expect(out.split('\n')).toEqual(['Columns: Freight (USD): Min #1. Surcharge (USD): Min #2, Rate.', 'Doha | Min #1: 85 | Min #2: 12 | Rate: 3', 'Dubai | Min #1: 75 | Min #2: 10 | Rate: 2']);
  });
});

describe('what extractText gives for a PDF', () => {
  it('the rebuilt table text, and the pages that go as images, named; a PDF with no table gives its plain text unchanged', async () => {
    const r = await extractText({ filename: 'rs04.pdf', mime: 'application/pdf', bytes: sheet('rs04') });
    expect(r.pageKinds).toEqual({ rebuilt: 0, plain: 0, image: 2 });
    expect(r.imagePages).toEqual([1, 2]);
    expect(r.text).toBe('');   // no page goes as text: one form per PDF
    const ok = await extractText({ filename: 'rs01.pdf', mime: 'application/pdf', bytes: sheet('rs01') });
    expect(ok.pageKinds).toEqual({ rebuilt: 1, plain: 0, image: 0 });
    expect(ok.imagePages).toBeUndefined();
    expect(ok.text).toContain(ADDENDUM_HEAD);
    const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
    d.addPage().drawText('Dear Marsa, rates for December follow in a separate mail. Regards, the carrier desk.', { x: 20, y: 700, size: 10, font: f });
    const plain = await extractText({ filename: 'p.pdf', mime: 'application/pdf', bytes: new Uint8Array(await d.save()) });
    expect(plain.imagePages).toBeUndefined();
    expect(plain.text).toBe('Dear Marsa, rates for December follow in a separate mail. Regards, the carrier desk.');
  });
});

describe('the model\'s text of a PDF page is built only through the plan', () => {
  it('no product source outside packages/filetext reads a PDF page\'s text on its own', () => {
    const own = new Set(['packages/filetext/src/pdf.ts', 'packages/filetext/src/pdf-pages.ts', 'packages/filetext/src/pdf-tables.ts', 'packages/filetext/src/pdf-plan.ts', 'packages/filetext/src/extract.ts', 'packages/filetext/src/index.ts']);
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
        if (e.name === 'node_modules' || e.name === 'test' || e.name === '.next' || e.name === 'dist') continue;
        const rel = `${dir}/${e.name}`;
        if (e.isDirectory()) walk(rel);
        else if (/\.(ts|tsx)$/.test(e.name) && !own.has(rel) && /\b(pdfPageTexts|pdfText|pdfPieces|tableText|pdfTableTexts)\s*\(/.test(fs.readFileSync(path.join(ROOT, rel), 'utf8'))) hits.push(rel);
      }
    };
    for (const d of ['packages', 'apps']) for (const p of fs.readdirSync(path.join(ROOT, d))) if (fs.existsSync(path.join(ROOT, d, p, 'src'))) walk(`${d}/${p}/src`);
    expect(hits).toEqual([]);
  });
});
