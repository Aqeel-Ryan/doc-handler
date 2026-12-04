/**
 * The Arabic vocabulary of the check ("every value must appear in the mail"). Pure. Listed word by word in docs/records/ARABIC-GROUNDING.md.
 * Only what the sentence STATES counts: a dual says two of its noun, a plain plural says no number, "by sea" or "by road" says neither full nor part load.
 * Every pattern is written in folded form (see foldArabic).
 */

/** Vowel marks, tatweel and bidi controls dropped; one alef; alef maksura as ya; ta marbuta as ha; Arabic-Indic digits as plain ones. */
export const foldArabic = (s: string): string =>
  s.normalize('NFKC').replace(/[\p{Mn}\p{Cf}ـ]/gu, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/[٠-٩]/g, (c) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c)));

/** A whole word, with the prefixes written onto it (and/so, with/for, the). */
const word = (body: string): RegExp => new RegExp(String.raw`(?<![\p{L}])[وف]?[بل]?(?:ال|ل)?(?:${body})(?![\p{L}])`, 'u');

/** A "برادة" is a refrigerated truck; "برادة حديد" / "برادة خشب" are filings and sawdust. */
const REEFER_TRUCK = String.raw`براد(?:ه|ات)(?!\s+(?:ال)?(?:حديد|خشب|معادن|نحاس|المنيوم))|برادتين|برادتان`;

export type ArMode = 'FCL' | 'LCL' | 'AIR' | 'FTL' | 'LTL';
const MODE: Record<ArMode, RegExp> = {
  FCL: word('حاويه|حاويات|حاويتين|حاويتان|كونتينر|كونتينير|كونتينرات|كونتينرين'),
  LCL: word('تجميع|تجميعي'),
  AIR: word('بالجو|جوا|جويه|طائره'),
  FTL: word(`تريلا|تريله|تريلات|تريلتين|تريلتان|${REEFER_TRUCK}`),
  LTL: word('تجميع|تجميعي|طبليه|طبليات|طبليتين|طبليتان|منصتين|منصتان'),
};
export const arabicModeStated = (mode: ArMode, text: string): boolean => MODE[mode].test(foldArabic(text));

export const arabicReeferStated = (text: string): boolean => word(REEFER_TRUCK).test(foldArabic(text));

// ── equipment: a container size AND kind stated together ──
const SIZE = String.raw`(?<!\d)(20|40|45)(?!\d)(?:\s*(?:قدم|اقدام))?`;
const KINDS: Array<[string, string]> = [
  ['HC', String.raw`هاي\s*كيوب|مرتفعه|عاليه`],
  ['RF', String.raw`مبرده|مبرد`],
  ['GP', String.raw`ستاندرد|ستاندارد|قياسيه|عاديه`],
  ['OT', String.raw`مفتوحه\s+(?:السقف|من\s+(?:ال)?اعلي)`],
];
const CONTAINER = String.raw`(?:حاويه|حاويات|حاويتين|حاويتان|كونتينر|كونتينير|كونتينرات)`;
/** The container size-and-kind codes ("40HC") the Arabic words state. A size alone, or a kind alone, states none. */
export function arabicContainerTypes(text: string): Set<string> {
  const t = foldArabic(text);
  const out = new Set<string>();
  for (const [code, words] of KINDS) {
    const kind = String.raw`(?:ال)?(?:${words})(?![\p{L}])`;
    // "40 قدم هاي كيوب", "40 هاي كيوب", "40 قدم من نوع مبرده"
    for (const m of t.matchAll(new RegExp(String.raw`${SIZE}\s*(?:من\s+(?:ال)?نوع\s+)?${kind}`, 'gu'))) out.add(`${m[1]}${code}`);
    // "حاويه مبرده 40 قدم", "حاويه هاي كيوب مقاس 40"
    for (const m of t.matchAll(new RegExp(String.raw`${CONTAINER}\s+${kind}\s*(?:(?:بحجم|مقاس|قياس)\s*)?${SIZE}`, 'gu'))) out.add(`${m[1]}${code}`);
  }
  return out;
}

