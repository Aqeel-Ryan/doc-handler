// Currency names that mean exactly ONE ISO 4217 code, read by rules (no model, no prompt). ONE table: every reader (a partner's quote, a hand-typed price or charge line, a rate sheet, the destination tariff) uses it,
// and docs/records/REVIEW-LATER.md lists the same table (a unit test fails when the two differ). Anything with more than one meaning is NOT here: it stays "not stated" and goes to a person.
export interface CurrencyAlias { alias: string; code: string; why: string }
export interface AmbiguousCurrencyWord { word: string; why: string }

/** Matched as the WHOLE text of a currency field, after trimming, upper-casing and collapsing spaces (so "us dollars" and "US  DOLLARS" are the same). */
export const CURRENCY_ALIASES: readonly CurrencyAlias[] = [
  { alias: 'RMB', code: 'CNY', why: 'the market abbreviation of the renminbi, which is the CNY; no other currency uses it' },
  { alias: 'CNH', code: 'CNY', why: 'the offshore renminbi: the same currency, quoted in the same units; Spot holds CNY only' },
  { alias: 'RENMINBI', code: 'CNY', why: 'the name of the CNY itself' },
  { alias: 'RUR', code: 'RUB', why: 'the code the Russian rouble had before 1998, still written; it means RUB only' },
  { alias: 'US$', code: 'USD', why: 'US$ names the United States; plain $ is not read' },
  { alias: 'USD$', code: 'USD', why: 'the code written with a dollar sign: still USD' },
  { alias: 'US DOLLAR', code: 'USD', why: 'names the United States' },
  { alias: 'US DOLLARS', code: 'USD', why: 'names the United States' },
  { alias: 'UNITED STATES DOLLAR', code: 'USD', why: 'names the United States' },
  { alias: '€', code: 'EUR', why: 'the euro sign: used by the euro only' },
  { alias: 'EURO', code: 'EUR', why: 'the name of the EUR itself' },
  { alias: 'EUROS', code: 'EUR', why: 'the name of the EUR itself' },
  { alias: '£', code: 'GBP', why: 'the pound sign, read as the pound sterling as the owner ruled (the Egyptian and Lebanese pounds are written "E£" or "LL", never the bare sign in a freight quote)' },
  { alias: 'POUND STERLING', code: 'GBP', why: 'names the United Kingdom' },
  { alias: 'STERLING', code: 'GBP', why: 'only the pound sterling is called sterling' },
  { alias: 'UAE DIRHAM', code: 'AED', why: 'names the United Arab Emirates (a bare "dirham" is also the Moroccan one)' },
  { alias: 'UAE DIRHAMS', code: 'AED', why: 'names the United Arab Emirates' },
  { alias: 'QATARI RIYAL', code: 'QAR', why: 'names Qatar (a bare "riyal" is also the Saudi one)' },
  { alias: 'QATARI RIYALS', code: 'QAR', why: 'names Qatar' },
  { alias: 'SAUDI RIYAL', code: 'SAR', why: 'names Saudi Arabia' },
  { alias: 'SAUDI RIYALS', code: 'SAR', why: 'names Saudi Arabia' },
  { alias: 'KUWAITI DINAR', code: 'KWD', why: 'names Kuwait (a bare "dinar" is many currencies)' },
  { alias: 'KUWAITI DINARS', code: 'KWD', why: 'names Kuwait' },
  { alias: 'BAHRAINI DINAR', code: 'BHD', why: 'names Bahrain' },
  { alias: 'BAHRAINI DINARS', code: 'BHD', why: 'names Bahrain' },
  { alias: 'INDIAN RUPEE', code: 'INR', why: 'names India (a bare "rupee" is also the Pakistani, Sri Lankan and other ones)' },
  { alias: 'INDIAN RUPEES', code: 'INR', why: 'names India' },
  { alias: 'SWISS FRANC', code: 'CHF', why: 'names Switzerland (a bare "franc" is many currencies)' },
  { alias: 'SWISS FRANCS', code: 'CHF', why: 'names Switzerland' },
  { alias: 'YEN', code: 'JPY', why: 'the yen is the Japanese currency only' },
  { alias: 'BAHT', code: 'THB', why: 'the baht is the Thai currency only' },
  { alias: 'RINGGIT', code: 'MYR', why: 'the ringgit is the Malaysian currency only' },
  { alias: 'RAND', code: 'ZAR', why: 'the rand is the South African currency only' },
];

/**
 * Read with an ASSUMPTION (decision 64, 8 Dec 2026): a bare '$' is read as USD and a bare "dirham" as AED, in EVERY reader (a partner's mail, a model's or a person's currency field, a sheet, the tariff).
 * The owner's ruling (round 3.3): the bare Arabic words "دولار" / "دولارات" (without "أمريكي") and "درهم" (without "إماراتي") are read the same way. `shown` is the word as written (the mark reads "read from دولار").
 * The price shows it as assumed ("read from $") beside the figure; the currency stays editable and no extra click is asked. "US$", "USD$" and "UAE dirham" name the country and are plain aliases (not assumed).
 */
