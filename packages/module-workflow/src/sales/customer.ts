import type { Tx } from '@marsa/db';
import { audit, dbEntitlements, decideSuggestion } from '@marsa/kernel';
import { createFromQuote } from '../bookings/booking.ts';
import { z } from 'zod';
import { addCharge } from '../charges.ts';
import { onInvoiceSent } from '../accounts.ts';
import { pushToConnections } from '../hub/writes.ts';
import { onTruckBookingSent } from '../transport.ts';
import { addEvent, lockJob, WorkflowError, type Actor, type JobRow } from '../jobs.ts';
import type { JsonReader } from './ports.ts';
import { stripQuoted } from './quotes.ts';
import { companyName, fxRates, loadLine, rankFor, salesSettings } from './sourcing.ts';
import { convert } from './quotes.ts';
import { dateOnly, money, round2 } from './text.ts';

/**
 * From the chosen partner quote to a booking: the quotation for the customer (cost + the company's margin), what the
 * customer's reply means, and the booking confirmation to the partner with the customer's details. Everything that
 * leaves is a draft until a person approves it.
 */

const place = (country: string | null, port: string | null) => [port, country].filter(Boolean).join(', ');
const fmtDay = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const day = dateOnly;

export function customerQuoteMessage(job: JobRow, q: { currency: string; sell_amount: number; valid_until: string | null; transit_days?: number | null; etd?: string | null }, company: string, customerName: string | null, dutyNote: string | null = null): { subject: string; body: string } {
  const route = `${place(job.origin_country, job.origin_port)} → ${place(job.destination_country, job.destination_port)}`;
  return {
    subject: `[${job.reference}] Quotation: ${route}`,
    body: [
      `Dear ${customerName ?? 'Sir/Madam'},`, '',
      'Thank you for your enquiry. Our quotation:', '',
      `Route: ${route}`,
      `Load: ${loadLine(job)}`,
      `Cargo: ${job.commodity ?? 'General cargo'}`,
      ...(job.incoterm ? [`Incoterm: ${job.incoterm}`] : []),
      `Total freight charge: ${money(q.sell_amount, q.currency)}`,
      // What the partner's quote said about the journey, when it said it: the customer plans around the sailing and the days.
      ...(q.transit_days ? [`Transit time: about ${q.transit_days} days`] : []),
      ...(q.etd ? [`Estimated sailing: ${fmtDay(q.etd)}, subject to the carrier's schedule`] : []),
      ...(q.valid_until ? [`This quotation is valid until ${fmtDay(q.valid_until)}.`] : []), '',
      'The rate is subject to space and equipment at the time of booking, and excludes duties, taxes and any charges not listed above.',
      ...(dutyNote ? ['', dutyNote] : []), '',
      `To confirm, reply to this email with “confirmed”, keeping ${job.reference} in the subject line, and we will make the booking straight away.`, '',
      'Best regards,', company,
    ].join('\n'),
  };
}

export function bookingMessage(job: JobRow, partnerName: string, company: string, customer: { name: string | null; email: string | null }, quote: { currency: string; unit_amount: number; unit: string; carrier: string | null; etd: string | null }): { subject: string; body: string } {
  const route = `${place(job.origin_country, job.origin_port)} → ${place(job.destination_country, job.destination_port)}`;
  const rate = `${money(quote.unit_amount, quote.currency)} ${quote.unit === 'per_container' ? 'per container' : quote.unit === 'per_cbm' ? 'per cbm' : 'all-in'}`;
  return {
    subject: `[${job.reference}] Booking confirmation: ${route}`,
    body: [
      `Dear ${partnerName} team,`, '',
      `Thank you for your rate. Our customer has confirmed. Please book the shipment below at ${rate}${quote.carrier ? ` with ${quote.carrier}` : ''}${quote.etd ? `, sailing from ${fmtDay(quote.etd)}` : ''}.`, '',
      `Our reference: ${job.reference}`,
      `Route: ${route}`,
      `Load: ${loadLine(job)}`,
      `Cargo: ${job.commodity ?? 'General cargo'}`,
      ...(job.weight_kg || job.volume_cbm ? [`Weight / volume: ${[job.weight_kg ? `${Number(job.weight_kg).toLocaleString('en-US')} kg` : null, job.volume_cbm ? `${job.volume_cbm} cbm` : null].filter(Boolean).join(' · ')}`] : []),
      ...(job.incoterm ? [`Incoterm: ${job.incoterm}`] : []),
      ...(job.ready_date ? [`Cargo ready: ${fmtDay(day(job.ready_date)!)}`] : []),
      `Consignee / customer: ${customer.name ?? 'to follow'}${customer.email ? ` (${customer.email})` : ''}`, '',
      'Please confirm the booking and send us the booking number, vessel and sailing date, the cut-off times, and the documents you need from the shipper.', '',
      'Best regards,', company,
    ].join('\n'),
  };
}

