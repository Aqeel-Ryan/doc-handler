import type { Tx } from '@marsa/db';
import { audit, dbEntitlements, dottedCode } from '@marsa/kernel';
import { addCharge } from './charges.ts';
import { dutyEstimate } from './customs.ts';
import { rulesForJob } from './customs-country.ts';
import { fourEyesForFiling } from './declaration-controls.ts';
import { assertNoOpenReassessment } from './declaration-result.ts';
import { instructionTrader, latestInstruction } from './customs-library.ts';
import { pushToConnections } from './hub/writes.ts';
import { addEvent, jobRow, lockJob, setStage, WorkflowError, type Actor, type JobRow } from './jobs.ts';
import type { FileSignalsLike } from './ops.ts';
import { parseAmount } from './sales/text.ts';
import { loadPortIndex } from './sales/ports.ts';
import { jobFileMismatches, mismatchLines } from './file-match.ts';

/**
 * The Customs automation. MARSA NEVER FILES a declaration. When a job reaches Customs, the worksheet a broker types into the customs
 * system is assembled from the shipment file and the HS code, and checked for what is still missing. A person files it and records the
 * declaration number, any inspection, the duty paid and the release here. Duty paid becomes two charges for Accounts: what Customs was
 * paid and what the customer is re-billed.
 */

export const CUSTOMS_AUTOMATION: Actor = { label: 'service:customs-automation', userId: null, role: 'staff', functions: ['customs'] };

/** What the tariff says about the job's HS code (the caller looked it up). */
export interface TariffInfo { found: boolean; dutyPercent: number | null; prohibited: boolean; special: boolean; description: string | null; /** the tariff edition this answer came from, and a note on its rates when the edition is of unknown source */ editionId?: string | null; rateNote?: string | null }

export interface DeclarationData {
  importer: string | null; importer_cr_no: string | null; exporter: string | null; notify: string | null;
  bl_no: string | null; booking_no: string | null; invoice_no: string | null;
  vessel: string | null; voyage: string | null; port_of_loading: string | null; port_of_discharge: string | null;
  containers: string[]; packages: string | null; package_type: string | null; gross_weight_kg: string | null; net_weight_kg: string | null; volume_cbm: string | null;
  goods_description: string | null; hs_code: string | null; hs_status: string | null; tariff_description: string | null;
  country_of_origin: string | null; incoterm: string | null; invoice_value: string | null; invoice_currency: string | null;
  duty_percent: number | null; duty_estimate: number | null; duty_currency: string | null;
  regime?: string | null; trader_no?: string | null; trader_source?: string | null; mode?: string | null; port_of_entry?: string | null; manifest_no?: string | null; rotation_no?: string | null; arrival_date?: string | null;
}

/** 690890000000 -> 6908.90.00.0000 (a code is stored as digits and written with its dots). */
export const formatHsCode = (code: string): string => dottedCode(code);

const has = (s: string | null | undefined): s is string => !!s && s.trim() !== '';
const docState = (s: FileSignalsLike, re: RegExp) => s.documents.find((d) => re.test(d.label))?.state ?? null;