export interface AssumedCurrencyWord { word: string; code: string; shown: string; why: string }
export const ASSUMED_CURRENCY_WORDS: readonly AssumedCurrencyWord[] = [
  { word: '$', code: 'USD', shown: '$', why: 'decision 64: a bare dollar sign is read as the US dollar and shown as assumed' },
  { word: 'DIRHAM', code: 'AED', shown: 'dirham', why: 'decision 64: a bare dirham is read as the UAE dirham and shown as assumed' },
  { word: 'DIRHAMS', code: 'AED', shown: 'dirham', why: 'decision 64: a bare dirham is read as the UAE dirham and shown as assumed' },
  { word: 'DH', code: 'AED', shown: 'dirham', why: 'decision 64: the dirham abbreviation, read as the UAE dirham and shown as assumed' },
  { word: 'DHS', code: 'AED', shown: 'dirham', why: 'decision 64: the dirham abbreviation, read as the UAE dirham and shown as assumed' },
  { word: 'درهم', code: 'AED', shown: 'درهم', why: 'decision 64: the Arabic word for dirham, read as the UAE dirham and shown as assumed' },
  { word: 'دولار', code: 'USD', shown: 'دولار', why: 'decision 64 (owner, 3.3): the Arabic word for dollar, read like a bare $ as the US dollar and shown as assumed' },
  { word: 'دولارات', code: 'USD', shown: 'دولارات', why: 'decision 64 (owner, 3.3): the Arabic plural of dollar, read like a bare $ as the US dollar and shown as assumed' },
];

/** Never read (more than one meaning): in every reader these words stay as written and are refused or left "not stated", so a person sets the currency. The test keeps this list, the aliases and the assumed words apart. */
export const AMBIGUOUS_CURRENCY_WORDS: readonly AmbiguousCurrencyWord[] = [
  { word: 'DOLLAR', why: 'many dollars' },
  { word: 'DOLLARS', why: 'many dollars' },
  { word: 'RIYAL', why: 'Qatari, Saudi and others' },
  { word: 'RIYALS', why: 'Qatari, Saudi and others' },
  { word: 'RIAL', why: 'Omani, Iranian and Yemeni' },
  { word: 'RUPEE', why: 'Indian, Pakistani, Sri Lankan, Nepali and others' },
  { word: 'RUPEES', why: 'Indian, Pakistani, Sri Lankan, Nepali and others' },
  { word: 'PESO', why: 'Mexican, Philippine, Argentine and others' },
  { word: 'PESOS', why: 'Mexican, Philippine, Argentine and others' },
  { word: 'KRONA', why: 'Swedish and Icelandic' },
  { word: 'KRONE', why: 'Norwegian and Danish' },
  { word: 'FRANC', why: 'Swiss, CFA and others' },
  { word: 'FRANCS', why: 'Swiss, CFA and others' },
  { word: 'DINAR', why: 'Kuwaiti, Bahraini, Jordanian, Iraqi and others' },
  { word: 'DINARS', why: 'Kuwaiti, Bahraini, Jordanian, Iraqi and others' },
  { word: 'YUAN', why: 'the Chinese CNY, but also said of the Taiwanese dollar; a wrong guess is a wrong price, so a person reads it (the owner may move it into the table)' },
  { word: 'POUND', why: 'sterling, Egyptian, Lebanese and others' },
  { word: 'POUNDS', why: 'sterling, Egyptian, Lebanese and others' },
  { word: 'RUBLE', why: 'Russian and Belarusian' },
  { word: 'ROUBLE', why: 'Russian and Belarusian' },
  { word: 'LIRA', why: 'Turkish, Lebanese, Syrian and others' },
  { word: 'WON', why: 'South and North Korean' },
  { word: '¥', why: 'the yen and the yuan share the sign' },
];

const squash = (s: string) => s.trim().replace(/\s+/g, ' ').toUpperCase();
const TABLE: ReadonlyMap<string, CurrencyAlias> = new Map(CURRENCY_ALIASES.map((a) => [a.alias, a]));

/** The alias a currency field is written as, or null (a three-letter code, an ambiguous word and anything else are not aliases). */
export function currencyAlias(text: string | null | undefined): CurrencyAlias | null {
  return typeof text === 'string' ? TABLE.get(squash(text)) ?? null : null;
}

/**
 * What a currency field says, as the text to check: the ISO code when the field is an unambiguous alias, otherwise the text trimmed and upper-cased, unchanged ("$", "DOLLAR" and "XYZ" come back as they are,
 * so the caller's own check refuses or hands them to a person exactly as before). Never guesses.
 */
