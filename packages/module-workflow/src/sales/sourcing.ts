import type { Tx } from '@marsa/db';
import { comparedPrice, priceCharges, sectionTotals, type Compared, type QuoteCharge } from './quote-charges.ts';
import { destinationTariffFor } from './tariff.ts';
import { audit } from '@marsa/kernel';
import { addEvent, lockJob, WorkflowError, type Actor, type JobRow } from '../jobs.ts';
import { matchPartners } from './partners.ts';
import { convert, rankQuotes, totalFor, type FxRates, type RankedQuote, type ReadDecline, type ReadQuote } from './quotes.ts';
import { dateOnly, money } from './text.ts';
import { composeFromTemplates, type Composed } from '../email-templates/engine.ts';
import { senderVars } from '../email-templates/sender.ts';

/**
 * Sourcing: ask every partner on the route for a rate, collect the replies until the deadline (or until everyone has
 * answered), compare, and put the best option in front of the person. The requests are DRAFTS: a person presses one
 * button to send them (apps/api send route). The automation never sends anything.
 */

/** The Sales automation acting on a job; always visible as "service:sales-automation" in the timeline and audit log. */
export const AUTOMATION: Actor = { label: 'service:sales-automation', userId: null, role: 'staff', functions: ['sales'] };

export interface SalesSettings { default_margin_pct: number; rfq_wait_hours: number; quote_currency: string; quote_valid_days: number }

export async function salesSettings(tx: Tx): Promise<SalesSettings> {
  const r = (await tx.query(`SELECT default_margin_pct, rfq_wait_hours, quote_currency, quote_valid_days FROM company_setting`)).rows[0];
  return { default_margin_pct: Number(r?.default_margin_pct ?? 12), rfq_wait_hours: r?.rfq_wait_hours ?? 48, quote_currency: (r?.quote_currency ?? 'USD').trim(), quote_valid_days: r?.quote_valid_days ?? 7 };
}

/**
 * The margin to add on top of a COST for this shipment: the one Sales confirmed, else the company default (a shipment from before margins were
 * confirmed, or a cost Sales never quoted such as haulage). Never used to draft the customer quotation: that needs a margin Sales confirmed.
 */
export async function marginFor(tx: Tx, jobId: string): Promise<number> {
  const r = (await tx.query(`SELECT margin_pct FROM job WHERE id = $1`, [jobId])).rows[0];
  return r?.margin_pct != null ? Number(r.margin_pct) : (await salesSettings(tx)).default_margin_pct;
}

export async function companyName(tx: Tx): Promise<string> {
  return (await tx.query(`SELECT name FROM tenant LIMIT 1`)).rows[0]?.name ?? 'Our company';
}

const ZONES: Record<string, string> = { QA: 'Asia/Qatar', AE: 'Asia/Dubai', SA: 'Asia/Riyadh', KW: 'Asia/Kuwait', BH: 'Asia/Bahrain', OM: 'Asia/Muscat', IN: 'Asia/Kolkata', GB: 'Europe/London' };
export async function companyZone(tx: Tx): Promise<{ zone: string; label: string }> {
  const c = ((await tx.query(`SELECT country FROM tenant LIMIT 1`)).rows[0]?.country ?? 'QA').trim() as string;
  const zone = ZONES[c] ?? 'UTC';
  return { zone, label: zone === 'UTC' ? 'UTC' : zone.split('/')[1]!.replace('_', ' ') };
}

const place = (country: string | null, port: string | null) => [port, country].filter(Boolean).join(', ');
const fmtDay = (iso: string | Date) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const day = dateOnly;
export const fmtDeadline = (d: Date, zone: { zone: string; label: string }) =>
  `${d.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: zone.zone })} (${zone.label} time)`;

export function loadLine(j: Pick<JobRow, 'mode' | 'container_count' | 'container_type'>): string {
  return [j.mode, j.container_count ? `${j.container_count} × ${j.container_type ?? 'container'}` : null].filter(Boolean).join(', ') || 'Not stated';
}

