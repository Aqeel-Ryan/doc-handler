/**
 * The customs value of a consignment and the duty and import VAT estimated from it. Pure: the caller supplies the tariff rate of each line and the country's configured figures.
 * Nothing is assumed: a figure that is not entered (freight, insurance, an exchange rate, the VAT rate) is named as a problem and the part that depends on it is not estimated.
 */
export type CostIncluded = { freight: boolean; insurance: boolean; delivered: boolean };

/** What the invoice price already includes, by Incoterm 2020. EXW/FCA/FAS/FOB: neither freight nor insurance; CFR/CPT: freight; CIF/CIP: both; DAP/DPU/DDP: delivered, both (costs after arrival may need to be taken out). */
export const INCOTERM_INCLUDES: Record<string, CostIncluded> = {
  EXW: { freight: false, insurance: false, delivered: false }, FCA: { freight: false, insurance: false, delivered: false }, FAS: { freight: false, insurance: false, delivered: false }, FOB: { freight: false, insurance: false, delivered: false },
  CFR: { freight: true, insurance: false, delivered: false }, CPT: { freight: true, insurance: false, delivered: false },
  CIF: { freight: true, insurance: true, delivered: false }, CIP: { freight: true, insurance: true, delivered: false },
  DAP: { freight: true, insurance: true, delivered: true }, DPU: { freight: true, insurance: true, delivered: true }, DDP: { freight: true, insurance: true, delivered: true },
};

export interface ValueLine { lineNo: number; value: number | null; dutyPercent: number | null; /** the tariff line has a per-unit duty this estimate does not compute */ specificDuty?: boolean; hs?: string | null }
export interface ValueInput {
  incoterm: string | null; currency: string | null; lines: ValueLine[];
  freight: number | null; insurance: number | null; other: number | null;
  /** the country's customs currency, and the rate from the invoice currency to it (with where it came from) */
  customsCurrency: string | null; rate: { value: number; source: string; date: string } | null;
  vatPercent: number | null; /** a configured insurance rate (percent of the goods value) used only when insurance is owed and none was entered */ insurancePercent: number | null;
}
export interface ValueResult {
  goodsValue: number | null; freightAdded: number; insuranceAdded: number; otherAdded: number; cifInvoiceCurrency: number | null;
  customsCurrency: string | null; rate: ValueInput['rate']; cif: number | null;
  lines: Array<{ lineNo: number; value: number; cif: number | null; dutyPercent: number | null; duty: number | null }>;
  duty: number | null; vatBase: number | null; vat: number | null; problems: string[]; notes: string[];
}
const r2 = (n: number) => Math.round(n * 100) / 100;

export function computeCustoms(i: ValueInput): ValueResult {
  const problems: string[] = [], notes: string[] = [];
  const empty: ValueResult = { goodsValue: null, freightAdded: 0, insuranceAdded: 0, otherAdded: 0, cifInvoiceCurrency: null, customsCurrency: i.customsCurrency, rate: i.rate, cif: null, lines: [], duty: null, vatBase: null, vat: null, problems, notes };
  const priced = i.lines.filter((l) => l.value != null);
  if (!i.lines.length) { problems.push('There are no goods lines.'); return empty; }
  if (priced.length !== i.lines.length) problems.push('Every line needs its value.');
  if (!priced.length) return empty;
  const goods = r2(priced.reduce((s, l) => s + l.value!, 0));
  const inc = i.incoterm ? INCOTERM_INCLUDES[i.incoterm] : undefined;
  if (!i.incoterm) problems.push('The Incoterm is not known, so it cannot be said what freight and insurance to add.');
  else if (!inc) problems.push(`"${i.incoterm}" is not an Incoterm 2020.`);
  let freightAdded = 0, insuranceAdded = 0;
  if (inc) {
    if (!inc.freight) { if (i.freight == null) problems.push(`Freight is not entered, and ${i.incoterm} does not include it.`); else freightAdded = i.freight; }
    if (!inc.insurance) {
      if (i.insurance != null) insuranceAdded = i.insurance;
      else if (i.insurancePercent != null) { insuranceAdded = r2(goods * i.insurancePercent / 100); notes.push(`Insurance is the configured ${i.insurancePercent}% of the goods value.`); }
      else problems.push(`Insurance is not entered, and ${i.incoterm} does not include it.`);
    }
    if (inc.delivered) notes.push(`${i.incoterm} is a delivered term: charges after arrival that are in the price may need to be taken out of the customs value.`);
  }
  const otherAdded = i.other ?? 0;
  const cifInv = r2(goods + freightAdded + insuranceAdded + otherAdded);
  let cif: number | null = null;
  if (!i.currency) problems.push('The invoice currency is not known.');
  else if (!i.customsCurrency) problems.push('The customs currency of the country is not configured.');
  else if (i.currency === i.customsCurrency) cif = cifInv;
  else if (!i.rate) problems.push(`No exchange rate from ${i.currency} to ${i.customsCurrency} is entered. Enter the rate, where it comes from and its date.`);
  else cif = r2(cifInv * i.rate.value);
  const base = cif ?? null;
  const lines = priced.map((l) => {
    const share = goods > 0 ? l.value! / goods : 0;
    const lineCif = base == null ? null : r2(base * share);
    const specific = !!l.specificDuty;
    if (specific) problems.push(`Line ${l.lineNo} has a duty per unit, which is not estimated here.`);
    if (l.dutyPercent == null && !specific) problems.push(`Line ${l.lineNo} has no duty rate (its code is missing or not in the tariff).`);
    return { lineNo: l.lineNo, value: l.value!, cif: lineCif, dutyPercent: l.dutyPercent, duty: lineCif == null || l.dutyPercent == null ? null : r2(lineCif * l.dutyPercent / 100) };
  });
  const dutyKnown = lines.every((l) => l.duty != null);
  const duty = base != null && dutyKnown && !lines.some((l) => l.dutyPercent == null) ? r2(lines.reduce((s, l) => s + l.duty!, 0)) : null;
  let vatBase: number | null = null, vat: number | null = null;
  if (i.vatPercent == null) notes.push('No import VAT rate is configured for this country, so VAT is not estimated.');
  else if (duty != null && base != null) { vatBase = r2(base + duty); vat = r2(vatBase * i.vatPercent / 100); }
  if (base != null) notes.push('The allocation of freight and insurance to lines is by value.');
  return { goodsValue: goods, freightAdded, insuranceAdded, otherAdded, cifInvoiceCurrency: cifInv, customsCurrency: i.customsCurrency, rate: i.rate, cif, lines, duty, vatBase, vat, problems: [...new Set(problems)], notes };
}
