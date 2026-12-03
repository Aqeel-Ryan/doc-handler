import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { addCharge } from '../charges.ts';
import { addEvent, jobRow, WorkflowError, type Actor, type JobRow } from '../jobs.ts';
import { bookingPartner, LEVELS, type Level } from './late.ts';
import { AUTOMATION, companyName } from './sourcing.ts';
import { CURRENCIES, stripQuoted } from './quotes.ts';
import { parseAmount, round2 } from './text.ts';

/**
 * What operations does with a late-change request, once someone is on it. MARSA keeps the record and drafts the words; the judging, the carrier
 * and the B/L itself stay with people. Nothing here sends: both messages are drafts.
 *
 *   issuer          who issued the affected document: the carrier (master B/L) or us (a house B/L, as an NVOCC). If we hold a house B/L the
 *                   amendment is ours to make and the carrier is only told about the master.
 *   carrier state   not asked -> asked -> confirmed | refused. While it is "asked" the change is PENDING: the record is not the truth yet and the
 *                   delivery order follows the B/L, not the record. Confirmed or refused ends it.
 *   fee             what the carrier charges. Always a payable on the job; also a receivable (re-billed at cost) when the customer pays.
 *   fee notice      a draft to the customer: the fee and the risk (the vessel may be missed, a customs penalty), until they agree.
 */

/** Reasons, dearest first. Used only to put the costliest requests first in the queue: it does not decide what to do. */
const REASONS: Array<{ reason: string; rank: number; re: RegExp }> = [
  { reason: 'cargo description or HS code', rank: 1, re: /\b(hs[- ]?code|tariff|cargo description|description of (?:the )?goods|commodity|goods description)\b/i },
  { reason: 'port of discharge', rank: 2, re: /\b(port of discharge|discharge port|pod\b|destination port|re-?rout|divert|different port|final destination)\b/i },
  { reason: 'package count or marks', rank: 3, re: /\b(package count|number of (?:packages|cartons|pallets|pieces)|packages?|cartons?|pallets?|marks?(?: and numbers)?|shipping marks)\b/i },
  { reason: 'prepaid or collect', rank: 4, re: /\b(prepaid|collect|freight (?:terms|payable))\b/i },
  { reason: 'consignee or notify party', rank: 5, re: /\b(consignee|notify)\b/i },
];
export function reasonOf(text: string): { reason: string | null; rank: number } {
  const hit = REASONS.find((r) => r.re.test(text));
  return hit ? { reason: hit.reason, rank: hit.rank } : { reason: null, rank: 9 };
}

/** Who issued the B/L: us if a house B/L number is on the shipment file, otherwise the carrier. */
export async function issuerOf(tx: Tx, job: JobRow): Promise<'carrier' | 'nvocc'> {
  if (!job.shipment_id) return 'carrier';
  const r = await tx.query(
    `SELECT 1 FROM extracted_field f JOIN document_version v ON v.id = f.document_version_id JOIN document d ON d.id = v.document_id
     WHERE d.shipment_id = $1 AND f.superseded_at IS NULL AND f.path = 'refs.house_bl_no' AND f.value_raw IS NOT NULL LIMIT 1`, [job.shipment_id]);
  return r.rowCount ? 'nvocc' : 'carrier';
}

interface Req { id: string; job_id: string; status: string; kind: string; level: Level; issuer: string | null; carrier_state: string; fee_amount: string | null; fee_currency: string | null; fee_payer: string | null; request_text: string }

async function load(tx: Tx, actor: Actor, id: string): Promise<{ r: Req; job: JobRow }> {
  const r = (await tx.query(`SELECT * FROM late_request WHERE id = $1 FOR UPDATE`, [id])).rows[0] as Req | undefined;
  if (!r) throw new WorkflowError('not_found', 'Not found.');
  const job = jobRow((await tx.query(`SELECT * FROM job WHERE id = $1`, [r.job_id])).rows[0] as JobRow);
  const may = actor.role === 'owner' || actor.role === 'manager' || actor.functions.includes(job.current_department);
  if (!may) throw new WorkflowError('forbidden', 'This job is not in your department.');
  if (!['open', 'acknowledged'].includes(r.status)) throw new WorkflowError('conflict', 'This request is already closed.');
  return { r, job };
}