export function buildDeclaration(job: JobRow, s: FileSignalsLike, tariff: TariffInfo | null, different: string[] = []): { data: DeclarationData; missing: string[]; warnings: string[] } {
  const f = s.facts ?? {};
  const value = has(f['commercial.total_amount']) ? f['commercial.total_amount']! : job.cargo_value != null ? String(job.cargo_value) : null;
  const currency = has(f['commercial.currency']) ? f['commercial.currency']!.trim().toUpperCase().slice(0, 3) : job.cargo_currency ?? null;
  const numeric = value ? parseAmount(value) : null;
  const est = tariff?.found && !tariff.prohibited ? dutyEstimate({ dutyPercent: tariff.dutyPercent, cargoValue: numeric, currency }) : null;
  const data: DeclarationData = {
    importer: f['parties.consignee_name'] ?? job.customer_name, importer_cr_no: f['parties.consignee_cr_no'] ?? null, exporter: f['parties.shipper_name'] ?? null, notify: f['parties.notify_name'] ?? null,
    bl_no: f['refs.bl_no'] ?? null, booking_no: f['refs.booking_no'] ?? null, invoice_no: f['refs.invoice_no'] ?? null,
    vessel: f['routing.vessel'] ?? null, voyage: f['routing.voyage'] ?? null, port_of_loading: f['routing.pol'] ?? null, port_of_discharge: f['routing.pod'] ?? null,
    containers: s.containers ?? [], packages: f['cargo.package_count'] ?? null, package_type: f['cargo.package_type'] ?? null,
    gross_weight_kg: f['cargo.gross_weight_kg'] ?? (job.weight_kg ? String(job.weight_kg) : null), net_weight_kg: f['cargo.net_weight_kg'] ?? null, volume_cbm: f['cargo.volume_cbm'] ?? (job.volume_cbm ? String(job.volume_cbm) : null),
    goods_description: f['cargo.goods_description'] ?? job.commodity, hs_code: job.hs_code, hs_status: job.hs_status, tariff_description: tariff?.description ?? null,
    country_of_origin: f['commercial.country_of_origin'] ?? job.origin_country, incoterm: f['commercial.incoterm'] ?? job.incoterm, invoice_value: value, invoice_currency: currency,
    duty_percent: tariff?.found ? tariff.dutyPercent : null, duty_estimate: est?.amount ?? null, duty_currency: est?.currency ?? null,
  };
  const missing: string[] = [];
  const warnings: string[] = [];
  if (!job.hs_code) missing.push('HS code');
  else if (job.hs_status !== 'confirmed') missing.push('HS code confirmed by Customs (it is provisional)');
  if (tariff && !tariff.found) missing.push('HS code not found in the tariff: check it');
  if (tariff?.prohibited) missing.push('The tariff line is PROHIBITED: do not file without a decision');
  if (tariff?.found && tariff.rateNote) warnings.push(`The duty rate comes from a tariff of unknown source: ${tariff.rateNote}.`);
  if (tariff?.special) warnings.push('Special goods: a permit or approval is usually needed. Check before filing.');
  if (!has(data.importer)) missing.push('Importer name');
  if (!has(data.bl_no)) missing.push('Bill of lading number');
  if (!has(data.goods_description)) missing.push('Goods description');
  if (!has(data.gross_weight_kg)) missing.push('Gross weight');
  if (!has(data.packages)) missing.push('Number of packages');
  if (!has(data.invoice_value) || !has(data.invoice_currency)) missing.push('Invoice value and currency');
  if (!has(data.country_of_origin)) missing.push('Country of origin');
  for (const [re, label] of [[/invoice/i, 'Commercial invoice'], [/packing/i, 'Packing list'], [/bill of lading|b\/l/i, 'Bill of lading'], [/origin/i, 'Certificate of origin']] as const) {
    if (docState(s, re) === 'missing') missing.push(`${label} not received`);
  }
  // The worksheet is copied from the documents: if they describe another consignment than the job, filing it would declare the wrong cargo.
  for (const d of different) missing.push(`The documents do not match the job. ${d}`);
  if (s.blocking) missing.push(`${s.blocking} blocking problem${s.blocking === 1 ? '' : 's'} on the documents`);
  if (!has(data.importer_cr_no)) warnings.push('Importer registration number (CR) not found on the documents');
  if (!data.containers.length && job.mode === 'FCL') warnings.push('No container numbers read yet');
  if (!has(data.vessel)) warnings.push('Vessel not read yet');
  if (s.toReview) warnings.push(`${s.toReview} document${s.toReview === 1 ? '' : 's'} still to review`);
  if (job.hs_flag) warnings.push(`Operations flagged the description: ${job.hs_flag}`);
  return { data, missing, warnings };
}

