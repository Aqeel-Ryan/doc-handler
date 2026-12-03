import { describe, expect, it } from 'vitest';
import { PortIndex, PortResolver, type PortRow } from '../src/ports/index.ts';
import { parseUnlocodeCsv } from '../../db/src/unlocode-import.ts';
import { readUnlocodeSeedText } from '../src/reference-data/index.ts';

/** Rows below are real UN/LOCODE rows (release 2025-1) unless a made-up country (XX, YY) says otherwise. */
const U = (code: string, name: string, functions: string, iata: string | null = null): PortRow => ({ code, country: code.slice(0, 2), name, nameAscii: name, functions, iata, source: 'unlocode' });
const UNECE: PortRow[] = [
  U('MYKLA', 'Klang', '-23-----'), U('MYPKG', 'Port Klang (Pelabuhan Klang)', '123-5---'), U('MYXPQ', 'Port Klang (Ferry Port)', '1-------'),
  U('AEPRA', 'Port Rashid', '1-------'), U('AEMRP', 'Mina Rashid Port', '1-------'), U('AEMZD', 'Mina Zayed/Abu Dhabi', '1-------'),
  U('EGPSD', 'Port Said', '1--4----'), U('EGPSE', 'Port Said East', '123--6--'), U('EGPSW', 'Port Said West', '--3-----'),
  U('QAHMD', 'BGN/PCGN1956 - HAMAD', '1-------'), U('QADOH', 'Doha', '1--45---'), U('QAABS', 'Abu Samra', '--3-----'),
  U('ARPMY', 'Puerto Madryn', '1--4----'), U('ARPUR', 'Puerto Rico', '--3-----'), U('BOPUR', 'Puerto Rico', '1-34----'), U('COPCC', 'Puerto Rico', '--34----'),
  U('DEHAM', 'Hamburg', '12345---'), U('USHAM', 'Hamburg', '--3-----'),
  U('CNSGH', 'Shanghai', '12345---'), U('CNSHA', 'Shanghai Hongqiao International Apt', '---4----'), U('CNPVG', 'Shanghai Pudong International Apt', '---4----'),
  U('KRICN', 'Incheon Intl Apt/Seoul', '---4----'), U('KRINC', 'Incheon', '123-----', 'ICN'),
  U('INBOM', 'Mumbai (ex Bombay)', '123456--'), U('INCSI', 'Chattrapati Shivaji International Apt', '-234----', 'BOM'),
  U('AEDXB', 'Dubai', '1-345---'), U('AEDWC', 'Dubai World Central Apt', '--34----'), U('SARUH', 'Riyadh', '---45---'),
  U('USAWN', 'Allentown', '--3-----', 'ABE'), U('USBEX', 'Bethlehem', '1-34----', 'ABE'),
  U('CAIRO', 'Some Hamlet', '--3-----'), U('EGCAI', 'Cairo', '1--45---'), // made-up code CAIRO: a word that is also a code
  U('XXAAA', 'Twintown', '1-------'), U('YYAAA', 'Twintown', '1-------'),
];
const code = (r: PortResolver, text: string, ...rest: [string?, ('sea' | 'air' | 'road')?]) => { const x = r.resolve(text, rest[0] ?? null, rest[1]); return x.status === 'known' ? x.code : x.status; };
const plain = new PortResolver(UNECE);

