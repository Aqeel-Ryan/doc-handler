import type { Tx } from '@marsa/db';
import { audit, customerKey, decideSuggestion, isTariffCode, productKey } from '@marsa/kernel';
import { tariffCodeLength } from './customs-country.ts';
import { addEvent, jobRow, lockJob, WorkflowError, type Actor } from './jobs.ts';
import { parseAmount } from './sales/text.ts';
import { notePreparer } from './declaration-controls.ts';

/**
 * The goods lines of a declaration and the inputs of its customs value. Worked while the job is in Customs. Lines come from the invoice's extracted lines (a person confirms them) or
 * are typed; every figure is the person's or the document's, never computed or defaulted here.
 */
export interface LineIn {
  description_en: string | null; description_ar: string | null; hs_code: string | null; origin_country: string | null;
  quantity: number | null; unit: string | null; value: number | null; net_weight_kg: number | null;
  /** permits recorded for the line: the authority and the permit's reference */ permits: Array<{ authority: string; reference: string }>;
  /** goods that first entered another GCC state: where duty was already paid (two letters) and the proof */ duty_paid_in?: string | null; duty_paid_proof?: string | null;
}
export interface LineRow extends LineIn { id: string; line_no: number; source: 'person' | 'invoice'; code_confirmed_by: string | null; code_confirmed_at: string | null; code_override_reason: string | null; arabic_status: 'draft' | 'confirmed' | null; arabic_source: 'person' | 'library' | 'model' | null }
export interface ValuationRow { incoterm: string | null; currency: string | null; freight: number | null; insurance: number | null; other_costs: number | null; other_note: string | null; exchange_rate: number | null; rate_source: string | null; rate_date: string | null;
  origin_charges: number | null; inland_place: boolean; place_beyond_port: boolean; post_arrival_transport: number | null; included_duty_vat: number | null; shown_separately: boolean; separately_evidence: string | null }

const MAX_LINES = 500;
const num = (v: unknown) => (v == null || v === '' ? null : Number(v));
const day = (d: unknown) => { if (!d) return null; const x = d as Date; return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };

export async function getLines(tx: Tx, jobId: string): Promise<LineRow[]> {
  return (await tx.query(`SELECT id, line_no, description_en, description_ar, hs_code, origin_country, quantity, unit, value, net_weight_kg, permits, duty_paid_in, duty_paid_proof, source, code_confirmed_by, code_confirmed_at, code_override_reason, arabic_status, arabic_source FROM declaration_line WHERE job_id = $1 ORDER BY line_no`, [jobId])).rows
    .map((r) => ({ ...r, duty_paid_in: r.duty_paid_in?.trim() ?? null, code_confirmed_at: r.code_confirmed_at ? new Date(r.code_confirmed_at).toISOString() : null, origin_country: r.origin_country?.trim() ?? null, quantity: num(r.quantity), value: num(r.value), net_weight_kg: num(r.net_weight_kg) }));
}

export async function getValuation(tx: Tx, jobId: string): Promise<ValuationRow | null> {
  const r = (await tx.query(`SELECT incoterm, currency, freight, insurance, other_costs, other_note, exchange_rate, rate_source, rate_date, origin_charges, inland_place, place_beyond_port, post_arrival_transport, included_duty_vat, shown_separately, separately_evidence FROM customs_valuation WHERE job_id = $1`, [jobId])).rows[0];
  return r ? { ...r, currency: r.currency?.trim() ?? null, freight: num(r.freight), insurance: num(r.insurance), other_costs: num(r.other_costs), exchange_rate: num(r.exchange_rate), rate_date: day(r.rate_date), origin_charges: num(r.origin_charges), post_arrival_transport: num(r.post_arrival_transport), included_duty_vat: num(r.included_duty_vat) } : null;
}

async function working(tx: Tx, actor: Actor, jobId: string) {
  const job = jobRow(await lockJob(tx, actor, jobId));
  if (job.current_department !== 'customs') throw new WorkflowError('invalid', 'The goods lines are worked while the job is in Customs.');
  if (job.status !== 'open') throw new WorkflowError('conflict', 'This job is closed.');
  return job;
}