/** The worksheet as plain text a person can paste next to the customs system. */
export function worksheetText(reference: string, d: DeclarationData): string {
  const row = (k: string, v: string | number | null | undefined) => `${k.padEnd(26)}${v ?? '-'}`;
  return [
    `CUSTOMS DECLARATION WORKSHEET  ${reference}`, '',
    row('Importer', d.importer), row('Importer CR no.', d.importer_cr_no), row('Exporter / shipper', d.exporter), row('Notify party', d.notify), '',
    row('Bill of lading no.', d.bl_no), row('Booking no.', d.booking_no), row('Invoice no.', d.invoice_no),
    row('Vessel / voyage', [d.vessel, d.voyage].filter(Boolean).join(' / ') || null), row('Port of loading', d.port_of_loading), row('Port of discharge', d.port_of_discharge),
    row('Containers', (d.containers ?? []).join(', ') || null), '',
    row('Port of entry', d.port_of_entry), row('Manifest / rotation', [d.manifest_no, d.rotation_no].filter(Boolean).join(' / ') || null), row('Arrival date', d.arrival_date), row('Importer trader (AEO) no.', d.trader_no), '',
    row('Goods', d.goods_description), row('HS code', d.hs_code ? `${formatHsCode(d.hs_code)} (${d.hs_status})` : null), row('Tariff line', d.tariff_description),
    row('Packages', [d.packages, d.package_type].filter(Boolean).join(' ') || null), row('Gross weight (kg)', d.gross_weight_kg), row('Net weight (kg)', d.net_weight_kg), row('Volume (cbm)', d.volume_cbm), '',
    row('Country of origin', d.country_of_origin), row('Incoterm', d.incoterm), row('Invoice value', d.invoice_value ? `${d.invoice_currency ?? ''} ${d.invoice_value}`.trim() : null),
    row('Duty rate', d.duty_percent != null ? `${d.duty_percent}%` : null), row('Duty (estimate)', d.duty_estimate != null ? `${d.duty_currency} ${d.duty_estimate}` : null),
  ].join('\n');
}

export interface DeclarationRow {
  id: string; status: 'draft' | 'ready' | 'submitted' | 'inspection' | 'duty_paid' | 'released'; data: DeclarationData; missing: string[]; warnings: string[];
  declaration_no: string | null; submitted_at: Date | null; submitted_by: string | null; inspection_note: string | null; duty_amount: number | null; duty_currency: string | null;
  receipt_ref: string | null; duty_paid_at: Date | null; released_at: Date | null; updated_at: Date;
  /** the country and the profile version the worksheet was prepared under (null: no rules were configured for the country), and the tariff edition used */
  country: string | null; profile_version_id: string | null; tariff_edition_id: string | null;
  kind: string; kind_manual: boolean;
}

export async function getDeclaration(tx: Tx, jobId: string): Promise<DeclarationRow | null> {
  const r = (await tx.query(`SELECT * FROM customs_declaration WHERE job_id = $1`, [jobId])).rows[0];
  return r ? { ...r, duty_amount: r.duty_amount == null ? null : Number(r.duty_amount), duty_currency: r.duty_currency?.trim() ?? null } : null;
}

async function noteOnce(tx: Tx, jobId: string, kind: string, summary: string): Promise<boolean> {
  const last = (await tx.query(`SELECT summary FROM job_event WHERE job_id = $1 AND kind = $2 ORDER BY created_at DESC LIMIT 1`, [jobId, kind])).rows[0];
  if (last?.summary === summary) return false;
  await addEvent(tx, jobId, { department: 'customs', kind, actor: CUSTOMS_AUTOMATION.label, summary });
  return true;
}

const fmtDay = (d: string | Date) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export const DUTY_PAID_AT = ['first_gcc_entry', 'destination'] as const;
export type DutyPaidAt = (typeof DUTY_PAID_AT)[number];
export const DUTY_PAID_AT_MISSING = 'Where the duty is paid (at the first entry into the customs bloc, or at the destination)';

/** A person with customs rights records where the duty is paid for this job (or takes it back). No default: until it is set, an import declaration is not ready. */
export async function setDutyPaidAt(tx: Tx, actor: Actor, jobId: string, value: string | null): Promise<void> {
  if (!(actor.role === 'owner' || actor.role === 'manager' || actor.functions?.includes('customs'))) throw new WorkflowError('forbidden', 'Only Customs, a Manager or an Owner records where the duty is paid.');
  if (value !== null && !(DUTY_PAID_AT as readonly string[]).includes(value)) throw new WorkflowError('invalid', 'Choose where the duty is paid: at the first entry or at the destination.');
  const job = jobRow(await lockJob(tx, actor, jobId));
  if (job.status !== 'open') throw new WorkflowError('conflict', 'This job is closed.');
  const before = (job as unknown as { duty_paid_at?: string | null }).duty_paid_at ?? null;
  if (before === value) return;
  await tx.query(`UPDATE job SET duty_paid_at = $2, updated_at = now() WHERE id = $1`, [jobId, value]);
  await audit(tx, { actor: actor.label, action: 'customs.duty_paid_at', entity: 'job', entityId: jobId, data: { from: before, to: value } });
  await addEvent(tx, jobId, { department: 'customs', kind: 'note', actor: actor.label, summary: value ? `Duty is paid ${value === 'destination' ? 'at the destination' : 'at the first entry'}.` : 'Where the duty is paid was cleared.' });
}

