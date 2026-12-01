import { describe, expect, it } from 'vitest';
import { PortResolver } from '../src/port-resolver.ts';

/**
 * "Port", "Mina" and "Puerto" are part of a place's name. The loose match drops "port" ("Port of Hamad" is Hamad), but when the full name matches a place exactly (case, accents and
 * punctuation ignored) that place is meant: Port Klang is not the town of Klang. Rows below are real UN/LOCODE rows (release 2025-1); `seed` ones are the curated aliases in the seed.
 */
type R = { code: string; country: string; name: string; source: string; functions: string };
const U = (code: string, name: string, functions: string): R => ({ code, country: code.slice(0, 2), name, source: 'unlocode', functions });
const S = (code: string, name: string, functions: string): R => ({ code, country: code.slice(0, 2), name, source: 'seed', functions });
const UNECE: R[] = [
  U('MYKLA', 'KLANG', '-23-----'), U('MYPKG', 'PORT KLANG (PELABUHAN KLANG)', '123-5---'), U('MYXPQ', 'PORT KLANG (FERRY PORT)', '1-------'),
  U('AEPRA', 'PORT RASHID', '1-------'), U('AEMRP', 'MINA RASHID PORT', '1-------'), U('AEARP', 'AHMED BIN RASHID PORT', '1-------'), U('AEMZD', 'MINA ZAYED/ABU DHABI', '1-------'),
  U('EGPSD', 'PORT SAID', '1--4----'), U('EGPSE', 'PORT SAID EAST', '123--6--'), U('EGPSW', 'PORT SAID WEST', '--3-----'),
  U('SDPZU', 'PORT SUDAN', '1--45---'), U('PKBQM', 'MUHAMMAD BIN QASIM/KARACHI', '1-------'), U('PKQSM', 'QASIMABAD', '--3-----'),
  U('BHMIN', 'MINA SULMAN PORT', '1-------'), U('BHKBS', 'KHALIFA BIN SALMAN PORT', '1-------'),
  U('OMSTQ', 'MINA SULTAN QABOOS, MUSCAT', '1-3-----'), U('OMMNQ', "MINA' QABUS", '--3-----'), U('OMOPQ', 'PORT QABOOS', '1-------'),
  U('ARPMY', 'PUERTO MADRYN', '1--4----'), U('ARPUR', 'PUERTO RICO', '--3-----'), U('BOPUR', 'PUERTO RICO', '1-34----'), U('COPCC', 'PUERTO RICO', '--34----'),
];
/** The seed's curated names for the same places (packages/kernel/src/reference-data/unlocode.csv). */
const SEED: R[] = [
  S('MYPKG', 'PORT KLANG|PELABUHAN KLANG|PORT KLANG (PELABUHAN KLANG)', '123-5---'), S('AEPRA', 'PORT RASHID', '1-------'), S('AEMZD', 'MINA ZAYED|PORT ZAYED|MINA ZAYED/ABU DHABI', '1-------'),
  S('EGPSD', 'PORT SAID', '1--4----'), S('SDPZU', 'PORT SUDAN', '1--45---'), S('PKBQM', 'PORT QASIM|BIN QASIM|MUHAMMAD BIN QASIM/KARACHI', '1-------'),
  S('BHMIN', 'MINA SALMAN|MINA SULMAN|MINA SULMAN PORT', '1-------'), S('OMSTQ', 'MINA QABOOS|PORT SULTAN QABOOS|MINA SULTAN QABOOS|MINA SULTAN QABOOS, MUSCAT', '1-3-----'),
];
const withSeed = (() => { const seeded = new Map(SEED.map((r) => [r.code, r])); return new PortResolver([...UNECE.filter((r) => !seeded.has(r.code)), ...SEED], new Map()); })();
const plain = new PortResolver(UNECE, new Map());
const code = (r: PortResolver, text: string, hint?: string) => { const x = r.resolve(text, hint); return x.status === 'known' ? x.code : x.status; };

describe('port names: "Port", "Mina" and "Puerto" are part of the name', () => {
  it.each([
    ['Port Klang', 'MYPKG'], ['port klang', 'MYPKG'], ['PORT-KLANG', 'MYPKG'], ['Pelabuhan Klang', 'MYPKG'],
    ['Port Rashid', 'AEPRA'], ['Port Said', 'EGPSD'], ['Port Sudan', 'SDPZU'], ['Port Qasim', 'PKBQM'],
    ['Mina Salman', 'BHMIN'], ['Mina Qaboos', 'OMSTQ'], ['Mina Zayed', 'AEMZD'], ['Puerto Madryn', 'ARPMY'],
  ])('%s is %s (with the seed)', (text, want) => { expect(code(withSeed, text)).toBe(want); });

  it('"Klang" alone is the town, never Port Klang by guess', () => {
    expect(code(withSeed, 'Klang')).toBe('MYKLA');
    expect(code(plain, 'Klang')).toBe('MYKLA');
  });
  it('with no curated seed, a name that only one place carries still resolves (full UN/LOCODE alone), and Port Klang is a real tie between two ports: uncertain, never a guess', () => {
    for (const [t, c] of [['Port Rashid', 'AEPRA'], ['Port Said', 'EGPSD'], ['Port Sudan', 'SDPZU'], ['Mina Zayed', 'AEMZD'], ['Port Qabus', 'uncertain']] as const) expect(code(plain, t)).toBe(c);
    expect(code(plain, 'Port Klang')).toBe('uncertain');
  });
  it('a port beats an inland place of the same name, and the country in the text decides between ports', () => {
    expect(code(withSeed, 'Puerto Rico')).toBe('BOPUR');           // the only one with the port function
    expect(code(withSeed, 'Puerto Rico, AR')).toBe('ARPUR');       // the text names Argentina: its only Puerto Rico
  });
  it('Shanghai is CNSGH, UNECE\'s seaport code, whichever rows are loaded (UNECE 2025-1 lists CNSHA as the airport)', () => {
    const r = new PortResolver([S('CNSHA', 'SHANGHAI|SHANGHAI HONGQIAO INTERNATIONAL APT', '---4----'), U('CNSGH', 'SHANGHAI', '12345---'), U('CNSHG', 'SHANGHAI PT', '1-------')], new Map());
    expect(code(r, 'Shanghai')).toBe('CNSGH');   // an old seed row still saying CNSHA does not matter: the code is made canonical
    expect(code(new PortResolver([U('CNSHA', 'SHANGHAI HONGQIAO INTERNATIONAL APT', '---4----'), U('CNSGH', 'SHANGHAI', '12345---')], new Map()), 'Shanghai')).toBe('CNSGH');   // no seed: UNECE's own port
  });
  it('the loose match still works where the exact name is not held: "Port of Hamad" is Hamad', () => {
    const r = new PortResolver([S('QAHMD', 'HAMAD|HAMAD PORT', '1-------')], new Map());
    expect(code(r, 'Port of Hamad')).toBe('QAHMD');
    expect(code(r, 'Hamad Port')).toBe('QAHMD');
  });
  it('the company\'s own alias is still above all of it', () => {
    expect(code(new PortResolver(UNECE, new Map([['klang', 'MYPKG']])), 'Port Klang')).toBe('MYPKG');
  });
});
