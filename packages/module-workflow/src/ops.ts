import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { addEvent, dischargePortOf, handOff, jobRow, lockJob, setStage, type Actor, type JobRow } from './jobs.ts';
import { companyName } from './sales/sourcing.ts';
import { loadPortIndex } from './sales/ports.ts';
import { jobFileMismatches, mismatchLines } from './file-match.ts';
import { countryName, dateOnly } from './sales/text.ts';

/**
 * The Documentation and Operations automation: the shipment file watches itself. When a job reaches Documentation its shipment file opens;
 * from then on, on a timer (and on demand), each job in Documentation or Operations is looked at once and:
 *   - missing required documents  -> a request to the customer is DRAFTED (and again every 2 days, up to 3 times);
 *   - everything in and consistent -> "Documents in order", and the job passes to Operations by itself ("Awaiting departure");
 *   - the vessel has sailed        -> "In transit";
 *   - arrival within 3 days        -> an arrival notice is DRAFTED.
 * Document checking itself (reading, cross-checking, raising problems) is the existing consistency engine; this only reads its result
 * (FileSignals). Nothing here sends: a person sends each draft. Safe to run any number of times.
 */

/** The facts about the shipment file this needs (packages/module-consistency fileSignals gives exactly this). */
export interface FileSignalsLike {
  requiredKnown: boolean; received: number; total: number; missing: string[]; toReview: number;
  problems: Array<{ id: string; title: string; severity: 'blocking' | 'warning' | 'info'; ownerRole: string; dueAt: string | null }>;
  blocking: number; etd: string | null; eta: string | null; documents: Array<{ label: string; state: string }>;
  facts?: Record<string, string | null>; containers?: string[]; lastFreeDay?: string | null;
}

export const OPS_AUTOMATION: Actor = { label: 'service:operations-automation', userId: null, role: 'staff', functions: ['documentation', 'operations'] };
export const CHASE_AFTER_DAYS = 2;
export const MAX_CHASES = 3;
export const ARRIVAL_NOTICE_DAYS = 3;

const place = (c: string | null, p: string | null) => [p, c].filter(Boolean).join(', ');
const fmtDay = (d: string | Date) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const ORDINAL = ['', 'first', 'second', 'third'];

export function documentRequestMessage(job: JobRow, company: string, missing: string[], round: number): { subject: string; body: string } {
  const route = `${place(job.origin_country, job.origin_port)} → ${place(job.destination_country, job.destination_port)}`;
  return {
    subject: `[${job.reference}] Documents needed: ${missing.slice(0, 2).join(', ')}${missing.length > 2 ? ` and ${missing.length - 2} more` : ''}`,
    body: [
      `Dear ${job.customer_name ?? 'Sir/Madam'},`, '',
      `Your shipment ${job.reference} (${route}) is booked. To keep it moving we still need these documents from the shipper or supplier:`, '',
      ...missing.map((m) => `  - ${m}`), '',
      round > 1 ? `This is our ${ORDINAL[round] ?? `${round}th`} request. Without them the shipment may be held at the port and charges can start.` : 'Without them the shipment may be held at the port and charges can start.',
      `Please reply to this email with the documents attached, keeping ${job.reference} in the subject line. If someone else sends them, tell us who and we will ask them directly.`, '',
      'Best regards,', company,
    ].join('\n'),
  };
}

export function arrivalNoticeMessage(job: JobRow, company: string, eta: string | null): { subject: string; body: string } {
  const named = (c: string | null, p: string | null) => [p, countryName(c)].filter(Boolean).join(', ');
  const route = `${named(job.origin_country, job.origin_port)} → ${named(job.destination_country, job.destination_port)}`;
  // The notice is about the SEA arrival: the discharge port. When the cargo goes on from there, the final destination (what the customer sees in the route) is named too.
  const dis = dischargePortOf(job);
  const goesOn = !!dis && !!job.destination_port && dis.trim().toLowerCase() !== job.destination_port.trim().toLowerCase();
  const arrivesAt = goesOn ? dis! : named(job.destination_country, job.destination_port);
  return {
    subject: `[${job.reference}] Arrival notice: ${arrivesAt}`,
    body: [
      `Dear ${job.customer_name ?? 'Sir/Madam'},`, '',
      `Your shipment ${job.reference} (${route}) is due to arrive at ${arrivesAt}${eta ? ` on ${fmtDay(eta)}` : ' shortly'}${goesOn ? `, and goes on from there to ${named(job.destination_country, job.destination_port)}` : ''}.`, '',
      `Cargo: ${job.commodity ?? 'General cargo'}`,
      'Before it arrives, please confirm who will receive the cargo and whether you want us to arrange customs clearance and delivery. Port storage charges start after the free time, so a quick answer saves you money.', '',
      'Best regards,', company,
    ].join('\n'),
  };
}