/** The request to a partner. Pure. */
export function rfqMessage(job: JobRow, partnerName: string, company: string, deadline: Date, zone: { zone: string; label: string }, revised = false): { subject: string; body: string } {
  const route = `${place(job.origin_country, job.origin_port)} → ${place(job.destination_country, job.destination_port)}`;
  const lines = [
    `Route: ${route}`,
    `Load: ${loadLine(job)}`,
    `Cargo: ${job.commodity ?? 'General cargo'}`,
    ...(job.weight_kg || job.volume_cbm ? [`Weight / volume: ${[job.weight_kg ? `${Number(job.weight_kg).toLocaleString('en-US')} kg` : null, job.volume_cbm ? `${job.volume_cbm} cbm` : null].filter(Boolean).join(' · ')}`] : []),
    ...(job.incoterm ? [`Incoterm: ${job.incoterm}`] : []),
    ...(job.ready_date ? [`Cargo ready: ${fmtDay(day(job.ready_date)!)}`] : []),
    ...(job.required_by ? [`Needed at destination by: ${fmtDay(day(job.required_by)!)}`] : []),
  ];
  return {
    subject: `[${job.reference}] ${revised ? 'REVISED rate request' : 'Rate request'}: ${route}${job.container_count ? `, ${job.container_count} × ${job.container_type ?? 'container'}` : job.mode ? `, ${job.mode}` : ''}`,
    body: [
      `Dear ${partnerName} team,`, '',
      ...(revised ? ['The details of this shipment have CHANGED. Please disregard any rate you gave on the earlier request and quote again on the details below.', ''] : []),
      'Please send us your best rate for this shipment:', '', ...lines, '',
      'In your reply please give: the all-in ocean freight rate and its currency, whether it is per container, per cbm or a total, the transit time, the earliest sailing date, the carrier, and how long the rate is valid.', '',
      `We would be grateful for your reply by ${fmtDeadline(deadline, zone)}, so that we can include your offer. Please keep ${job.reference} in the subject line.`, '',
      'Best regards,', company,
    ].join('\n'),
  };
}

const REVISED_NOTICE = 'The details of this shipment have CHANGED. Please disregard any rate you gave on the earlier request and quote again on the details below.';
/** The merge fields of a rate request to a partner (what rfqMessage writes into the sentence around them). */
export function rfqFields(job: JobRow, partnerName: string, company: string, deadline: Date, zone: { zone: string; label: string }, revised = false): Record<string, string | null> {
  const route = `${place(job.origin_country, job.origin_port)} → ${place(job.destination_country, job.destination_port)}`;
  const lines = [
    `Route: ${route}`,
    `Load: ${loadLine(job)}`,
    `Cargo: ${job.commodity ?? 'General cargo'}`,
    ...(job.weight_kg || job.volume_cbm ? [`Weight / volume: ${[job.weight_kg ? `${Number(job.weight_kg).toLocaleString('en-US')} kg` : null, job.volume_cbm ? `${job.volume_cbm} cbm` : null].filter(Boolean).join(' · ')}`] : []),
    ...(job.incoterm ? [`Incoterm: ${job.incoterm}`] : []),
    ...(job.ready_date ? [`Cargo ready: ${fmtDay(day(job.ready_date)!)}`] : []),
    ...(job.required_by ? [`Needed at destination by: ${fmtDay(day(job.required_by)!)}`] : []),
  ];
  return {
    job_number: job.reference, partner_name: partnerName, company_name: company, request_title: revised ? 'REVISED rate request' : 'Rate request', route,
    load_suffix: job.container_count ? `, ${job.container_count} × ${job.container_type ?? 'container'}` : job.mode ? `, ${job.mode}` : '',
    revised_notice: revised ? REVISED_NOTICE : null, shipment_details: lines.join('\n'), reply_deadline: fmtDeadline(deadline, zone),
  };
}

/** The rate request to a partner as a draft: the sender's own template, else the company's, else the code's wording (rfqMessage). */
export async function composeRfqEmail(tx: Tx, userId: string | null, job: JobRow, partnerName: string, company: string, deadline: Date, zone: { zone: string; label: string }, revised = false): Promise<Composed> {
  const sender = await senderVars(tx, userId);
  return composeFromTemplates(tx, { kind: 'partner_request', lang: 'en', userId, fallback: { en: () => rfqMessage(job, partnerName, company, deadline, zone, revised) }, vars: () => ({ ...rfqFields(job, partnerName, company, deadline, zone, revised), ...sender }) });
}