export function canonicalCurrency(text: string | null | undefined): string {
  return readCurrencyField(text).code;
}

const ASSUMED: ReadonlyMap<string, AssumedCurrencyWord> = new Map(ASSUMED_CURRENCY_WORDS.map((a) => [a.word, a]));

/** A currency field as a code, and what it was ASSUMED from ('$', 'dirham', 'دولار', 'درهم', decision 64) or null when the field named the currency itself. Never guesses anything else. */
export function readCurrencyField(text: string | null | undefined): { code: string; assumedFrom: string | null } {
  if (typeof text !== 'string') return { code: '', assumedFrom: null };
  const alias = currencyAlias(text);
  if (alias) return { code: alias.code, assumedFrom: null };
  const a = ASSUMED.get(squash(text).replace(/\.$/, ''));
  if (a) return { code: a.code, assumedFrom: a.shown };
  return { code: text.trim().toUpperCase(), assumedFrom: null };
}

/** A bare Arabic "dollar(s)" in running text: not followed by "أمريكي" (that names the US dollar) nor by another country's adjective (a Canadian, Australian ... dollar is not read). */
export const BARE_ARABIC_DOLLAR = /دولار(?:ات)?(?!\s*(?:ال)?(?:أمريكي|امريكي|كندي|أسترالي|استرالي|سنغافوري|نيوزيلندي|هونغ\s*كونغ|هونج\s*كونج|تايواني))/;
/** A bare Arabic "dirham" in running text: not followed by "إماراتي" (that names the UAE dirham) nor "مغربي" (the Moroccan one is not read). */
export const BARE_ARABIC_DIRHAM = /درهم(?!\s*(?:ال)?(?:إماراتي|اماراتي|مغربي))/;

/**
 * In running text (a partner's mail): what a figure in `code` was assumed from, or null. USD is assumed when the text has a bare '$' (not US$, A$, C$, HK$ ...) or a bare دولار, and never names USD
 * itself (the code, US$, "US dollar(s)", دولار أمريكي); AED when the text has a bare dirham (dirham, Dh, Dhs, درهم) and never names AED itself (the code, "UAE dirham", درهم إماراتي).
 * The Arabic words are returned as written ("دولار", "دولارات", "درهم"), so the mark reads "read from دولار".
 */
export function currencyAssumedIn(text: string, code: string): string | null {
  if (code === 'USD') {
    if (/(?<![A-Za-z])USD(?![A-Za-z])|US\s?\$|\bUS\s*dollars?\b|United\s+States\s+dollars?|دولار(?:ات)?\s*(?:ال)?(?:أمريكي|امريكي)/i.test(text)) return null;
    if (/(?<![A-Za-z])\$/.test(text)) return '$';
    const ar = BARE_ARABIC_DOLLAR.exec(text);
    return ar ? ar[0] : null;
  }
  if (code === 'AED') {
    if (/(?<![A-Za-z])AED(?![A-Za-z])|\bUAE\s+dirhams?\b|درهم\s*(?:ال)?(?:إماراتي|اماراتي)/i.test(text)) return null;
    if (/\bdirhams?\b|\bDhs?\.?(?=\s?\d)|(?<=\d\s?)Dhs?\b/i.test(text)) return 'dirham';
    const ar = BARE_ARABIC_DIRHAM.exec(text);
    return ar ? ar[0] : null;
  }
  return null;
}

/** Alias WORDS found inside running text (a partner's mail), as [pattern, code]: only the alphabetic aliases, each matched as a whole word. The symbols are read by the quote reader's own symbol rules. */
export const CURRENCY_ALIAS_WORDS: ReadonlyArray<{ re: RegExp; code: string }> = CURRENCY_ALIASES
  .filter((a) => /^[A-Z ]+$/.test(a.alias) && a.alias.length >= 3 && !['STERLING', 'YEN', 'BAHT', 'RINGGIT', 'RAND'].includes(a.alias))
  .map((a) => {
    const w = a.alias.replace(/ /g, '\\s+');
    // CNH and EURO(S) are ordinary letters in running text ("the Euro zone", an abbreviation): read only NEXT TO A FIGURE ("CNH 5,200", "1,150 euros")
    const nearFigure = ['CNH', 'EURO', 'EUROS'].includes(a.alias);
    const re = nearFigure ? new RegExp(`(?<![A-Za-z])${w}(?![A-Za-z])(?=[ \\t]{0,3}\\d)|(?<=\\d[ \\t]{0,3})(?<![A-Za-z])${w}(?![A-Za-z])`, 'gi') : new RegExp(`(?<![A-Za-z])${w}(?![A-Za-z])`, 'gi');
    return { re, code: a.code };
  });
