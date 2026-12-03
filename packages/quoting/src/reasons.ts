import { arCount, enCount } from '@spot/kernel';

/**
 * The sentences of the comparison and the quotation draft, written AT DISPLAY TIME in the reader's language from a stored CODE and its PARAMS. PURE: no database.
 * The rows keep a code, its params and (for old readers only) an English sentence; nothing relies on that sentence. A code this file does not know gives null, and the caller then shows the stored text.
 * The Arabic is AI-written, short and plain.
 */
export type ReasonLang = 'en' | 'ar';
export type ReasonParams = Record<string, string | undefined> | null | undefined;

/** Where the "Add the rate" sentence points: the page of exchange rates. */
export const EXCHANGE_RATES_PATH = '/exchange-rates';
export const EXCHANGE_RATES_PAGE: Record<ReasonLang, string> = { en: 'Exchange rates page', ar: 'صفحة أسعار الصرف' };

const PART: Record<string, { en: string; ar: string }> = {
  origin: { en: 'origin charges', ar: 'رسوم المنشأ' },
  freight: { en: 'freight', ar: 'أجرة الشحن' },
  destination: { en: 'destination charges', ar: 'رسوم الوجهة' },
};
const part = (c: string | undefined, lang: ReasonLang): string => (PART[c ?? ''] ?? PART.freight!)[lang];
const count = (n: string | undefined, lang: ReasonLang): string => { const v = Number(n); return lang === 'ar' ? arCount(v, 'day') : enCount(v, 'day'); };

type Make = (p: Record<string, string>, l: ReasonLang) => string | null;
const pick = (l: ReasonLang, en: string, ar: string): string => (l === 'ar' ? ar : en);

