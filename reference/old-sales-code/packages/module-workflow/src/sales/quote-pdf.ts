import path from 'node:path';
import fs from 'node:fs';
import { chromium, type Browser } from 'playwright-core';
import type { Tx } from '@marsa/db';
import { neededComponents } from './quote-charges.ts';
import { convert } from './quotes.ts';
import { fxRates, companyName } from './sourcing.ts';
import { round2 } from './text.ts';
import { WorkflowError } from '../jobs.ts';

/**
 * The quotation as a bilingual (English and Arabic) branded PDF. What it shows is what the CUSTOMER may see: the sell price, split by what it covers; never the cost, the margin, the
 * partner's name or a rate sheet. When the quote was built from rate sheets the sell price is spread over the parts the Incoterm makes ours (freight, origin, destination) in proportion
 * to their cost, so the lines add up to the total and no cost is revealed. The company's own words appear only if it wrote them (terms in settings): MARSA adds none.
 * It is rendered from HTML by headless Chromium, so Arabic and Latin mix correctly on one line (the browser's bidirectional layout: "حاوية 40HC إلى QAHMD"), and the Arabic
 * table runs right to left. Fonts are Noto Sans and Noto Naskh Arabic (SIL OFL, packages/module-workflow/assets/fonts), embedded so nothing is fetched.
 */
const FONTS = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../assets/fonts');

export interface SellLine { labelEn: string; labelAr: string; amount: number }
export interface QuotePdfData {
  brand: { name: string; nameAr: string | null; color: string; contact: string | null; termsEn: string | null; termsAr: string | null; logo: { bytes: Uint8Array; type: string } | null };
  quote: { reference: string; version: number; date: string; validUntil: string | null; currency: string; total: number };
  customer: string | null;
  shipment: { mode: string | null; origin: string | null; destination: string | null; container: string | null; cargo: string | null; /** Air: the pieces and the chargeable weight the price was worked on. */ weight?: { en: string; ar: string } | null; incoterm: string | null; readyDate: string | null; transitDays: number | null };
  lines: SellLine[];
  /** Optional free sentences in Arabic (and in English) shown under the price, as the company wrote them: they may mix scripts. */
  notesAr?: string[]; notesEn?: string[];
}

