import { describe, expect, it } from 'vitest';
import { PortResolver } from '@spot/kernel';
import { parseSheetCsv, parseSheetGrid, readWorkbook } from '../src/index.ts';
import { buildXlsx, type Val } from '../../filetext/test/xlsx-build.ts';

const resolver = new PortResolver([
  { code: 'CNSGH', country: 'CN', name: 'Shanghai', functions: '1-------' }, { code: 'QAHMD', country: 'QA', name: 'BGN/PCGN1956 - HAMAD', functions: '1-------' },
  { code: 'SADMM', country: 'SA', name: 'Dammam', functions: '1-3-----' },
]);
const o = { mode: 'FCL' as const, currency: 'USD', resolver };
const HEAD = ['type', 'origin', 'destination', 'equipment', 'basis', 'rate', 'label'];
const DATA: Val[][] = [
  ['rate', 'CNSGH', 'QAHMD', '40HC', 'per container', 2400, 'Ocean freight'],
  ['rate', 'Atlantis', 'QAHMD', '40HC', 'per container', 2400, 'Ocean freight'],
  ['rate', 'CNSGH', 'SADMM', '20GP', 'per container', 1500, 'Ocean freight'],
];
const csvOf = (rows: Val[][]) => rows.map((r) => r.join(',')).join('\n');
const read = (rows: Val[][], opts: { merges?: string[]; sheet?: string } = {}) => {
  const w = readWorkbook(buildXlsx([{ name: 'Rates', rows, merges: opts.merges }]), opts.sheet);
  if (!('grid' in w)) throw new Error(JSON.stringify(w));
  return w;
};

describe('a workbook reads like the same data as CSV', () => {
  it('same lines, same problems, same row numbers', () => {
    const fromCsv = parseSheetCsv(csvOf([HEAD, ...DATA]), o);
    const fromXlsx = parseSheetGrid(read([HEAD, ...DATA]).grid, o);
    expect(fromXlsx.lines).toEqual(fromCsv.lines);
    expect(fromXlsx.problems.map((p) => [p.line, p.code])).toEqual(fromCsv.problems.map((p) => [p.line, p.code]));
    expect(fromXlsx.problems.map((p) => p.line)).toEqual([3]);
  });
  it('a header below a title block: rows above are skipped, problems carry the Excel row', () => {
    const w = read([['Acme Freight rates'], ['Valid Q4'], [], HEAD, ...DATA]);
    expect(w.headerRow).toBe(4);
    expect(w.notes).toEqual([{ code: 'rows_above_header', params: { count: 2, row: 4 } }]);
    const p = parseSheetGrid(w.grid, o);
    expect(p.lines.map((l) => l.lineNo)).toEqual([5, 7]);
    expect(p.problems.map((x) => [x.line, x.code])).toEqual([[6, 'origin_unknown']]);
  });
  it('Arabic headers are found', () => {
    const w = read([['قائمة الأسعار'], ['المنشأ', 'الوجهة', 'الحاوية', 'الأساس', 'السعر', 'البند'], ['CNSGH', 'QAHMD', '40HC', 'لكل حاوية', 2400, 'شحن']]);
    expect(w.headerRow).toBe(2);
    expect(parseSheetGrid(w.grid, o)).toMatchObject({ problems: [], lines: [{ lineNo: 3 }] });
  });
  it('a merged origin is filled into each row and reported', () => {
    const rows: Val[][] = [HEAD, ['rate', 'CNSGH', 'QAHMD', '40HC', 'per container', 2400, 'O'], ['rate', null, 'SADMM', '40HC', 'per container', 2500, 'O'], ['rate', null, 'QAHMD', '20GP', 'per container', 1500, 'O']];
    const w = read(rows, { merges: ['B2:B4'] });
    expect(w.mergedCells).toEqual(['B2:B4']);
    expect(parseSheetGrid(w.grid, o)).toMatchObject({ problems: [], lines: [{}, {}, {}] });
  });
  it('several visible sheets need a pick; one visible sheet does not; a named sheet is read', () => {
    const bytes = buildXlsx([{ name: 'A', rows: [HEAD, DATA[0]!] }, { name: 'B', rows: [['x']] }, { name: 'H', hidden: true, rows: [['y']] }]);
    const w = readWorkbook(bytes);
    expect(w).toMatchObject({ needsSheet: true, sheets: [{ name: 'A', rows: 2 }, { name: 'B', rows: 1, firstRow: ['x'] }] });
    expect(readWorkbook(bytes, 'A')).toMatchObject({ sheet: 'A' });
    expect(readWorkbook(bytes, 'Nope')).toMatchObject({ error: expect.stringContaining('no sheet') });
    expect(readWorkbook(buildXlsx([{ name: 'A', rows: [HEAD] }, { name: 'E', rows: [] }]))).toMatchObject({ sheet: 'A' });
  });
  it('an .xls or junk is an error, never a throw', () => {
    expect(readWorkbook(new Uint8Array([1, 2, 3]))).toHaveProperty('error');
  });
});
