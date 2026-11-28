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

/** Regimes that carry no import duty: goods in transit, re-exported, exported, in a bonded warehouse or free zone, or admitted temporarily. */
export const NO_IMPORT_DUTY_REGIMES: readonly string[] = ['transit', 're_export', 'export', 'bonded_entry', 'free_zone_entry', 'temporary_admission'];
export interface ValueLine { /** duty-free for this reason (for example a bloc certificate of origin): counted as no duty, with the reason on the line */ exemptReason?: string | null; lineNo: number; value: number | null; dutyPercent: number | null; /** the tariff line has a per-unit (specific or mixed) duty this estimate does not compute; the text is the rate as the tariff states it */ specificDuty?: boolean; specificText?: string | null; hs?: string | null }
export interface ValueInput {
  incoterm: string | null; currency: string | null; lines: ValueLine[];
  freight: number | null; insurance: number | null; other: number | null;
  /** the country's customs currency, and the rate from the invoice currency to it (with where it came from) */
  customsCurrency: string | null; rate: { value: number; source: string; date: string } | null;
  vatPercent: number | null;
  /** The declaration's regime: where it carries no import duty, no duty or VAT is estimated at all. */
  regime?: string | null;
  /** What the country's duty is charged on: the value with freight and insurance (CIF, the default) or without them (FOB). From the country profile. */
  dutyBase?: 'CIF' | 'FOB';
  /** The Owner's "deemed insurance when not insured" (country profile): a percentage of the goods value is applied when insurance is owed and none was entered; rule text is only shown. Empty by default. */
  deemedInsurance: { percent: number } | { text: string } | null;
  /** EXW, and FCA at an inland place: what it cost to bring the goods to the loading point (inland transport to the port + loading). Entered. */
  originCharges: number | null; inlandPlace: boolean;
  /** DAP/DPU/DDP, and CPT/CIP with a named place beyond the port of entry: costs after arrival that are in the price, taken out only when the invoice shows them separately (with where it shows them). */
  placeBeyondPort: boolean; postArrivalTransport: number | null; includedDutyVat: number | null; shownSeparately: boolean; separatelyEvidence: string | null;
}
export interface ValueFinding { ruleId: string; severity: 'critical' | 'high' | 'medium'; title: string; detail: string }
export interface ValueResult {
  goodsValue: number | null; originAdded: number; deducted: number; findings: ValueFinding[]; freightAdded: number; insuranceAdded: number; otherAdded: number; cifInvoiceCurrency: number | null;
  customsCurrency: string | null; rate: ValueInput['rate']; cif: number | null;
  lines: Array<{ lineNo: number; value: number; cif: number | null; dutyPercent: number | null; duty: number | null; notEstimated: string | null; exempt: string | null }>;
  /** why no import duty is estimated (the regime), else null */ noDutyBecause: string | null;
  /** lines whose duty is specific or mixed: never counted as zero, left out of the total */ excludedSpecific: number[];
  duty: number | null; vatBase: number | null; vat: number | null; problems: string[]; notes: string[];
}
const r2 = (n: number) => Math.round(n * 100) / 100;