describe('a place is never guessed', () => {
  it('an unknown name is uncertain, with suggestions of similar names, never a match', () => {
    const x = plain.resolve('Rotterdamn');
    expect(x).toMatchObject({ status: 'uncertain', reason: 'unknown' });
    const y = plain.resolve('Hamburgg');
    expect(y).toMatchObject({ status: 'uncertain' });
    expect((y as { suggestions: Array<{ code: string }> }).suggestions.map((s) => s.code)).toContain('DEHAM');
  });
  it('two places of one name are uncertain and both are offered', () => {
    const x = plain.resolve('Twintown');
    expect(x).toMatchObject({ status: 'uncertain', reason: 'ambiguous' });
    expect((x as { suggestions: Array<{ code: string }> }).suggestions.map((s) => s.code).sort()).toEqual(['XXAAA', 'YYAAA']);
    expect(code(plain, 'Twintown', 'YY')).toBe('YYAAA');
    expect(code(plain, 'Twintown, YY')).toBe('YYAAA');
  });
  it('a port of one name beats an inland place of the same name on a sea leg; two ports stay uncertain', () => {
    expect(code(plain, 'Hamburg')).toBe('DEHAM');
    expect(code(plain, 'Puerto Rico')).toBe('BOPUR');
    expect(code(plain, 'Puerto Rico, AR')).toBe('ARPUR');
    expect(plain.resolve('Port Klang')).toMatchObject({ status: 'uncertain', reason: 'ambiguous' });   // two sea ports of that name (MYPKG, MYXPQ): a real tie
    expect(code(new PortResolver(UNECE.filter((x) => x.code !== 'MYXPQ')), 'Port Klang')).toBe('MYPKG');
  });
  it('"Port Klang" is the port, "Klang" alone is the town; "Port", "Mina" and "Puerto" are part of a name', () => {
    expect(code(plain, 'Klang')).toBe('MYKLA');
    for (const [t, c] of [['Port Rashid', 'AEPRA'], ['Port Said', 'EGPSD'], ['Mina Zayed', 'AEMZD'], ['Puerto Madryn', 'ARPMY']] as const) expect(code(plain, t), t).toBe(c);
  });
  it('"Port of Hamad" is not an exact name: uncertain, with Hamad offered (opt in to the loose match to drop "port of")', () => {
    const x = plain.resolve('Port of Hamad');
    expect(x).toMatchObject({ status: 'uncertain' });
    expect((x as { suggestions: Array<{ code: string }> }).suggestions[0]!.code).toBe('QAHMD');
    expect(code(new PortResolver(UNECE, new Map(), { loose: true }), 'Port of Hamad')).toBe('QAHMD');
    expect(code(plain, 'Hamad')).toBe('QAHMD');   // UNECE's own name is "BGN/PCGN1956 - HAMAD": the part after the prefix is an exact reference name
  });
  it('"Doha port" is NOT silently Doha: UN/LOCODE has no name for Hamad Port, so the person decides and the answer is remembered as an alias', () => {
    expect(plain.resolve('Doha port')).toMatchObject({ status: 'uncertain' });
    expect(code(new PortResolver(UNECE, new Map([['doha port', 'QAHMD']])), 'Doha port')).toBe('QAHMD');
    expect(code(new PortResolver(UNECE, new Map([['doha port', 'QAHMD']])), 'Doha')).toBe('QADOH');   // the alias is for those words only
  });
  it('the company alias is above everything; it is matched on the words written, ignoring case, accents and punctuation', () => {
    const r = new PortResolver(UNECE, new Map([['twintown', 'XXAAA'], ['klang', 'MYPKG']]));
    expect(r.resolve('TWINTOWN')).toMatchObject({ status: 'known', code: 'XXAAA', via: 'alias' });
    expect(code(r, 'Klang')).toBe('MYPKG');
  });
  it('a word that is also a code is a tie, not a guess; typed as lower case it is the name', () => {
    expect(plain.resolve('CAIRO')).toMatchObject({ status: 'uncertain', reason: 'ambiguous' });
    expect(code(plain, 'Cairo')).toBe('EGCAI');
    expect(code(plain, 'QADOH')).toBe('QADOH');
    expect(plain.resolve('qadoh')).toMatchObject({ status: 'uncertain' });   // lower case is not a code
  });
  it('empty text is empty; trailing country as a name or a code is a hint, not part of the place', () => {
    expect(plain.resolve('  ')).toEqual({ status: 'empty' });
    expect(plain.resolve(null)).toEqual({ status: 'empty' });
    expect(code(plain, 'Hamburg, Germany')).toBe('DEHAM');
    expect(code(plain, 'Hamburg (US)')).toBe('USHAM');
  });
});