/** One look at one job in Customs: refresh the worksheet and its checklist, say what it waits on, watch the last free day. Returns what it did. */
export async function customsTick(tx: Tx, jobId: string, s: FileSignalsLike, tariff: TariffInfo | null, now = new Date()): Promise<string[]> {
  const did: string[] = [];
  const job = await lockJob(tx, CUSTOMS_AUTOMATION, jobId).then(jobRow).catch(() => null);
  if (!job || job.current_department !== 'customs' || job.status !== 'open') return did;
  const built = buildDeclaration(job, s, tariff, mismatchLines(jobFileMismatches(job, s, await loadPortIndex(tx))));
  const { data } = built;
  const hdr = (await tx.query(`SELECT manifest_no, rotation_no, arrival_date, trader_no FROM declaration_header WHERE job_id = $1`, [jobId])).rows[0];
  const trader = instructionTrader(await latestInstruction(tx, job.customer_name));
  Object.assign(data, { regime: ((job as unknown as { customs_regime?: string | null }).customs_regime) ?? null, mode: job.mode ?? null, port_of_entry: job.direction === 'export' ? job.origin_port : job.destination_port, trader_no: hdr?.trader_no ?? trader?.number ?? null, trader_source: hdr?.trader_no ? 'entered on the declaration' : trader ? `the customer's standing instructions, version ${trader.version}` : null, manifest_no: hdr?.manifest_no ?? null, rotation_no: hdr?.rotation_no ?? null, arrival_date: hdr?.arrival_date ? new Date(hdr.arrival_date).toISOString().slice(0, 10) : (s.eta ?? null) });
  const missing = [...built.missing];
  const warnings = [...built.warnings];
  // When the goods are entered line by line, each line needs its tariff code and its value before filing.
  const lines = (await tx.query(`SELECT line_no, hs_code, value, code_confirmed_by IS NOT NULL AS confirmed FROM declaration_line WHERE job_id = $1 ORDER BY line_no`, [jobId])).rows as Array<{ line_no: number; hs_code: string | null; value: unknown; confirmed: boolean }>;
  for (const l of lines) { if (!l.hs_code) missing.push(`Goods line ${l.line_no}: tariff code`); else if (!l.confirmed) missing.push(`Goods line ${l.line_no}: tariff code confirmed by the declarant`); if (l.value == null) missing.push(`Goods line ${l.line_no}: value`); }
  // The country's rules, if its profile is on: the worksheet keeps the profile version it was prepared under. With none, it says so and no other country's rules are used.
  const rules = await rulesForJob(tx, jobId);
  if (rules.status === 'no_rules') warnings.push(rules.message);
  const cur = await getDeclaration(tx, jobId);
  // The regime follows the shipment unless a person chose one: goods only passing through are in transit (never import duty), exports are exports, a free-zone shipment enters the zone.
  const ship = job.shipment_id ? (await tx.query(`SELECT transit_through_country, is_free_zone FROM shipment WHERE id = $1`, [job.shipment_id])).rows[0] : null;
  const admitted = !!(await tx.query(`SELECT 1 FROM declaration_header WHERE job_id = $1 AND admission_until IS NOT NULL`, [jobId])).rows[0];
  const derived: DeclarationKind = job.direction === 'transit' || ship?.transit_through_country ? 'transit' : job.direction === 'export' ? 'export' : ship?.is_free_zone ? 'free_zone_entry' : admitted ? 'temporary_admission' : 'import';
  // Where the duty is paid is a decision a person records on the job, with no default: an import (or a release that is taxed as one) is not ready until it is. The kinds without import duty do not ask.
  if (['import', 'bonded_release', 'free_zone_release'].includes(cur?.kind_manual ? cur.kind : derived) && !(job as unknown as { duty_paid_at?: string | null }).duty_paid_at) missing.push(DUTY_PAID_AT_MISSING);
  Object.assign(data, { duty_paid_at: (job as unknown as { duty_paid_at?: string | null }).duty_paid_at ?? null });
  // what MARSA suggests from the shipment is only a suggestion: a change of it takes a declarant's confirmation away
  if (cur && !cur.kind_manual && cur.kind !== derived && ['draft', 'ready'].includes(cur.status)) await tx.query(`UPDATE customs_declaration SET kind = $2, regime_confirmed_by = NULL, regime_confirmed_at = NULL WHERE job_id = $1`, [jobId, derived]);
  const open = !cur || cur.status === 'draft' || cur.status === 'ready';
  if (open) {
    const status = missing.length ? 'draft' : 'ready';
    await tx.query(
      `INSERT INTO customs_declaration (tenant_id, job_id, status, data, missing, warnings, country, profile_version_id, tariff_edition_id, region, kind) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (tenant_id, job_id) DO UPDATE SET approved_by = CASE WHEN EXCLUDED.status = 'draft' THEN NULL ELSE customs_declaration.approved_by END, approved_at = CASE WHEN EXCLUDED.status = 'draft' THEN NULL ELSE customs_declaration.approved_at END,
         status = EXCLUDED.status, data = EXCLUDED.data, missing = EXCLUDED.missing, warnings = EXCLUDED.warnings, updated_at = now(),
         profile_version_id = CASE WHEN customs_declaration.profile_version_id IS NOT NULL AND customs_declaration.country IS NOT DISTINCT FROM EXCLUDED.country THEN customs_declaration.profile_version_id ELSE EXCLUDED.profile_version_id END,
         tariff_edition_id = CASE WHEN customs_declaration.tariff_edition_id IS NOT NULL AND customs_declaration.country IS NOT DISTINCT FROM EXCLUDED.country THEN customs_declaration.tariff_edition_id ELSE EXCLUDED.tariff_edition_id END,
         country = EXCLUDED.country, region = CASE WHEN customs_declaration.profile_version_id IS NOT NULL AND customs_declaration.country IS NOT DISTINCT FROM EXCLUDED.country THEN customs_declaration.region ELSE EXCLUDED.region END`,
      [jobId, status, JSON.stringify(data), missing, warnings, rules.country, rules.status === 'ok' ? rules.profile.id : null, tariff?.editionId ?? null, rules.status === 'ok' ? (rules.region ?? null) : null, derived]);
    if (!cur) did.push('worksheet started');
    if (job.stage === 'declaration_prep') {
      if (missing.length) { if (await noteOnce(tx, jobId, 'customs.waiting', `Declaration worksheet waits on: ${missing.join('; ')}.`)) did.push('noted what the declaration waits on'); }
      else if (await noteOnce(tx, jobId, 'customs.ready', `The declaration worksheet is complete and ready to file${data.duty_estimate != null ? `. Duty estimate ${data.duty_currency} ${data.duty_estimate}` : ''}${warnings.length ? `. Check first: ${warnings.join('; ')}` : ''}.`)) did.push('worksheet ready');
    }
  }
  if (s.lastFreeDay && ['declaration_prep', 'submitted', 'inspection', 'duty_paid'].includes(job.stage)) {
    const days = Math.ceil((new Date(s.lastFreeDay).getTime() - now.getTime()) / 86_400_000);
    if (days <= 3) {
      const text = days < 0 ? `The last free day (${fmtDay(s.lastFreeDay)}) has passed: port storage charges are running. Get the cargo released.` : `The last free day is ${fmtDay(s.lastFreeDay)} (${days} day${days === 1 ? '' : 's'} left). Port storage charges start after it.`;
      if (await noteOnce(tx, jobId, 'customs.free_time', text)) did.push('warned about the last free day');
    }
  }
  if (did.length) await audit(tx, { actor: CUSTOMS_AUTOMATION.label, action: 'customs.tick', entity: 'job', entityId: jobId, data: { did } });
  return did;
}