const MISSING: Array<[keyof JobRow, string]> = [['origin_country', 'origin country'], ['destination_country', 'destination country'], ['mode', 'FCL or LCL']];

export interface SourcingResult { drafted: number; alreadyDrafted: number; partners: string[]; noPartners: boolean; deadline: Date }

/**
 * Prepares one rate-request draft per partner that covers the job's route, and starts the clock. Safe to run again:
 * a partner that already has an open request is not asked twice, and a later run picks up partners added since.
 */
export async function startSourcing(tx: Tx, actor: Actor, jobId: string, now = new Date(), opts: { revised?: boolean } = {}): Promise<SourcingResult> {
  const job = await lockJob(tx, actor, jobId);
  if ((job.details as Record<string, unknown> | null)?.paused) throw new WorkflowError('conflict', 'The customer asked to cancel this job, so nothing is being sent to partners. Resume the job first if they did not mean it.');
  if (job.current_department !== 'sales' || job.status !== 'open') throw new WorkflowError('conflict', 'This job is not in Sales.');
  const missing = MISSING.filter(([k]) => !job[k]).map(([, l]) => l);
  if (missing.length) throw new WorkflowError('invalid', `Add the ${missing.join(' and ')} before asking partners for rates.`);
  const settings = await salesSettings(tx);
  const deadline = job.rfq_deadline && new Date(job.rfq_deadline) > now ? new Date(job.rfq_deadline) : new Date(now.getTime() + settings.rfq_wait_hours * 3_600_000);
  const partners = await matchPartners(tx, job);
  if (!partners.length) {
    await addEvent(tx, jobId, { department: 'sales', kind: 'sourcing.no_partners', actor: actor.label, summary: `No freight partner covers ${place(job.origin_country, job.origin_port)} → ${place(job.destination_country, job.destination_port)}. Add partners for this route on the Freight partners page.` });
    return { drafted: 0, alreadyDrafted: 0, partners: [], noPartners: true, deadline };
  }
  const [company, zone] = [await companyName(tx), await companyZone(tx)];
  let drafted = 0;
  const names: string[] = [];
  for (const p of partners) {
    const m = await composeRfqEmail(tx, actor.userId ?? null, job, p.name, company, deadline, zone, opts.revised);
    const r = await tx.query(
      `INSERT INTO job_message (tenant_id, job_id, kind, partner_id, to_addrs, cc_addrs, subject, body, created_by, spec)
       VALUES (app_current_tenant(), $1, 'rfq', $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (tenant_id, job_id, partner_id) WHERE kind = 'rfq' AND status IN ('draft', 'sending', 'sent') DO NOTHING`,
      [jobId, p.id, p.emails, m.defaultCc, m.subject, m.body, actor.label, JSON.stringify({ template: m.used, ...(m.empty.length ? { blocked_fields: m.empty } : {}) })]);
    if (r.rowCount) { drafted++; names.push(p.name); }
  }
  await tx.query(`UPDATE job SET rfq_deadline = $2, stage = CASE WHEN stage = 'enquiry' THEN 'sourcing' ELSE stage END, updated_at = now() WHERE id = $1`, [jobId, deadline]);
  if (drafted) {
    await addEvent(tx, jobId, {
      department: 'sales', kind: 'sourcing.drafted', actor: actor.label,
      summary: `Prepared ${drafted} rate request${drafted === 1 ? '' : 's'} (${names.join(', ')}). Review and send them. Replies are collected until ${fmtDeadline(deadline, zone)}.`, data: { partners: names },
    });
    await audit(tx, { actor: actor.label, action: 'sourcing.drafted', entity: 'job', entityId: jobId, data: { partners: names, deadline } });
  }
  return { drafted, alreadyDrafted: partners.length - drafted, partners: names, noPartners: false, deadline };
}

export async function fxRates(tx: Tx): Promise<FxRates> {
  const rows = (await tx.query(`SELECT DISTINCT ON (base, quote) base, quote, rate FROM ref_fx_rate ORDER BY base, quote, valid_from DESC`)).rows;
  return new Map(rows.map((r) => [`${r.base.trim()}>${r.quote.trim()}`, Number(r.rate)]));
}

