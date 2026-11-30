import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { escalationPeople, raiseTask } from './followups/checklist.ts';
import { missingDisbursements } from './payments.ts';
import { rulesForJob } from './customs-country.ts';
import { addEvent, customsEntryOf, dischargePortOf, jobRow, lockJob, WorkflowError, type Actor } from './jobs.ts';

/**
 * The clearance timeline of a job, counted from the arrival (ETA): the document pack complete, the manifest, the declaration, the arrival, the release, the gate-out, the costs, the invoice
 * and the empty's return. Each step has a due time worked out from the country's profile (nothing is assumed where the profile has no figure), and a state from what is recorded.
 * A deadline that cannot be met (the declaration due before the manifest can exist) is a warning, never a block.
 */
export const H = 3_600_000;
/** The daily manifest task stops this long after the arrival (the cargo is here; the manifest is then a matter for the declaration itself). */
const STOP_AFTER_ARRIVAL_HOURS = 24;
export async function etaOf(tx: Tx, jobId: string): Promise<Date | null> {
  const h = (await tx.query(`SELECT arrival_date FROM declaration_header WHERE job_id = $1`, [jobId])).rows[0]?.arrival_date as Date | undefined;
  if (h) return new Date(Date.UTC(h.getFullYear(), h.getMonth(), h.getDate()));
  const s = (await tx.query(`SELECT shipment_id FROM job WHERE id = $1`, [jobId])).rows[0]?.shipment_id as string | null;
  if (!s) return null;
  // A road or rail leg after the sea journey is how the cargo reaches the clearance point (the border, or the place of delivery): its ETA, not the sea arrival, is when the clearance is due.
  // The leg's own estimate or actual wins; with none, the ETAs of the documents are all there is.
  const road = (await tx.query(`SELECT coalesce(actual_arrival, latest_arrival, scheduled_arrival) AS at FROM shipment_leg
    WHERE shipment_id = $1 AND mode IN ('road', 'rail') AND sequence > coalesce((SELECT max(sequence) FROM shipment_leg WHERE shipment_id = $1 AND mode IN ('sea', 'air')), 0) ORDER BY sequence DESC LIMIT 1`, [s])).rows[0]?.at as Date | null | undefined;
  if (road) return new Date(road);
  const d = (await tx.query(`SELECT due_at FROM deadline WHERE shipment_id = $1 AND kind IN ('eta_final', 'eta_pod') ORDER BY due_at LIMIT 1`, [s])).rows[0]?.due_at as Date | undefined;
  return d ? new Date(d) : null;
}
const num = (v: unknown) => (typeof v === 'number' ? v : null);

export interface TimelineStep { key: string; label: string; due: string | null; state: 'done' | 'open' | 'late' | 'later'; note: string | null }
export interface Timeline { eta: string | null; steps: TimelineStep[]; warnings: string[] }

function arrivalNote(j: { destination_port: string | null; discharge_port: string | null; customs_entry_point: string | null }): string | null {
  const entry = customsEntryOf(j), sea = dischargePortOf(j);
  if (!entry) return null;
  return sea && sea.trim().toLowerCase() !== entry.trim().toLowerCase() ? `Customs entry: ${entry}. Sea discharge: ${sea}.` : null;
}

