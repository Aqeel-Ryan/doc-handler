// The quotation as one page of HTML. It holds what the CUSTOMER may see and nothing else: the sell price, the customer's name, the lane, the cargo facts, the Incoterm, the validity and
// the RFQ reference. The data type below has no field for a cost, a margin, a partner, a rate sheet or an option, so none of them can reach the page; a test renders a quotation whose
// cost, margin and partner names are distinctive strings and reads the PDF text back to prove it.
import fs from 'node:fs';
import path from 'node:path';
import { arCount, enCount } from '@spot/kernel/arabic-count';
import { dayText } from '../quotation/price-format.ts';
import { replacesLine } from '../quotation/templates.ts';

export type PdfLanguage = 'en' | 'ar' | 'both';
/** One leg of the journey. One now; the layout lists legs so a second lane (Round 7) is another row, not a new design. */
export interface PdfLeg { mode: string | null; origin: string | null; destination: string | null; equipment: string | null; /** the same in Arabic (counts agree with their noun); the English line is used when absent. */ equipmentAr?: string | null; /** 'Direct' or 'Via transshipment', only when the quotation shows routing. */ routing: 'direct' | 'via_hub' | null; /** The transit time of this leg alone, when the option's quotes state it (two lanes); the total is cargo.transitDays. */ transitDays?: number | null }
export interface QuotePdfData {
  language: PdfLanguage;
  brand: { name: string; nameAr: string | null; color: string | null; contact: string | null; termsEn: string | null; termsAr: string | null; logo: { bytes: Uint8Array; type: string } | null };
  reference: string; version: number; date: string; validUntil: string; currency: string; total: number;
  /** A revised quotation (decision 53): the earlier SENT version it replaces and the day that one was sent (YYYY-MM-DD). Absent for a first quotation. */
  replaces?: { version: number; day: string };
  customer: string | null;
  /** What the price does NOT include, one line per unpriced component, in both languages (only the language(s) of the quotation are shown). Empty when nothing is excluded. */
  exclusions: Array<{ en: string; ar: string }>;
  legs: PdfLeg[];
  /** The payment terms the quotation STATES, only when the company switch is on and the coordinator chose some; absent or null = nothing about terms is shown. Never a credit limit or a note: there is no field for them. */
  terms?: { kind: 'advance' | 'on_delivery' | 'credit'; days?: number | null } | null;
  /** The shipment table of the owner's layout (decision 82): the countries, the ports, what is charged and whether it stacks. Each is shown only when it is known. */
  shipment?: { fromCountry: string | null; toCountry: string | null; chargeable: string | null; stackable: boolean | null };
  /** The coordinator's own words (the Templates page), printed as written. */
  words?: { priceNote: string; conditions: string; excluded: string; note: string; closing: string };
  cargo: { goods: string | null; weight: string | null; volume: string | null; incoterm: string | null; readyDate: string | null; transitDays: number | null; /** Two lanes, one quote each: the total transit does not include the transfer between the lanes (said under it). */ transferNote?: boolean };
}

export const FONT_DIR = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../assets/fonts');
const FONT_FILES = ['NotoSans-Regular.ttf', 'NotoSans-Bold.ttf', 'NotoNaskhArabic-Regular.ttf', 'NotoNaskhArabic-Bold.ttf'];
export const missingFonts = (): string[] => FONT_FILES.filter((f) => !fs.existsSync(path.join(FONT_DIR, f)));