// ── counts ──
const number = (body: string): RegExp => new RegExp(String.raw`(?<![\p{L}])[وفب]?(?:${body})(?![\p{L}])`, 'u');
const UNITS_AR = String.raw`(?:واحد|احد|احدي|اثنا|اثني|اثنتا|اثنتي|ثلاثه?|اربعه?|خمسه?|سته?|سبعه?|ثمانيه?|ثمان|تسعه?)`;
/** "خمسه عشر" and "خمسه وعشرين" are not five and not ten: taken out before the single words are looked for. */
const COMPOUND = new RegExp(String.raw`(?<![\p{L}])[وفب]?${UNITS_AR}\s+(?:عشره?|و\s*(?:عشرين|عشرون|ثلاثين|ثلاثون|اربعين|اربعون|خمسين|خمسون|ستين|ستون|سبعين|سبعون|ثمانين|ثمانون|تسعين|تسعون)|مي?ا?ئه)(?![\p{L}])`, 'gu');
const NUMBERS: Array<[string, number]> = [
  ['واحد|واحده', 1], ['اثنان|اثنين|اثنتين|اثنتان', 2], ['ثلاث|ثلاثه', 3], ['اربع|اربعه', 4], ['خمس|خمسه', 5], ['ست|سته', 6], ['سبع|سبعه', 7],
  ['ثمان|ثماني|ثمانيه', 8], ['تسع|تسعه', 9], ['عشر|عشره', 10],
];
/** The figures the Arabic number words of the text stand for (1 to 12). */
export function arabicNumberWords(text: string): Set<number> {
  const t = foldArabic(text);
  const out = new Set<number>();
  if (number(String.raw`(?:احد\s+عشر|احدي\s+عشره)`).test(t)) out.add(11);
  if (number(String.raw`(?:اثنا|اثني|اثنتا|اثنتي)\s+(?:عشر|عشره)`).test(t)) out.add(12);
  const rest = t.replace(COMPOUND, ' | ');
  for (const [words, n] of NUMBERS) if (number(`(?:${words})`).test(rest)) out.add(n);
  return out;
}

export type CountNoun = 'container' | 'truck' | 'pallet' | 'piece';
const DUALS: Record<CountNoun, RegExp> = {
  container: word('حاويتين|حاويتان|كونتينرين|كونتينران'),
  truck: word('شاحنتين|شاحنتان|تريلتين|تريلتان|برادتين|برادتان'),
  pallet: word('منصتين|منصتان|طبليتين|طبليتان'),
  piece: word('قطعتين|قطعتان|طردين|طردان|صندوقين|صندوقان|كرتونتين|كرتونتان'),
};
/** A dual noun states two of THAT noun. Without a noun, any of them. */
export const arabicDualStated = (text: string, noun?: CountNoun): boolean => {
  const t = foldArabic(text);
  return (noun ? [DUALS[noun]] : Object.values(DUALS)).some((re) => re.test(t));
};

/** The number of days stated in words: "يومين" is 2, "خمسه ايام" is 5, "يوم واحد" is 1. A week is not turned into days. */
export function arabicDaysStated(text: string): Set<number> {
  const t = foldArabic(text);
  const out = new Set<number>();
  if (word('يومين|يومان').test(t)) out.add(2);
  if (number(String.raw`يوم\s+واحد`).test(t)) out.add(1);
  for (const m of t.matchAll(new RegExp(String.raw`((?<![\p{L}])[\p{L}]+(?:\s+عشره?)?)\s+(?:ايام|يوما|يوم)(?![\p{L}])`, 'gu'))) for (const n of arabicNumberWords(m[1]!)) out.add(n);
  return out;
}

// ── dates ──
/** The months as written: the transliterated Gregorian names and the Levantine ones. */
const MONTHS_AR: Array<[string, string]> = [
  ['يناير|كانون\\s+(?:ال)?ثاني', 'Jan'], ['فبراير|شباط', 'Feb'], ['مارس|اذار', 'Mar'], ['ابريل|نيسان', 'Apr'], ['مايو|ايار', 'May'], ['يونيو|يونيه|حزيران', 'Jun'],
  ['يوليو|يوليه|تموز', 'Jul'], ['اغسطس|اب', 'Aug'], ['سبتمبر|ايلول', 'Sep'], ['اكتوبر|تشرين\\s+(?:ال)?اول', 'Oct'], ['نوفمبر|تشرين\\s+(?:ال)?ثاني', 'Nov'], ['ديسمبر|كانون\\s+(?:ال)?اول', 'Dec'],
];
/** Every "day month [year]" and "end of month" written with an Arabic month name, rewritten in English for the one date reader. A month with no day states no date. */
export function arabicDates(text: string): string[] {
  const t = foldArabic(text);
  const out: string[] = [];
  const year = String.raw`(?:\s*[,،/-]?\s*(?:من\s+)?(?:(?:سنه|عام)\s+)?(\d{4}))?`;
  for (const [names, en] of MONTHS_AR) {
    const month = String.raw`(?:شهر\s+)?(?:${names})(?![\p{L}])`;
    for (const m of t.matchAll(new RegExp(String.raw`(?<![\d.,])(\d{1,2})\s*[/-]?\s*(?:من\s+)?${month}${year}`, 'gu'))) out.push(`${m[1]} ${en}${m[2] ? ` ${m[2]}` : ''}`);
    for (const m of t.matchAll(new RegExp(String.raw`(?<![\p{L}])[وبلف]?(?:نهايه|اخر|اواخر)\s+${month}${year}`, 'gu'))) out.push(`end of ${en}${m[1] ? ` ${m[1]}` : ''}`);
  }
  return out;
}