export async function clearanceTimeline(tx: Tx, jobId: string, now = new Date()): Promise<Timeline> {
  const eta = await etaOf(tx, jobId);
  const job = (await tx.query(`SELECT shipment_id, origin_country, direction, destination_port, discharge_port, customs_entry_point FROM job WHERE id = $1`, [jobId])).rows[0] as { shipment_id: string | null; origin_country: string | null; direction: string; destination_port: string | null; discharge_port: string | null; customs_entry_point: string | null };
  const rules = await rulesForJob(tx, jobId);
  const f = rules.status === 'ok' ? rules.profile.fields : {};
  const packDays = num(f.document_pack_days_before_eta?.value), declHours = num(f.declaration_target_hours_before_arrival?.value);
  const far = num(f.manifest_hours_before_arrival_far?.value), near = num(f.manifest_hours_before_arrival_near?.value);
  const nearOrigins = Array.isArray(f.near_origin_countries?.value) ? (f.near_origin_countries!.value as string[]) : [];
  const decl = (await tx.query(`SELECT status, submitted_at, released_at FROM customs_declaration WHERE job_id = $1`, [jobId])).rows[0] as { status: string; submitted_at: Date | null; released_at: Date | null } | undefined;
  const hdr = (await tx.query(`SELECT manifest_no FROM declaration_header WHERE job_id = $1`, [jobId])).rows[0] as { manifest_no: string | null } | undefined;
  const chain = (await tx.query(`SELECT * FROM release_chain WHERE job_id = $1`, [jobId])).rows[0] as Record<string, Date | null> | undefined;
  const docs = job.shipment_id ? new Set((await tx.query(`SELECT DISTINCT doc_type FROM document WHERE shipment_id = $1 AND merged_into_document_id IS NULL`, [job.shipment_id])).rows.map((r) => r.doc_type as string)) : new Set<string>();
  const ret = (await tx.query(`SELECT 1 FROM container_return WHERE job_id = $1`, [jobId])).rows[0];
  const inv = (await tx.query(`SELECT 1 FROM customer_invoice WHERE job_id = $1 AND status IN ('issued', 'paid')`, [jobId]).catch(() => ({ rows: [] }))).rows[0];
  const missing = await missingDisbursements(tx, jobId);
  const at = (h: number | null) => (eta && h != null ? new Date(eta.getTime() - h * H) : null);
  const mk = (key: string, label: string, due: Date | null, done: boolean, note: string | null = null): TimelineStep => ({ key, label, due: due?.toISOString() ?? null, note, state: done ? 'done' : !due ? 'open' : due < now ? 'late' : due.getTime() - now.getTime() > 7 * 86_400_000 ? 'later' : 'open' });
  const manifestAt = eta ? new Date(eta.getTime() - (nearOrigins.includes(job.origin_country?.trim() ?? '') ? near : far ?? near ?? 0)! * H) : null;
  const warnings: string[] = [];
  const declDue = at(declHours);
  if (declDue && manifestAt && declDue < manifestAt && (near != null || far != null)) warnings.push(`The declaration is due ${declHours} hours before arrival, but from this origin the manifest only exists ${Math.round((eta!.getTime() - manifestAt.getTime()) / H)} hours before arrival: the deadline cannot be met. File as early as the manifest allows.`);
  const steps: TimelineStep[] = [
    mk('pre_alert', 'Pre-alert received', null, docs.size > 0),
    mk('pack', 'Document pack complete', at(packDays == null ? null : packDays * 24), ['commercial_invoice', 'packing_list'].every((d) => docs.has(d)) && (docs.has('final_bill_of_lading') || docs.has('draft_bill_of_lading') || docs.has('air_waybill') || docs.has('sea_waybill'))),
    mk('manifest', 'Manifest confirmed', manifestAt, !!hdr?.manifest_no?.trim(), manifestAt ? null : 'The profile has no manifest timing.'),
    mk('declaration', 'Declaration submitted', declDue, !!decl && !['draft', 'ready'].includes(decl.status), declDue ? null : 'The profile has no declaration deadline.'),
    // The clearance arrival is at the CUSTOMS ENTRY POINT; when the sea discharge port is another place, it is named too.
    mk('arrival', 'Arrival', eta, !!eta && eta <= now, arrivalNote(job)),
    mk('released', 'Released', null, decl?.status === 'released'),
    mk('delivery_order', 'Delivery order accepted', null, !!chain?.delivery_order_at),
    mk('port_invoices', 'Port and terminal invoices paid', null, !!chain?.port_invoices_paid_at),
    mk('gate_out', 'Gate-out', null, !!chain?.gate_out_at),
    mk('costs', 'Costs complete', null, missing.length === 0 && !!(await tx.query(`SELECT 1 FROM expected_disbursement LIMIT 1`)).rows[0], missing.length ? `Receipts missing: ${missing.join(', ')}` : null),
    mk('invoiced', 'Invoiced', null, !!inv),
    mk('empty_returned', 'Empty container returned', null, !!ret),
  ];
  return { eta: eta?.toISOString() ?? null, steps, warnings };
}

/** Before a truck is booked: the cargo must be released, the delivery order accepted and the port and terminal invoices paid. Said as problems, not enforced here. */
export async function truckReadiness(tx: Tx, jobId: string): Promise<string[]> {
  const decl = (await tx.query(`SELECT status FROM customs_declaration WHERE job_id = $1`, [jobId])).rows[0] as { status: string } | undefined;
  const chain = (await tx.query(`SELECT delivery_order_at, port_invoices_paid_at FROM release_chain WHERE job_id = $1`, [jobId])).rows[0] as { delivery_order_at: Date | null; port_invoices_paid_at: Date | null } | undefined;
  const out: string[] = [];
  if (decl && decl.status !== 'released') out.push('Customs has not released the cargo.');
  if (!chain?.delivery_order_at) out.push('The delivery order is not recorded as accepted.');
  if (!chain?.port_invoices_paid_at) out.push('The port and terminal invoices are not recorded as paid.');
  return out;
}

