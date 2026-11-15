import { visibleDepartments } from '@marsa/access';
import type { Tx } from '@marsa/db';
import { DOC_TYPE_LABEL } from '@marsa/kernel';
import { addEvent, jobRow, lockJob, WorkflowError, type Actor, type JobRow } from '../jobs.ts';
import { FIELD_LABEL } from './ambiguity.ts';
import { pendingAmendment, type PendingAmendment } from './amendment-types.ts';
import { AUTOMATION, companyName } from './sourcing.ts';

/**
 * A change that arrives after the job has left Sales. The same change means different things depending on how far the job has gone, and the cost
 * of getting it wrong is a missed vessel, a fee or a customs penalty, so MARSA shows what it touches and drafts the message to the carrier. It
 * never applies by itself: a person decides, and changing a bill of lading or a declaration is still done with the carrier and customs.
 *
 *   before the shipping-instruction (SI) cut-off   update the instructions; no cost
 *   after the VGM or cargo cut-off                 may miss the vessel; needs the carrier's agreement
 *   after the B/L is issued                        a B/L amendment (usually a fee) and the manifest
 *   after the declaration is filed                 a customs amendment, possibly a penalty
 */
export type Level = 'before_si' | 'after_cutoff' | 'bl_issued' | 'declaration_filed';

export const LEVELS: Record<Level, { rank: number; label: string; consequence: string; cost: string }> = {
  before_si: { rank: 0, label: 'Before the shipping-instruction cut-off', consequence: 'Update the shipping instructions with the carrier.', cost: 'No cost' },
  after_cutoff: { rank: 1, label: 'After the VGM or cargo cut-off', consequence: 'The change may miss the vessel. It needs the carrier’s agreement.', cost: 'A late fee is possible' },
  bl_issued: { rank: 2, label: 'After the bill of lading is issued', consequence: 'The B/L has to be amended and the manifest corrected.', cost: 'A B/L amendment fee is usual' },
  declaration_filed: { rank: 3, label: 'After the customs declaration is filed', consequence: 'The declaration has to be amended with customs, and the B/L and manifest if they carry the detail.', cost: 'A customs penalty is possible' },
};

export interface Cutoffs { si: string | null; vgm: string | null; cargo: string | null; source: 'booking confirmation' | 'entered by hand' | 'none'; note: string | null }
export interface Facts { cutoffs: Cutoffs; blIssued: boolean; draftBl: boolean; vgmOnFile: boolean; declarationFiled: boolean; docs: string[]; blNo: string | null; bookingNo: string | null }

const CUTOFF_NAME = { si: 'Shipping-instruction cut-off', vgm: 'VGM cut-off', cargo: 'Cargo cut-off' } as const;
const instant = (s: string) => new Date(s.length <= 16 ? `${s.length === 10 ? `${s}T23:59` : s}:00Z` : s);

/** What decides the level, from the data: the carrier's cut-offs (read from the booking confirmation, or entered by hand), the documents, the declaration. */
export function levelFrom(f: Facts, now: Date): { level: Level; why: string[] } {
  const why: string[] = [];
  if (f.declarationFiled) { why.push('the customs declaration has been filed'); return { level: 'declaration_filed', why }; }
  if (f.blIssued) { why.push('the bill of lading has been issued, or the cargo has sailed'); return { level: 'bl_issued', why }; }
  const passed = (['si', 'vgm', 'cargo'] as const).filter((k) => f.cutoffs[k] && instant(f.cutoffs[k]!) <= now);
  if (passed.length) { why.push(`${passed.map((k) => CUTOFF_NAME[k].toLowerCase()).join(' and ')} ${passed.length === 1 ? 'has' : 'have'} passed`); return { level: 'after_cutoff', why }; }
  if (f.cutoffs.source === 'none') why.push('no cut-off is recorded for this booking: confirm them with the carrier');
  if (f.vgmOnFile) why.push('a VGM declaration is already on file');
  if (f.draftBl) why.push('a draft B/L is already on file');
  return { level: 'before_si', why };
}

/** The earliest cut-off still ahead, and the ones already behind. */
export function cutoffStatus(c: Cutoffs, now: Date): { next: { key: 'si' | 'vgm' | 'cargo'; name: string; at: string } | null; passed: Array<{ name: string; at: string }>; all: Array<{ key: 'si' | 'vgm' | 'cargo'; name: string; at: string; passed: boolean }> } {
  const all = (['si', 'vgm', 'cargo'] as const).filter((k) => c[k]).map((k) => ({ key: k, name: CUTOFF_NAME[k], at: c[k]!, passed: instant(c[k]!) <= now }));
  const ahead = all.filter((x) => !x.passed).sort((a, b) => +instant(a.at) - +instant(b.at));
  return { next: ahead[0] ?? null, passed: all.filter((x) => x.passed), all };
}

