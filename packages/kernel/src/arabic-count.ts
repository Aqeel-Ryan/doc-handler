// A number before a counted noun, in standard Arabic. Pure and dependency-free on purpose: the web app may not import a server package (tools/dev/check-boundaries.mjs), so apps/web
// imports THIS FILE by a relative path, and the server packages import it from '@spot/kernel'. Same file, same behaviour, in the PDF, the emails and the screens.
//
//   1        -> the singular with "one", no digit        يوم واحد
//   2        -> the dual alone, no digit                  يومين (genitive/accusative, the default) or يومان (nominative)
//   3 to 10  -> the digit and the PLURAL                  3 أيام
//   11 up    -> the digit and the singular ACCUSATIVE     28 يومًا
//   0, negative, a fraction, NaN -> the digit and the plural (never throws)
// The digits stay the Western digits the product already writes in Arabic text.

export type ArCase = 'nominative' | 'genitive' | 'accusative';
export type CountedNoun = 'day' | 'hour' | 'workhour' | 'container' | 'piece' | 'pallet' | 'truck' | 'week' | 'month' | 'partner' | 'reminder' | 'row' | 'question' | 'rfq' | 'draft' | 'mail' | 'quote' | 'option' | 'attempt' | 'source' | 'reply' | 'answer' | 'decision' | 'comparison' | 'assignment' | 'round';

interface NounForms {
  one: string; // "one" of it: يوم واحد
  dualNom: string; dualGen: string;
  plural: string;
  acc: string; // the singular accusative with tanwin, for 11 and above
  en: [string, string]; // English singular, plural
}

export const AR_NOUNS: Record<CountedNoun, NounForms> = {
  day: { one: 'يوم واحد', dualNom: 'يومان', dualGen: 'يومين', plural: 'أيام', acc: 'يومًا', en: ['day', 'days'] },
  hour: { one: 'ساعة واحدة', dualNom: 'ساعتان', dualGen: 'ساعتين', plural: 'ساعات', acc: 'ساعةً', en: ['hour', 'hours'] },
  // "working hour": a construct phrase (ساعة عمل), so the accusative carries a fatha but no tanwin.
  workhour: { one: 'ساعة عمل واحدة', dualNom: 'ساعتا عمل', dualGen: 'ساعتي عمل', plural: 'ساعات عمل', acc: 'ساعةَ عمل', en: ['working hour', 'working hours'] },
  container: { one: 'حاوية واحدة', dualNom: 'حاويتان', dualGen: 'حاويتين', plural: 'حاويات', acc: 'حاويةً', en: ['container', 'containers'] },
  piece: { one: 'قطعة واحدة', dualNom: 'قطعتان', dualGen: 'قطعتين', plural: 'قطع', acc: 'قطعةً', en: ['piece', 'pieces'] },
  pallet: { one: 'منصة واحدة', dualNom: 'منصتان', dualGen: 'منصتين', plural: 'منصات', acc: 'منصةً', en: ['pallet', 'pallets'] },
  truck: { one: 'شاحنة واحدة', dualNom: 'شاحنتان', dualGen: 'شاحنتين', plural: 'شاحنات', acc: 'شاحنةً', en: ['truck', 'trucks'] },
  week: { one: 'أسبوع واحد', dualNom: 'أسبوعان', dualGen: 'أسبوعين', plural: 'أسابيع', acc: 'أسبوعًا', en: ['week', 'weeks'] },
  month: { one: 'شهر واحد', dualNom: 'شهران', dualGen: 'شهرين', plural: 'أشهر', acc: 'شهرًا', en: ['month', 'months'] },
  partner: { one: 'شريك واحد', dualNom: 'شريكان', dualGen: 'شريكين', plural: 'شركاء', acc: 'شريكًا', en: ['partner', 'partners'] },
  reminder: { one: 'تذكير واحد', dualNom: 'تذكيران', dualGen: 'تذكيرين', plural: 'تذكيرات', acc: 'تذكيرًا', en: ['reminder', 'reminders'] },
  row: { one: 'صف واحد', dualNom: 'صفان', dualGen: 'صفين', plural: 'صفوف', acc: 'صفًّا', en: ['row', 'rows'] },
  question: { one: 'سؤال واحد', dualNom: 'سؤالان', dualGen: 'سؤالين', plural: 'أسئلة', acc: 'سؤالًا', en: ['question', 'questions'] },
  rfq: { one: 'طلب تسعير واحد', dualNom: 'طلبا تسعير', dualGen: 'طلبي تسعير', plural: 'طلبات تسعير', acc: 'طلبَ تسعير', en: ['RFQ', 'RFQs'] },
  draft: { one: 'مسودة واحدة', dualNom: 'مسودتان', dualGen: 'مسودتين', plural: 'مسودات', acc: 'مسودةً', en: ['draft', 'drafts'] },
  mail: { one: 'رسالة واحدة', dualNom: 'رسالتان', dualGen: 'رسالتين', plural: 'رسائل', acc: 'رسالةً', en: ['mail', 'mails'] },
  // "quote" is عرض سعر, a construct phrase: the dual drops its nun (عرضا / عرضَي سعر), the plural is عروض أسعار, and from 11 the first word is accusative with a fatha and no tanwin.
  quote: { one: 'عرض سعر واحد', dualNom: 'عرضا سعر', dualGen: 'عرضَي سعر', plural: 'عروض أسعار', acc: 'عرضَ سعر', en: ['quote', 'quotes'] },
  option: { one: 'خيار واحد', dualNom: 'خياران', dualGen: 'خيارين', plural: 'خيارات', acc: 'خيارًا', en: ['option', 'options'] },
  attempt: { one: 'محاولة واحدة', dualNom: 'محاولتان', dualGen: 'محاولتين', plural: 'محاولات', acc: 'محاولةً', en: ['attempt', 'attempts'] },
  reply: { one: 'رد واحد', dualNom: 'ردان', dualGen: 'ردين', plural: 'ردود', acc: 'ردًّا', en: ['reply', 'replies'] },
  answer: { one: 'إجابة واحدة', dualNom: 'إجابتان', dualGen: 'إجابتين', plural: 'إجابات', acc: 'إجابةً', en: ['answer', 'answers'] },
  decision: { one: 'قرار واحد', dualNom: 'قراران', dualGen: 'قرارين', plural: 'قرارات', acc: 'قرارًا', en: ['decision', 'decisions'] },
  comparison: { one: 'مقارنة واحدة', dualNom: 'مقارنتان', dualGen: 'مقارنتين', plural: 'مقارنات', acc: 'مقارنةً', en: ['comparison', 'comparisons'] },
  assignment: { one: 'تكليف واحد', dualNom: 'تكليفان', dualGen: 'تكليفين', plural: 'تكليفات', acc: 'تكليفًا', en: ['assignment', 'assignments'] },
  round: { one: 'جولة واحدة', dualNom: 'جولتان', dualGen: 'جولتين', plural: 'جولات', acc: 'جولةً', en: ['round', 'rounds'] },
  source: { one: 'مصدر واحد', dualNom: 'مصدران', dualGen: 'مصدرين', plural: 'مصادر', acc: 'مصدرًا', en: ['source', 'sources'] },
};