export interface CustomerQuoteRow { cost_basis?: string | null; id: string; version: number; currency: string; cost_amount: number; margin_pct: number; sell_amount: number; valid_until: string | null; status: string; message_id: string | null; accepted_at: Date | null }

export async function latestCustomerQuote(tx: Tx, jobId: string): Promise<CustomerQuoteRow | null> {
  const r = (await tx.query(
    `SELECT id, version, cost_basis, currency, cost_amount, margin_pct, sell_amount, to_char(valid_until, 'YYYY-MM-DD') AS valid_until, status, message_id, accepted_at
     FROM customer_quote WHERE job_id = $1 AND status <> 'superseded' ORDER BY version DESC LIMIT 1`, [jobId])).rows[0];
  return r ? { ...r, currency: r.currency.trim(), cost_amount: Number(r.cost_amount), margin_pct: Number(r.margin_pct), sell_amount: Number(r.sell_amount) } : null;
}

/** The margin of a shipment as Sales confirmed it. `confirmed` is true only for the partner quote that is chosen NOW. */
export interface ShipmentMargin { default_pct: number; pct: number | null; confirmed: boolean; set_by: string | null; set_at: string | null; note: string | null }

export function shipmentMargin(job: Pick<JobRow, 'margin_pct' | 'margin_quote_id' | 'margin_set_by' | 'margin_set_at' | 'margin_note' | 'selected_quote_id'>, defaultPct: number): ShipmentMargin {
  const pct = job.margin_pct == null ? null : Number(job.margin_pct);
  return { default_pct: defaultPct, pct, confirmed: pct != null && !!job.selected_quote_id && job.margin_quote_id === job.selected_quote_id, set_by: job.margin_set_by, set_at: job.margin_set_at ? new Date(job.margin_set_at).toISOString() : null, note: job.margin_note };
}

/** What Accounts is told about the margin: the percentage Sales confirmed, who and when, their note, and the company default for comparison. Null before Sales has confirmed one. */
export async function salesMarginFor(tx: Tx, jobId: string): Promise<{ pct: number; default_pct: number; custom: boolean; set_by: string | null; set_at: string | null; note: string | null } | null> {
  const job = (await tx.query(`SELECT margin_pct, margin_quote_id, margin_set_by, margin_set_at, margin_note, selected_quote_id FROM job WHERE id = $1`, [jobId])).rows[0] as JobRow | undefined;
  if (!job || job.margin_pct == null) return null;
  const m = shipmentMargin(job, (await salesSettings(tx)).default_margin_pct);
  // The person's name, not their account id.
  const id = m.set_by?.startsWith('user:') ? m.set_by.slice(5) : null;
  const name = id ? (await tx.query(`SELECT display_name FROM app_user WHERE id = $1`, [id])).rows[0]?.display_name as string | undefined : undefined;
  return { pct: m.pct!, default_pct: m.default_pct, custom: m.pct !== m.default_pct, set_by: name ?? (m.set_by?.startsWith('service:') ? 'Automatic' : 'Sales'), set_at: m.set_at, note: m.note };
}

/**
 * Drafts the quotation for the customer from the chosen partner quote. A new one replaces any earlier draft.
 * The margin is Sales' own decision, confirmed per shipment: `marginPct` IS that confirmation (and is kept on the job, with who and when, for Accounts).
 * Without it the margin confirmed earlier for THIS chosen quote is used; if there is none, nothing is drafted. The company default is never applied silently.
 */