const SECTION_LABEL: Record<string, [string, string]> = { freight: ['Ocean freight', 'الشحن البحري'], origin: ['Origin charges', 'رسوم المنشأ'], destination: ['Destination charges', 'رسوم الوجهة'] };
const L = {
  quotation: ['Quotation', 'عرض سعر'], no: ['Quotation no.', 'رقم العرض'], date: ['Date', 'التاريخ'], valid: ['Valid until', 'صالح حتى'], to: ['Prepared for', 'مقدم إلى'], mode: ['Service', 'نوع الشحن'],
  pol: ['Port of loading', 'ميناء الشحن'], pod: ['Port of discharge', 'ميناء التفريغ'], container: ['Equipment', 'الحاوية'], cargo: ['Cargo', 'البضاعة'], incoterm: ['Incoterm', 'شرط التسليم'],
  ready: ['Cargo ready', 'تاريخ الجاهزية'], transit: ['Transit time', 'مدة العبور'], desc: ['Description', 'البيان'], amount: ['Amount', 'المبلغ'], total: ['Total', 'الإجمالي'], terms: ['Terms', 'الشروط'],
  weight: ['Chargeable weight', 'الوزن المحتسب'],
  summaryAr: ['', 'ملخص العرض بالعربية'],
} as const;
const MODE: Record<string, [string, string]> = { FCL: ['FCL (full container)', 'حاوية كاملة FCL'], LCL: ['LCL (consolidated)', 'شحن مجمّع LCL'], AIR: ['Air freight', 'شحن جوي'], FTL: ['Road, full truck (FTL)', 'شحن بري، شاحنة كاملة'], LTL: ['Road, part load (LTL)', 'شحن بري، حمولة جزئية'] };
const money = (n: number, c: string) => `${c} ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** A value whose direction follows its own first strong character; isolated, so a Latin code inside Arabic (or the reverse) keeps its own order. */
const v = (s: string | null | undefined) => (s ? `<bdi dir="auto">${esc(s)}</bdi>` : '');
const font = (file: string) => `url(data:font/ttf;base64,${fs.readFileSync(path.join(FONTS, file)).toString('base64')}) format('truetype')`;
let fontCss: string | null = null;
const fonts = () => (fontCss ??= `
  @font-face { font-family: 'MarsaSans'; font-weight: 400; src: ${font('NotoSans-Regular.ttf')}; }
  @font-face { font-family: 'MarsaSans'; font-weight: 700; src: ${font('NotoSans-Bold.ttf')}; }
  @font-face { font-family: 'MarsaArabic'; font-weight: 400; src: ${font('NotoNaskhArabic-Regular.ttf')}; unicode-range: U+0600-06FF, U+0750-077F, U+FB50-FDFF, U+FE70-FEFF, U+060C, U+061B, U+061F, U+0640; }
  @font-face { font-family: 'MarsaArabic'; font-weight: 700; src: ${font('NotoNaskhArabic-Bold.ttf')}; unicode-range: U+0600-06FF, U+0750-077F, U+FB50-FDFF, U+FE70-FEFF, U+060C, U+061B, U+061F, U+0640; }`);

export { esc as pdfEscape, v as pdfValue, fonts as pdfFonts };

/** The quotation as one HTML page: English on the left, Arabic on the right, then an Arabic summary table that runs right to left. */
export function quoteHtml(d: QuotePdfData): string {
  const c = /^#[0-9a-f]{6}$/i.test(d.brand.color) ? d.brand.color : '#0b5d66';
  const s = d.shipment;
  const rows: Array<[readonly [string, string], string | null, string | null]> = [
    [L.no, `${d.quote.reference} v${d.quote.version}`, null], [L.date, d.quote.date, null], [L.valid, d.quote.validUntil, null], [L.to, d.customer, null],
    [L.mode, s.mode ? (MODE[s.mode]?.[0] ?? s.mode) : null, s.mode ? (MODE[s.mode]?.[1] ?? null) : null], [L.pol, s.origin, null], [L.pod, s.destination, null], [L.container, s.container, null],
    [L.cargo, s.cargo, null], [L.weight, s.weight?.en ?? null, s.weight?.ar ?? null], [L.incoterm, s.incoterm, null], [L.ready, s.readyDate, null], [L.transit, s.transitDays ? `${s.transitDays} days` : null, s.transitDays ? `${s.transitDays} أيام` : null],
  ];
  const logo = d.brand.logo ? `<img class="logo" src="data:${d.brand.logo.type};base64,${Buffer.from(d.brand.logo.bytes).toString('base64')}" alt="">` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>${fonts()}
  @page { size: A4; margin: 16mm 14mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: 'MarsaArabic', 'MarsaSans', sans-serif; font-family: 'MarsaSans', 'MarsaArabic', sans-serif; color: #1f2933; font-size: 10pt; }
  .band { height: 6px; background: ${c}; margin: 0 0 6mm; border-radius: 2px; }
  header { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; border-bottom: 1px solid ${c}; padding-bottom: 8px; }
  header .en { display: flex; gap: 10px; align-items: center; } .logo { max-height: 44px; max-width: 120px; }
  .brand { color: ${c}; font-weight: 700; font-size: 15pt; } .contact { color: #6b7280; font-size: 8pt; margin-top: 2px; }
  [dir=rtl] { font-family: 'MarsaArabic', 'MarsaSans', sans-serif; text-align: right; }
  h1 { display: flex; justify-content: space-between; font-size: 19pt; margin: 14px 0 10px; }
  table { width: 100%; border-collapse: collapse; }
  .facts td { padding: 3px 0; vertical-align: top; } .facts .l { color: #6b7280; width: 28%; font-size: 9pt; } .facts .r { color: #6b7280; width: 30%; font-size: 9pt; } .facts .val { width: 42%; }
  .price { margin-top: 14px; } .price th { background: ${c}; color: #fff; padding: 6px 8px; font-size: 9pt; text-align: start; } .price td { padding: 6px 8px; border-bottom: 0.5px solid #d1d5db; }
  .price .amt { text-align: center; white-space: nowrap; } .price tr.total td { background: #f3f4f6; font-weight: 700; font-size: 11pt; border: 0; } .price tr.total .amt { color: ${c}; }
  .ar-summary { margin-top: 18px; } .ar-summary h2 { font-size: 11pt; margin: 0 0 6px; color: ${c}; }
  .notes { margin-top: 10px; font-size: 9pt; } .notes p { margin: 3px 0; }
  .terms { margin-top: 16px; font-size: 8pt; color: #374151; } .terms h3 { font-size: 9pt; color: #6b7280; margin: 0 0 4px; } .terms p { margin: 0 0 6px; white-space: pre-wrap; }
  </style></head><body>
  <div class="band"></div>
  <header><div class="en">${logo}<div><div class="brand">${v(d.brand.name)}</div>${d.brand.contact ? `<div class="contact">${v(d.brand.contact)}</div>` : ''}</div></div>
    ${d.brand.nameAr ? `<div dir="rtl" class="brand">${esc(d.brand.nameAr)}</div>` : ''}</header>
  <h1><span>${L.quotation[0]}</span><span dir="rtl">${L.quotation[1]}</span></h1>
  <table class="facts">${rows.filter(([, val]) => val).map(([label, val, arExtra]) => `<tr><td class="l">${label[0]}</td><td class="val">${v(val)}</td><td class="r" dir="rtl">${esc(label[1])}${arExtra ? `: ${v(arExtra)}` : ''}</td></tr>`).join('')}</table>
  <table class="price"><thead><tr><th>${L.desc[0]}</th><th class="amt">${L.amount[0]}</th><th dir="rtl" style="text-align:right">${L.desc[1]}</th></tr></thead><tbody>
    ${d.lines.map((l) => `<tr><td>${v(l.labelEn)}</td><td class="amt">${esc(money(l.amount, d.quote.currency))}</td><td dir="rtl">${v(l.labelAr)}</td></tr>`).join('')}
    <tr class="total"><td>${L.total[0]}</td><td class="amt">${esc(money(d.quote.total, d.quote.currency))}</td><td dir="rtl">${L.total[1]}</td></tr></tbody></table>
  ${d.notesEn?.length ? `<div class="notes">${d.notesEn.map((n) => `<p dir="auto">${esc(n)}</p>`).join('')}</div>` : ''}
  <section class="ar-summary" dir="rtl"><h2>${L.summaryAr[1]}</h2>
    <table class="price" dir="rtl"><thead><tr><th style="text-align:right">${L.desc[1]}</th><th class="amt">${L.amount[1]}</th></tr></thead><tbody>
      ${d.lines.map((l) => `<tr><td>${v(l.labelAr)}</td><td class="amt"><bdi dir="ltr">${esc(money(l.amount, d.quote.currency))}</bdi></td></tr>`).join('')}
      <tr class="total"><td>${L.total[1]}</td><td class="amt"><bdi dir="ltr">${esc(money(d.quote.total, d.quote.currency))}</bdi></td></tr></tbody></table>
    ${d.notesAr?.length ? `<div class="notes">${d.notesAr.map((n) => `<p>${esc(n)}</p>`).join('')}</div>` : ''}
  </section>
  ${d.brand.termsEn || d.brand.termsAr ? `<section class="terms"><h3>${L.terms[0]} · <span dir="rtl">${L.terms[1]}</span></h3>${d.brand.termsEn ? `<p dir="ltr">${esc(d.brand.termsEn)}</p>` : ''}${d.brand.termsAr ? `<p dir="rtl">${esc(d.brand.termsAr)}</p>` : ''}</section>` : ''}
  </body></html>`;
}

