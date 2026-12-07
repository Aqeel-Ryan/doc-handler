import { ASSUMED_CURRENCY_WORDS, BARE_ARABIC_DIRHAM, BARE_ARABIC_DOLLAR, CURRENCY_ALIAS_WORDS, CURRENCY_ALIASES } from '@spot/kernel';

/** The 3-letter currency codes a partner's price may be written in. One list: the rules, the charge reader and the model's answer are all checked against it. */
export const CURRENCIES: readonly string[] = [
  'USD', 'EUR', 'GBP', 'AED', 'QAR', 'SAR', 'KWD', 'BHD', 'OMR', 'INR', 'CNY', 'SGD', 'JPY', 'KRW',
  'EGP', 'JOD', 'TRY', 'PKR', 'BDT', 'LKR', 'THB', 'MYR', 'VND', 'IDR', 'AUD', 'NZD', 'CAD', 'CHF', 'SEK', 'NOK', 'DKK', 'ZAR',
];

/** The symbols the quote rules read. The unambiguous ones come from the ONE table (kernel currency-aliases.ts); a bare '$' is USD by decision 64 (the kernel's assumed words), marked as assumed on the reading. */
export const CURRENCY_SYMBOLS: Record<string, string> = {
  ...Object.fromEntries(ASSUMED_CURRENCY_WORDS.filter((a) => a.word === '$').map((a) => [a.word, a.code])),
  ...Object.fromEntries(CURRENCY_ALIASES.filter((a) => ['US$', '€', '£'].includes(a.alias)).map((a) => [a.alias, a.code])),
};

/** A bare '$' in running text: not part of US$, A$, C$, S$, HK$, NZ$ (those are other dollars or named ones). */
export const BARE_DOLLAR = String.raw`(?<![A-Za-z])(?<!(?:${CURRENCIES.filter((c) => c !== 'USD').join('|')})[ \t]*)\$`;   // "CAD $1,450", "SGD $900": the code names the dollar, so this '$' is not bare (W3 review 3.0)

/** A symbol or a code as written, as the 3-letter code. */
export const toIso = (c: string): string => CURRENCY_SYMBOLS[c] ?? c.toUpperCase();

/** The code list as a regex alternation, never matching inside a longer word ("SUSD", "TRYING"). */
export const CURRENCY_ALT = `(?<![A-Za-z])(?:${CURRENCIES.join('|')})(?![A-Za-z])`;

/** "try" is also an English word: only the capitals are a currency. Every other code is read in any case ("usd"). */
export const codeOk = (token: string): boolean => token.toUpperCase() !== 'TRY' || token === 'TRY';

const BARE_ARABIC_DOLLAR_ALL = new RegExp(BARE_ARABIC_DOLLAR.source, 'g');
const BARE_ARABIC_DIRHAM_ALL = new RegExp(BARE_ARABIC_DIRHAM.source, 'g');

/** How people write currencies: "QR 900", "Dhs 500", "US dollars". A bare "riyals" is left alone (Qatari or Saudi: not guessed); a bare English "dollar(s)" is left alone too (many dollars: a person reads it).
 *  A bare dirham (dirham, Dh, Dhs, درهم) becomes AED and a bare Arabic "دولار(ات)" USD by decision 64 (the owner's ruling, round 3.3, for the Arabic words); the reading marks them as assumed (kernel `currencyAssumedIn`). */
export function normaliseCurrencyWords(text: string): string {
  // names with exactly one meaning (RMB, CNH, renminbi, euro, ...): the ONE table in the kernel
  const named = CURRENCY_ALIAS_WORDS.reduce((t, a) => t.replace(a.re, a.code), text);
  return named
    .replace(/\bQ\.?R\.?S?\.?(?= ?\d)|\bqatari riyals?\b/gi, 'QAR').replace(/\bS\.?R\.?(?= ?\d)|\bsaudi riyals?\b/gi, 'SAR')
    .replace(/\b(?:Dhs?\.?(?= ?\d)|(?:uae )?dirhams?\b)/gi, 'AED').replace(/\bUS ?dollars?\b/gi, 'USD')
    // Arabic currency words: a US dollar (named, or bare by decision 64), a dirham (named, or bare by decision 64), a Qatari or a Saudi riyal. A bare "ريال", another country's dollar
    // ("دولار كندي") and the Moroccan dirham ("درهم مغربي") are left alone (more than one meaning, or not the one assumed).
    .replace(/دولار(?:ات)?\s*(?:ال)?(?:أمريكي|امريكي)(?:ة)?/g, 'USD').replace(BARE_ARABIC_DOLLAR_ALL, 'USD')
    .replace(/درهم\s*(?:ال)?(?:إماراتي|اماراتي)/g, 'AED').replace(BARE_ARABIC_DIRHAM_ALL, 'AED').replace(/ريال\s+قطري/g, 'QAR').replace(/ريال\s+سعودي/g, 'SAR');
}