const clean = (l: LineIn, n: number, len: number | null): LineIn => {
  // (the permits and the duty-paid fields are tidied with the rest)
  const hs = l.hs_code ? l.hs_code.replace(/[\s.]/g, '') : null;
  if (hs && !isTariffCode(hs, len)) throw new WorkflowError('invalid', `Line ${n}: the tariff code must have the number of digits this country uses.`);
  const origin = l.origin_country ? l.origin_country.trim().toUpperCase() : null;
  if (origin && !/^[A-Z]{2}$/.test(origin)) throw new WorkflowError('invalid', `Line ${n}: give the origin as its two letters, for example CN.`);
  for (const [k, v] of [['quantity', l.quantity], ['value', l.value], ['weight', l.net_weight_kg]] as const) if (v != null && (!Number.isFinite(v) || v < 0)) throw new WorkflowError('invalid', `Line ${n}: the ${k} must be a number, zero or more.`);
  const t = (x: string | null) => (x?.trim() ? x.trim().slice(0, 500) : null);
  const permits = (l.permits ?? []).map((p) => ({ authority: p.authority.trim().slice(0, 120), reference: p.reference.trim().slice(0, 120) })).filter((p) => p.authority && p.reference);
  if ((l.permits ?? []).length !== permits.length) throw new WorkflowError('invalid', `Line ${n}: a permit needs its authority and its reference.`);
  const out = { description_en: t(l.description_en), description_ar: t(l.description_ar), hs_code: hs, origin_country: origin, quantity: l.quantity, unit: t(l.unit)?.slice(0, 20) ?? null, value: l.value, net_weight_kg: l.net_weight_kg, permits, duty_paid_in: l.duty_paid_in ? l.duty_paid_in.trim().toUpperCase() : null, duty_paid_proof: t(l.duty_paid_proof ?? null) };
  if (out.duty_paid_in && !/^[A-Z]{2}$/.test(out.duty_paid_in)) throw new WorkflowError('invalid', `Line ${n}: give the country where duty was paid as its two letters.`);
  return out;
};

/** The person saves the whole set of lines. Replaces what was there (a line's number is its place in the list). */
export async function replaceLines(tx: Tx, actor: Actor, jobId: string, lines: LineIn[], source: 'person' | 'invoice' = 'person'): Promise<LineRow[]> {
  await working(tx, actor, jobId);
  if (lines.length > MAX_LINES) throw new WorkflowError('invalid', `A declaration has at most ${MAX_LINES} lines here.`);
  const len = await tariffCodeLength(tx, jobId);
  const rows = lines.map((l, i) => clean(l, i + 1, len));
  // A line keeps its confirmation only while its code is the one that was confirmed: whoever prepares the lines cannot confirm a code, and changing it clears the confirmation.
  const before = new Map((await getLines(tx, jobId)).map((l) => [l.line_no, l]));
  await tx.query(`DELETE FROM declaration_line WHERE job_id = $1`, [jobId]);
  for (const [i, l] of rows.entries()) {
    const old = before.get(i + 1);
    const keep = old && old.hs_code && old.hs_code === l.hs_code && old.code_confirmed_by ? old : null;
    // The Arabic description stays as confirmed only while its text is unchanged; typing or editing it makes it a draft a declarant confirms.
    const sameAr = !!old && (old.description_ar ?? '') === (l.description_ar ?? '');
    const arStatus = !l.description_ar ? null : sameAr ? old!.arabic_status : 'draft';
    const arSource = !l.description_ar ? null : sameAr ? old!.arabic_source : 'person';
    await tx.query(
      `INSERT INTO declaration_line (tenant_id, job_id, line_no, description_en, description_ar, hs_code, origin_country, quantity, unit, value, net_weight_kg, source, updated_by, code_confirmed_by, code_confirmed_at, code_override_reason, permits, arabic_status, arabic_source, duty_paid_in, duty_paid_proof) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)`,
      [jobId, i + 1, l.description_en, l.description_ar, l.hs_code, l.origin_country, l.quantity, l.unit, l.value, l.net_weight_kg, source, actor.label, keep?.code_confirmed_by ?? null, keep?.code_confirmed_at ?? null, keep?.code_override_reason ?? null, JSON.stringify(l.permits), arStatus, arSource, l.duty_paid_in ?? null, l.duty_paid_proof ?? null]);
  }
  await notePreparer(tx, actor, jobId);
  await audit(tx, { actor: actor.label, action: 'customs.lines_saved', entity: 'job', entityId: jobId, data: { lines: rows.length, source } });
  await addEvent(tx, jobId, { department: 'customs', kind: 'note', actor: actor.label, summary: `Goods lines saved (${rows.length})` });
  return getLines(tx, jobId);
}