export interface QuoteDuties { note: string; basis: 'estimate' | 'at_cost'; duty?: number; vat?: number; currency?: string }
export async function draftCustomerQuote(tx: Tx, actor: Actor, jobId: string, opts: { marginPct?: number; marginNote?: string | null; now?: Date; /** Duties and taxes for a quote where the company pays customs for the customer (DDP, or clearance included): worked out from the quote's own freight. Never added to the price, never with margin. */ duties?: (sell: number, currency: string) => Promise<QuoteDuties | null> } = {}): Promise<CustomerQuoteRow> {
  const now = opts.now ?? new Date();
  const job = await lockJob(tx, actor, jobId);
  if (job.current_department !== 'sales' || job.status !== 'open') throw new WorkflowError('conflict', 'This job is not in Sales.');
  if (!job.selected_quote_id) throw new WorkflowError('invalid', 'Choose a partner quote first.');
  const prior = await latestCustomerQuote(tx, jobId);
  if (prior?.status === 'accepted') throw new WorkflowError('conflict', `The customer accepted the quotation at a ${prior.margin_pct}% margin. It is final: Accounts already holds the charges built from it.`);
  if (prior?.status === 'sent' && opts.marginPct == null) throw new WorkflowError('conflict', 'A quotation has already been sent. To replace it, confirm the margin again.');
  const sq = (await tx.query(`SELECT q.*, to_char(q.valid_until, 'YYYY-MM-DD') AS valid_str, to_char(q.etd, 'YYYY-MM-DD') AS etd_str FROM partner_quote q WHERE q.id = $1`, [job.selected_quote_id])).rows[0];
  if (!sq) throw new WorkflowError('invalid', 'The chosen quote no longer exists.');
  const settings = await salesSettings(tx);
  const held = shipmentMargin(job, settings.default_margin_pct);
  const margin = opts.marginPct ?? (held.confirmed ? held.pct : null);
  if (margin == null) throw new WorkflowError('invalid', `Confirm the margin for this shipment before the quotation is drafted (the company default is ${settings.default_margin_pct}%, but you choose).`);
  if (!Number.isFinite(margin) || !(margin >= 0 && margin < 100)) throw new WorkflowError('invalid', 'The margin must be between 0 and 100%.');
  const note = opts.marginNote?.trim() || null;
  if (note && note.length > 500) throw new WorkflowError('invalid', 'The note for Accounts can be at most 500 characters.');
  const freightCost = convert(Number(sq.total_amount), sq.currency.trim(), settings.quote_currency, await fxRates(tx));
  if (freightCost == null) throw new WorkflowError('invalid', `There is no exchange rate from ${sq.currency.trim()} to ${settings.quote_currency}.`);
  // The cost follows the COMPARED price (by the job's Incoterm) when every part of it is known. When a part is missing (no destination charges
  // quoted, none in our tariff) the freight total is kept, and what is missing is said on the quotation and the timeline: never a guess.
  const rank = await rankFor(tx, job, now);
  const comp = rank.ranked.find((r) => r.stored.id === job.selected_quote_id)?.compared ?? null;
  const complete = !!comp && comp.total != null && comp.incomplete.length === 0;
  const cost = complete ? comp!.total! : freightCost;
  const costBasis = complete
    ? `Compared price by the Incoterm (${comp!.rule}): ${comp!.parts.map((p) => `${p.component} ${p.amount}${p.source === 'our tariff' ? ' (our tariff)' : ''}`).join(' + ')} = ${comp!.total} ${settings.quote_currency}`
    : comp && comp.incomplete.length
      ? `FREIGHT ONLY (${round2(freightCost)} ${settings.quote_currency}). Not in the cost: ${comp.incomplete.map((x) => x.replace(/^Incomplete: /, '')).join('; ')}. Add the missing charges to the destination tariff, or enter them by hand, and draft the quotation again.`
      : `Freight total of the chosen quote (${round2(freightCost)} ${settings.quote_currency}).`;
  const sell = round2(cost * (1 + margin / 100));
  const standard = new Date(now.getTime() + settings.quote_valid_days * 86_400_000).toISOString().slice(0, 10);
  const validUntil = sq.valid_str && sq.valid_str < standard ? sq.valid_str : standard; // never promise a price beyond the partner's own validity
  if (validUntil < now.toISOString().slice(0, 10)) throw new WorkflowError('invalid', 'The chosen quote has expired. Choose another, or ask the partner for a new rate.');

  await tx.query(`UPDATE customer_quote SET status = 'superseded' WHERE job_id = $1 AND status IN ('draft', 'sent')`, [jobId]);
  await tx.query(`UPDATE job_message SET status = 'cancelled' WHERE job_id = $1 AND kind = 'customer_quote' AND status = 'draft'`, [jobId]);
  const version = ((await tx.query(`SELECT coalesce(max(version), 0) + 1 AS v FROM customer_quote WHERE job_id = $1`, [jobId])).rows[0].v as number);
  const company = await companyName(tx);
  const du = opts.duties ? await opts.duties(sell, settings.quote_currency) : null;
  const msg = customerQuoteMessage(job, { currency: settings.quote_currency, sell_amount: sell, valid_until: validUntil, transit_days: sq.transit_days ?? null, etd: sq.etd_str ?? null }, company, job.customer_name, du?.note ?? null);
  const mid = (await tx.query(
    `INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, subject, body, created_by) VALUES (app_current_tenant(), $1, 'customer_quote', $2, $3, $4, $5) RETURNING id`,
    [jobId, job.customer_email ? [job.customer_email] : [], msg.subject, msg.body, actor.label])).rows[0].id as string;
  const row = (await tx.query(
    `INSERT INTO customer_quote (tenant_id, job_id, partner_quote_id, version, currency, cost_amount, margin_pct, sell_amount, valid_until, message_id, cost_basis)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`, [jobId, job.selected_quote_id, version, settings.quote_currency, round2(cost), margin, sell, validUntil, mid, costBasis])).rows[0];
  if (du) await tx.query(`UPDATE customer_quote SET duties_basis = $2, duty_estimate = $3, vat_estimate = $4, duties_currency = $5 WHERE id = $1`, [row.id, du.basis, du.duty ?? null, du.vat ?? null, du.currency ?? null]);
  if (opts.marginPct != null) {
    const changed = !held.confirmed || held.pct !== margin || (held.note ?? null) !== (opts.marginNote !== undefined ? note : held.note);
    await tx.query(`UPDATE job SET margin_pct = $2, margin_quote_id = $3, margin_set_by = $4, margin_set_at = $5, margin_note = $6 WHERE id = $1`,
      [jobId, margin, job.selected_quote_id, actor.label, now, opts.marginNote !== undefined ? note : held.note]);
    if (changed) {
      await addEvent(tx, jobId, { department: 'sales', kind: 'margin.confirmed', actor: actor.label, summary: `Sales confirmed the margin for this shipment: ${margin}% added to cost${margin === settings.default_margin_pct ? ' (the company default)' : ` (company default ${settings.default_margin_pct}%)`}.${note ? ` Note for Accounts: ${note}` : ''}`, data: { margin_pct: margin, default_pct: settings.default_margin_pct } });
      await audit(tx, { actor: actor.label, action: 'margin.confirmed', entity: 'job', entityId: jobId, data: { margin_pct: margin, default_pct: settings.default_margin_pct, quote_id: job.selected_quote_id } });
    }
  }
  await tx.query(`UPDATE job SET stage = 'quote', updated_at = now() WHERE id = $1`, [jobId]);
  await addEvent(tx, jobId, { department: 'sales', kind: 'quote.drafted', actor: actor.label, summary: `Quotation drafted: ${money(sell, settings.quote_currency)} (cost ${money(round2(cost), settings.quote_currency)} + ${margin}% margin). ${complete ? '' : `${costBasis} `}Review it and send it to the customer.`, data: { version, margin_pct: margin } });
  await audit(tx, { actor: actor.label, action: 'quote.drafted', entity: 'job', entityId: jobId, data: { quote_id: row.id, version, margin_pct: margin, sell_amount: sell } });
  return (await latestCustomerQuote(tx, jobId))!;
}