async function working(tx: Tx, actor: Actor, jobId: string) {
  const job = jobRow(await lockJob(tx, actor, jobId));
  if (job.current_department !== 'customs') throw new WorkflowError('invalid', 'The declaration is worked while the job is in Customs.');
  if (job.status !== 'open') throw new WorkflowError('conflict', 'This job is closed.');
  const d = await getDeclaration(tx, jobId);
  if (!d) throw new WorkflowError('conflict', 'The worksheet is not prepared yet. Give it a minute, or use Check now.');
  return { job, d };
}

/** A person filed the declaration in the customs system and records its number. MARSA filed nothing. Refused while the worksheet is incomplete unless the person says they know. */
export async function recordSubmitted(tx: Tx, actor: Actor, jobId: string, a: { declarationNo: string; acknowledgeMissing?: boolean }) {
  const { d } = await working(tx, actor, jobId);
  const no = a.declarationNo.trim();
  if (!no) throw new WorkflowError('invalid', 'Enter the declaration number the customs system gave you.');
  if (!['draft', 'ready'].includes(d.status)) throw new WorkflowError('conflict', 'This declaration was already recorded as filed.');
  await fourEyesForFiling(tx, actor, jobId);
  if (d.missing.length && !a.acknowledgeMissing) throw new WorkflowError('conflict', `The worksheet still waits on: ${d.missing.join('; ')}. Tick “I know” to record it anyway.`);
  await tx.query(`UPDATE customs_declaration SET status = 'submitted', declaration_no = $2, submitted_at = now(), submitted_by = $3, updated_at = now() WHERE job_id = $1`, [jobId, no, actor.label]);
  await setStage(tx, actor, jobId, 'submitted', `declaration ${no} filed by a person${d.missing.length ? ' (with the worksheet incomplete)' : ''}`);
  await audit(tx, { actor: actor.label, action: 'customs.declaration_recorded', entity: 'job', entityId: jobId, data: { declaration_no: no, missing_at_filing: d.missing } });
}