describe('air legs', () => {
  it('a three-letter IATA code resolves only when exactly one place carries it in the table; otherwise uncertain', () => {
    expect(plain.resolve('BOM', null, 'air')).toMatchObject({ status: 'known', code: 'INCSI', via: 'iata' });
    expect(plain.resolve('ICN', null, 'air')).toMatchObject({ status: 'known', code: 'KRINC', via: 'iata' });   // what the table's IATA column says, even though KRICN is the airport row: see the report
    expect(plain.resolve('ABE', null, 'air')).toMatchObject({ status: 'uncertain', reason: 'ambiguous' });
  });
  it('an IATA code the table does not hold is uncertain; the airport places that end in the same letters are only offered', () => {
    const x = plain.resolve('DXB', null, 'air');
    expect(x).toMatchObject({ status: 'uncertain' });
    expect((x as { suggestions: Array<{ code: string }> }).suggestions[0]!.code).toBe('AEDXB');
    expect(plain.resolve('DXB', null, 'sea')).toMatchObject({ status: 'uncertain' });   // not an air leg: IATA is not read at all
    expect(plain.resolve('RUH', null, 'air')).toMatchObject({ status: 'uncertain' });
  });
  it('a name resolves on an air leg only to a place with the airport function; a place without one is "no airport", with airports offered', () => {
    expect(code(plain, 'Dubai', undefined, 'air')).toBe('AEDXB');
    expect(code(plain, 'Riyadh', undefined, 'air')).toBe('SARUH');
    // UNECE gives the city row CNSGH the airport function too (12345---), so "Shanghai" by air is the table's own claim, although the airports are CNSHA and CNPVG
    expect(code(plain, 'Shanghai', undefined, 'air')).toBe('CNSGH');
    const x = plain.resolve('Incheon', null, 'air');
    expect(x).toMatchObject({ status: 'uncertain', reason: 'no_airport' });
    expect((x as { suggestions: Array<{ code: string }> }).suggestions.map((s) => s.code)).toContain('KRICN');
    expect(code(plain, 'Shanghai', undefined, 'sea')).toBe('CNSGH');
  });
  it('an exact code is read as written on an air leg: CNSHA is the airport', () => {
    expect(code(plain, 'CNSHA', undefined, 'air')).toBe('CNSHA');
    expect(code(plain, 'CNSHA', undefined, 'sea')).toBe('CNSGH');
  });
});

describe('road legs and Arabic', () => {
  it('road: a place with the road function wins among several of a name', () => {
    const r = new PortResolver([U('XXAAA', 'Midtown', '1-------'), U('XXBBB', 'Midtown', '--3-----')]);
    expect(code(r, 'Midtown', undefined, 'road')).toBe('XXBBB');
    expect(code(r, 'Midtown', undefined, 'sea')).toBe('XXAAA');
    expect(code(plain, 'Abu Samra', undefined, 'road')).toBe('QAABS');
  });
  it('Arabic text finds only a company alias (the table has Latin names only); marks and letter variants are folded', () => {
    const rows = [U('QADOH', 'Doha', '1--45---')];
    expect(plain.resolve('الدوحة')).toMatchObject({ status: 'uncertain', reason: 'unknown' });
    const r = new PortResolver(rows, new Map([['الدوحه', 'QADOH']]));
    expect(code(r, 'الدَّوحة')).toBe('QADOH');     // diacritics and ta marbuta/ha folded
    expect(code(r, 'الدوحة، قطر')).toBe('uncertain');   // an Arabic country word is not read: only the alias words
  });
});

describe('the seed (real rows)', () => {
  const parsed = parseUnlocodeCsv(readUnlocodeSeedText());
  const rows: PortRow[] = parsed.rows.map((x) => ({ code: x.code, country: x.country, name: x.name, nameAscii: x.nameAscii, functions: x.functions, iata: x.iata }));
  const r = new PortResolver(rows);
  it('parses without problems and keeps one row per code', () => {
    expect(parsed.problemCount).toBe(0);
    expect(rows.length).toBeGreaterThanOrEqual(40);
  });
  it('resolves the Gulf and trade places the plain way', () => {
    for (const [t, c] of [['Doha', 'QADOH'], ['Hamad', 'QAHMD'], ['Jebel Ali', 'AEJEA'], ['Jeddah', 'SAJED'], ['Busan', 'KRPUS'], ['Shanghai', 'CNSGH'], ['Ad Dammam', 'SADMM'], ['Hatta', 'AEHAT']] as const) expect(code(r, t), t).toBe(c);
    expect(code(r, 'KRICN')).toBe('KRICN');
    expect(code(r, 'Hamburg')).toBe('DEHAM');
  });
});

describe('PortIndex (finding places in free text)', () => {
  it('never picks between places of one name', () => {
    const idx = new PortIndex(UNECE);
    expect(idx.resolve('Twintown')).toBeNull();
    expect(idx.resolve('Twintown, YY')?.code).toBe('YYAAA');
    expect(idx.resolve('Hamburg')).toBeNull();
    expect(idx.resolve('Hamburg, Germany')?.code).toBe('DEHAM');
    expect(idx.resolve('CNSHA')?.code).toBe('CNSGH');
    expect(idx.resolve('Qatar')).toEqual({ country: 'QA', port: null, code: null });
    expect(idx.resolve('nowhere')).toBeNull();
    for (const rows of [UNECE, [...UNECE].reverse()]) expect(new PortIndex(rows).resolve('Hamburg, DE')?.code).toBe('DEHAM');
  });
});
