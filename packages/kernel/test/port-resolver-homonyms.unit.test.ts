import { describe, expect, it } from 'vitest';
import { PortIndex } from '../src/port-index.ts';
import { PortResolver } from '../src/port-resolver.ts';

/** With the full UN/LOCODE table many places share a name. A name must still mean the port a forwarder means, and a real ambiguity must still be put to a person (never guessed). */
const refs = [
  { code: 'CNSGH', country: 'CN', name: 'SHANGHAI', source: 'seed', functions: '12345---' },
  { code: 'CNSHA', country: 'CN', name: 'SHANGHAI HONGQIAO INTERNATIONAL APT', source: 'unlocode', functions: '---4----' },
  { code: 'DEHAM', country: 'DE', name: 'HAMBURG', source: 'unlocode', functions: '12345---' },
  { code: 'USHAM', country: 'US', name: 'HAMBURG', source: 'unlocode', functions: '--3-----' },
  { code: 'XXAAA', country: 'XX', name: 'TWINTOWN', source: 'unlocode', functions: '1-------' },
  { code: 'YYAAA', country: 'YY', name: 'TWINTOWN', source: 'unlocode', functions: '1-------' },
];
describe('homonyms in the full table', () => {
  const r = new PortResolver(refs, new Map());
  it('the curated (seed) place wins, else the only sea port; two sea ports of one name stay uncertain', () => {
    expect(r.resolve('Shanghai')).toMatchObject({ status: 'known', code: 'CNSGH' });
    expect(r.resolve('Hamburg')).toMatchObject({ status: 'known', code: 'DEHAM' });
    expect(r.resolve('Twintown').status).toBe('uncertain');
  });
  it('a country hint still decides', () => {
    expect(r.resolve('Twintown', 'YY')).toMatchObject({ status: 'known', code: 'YYAAA' });
  });
  it('the company\'s own alias is above all of it', () => {
    expect(new PortResolver(refs, new Map([['twintown', 'XXAAA']])).resolve('Twintown')).toMatchObject({ status: 'known', code: 'XXAAA', via: 'alias' });
  });
  it('the port index (used to read a document\'s port) prefers the same one whatever order the rows come in', () => {
    for (const rows of [refs, [...refs].reverse()]) expect(new PortIndex(rows).resolve('Hamburg')?.code).toBe('DEHAM');
    for (const rows of [refs, [...refs].reverse()]) expect(new PortIndex(rows).resolve('Shanghai')?.code).toBe('CNSGH');
  });
});
