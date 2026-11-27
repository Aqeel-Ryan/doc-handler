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
    lines: lines.map((l, i) => { const t = tariffs[i]; const sd = t?.line?.duty_specific; return { lineNo: l.line_no, value: l.value, hs: l.hs_code, dutyPercent: t?.status === 'found' && !sd ? (t.line?.duty_percent ?? null) : null, specificDuty: !!sd, specificText: sd ? `${sd.currency ? `${sd.currency} ` : ''}${sd.amount}${sd.unit ? ` per ${sd.unit}` : ''}${t?.line?.duty_percent ? ` and ${t.line.duty_percent}%` : ''}` : null }; }),
  });
  return { incoterm, currency, estimate, tariffs, lines };
}

export interface CheckTask { title: string; detail: string; link: string }
export interface CheckOutcome { results: CustomsCheckResult[]; tasks: CheckTask[] }

const GCC = ['QA', 'AE', 'SA', 'KW', 'BH', 'OM'];
const WEIGHT_TOLERANCE = 0.005;
const numberIn = (raw: unknown): number | null => { const m = typeof raw === 'string' ? /-?\d[\d,]*\.?\d*/.exec(raw) : null; if (!m) return null; const x = Number(m[0].replace(/,/g, '')); return Number.isFinite(x) ? x : null; };
const COUNTRY_NAMES: Record<string, string> = { qatar: 'QA', 'united arab emirates': 'AE', uae: 'AE', 'saudi arabia': 'SA', ksa: 'SA', kuwait: 'KW', bahrain: 'BH', oman: 'OM', china: 'CN', india: 'IN', turkey: 'TR', germany: 'DE', japan: 'JP', 'south korea': 'KR', korea: 'KR', italy: 'IT', spain: 'ES', france: 'FR', 'united states': 'US', usa: 'US', 'united kingdom': 'GB', uk: 'GB', pakistan: 'PK', egypt: 'EG', thailand: 'TH', vietnam: 'VN', malaysia: 'MY', indonesia: 'ID' };
const iso2 = (raw: string | null): string | null => { if (!raw) return null; const t = raw.trim(); if (/^[A-Za-z]{2}$/.test(t)) return t.toUpperCase(); return COUNTRY_NAMES[t.toLowerCase().replace(/\s+/g, ' ')] ?? null; };

interface DocFacts { documentId: string; docType: string; fields: Record<string, string | null> }
async function documentsOf(tx: Tx, shipmentId: string | null): Promise<DocFacts[]> {
  if (!shipmentId) return [];
  const rows = (await tx.query(
    `SELECT d.id AS doc_id, d.doc_type, ef.path, ef.value_raw FROM document d JOIN document_version dv ON dv.document_id = d.id AND dv.replaced_at IS NULL
       LEFT JOIN extracted_field ef ON ef.document_version_id = dv.id AND ef.superseded_at IS NULL
      WHERE d.shipment_id = $1 AND d.merged_into_document_id IS NULL AND d.doc_type IS NOT NULL ORDER BY d.created_at`, [shipmentId])).rows as Array<{ doc_id: string; doc_type: string; path: string | null; value_raw: string | null }>;
  const by = new Map<string, DocFacts>();
  for (const r of rows) { const d = by.get(r.doc_id) ?? { documentId: r.doc_id, docType: r.doc_type, fields: {} }; if (r.path) d.fields[r.path] = r.value_raw; by.set(r.doc_id, d); }
  return [...by.values()];
}
const LABEL: Record<string, string> = { commercial_invoice: 'Commercial invoice', packing_list: 'Packing list', final_bill_of_lading: 'Bill of lading', draft_bill_of_lading: 'Draft bill of lading', air_waybill: 'Air waybill', sea_waybill: 'Sea waybill', certificate_of_origin: 'Certificate of origin' };
const link = (d: DocFacts) => ({ documentId: d.documentId, label: LABEL[d.docType] ?? d.docType, docType: d.docType });

/**
 * Works out and records the checks of a job: every check is pass, fail or not applicable, with the value seen and the documents it looked at. A failing check is also a problem in the
 * Problems list. Returns what the caller should raise as tasks (the pre-filing deadline).
 */
