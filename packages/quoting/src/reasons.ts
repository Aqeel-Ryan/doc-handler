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

/** The quantity a charge line needs and the RFQ does not state (code word of `charge_qty_missing`). */
const QTY_WORDS: Record<string, { en: string; ar: string }> = {
  container_count: { en: 'container count', ar: 'عدد الحاويات' },
  weight: { en: 'weight', ar: 'الوزن' },
  truck_count: { en: 'truck count', ar: 'عدد الشاحنات' },
  pallet_count: { en: 'pallet count', ar: 'عدد المنصات' },
  volume: { en: 'volume', ar: 'الحجم' },
  volume_and_weight: { en: 'volume and no weight', ar: 'الحجم ولا الوزن' },
  volume_or_weight: { en: 'volume or weight', ar: 'الحجم أو الوزن' },   // notes stored before the ruling of 2026-12-08
};
/** "the RFQ has no pallet count" in either language (the tariff's unpriced lines, the charge notes). Null for a word this file does not know. */
export function missingQuantityText(what: string | undefined, lang: ReasonLang): string | null {
  const w = QTY_WORDS[what ?? ''];
  return w ? pick(lang, `the RFQ has no ${w.en}`, `لا يذكر الطلب ${w.ar}`) : null;
}

/** Every code the compare, tariff, exchange-rate and quotation code stores, with its sentence in both languages. */
const SENTENCES: Record<string, Make> = {
  part_missing: (p, l) => {
    if (!PART[p.component ?? '']) return null;
    const first = pick(l, `Nobody priced the ${part(p.component, l)}, and under ${p.incoterm || 'this Incoterm'} it is ours to pay.`, `لم يسعّر أحد ${part(p.component, l)}، وبموجب ${p.incoterm || 'هذا الشرط'} علينا دفعه.`);
    if (p.component === 'destination' && p.tariff === 'unpriced') return `${first} ${pick(l, `Our tariff has a line that cannot be worked out for this shipment: ${p.lines ?? ''}.`, `في تعرفتنا بند لا يمكن حسابه لهذه الشحنة: ${p.lines_ar ?? p.lines ?? ''}.`)}`;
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
    if (p.by === 'coordinator') return pick(l, `A coordinator says the rate does not cover delivery to ${d}.`, `يقول أحد المنسقين إن السعر لا يشمل التوصيل إلى ${d}.`);
    if (p.said) return pick(l, `The partner says delivery is not covered (“${p.said}”), so the rate stops short of ${d}.`, `يقول الشريك إن التسليم غير مشمول («${p.said}»)، لذا ينتهي السعر قبل ${d}.`);
    return p.kind === 'airport' ? pick(l, `The rate ends at the airport, and ${d} is not an airport.`, `ينتهي السعر عند المطار، و${d} ليس مطاراً.`) : pick(l, `The rate ends at the port, and ${d} is not a port.`, `ينتهي السعر عند الميناء، و${d} ليس ميناءً.`);
  },
  // round 5.0 (DESTINATION-CHARGES.md rows R, Q): the partner says nothing of the destination charges; the person says which on choosing
  dest_charges_ask: (p, l) => (p.dest ? pick(l, `The partner’s price does not say whether destination charges at ${p.dest} are included: say which when you choose it.`, `لا يذكر سعر الشريك إن كانت رسوم الوجهة في ${p.dest} مشمولة: حدّدوا ذلك عند اختياره.`)
    : pick(l, 'The partner’s price does not say whether the destination charges are included: say which when you choose it.', 'لا يذكر سعر الشريك إن كانت رسوم الوجهة مشمولة: حدّدوا ذلك عند اختياره.')),
  // round 5.0 (DESTINATION-CHARGES.md rows S3, S4): the partner says the destination charges where its rate stops are not included
  stop_charges_excluded: (p, l) => (p.at ? pick(l, `The partner says the destination charges at ${p.at}, where its rate stops, are not included.`, `يقول الشريك إن رسوم الوجهة في ${p.at}، حيث ينتهي سعره، غير مشمولة.`)
    : pick(l, 'The partner says the destination charges where its rate stops are not included.', 'يقول الشريك إن رسوم الوجهة حيث ينتهي سعره غير مشمولة.')),
  // round 5.0 (DESTINATION-CHARGES.md rows C1, C2): the partner's own words on the destination charges differ; nothing is assumed, the person reads them
  dest_words_differ: (_p, l) => pick(l, 'The partner’s words on the destination charges differ: one says they are included, another that they are not. Read the partner’s mail: they are not priced until you correct the quote.', 'تختلف عبارات الشريك عن رسوم الوجهة: إحداها تقول إنها مشمولة وأخرى إنها غير مشمولة. اقرؤوا بريد الشريك: تبقى غير مسعّرة حتى تصحّحوا العرض.'),
  expired: (p, l) => pick(l, `The quote expired on ${p.date ?? ''}.`, `انتهت صلاحية العرض في ${p.date ?? ''}.`),
  leaves_early: (p, l) => pick(l, `It leaves on ${p.etd ?? ''}, before the cargo is ready on ${p.ready ?? ''}.`, `يغادر في ${p.etd ?? ''}، قبل جاهزية البضاعة في ${p.ready ?? ''}.`),
  arrives_late: (p, l) => pick(l, `It arrives about ${p.arrival ?? ''}, after the ${p.needed ?? ''} the customer needs it by.`, `يصل نحو ${p.arrival ?? ''}، بعد ${p.needed ?? ''} الذي يحتاجه العميل قبله.`),
  via_hub_direct_only: (p, l) => (p.port ? pick(l, `It goes via ${p.port}, and the customer asked for a direct service.`, `يمر عبر ${p.port}، وقد طلب العميل خدمة مباشرة.`) : pick(l, 'It goes via a hub, and the customer asked for a direct service.', 'يمر عبر ميناء تحويل، وقد طلب العميل خدمة مباشرة.')),
  routing_not_stated: (_p, l) => pick(l, 'The partner did not say whether it is direct, and the customer asked for a direct service.', 'لم يذكر الشريك إن كانت الخدمة مباشرة، وقد طلب العميل خدمة مباشرة.'),
  // the sender's own warning is the partner's words (shown as they are in the list of warnings); here is the sentence for why the option is not marked Lowest price (decision 57)
  sender_warning: (p, l) => (p.warning ? pick(l, `Its sender warns about it (“${p.warning}”), so it is never marked Lowest price: read their mail first.`, `يحذّر مرسله منه («${p.warning}»)، لذا لا يُعلَّم بـ«أقل سعر» أبداً: اقرؤوا بريدهم أولاً.`) : null),
  dearer: (p, l) => pick(l, `Dearer by ${p.currency ?? ''} ${p.amount ?? ''}.`, `أغلى بمقدار ${p.currency ?? ''} ${p.amount ?? ''}.`),
  longer_transit: (_p, l) => pick(l, 'The same price as the Lowest price option, with a longer or unstated transit time.', 'السعر نفسه كخيار «أقل سعر»، مع مدة عبور أطول أو غير مذكورة.'),
  same_as_suggestion: (_p, l) => pick(l, 'The same price and transit time as the Lowest price option.', 'السعر ومدة العبور نفسهما كخيار «أقل سعر».'),
  qty_not_stated: (_p, l) => pick(l, 'A charge in it has no quantity in the RFQ, so its price is not complete: it is never marked Lowest price until the quantity is entered.', 'فيه رسم لا يذكر الطلب كميته، فسعره غير مكتمل: لا يُعلَّم بـ«أقل سعر» حتى تُدخَل الكمية.'),
  no_suggestion: (_p, l) => pick(l, 'No option is marked Lowest price: every option that fits carries a warning from its own sender or a charge with no quantity.', 'لا خيار معلَّم بـ«أقل سعر»: كل عرض مناسب يحمل تحذيراً من مرسله أو رسماً بلا كمية.'),
  // the mark (decision 57) on the cheapest complete option; owner, round 4.0: on an option whose coverage no person has confirmed it says so
  lowest_price: (_p, l) => pick(l, 'Lowest price', 'أقل سعر'),
  lowest_price_unconfirmed: (_p, l) => pick(l, 'Lowest price, coverage not confirmed', 'أقل سعر، التغطية غير مؤكدة'),
  coverage_not_stated: (_p, l) => pick(l, 'Coverage not stated (taken as the lane asked)', 'التغطية غير مذكورة (تُؤخذ كما طلب المسار)'),
  low_certainty: (_p, l) => pick(l, 'The price was read with low certainty: check the partner’s mail.', 'قُرئ السعر بثقة منخفضة: راجعوا بريد الشريك.'),
  fx_stale: (p, l) => {
    const pairs = (p.pairs ?? '').split(',').filter(Boolean);
    if (pairs.length === 1) { const [a, b] = pairs[0]!.split('>'); return pick(l, `Exchange rate ${a} to ${b} is ${count(p.age_days, l)} old (limit ${p.max_age_days ?? ''}): check it.`, `سعر الصرف من ${a} إلى ${b} مضى عليه ${count(p.age_days, l)} (الحد ${p.max_age_days ?? ''}): راجعوه.`); }
    const list = pairs.map((x) => x.replace('>', ' to ')).join(', ');
    return pick(l, `Exchange rates ${list} are older than the limit of ${count(p.max_age_days, l)}: check them.`, `أسعار الصرف ${pairs.map((x) => x.replace('>', ' إلى ')).join('، ')} أقدم من الحد المسموح وهو ${count(p.max_age_days, l)}: راجعوها.`);
  },
  capped: (p, l) => p.what === 'options'
    ? pick(l, `Only ${p.max ?? ''} options are compared; ${p.left ?? ''} more ${p.left === '1' ? 'was' : 'were'} left out.`, `تقتصر المقارنة على ${arCount(Number(p.max), 'option')}؛ واستُبعد ${arCount(Number(p.left), 'option', { case: 'nominative' })}.`)
    : pick(l, `Only ${p.max ?? ''} partner quotes are compared (the most recent ones); ${p.left ?? ''} older ones were left out.`, `تقتصر المقارنة على ${arCount(Number(p.max), 'quote')} من الشركاء (الأحدث)، واستُبعد من الأقدم ${arCount(Number(p.left), 'quote', { case: 'nominative' })}.`),
  waiting_lane: (p, l) => pick(l, `${p.n ?? ''} ${p.n === '1' ? 'quote waits' : 'quotes wait'} for a lane assignment.`, `${arCount(Number(p.n), 'quote', { case: 'nominative' })} بانتظار تحديد المسار.`),
  lane_not_priced: (p, l) => pick(l, `Nobody has priced lane ${p.lane ?? ''} yet, so no option can be built.`, `لم يسعّر أحد المسار ${p.lane ?? ''} بعد، فلا يمكن بناء أي خيار.`),
  transfer_not_included: (_p, l) => pick(l, 'Transfer time between lanes is not included.', 'مدة الانتقال بين المسارين غير مشمولة.'),
  transit_not_stated: (_p, l) => pick(l, 'A transit time is missing for one lane, so no total transit time is shown.', 'مدة العبور غير مذكورة لأحد المسارين، لذا لا تُعرض مدة العبور الإجمالية.'),
  lanes_do_not_connect: (p, l) => pick(l, `Lane 2 leaves on ${p.departs ?? ''}, before lane 1 arrives on ${p.arrives ?? ''}.`, `يغادر المسار 2 في ${p.departs ?? ''}، قبل وصول المسار 1 في ${p.arrives ?? ''}.`),
  image_unconfirmed: (_p, l) => pick(l, 'Read from an image: confirm the figures before this can be chosen', 'قُرئ من صورة: أكّدوا الأرقام قبل أن يمكن اختياره'),
  // round 3.0 (batch 3): a quantity the RFQ does not state is asked, never assumed; the W/M minimum of 1 cbm stays and is said
  charge_qty_missing: (p, l) => {
    const w = QTY_WORDS[p.what ?? ''];
    if (!w || !p.label) return null;
    // a W/M line with one of the two figures: it needs both (owner, 2026-12-08), and the sentence says so
    if (p.basis === 'wm') return pick(l, `${p.label}: the RFQ has no ${w.en}, and a W/M charge needs both the volume and the weight, so this charge is not worked out: ask the customer or enter it.`, `${p.label}: لا يذكر الطلب ${w.ar}، ورسوم الوزن/الحجم تحتاج إلى الحجم والوزن معاً، لذا لم تُحسب هذه الرسوم: اسألوا العميل أو أدخلوه.`);
    return pick(l, `${p.label}: the RFQ has no ${w.en}, so this charge is not worked out: ask the customer or enter it.`, `${p.label}: لا يذكر الطلب ${w.ar}، لذا لم تُحسب هذه الرسوم: اسألوا العميل أو أدخلوه.`);
  },
  // decision 84: both partners list the same kind of fee where the two lanes join
  join_fee_twice: (p, l) => pick(l, `Both partners list “${p.fee ?? ''}”${p.at ? ` at ${p.at}` : ''}, where the two lanes join: both are in the price, so check it is not billed twice.`, `يذكر الشريكان كلاهما «${p.fee ?? ''}»${p.at ? ` في ${p.at}` : ''} حيث يلتقي المساران: كلاهما في السعر، فتأكدوا أنها لا تُحتسب مرتين.`),
  lcl_minimum: (p, l) => {
    const who = p.part === 'freight' ? pick(l, 'Freight', 'أجرة الشحن') : p.label;
    if (!who || !p.wm) return null;
    return pick(l, `${who}: charged as 1 cbm, the LCL minimum (the cargo is ${p.wm} cbm W/M).`, `${who}: تُحتسب على أساس 1 متر مكعب، وهو الحد الأدنى لشحن LCL (البضاعة ${p.wm} متر مكعب وزناً/حجماً).`);
  },
  no_quotes: (_p, l) => pick(l, 'No partner has sent a price that can be compared yet.', 'لم يرسل أي شريك سعراً يمكن مقارنته بعد.'),
};

const LEG_CODES = ['dest_charges_ask', 'stop_charges_excluded', 'dest_words_differ', 'part_missing', 'no_rate', 'freight_unpriced', 'stops_short', 'coverage_not_stated', 'low_certainty', 'charge_qty_missing', 'lcl_minimum'];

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
  const text = make(p, lang === 'ar' ? 'ar' : 'en');
  // on a two-lane option a sentence about one quote says which lane (params.leg: 1 or 2)
  return text != null && p.leg && LEG_CODES.includes(code) ? `${text} ${lang === 'ar' ? `(المسار ${p.leg})` : `(lane ${p.leg})`}` : text;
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