export async function setValuation(tx: Tx, actor: Actor, jobId: string, v: ValuationRow): Promise<ValuationRow> {
  await working(tx, actor, jobId);
  const inc = v.incoterm ? v.incoterm.trim().toUpperCase() : null;
  if (inc && !/^[A-Z]{3}$/.test(inc)) throw new WorkflowError('invalid', 'The Incoterm is three letters, for example FOB.');
  const cur = v.currency ? v.currency.trim().toUpperCase() : null;
  if (cur && !/^[A-Z]{3}$/.test(cur)) throw new WorkflowError('invalid', 'The currency is three letters, for example USD.');
  for (const [k, x] of [['freight', v.freight], ['insurance', v.insurance], ['other costs', v.other_costs], ['origin charges', v.origin_charges], ['transport after the port of entry', v.post_arrival_transport], ['duty and VAT in the price', v.included_duty_vat]] as const) if (x != null && (!Number.isFinite(x) || x < 0)) throw new WorkflowError('invalid', `The ${k} must be a number, zero or more.`);
  if (v.exchange_rate != null) {
    if (!(v.exchange_rate > 0)) throw new WorkflowError('invalid', 'The exchange rate must be more than zero.');
    if (!v.rate_source?.trim() || !v.rate_date) throw new WorkflowError('invalid', 'An exchange rate needs where it comes from and its date.');
  }
  await tx.query(
    `INSERT INTO customs_valuation (tenant_id, job_id, incoterm, currency, freight, insurance, other_costs, other_note, exchange_rate, rate_source, rate_date, updated_by, origin_charges, inland_place, place_beyond_port, post_arrival_transport, included_duty_vat, shown_separately, separately_evidence) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
     ON CONFLICT (tenant_id, job_id) DO UPDATE SET incoterm = EXCLUDED.incoterm, currency = EXCLUDED.currency, freight = EXCLUDED.freight, insurance = EXCLUDED.insurance, other_costs = EXCLUDED.other_costs, other_note = EXCLUDED.other_note,
       exchange_rate = EXCLUDED.exchange_rate, rate_source = EXCLUDED.rate_source, rate_date = EXCLUDED.rate_date, updated_by = EXCLUDED.updated_by, updated_at = now(), origin_charges = EXCLUDED.origin_charges, inland_place = EXCLUDED.inland_place,
       place_beyond_port = EXCLUDED.place_beyond_port, post_arrival_transport = EXCLUDED.post_arrival_transport, included_duty_vat = EXCLUDED.included_duty_vat, shown_separately = EXCLUDED.shown_separately, separately_evidence = EXCLUDED.separately_evidence`,
    [jobId, inc, cur, v.freight, v.insurance, v.other_costs, v.other_note?.trim() || null, v.exchange_rate, v.rate_source?.trim() || null, v.rate_date, actor.label, v.origin_charges, !!v.inland_place, !!v.place_beyond_port, v.post_arrival_transport, v.included_duty_vat, !!v.shown_separately, v.separately_evidence?.trim() || null]);
  await notePreparer(tx, actor, jobId);
  await audit(tx, { actor: actor.label, action: 'customs.valuation_saved', entity: 'job', entityId: jobId, data: { incoterm: inc, currency: cur, rate_source: v.rate_source ?? null } });
  return (await getValuation(tx, jobId))!;
}

