import type { Tx } from '@marsa/db';
import { countryInText, codeWords, computeCustoms, customerKey, DOC_TYPE_LABEL, GUARANTEE_REGIMES_DEFAULT, isTariffCode, shippedFrom, tariffCodeLengthOf, VALUE_FIELDS, type ValueResult } from '@marsa/kernel';
import { syncChecks, type CustomsCheckResult } from './customs-checks.ts';
import { lookupTariffFor, type TariffForCountry } from './tariff-editions.ts';

/**
 * The customs value and the checks of one job, read straight from its worksheet tables (lines, valuation, header) and worked with the job's country rules and tariff edition. The
 * caller says which country applies and what its profile holds (the workflow package decides that); this file never guesses a country.
 */
export interface EvalContext {
  country: string | null; /** the latest profile of an enabled country, else null */ fields: Record<string, { value: unknown }> | null; now: Date;
  /** a customer's standing instruction for insurance, which wins over the profile's deemed insurance */ instructionInsurancePercent?: number | null;
  /** Operations and Documentation is licensed: its document checks already report quantity mismatches, so Customs shows its own result without raising the same problem again */ opsDocs?: boolean;
}
const num = (x: unknown) => (x == null || x === '' ? null : Number.isFinite(Number(x)) ? Number(x) : null);
const day = (d: unknown) => { if (!d) return null; const x = d as Date; return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };

export interface Estimate { incoterm: string | null; currency: string | null; estimate: ValueResult; tariffs: Array<TariffForCountry | null>; lines: Array<{ line_no: number; hs_code: string | null; value: number | null }> }

export async function estimateFor(tx: Tx, jobId: string, ctx: EvalContext, declData?: { incoterm?: string | null; invoice_currency?: string | null } | null, regimeOverride?: string): Promise<Estimate> {
  const lines = (await tx.query(`SELECT line_no, hs_code, value FROM declaration_line WHERE job_id = $1 ORDER BY line_no`, [jobId])).rows.map((r) => ({ line_no: r.line_no as number, hs_code: r.hs_code as string | null, value: num(r.value) }));
  const regime = regimeOverride ?? ((await tx.query(`SELECT kind FROM customs_declaration WHERE job_id = $1`, [jobId])).rows[0]?.kind as string | undefined) ?? null;
  const exempt = await dutyExemptions(tx, jobId, ctx, regime);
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
    vatPercent: num(field(VALUE_FIELDS.importVatPercent)), deemedInsurance: deemed, regime, dutyBase: String(ctx.fields?.duty_base?.value ?? '').trim().toUpperCase() === 'FOB' ? 'FOB' : 'CIF',
    originCharges: num(v?.origin_charges), inlandPlace: !!v?.inland_place, placeBeyondPort: !!v?.place_beyond_port, postArrivalTransport: num(v?.post_arrival_transport), includedDutyVat: num(v?.included_duty_vat),
    shownSeparately: !!v?.shown_separately, separatelyEvidence: v?.separately_evidence ?? null,
    lines: lines.map((l, i) => { const t = tariffs[i]; const sd = t?.line?.duty_specific; return { exemptReason: exempt.get(l.line_no) ?? null, lineNo: l.line_no, value: l.value, hs: l.hs_code, dutyPercent: t?.status === 'found' && !sd ? (t.line?.duty_percent ?? null) : null, specificDuty: !!sd, specificText: sd ? `${sd.currency ? `${sd.currency} ` : ''}${sd.amount}${sd.unit ? ` per ${sd.unit}` : ''}${t?.line?.duty_percent ? ` and ${t.line.duty_percent}%` : ''}` : null }; }),
  });
  return { incoterm, currency, estimate, tariffs, lines };
}

export interface CheckTask { title: string; detail: string; link: string }
export interface CheckOutcome { results: CustomsCheckResult[]; tasks: CheckTask[] }