/** Every code the compare, tariff, exchange-rate and quotation code stores, with its sentence in both languages. */
const SENTENCES: Record<string, Make> = {
  part_missing: (p, l) => {
    if (!PART[p.component ?? '']) return null;
    const first = pick(l, `Nobody priced the ${part(p.component, l)}, and under ${p.incoterm || 'this Incoterm'} it is ours to pay.`, `لم يسعّر أحد ${part(p.component, l)}، وبموجب ${p.incoterm || 'هذا الشرط'} علينا دفعه.`);
    if (p.component === 'destination' && p.tariff === 'unpriced') return `${first} ${pick(l, `Our tariff has a line that cannot be worked out for this shipment: ${p.lines ?? ''}.`, `في تعرفتنا بند لا يمكن حسابه لهذه الشحنة: ${p.lines ?? ''}.`)}`;
    if (p.component === 'destination') return `${first} ${pick(l, 'No tariff line matches this port, mode and size.', 'لا يوجد بند في التعرفة يطابق هذا الميناء وهذا النمط وهذا الحجم.')}`;
    return first;
  },
  no_rate: (p, l) => {
    if (p.source === 'tariff') return pick(l, `No exchange rate from ${p.from} to ${p.to}, so our destination tariff cannot be priced in ${p.to}. Add the rate on the ${EXCHANGE_RATES_PAGE.en}.`, `لا يوجد سعر صرف من ${p.from} إلى ${p.to}، فلا يمكن تسعير تعرفة الوجهة لدينا بعملة ${p.to}. أضيفوا السعر في ${EXCHANGE_RATES_PAGE.ar}.`);
    return pick(l, `No exchange rate from ${p.from} to ${p.to}, so the ${part(p.component, l)} cannot be priced in ${p.to}. Add the rate on the ${EXCHANGE_RATES_PAGE.en}.`, `لا يوجد سعر صرف من ${p.from} إلى ${p.to}، فلا يمكن تسعير ${part(p.component, l)} بعملة ${p.to}. أضيفوا السعر في ${EXCHANGE_RATES_PAGE.ar}.`);
  },
  freight_unpriced: (_p, l) => pick(l, 'The freight cannot be priced: the partner’s unit price cannot be worked out for this shipment. Check the quote.', 'لا يمكن تسعير الشحن: تعذّر حساب سعر وحدة الشريك لهذه الشحنة. راجعوا العرض.'),
  ask_what_to_price: (_p, l) => pick(l, 'Under EXW the seller has nothing of transport to pay: ask the customer what they want priced.', 'في شرط EXW لا يدفع البائع شيئاً من النقل: اسألوا العميل عمّا يريد تسعيره.'),
  stops_short: (p, l) => {
    const d = p.dest ?? '';
    if (p.limited) return p.said ? pick(l, `The partner says the rate is limited (“${p.said}”), so it stops short of ${d}.`, `يقول الشريك إن السعر محدود («${p.said}»)، لذا ينتهي قبل ${d}.`) : pick(l, `The partner says the rate is limited, so it stops short of ${d}.`, `يقول الشريك إن السعر محدود، لذا ينتهي قبل ${d}.`);
    if (p.stops) return pick(l, `The rate stops at ${p.stops}, short of ${d}.`, `ينتهي السعر عند ${p.stops}، قبل ${d}.`);
    if (p.said) return pick(l, `The partner says delivery is not covered (“${p.said}”), so the rate stops short of ${d}.`, `يقول الشريك إن التسليم غير مشمول («${p.said}»)، لذا ينتهي السعر قبل ${d}.`);
    return p.kind === 'airport' ? pick(l, `The rate ends at the airport, and ${d} is not an airport.`, `ينتهي السعر عند المطار، و${d} ليس مطاراً.`) : pick(l, `The rate ends at the port, and ${d} is not a port.`, `ينتهي السعر عند الميناء، و${d} ليس ميناءً.`);
  },
  expired: (p, l) => pick(l, `The quote expired on ${p.date ?? ''}.`, `انتهت صلاحية العرض في ${p.date ?? ''}.`),
  leaves_early: (p, l) => pick(l, `It leaves on ${p.etd ?? ''}, before the cargo is ready on ${p.ready ?? ''}.`, `يغادر في ${p.etd ?? ''}، قبل جاهزية البضاعة في ${p.ready ?? ''}.`),
  arrives_late: (p, l) => pick(l, `It arrives about ${p.arrival ?? ''}, after the ${p.needed ?? ''} the customer needs it by.`, `يصل نحو ${p.arrival ?? ''}، بعد ${p.needed ?? ''} الذي يحتاجه العميل قبله.`),
  via_hub_direct_only: (p, l) => (p.port ? pick(l, `It goes via ${p.port}, and the customer asked for a direct service.`, `يمر عبر ${p.port}، وقد طلب العميل خدمة مباشرة.`) : pick(l, 'It goes via a hub, and the customer asked for a direct service.', 'يمر عبر ميناء تحويل، وقد طلب العميل خدمة مباشرة.')),
  routing_not_stated: (_p, l) => pick(l, 'The partner did not say whether it is direct, and the customer asked for a direct service.', 'لم يذكر الشريك إن كانت الخدمة مباشرة، وقد طلب العميل خدمة مباشرة.'),
  // the sender's own warning is the partner's words (shown as they are in the list of warnings); here is the sentence for why the option is not the suggestion
  sender_warning: (p, l) => (p.warning ? pick(l, `Its sender warns about it (“${p.warning}”), so it is never the suggestion: read their mail first.`, `يحذّر مرسله منه («${p.warning}»)، لذا لا يُقترح أبداً: اقرؤوا بريدهم أولاً.`) : null),
  dearer: (p, l) => pick(l, `Dearer by ${p.currency ?? ''} ${p.amount ?? ''}.`, `أغلى بمقدار ${p.currency ?? ''} ${p.amount ?? ''}.`),
  longer_transit: (_p, l) => pick(l, 'The same price as the suggestion, with a longer or unstated transit time.', 'السعر نفسه كالمقترح، مع مدة عبور أطول أو غير مذكورة.'),
  same_as_suggestion: (_p, l) => pick(l, 'The same price and transit time as the suggestion.', 'السعر ومدة العبور نفسهما كالمقترح.'),
  no_suggestion: (_p, l) => pick(l, 'Nothing is suggested: every option that fits carries a warning from its own sender.', 'لا شيء مقترح: كل عرض مناسب يحمل تحذيراً من مرسله.'),
  coverage_not_stated: (_p, l) => pick(l, 'Coverage not stated (taken as the lane asked)', 'التغطية غير مذكورة (تُؤخذ كما طلب المسار)'),
  low_certainty: (_p, l) => pick(l, 'The price was read with low certainty: check the partner’s mail.', 'قُرئ السعر بثقة منخفضة: راجعوا بريد الشريك.'),
  fx_stale: (p, l) => {
    const pairs = (p.pairs ?? '').split(',').filter(Boolean);
    if (pairs.length === 1) { const [a, b] = pairs[0]!.split('>'); return pick(l, `Exchange rate ${a} to ${b} is ${count(p.age_days, l)} old (limit ${p.max_age_days ?? ''}): check it.`, `سعر الصرف من ${a} إلى ${b} مضى عليه ${count(p.age_days, l)} (الحد ${p.max_age_days ?? ''}): راجعوه.`); }
    const list = pairs.map((x) => x.replace('>', ' to ')).join(', ');
    return pick(l, `Exchange rates ${list} are older than the limit of ${count(p.max_age_days, l)}: check them.`, `أسعار الصرف ${pairs.map((x) => x.replace('>', ' إلى ')).join('، ')} أقدم من الحد المسموح وهو ${count(p.max_age_days, l)}: راجعوها.`);
  },
  capped: (p, l) => pick(l, `Only ${p.max ?? ''} partner quotes are compared (the most recent ones); ${p.left ?? ''} older ones were left out.`, `تُقارن ${p.max ?? ''} أسعار فقط من الشركاء (الأحدث)، واستُبعد ${p.left ?? ''} من الأقدم.`),
  no_quotes: (_p, l) => pick(l, 'No partner has sent a price that can be compared yet.', 'لم يرسل أي شريك سعراً يمكن مقارنته بعد.'),
};

