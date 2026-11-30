import { pendingRecharges } from './charges.ts';
import type { Tx } from '@marsa/db';
import { getDeclaration } from './declaration.ts';
import { jobFileMismatches, mismatchLines } from './file-match.ts';
import type { FileSignalsLike } from './ops.ts';
import { stageIndex } from './stages.ts';
import type { JobRow } from './jobs.ts';
import { loadPortIndex } from './sales/ports.ts';

/**
 * "Done: move to ..." is a person saying their part of the job is finished. Nothing used to stop that with the work unfinished: documents missing, no tariff code, no truck booked.
 * This lists what is still open for the step being left; the screen shows it and asks for a second, deliberate press ("Move on anyway"), and the move is written on the job's history with
 * what was open. It is not a lock: a person may know better than the file (the customer will send the last document by hand).
 */
const ORDER = ['planning', 'haulier_requested', 'compared', 'booked', 'appointment', 'in_delivery', 'delivered', 'returned'];
const atLeast = (status: string, needed: string) => ORDER.indexOf(status) >= ORDER.indexOf(needed);

export async function gapsBeforeMoving(tx: Tx, job: JobRow, toStage: string, s: FileSignalsLike | null, now = new Date()): Promise<string[]> {
  const from = stageIndex(job.current_department, job.stage), to = stageIndex(job.current_department, toStage);
  if (from < 0 || to <= from) return []; // back, or the same step: nothing is being claimed as finished
  const gaps: string[] = [];
  switch (job.current_department) {
    case 'documentation': {
      if (job.stage !== 'file_opened') break;
      if (!s) { gaps.push('The shipment file is not open yet.'); break; }
      if (!s.requiredKnown) gaps.push('No document requirements are set for this lane: nothing says which documents are needed.');
      if (s.missing.length) gaps.push(`Not received: ${s.missing.join(', ')}.`);
      if (s.toReview) gaps.push(`${s.toReview} document${s.toReview === 1 ? ' is' : 's are'} still to be reviewed.`);
      if (s.problems.length) gaps.push(`${s.problems.length} open problem${s.problems.length === 1 ? '' : 's'} on the documents.`);
      for (const l of mismatchLines(jobFileMismatches(job, s, await loadPortIndex(tx)))) gaps.push(`The documents do not match the job. ${l}.`);
      break;
    }
    case 'operations': {
      const ms = async (kind: string) => !!job.shipment_id && !!(await tx.query(`SELECT 1 FROM shipment_milestone WHERE shipment_id = $1 AND kind = $2 LIMIT 1`, [job.shipment_id, kind])).rows[0];
      if (job.stage === 'awaiting_departure' && !(await ms('departed')) && !(s?.etd && new Date(s.etd) <= now)) gaps.push('No departure is recorded: there is no "Departed" milestone and the documents give no sailing date that has passed.');
      if (job.stage === 'in_transit' && !(await ms('arrived')) && !(await ms('discharged'))) gaps.push('The vessel is not recorded as arrived.');
      break;
    }
    case 'customs': {
      const d = await getDeclaration(tx, job.id);
      if (job.stage === 'declaration_prep') {
        if (!d) gaps.push('The declaration worksheet is not prepared yet.');
        else {
          for (const m of d.missing) gaps.push(`Not ready to file: ${m}.`);
          if (d.status === 'draft' || d.status === 'ready') gaps.push('The declaration is not recorded as filed (no declaration number).');
        }
      }
      if (job.stage === 'inspection' && d && !['duty_paid', 'released'].includes(d.status)) gaps.push('The duty is not recorded as paid.');
      if (job.stage === 'duty_paid' && d && d.status !== 'released') gaps.push('The release by customs is not recorded.');
      break;
    }
    case 'transport': {
      const o = (await tx.query(`SELECT status FROM transport_order WHERE job_id = $1`, [job.id])).rows[0] as { status: string } | undefined;
      if (!o) break;
      const need: Record<string, [string, string]> = {
        port_appointment: ['booked', 'No truck is booked yet.'], in_delivery: ['in_delivery', 'The truck leaving the port is not recorded.'],
        delivered: ['delivered', 'The delivery is not recorded.'], empty_return: ['returned', 'The empty container is not recorded as returned.'],
      };
      const n = need[toStage];
      if (n && !atLeast(o.status, n[0])) gaps.push(n[1]);
      break;
    }
    case 'accounts': {
      const inv = (await tx.query(`SELECT status FROM customer_invoice WHERE job_id = $1 AND status <> 'void' ORDER BY created_at DESC LIMIT 1`, [job.id])).rows[0] as { status: string } | undefined;
      if (toStage === 'invoiced' && !(inv && ['issued', 'paid'].includes(inv.status))) gaps.push('No invoice has been issued to the customer.');
      if (toStage === 'invoiced' && (await pendingRecharges(tx, job.id))) gaps.push('A diversion surcharge is waiting for approval: approve recharging it to the customer, or decline it.');
      if (toStage === 'paid' && inv?.status !== 'paid') gaps.push('The customer\'s invoice is not recorded as paid.');
      if (toStage === 'paid') {
        const open = (await tx.query(`SELECT count(*)::int AS n FROM job_charge WHERE job_id = $1 AND direction = 'payable' AND settled_at IS NULL`, [job.id])).rows[0]?.n ?? 0;
        if (open) gaps.push(`${open} supplier charge${open === 1 ? ' is' : 's are'} not recorded as paid.`);
      }
      break;
    }
    default: break;
  }
  return gaps;
}