// ── what a change touches ──

const SI_STAGE = ['shipping_instruction', 'vgm_declaration', 'booking_confirmation', 'draft_bill_of_lading'];
const DOCS: Record<string, string[]> = {
  consignee_name: ['shipping_instruction', 'draft_bill_of_lading', 'final_bill_of_lading', 'manifest', 'commercial_invoice', 'certificate_of_origin', 'customs_declaration', 'arrival_notice', 'delivery_order'],
  notify_party: ['shipping_instruction', 'draft_bill_of_lading', 'final_bill_of_lading', 'manifest', 'arrival_notice'],
  shipper_name: ['shipping_instruction', 'draft_bill_of_lading', 'final_bill_of_lading', 'manifest', 'commercial_invoice', 'certificate_of_origin', 'customs_declaration'],
  weight_kg: ['shipping_instruction', 'vgm_declaration', 'draft_bill_of_lading', 'final_bill_of_lading', 'manifest', 'packing_list', 'commercial_invoice', 'customs_declaration'],
  vgm_kg: ['vgm_declaration', 'shipping_instruction', 'final_bill_of_lading'],
  volume_cbm: ['shipping_instruction', 'packing_list', 'final_bill_of_lading', 'manifest'],
  container_count: ['booking_confirmation', 'shipping_instruction', 'vgm_declaration', 'final_bill_of_lading', 'manifest', 'customs_declaration'],
  container_type: ['booking_confirmation', 'shipping_instruction', 'vgm_declaration', 'final_bill_of_lading', 'manifest', 'customs_declaration'],
  commodity: ['shipping_instruction', 'draft_bill_of_lading', 'final_bill_of_lading', 'manifest', 'commercial_invoice', 'packing_list', 'certificate_of_origin', 'customs_declaration'],
  origin_country: ['booking_confirmation', 'shipping_instruction', 'final_bill_of_lading', 'manifest', 'customs_declaration', 'arrival_notice', 'delivery_order'],
  origin_port: ['booking_confirmation', 'shipping_instruction', 'final_bill_of_lading', 'manifest', 'customs_declaration'],
  destination_country: ['booking_confirmation', 'shipping_instruction', 'final_bill_of_lading', 'manifest', 'customs_declaration', 'arrival_notice', 'delivery_order'],
  destination_port: ['booking_confirmation', 'shipping_instruction', 'final_bill_of_lading', 'manifest', 'customs_declaration', 'arrival_notice', 'delivery_order'],
  mode: ['booking_confirmation', 'shipping_instruction', 'final_bill_of_lading'],
  incoterm: ['commercial_invoice', 'shipping_instruction', 'final_bill_of_lading', 'customs_declaration'],
  ready_date: ['booking_confirmation'],
  required_by: ['booking_confirmation'],
};

export interface AffectedDocument { type: string; label: string; on_file: boolean; action: string }

/** The documents a set of changes touches, whether each is already on the file, and what has to be done to it at this level. */
export function affectedDocuments(changed: string[], level: Level, onFile: string[]): AffectedDocument[] {
  const rank = LEVELS[level].rank;
  const types = [...new Set(changed.flatMap((f) => DOCS[f] ?? []))];
  const order = ['booking_confirmation', 'shipping_instruction', 'vgm_declaration', 'draft_bill_of_lading', 'final_bill_of_lading', 'manifest', 'commercial_invoice', 'packing_list', 'certificate_of_origin', 'customs_declaration', 'arrival_notice', 'delivery_order'];
  return types.sort((a, b) => order.indexOf(a) - order.indexOf(b)).map((type) => {
    const on = onFile.includes(type);
    let action: string;
    if (type === 'customs_declaration') action = rank >= 3 ? 'Amend the declaration with customs' : 'Prepare with the new details';
    else if (type === 'final_bill_of_lading') action = rank >= 2 ? 'Amend the B/L with the carrier (usually a fee)' : on ? 'Will be issued with the new details' : 'Issue with the new details';
    else if (type === 'manifest') action = rank >= 2 ? 'The carrier corrects the manifest' : 'Issued from the B/L';
    else if (SI_STAGE.includes(type)) action = rank >= 1 ? 'Needs the carrier’s agreement' : on ? 'Update it' : 'Prepare with the new details';
    else action = on ? 'Re-issue with the new details' : 'Prepare with the new details';
    return { type, label: type === 'manifest' ? 'Cargo manifest' : DOC_TYPE_LABEL[type as keyof typeof DOC_TYPE_LABEL] ?? type, on_file: on, action };
  });
}