/** The codes with a sentence here. */
export const REASON_CODES: readonly string[] = Object.keys(SENTENCES);
/** Codes that carry someone else's words (the partner's own note, a charge reader's note): shown as they are, never re-worded. */
export const WORDS_AS_STORED_CODES: readonly string[] = ['charge_note', 'not_included'];

/** The sentence for a stored code in the reader's language; null when the code is not known (or its params are not enough): the caller shows the stored text. */
export function reasonText(code: string, params: ReasonParams, lang: ReasonLang): string | null {
  const make = Object.hasOwn(SENTENCES, code) ? SENTENCES[code] : undefined;
  if (!make) return null;
  const p: Record<string, string> = {};
  for (const [k, v] of Object.entries(params ?? {})) if (v != null) p[k] = String(v);
  return make(p, lang === 'ar' ? 'ar' : 'en');
}

/** The page a reason points at (the "Add the rate" sentence points at the exchange rates), with the words inside its sentence that are the link. */
export function reasonLink(code: string, lang: ReasonLang): { href: string; label: string } | null {
  return code === 'no_rate' ? { href: EXCHANGE_RATES_PATH, label: EXCHANGE_RATES_PAGE[lang === 'ar' ? 'ar' : 'en'] } : null;
}

/** A stored reason, shown: its code, component and params as stored, `text` in the reader's language (the stored text only for a code that is not known), and a link when the sentence has one. */
export function localizeReason<T extends { code: string; text?: string; params?: Record<string, string> | undefined }>(r: T, lang: ReasonLang): T & { text: string; link?: { href: string; label: string } } {
  const t = reasonText(r.code, r.params, lang);
  const link = t != null ? reasonLink(r.code, lang) : null;
  return { ...r, text: t ?? r.text ?? '', ...(link ? { link } : {}) };
}
