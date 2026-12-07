import { describe, expect, it } from 'vitest';
import { canonicalCurrency } from '@spot/kernel';
import { heuristicQuote } from '../src/quote/index.ts';
import { cleanQuote } from '../src/service/index.ts';
import { currenciesIn } from '../src/quote/ground.ts';
import { normaliseCurrencyWords } from '../src/quote/currencies.ts';
import { markAssumedCurrency } from '../src/quote/assumed.ts';
import { readPartnerReply } from '../src/quote/read.ts';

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
  it("the ambiguous words are NOT read, so cleanQuote still refuses them (a person sets the currency); a bare 'dollar' among them since decision 64", () => {
    for (const w of ['dollar', 'Dollars', 'riyal', 'rupee', 'peso', 'krona', 'franc', 'dinar', 'yuan', 'pound']) {
      expect(canonicalCurrency(w), w).toBe(w.toUpperCase());
      expect(() => cleanQuote({ ...base, currency: w }, false), w).toThrow(/currency/i);
    }
  });
  it('a code that is not a currency stays refused', () => {
    expect(() => cleanQuote({ ...base, currency: 'XYZ' }, false)).toThrow(/not a currency code Spot knows/);
    expect(() => cleanQuote({ ...base, currency: 'ZZZ' }, true)).toThrow();
  });
});

describe('decision 64: a bare $ is USD and a bare dirham AED in every reader, shown as assumed', () => {
  it('a typed or model-read $ or dirham is the code (a hand price typed "$" is USD); US$ and UAE dirham too', () => {
    expect(cleanQuote({ ...base, currency: '$' }, false).currency).toBe('USD');
    expect(cleanQuote({ ...base, currency: 'dirham' }, false).currency).toBe('AED');
    expect(cleanQuote({ ...base, currency: 'Dhs' }, true).currency).toBe('AED');
  });
  it('the rules read a bare $ as USD and the reading carries currency_assumed "$"', async () => {
    const { read } = await readPartnerReply({ subject: 'Re: rate request', body: 'Dear colleague,\nOur rate $1,450 per 40HC, direct.\nValid until 31 Dec 2026.' }, { today: TODAY, lane: lane as never, reader: null } as never);
    expect(read).toMatchObject({ kind: 'quote', currency: 'USD', unit_amount: 1450 });
    expect(read && read.kind === 'quote' ? read.evidence.currency_assumed : null).toBe('$');
  });
  it('US$ and a mail that names USD elsewhere are not marked', async () => {
    const a = await readPartnerReply({ subject: 'Re: rate request', body: 'Our rate US$ 1,450 per 40HC, direct.' }, { today: TODAY, lane: lane as never, reader: null } as never);
    expect(a.read).toMatchObject({ kind: 'quote', currency: 'USD' });
    expect(a.read && a.read.kind === 'quote' ? a.read.evidence.currency_assumed : null).toBeUndefined();
    const b = await readPartnerReply({ subject: 'Re: rate request', body: 'All rates in USD.\nOur rate $1,450 per 40HC, direct.' }, { today: TODAY, lane: lane as never, reader: null } as never);
    expect(b.read && b.read.kind === 'quote' ? b.read.evidence.currency_assumed : null).toBeUndefined();
  });
  it('a bare dirham is AED and marked; "UAE dirham" is AED and not marked', () => {
    const q = { kind: 'quote', currency: 'AED', unit_amount: 2300, unit: 'per_truck', evidence: {} } as never;
    expect((markAssumedCurrency(q, 'Trucking 2,300 dirhams per trip') as { evidence: Record<string, string> }).evidence.currency_assumed).toBe('dirham');
    expect((markAssumedCurrency(q, 'Trucking 2,300 UAE dirhams per trip') as { evidence: Record<string, string> }).evidence.currency_assumed).toBeUndefined();
    expect([...currenciesIn('Trucking 2,300 dirhams per trip')]).toEqual(['AED']);
  });
  it('a bare Arabic "دولار" / "دولارات" is USD and a bare "درهم" AED, marked as written; "دولار أمريكي" and "درهم إماراتي" are not marked; another country\'s dollar is not read (owner, 3.3)', () => {
    expect([...currenciesIn('السعر 1450 دولار للحاوية')]).toEqual(['USD']);
    expect([...currenciesIn('السعر 1450 دولارات للحاوية')]).toEqual(['USD']);
    expect([...currenciesIn('السعر 1450 دولار كندي للحاوية')]).toEqual([]);
    expect([...currenciesIn('السعر 1450 درهم مغربي للحاوية')]).toEqual([]);
    const body = 'مرحباً،\n\nسعر الحاوية الواحدة 1450 دولار، مدة الشحن 25 يوم.';
    const q = heuristicQuote({ subject: 'RE: طلب سعر', body }, TODAY, lane);
    expect(q).toMatchObject({ kind: 'quote', currency: 'USD', unit_amount: 1450, unit: 'per_container' });
    expect((markAssumedCurrency(q as never, body) as { evidence: Record<string, string> }).evidence.currency_assumed).toBe('دولار');
    const named = 'السعر 1450 دولار أمريكي للحاوية';
    expect((markAssumedCurrency(heuristicQuote({ subject: 'RE', body: named }, TODAY, lane) as never, named) as { evidence: Record<string, string> }).evidence.currency_assumed).toBeUndefined();
    const aed = 'السعر ١٤٥٠ درهم للحاوية';
    expect((markAssumedCurrency(heuristicQuote({ subject: 'RE', body: aed }, TODAY, lane) as never, aed) as { evidence: Record<string, string> }).evidence.currency_assumed).toBe('درهم');
    expect(canonicalCurrency('دولار')).toBe('USD');
  });
  it('a bare English "dollar(s)" is no longer read as USD (a person reads it); nor is A$, C$ or HK$', () => {
    expect([...currenciesIn('Our rate is 1,450 dollars per container')]).toEqual([]);
    expect([...currenciesIn('Our rate is A$ 1,450 per container')]).toEqual([]);
    expect([...currenciesIn('السعر 1450 دولار أمريكي للحاوية')]).toEqual(['USD']);
    const q = heuristicQuote({ subject: 'Re: rate request', body: 'Our rate 1,450 dollars per 40HC, direct.' }, TODAY, lane);
    expect(q?.kind === 'quote' ? q.currency : null).not.toBe('USD');
    const h = heuristicQuote({ subject: 'Re: rate request', body: 'Our rate HK$ 1,450 per 40HC, direct.' }, TODAY, lane);
    expect(h?.kind === 'quote' ? h.currency : null).not.toBe('USD');
  });
  it('a "$" right after another currency code is that currency, never a bare (assumed) USD: "CAD $1,450", "SGD $900" (W3 review 3.0)', () => {
    expect([...currenciesIn('Our rate is CAD $1,450 per container')]).toEqual(['CAD']);
    expect([...currenciesIn('Our rate is SGD$900 per container')]).toEqual(['SGD']);
    expect([...currenciesIn('Our rate is CAD  $1,450 or cad $1,450')]).toEqual(['CAD']);
    const c = heuristicQuote({ subject: 'Re: rate request', body: 'Our rate CAD $1,450 per 40HC, direct.' }, TODAY, lane);
    expect(c?.kind === 'quote' ? [c.currency, c.unit_amount] : null).toEqual(['CAD', 1450]);
    const u = heuristicQuote({ subject: 'Re: rate request', body: 'Our rate USD $1,450 per 40HC, direct.' }, TODAY, lane);
    expect(u?.kind === 'quote' ? u.currency : null).toBe('USD');
  });
});