const CHAIN_COLS = { delivery_order: 'delivery_order_at', port_invoices: 'port_invoices_paid_at', truck_appointment: 'truck_appointment_at', gate_out: 'gate_out_at', pod: 'pod_at' } as const;
export type ChainStep = keyof typeof CHAIN_COLS;
export async function recordChainStep(tx: Tx, actor: Actor, jobId: string, step: string, at: string | null): Promise<void> {
  jobRow(await lockJob(tx, actor, jobId));
  const col = (CHAIN_COLS as Record<string, string>)[step];
  if (!col) throw new WorkflowError('invalid', 'Choose the delivery order, the port invoices, the truck appointment, the gate-out or the proof of delivery.');
  const when = at ? new Date(at) : new Date();
  if (Number.isNaN(when.getTime())) throw new WorkflowError('invalid', 'Give the time as a date.');
  if (step === 'truck_appointment') { const bad = await truckReadiness(tx, jobId); if (bad.length) await addEvent(tx, jobId, { department: null, kind: 'chain.warning', actor: actor.label, summary: `A truck appointment was recorded while: ${bad.join(' ')}` }); }
  await tx.query(`INSERT INTO release_chain (tenant_id, job_id, ${col}, updated_by) VALUES (app_current_tenant(), $1, $2, $3) ON CONFLICT (tenant_id, job_id) DO UPDATE SET ${col} = EXCLUDED.${col}, updated_by = EXCLUDED.updated_by, updated_at = now()`, [jobId, when, actor.label]);
  await audit(tx, { actor: actor.label, action: 'chain.step', entity: 'job', entityId: jobId, data: { step, at: when.toISOString() } });
  await addEvent(tx, jobId, { department: null, kind: 'note', actor: actor.label, summary: `${step.replace(/_/g, ' ')} recorded for ${when.toISOString().slice(0, 16).replace('T', ' ')} UTC` });
}
export async function chainOf(tx: Tx, jobId: string) {
  const r = (await tx.query(`SELECT delivery_order_at, port_invoices_paid_at, truck_appointment_at, gate_out_at, pod_at FROM release_chain WHERE job_id = $1`, [jobId])).rows[0] ?? {};
  const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : null);
  return { delivery_order: iso(r.delivery_order_at), port_invoices: iso(r.port_invoices_paid_at), truck_appointment: iso(r.truck_appointment_at), gate_out: iso(r.gate_out_at), pod: iso(r.pod_at), truck_problems: await truckReadiness(tx, jobId) };
}

/** The manifest step: from three days before arrival a task every day until the manifest number is found; at one day before, the job's owner and the Owners and Managers are told. */
export async function manifestTick(tx: Tx, jobId: string, now = new Date()): Promise<string[]> {
  const did: string[] = [];
  const job = (await tx.query(`SELECT reference, status, assignee_user_id, handed_to_user_id, direction FROM job WHERE id = $1`, [jobId])).rows[0];
  if (!job || job.status !== 'open' || job.direction === 'export') return did;
  const eta = await etaOf(tx, jobId);
  if (!eta) return did;
  const have = (await tx.query(`SELECT manifest_no FROM declaration_header WHERE job_id = $1`, [jobId])).rows[0]?.manifest_no as string | null | undefined;
  const decl = (await tx.query(`SELECT status FROM customs_declaration WHERE job_id = $1`, [jobId])).rows[0] as { status: string } | undefined;
  if (have?.trim() || (decl && !['draft', 'ready'].includes(decl.status))) return did;
  // the windows are the clearance country's own (its profile); a country whose profile has none has no manifest task
  const rules = await rulesForJob(tx, jobId);
  const num = (k: string): number | null => { const v = rules.status === 'ok' ? rules.profile.fields[k]?.value : null; return typeof v === 'number' ? v : null; };
  const startsAt = num('manifest_task_starts_hours_before_arrival'), escalateAt = num('manifest_escalation_hours_before_arrival');
  if (startsAt == null) return did;
  const left = (eta.getTime() - now.getTime()) / H;
  if (left > startsAt || left < -STOP_AFTER_ARRIVAL_HOURS) return did;
  const people = await escalationPeople(tx, { assignee_user_id: job.assignee_user_id ?? null, handed_to_user_id: job.handed_to_user_id ?? null });
  const day = now.toISOString().slice(0, 10);
  if (await raiseTask(tx, people, `${job.reference}: find the manifest number (${day})`, 'Ask the shipping line or the terminal operator for the manifest number, the date and the operator. The bill number is the carrier prefix and the B/L number.', `/jobs/${jobId}`, 'service:manifest')) did.push('manifest task');
  if (escalateAt != null && left <= escalateAt && await raiseTask(tx, people, `${job.reference}: the manifest is still missing ${escalateAt} hours before arrival`, 'The declaration cannot be filed without it. Chase the line and the terminal now.', `/jobs/${jobId}`, 'service:manifest')) did.push('manifest escalated');
  return did;
}