/** The countries of the customs bloc a destination belongs to, from the clearance country's profile (nothing here names a country). */
const listOf = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => String(x).trim().toUpperCase()).filter(Boolean) : []);
const WEIGHT_TOLERANCE = 0.005;
/** How long before the pre-filing deadline an unfiled declaration is flagged, when the profile does not say (its `pre_filing_warning_lead_hours`). */
const DEFAULT_WARNING_LEAD_HOURS = 24;
const numberIn = (raw: unknown): number | null => { const m = typeof raw === 'string' ? /-?\d[\d,]*\.?\d*/.exec(raw) : null; if (!m) return null; const x = Number(m[0].replace(/,/g, '')); return Number.isFinite(x) ? x : null; };
const iso2 = (raw: string | null): string | null => { if (!raw) return null; const t = raw.trim(); if (/^[A-Za-z]{2}$/.test(t)) return t.toUpperCase(); return countryInText(t); };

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
export async function runCustomsChecks(tx: Tx, jobId: string, ctx: EvalContext, declData?: { incoterm?: string | null; invoice_currency?: string | null } | null, persist = true): Promise<CheckOutcome> {
  const e = await estimateFor(tx, jobId, ctx, declData);
  const job = (await tx.query(`SELECT id, reference, shipment_id, customer_name, direction, destination_country, hs_code FROM job WHERE id = $1`, [jobId])).rows[0] as { id: string; reference: string; shipment_id: string | null; customer_name: string | null; direction: string; destination_country: string | null };
  const results: CustomsCheckResult[] = [];
  const tasks: CheckTask[] = [];
  const docs = await documentsOf(tx, job.shipment_id);
  const docOf = (...types: string[]) => types.map((t) => docs.find((d) => d.docType === t)).find(Boolean);
  const lines = (await tx.query(`SELECT line_no, description_en, hs_code, origin_country, value, net_weight_kg, code_confirmed_by, permits FROM declaration_line WHERE job_id = $1 ORDER BY line_no`, [jobId])).rows as Array<{ line_no: number; description_en: string | null; hs_code: string | null; origin_country: string | null; value: unknown; net_weight_kg: unknown; code_confirmed_by: string | null; permits: Array<{ authority: string; reference: string }> }>;
  const f = ctx.fields ?? {};
  const bloc = listOf(f.bloc_countries?.value);
  const blocName = typeof f.bloc_name?.value === 'string' && f.bloc_name.value.trim() ? f.bloc_name.value.trim() : 'the bloc';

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

  results.push(...(await quantityChecks(tx, inv, pl, !!ctx.opsDocs)));

  // codes: the country's length, in the tariff, confirmed by the declarant
  const codeLen = tariffCodeLengthOf(f);
  for (const [i, l] of lines.entries()) {
    const subject = `line:${l.line_no}`;
    const t = e.tariffs[i];
    const bad = !l.hs_code ? { status: 'missing' as const, message: `Line ${l.line_no} has no tariff code.` } : null;
    if (bad) { results.push({ ruleId: 'CUSTOMS.code.valid', subject, severity: 'high', status: 'fail', title: `Line ${l.line_no}: ${codeWords(codeLen)}`, detail: `${bad.message} Find the full code.`, seen: { code: null } }); continue; }
    if (!ctx.country || !(await hasEdition(tx, ctx.country, ctx.now))) results.push({ ruleId: 'CUSTOMS.code.valid', subject, severity: 'high', status: 'na', title: `Line ${l.line_no}: the code is in the tariff`, detail: 'No official tariff is loaded for this country: no rule configured, no rate is guessed.', seen: { code: l.hs_code } });
    else results.push({ ruleId: 'CUSTOMS.code.valid', subject, severity: 'high', status: t?.status === 'found' ? 'pass' : 'fail', title: `Line ${l.line_no}: the code is in the tariff`, detail: t?.status === 'found' ? '' : `${l.hs_code} is not in the ${t?.edition?.name ?? 'loaded'} tariff. Find the full code.`, seen: { code: l.hs_code, edition: t?.edition?.name ?? null } });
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

  // what the profile says about the tariff and its permits is checked against what this engine can do, never silently ignored
  // the profile's code length is the rule for every line: a line of another length fails with the length named; a profile that gives none is said so
  if (ctx.country && codeLen == null) results.push({ ruleId: 'CUSTOMS.profile.code_length', severity: 'high', status: 'fail', title: `The tariff of ${ctx.country} has no code length in its profile`, detail: 'Set the tariff code length in Settings > Countries: until then codes are only checked to be digits.', seen: { profile_length: null } });
  for (const [, l] of lines.entries()) if (codeLen != null && l.hs_code && !isTariffCode(l.hs_code, codeLen)) results.push({ ruleId: 'CUSTOMS.code.length', subject: `line:${l.line_no}`, severity: 'high', status: 'fail', title: `Line ${l.line_no}: the code has the wrong number of digits`, detail: `${l.hs_code} has ${l.hs_code.length} digits; the tariff of ${ctx.country ?? 'this country'} uses ${codeLen}.`, seen: { code: l.hs_code, expected_length: codeLen } });
  const dutyBase = String(f.duty_base?.value ?? '').trim().toUpperCase();
  if (dutyBase && dutyBase !== 'CIF' && dutyBase !== 'FOB' && ctx.country) results.push({ ruleId: 'CUSTOMS.profile.duty_base', severity: 'high', status: 'fail', title: `The duty base of ${ctx.country} is “${dutyBase}”`, detail: 'MARSA estimates duty on CIF or FOB values only: the estimate is on CIF.', seen: { profile_duty_base: dutyBase } });
  const known = listOf(f.permit_authorities?.value).map((x) => x.toLowerCase());
  if (known.length) for (const [i, l] of lines.entries()) {
    const auth = e.tariffs[i]?.line?.permit_authority?.trim();
    if (auth) results.push({ ruleId: 'CUSTOMS.permit.authority_known', subject: `line:${l.line_no}`, severity: 'medium', status: known.some((k) => auth.toLowerCase().includes(k)) ? 'pass' : 'fail', title: `Line ${l.line_no}: the permit authority is one the country's profile lists`, detail: known.some((k) => auth.toLowerCase().includes(k)) ? '' : `The tariff names “${auth}” and the profile's list (${known.join(', ')}) does not include it. Check the permit.`, seen: { authority: auth } });
  }
  // origin: the claim against the certificate, and GCC-origin goods need a GCC certificate of origin
  const coo = docOf('certificate_of_origin');
  const cooCountry = iso2(coo?.fields['commercial.country_of_origin'] ?? null);
  const origins = [...new Set(lines.map((l) => l.origin_country).filter(Boolean))] as string[];
  const gccDest = !!job.destination_country && bloc.includes(job.destination_country);
  for (const o of origins) {
    const subject = `origin:${o}`;
    if (coo && cooCountry) results.push({ ruleId: 'CUSTOMS.origin.certificate', subject, severity: 'high', status: cooCountry === o ? 'pass' : 'fail', title: `Origin ${o} agrees with the certificate of origin`, detail: cooCountry === o ? '' : `The lines say ${o} and the certificate of origin says ${cooCountry}.`, seen: { claimed: o, certificate: cooCountry }, documents: [link(coo)], fieldPath: 'commercial.country_of_origin' });
    else results.push({ ruleId: 'CUSTOMS.origin.certificate', subject, severity: 'high', status: 'na', title: `Origin ${o} agrees with the certificate of origin`, detail: coo ? 'The certificate of origin has no readable country.' : 'There is no certificate of origin on the file.', seen: { claimed: o } });
    if (bloc.includes(o) && gccDest) results.push({ ruleId: 'CUSTOMS.origin.gcc_certificate', subject, severity: 'high', status: coo && cooCountry && bloc.includes(cooCountry) ? 'pass' : 'fail', title: `${blocName}-origin goods (${o}) have a ${blocName} certificate of origin`, detail: coo && cooCountry && bloc.includes(cooCountry) ? '' : `${blocName} origin is not enough on its own: the duty exemption needs a valid ${blocName} certificate of origin. Without one the goods pay duty.`, seen: { claimed: o, certificate: cooCountry }, documents: coo ? [link(coo)] : [] });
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
    const lead = typeof f.pre_filing_warning_lead_hours?.value === 'number' ? (f.pre_filing_warning_lead_hours.value as number) : DEFAULT_WARNING_LEAD_HOURS;
    const status = done ? 'pass' : left < lead ? 'fail' : 'pass';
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

  // A conformity scheme the country's profile names (for example Saudi SABER): the shipment certificate for every import from the date the profile gives, the product certificate where a line needs one. Nothing here names the scheme.
  const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const scheme = str(f.conformity_scheme?.value), key = scheme?.toLowerCase().replace(/[^a-z0-9]+/g, '_') ?? '';
  const shipDoc = str(f.conformity_shipment_doc?.value), prodDoc = str(f.conformity_product_doc?.value), authRe = str(f.conformity_authority_pattern?.value);
  const from = scheme ? (str(f.conformity_required_from?.value) ?? str(f.saber_shipment_certificate_required_from?.value)) : null;
  const sc = shipDoc ? docOf(shipDoc) : undefined;
  const dayOf = (raw: string | null | undefined): Date | null => { if (!raw) return null; const t = raw.trim(); const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(t); if (iso) return new Date(Date.UTC(+iso[1]!, +iso[2]! - 1, +iso[3]!)); const dm = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/.exec(t); if (dm) return new Date(Date.UTC(+dm[3]!, +dm[2]! - 1, +dm[1]!)); const x = Date.parse(t); return Number.isFinite(x) ? new Date(x) : null; };
  if (from && scheme && shipDoc && job.direction === 'import') {
    const when = arrival ?? ctx.now;
    if (when >= new Date(from)) {
      const present = !!sc;
      results.push({ ruleId: `CUSTOMS.${key}.shipment_certificate`, severity: 'critical', status: present ? 'pass' : 'fail', title: `A ${scheme} shipment certificate is on the file`, detail: present ? '' : `Every import into ${ctx.country} from ${from} needs a ${scheme} shipment certificate and none is on the file.`, seen: { required_from: from }, documents: sc ? [link(sc)] : [] });
      if (!present) tasks.push({ title: `${job.reference}: the ${scheme} shipment certificate is missing`, detail: `Every import from ${from} needs one. Ask the shipper for it now.`, link: `/jobs/${jobId}` });
      if (sc) {
        const ia = inv?.fields['refs.invoice_no']?.trim(), ib = sc.fields['refs.invoice_no']?.trim();
        results.push(ia && ib ? { ruleId: `CUSTOMS.${key}.matches_invoice`, severity: 'high', status: ia.toLowerCase() === ib.toLowerCase() ? 'pass' : 'fail', title: `The ${scheme} shipment certificate names the invoice`, detail: ia.toLowerCase() === ib.toLowerCase() ? '' : `The certificate says invoice ${ib} and the invoice is ${ia}.`, seen: { certificate: ib, invoice: ia }, documents: [link(sc), ...(inv ? [link(inv)] : [])], fieldPath: 'refs.invoice_no' } : { ruleId: `CUSTOMS.${key}.matches_invoice`, severity: 'high', status: 'na', title: `The ${scheme} shipment certificate names the invoice`, detail: 'The invoice number is not readable on both documents.', seen: { certificate: ib ?? null, invoice: ia ?? null } });
        const qs = [['cargo.package_count', 'packages', 0], ['cargo.gross_weight_kg', 'kg', WEIGHT_TOLERANCE]] as const;
        const diffs: string[] = []; let known = 0;
        for (const [path, unit, tol] of qs) { const x = numberIn(sc.fields[path]), y = numberIn(pl?.fields[path]); if (x == null || y == null) continue; known++; if (Math.abs(x - y) / Math.max(x, y, 1) > tol) diffs.push(`${unit}: certificate ${x}, packing list ${y}`); }
        results.push(known ? { ruleId: `CUSTOMS.${key}.matches_quantities`, severity: 'high', status: diffs.length ? 'fail' : 'pass', title: `The ${scheme} shipment certificate agrees with the packing list quantities`, detail: diffs.join('; '), seen: { differences: diffs.length }, documents: [link(sc), ...(pl ? [link(pl)] : [])] } : { ruleId: `CUSTOMS.${key}.matches_quantities`, severity: 'high', status: 'na', title: `The ${scheme} shipment certificate agrees with the packing list quantities`, detail: 'No quantities are readable on both documents.', seen: {} });
        const issued = dayOf(sc.fields['dates.issue_date']);
        results.push(issued && arrival ? { ruleId: `CUSTOMS.${key}.issued_before_arrival`, severity: 'high', status: issued < arrival ? 'pass' : 'fail', title: `The ${scheme} shipment certificate was issued before the arrival`, detail: issued < arrival ? '' : `Issued ${issued.toISOString().slice(0, 10)}, arrival ${arrival.toISOString().slice(0, 10)}.`, seen: { issued: issued.toISOString().slice(0, 10), arrival: arrival.toISOString().slice(0, 10) }, documents: [link(sc)], fieldPath: 'dates.issue_date' } : { ruleId: `CUSTOMS.${key}.issued_before_arrival`, severity: 'high', status: 'na', title: `The ${scheme} shipment certificate was issued before the arrival`, detail: 'The issue date or the arrival date is not known.', seen: {} });
      }
    }
  }
  const needsPcoc = !!scheme && !!authRe && lines.some((l, i) => new RegExp(authRe, 'i').test(e.tariffs[i]?.line?.permit_authority ?? ''));
  if (needsPcoc && prodDoc) {
    const pc = docOf(prodDoc);
    const issued = dayOf(pc?.fields['dates.issue_date']);
    results.push({ ruleId: `CUSTOMS.${key}.product_certificate`, severity: 'high', status: !pc ? 'fail' : issued && arrival && issued >= arrival ? 'fail' : 'pass', title: `A ${scheme} product certificate (PCoC) is on the file for goods that need one`, detail: !pc ? 'A line has a code that needs a product certificate and none is on the file.' : issued && arrival && issued >= arrival ? 'The product certificate was issued after the arrival.' : '', seen: { issued: issued?.toISOString().slice(0, 10) ?? null }, documents: pc ? [link(pc)] : [] });
  }

  // broker authorisation: where the country needs one per customer, it must be in force on the expected declaration date
  const brokerRequired = f.broker_authorisation_required?.value === true || f.broker_authorisation_required?.value === 'true';
  if (brokerRequired && ctx.country) {
    const ck = customerKey(job.customer_name);
    const exp = arrival ? new Date(Math.max(ctx.now.getTime(), arrival.getTime() - (hours ?? 0) * 3_600_000)) : ctx.now;
    const on = exp.toISOString().slice(0, 10);
    const port = ((await tx.query(`SELECT COALESCE(customs_entry_point, destination_port) AS p FROM job WHERE id = $1`, [jobId])).rows[0]?.p as string | null)?.trim().toUpperCase() ?? null;
    const all = (await tx.query(`SELECT reference, port, valid_from, expires_on FROM broker_authorisation WHERE customer_key = $1 AND country = $2 AND revoked_at IS NULL AND (port IS NULL OR upper(port) = $3) ORDER BY expires_on DESC`, [ck, ctx.country, port ?? ''])).rows as Array<{ reference: string; port: string | null; valid_from: Date | null; expires_on: Date }>;
    const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const live = all.find((a) => ymd(a.expires_on) >= on && (!a.valid_from || ymd(a.valid_from) <= on));
    results.push({ ruleId: 'CUSTOMS.broker.authorisation', severity: 'critical', status: live ? 'pass' : 'fail', title: `We are authorised to clear for ${job.customer_name ?? 'this customer'} on the declaration date`, detail: live ? '' : all.length ? `The authorisation (${all[0]!.reference}) ended on ${ymd(all[0]!.expires_on)}; the declaration is expected on ${on}.` : `No authorisation to clear for this customer in ${ctx.country} is recorded.`, seen: { expected_on: on, authorisation: live?.reference ?? null, expires_on: live ? ymd(live.expires_on) : all[0] ? ymd(all[0].expires_on) : null } });
  }

  // GCC origin: shipped directly from the origin country; goods first entered elsewhere in the GCC: proof of duty paid and the Owner's rule
  const jobRow = (await tx.query(`SELECT origin_port, destination_country, mode FROM job WHERE id = $1`, [jobId])).rows[0] as { origin_port: string | null; destination_country: string | null; mode: string | null };
  const sf = shippedFrom({ mode: jobRow.mode, portOfLoading: jobRow.origin_port, airportOfDeparture: docOf('air_waybill')?.fields['routing.airport_departure'] ?? null, cmrPlaceTakenOver: docOf('cmr')?.fields['routing.place_of_receipt'] ?? null });
  const pol = sf.country;
  const kindNow = (await tx.query(`SELECT kind FROM customs_declaration WHERE job_id = $1`, [jobId])).rows[0]?.kind as string | undefined;
  if (jobRow.destination_country && bloc.includes(jobRow.destination_country.trim()) && (!kindNow || ['import', 'bonded_release', 'free_zone_release'].includes(kindNow))) {
    for (const o of origins.filter((x) => bloc.includes(x))) {
      results.push({ ruleId: 'CUSTOMS.origin.gcc_direct', subject: `origin:${o}`, severity: 'high', status: !pol ? 'na' : pol === o ? 'pass' : 'fail', title: `${blocName}-origin goods (${o}) were shipped directly from ${o}`, detail: !pol ? `${sf.missing} Direct shipment cannot be checked: the duty exemption is not applied.` : pol === o ? '' : `By ${sf.mode === 'sea' ? 'sea' : sf.mode === 'air' ? 'air' : 'road'}, ${sf.basis} is in ${pol}, not in ${o}: the duty exemption does not apply.`, seen: { origin: o, shipped_from_country: pol, travel_mode: sf.mode, basis: sf.basis, port_of_loading_country: sf.mode === 'sea' ? pol : null } });
    }
    const paidRule = typeof f.gcc_duty_paid_rule_text?.value === 'string' ? (f.gcc_duty_paid_rule_text!.value as string).trim() : '';
    for (const l of (await tx.query(`SELECT line_no, duty_paid_in, duty_paid_proof FROM declaration_line WHERE job_id = $1 AND duty_paid_in IS NOT NULL ORDER BY line_no`, [jobId])).rows as Array<{ line_no: number; duty_paid_in: string; duty_paid_proof: string | null }>) {
      const ok = !!paidRule && !!l.duty_paid_proof?.trim();
      results.push({ ruleId: 'CUSTOMS.origin.duty_paid_elsewhere', subject: `line:${l.line_no}`, severity: 'medium', status: ok ? 'pass' : 'fail', title: `Line ${l.line_no}: duty already paid in ${l.duty_paid_in.trim()} is shown and the rule for it is set`, detail: ok ? '' : !paidRule ? `No rule is entered for goods that first entered another ${blocName} state: enter it in the country’s rules. Nothing is assumed, so the duty is estimated in full.` : 'Give the proof that the duty was paid (a receipt or the other state’s declaration).', seen: { paid_in: l.duty_paid_in.trim(), proof: l.duty_paid_proof ?? null } });
    }
  }
  // the documents this regime needs (the company's own template per regime; empty by default)
  const need = Array.isArray(f[`required_documents_${kindNow ?? 'import'}`]?.value) ? (f[`required_documents_${kindNow ?? 'import'}`]!.value as string[]) : [];
  for (const label of need) {
    const type = (Object.entries(DOC_TYPE_LABEL).find(([, l]) => l.toLowerCase() === String(label).trim().toLowerCase()) ?? [])[0];
    results.push(!type ? { ruleId: 'CUSTOMS.docs.required', subject: String(label), severity: 'medium', status: 'na', title: `${label} is on the file`, detail: 'This is not a document type MARSA reads, so it cannot be checked.', seen: {} }
      : { ruleId: 'CUSTOMS.docs.required', subject: String(label), severity: 'high', status: docs.some((d) => d.docType === type) ? 'pass' : 'fail', title: `${label} is on the file`, detail: docs.some((d) => d.docType === type) ? '' : `The ${kindNow ?? 'import'} documents you require include a ${label}, and there is none on the file.`, seen: { regime: kindNow ?? 'import' }, documents: docs.filter((d) => d.docType === type).map(link) });
  }
  // free zone and temporary admission need their own fields
  const hdr = (await tx.query(`SELECT zone_name, admission_until FROM declaration_header WHERE job_id = $1`, [jobId])).rows[0] as { zone_name: string | null; admission_until: Date | null } | undefined;
  if (kindNow === 'free_zone_entry' || kindNow === 'free_zone_release') results.push({ ruleId: 'CUSTOMS.regime.zone', severity: 'high', status: hdr?.zone_name?.trim() ? 'pass' : 'fail', title: 'The free zone is named', detail: hdr?.zone_name?.trim() ? '' : 'A free-zone declaration names the zone.', seen: { zone: hdr?.zone_name ?? null } });
  if (kindNow === 'temporary_admission') results.push({ ruleId: 'CUSTOMS.regime.admission', severity: 'high', status: hdr?.admission_until ? 'pass' : 'fail', title: 'The date the goods must leave again is recorded', detail: hdr?.admission_until ? '' : 'Temporary admission needs the date by which the goods go back out.', seen: { until: hdr?.admission_until ?? null } });
  // the regime is only a suggestion until a declarant confirms it; regimes that suspend duty need their guarantee, valid until the goods must leave
  if (kindNow && kindNow !== 'import') {
    const conf = (await tx.query(`SELECT regime_confirmed_by FROM customs_declaration WHERE job_id = $1`, [jobId])).rows[0]?.regime_confirmed_by as string | null | undefined;
    results.push({ ruleId: 'CUSTOMS.regime.confirmed', severity: 'high', status: conf ? 'pass' : 'fail', title: `The regime (${kindNow.replace(/_/g, ' ')}) is confirmed by a declarant`, detail: conf ? '' : 'MARSA suggested this regime from the shipment. A declarant confirms it before the declaration is approved.', seen: { regime: kindNow, confirmed_by: conf ?? null } });
  }
  const gRegimes = Array.isArray(f.guarantee_regimes?.value) && (f.guarantee_regimes!.value as unknown[]).length ? (f.guarantee_regimes!.value as string[]).map((x) => String(x).trim()) : GUARANTEE_REGIMES_DEFAULT;
  if (kindNow && gRegimes.includes(kindNow)) {
    const g = (await tx.query(`SELECT kind, reference, amount, currency, valid_until FROM declaration_guarantee WHERE job_id = $1`, [jobId])).rows[0] as { kind: string; reference: string; amount: unknown; currency: string; valid_until: Date } | undefined;
    const until = g ? day(g.valid_until) : null;
    const deadline = day(hdr?.admission_until);
    const covers = !!until && until >= ctx.now.toISOString().slice(0, 10) && (!deadline || until >= deadline);
    results.push({ ruleId: 'CUSTOMS.regime.guarantee', severity: 'high', status: !g ? 'fail' : covers ? 'pass' : 'fail', title: `A guarantee is recorded for ${kindNow.replace(/_/g, ' ')} and is valid until the goods must leave`, detail: !g ? 'This regime suspends duty and tax, so customs asks for a guarantee. Record its type, reference, amount and the date it is valid until.' : covers ? '' : `The guarantee (${g.reference}) is valid until ${until}${deadline ? `, but the goods must leave by ${deadline}` : ', which has passed'}.`, seen: { guarantee: g ? `${g.kind} ${g.reference} ${Number(g.amount)} ${g.currency.trim()}` : null, valid_until: until, must_leave_by: deadline } });
  }

  // the result against the estimate, and the release document against what was recorded
  const res = (await tx.query(`SELECT status, declaration_no, duty_amount, duty_currency, vat_amount FROM customs_declaration WHERE job_id = $1`, [jobId])).rows[0] as { status: string; declaration_no: string | null; duty_amount: unknown; duty_currency: string | null; vat_amount: unknown } | undefined;
  if (res && ['duty_paid', 'released'].includes(res.status)) {
    const tol = typeof f.estimate_tolerance_percent?.value === 'number' ? (f.estimate_tolerance_percent!.value as number) : 5;
    const cc = typeof f.customs_currency?.value === 'string' ? (f.customs_currency!.value as string) : null;
    const cmp = (rule: string, name: string, actual: number | null, est: number | null) => {
      if (actual == null || est == null || (cc && res.duty_currency?.trim() !== cc)) return results.push({ ruleId: rule, severity: 'high', status: 'na', title: `The ${name} paid is close to the estimate`, detail: est == null ? 'There was no estimate to compare with.' : 'The amount was paid in another currency than the estimate.', seen: { paid: actual, estimate: est } });
      const off = est === 0 ? actual > 0 : Math.abs(actual - est) / est * 100 > tol;
      results.push({ ruleId: rule, severity: 'high', status: off ? 'fail' : 'pass', title: `The ${name} paid is close to the estimate`, detail: off ? `${name[0]!.toUpperCase()}${name.slice(1)} paid ${actual}, estimate ${est} (more than ${tol}% apart). Find out why before the customer is invoiced.` : '', seen: { paid: actual, estimate: est, tolerance_percent: tol } });
    };
    cmp('CUSTOMS.result.duty_vs_estimate', 'duty', res.duty_amount == null ? null : Number(res.duty_amount), e.estimate.duty);
    if (res.vat_amount != null) cmp('CUSTOMS.result.vat_vs_estimate', 'import VAT', Number(res.vat_amount), e.estimate.vat);
    if (res.declaration_no) {
      const rel = docOf('customs_declaration');
      const no = rel?.fields['refs.document_no']?.replace(/\s+/g, '').toLowerCase(), want = res.declaration_no.replace(/\s+/g, '').toLowerCase();
      results.push(!rel || !no ? { ruleId: 'CUSTOMS.result.release_document', severity: 'medium', status: 'na', title: 'The release document on the file carries the declaration number recorded', detail: rel ? 'The document has no readable number.' : 'No customs declaration or release document has been uploaded yet.', seen: { recorded: res.declaration_no } }
        : { ruleId: 'CUSTOMS.result.release_document', severity: 'medium', status: no === want ? 'pass' : 'fail', title: 'The release document on the file carries the declaration number recorded', detail: no === want ? '' : `The document says ${rel.fields['refs.document_no']} and ${res.declaration_no} was recorded.`, seen: { recorded: res.declaration_no, document: rel.fields['refs.document_no'] ?? null }, documents: [{ documentId: rel.documentId, label: 'Customs declaration', docType: rel.docType }], fieldPath: 'refs.document_no' });
    }
  }

  // the Arabic description of every line, where the country needs one: confirmed by a declarant
  if (f.arabic_description_required?.value === true || f.arabic_description_required?.value === 'true') {
    const ar = (await tx.query(`SELECT line_no, description_ar, arabic_status FROM declaration_line WHERE job_id = $1 ORDER BY line_no`, [jobId])).rows as Array<{ line_no: number; description_ar: string | null; arabic_status: string | null }>;
    for (const l of ar) {
      const ok = !!l.description_ar && l.arabic_status === 'confirmed';
      results.push({ ruleId: 'CUSTOMS.arabic.description', subject: `line:${l.line_no}`, severity: 'high', status: ok ? 'pass' : 'fail', title: `Line ${l.line_no}: the Arabic description is confirmed by the declarant`, detail: ok ? '' : !l.description_ar ? 'The line has no Arabic description.' : 'The Arabic description is still a draft.', seen: { status: l.arabic_status } });
    }
  }

  // the status the national system shows: a draft left too close to the arrival
  const statuses = Array.isArray(f.declaration_statuses?.value) ? (f.declaration_statuses!.value as string[]) : [];
  const draftHours = typeof f.draft_escalation_hours_before_arrival?.value === 'number' ? (f.draft_escalation_hours_before_arrival!.value as number) : null;
  const natural = (await tx.query(`SELECT national_status FROM customs_declaration WHERE job_id = $1`, [jobId])).rows[0]?.national_status as string | null | undefined;
  if (statuses.length && draftHours != null && arrival && natural && natural.toLowerCase() === statuses[0]!.toLowerCase()) {
    const left = (arrival.getTime() - draftHours * 3_600_000 - ctx.now.getTime()) / 3_600_000;
    results.push({ ruleId: 'CUSTOMS.status.draft', severity: 'high', status: left < 0 ? 'fail' : 'pass', title: `The declaration is no longer a draft ${draftHours} hours before arrival`, detail: left < 0 ? `It is still "${natural}" and the arrival is in ${Math.round((arrival.getTime() - ctx.now.getTime()) / 3_600_000)} hours.` : '', seen: { status: natural } });
    if (left < 0) tasks.push({ title: `${job.reference}: the declaration is still a draft in the customs system`, detail: `Submit it: the arrival is close.`, link: `/jobs/${jobId}` });
  }

  if (persist) await syncChecks(tx, jobId, results, 'CUSTOMS.');
  return { results, tasks };
}

const UNIT: Record<string, string> = { pc: 'PCS', pcs: 'PCS', piece: 'PCS', pieces: 'PCS', unit: 'PCS', units: 'PCS', nos: 'PCS', no: 'PCS', set: 'SET', sets: 'SET', kg: 'KG', kgs: 'KG', kilo: 'KG', kilos: 'KG', kilogram: 'KG', kilograms: 'KG', m2: 'M2', sqm: 'M2', 'sq.m': 'M2', m: 'M', mtr: 'M', meter: 'M', meters: 'M', metre: 'M', metres: 'M', l: 'L', ltr: 'L', litre: 'L', litres: 'L', liter: 'L', liters: 'L', ctn: 'CTN', ctns: 'CTN', carton: 'CTN', cartons: 'CTN', box: 'BOX', boxes: 'BOX', pkg: 'PKG', pkgs: 'PKG', package: 'PKG', packages: 'PKG', pallet: 'PLT', pallets: 'PLT', plt: 'PLT', roll: 'ROLL', rolls: 'ROLL', pair: 'PAIR', pairs: 'PAIR', dozen: 'DOZ', doz: 'DOZ' };
export const normaliseUnit = (u: string | null | undefined): string | null => { const k = (u ?? '').trim().toLowerCase().replace(/\.$/, ''); return k ? (UNIT[k] ?? k.toUpperCase()) : null; };
interface DocLine { no: number | null; description: string | null; hs: string | null; qty: number | null; unit: string | null }
async function linesOfDoc(tx: Tx, documentId: string, group: 'commercial.lines' | 'packing.lines'): Promise<DocLine[]> {
  const rows = (await tx.query(`SELECT ef.path, ef.value_raw FROM extracted_field ef JOIN document_version dv ON dv.id = ef.document_version_id AND dv.replaced_at IS NULL WHERE dv.document_id = $1 AND ef.superseded_at IS NULL AND ef.path ~ $2`, [documentId, `^${group.replace('.', '\\.')}\\[[0-9]+\\]\\.[a-z_]+$`])).rows as Array<{ path: string; value_raw: string | null }>;
  const by = new Map<number, Record<string, string | null>>();
  for (const r of rows) { const m = /\[(\d+)\]\.([a-z_]+)$/.exec(r.path)!; by.set(Number(m[1]), { ...(by.get(Number(m[1])) ?? {}), [m[2]!]: r.value_raw }); }
  return [...by.entries()].sort((a, b) => a[0] - b[0]).map(([, f]) => ({ no: numberIn(f.line_no), description: f.description ?? null, hs: f.hs_code ? f.hs_code.replace(/[\s.]/g, '') : null, qty: numberIn(f.quantity), unit: normaliseUnit(f.unit) }));
}
const dkey = (d: string | null) => (d ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Quantities: invoice against packing list, per line and in total, with units normalised. A mismatch is a high finding with both documents, unless Operations' own checks already report it. */
async function quantityChecks(tx: Tx, inv: DocFacts | undefined, pl: DocFacts | undefined, opsDocs: boolean): Promise<CustomsCheckResult[]> {
  const rule = 'CUSTOMS.docs.quantity';
  const base = { ruleId: rule, severity: 'high' as const, noFinding: opsDocs };
  const title = 'Quantities agree between the invoice and the packing list';
  if (!inv || !pl) return [{ ...base, status: 'na', title, detail: 'Needs both the commercial invoice and the packing list.' }];
  const a = await linesOfDoc(tx, inv.documentId, 'commercial.lines'), b = await linesOfDoc(tx, pl.documentId, 'packing.lines');
  if (!a.length || !b.length || a.every((l) => l.qty == null) || b.every((l) => l.qty == null)) return [{ ...base, status: 'na', title, detail: 'The lines of one of the documents have no readable quantities.' }];
  const docs = [link(inv), link(pl)];
  const out: CustomsCheckResult[] = [];
  const used = new Set<number>();
  const note = opsDocs ? ' (Operations’ document checks report this too.)' : '';
  // per line: by line number when both number their lines the same way, else by tariff code, else by description
  a.forEach((x, i) => {
    const j = b.findIndex((y, k) => !used.has(k) && ((x.no != null && y.no != null && x.no === y.no) || (x.hs && y.hs && x.hs === y.hs) || (dkey(x.description) && dkey(x.description) === dkey(y.description))));
    const subject = `line:${x.no ?? i + 1}`;
    if (j < 0) return out.push({ ...base, subject, status: 'fail', title: `Line ${x.no ?? i + 1}: the quantity is on both documents`, detail: `The invoice line "${x.description ?? ''}" has no matching line on the packing list.${note}`, seen: { invoice: x.qty, packing_list: null }, documents: docs });
    used.add(j);
    const y = b[j]!;
    if (x.qty == null || y.qty == null) return;
    const sameUnit = !x.unit || !y.unit || x.unit === y.unit;
    const bad = !sameUnit || Math.abs(x.qty - y.qty) > 1e-9;
    out.push({ ...base, subject, status: bad ? 'fail' : 'pass', title: `Line ${x.no ?? i + 1}: the quantity agrees between the invoice and the packing list`, detail: bad ? `The invoice says ${x.qty} ${x.unit ?? ''} and the packing list ${y.qty} ${y.unit ?? ''}.${note}` : '', seen: { invoice: `${x.qty} ${x.unit ?? ''}`.trim(), packing_list: `${y.qty} ${y.unit ?? ''}`.trim() }, documents: docs });
  });
  // in total, per unit
  const sum = (ls: DocLine[]) => ls.reduce<Record<string, number>>((m, l) => { if (l.qty != null) m[l.unit ?? '(none)'] = (m[l.unit ?? '(none)'] ?? 0) + l.qty; return m; }, {});
  const sa = sum(a), sb = sum(b);
  const units = [...new Set([...Object.keys(sa), ...Object.keys(sb)])];
  const diff = units.filter((u) => Math.abs((sa[u] ?? 0) - (sb[u] ?? 0)) > 1e-9);
  out.push({ ...base, subject: 'total', status: diff.length ? 'fail' : 'pass', title: 'The total quantity agrees between the invoice and the packing list', detail: diff.length ? `${diff.map((u) => `${u}: invoice ${sa[u] ?? 0}, packing list ${sb[u] ?? 0}`).join('; ')}.${note}` : '', seen: { invoice: JSON.stringify(sa), packing_list: JSON.stringify(sb) }, documents: docs });
  return out;
}

/**
 * Lines that carry no duty and why. GCC-origin goods into a GCC country are duty-free only with a valid GCC certificate of origin for that origin AND direct shipment from the origin
 * country; goods that first entered another GCC state are only treated as duty paid where the Owner entered the rule (nothing is invented) and the line has its proof. Only regimes that pay duty.
 */
async function dutyExemptions(tx: Tx, jobId: string, ctx: EvalContext, regime: string | null): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  const f = ctx.fields ?? {};
  const bloc = listOf(f.bloc_countries?.value);
  const blocName = typeof f.bloc_name?.value === 'string' && f.bloc_name.value.trim() ? f.bloc_name.value.trim() : 'the bloc';
  if (regime && !['import', 'bonded_release', 'free_zone_release'].includes(regime)) return out;
  const job = (await tx.query(`SELECT shipment_id, destination_country, origin_port, mode FROM job WHERE id = $1`, [jobId])).rows[0] as { shipment_id: string | null; destination_country: string | null; origin_port: string | null; mode: string | null } | undefined;
  if (!job || !job.destination_country || !bloc.includes(job.destination_country.trim())) return out;
  const lines = (await tx.query(`SELECT line_no, origin_country, duty_paid_in, duty_paid_proof FROM declaration_line WHERE job_id = $1`, [jobId])).rows as Array<{ line_no: number; origin_country: string | null; duty_paid_in: string | null; duty_paid_proof: string | null }>;
  const docs = await documentsOf(tx, job.shipment_id);
  const coo = docs.find((d) => d.docType === 'certificate_of_origin');
  const cooCountry = iso2(coo?.fields['commercial.country_of_origin'] ?? null);
  const originRule = typeof f.gcc_origin_rule_text?.value === 'string' ? (f.gcc_origin_rule_text!.value as string) : '';
  const paidRule = typeof f.gcc_duty_paid_rule_text?.value === 'string' ? (f.gcc_duty_paid_rule_text!.value as string).trim() : '';
  const pol = shippedFrom({ mode: job.mode, portOfLoading: job.origin_port, airportOfDeparture: docs.find((d) => d.docType === 'air_waybill')?.fields['routing.airport_departure'] ?? null, cmrPlaceTakenOver: docs.find((d) => d.docType === 'cmr')?.fields['routing.place_of_receipt'] ?? null }).country;
  for (const l of lines) {
    const o = l.origin_country?.trim();
    if (l.duty_paid_in && bloc.includes(l.duty_paid_in.trim()) && paidRule && l.duty_paid_proof?.trim()) { out.set(l.line_no, `duty was already paid on first entry in ${l.duty_paid_in.trim()} (${l.duty_paid_proof.trim()}); your rule: ${paidRule}`); continue; }
    if (o && bloc.includes(o) && coo && cooCountry && bloc.includes(cooCountry) && cooCountry === o && pol === o) out.set(l.line_no, `${blocName} origin (${o}) with a ${blocName} certificate of origin, shipped directly from ${o}${originRule ? `; your value-added rule: ${originRule}` : ''}`);
  }
  return out;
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