export interface StoredQuote {
  id: string; partner_id: string; partner_name: string; currency: string; unit_amount: number; unit: string; total_amount: number; transit_days: number | null;
  etd: string | null; valid_until: string | null; carrier: string | null; notes: string | null; status: string; confidence: string; received_at: Date;
  charges: QuoteCharge[]; warnings: string[]; charge_notes: string[]; unit_said: string | null; routing?: 'direct' | 'via_hub' | null; via_port?: string | null;
}

/** The newest quote from each partner (a partner that sends a revised rate replaces its earlier one). */
export async function latestQuotes(tx: Tx, jobId: string, purpose: 'freight' | 'haulage' = 'freight'): Promise<StoredQuote[]> {
  return (await tx.query(
    `SELECT DISTINCT ON (q.partner_id) q.id, q.partner_id, p.name AS partner_name, q.currency, q.unit_amount, q.unit, q.total_amount, q.transit_days,
            to_char(q.etd, 'YYYY-MM-DD') AS etd, to_char(q.valid_until, 'YYYY-MM-DD') AS valid_until, q.carrier, q.notes, q.status, q.confidence, q.received_at, q.charges, q.warnings, q.charge_notes, q.unit_said, q.routing, q.via_port
     FROM partner_quote q JOIN freight_partner p ON p.id = q.partner_id WHERE q.job_id = $1 AND q.purpose = $2 AND q.status <> 'stale' ORDER BY q.partner_id, q.received_at DESC`, [jobId, purpose])).rows.map((r) => ({ ...r, currency: r.currency.trim() })) as StoredQuote[];
}

export async function rankFor(tx: Tx, job: JobRow, now: Date, purpose: 'freight' | 'haulage' = 'freight'): Promise<{ ranked: Array<RankedQuote & { stored: StoredQuote; compared: Compared | null }>; best: (RankedQuote & { stored: StoredQuote; compared: Compared | null }) | null; currency: string; rule: string | null }> {
  const [quotes, settings, rates] = [await latestQuotes(tx, job.id, purpose), await salesSettings(tx), await fxRates(tx)];
  const byId = new Map(quotes.map((q) => [q.id, q]));
  // Freight quotes are compared on what the Incoterm makes ours to pay (EXW: origin + freight + destination; FOB/FCA: freight + destination;
  // CFR/CIF: destination). A quote that does not price a needed part is incomplete, never cheaper. Haulage is one price for the job.
  const compared = new Map<string, Compared>();
  const ours = purpose === 'freight' ? { ...(await destinationTariffFor(tx, job)), port: job.destination_port } : null;
  if (purpose === 'freight') for (const q of quotes) {
    compared.set(q.id, comparedPrice(job.incoterm, { amount: Number(q.total_amount), currency: q.currency }, { charges: q.charges ?? [], charge_notes: q.charge_notes ?? [] },
      (amount, currency) => convert(amount, currency, settings.quote_currency, rates), /Entered by hand/.test(q.notes ?? ''), ours));
  }
  const { ranked, best } = rankQuotes(
    quotes.map((q) => {
      const c = compared.get(q.id);
      return { id: q.id, partner_id: q.partner_id, partner_name: q.partner_name, currency: q.currency, total_amount: Number(q.total_amount), transit_days: q.transit_days, etd: q.etd, valid_until: q.valid_until, confidence: q.confidence, warnings: q.warnings ?? [], ...(c ? { compared: c.total, incomplete: c.incomplete } : {}) };
    }),
    { ready_date: day(job.ready_date), required_by: day(job.required_by) }, now.toISOString().slice(0, 10), settings.quote_currency, rates);
  const withStored = ranked.map((r) => ({ ...r, stored: byId.get(r.quote.id)!, compared: compared.get(r.quote.id) ?? null }));
  return { ranked: withStored, best: best ? withStored.find((r) => r.quote.id === best.quote.id)! : null, currency: settings.quote_currency, rule: purpose === 'freight' ? (compared.values().next().value?.rule ?? null) : null };
}