export interface Handling {
  issuer?: 'carrier' | 'nvocc';
  carrier_state?: 'asked' | 'confirmed' | 'refused';
  fee?: { amount: number; currency: string; payer: 'customer' | 'us' };
}

/** Records where the request stands. Idempotent: the same fee is one charge however many times it is saved. */
export async function updateLateHandling(tx: Tx, actor: Actor, id: string, h: Handling): Promise<void> {
  const { r, job } = await load(tx, actor, id);
  const issuer = h.issuer ?? (r.issuer as 'carrier' | 'nvocc' | null) ?? (await issuerOf(tx, job));
  const state = h.carrier_state ?? r.carrier_state;
  if (h.fee && (!(h.fee.amount > 0) || !/^[A-Za-z]{3}$/.test(h.fee.currency))) throw new WorkflowError('invalid', 'The fee is an amount above zero and a 3-letter currency such as USD.');
  const fee = h.fee ?? (r.fee_amount ? { amount: Number(r.fee_amount), currency: (r.fee_currency ?? '').trim(), payer: r.fee_payer as 'customer' | 'us' } : null);
  await tx.query(
    `UPDATE late_request SET issuer = $2, carrier_state = $3, fee_amount = $4, fee_currency = $5, fee_payer = $6,
       acknowledged_by = coalesce(acknowledged_by, $7), acknowledged_at = coalesce(acknowledged_at, now()), status = 'acknowledged' WHERE id = $1`,
    [id, issuer, state, fee ? round2(fee.amount) : null, fee ? fee.currency.toUpperCase() : null, fee?.payer ?? null, actor.label]);
  if (h.fee) {
    const carrier = await bookingPartner(tx, job);
    const base = { kind: 'other' as const, dept: 'operations' as const, by: actor.label, currency: h.fee.currency, amount: h.fee.amount };
    await addCharge(tx, job.id, { ...base, direction: 'payable', description: `Late amendment fee (${LEVELS[r.level].label.toLowerCase()})`, counterparty: carrier?.name ?? null, sourceRef: `late_fee_cost:${id}` });
    if (h.fee.payer === 'customer') await addCharge(tx, job.id, { ...base, direction: 'receivable', description: 'Amendment fee charged by the carrier, at cost', sourceRef: `late_fee_bill:${id}` });
  }
  // PENDING: asked and not answered. The record is not the truth until the carrier says so; the delivery order follows the B/L.
  if (state === 'asked') {
    await tx.query(`UPDATE job SET details = details || $2::jsonb, updated_at = now() WHERE id = $1`, [job.id, JSON.stringify({ pending_confirmation: { request_id: id, since: new Date().toISOString() } })]);
  } else if (state === 'confirmed' || state === 'refused') {
    await tx.query(`UPDATE job SET details = details - 'pending_confirmation', updated_at = now() WHERE id = $1`, [job.id]);
  }
  if (state !== r.carrier_state || h.fee || issuer !== r.issuer) {
    await addEvent(tx, job.id, {
      department: job.current_department, kind: 'late_change.handling', actor: actor.label,
      summary: `Late change: ${issuer === 'nvocc' ? 'we issued the B/L (house B/L): the amendment is ours, the carrier is told about the master' : 'the carrier issued the B/L: the amendment is theirs'}; carrier ${state.replace('_', ' ')}${state === 'asked' ? ' (the change is PENDING: the delivery order follows the B/L, not our record, until they confirm)' : ''}${h.fee ? `; fee ${h.fee.amount} ${h.fee.currency.toUpperCase()} recorded on the job (${h.fee.payer === 'customer' ? 'customer pays' : 'we absorb it'})` : ''}.`,
    });
  }
  await audit(tx, { actor: actor.label, action: 'late_change.handling', entity: 'job', entityId: job.id, data: { request_id: id, issuer, state, fee: !!h.fee } });
  // The tag for the queue order, from the customer's own words.
  const tag = reasonOf(r.request_text);
  await tx.query(`UPDATE late_request SET reason = $2, reason_rank = $3 WHERE id = $1`, [id, tag.reason, tag.rank]);
}

