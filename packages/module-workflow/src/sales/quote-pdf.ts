import path from 'node:path';
import PDFDocument from 'pdfkit';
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
 * Arabic is shaped and set right-to-left with Noto Naskh Arabic; Latin text uses Noto Sans (both SIL OFL, packages/module-workflow/assets/fonts).
 */
const FONTS = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../assets/fonts');
const AR_RE = /[؀-ۿ]/;

export interface SellLine { labelEn: string; labelAr: string; amount: number }
export interface QuotePdfData {
  brand: { name: string; nameAr: string | null; color: string; contact: string | null; termsEn: string | null; termsAr: string | null; logo: { bytes: Uint8Array; type: string } | null };
  quote: { reference: string; version: number; date: string; validUntil: string | null; currency: string; total: number };
  customer: string | null;
  shipment: { mode: string | null; origin: string | null; destination: string | null; container: string | null; cargo: string | null; incoterm: string | null; readyDate: string | null; transitDays: number | null };
  lines: SellLine[];
}

const SECTION_LABEL: Record<string, [string, string]> = { freight: ['Ocean freight', 'الشحن البحري'], origin: ['Origin charges', 'رسوم المنشأ'], destination: ['Destination charges', 'رسوم الوجهة'] };
const L = {
  quotation: ['Quotation', 'عرض سعر'], no: ['Quotation no.', 'رقم العرض'], date: ['Date', 'التاريخ'], valid: ['Valid until', 'صالح حتى'], to: ['Prepared for', 'مقدم إلى'], mode: ['Service', 'نوع الشحن'],
  pol: ['Port of loading', 'ميناء الشحن'], pod: ['Port of discharge', 'ميناء التفريغ'], container: ['Equipment', 'الحاوية'], cargo: ['Cargo', 'البضاعة'], incoterm: ['Incoterm', 'شرط التسليم'],
  ready: ['Cargo ready', 'تاريخ الجاهزية'], transit: ['Transit time', 'مدة العبور'], desc: ['Description', 'البيان'], amount: ['Amount', 'المبلغ'], total: ['Total', 'الإجمالي'], terms: ['Terms', 'الشروط'],
} as const;
const MODE: Record<string, [string, string]> = { FCL: ['FCL (full container)', 'حاوية كاملة'], LCL: ['LCL (consolidated)', 'شحن مجمّع'] };
const money = (n: number, c: string) => `${c} ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function renderQuotePdf(d: QuotePdfData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: `${d.quote.reference} Quotation`, Author: d.brand.name } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.registerFont('en', path.join(FONTS, 'NotoSans-Regular.ttf'));
    doc.registerFont('enb', path.join(FONTS, 'NotoSans-Bold.ttf'));
    doc.registerFont('ar', path.join(FONTS, 'NotoNaskhArabic-Regular.ttf'));
    doc.registerFont('arb', path.join(FONTS, 'NotoNaskhArabic-Bold.ttf'));
    const W = 595.28, M = 40, R = W - M, brand = d.brand.color;
    const ink = '#1f2933', muted = '#6b7280';
    const en = (t: string, x: number, y: number, o: { w?: number; size?: number; bold?: boolean; color?: string; align?: 'left' | 'right' | 'center' } = {}) => doc.font(o.bold ? 'enb' : 'en').fontSize(o.size ?? 10).fillColor(o.color ?? ink).text(t, x, y, { width: o.w ?? 200, align: o.align ?? 'left', lineBreak: false });
    // Arabic: shaped by the font; set right-to-left (features rtla), right-aligned to the edge of its box
    const ar = (t: string, xRight: number, y: number, o: { w?: number; size?: number; bold?: boolean; color?: string } = {}) => doc.font(o.bold ? 'arb' : 'ar').fontSize((o.size ?? 10) + 1).fillColor(o.color ?? ink).text(t, xRight - (o.w ?? 200), y - 1, { width: o.w ?? 200, align: 'right', features: ['rtla'], lineBreak: false } as never);
    /** A value in whichever script it is written in, in the middle column. */
    const val = (t: string, x: number, y: number, w: number, o: { bold?: boolean } = {}) => (AR_RE.test(t) ? ar(t, x + w, y, { w, bold: o.bold }) : en(t, x, y, { w, bold: o.bold }));

    // header band
    doc.rect(0, 0, W, 8).fill(brand);
    let y = 28;
    if (d.brand.logo) { try { doc.image(Buffer.from(d.brand.logo.bytes), M, y, { fit: [120, 48] }); } catch { /* a bad logo never stops a quotation */ } }
    en(d.brand.name, d.brand.logo ? M + 130 : M, y + 2, { w: 250, size: 16, bold: true, color: brand });
    if (d.brand.nameAr) ar(d.brand.nameAr, R, y + 2, { w: 250, size: 16, bold: true, color: brand });
    if (d.brand.contact) { if (AR_RE.test(d.brand.contact)) ar(d.brand.contact, R, y + 28, { w: 300, size: 8, color: muted }); else en(d.brand.contact, d.brand.logo ? M + 130 : M, y + 28, { w: 360, size: 8, color: muted }); }
    y = 92;
    doc.moveTo(M, y).lineTo(R, y).lineWidth(0.7).strokeColor(brand).stroke();
    y += 12;
    en(L.quotation[0], M, y, { size: 20, bold: true });
    ar(L.quotation[1], R, y, { size: 20, bold: true, w: 200 });
    y += 40;

    const row = (label: readonly [string, string], value: string | null, bold = false, arExtra: string | null = null) => {
      if (!value) return;
      en(label[0], M, y, { w: 130, color: muted, size: 9 });
      val(value, M + 140, y, 240, { bold });
      ar(arExtra ? `${label[1]}: ${arExtra}` : label[1], R, y, { w: 150, color: muted, size: 9 });
      y += 18;
    };
    row(L.no, `${d.quote.reference}  v${d.quote.version}`);
    row(L.date, d.quote.date);
    row(L.valid, d.quote.validUntil, true);
    row(L.to, d.customer);
    y += 6;
    const s = d.shipment;
    row(L.mode, s.mode ? (MODE[s.mode]?.[0] ?? s.mode) : null, false, s.mode ? (MODE[s.mode]?.[1] ?? null) : null);
    row(L.pol, s.origin);
    row(L.pod, s.destination);
    row(L.container, s.container);
    row(L.cargo, s.cargo);
    row(L.incoterm, s.incoterm);
    row(L.ready, s.readyDate);
    row(L.transit, s.transitDays ? `${s.transitDays} days` : null, false, s.transitDays ? `${s.transitDays} أيام` : null);
    y += 10;

    // price table
    doc.rect(M, y, R - M, 22).fill(brand);
    en(L.desc[0], M + 8, y + 5, { w: 200, bold: true, color: '#ffffff', size: 9 });
    en(L.amount[0], M + 200, y + 5, { w: 120, bold: true, color: '#ffffff', size: 9, align: 'center' });
    ar(L.desc[1], R - 8, y + 4, { w: 200, bold: true, color: '#ffffff', size: 9 });
    y += 28;
    for (const l of d.lines) {
      if (y > 740) { doc.addPage(); y = 50; }
      en(l.labelEn, M + 8, y, { w: 200 });
      en(money(l.amount, d.quote.currency), M + 200, y, { w: 120, align: 'center' });
      ar(l.labelAr, R - 8, y, { w: 200 });
      y += 20;
      doc.moveTo(M, y - 4).lineTo(R, y - 4).lineWidth(0.3).strokeColor('#d1d5db').stroke();
    }
    y += 4;
    doc.rect(M, y - 2, R - M, 26).fill('#f3f4f6');
    en(L.total[0], M + 8, y + 4, { w: 200, bold: true, size: 11 });
    en(money(d.quote.total, d.quote.currency), M + 200, y + 4, { w: 120, align: 'center', bold: true, size: 11, color: brand });
    ar(L.total[1], R - 8, y + 3, { w: 200, bold: true, size: 11 });
    y += 40;

    if (d.brand.termsEn || d.brand.termsAr) {
      if (y > 640) { doc.addPage(); y = 50; }
      en(L.terms[0], M, y, { bold: true, size: 9, color: muted }); ar(L.terms[1], R, y, { bold: true, size: 9, color: muted, w: 100 });
      y += 16;
      if (d.brand.termsEn) { doc.font('en').fontSize(8).fillColor(ink); const h = doc.heightOfString(d.brand.termsEn, { width: R - M }); doc.text(d.brand.termsEn, M, y, { width: R - M }); y += h + 8; }
      if (d.brand.termsAr) {
        doc.font('ar').fontSize(9);
        for (const para of d.brand.termsAr.split(/\n+/)) { const h = doc.heightOfString(para, { width: R - M, features: ['rtla'] } as never); doc.fillColor(ink).text(para, M, y, { width: R - M, align: 'right', features: ['rtla'] } as never); y += h + 4; }
      }
    }
    doc.end();
  });
}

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
  const build = cq.build as { lines?: Array<{ section: string; total: number; currency: string }> } | null;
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
    shipment: { mode: job.mode, origin: route(job.origin_port, job.origin_country), destination: route(job.destination_port, job.destination_country), container: job.mode === 'FCL' ? [job.container_count && `${job.container_count} x`, job.container_type].filter(Boolean).join(' ') || null : job.volume_cbm ? `${job.volume_cbm} cbm` : null, cargo: job.commodity, incoterm: job.incoterm, readyDate: job.ready_date instanceof Date ? `${job.ready_date.getFullYear()}-${String(job.ready_date.getMonth() + 1).padStart(2, '0')}-${String(job.ready_date.getDate()).padStart(2, '0')}` : job.ready_date ? String(job.ready_date).slice(0, 10) : null, transitDays: null },
    lines,
  };
}
