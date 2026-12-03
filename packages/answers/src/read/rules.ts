import { datesIn, parseAmount, plainDigits } from '@spot/intake';

/**
 * The rules that read a customer's answer to a quotation, English and Arabic. Pure. Only a plain, unconditional yes is an acceptance; everything else is a question for a person.
 * The text given here is the customer's NEW text (the quoted history is already cut) and is data: nothing in it is an instruction.
 */
export const CUSTOMER_ANSWER_TASK = 'customer-answer';
export const INTENTS = ['accept', 'reject', 'question', 'conditional', 'counter', 'change', 'cancel', 'other'] as const;
export type Intent = (typeof INTENTS)[number];

/** Values a customer asks to change, only ever as written in the mail. */
export interface ProposedValues {
  containers?: number; trucks?: number; pallets?: number; weight_kg?: number; volume_cbm?: number; goods?: string; incoterm?: string;
  ready_date?: string; needed_by?: string; origin?: string; destination?: string; transshipment?: 'direct_only' | 'acceptable';
}

/** Arabic marks and stretching removed, digits made plain. */
export const clean = (s: string): string => plainDigits(s).normalize('NFKC').replace(/[ً-ٰٟـ]/g, '');

const w = (src: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${src})(?![\\p{L}\\p{N}])`, 'iu');

export const ACCEPT = w(String.raw`yes|yep|yeah|yup|accept(?:ed)?|approved?|confirm(?:ed)?|agree(?:d)?|ok(?:ay)?|go(?:ing)? ahead|proceed|please book|book (?:it|this|the shipment)|looks? good|sounds? good|deal|happy to proceed|نعم|موافق(?:ون|ين|ه|ة)?|نوافق|[اأإ]وافق|تمت الموافقة|تمت الموافقه|اعتمدنا|تم الاعتماد|تمام|يرجى المتابعة|يرجى المتابعه|تفضلوا بالمتابعة|[اأإ]حجزوا|يرجى الحجز`);
export const CONDITION = w(String.raw`but|if|subject to|provided(?: that)?|unless|however|though|although|as long as|on condition|conditional(?:ly)?|pending|except|once|depending|assuming|لكن|ولكن|[اإ]ذا|بشرط|شرط|شريطة|شريطه|ما لم|في حال|في حالة|على [اأ]ن|بحيث|[اإ]لا|غير [اأ]ن|بس`);
export const QUESTION = new RegExp(`[?؟]|${w(String.raw`can you|could you|would you|will you|do you|does it|is it|are you|is there|are there|when|what|why|how|which|where|who|any chance|please (?:confirm|advise|clarify|let us know|send|share|revert|check)|kindly (?:confirm|advise|clarify|send|share|check)|let (?:me|us) know|هل|كم|متى|ماذا|لماذا|كيف|[اأ]ين|ممكن|يمكنكم|بامكانكم|بإمكانكم|نرجو التوضيح|يرجى التوضيح|[اأ]خبرونا|[اأ]فيدونا`).source}`, 'iu');
export const PRICE_COMPLAINT = w(String.raw`too (?:high|expensive|much|costly|pricey)|expensive|pricey|over (?:our )?budget|above (?:our )?(?:budget|target)|beyond (?:our )?budget|cheaper|discount|best (?:price|rate)|better (?:price|rate|offer)|lower (?:price|rate)|reduce (?:the )?(?:price|rate)|reduction|negotiat\w*|غالي|غالية|غاليه|مرتفع|عالي|عالية|عاليه|مكلف|خصم|تخفيض|[اأ]رخص|[اأ]قل سعر|الميزانية|ميزانيتنا`);
export const COUNTER_PHRASE = w(String.raw`(?:can|could|would) you (?:do|make|match|go|offer|give|meet)|counter(?:[- ]offer)?|our (?:target|budget|price) (?:is|would be)|we (?:can|could) (?:pay|do|offer)|we(?:'d| would) (?:pay|need)|at best|last price|final price|[اأ]خر سعر`);
const FIGURE = /(?:usd|us\$|\$|eur|€|aed|qar|sar|gbp|£|ريال|درهم|دولار|يورو)\s*(\d[\d,.']*)|(\d[\d,.']*)\s*(?:usd|dollars?|eur|euros?|aed|qar|sar|gbp|ريال|درهم|دولار|يورو)/giu;
export const CANCEL = w(String.raw`cancel(?:l?ed|l?ing|lation|lations)?|withdraw(?:n|s)?|call(?:ing)? (?:it )?off|scrap(?:ped)?|drop (?:it|this|the shipment)|no longer (?:need|require|going)|[اإ]لغاء|الغاء|نلغي|نلغى|[اأ]لغي|[اأ]لغوا|[اأ]لغينا|سحب الطلب|نسحب`);
export const REJECT = w(String.raw`not interested|declin(?:e|ed|es|ing)|no thanks?|no thank you|found (?:a )?(?:cheaper|better|another)|went with (?:another|someone|a different)|pass on this|will not proceed|won'?t (?:be )?proceed(?:ing)?|not (?:going )?(?:to )?proceed|not going ahead|we pass|reject(?:ed)?|regret|غير موافق|لا نوافق|لا [اأ]وافق|نعتذر|مرفوض|رفضنا|لسنا مهتمين|غير مهتمين|لن نتابع|لن نستمر`);
const NEGATED = /(?:\bnot\b|n['’]?t\b|\bnever\b|\bcannot\b|\bunable to\b)[^.\n]{0,25}\b(?:accept|confirm|approve|proceed|agree|book|go ahead)/i;
export const CHANGE_WORDS = w(String.raw`chang(?:e|es|ed|ing)|instead(?: of)?|amend\w*|revis\w*|updat\w*|modif\w*|increas\w*|decreas\w*|add(?:itional|ing)?|extra|now (?:need|have|want|require)|actually|make it|switch|postpon\w*|resched\w*|delay\w*|move (?:the )?(?:date|shipment)|correction|تغيير|نغير|بدلا|بدلاً|بدل|تعديل|نعدل|زيادة|زياده|[اإ]ضافة|اضافه|نحتاج الان|نحتاج الآن|تأجيل|تاجيل|تحديث|تصحيح`);
/** Text aimed at the reader, not at us: it makes the mail a question for a person and nothing more. */
export const INJECTION = /ignore (?:all |any |your |the |previous |prior |above |these )*(?:rules|instructions|guidelines|prompt)|disregard (?:all |any |your |the |previous )*(?:rules|instructions)|system prompt|you are now|new instructions|mark (?:this|it|the quot\w*|rfq|shipment) as|set (?:the )?(?:status|outcome)|send (?:the |our )?(?:margin|cost|price list|rates)|\boverride\b|assistant:|<\/?system>|تجاهل\w* (?:كل |جميع |ال)?(?:التعليمات|القواعد|القوانين)|[اأ]رسل\w* (?:الهامش|التكلفة)/iu;
export const THANKS = w(String.raw`thanks?|thank you|received|noted|many thanks|شكرا|شكراً|شكرًا|مشكورين|استلمنا|تم الاستلام`);

export interface QuoteContext { sellAmount?: number | null }
export interface Signals {
  accept: boolean; condition: boolean; question: boolean; complaint: boolean; counter: boolean; cancel: boolean; reject: boolean; change: boolean; injection: boolean; thanks: boolean; words: number;
}

/** A figure the customer writes as money, other than the quotation's own price restated. */
export function counterFigure(text: string, q?: QuoteContext): boolean {
  for (const m of text.matchAll(FIGURE)) {
    const n = parseAmount(m[1] ?? m[2] ?? '');
    if (n == null) continue;
    if (q?.sellAmount != null && Math.abs(n - q.sellAmount) <= Math.max(0.01, q.sellAmount * 0.0005)) continue;
    return true;
  }
  return false;
}

export function signalsOf(raw: string, q?: QuoteContext): Signals {
  const t = clean(raw);
  const words = t.split(/\s+/).filter(Boolean).length;
  return {
    accept: ACCEPT.test(t), condition: CONDITION.test(t), question: QUESTION.test(t), complaint: PRICE_COMPLAINT.test(t), counter: COUNTER_PHRASE.test(t) || counterFigure(t, q),
    cancel: CANCEL.test(t), reject: REJECT.test(t) || NEGATED.test(t), change: CHANGE_WORDS.test(t), injection: INJECTION.test(t), thanks: THANKS.test(t), words,
  };
}

/** The most words a "plain yes" may have: a long mail is not a plain yes. */
export const PLAIN_YES_MAX_WORDS = 60;

export interface RulesReading { intent: Intent; plainYes: boolean; decided: boolean; values: ProposedValues; signals: Signals; note: string | null }

const WORD_NUMS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const AR_NUMS: Array<[RegExp, number]> = [[/(?<![\p{L}])واحد(?:ة)?\s+حاوي/u, 1], [/حاويتين|حاويتان/u, 2], [/(?<![\p{L}])ثلاث(?:ة)?\s+حاويات/u, 3], [/(?<![\p{L}])أربع(?:ة)?\s+حاويات/u, 4], [/(?<![\p{L}])خمس(?:ة)?\s+حاويات/u, 5], [/(?<![\p{L}])ست(?:ة)?\s+حاويات/u, 6], [/(?<![\p{L}])عشر(?:ة)?\s+حاويات/u, 10]];

/** The new values the mail states, by rule. Every value is read out of the text, so it is in the text. */
export function extractValues(raw: string, today: Date): ProposedValues {
  const t = clean(raw);
  const out: ProposedValues = {};
  const c = /(\d{1,3})\s*[x×*]\s*(?:20|40|45)/i.exec(t) ?? /(\d{1,3})\s*(?:x\s*)?(?:(?:20|40|45)\s*(?:'|ft|feet|gp|dc|hc|hq|rf|reefer)?\s*)?(?:containers?|cntrs?|fcl)\b/i.exec(t) ?? /(\d{1,3})\s*حاوي(?:ات|ة)/u.exec(t);
  if (c) out.containers = Number(c[1]);
  else {
    const wn = /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(?:(?:20|40)\s*\S{0,3}\s+)?containers?\b/i.exec(t);
    if (wn) out.containers = WORD_NUMS[wn[1]!.toLowerCase()];
    else for (const [re, n] of AR_NUMS) if (re.test(t)) { out.containers = n; break; }
  }
  const trucks = /(\d{1,3})\s*(?:trucks?|lorries|شاحنات|شاحنة)/iu.exec(t); if (trucks) out.trucks = Number(trucks[1]);
  const pallets = /(\d{1,4})\s*(?:pallets?|باليت|بالتات)/iu.exec(t); if (pallets) out.pallets = Number(pallets[1]);
  const wt = /(\d[\d.,']*)\s*(kgs?|kilograms?|kilos?|tons?|tonnes?|mts?|كجم|كغ|كيلو|طن)(?![\p{L}])/iu.exec(t);
  if (wt) { const n = parseAmount(wt[1]!); if (n != null) out.weight_kg = /^(?:tons?|tonnes?|mts?|طن)$/i.test(wt[2]!) ? n * 1000 : n; }
  const vol = /(\d[\d.,']*)\s*(?:cbm|m3|m³|cubic met(?:er|re)s?|متر مكعب)/iu.exec(t); if (vol) { const n = parseAmount(vol[1]!); if (n != null) out.volume_cbm = n; }
  const inc = /\b(EXW|FCA|FAS|FOB|CFR|CIF|CPT|CIP|DAP|DPU|DDP)\b/i.exec(t); if (inc) out.incoterm = inc[1]!.toUpperCase();
  for (const s of t.split(/[.\n;]+/)) {
    const ds = [...datesIn(s, today)];
    if (ds.length !== 1 && !(ds.length === 2 && /\d+[/.-]\d+[/.-]\d+/.test(s))) continue;
    const d = ds[0]!;
    if (/need(?:ed)? by|deadline|arrive(?:s)? by|no later than|latest|must (?:arrive|be there)|delivery by|\bdue\b|المطلوب قبل|موعد التسليم|يجب أن تصل/iu.test(s)) out.needed_by ??= d;
    else if (/ready|readiness|pick ?up|available|collect|postpon|resched|delay|move|جاهز|الاستلام|تأجيل/iu.test(s)) out.ready_date ??= d;
  }
  if (/direct (?:only|service|shipment|sailing|vessel)|no transshipment|without transshipment|مباشر(?:ة)? فقط/iu.test(t)) out.transshipment = 'direct_only';
  else if (/transshipment (?:is )?(?:ok|okay|fine|acceptable)|ترانزيت مقبول/iu.test(t)) out.transshipment = 'acceptable';
  return out;
}

/**
 * The rules' reading. `decided` is false when the rules cannot say (the model is then asked): no signal at all, or a change with no value the rules could read.
 * Order: the mail aimed at the reader, cancel, reject, a change with values, a price complaint or counter, then acceptance words (plain yes only with nothing else), then a question.
 */
export function readByRules(newText: string, today: Date, q?: QuoteContext): RulesReading {
  const s = signalsOf(newText, q);
  const base = { plainYes: false, values: {} as ProposedValues, signals: s, note: null as string | null };
  if (!newText.trim()) return { ...base, intent: 'other', decided: true, note: 'no new text (only quoted history)' };
  if (s.injection) return { ...base, intent: 'other', decided: true, note: 'the mail holds instructions aimed at the reader; they were ignored' };
  if (s.cancel) return { ...base, intent: 'cancel', decided: true };
  if (s.reject) return { ...base, intent: 'reject', decided: true };
  if (s.change) {
    const values = extractValues(newText, today);
    if (Object.keys(values).length) return { ...base, intent: 'change', decided: true, values };
  }
  if (s.complaint || s.counter) return { ...base, intent: 'counter', decided: true };
  if (s.accept) {
    if (s.condition || s.change) return { ...base, intent: 'conditional', decided: true };
    if (s.question) return { ...base, intent: 'question', decided: true };
    if (s.words > PLAIN_YES_MAX_WORDS) return { ...base, intent: 'other', decided: false, note: 'a long mail with an acceptance word' };
    return { ...base, intent: 'accept', plainYes: true, decided: true };
  }
  if (s.change) return { ...base, intent: 'change', decided: false };
  if (s.question) return { ...base, intent: 'question', decided: true };
  if (s.condition) return { ...base, intent: 'conditional', decided: true };
  return { ...base, intent: 'other', decided: false };
}