/** A draft to the customer about the fee and the risk. Needs a fee on the request; one draft per request, never sent by itself. */
export async function draftFeeNotice(tx: Tx, actor: Actor, id: string): Promise<{ messageId: string | null; existed: boolean }> {
  const { r, job } = await load(tx, actor, id);
  if (!r.fee_amount) throw new WorkflowError('invalid', 'Record the fee first.');
  const dup = (await tx.query(`SELECT id FROM job_message WHERE job_id = $1 AND kind = 'late_fee_notice' AND subject LIKE $2 AND status IN ('draft', 'sending', 'sent')`, [job.id, `%[${id.slice(0, 8)}]`])).rows[0];
  if (dup) return { messageId: dup.id, existed: true };
  const company = await companyName(tx);
  const amount = `${Number(r.fee_amount).toLocaleString('en-US', { minimumFractionDigits: 2 })} ${(r.fee_currency ?? '').trim()}`;
  const risk: Record<Level, string> = {
    before_si: 'The shipping-instruction cut-off has not passed, so we do not expect a problem.',
    after_cutoff: 'A cut-off for this booking has passed, so the change may cause the cargo to miss the vessel.',
    bl_issued: 'The bill of lading has already been issued, so it has to be amended and the manifest corrected.',
    declaration_filed: 'The bill of lading is issued and the customs declaration is filed, so both have to be amended, and customs may charge a penalty.',
    unknown: 'We are confirming with the carrier how far the booking has gone; the change may cause a fee, a missed vessel or a customs penalty.',
  };
  const body = `Dear customer,\n\nRe ${job.reference}. You asked us to change this shipment after it left our booking stage. ${risk[r.level]}\n\nThe carrier charges ${amount} for the change.${r.fee_payer === 'customer' ? ' This will be invoiced to you at cost.' : ' We will bear this fee.'}${r.fee_payer === 'customer' ? '\n\nPlease reply to confirm that you accept this charge and the risk above. We will not start the amendment until you do.' : ''}\n\nBest regards,\n${company}`;
  const ins = await tx.query(
    `INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, subject, body, created_by) VALUES (app_current_tenant(), $1, 'late_fee_notice', $2, $3, $4, $5) RETURNING id`,
    [job.id, job.customer_email ? [job.customer_email] : [], `[${job.reference}] Amendment fee and risk [${id.slice(0, 8)}]`, body, AUTOMATION.label]);
  await addEvent(tx, job.id, { department: job.current_department, kind: 'late_change.fee_notice', actor: actor.label, summary: `A notice to the customer about the ${amount} fee and the risk is drafted. Review it and send it.` });
  return { messageId: ins.rows[0].id as string, existed: false };
}

// ── the carrier's answer ──

export interface CarrierReading {
  verdict: 'accepted' | 'refused' | 'unclear';
  fee: { amount: number; currency: string } | null;
  vessel: 'ok' | 'at_risk' | null;
  /** What the carrier asks for before they will do it: a letter of indemnity, the original B/Ls back, the shipper's written confirmation. */
  needs?: string[];
  excerpt: string; from: string | null; at: string;
}

