import type { Department } from '@marsa/access';
import type { Tx } from '@marsa/db';
import { audit, isTariffCode } from '@marsa/kernel';
import { tariffCodeLength } from './customs-country.ts';
import { addEvent, jobRow, lockJob, WorkflowError, type Actor, type JobRow } from './jobs.ts';
import { round2 } from './sales/text.ts';

/**
 * The HS code and duty of a job. Customs owns it: the code Customs sets is "confirmed". Sales may enter a provisional code early,
 * while it quotes, so a duty estimate exists before the cargo moves; Operations may flag a missing or doubtful cargo description for
 * Customs; Accounts reads the duty for billing. The tariff lookup (module-requirements) states what the tariff says; the estimate
 * here is value x printed duty rate, before any exemption, and says so.
 */

export const normaliseHs = (s: string): string => s.replace(/[\s.-]/g, '');

export interface DutyEstimate { percent: number; amount: number; currency: string; note: string }

export function dutyEstimate(a: { dutyPercent: number | null; cargoValue: number | null; currency: string | null; prohibited?: boolean }): DutyEstimate | null {
  if (a.prohibited || a.dutyPercent == null || !a.cargoValue || !a.currency) return null;
  return { percent: a.dutyPercent, amount: round2(a.cargoValue * a.dutyPercent / 100), currency: a.currency.trim(), note: 'Estimate: cargo value x the duty rate printed in the tariff, before any exemption or other charge. Customs decides the final amount.' };
}

/**
 * Sets the HS code. In Sales it is provisional (and cannot overwrite what Customs confirmed); in Customs it is confirmed and
 * clears Operations' flag. Elsewhere nobody sets it: Operations flags, Accounts reads. `lookup` is a one-line summary of the tariff
 * line for the timeline (the caller did the lookup).
 */
export async function setHsCode(
  tx: Tx, actor: Actor, jobId: string, a: { code: string; cargoValue?: number | null; cargoCurrency?: string | null }, lookup: string | null,
): Promise<JobRow> {
  const code = normaliseHs(a.code);
  const len = await tariffCodeLength(tx, jobId);
  if (!isTariffCode(code, len)) throw new WorkflowError('invalid', 'Enter the tariff code with the number of digits this country uses (spaces and dots are fine).');
  if (a.cargoValue != null && !(a.cargoValue > 0)) throw new WorkflowError('invalid', 'The cargo value must be more than zero.');
  if (a.cargoCurrency && !/^[A-Za-z]{3}$/.test(a.cargoCurrency)) throw new WorkflowError('invalid', 'The currency is a 3-letter code such as USD.');
  const job = jobRow(await lockJob(tx, actor, jobId));
  const dept = job.current_department;
  if (dept !== 'sales' && dept !== 'customs') throw new WorkflowError('invalid', dept === 'operations' || dept === 'documentation' ? 'Documentation and Operations flag a doubtful description; Customs sets the code.' : 'The HS code is set by Customs (Sales may enter a provisional one).');
  if (job.status !== 'open') throw new WorkflowError('conflict', 'This job is closed.');
  if (dept === 'sales' && job.hs_status === 'confirmed') throw new WorkflowError('conflict', 'Customs has already confirmed this code.');
  const status = dept === 'customs' ? 'confirmed' : 'provisional';
  const row = jobRow((await tx.query(
    `UPDATE job SET hs_code = $2, hs_status = $3, hs_set_by = $4, hs_flag = CASE WHEN $3 = 'confirmed' THEN NULL ELSE hs_flag END,
       cargo_value = coalesce($5, cargo_value), cargo_currency = coalesce($6, cargo_currency), updated_at = now() WHERE id = $1 RETURNING *`,
    [jobId, code, status, dept as Department, a.cargoValue ?? null, a.cargoCurrency?.toUpperCase() ?? null])).rows[0] as JobRow);
  await addEvent(tx, jobId, { department: dept, kind: 'hs.set', actor: actor.label, summary: `HS code ${code} ${status === 'confirmed' ? 'confirmed by Customs' : 'entered as provisional'}${lookup ? `: ${lookup}` : ''}.`, data: { code, status } });
  await audit(tx, { actor: actor.label, action: 'job.hs_code_set', entity: 'job', entityId: jobId, data: { code, status } });
  return row;
}

/** Documentation or Operations tells Customs the cargo description is missing or doubtful. Everyone who can see the job sees the flag. */
export async function flagHs(tx: Tx, actor: Actor, jobId: string, note: string): Promise<JobRow> {
  const text = note.trim();
  if (!text) throw new WorkflowError('invalid', 'Say what is missing or doubtful.');
  const job = jobRow(await lockJob(tx, actor, jobId));
  if (job.current_department !== 'operations' && job.current_department !== 'documentation') throw new WorkflowError('invalid', 'Only Documentation and Operations flag the cargo description, while they have the job.');
  const row = jobRow((await tx.query(`UPDATE job SET hs_flag = $2, updated_at = now() WHERE id = $1 RETURNING *`, [jobId, text.slice(0, 500)])).rows[0] as JobRow);
  await addEvent(tx, jobId, { department: null, kind: 'hs.flagged', actor: actor.label, summary: `Flagged for Customs: ${text.slice(0, 200)}` });
  await audit(tx, { actor: actor.label, action: 'job.hs_flagged', entity: 'job', entityId: jobId, data: { note: text.slice(0, 200) } });
  return row;
}

/** One sentence for the customer quotation when an HS code and a cargo value are known. For information only. */
export function dutyNote(e: DutyEstimate | null, code: string | null, status: string | null): string | null {
  if (!e || !code) return null;
  return `For your information, customs duty on this cargo is estimated at ${e.percent}% (about ${e.currency} ${e.amount.toLocaleString('en-US')}) under tariff code ${code}${status === 'provisional' ? ', which is provisional until customs confirms it' : ''}. It is payable to customs and is not part of our charge.`;
}
