import type { Tx } from '@marsa/db';
import { audit, type LayoutDoc } from '@marsa/kernel';

/**
 * Whose invoice is it: ours (the forwarder's own, to a customer) or a supplier's (to us)? The title cannot say: a Saudi "TAX INVOICE / فاتورة ضريبية" is printed the same way by both. The seller's VAT number can: if
 * it is one of the company's own (Settings, one per country entity) the invoice is our own; if it is another number it is a supplier's. Found by code, before the model reads the document (the two kinds
 * are read against different field lists): from the Saudi e-invoice QR when the page carries one (the code names the seller), otherwise the first VAT number printed that is not the buyer's.
 * No number found, or no own numbers set to compare with: nothing is overridden, and the document is marked "direction unconfirmed" for a person.
 */
export const normaliseVat = (s: string) => s.normalize('NFKC').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).toUpperCase().replace(/[^A-Z0-9]/g, '');

const asciiDigits = (s: string) => s.normalize('NFKC').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
const LABEL = /(?:\bVAT\b|\bTRN\b|\bTIN\b|\bTAX\s*(?:REG(?:ISTRATION)?\w*|ID|NO\.?|NUMBER|NUM)\b|الرقم\s*الضريبي|رقم\s*التسجيل\s*الضريبي|الرقم\s*المميز)/i;
/** the number after a label: an optional two-letter country prefix, then 8 to 17 digits that may be spaced or dashed */
const NUMBER = /^[^0-9A-Z]{0,14}?(?:NO\.?|NUMBER|REG\w*|ID|:|#|-|\s)*([A-Z]{2}\s?)?([0-9][0-9 -]{6,20}[0-9])/i;
const BUYER = /\b(?:BILL(?:ED)?\s*TO|SOLD\s*TO|INVOICE\s*TO|CUSTOMER|BUYER|CONSIGNEE|SHIP\s*TO)\b|المشتري|العميل|فاتورة\s*إلى/i;
const SELLER = /\b(?:SELLER|SUPPLIER|ISSUED\s*BY|FROM)\b|البائع|المورد/i;
const BUYER_REACH = 3; // blocks after a buyer label that still belong to the buyer

export interface SellerVat { vat: string | null; from: 'qr' | 'text' | null; shown: string | null; found: number }

/** The seller's VAT number on the page: the QR's if there is one, else the first number printed outside the buyer's part. */
export function findSellerVat(layout: LayoutDoc, qrVat: string | null): SellerVat {
  if (qrVat) return { vat: normaliseVat(qrVat), from: 'qr', shown: qrVat, found: 1 };
  const blocks = layout.pages.flatMap((p) => [...p.blocks].sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0));
  let buyerLeft = 0;
  const found: Array<{ vat: string; shown: string }> = [];
  for (let k = 0; k < blocks.length; k++) {
    const b = blocks[k]!;
    const text = asciiDigits(b.text);
    if (BUYER.test(text) && !SELLER.test(text)) buyerLeft = BUYER_REACH; else if (SELLER.test(text)) buyerLeft = 0;
    const inBuyer = buyerLeft > 0;
    if (!BUYER.test(text) && buyerLeft > 0) buyerLeft--;
    const m = LABEL.exec(text);
    if (!m || inBuyer) continue;
    const rest = text.slice(m.index + m[0].length);
    // the number is in the next block when the label stands alone (a table of label and value columns)
    const n = NUMBER.exec(rest) ?? (/^[\s:#.A-Z-]{0,12}$/i.test(rest) ? NUMBER.exec(asciiDigits(blocks[k + 1]?.text ?? '')) : null);
    if (n) { const shown = `${n[1] ?? ''}${n[2]}`.trim(); const vat = normaliseVat(shown); if (vat.length >= 8) found.push({ vat, shown }); }
  }
  return { vat: found[0]?.vat ?? null, from: found.length ? 'text' : null, shown: found[0]?.shown ?? null, found: found.length };
}

export type Direction = { outcome: 'own' | 'supplier' | 'unconfirmed'; reason: string };
export function decideDirection(seller: SellerVat, ownVats: readonly string[]): Direction {
  if (!ownVats.length) return { outcome: 'unconfirmed', reason: 'The company has not entered its own VAT numbers (Settings), so there is nothing to compare the seller’s number with.' };
  if (!seller.vat) return { outcome: 'unconfirmed', reason: 'No VAT number of the seller was found on the document.' };
  const via = seller.from === 'qr' ? 'in the QR code' : 'printed on the page';
  return ownVats.includes(seller.vat)
    ? { outcome: 'own', reason: `The seller’s VAT number ${seller.shown} (${via}) is one of the company’s own.` }
    : { outcome: 'supplier', reason: `The seller’s VAT number ${seller.shown} (${via}) is not one of the company’s own.` };
}

export const INVOICE_TYPES = ['forwarder_invoice', 'supplier_invoice'] as const;

// ── the company's own numbers ──
export interface OwnVat { country: string; vat_no: string }
export async function listOwnVats(tx: Tx): Promise<OwnVat[]> { return (await tx.query(`SELECT country, vat_no FROM company_vat_number ORDER BY country`)).rows as OwnVat[]; }
/** Replaces the company's list (one number per country entity). Audit-logged with before and after. */
export async function saveOwnVats(tx: Tx, actor: string, rows: Array<{ country: string; vat_no: string }>): Promise<OwnVat[]> {
  const next = new Map<string, string>();
  for (const r of rows) {
    const country = r.country.trim().toUpperCase(), vat = normaliseVat(r.vat_no);
    if (!/^[A-Z]{2}$/.test(country)) throw Object.assign(new Error('The country is a two-letter code such as SA.'), { code: 'invalid' });
    if (!/^[A-Z0-9]{5,20}$/.test(vat)) throw Object.assign(new Error('A VAT number has 5 to 20 letters and digits.'), { code: 'invalid' });
    if (next.has(country)) throw Object.assign(new Error(`${country} is listed twice: one number per country entity.`), { code: 'invalid' });
    next.set(country, vat);
  }
  const before = await listOwnVats(tx);
  await tx.query(`DELETE FROM company_vat_number`);
  for (const [country, vat] of next) await tx.query(`INSERT INTO company_vat_number (tenant_id, country, vat_no, created_by) VALUES (app_current_tenant(), $1, $2, $3)`, [country, vat, actor]);
  const after = await listOwnVats(tx);
  await audit(tx, { actor, action: 'settings.own_vat_numbers', entity: 'company', entityId: null, data: { before, after } });
  return after;
}