const REFUSED = /\b(cannot|can ?not|can'?t|unable to|not possible|no longer possible|too late|reject(?:ed)?|declin(?:e|ed)|not (?:be )?accept(?:ed|able)?)\b/i; // "we regret…" alone is not a no: it usually introduces a condition
const ACCEPTED = /\b(confirm(?:ed)?|accept(?:ed)?|approved|well noted|ok(?:ay)?\b|can (?:be )?(?:amend(?:ed)?|accept(?:ed)?|done|arrange[d]?)|will (?:amend|revise|update|correct|arrange)|(?:has|have) been (?:amended|revised|updated|corrected)|amended as|revised (?:b\/?l|draft))/i;
const AT_RISK = /\b(miss(?:ed)? the vessel|will miss|roll(?:ed|ing)? (?:over|to)|next (?:vessel|sailing|voyage)|cannot make|will not make|won'?t make|shut ?out)\b/i;
const VESSEL_OK = /\b(still make|can make|will make|in time for|no impact on|same vessel|as scheduled)\b/i;

/** What the carrier's reply says about the change: only what is plainly there. Both "yes" and "no" words (or neither) is "unclear": a person reads it. */
export function readCarrierReply(body: string): Omit<CarrierReading, 'from' | 'at'> {
  const text = stripQuoted(body).replace(/[ \t]+/g, ' ');
  const [no, yes] = [REFUSED.test(text), ACCEPTED.test(text)];
  const verdict = no && !yes ? 'refused' : yes && !no ? 'accepted' : 'unclear';
  // The fee: an amount on a line that speaks of a fee or charge ("amendment fee USD 75", "charge of 50 USD applies").
  const cur = `(${CURRENCIES.join('|')}|US\\$|\\$|€|£)`;
  const num = String.raw`(\d[\d,.]*\d|\d)`;
  const iso = (c: string) => ({ '$': 'USD', 'US$': 'USD', '€': 'EUR', '£': 'GBP' } as Record<string, string>)[c] ?? c.toUpperCase();
  let fee: CarrierReading['fee'] = null;
  for (const line of text.split('\n')) {
    if (!/\b(fee|charge[sd]?|cost|amendment|correction|surcharge)\b/i.test(line)) continue;
    const a = new RegExp(`${cur} ?${num}`, 'i').exec(line);
    const b = a ? null : new RegExp(`${num} ?${cur}(?![A-Za-z])`, 'i').exec(line);
    const amount = a ? parseAmount(a[2]!) : b ? parseAmount(b[1]!) : null;
    if (amount && amount > 0) { fee = { amount: round2(amount), currency: iso(a ? a[1]! : b![2]!) }; break; }
  }
  if (/\b(no (?:fee|charge|cost)|free of charge|without (?:any )?(?:fee|charge)|waive[d]?)\b/i.test(text)) fee = null;
  const NEEDS: Array<[RegExp, string]> = [
    [/\b(?:loi|letter of indemnity|indemnity letter)\b/i, 'a letter of indemnity (LOI)'],
    [/\b(?:surrender|return|full set)\b[^.\n]{0,30}\b(?:original|obl|b\/?l)|\boriginal (?:b\/?ls?|bills?)\b[^.\n]{0,25}\b(?:back|returned|surrender)/i, 'the original B/Ls returned'],
    [/\b(?:written|shipper'?s?) (?:confirmation|consent|approval|request)\b|\bconfirmation from (?:the )?shipper\b/i, 'the shipper’s written confirmation'],
    [/\b(?:as per|per) (?:our |the )?tariff\b|\btariff applies\b/i, 'a fee per their tariff (amount not stated)'],
  ];
  const needs = NEEDS.filter(([re]) => re.test(text)).map(([, what]) => what);
  // A condition turns a plain yes into "not yet": the amendment is not agreed until the carrier has what they asked for.
  const final = verdict === 'accepted' && needs.some((n) => !n.startsWith('a fee')) ? 'unclear' : verdict;
  return { verdict: final, fee, vessel: AT_RISK.test(text) ? 'at_risk' : VESSEL_OK.test(text) ? 'ok' : null, needs, excerpt: text.trim().slice(0, 2000) };
}