export async function recordInspection(tx: Tx, actor: Actor, jobId: string, note: string) {
  const { d } = await working(tx, actor, jobId);
  if (!['submitted', 'inspection'].includes(d.status)) throw new WorkflowError('conflict', 'Record the declaration as filed first.');
  if (!note.trim()) throw new WorkflowError('invalid', 'Say what customs asked for or found.');
  await tx.query(`UPDATE customs_declaration SET status = 'inspection', inspection_note = $2, updated_at = now() WHERE job_id = $1`, [jobId, note.trim().slice(0, 1000)]);
  await setStage(tx, actor, jobId, 'inspection', note.trim().slice(0, 200));
}

/** Duty paid. Becomes two charges for Accounts: the duty paid to customs (we owe it back to whoever paid) and the same amount re-billed to the customer. Zero duty is a valid answer. */
export async function recordDutyPaid(tx: Tx, actor: Actor, jobId: string, a: { amount: number; currency: string; receiptRef?: string | null; vatAmount?: number | null }) {
  const { job, d } = await working(tx, actor, jobId);
  await assertNoOpenReassessment(tx, jobId);
  if (a.vatAmount != null && !(a.vatAmount >= 0)) throw new WorkflowError('invalid', 'The VAT cannot be negative.');
  if (!['submitted', 'inspection'].includes(d.status)) throw new WorkflowError('conflict', 'Record the declaration as filed first.');
  if (!(a.amount >= 0)) throw new WorkflowError('invalid', 'The duty cannot be negative.');
  if (!/^[A-Za-z]{3}$/.test(a.currency)) throw new WorkflowError('invalid', 'The currency is a 3-letter code such as QAR.');
  const cur = a.currency.toUpperCase();
  await tx.query(`UPDATE customs_declaration SET status = 'duty_paid', duty_amount = $2, duty_currency = $3, receipt_ref = $4, vat_amount = $5, duty_paid_at = now(), updated_at = now() WHERE job_id = $1`, [jobId, a.amount, cur, a.receiptRef?.trim() || null, a.vatAmount ?? null]);
  if (a.vatAmount && a.vatAmount > 0) {
    await addCharge(tx, jobId, { kind: 'duty', direction: 'payable', description: `Import VAT${d.declaration_no ? `, declaration ${d.declaration_no}` : ''}`, counterparty: 'Customs authority', amount: a.vatAmount, currency: cur, dept: 'customs', sourceRef: `vat:${jobId}`, by: actor.label });
    await addCharge(tx, jobId, { kind: 'duty', direction: 'receivable', description: `Import VAT paid on your behalf (at cost)${d.declaration_no ? `, declaration ${d.declaration_no}` : ''}`, counterparty: job.customer_name, amount: a.vatAmount, currency: cur, dept: 'customs', sourceRef: `vat-recv:${jobId}`, by: actor.label });
  }
  if (a.amount > 0) {
    await addCharge(tx, jobId, { kind: 'duty', direction: 'payable', description: `Customs duty${d.declaration_no ? `, declaration ${d.declaration_no}` : ''}`, counterparty: 'Customs authority', amount: a.amount, currency: cur, dept: 'customs', sourceRef: `duty:${jobId}`, by: actor.label });
    await addCharge(tx, jobId, { kind: 'duty', direction: 'receivable', description: `Customs duty paid on your behalf (at cost)${d.declaration_no ? `, declaration ${d.declaration_no}` : ''}`, counterparty: job.customer_name, amount: a.amount, currency: cur, dept: 'customs', sourceRef: `duty-rebill:${jobId}`, by: actor.label });
  }
  // Without Accounts the paid duty is not invoiced from here: it stays on the job's charges and, when the company has a TMS connected, waits for approval to be sent there as a disbursement.
  if ((a.amount > 0 || (a.vatAmount ?? 0) > 0) && !(await dbEntitlements(tx).has('accounts'))) {
    // duty and VAT go as separate charge lines (each a pass-through disbursement), so the other system can book them apart
    const lines = [
      ...(a.amount > 0 ? [{ kind: 'duty', description: `Customs duty${d.declaration_no ? `, declaration ${d.declaration_no}` : ''}`, amount: a.amount, currency: cur, pass_through: true }] : []),
      ...((a.vatAmount ?? 0) > 0 ? [{ kind: 'vat', description: `Import VAT${d.declaration_no ? `, declaration ${d.declaration_no}` : ''}`, amount: a.vatAmount!, currency: cur, pass_through: true }] : []),
    ];
    await pushToConnections(tx, { jobId, group: 'charges', producedBy: 'customs', actor: actor.label, payload: { charge_lines: lines, duty_paid: a.amount, duty_currency: cur, vat_paid: a.vatAmount ?? null, declaration_no: d.declaration_no ?? null, receipt_ref: a.receiptRef ?? null } });
  }
  // What was quoted to the customer for duties and taxes, against what was paid: shown on the job for Sales and Finance.
  const quoted = (await tx.query(`SELECT duty_estimate, vat_estimate, duties_currency FROM customer_quote WHERE job_id = $1 AND duties_basis = 'estimate' ORDER BY version DESC LIMIT 1`, [jobId])).rows[0];
  if (quoted && quoted.duties_currency?.trim() === cur) {
    const q = Number(quoted.duty_estimate ?? 0) + Number(quoted.vat_estimate ?? 0), paid = a.amount + (a.vatAmount ?? 0);
    await addEvent(tx, jobId, { department: 'customs', kind: 'duties.vs_quote', actor: actor.label, summary: `Duties and taxes: quoted ${cur} ${q.toFixed(2)}, paid ${cur} ${paid.toFixed(2)} (${paid - q >= 0 ? 'over' : 'under'} by ${cur} ${Math.abs(paid - q).toFixed(2)})` });
  }
  await setStage(tx, actor, jobId, 'duty_paid', a.amount > 0 ? `duty ${cur} ${a.amount} paid` : 'no duty to pay');
  await audit(tx, { actor: actor.label, action: 'customs.duty_paid', entity: 'job', entityId: jobId, data: { amount: a.amount, currency: cur, receipt: a.receiptRef ?? null } });
}

