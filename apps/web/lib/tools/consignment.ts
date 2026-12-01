/**
 * Consignment note TEMPLATE generator. A simple road consignment note laid out on the usual boxes (consignor, consignee, place of taking over and of delivery, carrier, goods, packages,
 * weight, instructions, signatures). It is a template to print and fill in or to carry the details; it is NOT the official CMR form, whose boxes and printing are prescribed.
 * The details never leave the browser.
 */
export const FIELDS = ['consignorName', 'consignorAddress', 'consigneeName', 'consigneeAddress', 'takingOverPlace', 'takingOverDate', 'deliveryPlace', 'carrierName', 'vehicleReg', 'trailerReg', 'marks', 'packages', 'packingType', 'goods', 'hsCode', 'grossWeightKg', 'volumeCbm', 'senderInstructions', 'paymentTerms', 'documentsAttached', 'reference'] as const;
export type Field = (typeof FIELDS)[number];
export type NoteData = Record<Field, string>;
export const blank = (): NoteData => Object.fromEntries(FIELDS.map((f) => [f, ''])) as NoteData;
export const REQUIRED: Field[] = ['consignorName', 'consigneeName', 'takingOverPlace', 'deliveryPlace', 'goods'];

export interface Problem { field: Field; code: 'required' | 'number' | 'date' | 'long' }
/** What is missing or not right. A weight or a count must be a number, a date must be a real date, nothing may be absurdly long. */
export function check(d: NoteData): Problem[] {
  const out: Problem[] = [];
  for (const f of REQUIRED) if (!d[f].trim()) out.push({ field: f, code: 'required' });
  for (const f of ['packages', 'grossWeightKg', 'volumeCbm'] as Field[]) if (d[f].trim() && !/^\d+(\.\d+)?$/.test(d[f].trim())) out.push({ field: f, code: 'number' });
  if (d.takingOverDate.trim()) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d.takingOverDate.trim()); const dt = m ? new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!)) : null; if (!m || !dt || dt.getUTCMonth() !== +m[2]! - 1) out.push({ field: 'takingOverDate', code: 'date' }); }
  for (const f of FIELDS) if (d[f].length > 2000) out.push({ field: f, code: 'long' });
  return out;
}
/** The note as plain text (to copy into an email or a system), one line per filled box. */
export function asText(d: NoteData, labels: Record<Field, string>): string {
  return FIELDS.filter((f) => d[f].trim()).map((f) => `${labels[f]}: ${d[f].trim()}`).join('\n');
}