/** A partner answered: record the price (or the refusal) against its request. Returns true when every request sent has now been answered. */
export async function recordPartnerReply(
  tx: Tx, job: JobRow, message: { id: string; partner_id: string; partner_name: string }, read: ReadQuote | ReadDecline, mailHash: string, now = new Date(),
  how: { purpose?: 'freight' | 'haulage' } = {},
): Promise<{ allAnswered: boolean }> {
  const purpose = how.purpose ?? 'freight';
  const dept = purpose === 'haulage' ? 'transport' : 'sales';
  const kind = purpose === 'haulage' ? 'truck_request' : 'rfq';
  await tx.query(`UPDATE job_message SET replied_at = coalesce(replied_at, $2), reply_message_id_hash = coalesce(reply_message_id_hash, $3) WHERE id = $1`, [message.id, now, mailHash]);
  if (read.kind === 'declined') {
    await addEvent(tx, job.id, { department: dept, kind: 'sourcing.declined', actor: AUTOMATION.label, summary: `${message.partner_name} cannot ${purpose === 'haulage' ? 'haul' : 'offer'} this: ${read.reason ?? 'declined'}.` });
  } else {
    const total = totalFor(read.unit, read.unit_amount, job);
    const x = priceCharges(read.extras ?? { charges: [], warnings: [], charge_notes: [] }, job);
    const ins = await tx.query(
      `INSERT INTO partner_quote (tenant_id, job_id, partner_id, rfq_message_id, currency, unit_amount, unit, total_amount, transit_days, etd, valid_until, carrier, notes, source_mail_hash, confidence, received_at, purpose, charges, warnings, charge_notes, unit_said, routing, via_port)
       VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22) ON CONFLICT DO NOTHING`,
      [job.id, message.partner_id, message.id, read.currency, read.unit_amount, read.unit, total, read.transit_days, read.etd, read.valid_until, read.carrier, read.notes, mailHash, read.confidence, now, purpose, JSON.stringify(x.charges), JSON.stringify(x.warnings), JSON.stringify(x.charge_notes), read.unit_said ?? null, read.routing ?? null, read.via_port ?? null]);
    if (ins.rowCount) {
      await addEvent(tx, job.id, {
        department: dept, kind: 'sourcing.quote', actor: AUTOMATION.label,
        summary: `${purpose === 'haulage' ? 'Haulage quote' : 'Quote'} from ${message.partner_name}: ${money(read.unit_amount, read.currency)} ${read.unit_said ? `per ${read.unit_said}` : read.unit === 'per_container' ? 'per container' : read.unit === 'per_cbm' ? 'per cbm' : 'in total'}${read.unit !== 'lump_sum' ? ` (${money(total, read.currency)} for this job)` : ''}${read.transit_days ? `, ${read.transit_days} days` : ''}.${sectionTotals(x.charges).filter((t) => t.section !== 'freight').map((t) => ` ${t.section === 'origin' ? 'Origin local charges' : t.section === 'destination' ? 'Destination charges' : 'Other charges'}: ${money(t.total, t.currency)}.`).join('')}${x.charge_notes.length ? ` ${x.charge_notes.join(' ')}` : ''}${x.warnings.length ? ` THE PARTNER WARNS: ${x.warnings.join(' ')}` : ''}`,
        data: { read_by: read.read_by, confidence: read.confidence, warnings: x.warnings.length },
      });
    }
  }
  const open = (await tx.query(`SELECT count(*)::int AS n FROM job_message WHERE job_id = $1 AND kind = $2 AND status = 'sent' AND replied_at IS NULL`, [job.id, kind])).rows[0].n as number;
  return { allAnswered: open === 0 };
}

export interface CloseResult { best: (RankedQuote & { stored: StoredQuote }) | null; received: number; noReply: string[]; reason: 'deadline' | 'all_answered' | 'manual' }

/**
 * Compare what came in and pick the cheapest option that fits. Moves the job to "Compare quotes" so a person looks
 * at it. Called when the deadline passes, when every partner has answered, or by a person ("compare now").
 */