/** An event, unless the latest of this kind already says the same thing (a tick that runs every minute must not repeat itself). */
async function noteOnce(tx: Tx, jobId: string, kind: string, summary: string): Promise<boolean> {
  const last = (await tx.query(`SELECT summary FROM job_event WHERE job_id = $1 AND kind = $2 ORDER BY created_at DESC LIMIT 1`, [jobId, kind])).rows[0];
  if (last?.summary === summary) return false;
  await addEvent(tx, jobId, { department: 'documentation', kind, actor: OPS_AUTOMATION.label, summary });
  return true;
}

const complete = (s: FileSignalsLike) => s.requiredKnown && s.missing.length === 0 && s.toReview === 0 && s.blocking === 0;

async function chaseIfDue(tx: Tx, job: JobRow, s: FileSignalsLike, now: Date): Promise<string | null> {
  if (!s.requiredKnown || !s.missing.length) return null;
  // A job with a document checklist is chased by the follow-up engine (working days, promises, cut-offs); the older calendar-day reminder steps aside.
  if ((await tx.query(`SELECT 1 FROM job_document_item WHERE job_id = $1 AND status <> 'not_needed' LIMIT 1`, [job.id])).rows[0]) return null;
  const open = (await tx.query(`SELECT 1 FROM job_message WHERE job_id = $1 AND kind = 'document_request' AND status IN ('draft', 'sending')`, [job.id])).rows[0];
  if (open) return null;
  const sent = (await tx.query(`SELECT sent_at, replied_at FROM job_message WHERE job_id = $1 AND kind = 'document_request' AND status = 'sent' ORDER BY sent_at DESC`, [job.id])).rows;
  if (sent.length >= MAX_CHASES) {
    await noteOnce(tx, job.id, 'ops.chase_limit', `Asked ${MAX_CHASES} times and still missing: ${s.missing.join(', ')}. Please call the customer.`);
    return null;
  }
  if (sent.length) {
    const ref = new Date(sent[0].replied_at ?? sent[0].sent_at);
    if (now.getTime() < ref.getTime() + CHASE_AFTER_DAYS * 86_400_000) return null;
  }
  const m = documentRequestMessage(job, await companyName(tx), s.missing, sent.length + 1);
  const r = await tx.query(
    `INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, subject, body, created_by) VALUES (app_current_tenant(), $1, 'document_request', $2, $3, $4, $5)
     ON CONFLICT DO NOTHING`, [job.id, job.customer_email ? [job.customer_email] : [], m.subject, m.body, OPS_AUTOMATION.label]);
  if (!r.rowCount) return null;
  await addEvent(tx, job.id, {
    department: 'documentation', kind: 'ops.chase_drafted', actor: OPS_AUTOMATION.label,
    summary: `Still missing: ${s.missing.join(', ')}. A ${sent.length ? `${ORDINAL[sent.length + 1] ?? 'further'} reminder` : 'request'} to the customer is drafted${job.customer_email ? '' : ' (no customer email on the job: add one)'}. Review it and send it.`,
    data: { round: sent.length + 1, missing: s.missing },
  });
  return `drafted request ${sent.length + 1}`;
}