/** The lines the invoice's reading found (commercial.lines of the job file's invoice), as proposals for the declarant to confirm. Nothing is saved. */
export async function linesFromInvoice(tx: Tx, jobId: string): Promise<LineIn[]> {
  const len = await tariffCodeLength(tx, jobId);
  const shipment = (await tx.query(`SELECT shipment_id FROM job WHERE id = $1`, [jobId])).rows[0]?.shipment_id as string | null;
  if (!shipment) return [];
  const rows = (await tx.query(
    `SELECT ef.path, ef.value_raw FROM extracted_field ef
       JOIN document_version dv ON dv.id = ef.document_version_id AND dv.replaced_at IS NULL
       JOIN document d ON d.id = dv.document_id
      WHERE d.shipment_id = $1 AND d.doc_type = 'commercial_invoice' AND d.merged_into_document_id IS NULL AND ef.superseded_at IS NULL AND ef.path ~ '^commercial\\.lines\\[[0-9]+\\]\\.[a-z_]+$'`, [shipment])).rows as Array<{ path: string; value_raw: string | null }>;
  const by = new Map<number, Record<string, string | null>>();
  for (const r of rows) { const m = /^commercial\.lines\[(\d+)\]\.([a-z_]+)$/.exec(r.path)!; const i = Number(m[1]); by.set(i, { ...(by.get(i) ?? {}), [m[2]!]: r.value_raw }); }
  const n = (s: string | null | undefined) => { const m = s ? /\d[\d.,]*/.exec(s) : null; // "50 KGS" is 50
    const v = m ? parseAmount(m[0]) : null; return v == null || !Number.isFinite(v) ? null : v; };
  return [...by.entries()].sort((a, b) => a[0] - b[0]).map(([, f]) => ({
    description_en: f.description ?? null, description_ar: null, hs_code: f.hs_code ? f.hs_code.replace(/[\s.]/g, '') : null, origin_country: null,
    quantity: n(f.quantity), unit: f.unit?.trim().toUpperCase() ?? null, value: n(f.amount), net_weight_kg: n(f.net_weight_kg), permits: [],
  })).map((l) => ({ ...l, hs_code: l.hs_code && isTariffCode(l.hs_code, len) ? l.hs_code : null }));
}

export interface Header { zone_name?: string | null; admission_until?: string | null; manifest_no: string | null; rotation_no: string | null; arrival_date: string | null; /** the importer's AEO / preferred-trader number, and where it came from */ trader_no?: string | null; trader_source?: string | null }
export async function getHeader(tx: Tx, jobId: string): Promise<Header> {
  const r = (await tx.query(`SELECT manifest_no, rotation_no, arrival_date, trader_no, trader_source, zone_name, admission_until FROM declaration_header WHERE job_id = $1`, [jobId])).rows[0];
  return { zone_name: r?.zone_name ?? null, admission_until: day(r?.admission_until), manifest_no: r?.manifest_no ?? null, rotation_no: r?.rotation_no ?? null, arrival_date: day(r?.arrival_date), trader_no: r?.trader_no ?? null, trader_source: r?.trader_source ?? null };
}
export async function setHeader(tx: Tx, actor: Actor, jobId: string, h: Header): Promise<Header> {
  await working(tx, actor, jobId);
  if (h.admission_until && !/^\d{4}-\d{2}-\d{2}$/.test(h.admission_until)) throw new WorkflowError('invalid', 'Give the date the goods must leave again as year-month-day.');
  if (h.arrival_date && !/^\d{4}-\d{2}-\d{2}$/.test(h.arrival_date)) throw new WorkflowError('invalid', 'Give the arrival date as year-month-day.');
  await tx.query(`INSERT INTO declaration_header (tenant_id, job_id, manifest_no, rotation_no, arrival_date, updated_by, trader_no, trader_source, zone_name, admission_until) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9)
    ON CONFLICT (tenant_id, job_id) DO UPDATE SET manifest_no = EXCLUDED.manifest_no, rotation_no = EXCLUDED.rotation_no, arrival_date = EXCLUDED.arrival_date, updated_by = EXCLUDED.updated_by, updated_at = now(), trader_no = EXCLUDED.trader_no, trader_source = EXCLUDED.trader_source, zone_name = EXCLUDED.zone_name, admission_until = EXCLUDED.admission_until`,
    [jobId, h.manifest_no?.trim() || null, h.rotation_no?.trim() || null, h.arrival_date || null, actor.label, h.trader_no?.trim() || null, h.trader_no?.trim() ? 'entered by a person' : null, h.zone_name?.trim() || null, h.admission_until || null]);
  await notePreparer(tx, actor, jobId);
  await audit(tx, { actor: actor.label, action: 'customs.header_saved', entity: 'job', entityId: jobId, data: {} });
  return getHeader(tx, jobId);
}

