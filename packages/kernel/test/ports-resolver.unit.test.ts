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

describe('an explicit IATA code beats a place that only ends in the same letters', () => {
  it('BOM on an air leg is the airport INCSI, not also the city INBOM; ', () => {
    expect(plain.resolve('BOM', 'IN', 'air')).toMatchObject({ status: 'known', code: 'INCSI', via: 'airport_code' });
  });
});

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

describe('air legs: the airport code (UN/LOCODE manual 3.9.1: the IATA column is filled only when the IATA code differs from the location code)', () => {
  it('a three-letter code resolves when exactly one airport-function row has it: its IATA column, or when that is blank the last three letters of its code', () => {
    expect(plain.resolve('DXB', null, 'air')).toMatchObject({ status: 'known', code: 'AEDXB', via: 'airport_code' });
    expect(plain.resolve('RUH', null, 'air')).toMatchObject({ status: 'known', code: 'SARUH', via: 'airport_code' });
    // ICN: KRICN is the airport row (blank IATA, ends ICN). KRINC has ICN in its IATA column but is not an airport-function row, so it does not compete.
    expect(plain.resolve('ICN', null, 'air')).toMatchObject({ status: 'known', code: 'KRICN', via: 'airport_code' });
    // ABE: only USBEX has the airport function (USAWN carries ABE in its IATA column but is road only)
    expect(plain.resolve('ABE', null, 'air')).toMatchObject({ status: 'known', code: 'USBEX' });
  });
  it('two airport-function rows that both carry the code in their IATA column are a question for a person (made-up ZZZ)', () => {
    const tie = new PortResolver([U('XXAPA', 'First Apt', '---4----', 'ZZZ'), U('XXAPB', 'Second Apt', '---4----', 'ZZZ')]);
    const x = tie.resolve('ZZZ', null, 'air');
    expect(x).toMatchObject({ status: 'uncertain', reason: 'ambiguous' });
    expect((x as { suggestions: Array<{ code: string }> }).suggestions.map((s) => s.code)).toEqual(expect.arrayContaining(['XXAPA', 'XXAPB']));
  });
  it('a code no airport row has is uncertain; it is not read at all on a sea leg', () => {
    expect(plain.resolve('XYZ', null, 'air')).toMatchObject({ status: 'uncertain' });
    expect(plain.resolve('DXB', null, 'sea')).toMatchObject({ status: 'uncertain' });
  });
  it('the Gulf and trade airports named by the product owner, with the real rows of release 2025-1', () => {
    const rows: PortRow[] = [
      U('QADOH', 'Doha', '1--45---'), U('AEDXB', 'Dubai', '1-345---'), U('AEAUH', 'Abu Dhabi', '1-345---'), U('SARUH', 'Riyadh', '---45---'), U('SAJED', 'Jeddah', '1--45---'),
      U('SADMM', 'Ad Dammam', '12345---'), U('KWKWI', 'Kuwait', '1--45---'), U('BHBAH', 'Bahrain International Airport', '---45---'), U('OMMCT', 'Muscat', '1--45---'),
      U('KRICN', 'Incheon Intl Apt/Seoul', '---4----'), U('KRINC', 'Incheon', '123-----', 'ICN'), U('INBOM', 'Mumbai (ex Bombay)', '123456--'), U('INCSI', 'Chattrapati Shivaji International Apt', '-234----', 'BOM'),
    ];
    const r = new PortResolver(rows);
    const expected: Record<string, string> = { DOH: 'QADOH', DXB: 'AEDXB', AUH: 'AEAUH', RUH: 'SARUH', JED: 'SAJED', DMM: 'SADMM', KWI: 'KWKWI', BAH: 'BHBAH', MCT: 'OMMCT', ICN: 'KRICN' };
    for (const [iata, loc] of Object.entries(expected)) expect(r.resolve(iata, null, 'air'), iata).toMatchObject({ status: 'known', code: loc, via: 'airport_code' });
    expect(r.resolve('BOM', null, 'air')).toMatchObject({ status: 'known', code: 'INCSI', via: 'airport_code' });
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

describe('places: home country, loose suggestion, questions, starter set', () => {
  const rows: PortRow[] = [U('QADOH', 'Doha', '1--45---'), U('KWDOH', 'Doha', '1-------'), U('QAHMD', 'BGN/PCGN1956 - HAMAD', '1-------'), U('AEJEA', 'Jebel Ali', '1-------'), U('MYPKG', 'Port Klang (Pelabuhan Klang)', '123-5---'), U('MYXPQ', 'Port Klang (Ferry Port)', '1-------'), U('XXAAA', 'Twintown', '1-------'), U('YYAAA', 'Twintown', '1-------')];
  it('a name several places answer to, exactly one in the company own country, is taken as that one, as a stated assumption', () => {
    const home = new PortResolver(rows).withHome('QA');
    expect(home.resolve('Doha')).toMatchObject({ status: 'known', code: 'QADOH', assumed: 'taken as Doha, Qatar' });
    // a company elsewhere is asked
    expect(new PortResolver(rows).withHome('AE').resolve('Doha')).toMatchObject({ status: 'uncertain', reason: 'ambiguous' });
    // no home country given: asked
    expect(new PortResolver(rows).resolve('Doha')).toMatchObject({ status: 'uncertain' });
    // two in the home country, or none: still asked
    expect(new PortResolver(rows).withHome('MY').resolve('Port Klang')).toMatchObject({ status: 'uncertain' });
    expect(new PortResolver(rows).withHome('QA').resolve('Twintown')).toMatchObject({ status: 'uncertain' });
  });
  it('"Doha port" stays a question (Doha or Hamad); the loose match is offered first as a one-click suggestion', () => {
    const x = new PortResolver(rows).withHome('QA').resolve('Doha port');
    expect(x.status).toBe('uncertain');
    const sug = (x as { suggestions: Array<{ code: string; loose?: boolean }> }).suggestions;
    expect(sug[0]).toMatchObject({ code: 'QADOH', loose: true });
    expect(sug.map((s) => s.code)).toEqual(expect.arrayContaining(['QADOH', 'QAHMD']));
  });
  it('loose "Port of X" matching stays off: never taken on its own; a confirmed alias then settles it', () => {
    const r = new PortResolver(rows).withHome('QA');
    expect(r.resolve('Port of Jebel Ali').status).toBe('uncertain');
    expect((r.resolve('Port of Jebel Ali') as { suggestions: Array<{ code: string; loose?: boolean }> }).suggestions[0]).toMatchObject({ code: 'AEJEA', loose: true });
    expect(r.withAliases(new Map([['port of jebel ali', 'AEJEA']])).resolve('Port of Jebel Ali')).toMatchObject({ status: 'known', code: 'AEJEA', via: 'alias' });
  });
  it('the starter aliases are well formed: one normalised key each, a LOCODE shape, no duplicates, and "Doha port" is not among them', async () => {
    const { STARTER_ALIASES } = await import('../src/ports/starter-aliases.ts');
    const { fullKey } = await import('../src/ports/port-resolver.ts');
    const keys = STARTER_ALIASES.map((a) => fullKey(a.written));
    expect(new Set(keys).size).toBe(keys.length);
    for (const a of STARTER_ALIASES) expect(a.locode).toMatch(/^[A-Z]{2}[A-Z2-9]{3}$/);
    expect(keys).not.toContain('doha port');
    expect(STARTER_ALIASES.find((a) => a.written === 'Hamad Port')?.locode).toBe('QAHMD');
    expect(STARTER_ALIASES.find((a) => a.written === 'Jebel Ali Port')?.locode).toBe('AEJEA');
  });
});

describe('a canonical code that the table does not hold is never returned', () => {
  it('CNSHA on a sea leg stays CNSHA when the table has no CNSGH', () => {
    const r = new PortResolver([U('CNSHA', 'Shanghai', '1-------')]);
    expect(r.resolve('Shanghai', null, 'sea')).toMatchObject({ status: 'known', code: 'CNSHA' });
    expect(r.resolve('CNSHA', null, 'sea')).toMatchObject({ status: 'known', code: 'CNSHA' });
  });
});
