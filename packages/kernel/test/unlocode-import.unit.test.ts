import { describe, expect, it } from 'vitest';
import { csvRecords, mergeNames, parseUnlocodeCsv } from '../src/unlocode-import.ts';

const CSV = [
  ',AD,,.ANDORRA,,,,,,,,',
  ',AD,ALV,Andorra la Vella,Andorra la Vella,,--34-6--,AI,0601,,4230N 00131E,',
  ',MY,PKG,Port Klang (Pelabuhan Klang),Port Klang (Pelabuhan Klang),10,1-------,AI,9601,,0300N 10120E,"Port, main"',
  'X,AD,OLD,Gone,Gone,,--3-----,XX,0101,,,',
  ',QA,H1D,Bad code,Bad code,,1-------,AI,0101,,,',
  ',FR,ABC,Épernay,Epernay,,--3-----,RL,0301,,,',
  ',ZZ,NON,,,,1-------,AI,0101,,,',
].join('\n');

describe('the UN/LOCODE publication file', () => {
  it('reads quoted fields with commas in them', () => {
    expect(csvRecords('a,"b, c",d\n"x ""y""",,z\r\n')).toEqual([['a', 'b, c', 'd'], ['x "y"', '', 'z']]);
  });
  it('keeps real entries, skips country headers, removed entries, codes the table cannot hold and nameless rows, and says how many of each', () => {
    const p = parseUnlocodeCsv(CSV);
    expect(p.rows.map((r) => r.code)).toEqual(['ADALV', 'MYPKG', 'FRABC']);
    expect(p.skipped).toEqual({ header: 1, removed: 1, badCode: 1, noName: 1 });
    expect(p.rows[1]).toMatchObject({ country: 'MY', names: ['PORT KLANG (PELABUHAN KLANG)'], functions: '1-------' });
  });
  it('names: the name without diacritics and the name as written, upper case, once each', () => {
    expect(parseUnlocodeCsv(CSV).rows[2]!.names).toEqual(['EPERNAY', 'ÉPERNAY']);
  });
  it('merging never removes a name and puts the names already held first (the seed\'s aliases stay on top)', () => {
    expect(mergeNames('JEBEL ALI|DUBAI JEBEL ALI', ['JEBEL ALI', 'JABAL ALI'])).toBe('JEBEL ALI|DUBAI JEBEL ALI|JABAL ALI');
    expect(mergeNames('HAMAD', ['hamad'])).toBe('HAMAD');
  });
});
