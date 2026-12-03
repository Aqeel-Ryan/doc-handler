import { describe, expect, it } from 'vitest';
import { csvRecords, mergeByCode, parseFunctions, parseIata, parseUnlocodeCsv } from '../src/unlocode-import.ts';

const CSV = [
  ',AD,,.ANDORRA,,,,,,,,',
  ',AD,ALV,Andorra la Vella,Andorra la Vella,,--34-6--,AI,0601,,4230N 00131E,',
  ',MY,PKG,Port Klang (Pelabuhan Klang),Port Klang (Pelabuhan Klang),10,123-5---,RL,9601,,0300N 10120E,"Port, main"',
  'X,AD,OLD,Gone,Gone,,--3-----,XX,0101,,,',
  ',QA,H1D,Bad code,Bad code,,1-------,AI,0101,,,',
  ',FR,ABC,Épernay,Epernay,,--3-----,RL,0301,,,',
  ',ZZ,NON,,,,1-------,AI,0101,,,',
  ',KR,INC,Incheon,Incheon,28,123-----,AF,0901,ICN,3727N 12637E,',
  ',US,XYZ,Oddville,Oddville,NY,12x-----,RL,0901,---,not coords,',
  'too,short',
].join('\n');

describe('the UN/LOCODE publication file', () => {
  it('reads quoted fields with commas in them', () => {
    expect(csvRecords('a,"b, c",d\n"x ""y""",,z\r\n')).toEqual([['a', 'b, c', 'd'], ['x "y"', '', 'z']]);
  });
  it('keeps real entries; skips country headers, removed entries, bad codes, nameless rows and short rows, and counts each', () => {
    const p = parseUnlocodeCsv(CSV);
    expect(p.rows.map((r) => r.code)).toEqual(['ADALV', 'MYPKG', 'FRABC', 'KRINC', 'USXYZ']);
    expect(p.skipped).toEqual({ header: 1, removed: 1, badCode: 1, noName: 1, short: 1 });
  });
  it('a bad row is reported with its record number and never stops the parse', () => {
    const p = parseUnlocodeCsv(CSV);
    expect(p.problems.map((x) => x.record)).toEqual(expect.arrayContaining([5, 7, 9, 10]));
    expect(p.problems.find((x) => x.code === 'QAH1D')?.reason).toMatch(/not a UN\/LOCODE/);
    expect(p.problemCount).toBe(p.problems.length);
  });
  it('a header line of the file itself is recognised and skipped', () => {
    const p = parseUnlocodeCsv('Ch,Country,Location,Name,NameWoDiacritics,SubDiv,Function,Status,Date,IATA,Coordinates,Remarks\n' + CSV.split('\n')[1]);
    expect(p.rows.map((r) => r.code)).toEqual(['ADALV']);
    expect(p.skipped.header).toBe(1);
  });
  it('keeps the name as written and the name without diacritics, subdivision, status and coordinates', () => {
    const r = parseUnlocodeCsv(CSV).rows;
    expect(r[2]).toMatchObject({ code: 'FRABC', name: 'Épernay', nameAscii: 'Epernay' });
    expect(r[1]).toMatchObject({ country: 'MY', subdivision: '10', functions: '123-5---', status: 'RL', coordinates: '0300N 10120E', iata: null });
  });
  it('IATA: three letters or digits are kept; "---" and junk are none', () => {
    expect(parseIata('icn')).toBe('ICN');
    expect(parseIata('---')).toBeNull();
    expect(parseIata('')).toBeNull();
    expect(parseIata('ABCD')).toBeNull();
    expect(parseUnlocodeCsv(CSV).rows.find((r) => r.code === 'KRINC')!.iata).toBe('ICN');
  });
  it('a malformed function string or coordinates are stored empty and reported, the row is still loaded', () => {
    const r = parseUnlocodeCsv(CSV);
    const x = r.rows.find((y) => y.code === 'USXYZ')!;
    expect(x).toMatchObject({ functions: null, coordinates: null, iata: null });
    expect(r.problems.filter((p) => p.code === 'USXYZ').map((p) => p.reason).join('|')).toMatch(/function string.*coordinates/);
  });
  it('function strings: position 4 is the airport, 3 road, B border crossing, 0 unknown', () => {
    expect(parseFunctions('1--45---')).toMatchObject({ sea: true, rail: false, road: false, air: true, postal: true });
    expect(parseFunctions('--3----B')).toMatchObject({ road: true, border: true, air: false });
    expect(parseFunctions('-------B')).toMatchObject({ border: true });
    expect(parseFunctions('0-------')).toMatchObject({ sea: false });
    for (const bad of ['', '1', '1--45--', '1--45----', '2-------', '--4-----', 'x-------', '-------A']) expect(parseFunctions(bad), bad).toBeNull();
  });
  it('a code listed twice (a name change) becomes one row: the changed entry is current, other fields are filled in, functions are united', () => {
    const p = parseUnlocodeCsv(['#,AX,MHQ,Maarianhamina (Mariehamn),Maarianhamina (Mariehamn),,1--4----,AI,2501,,6006N 01957E,', ',AX,MHQ,Mariehamn (Maarianhamina),Mariehamn (Maarianhamina),AL,1-3-----,AI,0101,MHQ,,'].join('\n'));
    expect(p.rows).toHaveLength(2);
    const m = mergeByCode(p.rows);
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ code: 'AXMHQ', name: 'Maarianhamina (Mariehamn)', subdivision: 'AL', iata: 'MHQ', functions: '1-34----', coordinates: '6006N 01957E' });
  });
});