export type Reply = 'accepted' | 'declined' | 'question';

const ReplyZ = z.object({ outcome: z.enum(['accepted', 'declined', 'question', 'other']) }).strict();
const REPLY_SCHEMA = { type: 'object', properties: { outcome: { type: 'string', enum: ['accepted', 'declined', 'question', 'other'], description: 'accepted: clearly agrees to the quotation and wants it booked. declined: refuses or walks away. question: asks something or negotiates the price. other: anything else (out-of-office, thanks, unclear).' } }, required: ['outcome'], additionalProperties: false };
// "can't accept", "cannot proceed", "not approved", "won't go ahead". A bare "no" is not a refusal ("No problem, please proceed").
const NEGATED = /(?:\bnot\b|n['’]?t\b|\bnever\b|\bcannot\b|\bunable to\b)[^.\n]{0,25}\b(accept|confirm|approve|proceed|agree|book|go ahead)/i;
// Walking away. "Too expensive" is NOT here: it is the opening of a negotiation, and a person answers it.
const DECLINED = /\b(not interested|decline[ds]?|cancel(?:led|ed)?|no longer (?:need|require|interested)|found (?:a )?(?:cheaper|better|another)|went with (?:another|someone)|reject(?:ed)?|pass on this|will not proceed|won['’]?t (?:be )?proceed(?:ing)?|no thanks?|drop (?:it|this))\b|غير موافق|لا نوافق|مرفوض|نعتذر/i;
const PRICE_PUSHBACK = /\b(too (?:high|expensive|much)|over (?:our )?budget|above (?:our )?(?:budget|target)|cheaper elsewhere|expensive)\b/i;
const ACCEPTED = /\b(accept(?:ed)?|approved?|confirm(?:ed)?|go(?:ing)? ahead|proceed|please book|book (?:it|this|the shipment)|we agree|agreed|happy to proceed|ok(?:ay)? to book|looks good|deal)\b|موافق|نوافق|تمت الموافقة|يرجى المتابعة/i;
// Said outright: these stand even when the mail also asks something ("Please proceed. When does it sail?").
const EXPLICIT = /\b(please (?:proceed|book|go ahead)|pls (?:proceed|book|go ahead)|go ahead|proceed with (?:the )?(?:booking|shipment)|we accept|accepted|approved|we confirm|confirmed|ok(?:ay)? to book)\b|موافق|نوافق/i;
const NEGOTIATING = /\b(any discount|discount|best price|better (?:price|rate)|do better|negotiat|reduce|lower|improve|cheaper|match)\b/i;
// A yes with strings attached is not a yes: "agreed subject to delivery by 20 Dec", "we accept but…", "only if…".
const CONDITIONAL = /\b(subject to|provided(?: that)?|only if|as long as|on condition|conditional|if you can|but|however|unless)\b|بشرط/i;
const QUESTION = /\?|؟|\b(can you|could you)\b/i;

/** What the customer's reply to a quotation means. Null when it says nothing about the quotation. */
export async function readReply(mail: { subject: string; body: string }, reader: JsonReader | null): Promise<Reply | null> {
  const body = stripQuoted(mail.body).slice(0, 4000);
  if (reader) {
    const raw = await reader.readJson({
      name: 'customer_reply', schema: REPLY_SCHEMA, text: `Subject: ${mail.subject}\n\n${body}`,
      instructions: 'You read a customer\'s reply to a freight quotation from a forwarder. Decide whether they accepted it, declined it, asked a question or negotiated, or neither. Only "accepted" when they clearly agree and want the shipment booked.',
    }).catch(() => null);
    const p = ReplyZ.safeParse(raw);
    if (p.success) return p.data.outcome === 'other' ? null : p.data.outcome;
  }
  // Only a plain, unconditional yes is "accepted", because that moves the job on by itself. Anything with a condition, a counter-offer or a doubt
  // is a "question": a person answers it. Only a clear walk-away is "declined".
  if (NEGATED.test(body) || DECLINED.test(body)) return 'declined';
  if (PRICE_PUSHBACK.test(body) || NEGOTIATING.test(body)) return 'question';
  if (ACCEPTED.test(body)) {
    if (CONDITIONAL.test(body)) return 'question';
    if (EXPLICIT.test(body)) return 'accepted';
    return QUESTION.test(body) ? 'question' : 'accepted';
  }
  if (QUESTION.test(body) || /\b(only if|subject to|provided(?: that)?|as long as|on condition|unless)\b/i.test(body)) return 'question';
  return null;
}

/**
 * The customer said yes (by email, or a person records a phone call): mark the quotation accepted and prepare the
 * booking confirmation to the chosen partner, with the customer's details. The job moves to "Booking confirmed" when a
 * person sends that confirmation.
 */
export async function acceptCustomerQuote(tx: Tx, actor: Actor, jobId: string, via: 'email' | 'person'): Promise<{ messageId: string | null }> {
  if (via === 'person') {
    // the AI decision trail: a person records the customer's yes; it agrees with what the reply was taken to mean, or it does not
    const read = (await tx.query(`SELECT output->>'reply' AS reply FROM ai_suggestion WHERE kind = 'reply_classification' AND subject_type = 'job_reply' AND subject_id = $1 AND decision = 'pending' ORDER BY created_at DESC LIMIT 1`, [jobId])).rows[0]?.reply as string | undefined;
    await decideSuggestion(tx, { kind: 'reply_classification', subjectType: 'job_reply', subjectId: jobId, decision: read === 'accepted' ? 'accepted' : 'overridden', by: actor.label, reason: read === 'accepted' ? null : 'a person recorded the acceptance', output: { applied: 'quotation accepted' } });
  }
  const job = await lockJob(tx, actor, jobId);
  if (job.current_department !== 'sales' || job.status !== 'open') throw new WorkflowError('conflict', 'This job is not in Sales.');
  const cq = await latestCustomerQuote(tx, jobId);
  if (!cq || cq.status === 'draft' && via === 'email') throw new WorkflowError('conflict', 'No quotation has been sent for this job.');
  if (cq.status === 'accepted') return { messageId: null };
  if (!job.selected_quote_id) throw new WorkflowError('invalid', 'No partner quote is chosen for this job.');
  await tx.query(`UPDATE customer_quote SET status = 'accepted', accepted_at = now() WHERE id = $1`, [cq.id]);
  const sq = (await tx.query(`SELECT q.currency, q.unit_amount, q.unit, q.total_amount, q.carrier, to_char(q.etd, 'YYYY-MM-DD') AS etd, p.id AS partner_id, p.name, p.emails FROM partner_quote q JOIN freight_partner p ON p.id = q.partner_id WHERE q.id = $1`, [job.selected_quote_id])).rows[0];
  // The money this sale commits, for Accounts: what the customer will pay for the freight and what the partner will charge us.
  await addCharge(tx, jobId, { kind: 'freight', direction: 'receivable', description: 'Freight as quoted', counterparty: job.customer_name, amount: cq.sell_amount, currency: cq.currency, dept: 'sales', sourceRef: `customer_quote:${cq.id}`, by: actor.label });
  await addCharge(tx, jobId, { kind: 'freight', direction: 'payable', description: 'Freight as quoted by the partner', counterparty: sq.name, amount: Number(sq.total_amount), currency: sq.currency.trim(), dept: 'sales', sourceRef: `partner_quote:${job.selected_quote_id}`, by: actor.label });
  // The booking is made from the accepted quotation (if the company has Bookings): a draft for a person to review; nothing is pushed.
  if (!(await dbEntitlements(tx).has('ops_docs'))) {
    // Operations and Documentation is not licensed: the booking is not made here. What the sale commits goes to the company's TMS (each write waits for a person's approval).
    const sent = await pushToConnections(tx, { jobId, group: 'booking', producedBy: 'sales', actor: actor.label, payload: {
      customer_name: job.customer_name, customer_email: job.customer_email, origin_port: job.origin_port, destination_port: job.destination_port, origin_country: job.origin_country, destination_country: job.destination_country,
      incoterm: job.incoterm, container_type: job.container_type, container_count: job.container_count, weight_kg: job.weight_kg, volume_cbm: job.volume_cbm, commodity: job.commodity } });
    await addEvent(tx, jobId, { department: 'sales', kind: 'booking.outside', actor: actor.label, summary: sent ? 'The quotation was accepted. The booking is for your TMS: it is waiting for approval to be sent there.' : 'The quotation was accepted. Bookings are not part of your plan here: the booking is made outside MARSA.' });
  } else {
    const b = await createFromQuote(tx, { label: actor.label, userId: actor.userId, role: actor.role }, job as unknown as Record<string, any>, { id: cq.id, sell_amount: cq.sell_amount, currency: cq.currency }, new Date());
    await addEvent(tx, jobId, { department: 'sales', kind: 'booking.created', actor: actor.label, summary: `Booking ${b.reference} was made from the accepted quotation. Review it in Bookings.` });
  }
  await addEvent(tx, jobId, { department: 'sales', kind: 'quote.accepted', actor: actor.label, summary: via === 'email' ? 'The customer accepted the quotation by email.' : 'Recorded: the customer accepted the quotation.' });
  const open = (await tx.query(`SELECT id FROM job_message WHERE job_id = $1 AND kind = 'booking_confirmation' AND status IN ('draft', 'sending', 'sent') LIMIT 1`, [jobId])).rows[0];
  if (open) return { messageId: open.id as string };
  const m = bookingMessage(job, sq.name, await companyName(tx), { name: job.customer_name, email: job.customer_email }, { ...sq, currency: sq.currency.trim(), unit_amount: Number(sq.unit_amount) });
  const mid = (await tx.query(
    `INSERT INTO job_message (tenant_id, job_id, kind, partner_id, to_addrs, subject, body, created_by) VALUES (app_current_tenant(), $1, 'booking_confirmation', $2, $3, $4, $5, $6) RETURNING id`,
    [jobId, sq.partner_id, sq.emails, m.subject, m.body, actor.label])).rows[0].id as string;
  await addEvent(tx, jobId, { department: 'sales', kind: 'booking.drafted', actor: actor.label, summary: `Booking confirmation to ${sq.name} drafted with the customer's details. Review it and send it.` });
  await audit(tx, { actor: actor.label, action: 'quote.accepted', entity: 'job', entityId: jobId, data: { via, customer_quote: cq.id } });
  return { messageId: mid };
}

export async function rejectCustomerQuote(tx: Tx, actor: Actor, jobId: string, reason?: string | null): Promise<void> {
  const job = await lockJob(tx, actor, jobId);
  const cq = await latestCustomerQuote(tx, jobId);
  if (cq && ['sent', 'draft'].includes(cq.status)) await tx.query(`UPDATE customer_quote SET status = 'rejected', closed_at = now(), lost_reason = $2 WHERE id = $1`, [cq.id, reason?.trim().slice(0, 300) || null]);
  await addEvent(tx, job.id, { department: 'sales', kind: 'quote.declined', actor: actor.label, summary: 'The customer declined the quotation. Close the job, or revise the quotation.' });
}

export interface JobMessageRow {
  id: string; job_id: string; kind: 'rfq' | 'customer_quote' | 'booking_confirmation' | 'document_request' | 'arrival_notice' | 'delivery_request' | 'truck_request' | 'truck_booking' | 'invoice' | 'payment_reminder' | 'enquiry_clarification' | 'status_update' | 'amendment_request' | 'late_fee_notice' | 'quote_followup'; status: string; partner_id: string | null; partner_name: string | null;
  to_addrs: string[]; cc_addrs: string[]; subject: string; body: string; created_by: string; created_at: Date; sent_at: Date | null; replied_at: Date | null; error: string | null;
  channel: 'email' | 'whatsapp'; to_whatsapp: string | null; wa_template: boolean | null;
}

export async function jobMessages(tx: Tx, jobId: string): Promise<JobMessageRow[]> {
  return (await tx.query(
    `SELECT m.id, m.job_id, m.kind, m.status, m.partner_id, p.name AS partner_name, m.to_addrs, m.cc_addrs, m.subject, m.body, m.created_by, m.created_at, m.sent_at, m.replied_at, m.error, m.channel, m.to_whatsapp, m.wa_template, m.spec, m.language
     FROM job_message m LEFT JOIN freight_partner p ON p.id = m.partner_id WHERE m.job_id = $1 AND m.status <> 'cancelled' ORDER BY m.created_at, p.name`, [jobId])).rows;
}

export async function editDraft(tx: Tx, actor: Actor, messageId: string, patch: { to?: string[]; cc?: string[]; subject?: string; body?: string }): Promise<JobMessageRow> {
  const m = (await tx.query(`SELECT id, job_id, status FROM job_message WHERE id = $1 FOR UPDATE`, [messageId])).rows[0];
  if (!m) throw new WorkflowError('not_found', 'Not found.');
  await lockJob(tx, actor, m.job_id);
  if (m.status !== 'draft') throw new WorkflowError('conflict', 'Only a draft can be edited.');
  const sets: string[] = [];
  const vals: unknown[] = [messageId];
  const map: Record<string, unknown> = { to_addrs: patch.to, cc_addrs: patch.cc, subject: patch.subject, body: patch.body };
  for (const [k, v] of Object.entries(map)) if (v !== undefined) { vals.push(v); sets.push(`${k} = $${vals.length}`); }
  if (sets.length) await tx.query(`UPDATE job_message SET ${sets.join(', ')} WHERE id = $1`, vals);
  if (patch.body !== undefined || patch.subject !== undefined) await tx.query(`UPDATE job_message SET spec = spec - 'blocked_fields' WHERE id = $1 AND spec ? 'blocked_fields'`, [messageId]); // the person has read and filled in the text
  return (await jobMessages(tx, m.job_id)).find((x) => x.id === messageId)!;
}

export async function cancelDraft(tx: Tx, actor: Actor, messageId: string): Promise<void> {
  const m = (await tx.query(`SELECT id, job_id, kind, status FROM job_message WHERE id = $1 FOR UPDATE`, [messageId])).rows[0];
  if (!m) throw new WorkflowError('not_found', 'Not found.');
  await lockJob(tx, actor, m.job_id);
  if (m.status !== 'draft') throw new WorkflowError('conflict', 'Only a draft can be discarded.');
  await tx.query(`UPDATE job_message SET status = 'cancelled' WHERE id = $1`, [messageId]);
  const dept = (await tx.query(`SELECT current_department FROM job WHERE id = $1`, [m.job_id])).rows[0]?.current_department ?? 'sales';
  const what: Record<string, string> = { late_fee_notice: 'amendment fee notice', rfq: 'rate request', customer_quote: 'quotation', booking_confirmation: 'booking confirmation', document_request: 'request for documents', arrival_notice: 'arrival notice', delivery_request: 'request for delivery details', truck_request: 'truck request', truck_booking: 'truck booking', invoice: 'invoice', payment_reminder: 'payment reminder', enquiry_clarification: 'set of questions for the customer', status_update: 'status update', amendment_request: 'request to the carrier' };
  await addEvent(tx, m.job_id, { department: dept, kind: 'message.cancelled', actor: actor.label, summary: `A ${what[m.kind] ?? 'message'} draft was discarded.` });
}

/**
 * Called by the send route right after a person's message went out: records what that means for the job.
 * Sent quotation -> awaiting the customer. Sent booking confirmation -> "Booking confirmed".
 */
export async function afterSent(tx: Tx, actor: Actor, message: { id: string; job_id: string; kind: string; partner_name?: string | null }, now = new Date()): Promise<void> {
  const dept = ((await tx.query(`SELECT current_department FROM job WHERE id = $1`, [message.job_id])).rows[0]?.current_department ?? 'sales') as 'sales' | 'documentation' | 'operations' | 'transport' | 'accounts';
  const labels: Record<string, string> = {
    rfq: `Rate request sent to ${message.partner_name ?? 'a partner'}.`, customer_quote: 'Quotation sent to the customer. Waiting for their answer.',
    booking_confirmation: `Booking confirmation sent to ${message.partner_name ?? 'the partner'}.`, document_request: 'Request for the missing documents sent to the customer.',
    arrival_notice: 'Arrival notice sent to the customer.', delivery_request: 'Request for the delivery details sent to the customer.',
    truck_request: `Truck request sent to ${message.partner_name ?? 'a haulier'}.`, truck_booking: `Truck booked with ${message.partner_name ?? 'the haulier'}.`,
    invoice: 'Invoice sent to the customer.', payment_reminder: 'Payment reminder sent to the customer.',
    enquiry_clarification: 'Questions about the enquiry sent to the customer. Waiting for their answers.', status_update: 'Status update sent to the customer.', late_fee_notice: 'Notice to the customer about the amendment fee and risk sent.', amendment_request: 'Request for a late change sent to the carrier. Waiting for their answer, and any fee.',
  };
  await addEvent(tx, message.job_id, { department: dept, kind: `message.sent.${message.kind}`, actor: actor.label, summary: labels[message.kind] ?? 'Message sent.' });
  if (message.kind === 'customer_quote') {
    await tx.query(`UPDATE customer_quote SET status = 'sent' WHERE message_id = $1 AND status = 'draft'`, [message.id]);
    await tx.query(`UPDATE job SET stage = 'awaiting', updated_at = now() WHERE id = $1 AND stage = 'quote'`, [message.job_id]);
  } else if (message.kind === 'invoice') {
    // Accounts' follow-up (the invoice's due date, receivables) runs only for a company that has Accounts; otherwise the job just records that it was sent.
    if (await dbEntitlements(tx).has('accounts')) await onInvoiceSent(tx, actor, message.id, message.job_id, now);
  } else if (message.kind === 'truck_booking') {
    if (await dbEntitlements(tx).has('transport')) await onTruckBookingSent(tx, actor, message.job_id);
  } else if (message.kind === 'arrival_notice') {
    await tx.query(`UPDATE job SET stage = 'arrival_notice', updated_at = now() WHERE id = $1 AND current_department = 'operations' AND stage = 'in_transit'`, [message.job_id]);
  } else if (message.kind === 'booking_confirmation') {
    await tx.query(`UPDATE job SET stage = 'booked', updated_at = now() WHERE id = $1 AND current_department = 'sales' AND status = 'open'`, [message.job_id]);
  }
}

