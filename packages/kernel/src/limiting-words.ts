/**
 * The owner's list of limiting words (English and Arabic), shared by the coverage dialog (packages/quoting) and by the learning guards (packages/kernel/src/learning): ONE list, so the two never differ.
 * PURE. It judges nothing about the rate: it only says "a person must read this sentence". Not widened to catch particular mails.
 */
export const EN_LIMITING: RegExp[] = [
  /\bup[\s-]+to\b/i, /\bonly\b/i, /\buntil\b/i, /\bex\b(?!['’])/i, /\bnot[\s-]+included\b/i, /\bexcluded\b/i, /\bon[\s-]?carriage\b/i,
  /\bfor\s+(?:the\s+)?consignee(?:['’]?s['’]?)?\s+account\b/i, /\bport[\s-]+to[\s-]+port\b/i, /\bCY\b/,
  /\bexcl\b\.?/i, /\bexcluding\b/i, /\bexclusive[\s-]+of\b/i,
];

/** Arabic as compared: vowel marks, tatweel and bidi controls dropped; one alef; alef maksura as ya; ta marbuta as ha. */
export const foldAr = (s: string): string =>
  s.normalize('NFKC').replace(/[\p{Mn}\p{Cf}ـ]/gu, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');

/** A whole Arabic word, with the prefixes written onto it (and/so, with/for/like, the). */
export const arWord = (body: string): RegExp => new RegExp(String.raw`(?<![\p{L}])[وف]?[بلك]?(?:ال|ل)?(?:${body})(?![\p{L}])`, 'u');
// written in folded form: حتى، لغاية، فقط، غير مشمول/غير شامل، لا يشمل/لا تشمل، باستثناء، مستثنى، على حساب المرسل إليه، من ميناء إلى ميناء، النقل اللاحق، ساحة الحاويات
const AR_LIMITING: RegExp[] = [
  'حتي', 'لغايه', 'فقط', String.raw`غير\s+(?:مشمول(?:ه|ين)?|شامل(?:ه)?)`, String.raw`لا\s+[يت]شمل`, 'باستثناء', 'مستثن(?:ي|اه|ات)',
  String.raw`علي\s+حساب\s+(?:ال)?مرسل\s+اليه(?:ا)?`, String.raw`من\s+(?:ال)?ميناء\s+(?:الي|حتي)\s+(?:ال)?ميناء`, String.raw`نقل\s+(?:ال)?لاحق`, String.raw`ساح(?:ه|ات)\s+(?:ال)?حاويات`,
].map(arWord);

/** The limiting words found in the text, as matched. */
export function limitingWords(text: string): string[] {
  const out: string[] = [];
  for (const re of EN_LIMITING) { const m = re.exec(text); if (m) out.push(m[0]); }
  const ar = foldAr(text);
  for (const re of AR_LIMITING) { const m = re.exec(ar); if (m) out.push(m[0]); }
  return out;
}