export const isCountedNoun = (s: string): s is CountedNoun => Object.hasOwn(AR_NOUNS, s);

const digits = (n: number): string => (Number.isFinite(n) ? String(n) : '0');

/** `arCount(28, 'day')` -> "28 يومًا". `opts.case` only matters for 2 (the dual): 'nominative' gives يومان, anything else يومين. Never throws. */
export function arCount(n: number, noun: CountedNoun, opts?: { case?: ArCase }): string {
  const f = AR_NOUNS[noun];
  if (!f) return digits(n);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0) return `${digits(n)} ${f.plural}`;
  if (n === 1) return f.one;
  if (n === 2) return opts?.case === 'nominative' ? f.dualNom : f.dualGen;
  if (n >= 3 && n <= 10) return `${n} ${f.plural}`;
  if (n >= 11) return `${n} ${f.acc}`;
  return `${n} ${f.plural}`; // 0
}

/** The English side of the same marker: "1 day", "28 days". */
export function enCount(n: number, noun: CountedNoun): string {
  const f = AR_NOUNS[noun];
  if (!f) return digits(n);
  return `${digits(n)} ${n === 1 ? f.en[0] : f.en[1]}`;
}

/** The count in the reader's language. */
export const countText = (n: number, noun: CountedNoun, lang: 'en' | 'ar', opts?: { case?: ArCase }): string => (lang === 'ar' ? arCount(n, noun, opts) : enCount(n, noun));

/** Strips the vowel marks, so "يومًا" and "يوماً" (the two ways to write the same tanwin) compare equal. */
export const stripTashkeel = (s: string): string => s.replace(/[ً-ْٰ]/g, '');