/** The fields of a pending change that count (the job columns and the documents' parties). */
export const changedFields = (p: PendingAmendment) => Object.keys(p.changes);

// ── the data ──

const toLocal = (v: { v?: { date?: string; time?: string } } | null, raw: string | null): string | null => {
  const d = v?.v?.date;
  if (d) return `${d}T${v?.v?.time ?? '23:59'}`;
  return raw && /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.replace(' ', 'T').slice(0, 16) : null;
};

export async function gatherFacts(tx: Tx, job: JobRow): Promise<Facts> {
  const manual = ((job.details as Record<string, unknown> | null)?.cutoffs ?? null) as { si?: string; vgm?: string; cargo?: string } | null;
  let cutoffs: Cutoffs = { si: manual?.si ?? null, vgm: manual?.vgm ?? null, cargo: manual?.cargo ?? null, source: manual && (manual.si || manual.vgm || manual.cargo) ? 'entered by hand' : 'none', note: null };
  let docs: string[] = [];
  if (job.shipment_id) {
    docs = (await tx.query(`SELECT DISTINCT doc_type FROM document WHERE shipment_id = $1 AND doc_type IS NOT NULL AND status NOT IN ('rejected', 'failed')`, [job.shipment_id])).rows.map((r) => r.doc_type as string);
    if (cutoffs.source === 'none') {
      const rows = (await tx.query(
        `SELECT DISTINCT ON (f.path) f.path, f.value_norm, f.value_raw FROM extracted_field f JOIN document_version v ON v.id = f.document_version_id JOIN document d ON d.id = v.document_id
         WHERE d.shipment_id = $1 AND f.superseded_at IS NULL AND f.path IN ('cutoffs.si', 'cutoffs.vgm', 'cutoffs.cargo', 'cutoffs.timezone_note') ORDER BY f.path, f.created_at DESC`, [job.shipment_id])).rows;
      const get = (p: string) => rows.find((r) => r.path === p);
      const read = (p: string) => { const r = get(p); return r ? toLocal(r.value_norm, r.value_raw) : null; };
      cutoffs = { si: read('cutoffs.si'), vgm: read('cutoffs.vgm'), cargo: read('cutoffs.cargo'), source: rows.some((r) => r.path !== 'cutoffs.timezone_note') ? 'booking confirmation' : 'none', note: (get('cutoffs.timezone_note')?.value_raw as string | undefined) ?? null };
    }
  }
  const decl = (await tx.query(`SELECT status FROM customs_declaration WHERE job_id = $1`, [job.id])).rows[0]?.status as string | undefined;
  const dept = job.current_department;
  const declarationFiled = ['submitted', 'inspection', 'duty_paid', 'released'].includes(decl ?? '') || ['transport', 'accounts'].includes(dept) || (dept === 'customs' && job.stage !== 'declaration_prep');
  const sailed = dept === 'operations' && ['in_transit', 'arrival_notice', 'delivery_order'].includes(job.stage);
  const blIssued = docs.includes('final_bill_of_lading') || sailed || ['customs', 'transport', 'accounts'].includes(dept);
  const ship = job.shipment_id ? (await tx.query(`SELECT booking_no, bl_no FROM shipment WHERE id = $1`, [job.shipment_id])).rows[0] : null;
  return { cutoffs, blIssued, draftBl: docs.includes('draft_bill_of_lading'), vgmOnFile: docs.includes('vgm_declaration'), declarationFiled, docs, blNo: ship?.bl_no ?? null, bookingNo: ship?.booking_no ?? null };
}

/** What we hold now, to show beside what the customer asks for: the parties on the documents (as read, or as an earlier late change was recorded). */
export async function currentLate(tx: Tx, job: JobRow): Promise<Record<string, string | number | null>> {
  const recorded = (((job.details as Record<string, unknown> | null)?.parties ?? {}) as Record<string, string | number>);
  const out: Record<string, string | number | null> = { consignee_name: null, notify_party: null, shipper_name: null, vgm_kg: null };
  if (job.shipment_id) {
    const rows = (await tx.query(
      `SELECT DISTINCT ON (f.path) f.path, f.value_raw FROM extracted_field f JOIN document_version v ON v.id = f.document_version_id JOIN document d ON d.id = v.document_id
       WHERE d.shipment_id = $1 AND f.superseded_at IS NULL AND f.path IN ('parties.consignee_name', 'parties.notify_name', 'parties.shipper_name') ORDER BY f.path, f.created_at DESC`, [job.shipment_id])).rows;
    const v = (p: string) => (rows.find((r) => r.path === p)?.value_raw as string | undefined) ?? null;
    out.consignee_name = v('parties.consignee_name'); out.notify_party = v('parties.notify_name'); out.shipper_name = v('parties.shipper_name');
  }
  for (const k of Object.keys(recorded)) out[k] = recorded[k]!;
  return out;
}