// One headless browser for the process, opened on first use and closed after a minute idle.
let browser: Promise<Browser> | null = null;
let idle: NodeJS.Timeout | null = null;
export class PdfEngineMissing extends Error {}
async function launch(): Promise<Browser> {
  const tries: Array<Parameters<typeof chromium.launch>[0]> = [];
  if (process.env.PDF_CHROMIUM_PATH) tries.push({ executablePath: process.env.PDF_CHROMIUM_PATH });
  tries.push({}, { channel: 'chrome' });
  let last: unknown;
  for (const o of tries) { try { return await chromium.launch({ headless: true, chromiumSandbox: process.env.PDF_CHROMIUM_SANDBOX === '1', ...o }); } catch (e) { last = e; } }
  throw new PdfEngineMissing(`No headless Chromium for the quotation PDF (install it with \`pnpm exec playwright install chromium\`, or set PDF_CHROMIUM_PATH): ${String((last as Error)?.message ?? last).split('\n')[0]}`);
}
export const renderQuotePdf = (d: QuotePdfData): Promise<Buffer> => renderHtmlPdf(quoteHtml(d));
/** Any page of HTML as an A4 PDF through the one shared headless Chromium (used for the quotation, the filing pack summary and the customer audit pack). */
export async function renderHtmlPdf(html: string): Promise<Buffer> {
  browser ??= launch().catch((e) => { browser = null; throw e; });
  const b = await browser;
  if (idle) clearTimeout(idle);
  // A page of HTML made here can never reach out (MARSA-SEC-035): scripts are off, and every request except an inline data: URL is refused, so an injected <img src=http://169.254.169.254/...> or file:// makes no request.
  const context = await b.newContext({ javaScriptEnabled: false, acceptDownloads: false, serviceWorkers: 'block' });
  await context.route('**/*', (r) => { const u = r.request().url(); return u.startsWith('data:') || u === 'about:blank' ? r.continue() : r.abort(); });
  const page = await context.newPage();
  try {
    await page.setContent(html, { waitUntil: 'load' });
    return await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true });
  } finally {
    await context.close().catch(() => undefined);
    idle = setTimeout(() => { const p = browser; browser = null; void p?.then((x) => x.close()).catch(() => undefined); }, 60_000);
    idle.unref?.();
  }
}
/** Closes the shared browser now (tests, shutdown). */
export async function closePdfEngine(): Promise<void> { const p = browser; browser = null; if (idle) clearTimeout(idle); await p?.then((x) => x.close()).catch(() => undefined); }

