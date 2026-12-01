import type { Tx } from '@marsa/db';
import { computeCustoms, isTariffCode, tariffCodeLengthOf, VALUE_FIELDS } from '@marsa/kernel';
import { convert, fxRates, libraryHit, rulesForJob, type QuoteDuties } from '@marsa/module-workflow';
import { lookupTariffFor } from '@marsa/module-requirements';

/**
 * Duties and taxes on a customer quotation. Only where the company pays customs for the customer: DDP, or a quotation marked "clearance included". On any other terms there is no duty
 * line at all. With goods value, goods description and a tariff code (the customer's library has a confirmed one, or the person picked one) the estimate uses the country's loaded
 * tariff, its import VAT and a customs value built from this quotation's own freight; otherwise the line says "at cost" and gives no amount. Never added to the price, never with margin.
 */
export async function quoteDuties(tx: Tx, jobId: string, clearanceIncluded: boolean, now: Date): Promise<(sell: number, currency: string) => Promise<QuoteDuties | null>> {
  const job = (await tx.query(`SELECT customer_name, commodity, incoterm, cargo_value, cargo_currency, hs_code FROM job WHERE id = $1`, [jobId])).rows[0] as { customer_name: string | null; commodity: string | null; incoterm: string | null; cargo_value: unknown; cargo_currency: string | null; hs_code: string | null };
  const applies = clearanceIncluded || job.incoterm?.trim().toUpperCase() === 'DDP';
  return async (sell, currency) => {
    if (!applies) return null;
    const atCost = (why: string): QuoteDuties => ({ basis: 'at_cost', note: `Duties and taxes: at cost. We will invoice what customs charges, exactly as paid and without any margin. (${why})` });
    const rules = await rulesForJob(tx, jobId);
    if (rules.status !== 'ok') return atCost('no customs rules are set up for the destination');
    const value = job.cargo_value == null ? null : Number(job.cargo_value);
    if (!value || !job.cargo_currency || !job.commodity) return atCost('the goods value and description are not known yet');
    const lib = await libraryHit(tx, job.customer_name, job.commodity);
    const code = lib?.code12 ?? (job.hs_code && isTariffCode(job.hs_code, tariffCodeLengthOf(rules.profile.fields)) ? job.hs_code : null);
    if (!code) return atCost('no tariff code is confirmed for these goods');
    const t = await lookupTariffFor(tx, rules.country, code, now);
    if (t.status !== 'found' || !t.line || t.line.duty_percent == null || t.line.duty_specific || t.line.is_prohibited) return atCost('the tariff rate for this code is not available');
    const f = rules.profile.fields;
    const cc = typeof f[VALUE_FIELDS.customsCurrency]?.value === 'string' ? (f[VALUE_FIELDS.customsCurrency]!.value as string) : null;
    const vat = typeof f[VALUE_FIELDS.importVatPercent]?.value === 'number' ? (f[VALUE_FIELDS.importVatPercent]!.value as number) : null;
    if (!cc) return atCost('the customs currency is not set');
    const rates = await fxRates(tx);
    const toCc = (x: number, cur: string) => convert(x, cur, cc, rates);
    const goodsCc = toCc(value, job.cargo_currency.trim()), freightCc = toCc(sell, currency);
    if (goodsCc == null || freightCc == null) return atCost('there is no exchange rate for these currencies');
    const deemed = f[VALUE_FIELDS.deemedInsurance]?.value;
    const r = computeCustoms({ incoterm: 'FOB', currency: cc, lines: [{ lineNo: 1, value: goodsCc, dutyPercent: t.line.duty_percent }], freight: freightCc, insurance: typeof deemed === 'number' ? null : 0, other: null, customsCurrency: cc, rate: null, vatPercent: vat, deemedInsurance: typeof deemed === 'number' ? { percent: deemed } : null, originCharges: null, inlandPlace: false, placeBeyondPort: false, postArrivalTransport: null, includedDutyVat: null, shownSeparately: false, separatelyEvidence: null });
    if (r.cif == null || r.duty == null || r.problems.length) return atCost(r.problems[0] ?? 'the customs value cannot be built');
    const money = (n: number) => `${cc} ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const parts = [`customs duty about ${money(r.duty)}`, ...(r.vat != null ? [`import VAT about ${money(r.vat)}`] : [])];
    return {
      basis: 'estimate', duty: r.duty, vat: r.vat ?? undefined, currency: cc,
      note: `Duties and taxes (estimate): ${parts.join(' and ')}, on a customs value of ${money(r.cif)} (goods plus this freight) under tariff code ${code} (${t.edition?.name ?? 'the loaded tariff'}${typeof deemed === 'number' ? '' : '; before insurance'}${r.vat == null ? '; import VAT is not included: no rate is set' : ''}). They are passed on at cost, as customs charges them, without any margin.`,
    };
  };

}