/** One look at one job. Returns what it did, for the log. */
export async function operationsTick(tx: Tx, jobId: string, s: FileSignalsLike, now = new Date()): Promise<string[]> {
  const did: string[] = [];
  const job = await lockJob(tx, OPS_AUTOMATION, jobId).then(jobRow).catch(() => null);
  if (!job || job.status !== 'open' || (job.details as Record<string, unknown> | null)?.paused || (job.current_department !== 'documentation' && job.current_department !== 'operations')) return did;

  if (job.current_department === 'documentation') {
    const c = await chaseIfDue(tx, job, s, now);
    if (c) did.push(c);
    // Documents for another consignment are not "in order": nothing moves by itself until a person has looked (they can still press Done and say they know).
    const different = mismatchLines(jobFileMismatches(job, s, await loadPortIndex(tx)));
    if (complete(s) && !different.length) {
      if (job.stage === 'file_opened') {
        await setStage(tx, OPS_AUTOMATION, jobId, 'documents', 'every required document is in and consistent');
        did.push('documents in order');
      }
      // Documentation's part is done: Operations takes the job. Nothing here needs a person's decision.
      const moved = await handOff(tx, OPS_AUTOMATION, jobId, 'operations', 'Documents are in order');
      did.push('passed to operations');
      job.current_department = moved.job.current_department;
      job.stage = moved.job.stage;
    } else if (job.stage === 'file_opened') {
      const bits = [s.missing.length ? `missing: ${s.missing.join(', ')}` : null, s.toReview ? `${s.toReview} document${s.toReview === 1 ? '' : 's'} to review` : null, s.problems.length ? `${s.problems.length} open problem${s.problems.length === 1 ? '' : 's'}${s.blocking ? ` (${s.blocking} blocking)` : ''}` : null].filter(Boolean);
      if (complete(s) && different.length) bits.unshift(`the documents differ from the job (${different.join('; ')})`);
      if (!s.requiredKnown) bits.unshift('no document requirements are set for this lane: a person confirms the file');
      if (bits.length && await noteOnce(tx, jobId, 'ops.waiting', `Waiting on the file: ${bits.join('; ')}.`)) did.push('noted what the file waits on');
    }
  }
  if (job.current_department === 'operations' && job.stage === 'awaiting_departure' && s.etd && new Date(s.etd) <= now) {
    await setStage(tx, OPS_AUTOMATION, jobId, 'in_transit', `the vessel sailed on ${fmtDay(s.etd)}`);
    did.push('in transit');
    job.stage = 'in_transit';
  }
  if (job.current_department === 'operations' && job.stage === 'in_transit' && s.eta && new Date(s.eta).getTime() - now.getTime() <= ARRIVAL_NOTICE_DAYS * 86_400_000) {
    const exists = (await tx.query(`SELECT 1 FROM job_message WHERE job_id = $1 AND kind = 'arrival_notice' AND status <> 'cancelled'`, [jobId])).rows[0];
    if (!exists) {
      const m = arrivalNoticeMessage(job, await companyName(tx), s.eta);
      await tx.query(`INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, subject, body, created_by) VALUES (app_current_tenant(), $1, 'arrival_notice', $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
        [jobId, job.customer_email ? [job.customer_email] : [], m.subject, m.body, OPS_AUTOMATION.label]);
      await addEvent(tx, jobId, { department: 'operations', kind: 'ops.arrival_drafted', actor: OPS_AUTOMATION.label, summary: `The vessel arrives ${fmtDay(s.eta)}. The arrival notice to the customer is drafted. Review it and send it.` });
      did.push('drafted arrival notice');
    }
  }
  if (did.length) await audit(tx, { actor: OPS_AUTOMATION.label, action: 'operations.tick', entity: 'job', entityId: jobId, data: { did } });
  return did;
}

export interface FileView {
  level: 'full' | 'summary';
  shipment_id: string | null;
  signals: FileSignalsLike | null;
  /** Sales sees only this: is the customer relationship at risk because documents are late? */
  at_risk: boolean;
  risk_reasons: string[];
  chases: { sent: number; last_sent_at: Date | null; last_replied_at: Date | null; open_draft: boolean };
}

/** How the document follow-up is going, for a job. */
export async function followUp(tx: Tx, job: Pick<JobRow, 'id' | 'stage'>, s: FileSignalsLike | null, now = new Date()): Promise<Pick<FileView, 'at_risk' | 'risk_reasons' | 'chases'>> {
  const rows = (await tx.query(`SELECT status, sent_at, replied_at FROM job_message WHERE job_id = $1 AND kind = 'document_request' AND status <> 'cancelled' ORDER BY created_at`, [job.id])).rows;
  const sent = rows.filter((r) => r.status === 'sent');
  const last = sent.at(-1);
  const reasons: string[] = [];
  if (s?.missing.length && sent.length >= MAX_CHASES) reasons.push(`Asked ${sent.length} times and still missing ${s.missing.length} document${s.missing.length === 1 ? '' : 's'}`);
  else if (s?.missing.length && last && !last.replied_at && now.getTime() - new Date(last.sent_at).getTime() > 3 * 86_400_000) reasons.push('A request for documents has had no answer for 3 days');
  if (s?.blocking) reasons.push(`${s.blocking} blocking problem${s.blocking === 1 ? '' : 's'} open on the documents`);
  return {
    at_risk: reasons.length > 0, risk_reasons: reasons,
    chases: { sent: sent.length, last_sent_at: last?.sent_at ?? null, last_replied_at: last?.replied_at ?? null, open_draft: rows.some((r) => r.status === 'draft' || r.status === 'sending') },
  };
}

export const OPS_KINDS = ['document_request', 'arrival_notice', 'status_update'] as const;
export { dateOnly };

/**
 * A person (or a confirmed port event) recorded that the vessel DEPARTED: a job waiting at "Awaiting departure" is then in transit. Until now the move followed only the sailing date
 * printed on the documents, so a departure recorded by hand, or a date not yet printed, left the job where it was until someone pressed Done. A job anywhere else is left alone.
 */
export async function onVesselDeparted(tx: Tx, shipmentId: string, at: Date): Promise<boolean> {
  const row = (await tx.query(`SELECT id FROM job WHERE shipment_id = $1 AND status = 'open' AND current_department = 'operations' AND stage = 'awaiting_departure' ORDER BY created_at LIMIT 1`, [shipmentId])).rows[0];
  if (!row) return false;
  await setStage(tx, OPS_AUTOMATION, row.id, 'in_transit', `the vessel departed on ${fmtDay(at)} (recorded)`);
  return true;
}