/** The drafted Arabic description of a line (from the customer's library, which a declarant confirmed before, or a model's translation of the invoice line). A library text counts as confirmed; a model's stays a draft. */
export async function setArabicDraft(tx: Tx, actor: Actor, jobId: string, lineNo: number, text: string, source: 'library' | 'model'): Promise<void> {
  await working(tx, actor, jobId);
  const r = await tx.query(`UPDATE declaration_line SET description_ar = $3, arabic_status = $4, arabic_source = $5, updated_by = $6, updated_at = now() WHERE job_id = $1 AND line_no = $2`, [jobId, lineNo, text.slice(0, 500), source === 'library' ? 'confirmed' : 'draft', source, actor.label]);
  if (!r.rowCount) throw new WorkflowError('not_found', `There is no line ${lineNo}.`);
  await notePreparer(tx, actor, jobId);
}

/** A declarant confirms the Arabic description of a line, as it stands or with their own text. It goes to the customer's library with the code (once the code is confirmed too). The caller has checked that the person is a declarant. */
export async function confirmArabic(tx: Tx, actor: Actor, jobId: string, lineNo: number, text: string | null): Promise<void> {
  const job = await working(tx, actor, jobId);
  const l = (await getLines(tx, jobId)).find((x) => x.line_no === lineNo);
  if (!l) throw new WorkflowError('not_found', `There is no line ${lineNo}.`);
  const final = (text ?? l.description_ar ?? '').trim();
  if (!final) throw new WorkflowError('invalid', `Line ${lineNo} has no Arabic description to confirm.`);
  if (!/[\u0600-\u06FF]/.test(final)) throw new WorkflowError('invalid', 'The Arabic description must be in Arabic.');
  await tx.query(`UPDATE declaration_line SET description_ar = $3, arabic_status = 'confirmed', arabic_source = CASE WHEN $3 <> COALESCE(description_ar, '') THEN 'person' ELSE arabic_source END WHERE job_id = $1 AND line_no = $2`, [jobId, lineNo, final.slice(0, 500)]);
  if (l.hs_code && l.code_confirmed_by) await tx.query(`UPDATE customer_product SET description_ar = $3 WHERE customer_key = $1 AND description_key = $2`, [customerKey(job.customer_name), productKey(l.description_en), final.slice(0, 500)]);
  await audit(tx, { actor: actor.label, action: 'customs.arabic_confirmed', entity: 'job', entityId: jobId, data: { line: lineNo, edited: text != null } });
  await decideSuggestion(tx, { kind: 'arabic_translation', subjectType: 'declaration_line', subjectId: `${jobId}:${lineNo}`, decision: final === (l.description_ar ?? '').trim() ? 'accepted' : 'edited', by: actor.label, output: { arabic: final } });
}