/** Who we booked with: the partner the booking confirmation went to, else the partner whose quote was chosen. */
export async function bookingPartner(tx: Tx, job: JobRow): Promise<{ id: string; name: string; emails: string[] } | null> {
  const viaMessage = (await tx.query(
    `SELECT p.id, p.name, p.emails FROM job_message m JOIN freight_partner p ON p.id = m.partner_id WHERE m.job_id = $1 AND m.kind = 'booking_confirmation' AND m.status IN ('sent', 'draft', 'sending') ORDER BY m.created_at DESC LIMIT 1`, [job.id])).rows[0];
  if (viaMessage) return viaMessage;
  return (await tx.query(`SELECT p.id, p.name, p.emails FROM partner_quote q JOIN freight_partner p ON p.id = q.partner_id WHERE q.id = $1`, [job.selected_quote_id])).rows[0] ?? null;
}

const show = (field: string, v: unknown) => (v == null || v === '' ? 'not on file' : field === 'weight_kg' || field === 'vgm_kg' ? `${Number(v).toLocaleString('en-US')} kg` : field === 'volume_cbm' ? `${v} cbm` : String(v));

export function carrierMessage(job: JobRow, company: string, level: Level, p: PendingAmendment, facts: Facts, carrier: string): { subject: string; body: string } {
  const lines = Object.entries(p.changes).map(([f, c]) => `  - ${FIELD_LABEL[f] ?? f.replace(/_/g, ' ')}: ${show(f, c.from)} → ${show(f, c.to)}`);
  const ref = [facts.bookingNo ? `booking ${facts.bookingNo}` : null, facts.blNo ? `B/L ${facts.blNo}` : null].filter(Boolean).join(', ');
  const head = `Dear ${carrier} team,\n\nRe ${job.reference}${ref ? ` (${ref})` : ''}. Our customer has asked for the following change:\n\n${lines.join('\n')}\n`;
  const ask: Record<Level, string> = {
    before_si: 'The shipping-instruction cut-off has not passed. Please update the shipping instructions as above and confirm.',
    after_cutoff: 'We understand a cut-off for this booking has passed. Can you accept this change, tell us whether the vessel can still be made, and advise any charge?',
    bl_issued: 'The bill of lading has already been issued. Please tell us how to amend it, the amendment fee, and confirm that the manifest will be corrected.',
    declaration_filed: 'The bill of lading has been issued and the customs declaration filed. Please tell us how to amend the bill of lading, the amendment fee, and confirm the manifest will be corrected, so that we can amend the declaration to match.',
  };
  return { subject: `[${job.reference}] Amendment request${ref ? `: ${ref}` : ''}`, body: `${head}\n${ask[level]}\n\nPlease reply keeping ${job.reference} in the subject.\n\nBest regards,\n${company}` };
}

// ── a proposal for a job that is past Sales ──

export interface LateView {
  level: Level; label: string; consequence: string; cost: string; why: string[];
  changes: PendingAmendment['changes']; documents: AffectedDocument[];
  cutoffs: Cutoffs; next_cutoff: { name: string; at: string } | null; cutoff_list: Array<{ key: string; name: string; at: string; passed: boolean }>;
  carrier: { id: string; name: string; emails: string[] } | null; message_id: string | null;
  from: string; at: string; can_apply: boolean;
}

export async function computeLate(tx: Tx, job: JobRow, p: PendingAmendment, now: Date): Promise<Omit<LateView, 'message_id' | 'can_apply'>> {
  const facts = await gatherFacts(tx, job);
  const { level, why } = levelFrom(facts, now);
  const st = cutoffStatus(facts.cutoffs, now);
  const carrier = await bookingPartner(tx, job);
  return {
    level, ...LEVELS[level], why, changes: p.changes, documents: affectedDocuments(changedFields(p), level, facts.docs), cutoffs: facts.cutoffs,
    next_cutoff: st.next ? { name: st.next.name, at: st.next.at } : null, cutoff_list: st.all, carrier, from: p.from, at: p.at,
  };
}

