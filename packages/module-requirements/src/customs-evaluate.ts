import type { Tx } from '@marsa/db';
import { computeCustoms, VALUE_FIELDS, type ValueResult } from '@marsa/kernel';
import { syncChecks, type CustomsCheckResult } from './customs-checks.ts';
import { lookupTariffFor, type TariffForCountry } from './tariff-editions.ts';

/**
 * The customs value and the checks of one job, read straight from its worksheet tables (lines, valuation, header) and worked with the job's country rules and tariff edition. The
 * caller says which country applies and what its profile holds (the workflow package decides that); this file never guesses a country.
 */
export interface EvalContext {
  country: string | null; /** the latest profile of an enabled country, else null */ fields: Record<string, { value: unknown }> | null; now: Date;
  /** a customer's standing instruction for insurance, which wins over the profile's deemed insurance */ instructionInsurancePercent?: number | null;
}
const num = (x: unknown) => (x == null || x === '' ? null : Number.isFinite(Number(x)) ? Number(x) : null);
const day = (d: unknown) => { if (!d) return null; const x = d as Date; return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };

export interface Estimate { incoterm: string | null; currency: string | null; estimate: ValueResult; tariffs: Array<TariffForCountry | null>; lines: Array<{ line_no: number; hs_code: string | null; value: number | null }> }

export async function estimateFor(tx: Tx, jobId: string, ctx: EvalContext, declData?: { incoterm?: string | null; invoice_currency?: string | null } | null): Promise<Estimate> {
  const lines = (await tx.query(`SELECT line_no, hs_code, value FROM declaration_line WHERE job_id = $1 ORDER BY line_no`, [jobId])).rows.map((r) => ({ line_no: r.line_no as number, hs_code: r.hs_code as string | null, value: num(r.value) }));
  const v = (await tx.query(`SELECT * FROM customs_valuation WHERE job_id = $1`, [jobId])).rows[0];
  const f = ctx.fields ?? {};
  const field = (k: string) => f[k]?.value;
  const incoterm: string | null = v?.incoterm ?? declData?.incoterm?.trim().toUpperCase().slice(0, 3) ?? null;
  const currency: string | null = v?.currency?.trim() ?? declData?.invoice_currency ?? null;
  const tariffs = await Promise.all(lines.map((l) => (l.hs_code ? lookupTariffFor(tx, ctx.country, l.hs_code, ctx.now) : Promise.resolve(null))));
  const deemedRaw = ctx.instructionInsurancePercent != null ? ctx.instructionInsurancePercent : field(VALUE_FIELDS.deemedInsurance);
  const deemed = deemedRaw == null || deemedRaw === '' ? null : typeof deemedRaw === 'number' || (typeof deemedRaw === 'string' && deemedRaw.trim() !== '' && Number.isFinite(Number(deemedRaw))) ? { percent: Number(deemedRaw) } : { text: String(deemedRaw) };
  const estimate = computeCustoms({
    incoterm, currency, freight: num(v?.freight), insurance: num(v?.insurance), other: num(v?.other_costs),
    customsCurrency: typeof field(VALUE_FIELDS.customsCurrency) === 'string' ? (field(VALUE_FIELDS.customsCurrency) as string) : null,
    rate: v?.exchange_rate != null && v.rate_source && v.rate_date ? { value: Number(v.exchange_rate), source: v.rate_source as string, date: day(v.rate_date)! } : null,
    vatPercent: num(field(VALUE_FIELDS.importVatPercent)), deemedInsurance: deemed,
    originCharges: num(v?.origin_charges), inlandPlace: !!v?.inland_place, placeBeyondPort: !!v?.place_beyond_port, postArrivalTransport: num(v?.post_arrival_transport), includedDutyVat: num(v?.included_duty_vat),
    shownSeparately: !!v?.shown_separately, separatelyEvidence: v?.separately_evidence ?? null,
    lines: lines.map((l, i) => { const t = tariffs[i]; return { lineNo: l.line_no, value: l.value, hs: l.hs_code, dutyPercent: t?.status === 'found' ? (t.line?.duty_percent ?? null) : null, specificDuty: !!t?.line?.duty_specific }; }),
  });
  return { incoterm, currency, estimate, tariffs, lines };
}

/** Works out and records the checks of a job (the value findings now; the pre-filing checks add to this list). */
export async function runCustomsChecks(tx: Tx, jobId: string, ctx: EvalContext, declData?: { incoterm?: string | null; invoice_currency?: string | null } | null): Promise<CustomsCheckResult[]> {
  const e = await estimateFor(tx, jobId, ctx, declData);
  const results: CustomsCheckResult[] = [];
  if (e.lines.length) {
    const f = e.estimate.findings.find((x) => x.ruleId === 'CUSTOMS.value.delivery_not_separate');
    results.push({
      ruleId: 'CUSTOMS.value.delivery_not_separate', severity: 'high', status: f ? 'fail' : e.incoterm && ['DAP', 'DPU', 'DDP', 'CPT', 'CIP'].includes(e.incoterm) ? 'pass' : 'na',
      title: f?.title ?? 'Delivery costs after the port of entry are shown separately on the invoice', detail: f?.detail ?? '', seen: { incoterm: e.incoterm, deducted: e.estimate.deducted },
    });
  }
  await syncChecks(tx, jobId, results, 'CUSTOMS.value.');
  return results;
}