export async function recordReleased(tx: Tx, actor: Actor, jobId: string) {
  const { d } = await working(tx, actor, jobId);
  if (d.status !== 'duty_paid') throw new WorkflowError('conflict', 'Record the duty as paid first (or zero if there is none).');
  await tx.query(`UPDATE customs_declaration SET status = 'released', released_at = now(), updated_at = now() WHERE job_id = $1`, [jobId]);
  await setStage(tx, actor, jobId, 'released', 'customs released the cargo');
  await audit(tx, { actor: actor.label, action: 'customs.released', entity: 'job', entityId: jobId });
}

/** A tariff lookup result (found, not found, or unavailable) as what the declaration needs. Null when the tariff could not be read at all. */
export function tariffInfoOf(r: { status: string; duty_percent?: number | null; is_prohibited?: boolean; is_special_goods?: boolean; description_en?: string | null } | null): TariffInfo | null {
  if (!r || r.status === 'unavailable') return null;
  if (r.status !== 'found') return { found: false, dutyPercent: null, prohibited: false, special: false, description: null };
  return { found: true, dutyPercent: r.duty_percent ?? null, prohibited: !!r.is_prohibited, special: !!r.is_special_goods, description: r.description_en ?? null };
}

export const DECLARATION_KINDS = ['import', 'bonded_entry', 'bonded_release', 'transit', 're_export', 'export', 'temporary_admission', 'free_zone_entry', 'free_zone_release'] as const;
export type DeclarationKind = (typeof DECLARATION_KINDS)[number];
const KIND_LABEL: Record<DeclarationKind, string> = { import: 'Import clearance', bonded_entry: 'Entry into a bonded warehouse', bonded_release: 'Release from a bonded warehouse', transit: 'Transit', re_export: 'Re-export', export: 'Export clearance', temporary_admission: 'Temporary admission', free_zone_entry: 'Entry into a free zone', free_zone_release: 'Release from a free zone' };