export async function runCustomsChecks(tx: Tx, jobId: string, ctx: EvalContext, declData?: { incoterm?: string | null; invoice_currency?: string | null } | null): Promise<CheckOutcome> {
  const e = await estimateFor(tx, jobId, ctx, declData);
  const job = (await tx.query(`SELECT id, reference, shipment_id, customer_name, direction, destination_country, hs_code FROM job WHERE id = $1`, [jobId])).rows[0] as { id: string; reference: string; shipment_id: string | null; customer_name: string | null; direction: string; destination_country: string | null };
  const results: CustomsCheckResult[] = [];
  const tasks: CheckTask[] = [];
  const docs = await documentsOf(tx, job.shipment_id);
  const docOf = (...types: string[]) => types.map((t) => docs.find((d) => d.docType === t)).find(Boolean);
  const lines = (await tx.query(`SELECT line_no, description_en, hs_code, origin_country, value, net_weight_kg, code_confirmed_by, permits FROM declaration_line WHERE job_id = $1 ORDER BY line_no`, [jobId])).rows as Array<{ line_no: number; description_en: string | null; hs_code: string | null; origin_country: string | null; value: unknown; net_weight_kg: unknown; code_confirmed_by: string | null; permits: Array<{ authority: string; reference: string }> }>;
  const f = ctx.fields ?? {};

  // value: delivery costs shown separately (from the customs value)
  if (lines.length) {
    const fd = e.estimate.findings.find((x) => x.ruleId === 'CUSTOMS.value.delivery_not_separate');
    results.push({ ruleId: 'CUSTOMS.value.delivery_not_separate', severity: 'high', status: fd ? 'fail' : e.incoterm && ['DAP', 'DPU', 'DDP', 'CPT', 'CIP'].includes(e.incoterm) ? 'pass' : 'na', title: fd?.title ?? 'Delivery costs after the port of entry are shown separately on the invoice', detail: fd?.detail ?? '', seen: { incoterm: e.incoterm, deducted: e.estimate.deducted } });
  }

  // documents against each other: weights, packages, totals, currency
  const inv = docOf('commercial_invoice'), pl = docOf('packing_list'), bl = docOf('final_bill_of_lading', 'draft_bill_of_lading', 'air_waybill', 'sea_waybill');
  const compare = (ruleId: string, title: string, path: string, a: DocFacts | undefined, b: DocFacts | undefined, tol: number, unit: string) => {
    const x = numberIn(a?.fields[path]), y = numberIn(b?.fields[path]);
    if (!a || !b || x == null || y == null) return results.push({ ruleId, severity: 'high', status: 'na', title, seen: { [a ? LABEL[a.docType] ?? a.docType : 'missing']: x, [b ? LABEL[b.docType] ?? b.docType : 'missing']: y } });
    const off = Math.abs(x - y) / Math.max(x, y, 1) > tol;
    results.push({ ruleId, severity: 'high', status: off ? 'fail' : 'pass', title, detail: off ? `The ${LABEL[a.docType] ?? a.docType} says ${x} ${unit} and the ${LABEL[b.docType] ?? b.docType} says ${y} ${unit}.` : '', seen: { [LABEL[a.docType] ?? a.docType]: x, [LABEL[b.docType] ?? b.docType]: y }, documents: [link(a), link(b)], fieldPath: path });
  };
  compare('CUSTOMS.docs.gross_weight', 'Gross weight agrees between the packing list and the bill of lading', 'cargo.gross_weight_kg', pl, bl, WEIGHT_TOLERANCE, 'kg');
  compare('CUSTOMS.docs.packages', 'Number of packages agrees between the packing list and the bill of lading', 'cargo.package_count', pl, bl, 0, 'packages');
  const invTotal = numberIn(inv?.fields['commercial.total_amount']);
  const lineTotal = lines.length && lines.every((l) => l.value != null) ? Math.round(lines.reduce((s, l) => s + Number(l.value), 0) * 100) / 100 : null;
  results.push(!inv || invTotal == null || lineTotal == null
    ? { ruleId: 'CUSTOMS.docs.invoice_total', severity: 'high', status: 'na', title: 'The goods lines add up to the invoice total', seen: { invoice_total: invTotal, lines_total: lineTotal } }
    : { ruleId: 'CUSTOMS.docs.invoice_total', severity: 'high', status: Math.abs(invTotal - lineTotal) > 0.01 ? 'fail' : 'pass', title: 'The goods lines add up to the invoice total', detail: Math.abs(invTotal - lineTotal) > 0.01 ? `The invoice total is ${invTotal} and the lines add up to ${lineTotal}.` : '', seen: { invoice_total: invTotal, lines_total: lineTotal }, documents: [link(inv)], fieldPath: 'commercial.total_amount' });
  const invCur = inv?.fields['commercial.currency']?.trim().toUpperCase().slice(0, 3) ?? null;
  results.push(!inv || !invCur || !e.currency ? { ruleId: 'CUSTOMS.docs.currency', severity: 'medium', status: 'na', title: 'The currency of the declaration is the invoice currency', seen: { invoice: invCur, declaration: e.currency } }
    : { ruleId: 'CUSTOMS.docs.currency', severity: 'medium', status: invCur === e.currency ? 'pass' : 'fail', title: 'The currency of the declaration is the invoice currency', detail: invCur === e.currency ? '' : `The invoice is in ${invCur} and the declaration in ${e.currency}.`, seen: { invoice: invCur, declaration: e.currency }, documents: [link(inv)] });

  // codes: 12 digits, in the tariff, confirmed by the declarant
  for (const [i, l] of lines.entries()) {
    const subject = `line:${l.line_no}`;
    const t = e.tariffs[i];
    const bad = !l.hs_code ? { status: 'missing' as const, message: `Line ${l.line_no} has no tariff code.` } : null;
    if (bad) { results.push({ ruleId: 'CUSTOMS.code.valid', subject, severity: 'high', status: 'fail', title: `Line ${l.line_no}: a 12-digit tariff code`, detail: `${bad.message} Find the 12-digit code.`, seen: { code: null } }); continue; }
    if (!ctx.country || !(await hasEdition(tx, ctx.country, ctx.now))) results.push({ ruleId: 'CUSTOMS.code.valid', subject, severity: 'high', status: 'na', title: `Line ${l.line_no}: the code is in the tariff`, detail: 'No official tariff is loaded for this country: no rule configured, no rate is guessed.', seen: { code: l.hs_code } });
    else results.push({ ruleId: 'CUSTOMS.code.valid', subject, severity: 'high', status: t?.status === 'found' ? 'pass' : 'fail', title: `Line ${l.line_no}: the code is in the tariff`, detail: t?.status === 'found' ? '' : `${l.hs_code} is not in the ${t?.edition?.name ?? 'loaded'} tariff. Find the 12-digit code.`, seen: { code: l.hs_code, edition: t?.edition?.name ?? null } });
    results.push({ ruleId: 'CUSTOMS.code.confirmed', subject, severity: 'medium', status: l.code_confirmed_by ? 'pass' : 'fail', title: `Line ${l.line_no}: the declarant has confirmed the code`, detail: l.code_confirmed_by ? '' : 'A declarant confirms the code before the declaration is filed.', seen: { code: l.hs_code, confirmed_by: l.code_confirmed_by } });

    // permits: a restricted or permit-required code needs a permit attached for its authority; a prohibited one cannot be filed
    const line = t?.line;
    const authority = line?.permit_authority ?? null;
    const needsPermit = !!line && (line.is_restricted || !!authority);
    const have = (l.permits ?? []).filter((p) => p.reference?.trim());
    const covered = authority ? have.some((p) => p.authority.trim().toLowerCase() === authority.toLowerCase()) : have.length > 0;
    if (line?.is_prohibited) results.push({ ruleId: 'CUSTOMS.permit.required', subject, severity: 'critical', status: 'fail', title: `Line ${l.line_no}: the tariff line is prohibited`, detail: 'The tariff marks this code as prohibited. Do not file without a decision.', seen: { code: l.hs_code } });
    else results.push(needsPermit
      ? { ruleId: 'CUSTOMS.permit.required', subject, severity: 'high', status: covered ? 'pass' : 'fail', title: `Line ${l.line_no}: the permit${authority ? ` from ${authority}` : ''} is attached`, detail: covered ? '' : `This code needs a permit${authority ? ` from ${authority}` : ''} and none is recorded on the line.`, seen: { code: l.hs_code, authority, permits: have } }
      : { ruleId: 'CUSTOMS.permit.required', subject, severity: 'high', status: 'na', title: `Line ${l.line_no}: a permit is attached where the code needs one`, seen: { code: l.hs_code } });

    // dual-use / controlled goods from the list the Owner configured
    const prefixes = Array.isArray(f.controlled_code_prefixes?.value) ? (f.controlled_code_prefixes!.value as string[]).map((x) => String(x).replace(/[\s.]/g, '')).filter(Boolean) : [];
    const hit = prefixes.find((p) => l.hs_code!.startsWith(p));
    results.push(prefixes.length ? { ruleId: 'CUSTOMS.controlled', subject, severity: 'high', status: hit ? 'fail' : 'pass', title: `Line ${l.line_no}: not on the dual-use or controlled-goods list`, detail: hit ? `The code starts with ${hit}, which is on the list entered for ${ctx.country}. Check whether a licence is needed.` : '', seen: { code: l.hs_code, matched: hit ?? null } }
      : { ruleId: 'CUSTOMS.controlled', subject, severity: 'high', status: 'na', title: `Line ${l.line_no}: not on the dual-use or controlled-goods list`, detail: 'No dual-use or controlled-goods list is entered for this country.', seen: { code: l.hs_code } });
  }

  // origin: the claim against the certificate, and GCC-origin goods need a GCC certificate of origin
  const coo = docOf('certificate_of_origin');
  const cooCountry = iso2(coo?.fields['commercial.country_of_origin'] ?? null);
  const origins = [...new Set(lines.map((l) => l.origin_country).filter(Boolean))] as string[];
  const gccDest = !!job.destination_country && GCC.includes(job.destination_country);
  for (const o of origins) {
    const subject = `origin:${o}`;
    if (coo && cooCountry) results.push({ ruleId: 'CUSTOMS.origin.certificate', subject, severity: 'high', status: cooCountry === o ? 'pass' : 'fail', title: `Origin ${o} agrees with the certificate of origin`, detail: cooCountry === o ? '' : `The lines say ${o} and the certificate of origin says ${cooCountry}.`, seen: { claimed: o, certificate: cooCountry }, documents: [link(coo)], fieldPath: 'commercial.country_of_origin' });
    else results.push({ ruleId: 'CUSTOMS.origin.certificate', subject, severity: 'high', status: 'na', title: `Origin ${o} agrees with the certificate of origin`, detail: coo ? 'The certificate of origin has no readable country.' : 'There is no certificate of origin on the file.', seen: { claimed: o } });
    if (GCC.includes(o) && gccDest) results.push({ ruleId: 'CUSTOMS.origin.gcc_certificate', subject, severity: 'high', status: coo && cooCountry && GCC.includes(cooCountry) ? 'pass' : 'fail', title: `GCC-origin goods (${o}) have a GCC certificate of origin`, detail: coo && cooCountry && GCC.includes(cooCountry) ? '' : 'GCC origin is not enough on its own: the duty exemption needs a valid GCC certificate of origin. Without one the goods pay duty.', seen: { claimed: o, certificate: cooCountry }, documents: coo ? [link(coo)] : [] });
  }

  // sanctions already screened: an open hit on the file
  if (job.shipment_id) {
    const open = Number((await tx.query(`SELECT count(*) AS n FROM sanction_hit WHERE shipment_id = $1 AND status = 'open'`, [job.shipment_id])).rows[0].n);
    results.push({ ruleId: 'CUSTOMS.sanctions', severity: 'critical', status: open ? 'fail' : 'pass', title: 'No open sanctions hit on the parties', detail: open ? `${open} open sanctions hit(s): nothing goes out for this shipment until a person decides them.` : '', seen: { open_hits: open } });
  }

  // pre-filing deadline against the arrival: a task is raised before it is missed
  const hours = typeof f.pre_filing_deadline_hours?.value === 'number' ? (f.pre_filing_deadline_hours!.value as number) : null;
  const arrival = await arrivalOf(tx, jobId, job.shipment_id);
  const filed = (await tx.query(`SELECT status FROM customs_declaration WHERE job_id = $1`, [jobId])).rows[0]?.status as string | undefined;
  if (hours != null && arrival && job.direction === 'import') {
    const dueAt = new Date(arrival.getTime() - hours * 3_600_000);
    const left = (dueAt.getTime() - ctx.now.getTime()) / 3_600_000;
    const done = !!filed && !['draft', 'ready'].includes(filed);
    const status = done ? 'pass' : left < 24 ? 'fail' : 'pass';
    const grade = left < 0 ? 'critical' : 'high';
    results.push({ ruleId: 'CUSTOMS.deadline.prefiling', severity: grade, status, title: `The declaration is filed ${hours} hours before arrival`, detail: status === 'fail' ? (left < 0 ? `The deadline passed ${Math.round(-left)} hours ago (arrival ${arrival.toISOString().slice(0, 16).replace('T', ' ')} UTC, ${hours} hours before).` : `The deadline is in ${Math.round(left)} hours.`) : '', seen: { arrival: arrival.toISOString(), deadline: dueAt.toISOString(), hours_left: Math.round(left), declaration: filed ?? null } });
    if (status === 'fail') tasks.push({ title: `${job.reference}: file the declaration ${left < 0 ? 'now, the pre-filing deadline has passed' : `within ${Math.max(1, Math.round(left))} hours`}`, detail: `Arrival ${arrival.toISOString().slice(0, 16).replace('T', ' ')} UTC; the country requires filing ${hours} hours before.`, link: `/jobs/${jobId}` });
  } else results.push({ ruleId: 'CUSTOMS.deadline.prefiling', severity: 'high', status: 'na', title: 'The declaration is filed before the pre-filing deadline', detail: hours == null ? 'No pre-filing deadline is entered for this country.' : !arrival ? 'The arrival date is not known.' : 'Applies to imports.', seen: { hours, arrival: arrival?.toISOString() ?? null } });

  // valuation sanity: value per kg far from this customer's history for the same code (a warning)
  for (const l of lines) {
    const kg = l.net_weight_kg == null ? null : Number(l.net_weight_kg), val = l.value == null ? null : Number(l.value);
    if (!l.hs_code || !kg || kg <= 0 || val == null) continue;
    const hist = (await tx.query(`SELECT l.value::numeric / l.net_weight_kg AS per_kg FROM declaration_line l JOIN job j ON j.id = l.job_id WHERE j.customer_name = $1 AND l.hs_code = $2 AND l.job_id <> $3 AND l.net_weight_kg > 0 AND l.value IS NOT NULL ORDER BY l.updated_at DESC LIMIT 20`, [job.customer_name, l.hs_code, jobId])).rows.map((r) => Number(r.per_kg)).filter((x) => x > 0);
    const subject = `line:${l.line_no}`;
    if (hist.length < 3) { results.push({ ruleId: 'CUSTOMS.value.sanity', subject, severity: 'medium', status: 'na', title: `Line ${l.line_no}: value per kg is in line with this customer's history`, detail: 'Fewer than three earlier lines of this customer with this code.', seen: { per_kg: Math.round(val / kg * 100) / 100, history: hist.length } }); continue; }
    const sorted = [...hist].sort((a, b) => a - b), median = sorted[Math.floor(sorted.length / 2)]!;
    const per = val / kg, ratio = per / median;
    results.push({ ruleId: 'CUSTOMS.value.sanity', subject, severity: 'medium', status: ratio > 3 || ratio < 1 / 3 ? 'fail' : 'pass', title: `Line ${l.line_no}: value per kg is in line with this customer's history`, detail: ratio > 3 || ratio < 1 / 3 ? `${Math.round(per * 100) / 100} per kg against a usual ${Math.round(median * 100) / 100} for this code.` : '', seen: { per_kg: Math.round(per * 100) / 100, usual_per_kg: Math.round(median * 100) / 100, history: hist.length } });
  }

  await syncChecks(tx, jobId, results, 'CUSTOMS.');
  return { results, tasks };
}

async function hasEdition(tx: Tx, country: string, on: Date): Promise<boolean> {
  return !!(await tx.query(`SELECT 1 FROM tariff_edition WHERE kind = 'imported' AND country = $1 AND effective_from <= $2::date AND (effective_to IS NULL OR effective_to >= $2::date) LIMIT 1`, [country, on.toISOString().slice(0, 10)])).rows[0];
}
async function arrivalOf(tx: Tx, jobId: string, shipmentId: string | null): Promise<Date | null> {
  const h = (await tx.query(`SELECT arrival_date FROM declaration_header WHERE job_id = $1`, [jobId])).rows[0]?.arrival_date as Date | undefined;
  if (h) return new Date(Date.UTC(h.getFullYear(), h.getMonth(), h.getDate()));
  if (!shipmentId) return null;
  const d = (await tx.query(`SELECT due_at FROM deadline WHERE shipment_id = $1 AND kind IN ('eta_final', 'eta_pod') ORDER BY due_at LIMIT 1`, [shipmentId])).rows[0]?.due_at as Date | undefined;
  return d ? new Date(d) : null;
}
