import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isCurrencyCode } from '@spot/db';
import { AMBIGUOUS_CURRENCY_WORDS, canonicalCurrency, currencyAlias, CURRENCY_ALIASES } from '../src/currency-aliases.ts';

const doc = fs.readFileSync(path.resolve(import.meta.dirname, '../../../docs/records/REVIEW-LATER.md'), 'utf8');
const between = (name: string) => doc.split(`<!-- currency-map:${name}:start -->`)[1]!.split(`<!-- currency-map:${name}:end -->`)[0]!;
const rows = (s: string) => s.split('\n').filter((l) => l.startsWith('| `')).map((l) => l.replace(/^\| /, '').replace(/ \|$/, '').split(/ \| /).map((c) => c.trim().replace(/\\\|/g, '|')));

describe('the currency alias table', () => {
  it('every alias maps to a real ISO code, once, and no ambiguous word is also an alias', () => {
    expect(new Set(CURRENCY_ALIASES.map((a) => a.alias)).size).toBe(CURRENCY_ALIASES.length);
    for (const a of CURRENCY_ALIASES) { expect(isCurrencyCode(a.code), a.alias).toBe(true); expect(a.why.length, a.alias).toBeGreaterThan(10); expect(a.alias).toBe(a.alias.toUpperCase()); }
    const aliases = new Set(CURRENCY_ALIASES.map((a) => a.alias));
    for (const w of AMBIGUOUS_CURRENCY_WORDS) { expect(aliases.has(w.word), w.word).toBe(false); expect(w.why.length).toBeGreaterThan(5); }
  });
  it('reads the unambiguous names and nothing else', () => {
    expect(canonicalCurrency('RMB')).toBe('CNY');
    expect(canonicalCurrency(' cnh ')).toBe('CNY');
    expect(canonicalCurrency('us  dollars')).toBe('USD');
    expect(canonicalCurrency('€')).toBe('EUR');
    expect(canonicalCurrency('£')).toBe('GBP');
    expect(canonicalCurrency('RUR')).toBe('RUB');
    expect(canonicalCurrency('usd')).toBe('USD');
    for (const w of ['$', 'dollar', 'dirham', 'riyal', 'rupee', 'peso', 'krona', 'franc', 'dinar']) { expect(currencyAlias(w), w).toBeNull(); expect(canonicalCurrency(w)).toBe(w.toUpperCase()); }
    expect(AMBIGUOUS_CURRENCY_WORDS.map((w) => w.word)).toEqual(expect.arrayContaining(['$', 'DOLLAR', 'DIRHAM', 'RIYAL', 'RUPEE', 'PESO', 'KRONA', 'FRANC', 'DINAR']));
  });
  it('is the same table docs/records/REVIEW-LATER.md lists: every alias with its code and reason, and every ambiguous word with its reason, in the same order', () => {
    expect(rows(between('aliases'))).toEqual(CURRENCY_ALIASES.map((a) => [`\`${a.alias}\``, a.code, a.why]));
    expect(rows(between('ambiguous'))).toEqual(AMBIGUOUS_CURRENCY_WORDS.map((w) => [`\`${w.word}\``, w.why]));
  });
});