export async function setDeclarationKind(tx: Tx, actor: Actor, jobId: string, kind: DeclarationKind): Promise<void> {
  if (!(DECLARATION_KINDS as readonly string[]).includes(kind)) throw new WorkflowError('invalid', 'Choose import, export, bonded entry, bonded release, transit, re-export, temporary admission or a free-zone entry or release.');
  const { d } = await working(tx, actor, jobId);
  if (!['draft', 'ready'].includes(d.status)) throw new WorkflowError('conflict', 'This declaration was already recorded as filed: the kind cannot change.');
  await tx.query(`UPDATE customs_declaration SET kind = $2, kind_manual = true, regime_confirmed_by = NULL, regime_confirmed_at = NULL, updated_at = now() WHERE job_id = $1`, [jobId, kind]);
  await audit(tx, { actor: actor.label, action: 'customs.declaration_kind', entity: 'job', entityId: jobId, data: { kind } });
}

/**
 * The declaration pack: what the declarant needs to enter the declaration in the customs system BY HAND. MARSA submits nothing to any customs system. The pack is the worksheet,
 * the kind of declaration and procedure, the documents and permits the company's own uploaded rules ask for (or "No rule configured"), and what sanctions screening said.
 * The declaration number and each status that follows are typed in by a person afterwards.
 */
export interface PackRules { status: 'none' | 'rules'; message?: string; reason?: string; documents?: string[]; permits?: string[]; notes?: string[]; sources?: Array<{ set: string; version: string; line: number }> }
export function declarationPack(a: { reference: string; data: DeclarationData; kind: DeclarationKind; regime: string | null; bondedWarehouse: string | null; bondedUntil: string | null; missing: string[]; warnings: string[]; rules: PackRules; sanctions: string; generatedAt: Date }): { filename: string; text: string; csv: string } {
  const lines = [
    worksheetText(a.reference, a.data), '',
    `Declaration kind: ${KIND_LABEL[a.kind]}`, `Procedure: ${a.regime ?? 'not recorded'}${a.regime === 'bonded' ? ` (warehouse: ${a.bondedWarehouse ?? '-'}, until: ${a.bondedUntil ?? 'not recorded'})` : ''}`, '',
    'REQUIRED DOCUMENTS AND PERMITS (from your own uploaded rules)',
    ...(a.rules.status === 'rules'
      ? [`Documents: ${a.rules.documents?.join('; ') || '-'}`, `Permits: ${a.rules.permits?.join('; ') || '-'}`, ...(a.rules.notes?.length ? [`Notes: ${a.rules.notes.join(' / ')}`] : []), `Source: ${(a.rules.sources ?? []).map((s) => `${s.set} ${s.version}, line ${s.line}`).join('; ')}`]
      : [`${a.rules.message ?? 'No rule configured'}${a.rules.reason ? `: ${a.rules.reason}` : ''}`]), '',
    `SANCTIONS: ${a.sanctions}`, '',
    ...(a.missing.length ? [`STILL MISSING: ${a.missing.join('; ')}`] : []), ...(a.warnings.length ? [`CHECK: ${a.warnings.join('; ')}`] : []),
    '', `Prepared by MARSA on ${a.generatedAt.toISOString().slice(0, 16).replace('T', ' ')} UTC. MARSA has filed nothing: a declarant enters this in the customs system and records the number here.`,
  ];
  const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = ['field,value', ...Object.entries(a.data).map(([k, v]) => `${k},${q(Array.isArray(v) ? v.join('; ') : v)}`), `kind,${q(a.kind)}`, `procedure,${q(a.regime)}`].join('\n');
  return { filename: `declaration-pack-${a.reference}.txt`, text: lines.join('\n'), csv };
}