/** Called when a proposal is made for a job past Sales: the carrier message is drafted and the timeline says what the change touches. */
export async function proposeLate(tx: Tx, job: JobRow, p: PendingAmendment, now: Date): Promise<void> {
  const facts = await gatherFacts(tx, job);
  const v = await computeLate(tx, job, p, now);
  const carrier = v.carrier;
  const m = carrierMessage(job, await companyName(tx), v.level, p, facts, carrier?.name ?? 'carrier');
  const updated = await tx.query(`UPDATE job_message SET subject = $2, body = $3, to_addrs = $4, partner_id = $5 WHERE job_id = $1 AND kind = 'amendment_request' AND status = 'draft' RETURNING id`, [job.id, m.subject, m.body, carrier?.emails ?? [], carrier?.id ?? null]);
  if (!updated.rowCount) await tx.query(`INSERT INTO job_message (tenant_id, job_id, kind, partner_id, to_addrs, subject, body, created_by) VALUES (app_current_tenant(), $1, 'amendment_request', $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`, [job.id, carrier?.id ?? null, carrier?.emails ?? [], m.subject, m.body, AUTOMATION.label]);
  const docs = v.documents.map((d) => d.label).join(', ');
  await addEvent(tx, job.id, {
    department: job.current_department, kind: 'amendment.late', actor: AUTOMATION.label,
    summary: `LATE CHANGE (${v.label.toLowerCase()}): ${v.consequence} ${v.cost}.${v.why.length ? ` (${v.why.join('; ')}.)` : ''} Documents affected: ${docs || 'none identified'}. ${v.next_cutoff ? `Next cut-off: ${v.next_cutoff.name.toLowerCase()} ${v.next_cutoff.at.replace('T', ' ')}.` : v.cutoffs.source === 'none' ? 'No cut-off is recorded.' : 'Every recorded cut-off has passed.'} ${carrier ? `A request to ${carrier.name} is drafted: review it and send it.` : 'No carrier was found for this job: add the recipient to the drafted request.'} Nothing is changed until a person applies it.`,
    data: { level: v.level, documents: v.documents.map((d) => d.type) },
  });
}

/** The late-change card for a job past Sales: the proposal, its level, what it touches, and the drafted message. Null when there is no proposal. */
export async function lateAmendmentView(tx: Tx, actor: Actor, jobId: string, now = new Date()): Promise<(LateView & { job: { reference: string; stage: string; department: string } }) | null> {
  const found = (await tx.query(`SELECT * FROM job WHERE id = $1`, [jobId])).rows[0];
  if (!found || !visibleDepartments({ role: actor.role, functions: actor.functions }).includes(found.current_department)) throw new WorkflowError('not_found', 'Not found.');
  const job = jobRow(found as JobRow);
  const p = pendingAmendment(job);
  if (!p || job.current_department === 'sales') return null;
  const v = await computeLate(tx, job, p, now);
  const msg = (await tx.query(`SELECT id FROM job_message WHERE job_id = $1 AND kind = 'amendment_request' AND status IN ('draft', 'sending', 'failed') ORDER BY created_at DESC LIMIT 1`, [jobId])).rows[0];
  const current = await currentLate(tx, job);
  const changes = Object.fromEntries(Object.entries(p.changes).map(([f, c]) => [f, { from: c.from ?? current[f] ?? null, to: c.to }]));
  return { ...v, changes, message_id: msg?.id ?? null, can_apply: true, job: { reference: job.reference, stage: job.stage, department: job.current_department } };
}

/** The carrier's cut-offs, entered by hand when the booking confirmation was not read (local times at the port of loading). Whoever holds the job. */
export async function setCutoffs(tx: Tx, actor: Actor, jobId: string, c: { si?: string | null; vgm?: string | null; cargo?: string | null }): Promise<void> {
  const job = await lockJob(tx, actor, jobId);
  const ok = (s: string | null | undefined) => s == null || s === '' || /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(s);
  if (![c.si, c.vgm, c.cargo].every(ok)) throw new WorkflowError('invalid', 'Cut-offs look like 2026-12-04T14:00.');
  const value = { si: c.si || null, vgm: c.vgm || null, cargo: c.cargo || null, entered_by: actor.label, entered_at: new Date().toISOString() };
  await tx.query(`UPDATE job SET details = details || $2::jsonb, updated_at = now() WHERE id = $1`, [jobId, JSON.stringify({ cutoffs: value })]);
  await addEvent(tx, jobId, { department: job.current_department, kind: 'job.cutoffs', actor: actor.label, summary: `Cut-offs recorded: ${(['si', 'vgm', 'cargo'] as const).filter((k) => value[k]).map((k) => `${CUTOFF_NAME[k].toLowerCase()} ${value[k]!.replace('T', ' ')}`).join('; ') || 'none'}.` });
}