/** What the customer sees for a job's latest quotation. Throws when there is no quotation yet. */
export async function quotePdfData(tx: Tx, jobId: string, _now: Date): Promise<QuotePdfData> {
  const job = (await tx.query(`SELECT * FROM job WHERE id = $1`, [jobId])).rows[0];
  if (!job) throw new WorkflowError('not_found', 'Not found.');
  const cq = (await tx.query(`SELECT q.*, to_char(q.valid_until, 'YYYY-MM-DD') AS valid_str, pq.build, to_char(q.created_at, 'YYYY-MM-DD') AS day FROM customer_quote q LEFT JOIN partner_quote pq ON pq.id = q.partner_quote_id WHERE q.job_id = $1 AND q.status <> 'superseded' ORDER BY q.version DESC LIMIT 1`, [jobId])).rows[0];
  if (!cq) throw new WorkflowError('conflict', 'There is no quotation for this job yet.');
  const cs = (await tx.query(`SELECT * FROM company_setting`)).rows[0] ?? {};
  const currency = String(cq.currency).trim(), sell = Number(cq.sell_amount);
  const rates = await fxRates(tx);
  let lines: SellLine[] = [{ labelEn: 'Freight', labelAr: 'الشحن', amount: sell }];
  const build = cq.build as { lines?: Array<{ section: string; total: number; currency: string }>; air?: { pieces: Array<{ qty: number; length_cm: number; width_cm: number; height_cm: number }>; pieceCount: number; chargeableKg: number; governing: string; roundUpTo: number | null } } | null;
  const a = build?.air;
  const weight = a ? {
    en: `${a.chargeableKg} kg (${a.governing === 'volumetric' ? 'volumetric' : 'actual'}${a.roundUpTo ? `, rounded up to ${a.roundUpTo} kg` : ''})${a.pieces.length ? `; ${a.pieceCount} piece${a.pieceCount === 1 ? '' : 's'}: ${a.pieces.map((p) => `${p.qty} x ${p.length_cm}x${p.width_cm}x${p.height_cm} cm`).join(', ')}` : ''}`,
    ar: `${a.chargeableKg} كجم (${a.governing === 'volumetric' ? 'حجمي' : 'فعلي'}${a.roundUpTo ? `، بتقريب للأعلى إلى ${a.roundUpTo} كجم` : ''})${a.pieces.length ? `؛ ${a.pieceCount} قطعة: ${a.pieces.map((p) => `${p.qty} × ${p.length_cm}×${p.width_cm}×${p.height_cm} سم`).join('، ')}` : ''}`,
  } : null;
  if (build?.lines?.length) {
    const needs = new Set<string>(neededComponents(job.incoterm).needs);
    const parts = new Map<string, number>();
    let ok = true;
    for (const l of build.lines) {
      if (!needs.has(l.section)) continue;
      const c = convert(l.total, String(l.currency).trim(), currency, rates);
      if (c == null) { ok = false; break; }
      parts.set(l.section, (parts.get(l.section) ?? 0) + c);
    }
    const sum = [...parts.values()].reduce((a, b) => a + b, 0);
    if (ok && parts.size && sum > 0) {
      const order = ['origin', 'freight', 'destination'].filter((k) => parts.has(k));
      lines = order.map((k) => ({ labelEn: SECTION_LABEL[k]![0], labelAr: SECTION_LABEL[k]![1], amount: round2(sell * parts.get(k)! / sum) }));
      const drift = round2(sell - lines.reduce((a, b) => a + b.amount, 0));
      if (drift) { const big = lines.reduce((a, b) => (b.amount > a.amount ? b : a)); big.amount = round2(big.amount + drift); }
    }
  }
  const route = (p: string | null, c: string | null) => [p, c && p && !p.toUpperCase().includes(c) ? `(${c})` : null].filter(Boolean).join(' ') || null;
  return {
    brand: { name: await companyName(tx), nameAr: cs.brand_name_ar ?? null, color: cs.brand_color ?? '#0b5d66', contact: cs.brand_contact ?? null, termsEn: cs.quote_terms_en ?? null, termsAr: cs.quote_terms_ar ?? null, logo: cs.brand_logo ? { bytes: cs.brand_logo, type: cs.brand_logo_type } : null },
    quote: { reference: job.reference, version: cq.version, date: cq.day, validUntil: cq.valid_str, currency, total: sell },
    customer: job.customer_name,
    shipment: { mode: job.mode, origin: route(job.origin_port, job.origin_country), destination: route(job.destination_port, job.destination_country), container: job.mode === 'FCL' ? [job.container_count && `${job.container_count} x`, job.container_type].filter(Boolean).join(' ') || null : job.volume_cbm ? `${job.volume_cbm} cbm` : null, cargo: job.commodity, weight, incoterm: job.incoterm, readyDate: job.ready_date instanceof Date ? `${job.ready_date.getFullYear()}-${String(job.ready_date.getMonth() + 1).padStart(2, '0')}-${String(job.ready_date.getDate()).padStart(2, '0')}` : job.ready_date ? String(job.ready_date).slice(0, 10) : null, transitDays: null },
    lines,
  };
}
