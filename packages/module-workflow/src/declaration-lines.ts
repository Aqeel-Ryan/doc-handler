import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { addEvent, jobRow, lockJob, WorkflowError, type Actor } from './jobs.ts';
import { parseAmount } from './sales/text.ts';

/**
 * The goods lines of a declaration and the inputs of its customs value. Worked while the job is in Customs. Lines come from the invoice's extracted lines (a person confirms them) or
 * are typed; every figure is the person's or the document's, never computed or defaulted here.
 */
export interface LineIn {
  description_en: string | null; description_ar: string | null; hs_code: string | null; origin_country: string | null;
  quantity: number | null; unit: string | null; value: number | null; net_weight_kg: number | null;
}
export interface LineRow extends LineIn { id: string; line_no: number; source: 'person' | 'invoice' }
export interface ValuationRow { incoterm: string | null; currency: string | null; freight: number | null; insurance: number | null; other_costs: number | null; other_note: string | null; exchange_rate: number | null; rate_source: string | null; rate_date: string | null }

const MAX_LINES = 500;
const num = (v: unknown) => (v == null || v === '' ? null : Number(v));
const day = (d: unknown) => { if (!d) return null; const x = d as Date; return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };

export async function getLines(tx: Tx, jobId: string): Promise<LineRow[]> {
  return (await tx.query(`SELECT id, line_no, description_en, description_ar, hs_code, origin_country, quantity, unit, value, net_weight_kg, source FROM declaration_line WHERE job_id = $1 ORDER BY line_no`, [jobId])).rows
    .map((r) => ({ ...r, origin_country: r.origin_country?.trim() ?? null, quantity: num(r.quantity), value: num(r.value), net_weight_kg: num(r.net_weight_kg) }));
}

export async function getValuation(tx: Tx, jobId: string): Promise<ValuationRow | null> {
  const r = (await tx.query(`SELECT incoterm, currency, freight, insurance, other_costs, other_note, exchange_rate, rate_source, rate_date FROM customs_valuation WHERE job_id = $1`, [jobId])).rows[0];
  return r ? { ...r, currency: r.currency?.trim() ?? null, freight: num(r.freight), insurance: num(r.insurance), other_costs: num(r.other_costs), exchange_rate: num(r.exchange_rate), rate_date: day(r.rate_date) } : null;
}

async function working(tx: Tx, actor: Actor, jobId: string) {
  const job = jobRow(await lockJob(tx, actor, jobId));
  if (job.current_department !== 'customs') throw new WorkflowError('invalid', 'The goods lines are worked while the job is in Customs.');
  if (job.status !== 'open') throw new WorkflowError('conflict', 'This job is closed.');
  return job;
}

const clean = (l: LineIn, n: number): LineIn => {
  const hs = l.hs_code ? l.hs_code.replace(/[\s.]/g, '') : null;
  if (hs && !/^\d{12}$/.test(hs)) throw new WorkflowError('invalid', `Line ${n}: the tariff code must be 12 digits.`);
  const origin = l.origin_country ? l.origin_country.trim().toUpperCase() : null;
  if (origin && !/^[A-Z]{2}$/.test(origin)) throw new WorkflowError('invalid', `Line ${n}: give the origin as its two letters, for example CN.`);
  for (const [k, v] of [['quantity', l.quantity], ['value', l.value], ['weight', l.net_weight_kg]] as const) if (v != null && (!Number.isFinite(v) || v < 0)) throw new WorkflowError('invalid', `Line ${n}: the ${k} must be a number, zero or more.`);
  const t = (x: string | null) => (x?.trim() ? x.trim().slice(0, 500) : null);
  return { description_en: t(l.description_en), description_ar: t(l.description_ar), hs_code: hs, origin_country: origin, quantity: l.quantity, unit: t(l.unit)?.slice(0, 20) ?? null, value: l.value, net_weight_kg: l.net_weight_kg };
};

/** The person saves the whole set of lines. Replaces what was there (a line's number is its place in the list). */
export async function replaceLines(tx: Tx, actor: Actor, jobId: string, lines: LineIn[], source: 'person' | 'invoice' = 'person'): Promise<LineRow[]> {
  await working(tx, actor, jobId);
  if (lines.length > MAX_LINES) throw new WorkflowError('invalid', `A declaration has at most ${MAX_LINES} lines here.`);
  const rows = lines.map((l, i) => clean(l, i + 1));
  await tx.query(`DELETE FROM declaration_line WHERE job_id = $1`, [jobId]);
  for (const [i, l] of rows.entries()) {
    await tx.query(
      `INSERT INTO declaration_line (tenant_id, job_id, line_no, description_en, description_ar, hs_code, origin_country, quantity, unit, value, net_weight_kg, source, updated_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [jobId, i + 1, l.description_en, l.description_ar, l.hs_code, l.origin_country, l.quantity, l.unit, l.value, l.net_weight_kg, source, actor.label]);
  }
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
  for (const [k, x] of [['freight', v.freight], ['insurance', v.insurance], ['other costs', v.other_costs]] as const) if (x != null && (!Number.isFinite(x) || x < 0)) throw new WorkflowError('invalid', `The ${k} must be a number, zero or more.`);
  if (v.exchange_rate != null) {
    if (!(v.exchange_rate > 0)) throw new WorkflowError('invalid', 'The exchange rate must be more than zero.');
    if (!v.rate_source?.trim() || !v.rate_date) throw new WorkflowError('invalid', 'An exchange rate needs where it comes from and its date.');
  }
  await tx.query(
    `INSERT INTO customs_valuation (tenant_id, job_id, incoterm, currency, freight, insurance, other_costs, other_note, exchange_rate, rate_source, rate_date, updated_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     ON CONFLICT (tenant_id, job_id) DO UPDATE SET incoterm = EXCLUDED.incoterm, currency = EXCLUDED.currency, freight = EXCLUDED.freight, insurance = EXCLUDED.insurance, other_costs = EXCLUDED.other_costs, other_note = EXCLUDED.other_note,
       exchange_rate = EXCLUDED.exchange_rate, rate_source = EXCLUDED.rate_source, rate_date = EXCLUDED.rate_date, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [jobId, inc, cur, v.freight, v.insurance, v.other_costs, v.other_note?.trim() || null, v.exchange_rate, v.rate_source?.trim() || null, v.rate_date, actor.label]);
  await audit(tx, { actor: actor.label, action: 'customs.valuation_saved', entity: 'job', entityId: jobId, data: { incoterm: inc, currency: cur, rate_source: v.rate_source ?? null } });
  return (await getValuation(tx, jobId))!;
}

/** The lines the invoice's reading found (commercial.lines of the job file's invoice), as proposals for the declarant to confirm. Nothing is saved. */
export async function linesFromInvoice(tx: Tx, jobId: string): Promise<LineIn[]> {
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
    quantity: n(f.quantity), unit: f.unit?.trim().toUpperCase() ?? null, value: n(f.amount), net_weight_kg: n(f.net_weight_kg),
  })).map((l) => ({ ...l, hs_code: l.hs_code && /^\d{12}$/.test(l.hs_code) ? l.hs_code : null }));
}
