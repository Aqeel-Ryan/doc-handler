import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isCurrencyCode } from '@spot/db';
import { AMBIGUOUS_CURRENCY_WORDS, ASSUMED_CURRENCY_WORDS, canonicalCurrency, currencyAlias, currencyAssumedIn, CURRENCY_ALIASES, readCurrencyField } from '../src/currency-aliases.ts';

const doc = fs.readFileSync(path.resolve(import.meta.dirname, '../../../docs/records/REVIEW-LATER.md'), 'utf8');
const between = (name: string) => doc.split(`<!-- currency-map:${name}:start -->`)[1]!.split(`<!-- currency-map:${name}:end -->`)[0]!;
const rows = (s: string) => s.split('\n').filter((l) => l.startsWith('| `')).map((l) => l.replace(/^\| /, '').replace(/ \|$/, '').split(/ \| /).map((c) => c.trim().replace(/\\\|/g, '|')));

describe('the currency alias table', () => {
  it('every alias maps to a real ISO code, once, and no ambiguous word is also an alias', () => {
    expect(new Set(CURRENCY_ALIASES.map((a) => a.alias)).size).toBe(CURRENCY_ALIASES.length);
    for (const a of CURRENCY_ALIASES) { expect(isCurrencyCode(a.code), a.alias).toBe(true); expect(a.why.length, a.alias).toBeGreaterThan(10); expect(a.alias).toBe(a.alias.toUpperCase()); }
    const aliases = new Set(CURRENCY_ALIASES.map((a) => a.alias));
    for (const w of AMBIGUOUS_CURRENCY_WORDS) { expect(aliases.has(w.word), w.word).toBe(false); expect(w.why.length).toBeGreaterThan(5); }
    const ambiguous = new Set(AMBIGUOUS_CURRENCY_WORDS.map((w) => w.word));
    for (const a of ASSUMED_CURRENCY_WORDS) { expect(aliases.has(a.word), a.word).toBe(false); expect(ambiguous.has(a.word), a.word).toBe(false); expect(isCurrencyCode(a.code)).toBe(true); }
  });
  it('reads the unambiguous names and nothing else', () => {
    expect(canonicalCurrency('RMB')).toBe('CNY');
    expect(canonicalCurrency(' cnh ')).toBe('CNY');
    expect(canonicalCurrency('us  dollars')).toBe('USD');
    expect(canonicalCurrency('€')).toBe('EUR');
    expect(canonicalCurrency('£')).toBe('GBP');
    expect(canonicalCurrency('RUR')).toBe('RUB');
    expect(canonicalCurrency('usd')).toBe('USD');
    for (const w of ['dollar', 'riyal', 'rupee', 'peso', 'krona', 'franc', 'dinar']) { expect(currencyAlias(w), w).toBeNull(); expect(canonicalCurrency(w)).toBe(w.toUpperCase()); }
    expect(AMBIGUOUS_CURRENCY_WORDS.map((w) => w.word)).toEqual(expect.arrayContaining(['DOLLAR', 'DOLLARS', 'RIYAL', 'RUPEE', 'PESO', 'KRONA', 'FRANC', 'DINAR']));
    expect(AMBIGUOUS_CURRENCY_WORDS.map((w) => w.word)).not.toEqual(expect.arrayContaining(['$']));
  });
  it('decision 64: a bare $ is USD and a bare dirham AED, marked as assumed; US$, USD$ and UAE dirham name the currency (not assumed); dollar goes to a person', () => {
    expect(readCurrencyField('$')).toEqual({ code: 'USD', assumedFrom: '$' });
    expect(readCurrencyField(' dirham ')).toEqual({ code: 'AED', assumedFrom: 'dirham' });
    expect(readCurrencyField('Dirhams')).toEqual({ code: 'AED', assumedFrom: 'dirham' });
    expect(readCurrencyField('Dhs.')).toEqual({ code: 'AED', assumedFrom: 'dirham' });
    expect(readCurrencyField('درهم')).toEqual({ code: 'AED', assumedFrom: 'درهم' });
    // the owner's ruling (round 3.3): the bare Arabic dollar is read like '$', shown as written
    expect(readCurrencyField('دولار')).toEqual({ code: 'USD', assumedFrom: 'دولار' });
    expect(readCurrencyField(' دولارات ')).toEqual({ code: 'USD', assumedFrom: 'دولارات' });
    expect(readCurrencyField('US$')).toEqual({ code: 'USD', assumedFrom: null });
    expect(readCurrencyField('USD$')).toEqual({ code: 'USD', assumedFrom: null });
    expect(readCurrencyField('UAE dirham')).toEqual({ code: 'AED', assumedFrom: null });
    expect(readCurrencyField('dollar')).toEqual({ code: 'DOLLAR', assumedFrom: null });
    expect(canonicalCurrency('$')).toBe('USD');
    expect(canonicalCurrency('dirham')).toBe('AED');
  });
  it('decision 64 in running text: the word is the mark only when the mail never names the currency itself', () => {
    expect(currencyAssumedIn('Rate $1,450 per 40HC', 'USD')).toBe('$');
    expect(currencyAssumedIn('Rates in USD. Rate $1,450 per 40HC', 'USD')).toBeNull();
    expect(currencyAssumedIn('Rate US$ 1,450 per 40HC', 'USD')).toBeNull();
    expect(currencyAssumedIn('Rate A$ 1,450 per 40HC', 'USD')).toBeNull();
    expect(currencyAssumedIn('Trucking 2,300 dirhams per trip', 'AED')).toBe('dirham');
    expect(currencyAssumedIn('Trucking Dhs 2,300 per trip', 'AED')).toBe('dirham');
    expect(currencyAssumedIn('Trucking 2,300 UAE dirhams per trip', 'AED')).toBeNull();
    expect(currencyAssumedIn('Trucking AED 2,300, i.e. 2,300 dirhams', 'AED')).toBeNull();
    expect(currencyAssumedIn('Rate EUR 900 and $ 50 fee', 'EUR')).toBeNull();
    // the owner's ruling (round 3.3): a bare دولار / درهم is assumed and shown as written; the named ones (أمريكي, إماراتي) and other dollars are not
    expect(currencyAssumedIn('سعر الحاوية الواحدة 1450 دولار، مدة الشحن 25 يوم.', 'USD')).toBe('دولار');
    expect(currencyAssumedIn('السعر ١٬٤٥٠ دولارات للحاوية', 'USD')).toBe('دولارات');
    expect(currencyAssumedIn('السعر 1450 دولار أمريكي للحاوية', 'USD')).toBeNull();
    expect(currencyAssumedIn('الأسعار بالدولار الأمريكي للحاوية الواحدة', 'USD')).toBeNull();
    expect(currencyAssumedIn('السعر 1450 دولار كندي للحاوية', 'USD')).toBeNull();
    expect(currencyAssumedIn('السعر ١٤٥٠ درهم للحاوية', 'AED')).toBe('درهم');
    expect(currencyAssumedIn('السعر ١٤٥٠ درهم إماراتي للحاوية', 'AED')).toBeNull();
    expect(currencyAssumedIn('السعر ١٤٥٠ درهم مغربي للحاوية', 'AED')).toBeNull();
  });
  it('is the same table docs/records/REVIEW-LATER.md lists: every alias with its code and reason, and every ambiguous word with its reason, in the same order', () => {
    expect(rows(between('aliases'))).toEqual(CURRENCY_ALIASES.map((a) => [`\`${a.alias}\``, a.code, a.why]));
    expect(rows(between('ambiguous'))).toEqual(AMBIGUOUS_CURRENCY_WORDS.map((w) => [`\`${w.word}\``, w.why]));
    expect(rows(between('assumed'))).toEqual(ASSUMED_CURRENCY_WORDS.map((w) => [`\`${w.word}\``, w.code, w.why]));
  });
});