export async function closeSourcing(tx: Tx, actor: Actor, jobId: string, reason: CloseResult['reason'], now = new Date()): Promise<CloseResult> {
  const job = await lockJob(tx, actor, jobId);
  if (job.current_department !== 'sales' || job.status !== 'open' || !['sourcing', 'enquiry', 'compare'].includes(job.stage)) throw new WorkflowError('conflict', 'This job is not collecting quotes.');
  const { ranked, best, currency } = await rankFor(tx, job, now);
  const noReply = (await tx.query(`SELECT p.name FROM job_message m JOIN freight_partner p ON p.id = m.partner_id WHERE m.job_id = $1 AND m.kind = 'rfq' AND m.status = 'sent' AND m.replied_at IS NULL ORDER BY p.name`, [jobId])).rows.map((r) => r.name as string);
  await tx.query(`UPDATE partner_quote SET status = 'received' WHERE job_id = $1 AND status = 'selected' AND purpose = 'freight'`, [jobId]);
  if (best) await tx.query(`UPDATE partner_quote SET status = 'selected' WHERE id = $1`, [best.quote.id]);
  await tx.query(`UPDATE job SET selected_quote_id = $2, stage = 'compare', updated_at = now() WHERE id = $1`, [jobId, best?.quote.id ?? null]);
  const why = reason === 'deadline' ? 'The deadline passed.' : reason === 'all_answered' ? 'Every partner has answered.' : 'Compared on request.';
  const summary = best
    ? `${why} ${ranked.length} quote${ranked.length === 1 ? '' : 's'} compared. Cheapest that fits the dates: ${best.stored.partner_name}, ${money(best.converted!, currency)}${best.stored.transit_days ? `, ${best.stored.transit_days} days` : ''}.${noReply.length ? ` No reply from ${noReply.join(', ')}.` : ''}`
    : `${why} ${ranked.length ? `None of the ${ranked.length} quote${ranked.length === 1 ? '' : 's'} fits the job (${ranked.flatMap((r) => r.reasons).slice(0, 2).join('; ')}).` : 'No quote has come in.'}${noReply.length ? ` No reply from ${noReply.join(', ')}.` : ''} Extend the wait or ask more partners.`;
  await addEvent(tx, jobId, { department: 'sales', kind: 'sourcing.compared', actor: actor.label, summary, data: { reason, best: best?.quote.id ?? null, no_reply: noReply } });
  await audit(tx, { actor: actor.label, action: 'sourcing.compared', entity: 'job', entityId: jobId, data: { reason, quotes: ranked.length, best: best?.quote.id ?? null } });
  return { best, received: ranked.length, noReply, reason };
}

/** Wait longer for replies (back to "Getting partner quotes"). */
export async function extendSourcing(tx: Tx, actor: Actor, jobId: string, hours: number, now = new Date()): Promise<Date> {
  const job = await lockJob(tx, actor, jobId);
  if (job.current_department !== 'sales' || job.status !== 'open') throw new WorkflowError('conflict', 'This job is not in Sales.');
  if (!Number.isFinite(hours) || hours < 1 || hours > 720) throw new WorkflowError('invalid', 'Choose between 1 hour and 30 days.');
  const deadline = new Date(now.getTime() + hours * 3_600_000);
  await tx.query(`UPDATE job SET rfq_deadline = $2, stage = 'sourcing', updated_at = now() WHERE id = $1`, [jobId, deadline]);
  const zone = await companyZone(tx);
  await addEvent(tx, jobId, { department: 'sales', kind: 'sourcing.extended', actor: actor.label, summary: `Waiting for more replies until ${fmtDeadline(deadline, zone)}.` });
  return deadline;
}

/** A person chooses a different quote from the one suggested. */
export async function selectQuote(tx: Tx, actor: Actor, jobId: string, quoteId: string): Promise<void> {
  const job = await lockJob(tx, actor, jobId);
  if (job.current_department !== 'sales' || job.status !== 'open' || !['compare', 'quote'].includes(job.stage)) throw new WorkflowError('conflict', 'Quotes can be chosen once they have been compared.');
  const q = (await tx.query(`SELECT q.id, p.name FROM partner_quote q JOIN freight_partner p ON p.id = q.partner_id WHERE q.id = $1 AND q.job_id = $2 AND q.purpose = 'freight'`, [quoteId, jobId])).rows[0];
  if (!q) throw new WorkflowError('not_found', 'No such quote on this job.');
  await tx.query(`UPDATE partner_quote SET status = 'received' WHERE job_id = $1 AND status = 'selected' AND purpose = 'freight'`, [jobId]);
  await tx.query(`UPDATE partner_quote SET status = 'selected' WHERE id = $1`, [quoteId]);
  await tx.query(`UPDATE job SET selected_quote_id = $2, updated_at = now() WHERE id = $1`, [jobId, quoteId]);
  await addEvent(tx, jobId, { department: 'sales', kind: 'sourcing.selected', actor: actor.label, summary: `Chose ${q.name} for the customer quote.` });
  await audit(tx, { actor: actor.label, action: 'sourcing.quote_selected', entity: 'job', entityId: jobId, data: { quote_id: quoteId } });
}

