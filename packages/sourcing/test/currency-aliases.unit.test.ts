import { describe, expect, it } from 'vitest';
import { canonicalCurrency } from '@spot/kernel';
import { heuristicQuote } from '../src/quote/index.ts';
import { cleanQuote } from '../src/service/index.ts';
import { currenciesIn } from '../src/quote/ground.ts';
import { normaliseCurrencyWords } from '../src/quote/currencies.ts';

// Currency names with exactly one meaning are read as their ISO code by rules; anything ambiguous is not (it goes to a person as before).
const TODAY = new Date('2026-11-16');
const lane = { mode: 'FCL' as const, equipment: { container_type: '40HC', count: 1 } };
const base = { unit_amount: 5200, unit: 'per_container' as const };

describe('a partner quote that names its currency in a non-ISO but unambiguous way', () => {
  it('RMB in a partner mail now reads as CNY (rules reader)', () => {
    const q = heuristicQuote({ subject: 'Re: rate request', body: 'Dear colleague,\nOur rate RMB 5,200 per 40HC, Shanghai to Hamad, direct.\nValid until 31 Dec 2026.' }, TODAY, lane);
    expect(q).toMatchObject({ kind: 'quote', currency: 'CNY', unit_amount: 5200, unit: 'per_container' });
  });
  it('CNH and "renminbi" and "euros" are found in the text as their one code', () => {
    expect([...currenciesIn('Rate CNH 5200 per 40HC')]).toEqual(['CNY']);
    expect([...currenciesIn('Rate 5200 renminbi per 40HC')]).toEqual(['CNY']);
    expect([...currenciesIn('Our rate is 1,150 euros per container')]).toEqual(['EUR']);
  });
  it('CNH and "euro" in running text are read only next to a figure; the whole field alias is unchanged', () => {
    expect([...currenciesIn('Rate CNH 5,200 per 40HC'), ...currenciesIn('Rate 1,150 euros per container')].sort()).toEqual(['CNY', 'EUR']);
    expect(normaliseCurrencyWords('Cargo for the euro zone and a CNH desk, no figure here')).toBe('Cargo for the euro zone and a CNH desk, no figure here');   // the table's own reading (the older ground.ts rule for the bare word "euro" is separate)
    expect(normaliseCurrencyWords('CNH 5,200 and 1,150 euros')).toBe('CNY 5,200 and 1,150 EUR');
    expect(cleanQuote({ ...base, currency: 'euro' }, false).currency).toBe('EUR');
    expect(cleanQuote({ ...base, currency: 'cnh' }, false).currency).toBe('CNY');
  });
  it('cleanQuote (a model-read or typed currency) reads the aliases as their code', () => {
    for (const [said, code] of [['RMB', 'CNY'], ['rmb', 'CNY'], ['CNH', 'CNY'], ['Renminbi', 'CNY'], ['US$', 'USD'], ['USD$', 'USD'], ['€', 'EUR'], ['euro', 'EUR'], ['Euros', 'EUR'], ['£', 'GBP'], ['RUR', 'RUB'], ['UAE dirham', 'AED']] as const) {
      expect(cleanQuote({ ...base, currency: said }, false).currency, said).toBe(code);
    }
    expect(cleanQuote({ ...base, currency: 'rmb' }, true).currency).toBe('CNY');
  });
  it('a plain code is unchanged', () => { expect(cleanQuote({ ...base, currency: ' usd ' }, false).currency).toBe('USD'); });
});

describe('what the alias table does not resolve', () => {
  it("'$' and the ambiguous words are NOT read by the alias table, so cleanQuote still refuses them (a person sets the currency; the older mail-text reader's bare '$' = USD is separate and unchanged)", () => {
    for (const w of ['$', 'dollar', 'Dollars', 'dirham', 'riyal', 'rupee', 'peso', 'krona', 'franc', 'dinar', 'yuan', 'pound']) {
      expect(canonicalCurrency(w), w).toBe(w.toUpperCase());
      expect(() => cleanQuote({ ...base, currency: w }, false), w).toThrow(/currency/i);
    }
  });
  it('a code that is not a currency stays refused', () => {
    expect(() => cleanQuote({ ...base, currency: 'XYZ' }, false)).toThrow(/not a currency code Spot knows/);
    expect(() => cleanQuote({ ...base, currency: 'ZZZ' }, true)).toThrow();
  });
});