export function computeCustoms(i: ValueInput): ValueResult {
  const problems: string[] = [], notes: string[] = [];
  const findings: ValueFinding[] = [];
  const empty: ValueResult = { goodsValue: null, originAdded: 0, deducted: 0, findings, freightAdded: 0, insuranceAdded: 0, otherAdded: 0, cifInvoiceCurrency: null, customsCurrency: i.customsCurrency, rate: i.rate, cif: null, lines: [], excludedSpecific: [], noDutyBecause: null, duty: null, vatBase: null, vat: null, problems, notes };
  const priced = i.lines.filter((l) => l.value != null);
  const noDuty = i.regime && NO_IMPORT_DUTY_REGIMES.includes(i.regime) ? i.regime : null;
  if (!i.lines.length) { problems.push('There are no goods lines.'); return empty; }
  if (priced.length !== i.lines.length) problems.push('Every line needs its value.');
  if (!priced.length) return empty;
  const goods = r2(priced.reduce((s, l) => s + l.value!, 0));
  const inc = i.incoterm ? INCOTERM_INCLUDES[i.incoterm] : undefined;
  if (!i.incoterm) problems.push('The Incoterm is not known, so it cannot be said what freight and insurance to add.');
  else if (!inc) problems.push(`"${i.incoterm}" is not an Incoterm 2020.`);
  let freightAdded = 0, insuranceAdded = 0, originAdded = 0, deducted = 0;
  const originTerm = i.incoterm === 'EXW' || (i.incoterm === 'FCA' && i.inlandPlace);
  if (originTerm) {
    if (i.originCharges == null) problems.push(`Origin charges (inland transport to the port and loading) are not entered, and ${i.incoterm}${i.incoterm === 'FCA' ? ' at an inland place' : ''} does not include them.`);
    else originAdded = i.originCharges;
  }
  if (inc) {
    if (!inc.freight) { if (i.freight == null) problems.push(`Freight is not entered, and ${i.incoterm} does not include it.`); else freightAdded = i.freight; }
    if (!inc.insurance) {
      if (i.insurance != null) insuranceAdded = i.insurance;
      else if (i.deemedInsurance && 'percent' in i.deemedInsurance) { insuranceAdded = r2(goods * i.deemedInsurance.percent / 100); notes.push(`Not insured: ${i.deemedInsurance.percent}% of the goods value is added as deemed insurance (the country's rule).`); }
      else {
        problems.push(`Insurance is not entered, and ${i.incoterm} does not include it.`);
        if (i.deemedInsurance && 'text' in i.deemedInsurance) notes.push(`The country's rule for goods that are not insured: ${i.deemedInsurance.text}`);
      }
    }
  }
  // Terms that carry the goods beyond the port of entry: what the price pays for after arrival comes out of the customs value, but only when the invoice shows it separately.
  const beyond = ['DAP', 'DPU', 'DDP'].includes(i.incoterm ?? '') || (['CPT', 'CIP'].includes(i.incoterm ?? '') && i.placeBeyondPort);
  if (beyond) {
    const wanted: Array<[string, number | null]> = [['Transport after the port of entry', i.postArrivalTransport]];
    if (i.incoterm === 'DDP') wanted.push(['Import duty and VAT included in the price', i.includedDutyVat]);
    const entered = wanted.filter(([, v]) => v != null && v > 0);
    if (i.shownSeparately && i.separatelyEvidence?.trim()) {
      for (const [label, v] of wanted) if (v == null) problems.push(`${label}: enter the amount shown separately on the invoice.`);
      deducted = r2(entered.reduce((sum, [, v]) => sum + v!, 0));
      if (deducted) notes.push(`Taken out of the customs value because the invoice shows them separately (${i.separatelyEvidence!.trim()}): ${entered.map(([l, v]) => `${l.toLowerCase()} ${v}`).join(', ')}.`);
    } else {
      if (i.shownSeparately) problems.push('Say where on the invoice the delivery costs are shown separately (the evidence).');
      findings.push({ ruleId: 'CUSTOMS.value.delivery_not_separate', severity: 'high', title: 'Delivery after the port of entry is in the price and not shown separately on the invoice', detail: `${i.incoterm} includes costs after arrival${i.incoterm === 'DDP' ? ', and the import duty and VAT' : ''}. They are not shown separately on the invoice, so nothing was deducted and the customs value may be too high. Ask the seller for an invoice that shows them.` });
      notes.push('No deduction was made: the delivery costs are not shown separately on the invoice.');
    }
  }
  const otherAdded = i.other ?? 0;
  const cifInv = r2(Math.max(0, goods + originAdded + freightAdded + insuranceAdded + otherAdded - deducted));
  // the value duty is charged on: with freight and insurance (CIF) or without them (FOB), as the country's profile says
  const baseInv = i.dutyBase === 'FOB' ? r2(Math.max(0, cifInv - freightAdded - insuranceAdded)) : cifInv;
  if (i.dutyBase === 'FOB') notes.push('This country charges duty on the value without freight and insurance (FOB), as its profile says.');
  let cif: number | null = null;
  if (!i.currency) problems.push('The invoice currency is not known.');
  else if (!i.customsCurrency) problems.push('The customs currency of the country is not configured.');
  else if (i.currency === i.customsCurrency) cif = baseInv;
  else if (!i.rate) problems.push(`No exchange rate from ${i.currency} to ${i.customsCurrency} is entered. Enter the rate, where it comes from and its date.`);
  else cif = r2(baseInv * i.rate.value);
  const base = cif ?? null;
  const lines = priced.map((l) => {
    const share = goods > 0 ? l.value! / goods : 0;
    const lineCif = base == null ? null : r2(base * share);
    const specific = !!l.specificDuty;
    if (!noDuty && !l.exemptReason && l.dutyPercent == null && !specific) problems.push(`Line ${l.lineNo} has no duty rate (its code is missing or not in the tariff).`);
    if (noDuty) return { lineNo: l.lineNo, value: l.value!, cif: lineCif, dutyPercent: null, duty: null, notEstimated: null, exempt: null };
    if (l.exemptReason) return { lineNo: l.lineNo, value: l.value!, cif: lineCif, dutyPercent: 0, duty: lineCif == null ? null : 0, notEstimated: null, exempt: l.exemptReason };
    return { lineNo: l.lineNo, value: l.value!, cif: lineCif, dutyPercent: specific ? null : l.dutyPercent, duty: specific || lineCif == null || l.dutyPercent == null ? null : r2(lineCif * l.dutyPercent / 100), notEstimated: specific ? `Not estimated: specific duty (${l.specificText ?? 'rate per unit'})` : null, exempt: null };
  });
  const excludedSpecific = lines.filter((l) => l.notEstimated).map((l) => l.lineNo);
  if (noDuty) { notes.push(`No import duty estimate: this is a ${noDuty.replace(/_/g, ' ')} declaration, which carries no import duty.`); return { goodsValue: goods, excludedSpecific: [], noDutyBecause: noDuty, originAdded, deducted, findings, freightAdded, insuranceAdded, otherAdded, cifInvoiceCurrency: cifInv, customsCurrency: i.customsCurrency, rate: i.rate, cif, lines, duty: null, vatBase: null, vat: null, problems: [...new Set(problems)], notes }; }
  if (i.regime === 'free_zone_release' || i.regime === 'bonded_release') notes.push(`Released from the ${i.regime === 'free_zone_release' ? 'free zone' : 'bonded warehouse'} into free circulation: taxed as an import (duty and VAT as on an ordinary import).`);
  for (const l of lines.filter((x) => x.exempt)) notes.push(`Line ${l.lineNo} is duty-free: ${l.exempt}.`);
  const counted = lines.filter((l) => !l.notEstimated);
  if (excludedSpecific.length) notes.push(`Estimate excludes ${excludedSpecific.length} line${excludedSpecific.length === 1 ? '' : 's'} with specific duty.`);
  const duty = base != null && !counted.some((l) => l.duty == null) && counted.length > 0 ? r2(counted.reduce((s, l) => s + l.duty!, 0)) : null;
  let vatBase: number | null = null, vat: number | null = null;
  if (i.vatPercent == null) notes.push('No import VAT rate is configured for this country, so VAT is not estimated.');
  else if (duty != null && base != null) { vatBase = r2(base + duty); vat = r2(vatBase * i.vatPercent / 100); }
  if (base != null) notes.push('The allocation of freight and insurance to lines is by value.');
  return { goodsValue: goods, excludedSpecific, noDutyBecause: null, originAdded, deducted, findings, freightAdded, insuranceAdded, otherAdded, cifInvoiceCurrency: cifInv, customsCurrency: i.customsCurrency, rate: i.rate, cif, lines, duty, vatBase, vat, problems: [...new Set(problems)], notes };
}
