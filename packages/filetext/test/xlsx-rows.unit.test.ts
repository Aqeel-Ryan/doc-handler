import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { readXlsxRows } from '../src/index.ts';
import { buildXlsx } from './xlsx-build.ts';

describe('readXlsxRows', () => {
  it('reads shared strings, inline strings, numbers, booleans and dates, keeping numbers as typed', () => {
    const r = readXlsxRows(buildXlsx([{ name: 'Rates', rows: [['origin', 'rate', 'date', 'ok', 'note'], ['Shanghai', 1450, { date: '2026-03-01' }, true, { inline: 'a & b' }], ['Ningbo', 0.5, null, false, 'x']] }]));
    expect(r.error).toBeUndefined();
    expect(r.sheets).toHaveLength(1);
    expect(r.sheets[0]!.rows).toEqual([['origin', 'rate', 'date', 'ok', 'note'], ['Shanghai', '1450', '2026-03-01', 'TRUE', 'a & b'], ['Ningbo', '0.5', '', 'FALSE', 'x']]);
    expect(r.sheets[0]!.hidden).toBe(false);
    expect(r.sheets[0]!.truncated).toBe(false);
  });

  it('uses the cached value of a formula (text and number)', () => {
    const r = readXlsxRows(buildXlsx([{ name: 'S', rows: [[{ formula: 'A2*2', cached: 2900 }, { formula: 'CONCAT("a","b")', cached: 'ab' }]] }]));
    expect(r.sheets[0]!.rows).toEqual([['2900', 'ab']]);
  });

  it('cuts floating-point dust from a number', () => {
    const r = readXlsxRows(buildXlsx([{ name: 'S', rows: [[{ formula: '0.1+0.2', cached: 0.30000000000000004 }]] }]));
    expect(r.sheets[0]!.rows[0]![0]).toBe('0.3');
  });

  it('repeats a merged value into every cell of the range and reports the merges', () => {
    const r = readXlsxRows(buildXlsx([{ name: 'S', rows: [['origin', 'dest'], ['Shanghai', 'Doha'], [null, 'Dammam'], [null, 'Jeddah']], merges: ['A2:A4'] }]));
    expect(r.sheets[0]!.rows.map((x) => x[0])).toEqual(['origin', 'Shanghai', 'Shanghai', 'Shanghai']);
    expect(r.sheets[0]!.mergedCells).toEqual(['A2:A4']);
  });

  it('lists hidden sheets as hidden and reads several sheets in order, with row numbers as indexes', () => {
    const r = readXlsxRows(buildXlsx([{ name: 'One', rows: [['a']] }, { name: 'Secret', hidden: true, rows: [[], [], ['deep']] }, { name: 'Three', rows: [['c']] }]));
    expect(r.sheets.map((s) => [s.name, s.hidden])).toEqual([['One', false], ['Secret', true], ['Three', false]]);
    expect(r.sheets[1]!.rows[2]).toEqual(['deep']);
    expect(r.sheets[1]!.rows).toHaveLength(3);
  });

  it('caps rows and columns and says so', () => {
    const rows = Array.from({ length: 5003 }, (_, i) => [`r${i + 1}`]);
    const wide = [Array.from({ length: 70 }, (_, i) => `c${i}`)];
    const r = readXlsxRows(buildXlsx([{ name: 'Tall', rows }, { name: 'Wide', rows: wide }]));
    expect(r.sheets[0]!.rows).toHaveLength(5000);
    expect(r.sheets[0]!.truncated).toBe(true);
    expect(r.sheets[1]!.rows[0]).toHaveLength(60);
    expect(r.sheets[1]!.truncated).toBe(true);
  });

  it('reads at most 20 sheets', () => {
    const r = readXlsxRows(buildXlsx(Array.from({ length: 22 }, (_, i) => ({ name: `S${i}`, rows: [['x']] }))));
    expect(r.sheets).toHaveLength(20);
    expect(r.sheetsTruncated).toBe(true);
  });

  it('refuses a zip with 2001 entries before inflating anything', () => {
    const files: Record<string, Uint8Array> = {};
    for (let i = 0; i < 2001; i++) files[`f${i}.txt`] = strToU8('x');
    const r = readXlsxRows(zipSync(files));
    expect(r.sheets).toEqual([]);
    expect(r.error).toMatch(/too many parts/);
  });

  it('never throws: corrupt bytes, empty, a text file, an old binary .xls', () => {
    expect(readXlsxRows(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24])).error).toMatch(/not an Excel/);
    expect(readXlsxRows(new Uint8Array(0)).error).toMatch(/empty/);
    expect(readXlsxRows(strToU8('a,b\n1,2')).error).toBeTruthy();
    const ole = new Uint8Array(64); ole.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    expect(readXlsxRows(ole).error).toBe('Save the file as .xlsx or CSV');
    const good = buildXlsx([{ name: 'S', rows: [['a', 'b']] }]);
    expect(() => readXlsxRows(good.subarray(0, good.length - 30))).not.toThrow();
    expect(readXlsxRows(zipSync({ 'xl/workbook.xml': strToU8('<workbook><sheets/></workbook>') })).error).toMatch(/no sheets/);
  });
});