let fontCss: string | null = null;
let warned = false;
function fonts(): string {
  if (fontCss !== null) return fontCss;
  const missing = missingFonts();
  if (missing.length) {
    if (!warned) { warned = true; console.warn(`[quoting] PDF fonts missing in ${FONT_DIR}: ${missing.join(', ')}. Using system fonts (Arabic may not look right). See docs/END-CHECKLIST.md.`); }
    return (fontCss = '');
  }
  const f = (file: string) => `url(data:font/ttf;base64,${fs.readFileSync(path.join(FONT_DIR, file)).toString('base64')}) format('truetype')`;
  const ar = 'unicode-range: U+0600-06FF, U+0750-077F, U+FB50-FDFF, U+FE70-FEFF, U+060C, U+061B, U+061F, U+0640;';
  return (fontCss = `
  @font-face { font-family: 'SpotSans'; font-weight: 400; src: ${f('NotoSans-Regular.ttf')}; }
  @font-face { font-family: 'SpotSans'; font-weight: 700; src: ${f('NotoSans-Bold.ttf')}; }
  @font-face { font-family: 'SpotArabic'; font-weight: 400; src: ${f('NotoNaskhArabic-Regular.ttf')}; ${ar} }
  @font-face { font-family: 'SpotArabic'; font-weight: 700; src: ${f('NotoNaskhArabic-Bold.ttf')}; ${ar} }`);
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** A value whose direction follows its own first strong character, isolated so a Latin code inside Arabic keeps its order. */
const v = (s: string | null | undefined) => (s ? `<bdi dir="auto">${esc(s)}</bdi>` : '');
const money = (n: number, c: string) => `${c} ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const L = {
  quotation: ['Quotation', 'عرض سعر'], no: ['Quotation no.', 'رقم العرض'], date: ['Date', 'التاريخ'], valid: ['Valid until', 'صالح حتى'], to: ['Prepared for', 'مقدم إلى'], mode: ['Service', 'نوع الشحن'],
  from: ['From', 'من'], dest: ['To', 'إلى'], equipment: ['Equipment', 'الحاوية'], routing: ['Routing', 'المسار'], cargo: ['Cargo', 'البضاعة'], weight: ['Weight', 'الوزن'], volume: ['Volume', 'الحجم'],
  incoterm: ['Incoterm', 'شرط التسليم'], transitTotal: ['Total transit time', 'إجمالي مدة العبور'], note: ['Note', 'ملاحظة'], ready: ['Cargo ready', 'تاريخ الجاهزية'], transit: ['Transit time', 'مدة العبور'], desc: ['Description', 'البيان'], amount: ['Amount', 'المبلغ'],
  total: ['Total freight charge', 'إجمالي أجرة الشحن'], details: ['Cargo / shipment details', 'تفاصيل البضاعة والشحنة'], quoteHead: ['Quotation', 'عرض السعر'],
  pol: ['Port of loading', 'ميناء التحميل'], aol: ['Airport of loading', 'مطار التحميل'], lol: ['Loading point', 'نقطة التحميل'], chargeable: ['Chargeable', 'المحتسب'], stack: ['Stackable', 'قابلية التستيف'],
  notIn: ['Not included in the rate', 'غير مشمول في السعر'], terms: ['Terms', 'الشروط'], pay: ['Payment terms', 'شروط الدفع'], excluded: ['Not included in this price', 'غير مشمول في هذا السعر'],
} as const;
const MODE: Record<string, [string, string]> = { FCL: ['FCL (full container)', 'حاوية كاملة FCL'], LCL: ['LCL (consolidated)', 'شحن مجمّع LCL'], AIR: ['Air freight', 'شحن جوي'], FTL: ['Road, full truck (FTL)', 'شحن بري، شاحنة كاملة'], LTL: ['Road, part load (LTL)', 'شحن بري، حمولة جزئية'] };
const ROUTING: Record<'direct' | 'via_hub', [string, string]> = { direct: ['Direct', 'مباشر'], via_hub: ['Via transshipment', 'عبر ميناء تحويل'] };

type Row = { label: readonly [string, string]; en: string | null; ar?: string | null };

/** The words for a mode (used by the PDF and by the mail's list of legs). */
export const modeLabel = (mode: string | null, lang: 'en' | 'ar'): string => { const m = mode ? MODE[mode] : null; return m ? m[lang === 'ar' ? 1 : 0] : (mode ?? ''); };
export const routingLabel = (r: 'direct' | 'via_hub', lang: 'en' | 'ar'): string => ROUTING[r][lang === 'ar' ? 1 : 0];

export function quoteHtml(d: QuotePdfData): string {
  const c = d.brand.color && /^#[0-9a-f]{6}$/i.test(d.brand.color) ? d.brand.color : '#0b5d66';
  const both = d.language === 'both', ar = d.language === 'ar';
  const rows: Row[] = [
    { label: L.no, en: `${d.reference} v${d.version}` }, { label: L.date, en: d.date }, { label: L.valid, en: d.validUntil }, { label: L.to, en: d.customer },
  ];
  const sh = d.shipment;
  d.legs.forEach((leg, i) => {
    const n = d.legs.length > 1 ? ` ${i + 1}` : '';
    const m = leg.mode ? MODE[leg.mode] : null;
    rows.push({ label: [L.mode[0] + n, L.mode[1] + n], en: m ? m[0] : leg.mode, ar: m ? m[1] : null });
    // From is the country and the port of loading has its own row, as on the owner's own quotation
    const first = i === 0, last = i === d.legs.length - 1;
    const fromCountry = first ? sh?.fromCountry ?? null : null;
    rows.push({ label: L.from, en: fromCountry ?? leg.origin }, { label: L.dest, en: leg.destination && last && sh?.toCountry ? `${leg.destination}, ${sh.toCountry}` : leg.destination });
    if (fromCountry && leg.origin) rows.push({ label: leg.mode === 'AIR' ? L.aol : leg.mode === 'FTL' || leg.mode === 'LTL' ? L.lol : L.pol, en: leg.origin });
    rows.push({ label: L.equipment, en: leg.equipment, ar: leg.equipmentAr ?? undefined });
    if (leg.transitDays) rows.push({ label: L.transit, en: enCount(leg.transitDays, 'day'), ar: arCount(leg.transitDays, 'day') });
    if (leg.routing) rows.push({ label: L.routing, en: ROUTING[leg.routing][0], ar: ROUTING[leg.routing][1] });
  });
  rows.push(
    { label: L.cargo, en: d.cargo.goods }, { label: L.weight, en: d.cargo.weight }, { label: L.volume, en: d.cargo.volume }, { label: L.chargeable, en: sh?.chargeable ?? null }, { label: L.incoterm, en: d.cargo.incoterm },
    { label: L.stack, en: sh?.stackable == null ? null : sh.stackable ? 'Stackable' : 'Non-stackable', ar: sh?.stackable == null ? null : sh.stackable ? 'قابلة للتستيف' : 'غير قابلة للتستيف' }, { label: L.ready, en: d.cargo.readyDate },
    { label: d.legs.length > 1 ? L.transitTotal : L.transit, en: d.cargo.transitDays ? enCount(d.cargo.transitDays, 'day') : null, ar: d.cargo.transitDays ? arCount(d.cargo.transitDays, 'day') : null },
  );
  if (d.cargo.transitDays && d.cargo.transferNote) rows.push({ label: L.note, en: 'Transfer time between lanes is not included', ar: 'مدة الانتقال بين المسارين غير مشمولة' });
  const shown = rows.filter((r) => r.en);
  const w = d.words;
  const lines = (s: string | undefined) => (s ?? '').split('\n').map((x) => x.trim()).filter(Boolean).map((x) => `<p dir="auto">${esc(x)}</p>`).join('');
  const conditions = lines(w?.conditions) ? `<section class="cond" data-testid="conditions">${lines(w?.conditions)}</section>` : '';
  const excluded = lines(w?.excluded) ? `<section class="notin" data-testid="not-included-words"><h3>${L.notIn[ar ? 1 : 0]}${both ? ` · <span dir="rtl">${L.notIn[1]}</span>` : ''}</h3>${lines(w?.excluded)}</section>` : '';
  const note = lines(w?.note) ? `<section class="note">${lines(w?.note)}</section>` : '';
  const closing = lines(w?.closing) ? `<section class="closing">${lines(w?.closing)}</section>` : '';
  const beside = w?.priceNote ? `<div class="beside" dir="auto">${esc(w.priceNote)}</div>` : '';
  const head = (t: readonly [string, string]) => `<h2>${t[ar ? 1 : 0]}${both ? ` · <span dir="rtl">${t[1]}</span>` : ''}</h2>`;
  const logo = d.brand.logo ? `<img class="logo" src="data:${d.brand.logo.type};base64,${Buffer.from(d.brand.logo.bytes).toString('base64')}" alt="">` : '';
  const facts = both
    ? shown.map((r) => `<tr><td class="l">${r.label[0]}</td><td class="val">${v(r.en)}</td><td class="r" dir="rtl">${esc(r.label[1])}${r.ar ? `: ${v(r.ar)}` : ''}</td></tr>`).join('')
    : shown.map((r) => `<tr><td class="l">${esc(r.label[ar ? 1 : 0])}</td><td class="val">${v(ar ? (r.ar ?? r.en) : r.en)}</td></tr>`).join('');
  const price = both
    ? `<thead><tr><th>${L.desc[0]}</th><th class="amt">${L.amount[0]}</th><th dir="rtl" style="text-align:right">${L.desc[1]}</th></tr></thead><tbody>
       <tr class="total"><td>${L.total[0]}</td><td class="amt">${esc(money(d.total, d.currency))}${beside}</td><td dir="rtl">${L.total[1]}</td></tr></tbody>`
    : `<thead><tr><th>${L.desc[ar ? 1 : 0]}</th><th class="amt">${L.amount[ar ? 1 : 0]}</th></tr></thead><tbody>
       <tr class="total"><td>${L.total[ar ? 1 : 0]}</td><td class="amt"><bdi dir="ltr">${esc(money(d.total, d.currency))}</bdi>${beside}</td></tr></tbody>`;
  const exHtml = d.exclusions.length
    ? `<section class="excl" data-testid="exclusions"><h3>${L.excluded[ar ? 1 : 0]}${both ? ` · <span dir="rtl">${L.excluded[1]}</span>` : ''}</h3><ul>${d.exclusions.map((e) => (both
      ? `<li><span dir="ltr">${esc(e.en)}</span> · <span dir="rtl">${esc(e.ar)}</span></li>` : `<li dir="${ar ? 'rtl' : 'ltr'}">${esc(ar ? e.ar : e.en)}</li>`)).join('')}</ul></section>` : '';
  const terms = [d.language !== 'ar' ? d.brand.termsEn : null, d.language !== 'en' ? d.brand.termsAr : null];
  const termsHtml = terms[0] || terms[1]
    ? `<section class="terms"><h3>${L.terms[ar ? 1 : 0]}${both ? ` · <span dir="rtl">${L.terms[1]}</span>` : ''}</h3>${terms[0] ? `<p dir="ltr">${esc(terms[0])}</p>` : ''}${terms[1] ? `<p dir="rtl">${esc(terms[1])}</p>` : ''}</section>` : '';
  const payEn = d.terms ? (d.terms.kind === 'credit' ? `Payment within ${enCount(d.terms.days ?? 0, 'day')}` : d.terms.kind === 'advance' ? 'Payment in advance' : 'Payment on delivery') : null;
  const payAr = d.terms ? (d.terms.kind === 'credit' ? `الدفع خلال ${arCount(d.terms.days ?? 0, 'day')}` : d.terms.kind === 'advance' ? 'الدفع مقدماً' : 'الدفع عند التسليم') : null;
  const payHtml = payEn && payAr
    ? `<section class="pay" data-testid="payment-terms"><h3>${L.pay[ar ? 1 : 0]}${both ? ` · <span dir="rtl">${L.pay[1]}</span>` : ''}</h3>${both ? `<p dir="ltr">${esc(payEn)}</p><p dir="rtl">${esc(payAr)}</p>` : `<p dir="${ar ? 'rtl' : 'ltr'}">${esc(ar ? payAr : payEn)}</p>`}</section>` : '';
  const rep = d.replaces
    ? `<section class="replaces" data-testid="replaces">${both ? `<p dir="ltr">${esc(replacesLine('en', d.replaces.version, dayText(d.replaces.day)))}</p><p dir="rtl">${esc(replacesLine('ar', d.replaces.version, dayText(d.replaces.day)))}</p>` : `<p dir="${ar ? 'rtl' : 'ltr'}">${esc(replacesLine(ar ? 'ar' : 'en', d.replaces.version, dayText(d.replaces.day)))}</p>`}</section>` : '';
  const title = both ? `<h1><span>${L.quotation[0]}</span><span dir="rtl">${L.quotation[1]}</span></h1>` : `<h1><span>${L.quotation[ar ? 1 : 0]}</span></h1>`;
  const brandAr = d.brand.nameAr && d.language !== 'en' ? `<div dir="rtl" class="brand">${esc(d.brand.nameAr)}</div>` : '';
  return `<!doctype html><html lang="${ar ? 'ar' : 'en'}" dir="${ar ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><style>${fonts()}
  @page { size: A4; margin: 16mm 14mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: 'SpotSans', 'SpotArabic', 'Noto Sans', 'Geeza Pro', sans-serif; color: #1f2933; font-size: 10pt; }
  [dir=rtl] { font-family: 'SpotArabic', 'SpotSans', 'Geeza Pro', sans-serif; }
  .band { height: 6px; background: ${c}; margin: 0 0 6mm; border-radius: 2px; }
  header { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; border-bottom: 1px solid ${c}; padding-bottom: 8px; }
  header .en { display: flex; gap: 10px; align-items: center; } .logo { max-height: 44px; max-width: 120px; }
  .brand { color: ${c}; font-weight: 700; font-size: 15pt; } .contact { color: #6b7280; font-size: 8pt; margin-top: 2px; }
  h1 { display: flex; justify-content: space-between; font-size: 19pt; margin: 14px 0 10px; }
  table { width: 100%; border-collapse: collapse; }
  h2 { font-size: 11pt; color: ${c}; text-transform: uppercase; letter-spacing: .04em; border-bottom: 1px solid ${c}; padding-bottom: 3px; margin: 12px 0 6px; }
  .facts { border: 1px solid #9ca3af; } .facts td { border: 0.5px solid #9ca3af; padding: 4px 8px; vertical-align: top; }
  .beside { font-size: 8.5pt; font-weight: 400; color: #374151; white-space: normal; max-width: 220px; margin-inline: auto; overflow-wrap: anywhere; }
  .cond { margin-top: 10px; font-weight: 700; font-size: 9.5pt; } .cond p, .notin p, .note p, .closing p { margin: 0 0 4px; }
  .notin { margin-top: 8px; font-size: 9pt; } .notin h3 { font-size: 9pt; color: #6b7280; margin: 0 0 3px; }
  .note { margin-top: 8px; font-size: 9pt; font-style: italic; color: #92400e; } .closing { margin-top: 10px; font-size: 9.5pt; } .facts .l { color: #6b7280; width: ${both ? '28%' : '34%'}; font-size: 9pt; } .facts .r { color: #6b7280; width: 30%; font-size: 9pt; } .facts .val { width: ${both ? '42%' : '66%'}; }
  .price { margin-top: 14px; } .price th { background: ${c}; color: #fff; padding: 6px 8px; font-size: 9pt; text-align: start; } .price td { padding: 6px 8px; border-bottom: 0.5px solid #d1d5db; }
  .price .amt { text-align: center; white-space: nowrap; } .price tr.total td { background: #f3f4f6; font-weight: 700; font-size: 11pt; border: 0; } .price tr.total .amt { color: ${c}; }
  .replaces { margin: 0 0 8px; font-size: 10pt; font-weight: 700; } .replaces p { margin: 0 0 2px; }
  .excl { margin-top: 10px; font-size: 9pt; color: #92400e; } .excl h3 { font-size: 9pt; margin: 0 0 3px; } .excl ul { margin: 0; padding-inline-start: 18px; }
  .pay { margin-top: 10px; font-size: 9.5pt; } .pay h3 { font-size: 9pt; color: #6b7280; margin: 0 0 3px; } .pay p { margin: 0 0 3px; font-weight: 700; }
  .terms { margin-top: 16px; font-size: 8pt; color: #374151; } .terms h3 { font-size: 9pt; color: #6b7280; margin: 0 0 4px; } .terms p { margin: 0 0 6px; white-space: pre-wrap; }
  </style></head><body>
  <div class="band"></div>
  <header><div class="en">${logo}<div><div class="brand">${v(ar && d.brand.nameAr ? d.brand.nameAr : d.brand.name)}</div>${d.brand.contact ? `<div class="contact">${v(d.brand.contact)}</div>` : ''}</div></div>${both ? brandAr : ''}</header>
  ${title}
  ${rep}
  ${head(L.details)}
  <table class="facts">${facts}</table>
  ${head(L.quoteHead)}
  <table class="price">${price}</table>
  ${exHtml}
  ${conditions}
  ${excluded}
  ${note}
  ${payHtml}
  ${termsHtml}
  ${closing}
  </body></html>`;
}