/**
 * A person takes back the choice of a partner quote: the job stays in "Compare quotes" with nothing chosen, so another quote can be picked.
 * Refused once a customer quote exists from the choice (draft, sent or accepted): that one has to be dealt with first.
 */
export async function deselectQuote(tx: Tx, actor: Actor, jobId: string): Promise<void> {
  const job = await lockJob(tx, actor, jobId);
  if (job.current_department !== 'sales' || job.status !== 'open' || !['compare', 'quote'].includes(job.stage)) throw new WorkflowError('conflict', 'A choice can only be taken back while the quotes are being compared.');
  if (!job.selected_quote_id) throw new WorkflowError('conflict', 'No quote is chosen.');
  if ((await tx.query(`SELECT 1 FROM customer_quote WHERE job_id = $1 AND status IN ('draft', 'sent', 'accepted') LIMIT 1`, [jobId])).rowCount) {
    throw new WorkflowError('conflict', 'A customer quote has already been made from this choice. Deal with that quote first.');
  }
  const q = (await tx.query(`SELECT p.name FROM partner_quote q JOIN freight_partner p ON p.id = q.partner_id WHERE q.id = $1`, [job.selected_quote_id])).rows[0];
  await tx.query(`UPDATE partner_quote SET status = 'received' WHERE job_id = $1 AND status = 'selected' AND purpose = 'freight'`, [jobId]);
  await tx.query(`UPDATE job SET selected_quote_id = NULL, stage = CASE WHEN stage = 'quote' THEN 'compare' ELSE stage END, updated_at = now() WHERE id = $1`, [jobId]);
  await addEvent(tx, jobId, { department: 'sales', kind: 'sourcing.unselected', actor: actor.label, summary: `Took back the choice of ${q?.name ?? 'the quote'}. Choose another quote.` });
  await audit(tx, { actor: actor.label, action: 'sourcing.quote_unselected', entity: 'job', entityId: jobId, data: { quote_id: job.selected_quote_id } });
}

/**
 * After a person settles a reply by hand (enters the price, picks one of the options, reads it again): if every request has now been answered and no reply is still waiting
 * for a person's choice, compare the quotes, exactly as when the last answer arrives by mail. Does nothing otherwise. Returns true when it compared.
 */
export async function closeIfAllAnswered(tx: Tx, jobId: string, now = new Date()): Promise<boolean> {
  const job = (await tx.query(`SELECT current_department, status, stage, details FROM job WHERE id = $1`, [jobId])).rows[0];
  if (!job || job.current_department !== 'sales' || job.status !== 'open' || job.stage !== 'sourcing' || (job.details as Record<string, unknown> | null)?.paused) return false;
  const waiting = (await tx.query(`SELECT count(*)::int AS n FROM job_message WHERE job_id = $1 AND kind = 'rfq' AND status = 'sent' AND replied_at IS NULL`, [jobId])).rows[0].n as number;
  if (waiting) return false;
  // A reply still needs a person when it holds options or nothing could be read, unless that partner has since given a quote or a refusal.
  const unsettled = (await tx.query(
    `SELECT 1 FROM partner_reply r WHERE r.job_id = $1 AND r.purpose = 'freight' AND r.outcome IN ('options', 'unread')
       AND NOT EXISTS (SELECT 1 FROM partner_reply o WHERE o.job_id = r.job_id AND o.partner_id = r.partner_id AND o.purpose = r.purpose AND o.outcome IN ('quote', 'declined')) LIMIT 1`, [jobId])).rowCount;
  if (unsettled) return false;
  await closeSourcing(tx, AUTOMATION, jobId, 'all_answered', now);
  return true;
}

/** Jobs whose wait is over, for the worker (call inside each company's own tenant). */
export async function jobsDueForComparison(tx: Tx, now: Date): Promise<string[]> {
  return (await tx.query(`SELECT id FROM job WHERE status = 'open' AND current_department = 'sales' AND stage = 'sourcing' AND rfq_deadline IS NOT NULL AND rfq_deadline <= $1`, [now])).rows.map((r) => r.id as string);
}

