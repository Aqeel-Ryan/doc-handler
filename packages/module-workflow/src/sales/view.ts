import { mayWorkIn, visibleDepartments } from '@marsa/access';
import { isHaulageFollowup } from './partner-replies.ts';
import { sectionTotals } from './quote-charges.ts';
import type { Tx } from '@marsa/db';
import { jobRow, WorkflowError, type Actor, type JobRow } from '../jobs.ts';
import { jobMessages, latestCustomerQuote, shipmentMargin, type CustomerQuoteRow, type JobMessageRow, type ShipmentMargin } from './customer.ts';
import { jobMessageHash } from './send-state.ts';
import { matchPartners } from './partners.ts';
import { rankFor, salesSettings, type SalesSettings } from './sourcing.ts';
import { missingFor, type Ambiguity, type Assumption, type Missing } from './ambiguity.ts';
import { openQuestions, pendingAmendment, type PendingAmendment } from './followups.ts';

/**
 * Everything the Sales panel of a job shows: the requests and their answers, the quotes compared with the reasons, the
 * customer quotation. Prices, costs and margins live here only: Operations, Customs, Transport and Accounts never get it
 * (a person outside Sales gets "not found"), so a cost or a margin cannot leak into another department's screen.
 */

export interface QuoteView {
  id: string; partner_name: string; currency: string; unit_amount: number; unit: string; total_amount: number; converted: number | null; quote_currency: string;
  transit_days: number | null; etd: string | null; valid_until: string | null; carrier: string | null; /** direct, or via a transshipment port: only what the partner or the rate sheet said */ routing: 'direct' | 'via_hub' | null; via_port: string | null; notes: string | null; eligible: boolean; reasons: string[]; flags: string[];
  selected: boolean; confidence: string;
}
export interface MessageView extends Omit<JobMessageRow, 'created_at' | 'sent_at' | 'replied_at'> { created_at: Date; sent_at: Date | null; replied_at: Date | null; content_hash: string }

export interface SalesView {
  stage: string; can_work: boolean; deadline: Date | null; settings: SalesSettings;
  /** Partners on the route that have no request yet (shown before the requests are drafted). */
  partners_on_route: string[];
  messages: MessageView[]; quotes: QuoteView[]; suggested_id: string | null; selected_id: string | null; customer_quote: CustomerQuoteRow | null;
  /** The margin Sales confirmed for this shipment (the company default is only where the field starts). */
  margin: ShipmentMargin;
  /** What could mean two things in the enquiry (left blank, asked of the customer), what is still missing, and changes the customer asked for that wait for a click. */
  open_questions: Ambiguity[]; assumptions: Assumption[]; missing: Missing[]; pending_amendment: PendingAmendment | null;
}

export async function salesView(tx: Tx, actor: Actor, jobId: string, now = new Date()): Promise<SalesView> {
  const found = (await tx.query(`SELECT * FROM job WHERE id = $1`, [jobId])).rows[0] as JobRow | undefined;
  if (!found || !visibleDepartments({ role: actor.role, functions: actor.functions }).includes('sales')) throw new WorkflowError('not_found', 'Not found.');
  const job = jobRow(found);
  const [settings, allMessages, customerQuote, rank] = [await salesSettings(tx), await jobMessages(tx, jobId), await latestCustomerQuote(tx, jobId), await rankFor(tx, job, now)];
  const messages = allMessages.filter((m) => ['rfq', 'customer_quote', 'booking_confirmation', 'enquiry_clarification', 'status_update', 'quote_followup'].includes(m.kind) && !isHaulageFollowup(m, allMessages)); // the Operations messages are Operations'
  const drafted = new Set(messages.filter((m) => m.kind === 'rfq').map((m) => m.partner_id));
  const onRoute = job.current_department === 'sales' && !job.selected_quote_id ? (await matchPartners(tx, job)).filter((p) => !drafted.has(p.id)).map((p) => p.name) : [];
  return {
    stage: job.stage, can_work: job.status === 'open' && mayWorkIn({ role: actor.role, functions: actor.functions }, 'sales') && job.current_department === 'sales',
    deadline: job.rfq_deadline, settings, partners_on_route: onRoute,
    messages: messages.map((m) => ({ ...m, content_hash: jobMessageHash(m) })),
    quotes: rank.ranked.map((r) => ({
      id: r.stored.id, partner_name: r.stored.partner_name, currency: r.stored.currency, unit_amount: Number(r.stored.unit_amount), unit: r.stored.unit, total_amount: Number(r.stored.total_amount),
      converted: r.converted, quote_currency: rank.currency, transit_days: r.stored.transit_days, etd: r.stored.etd, valid_until: r.stored.valid_until, carrier: r.stored.carrier, routing: r.stored.routing ?? null, via_port: r.stored.via_port ?? null, notes: r.stored.notes,
      eligible: r.eligible, reasons: r.reasons, flags: r.notes, unit_said: r.stored.unit_said ?? null, compared_rule: r.compared?.rule ?? null, compared_parts: r.compared?.parts ?? [], incomplete: r.compared?.incomplete ?? [], warnings: r.stored.warnings ?? [], charge_notes: r.stored.charge_notes ?? [], other_charges: sectionTotals(r.stored.charges ?? []).filter((t) => t.section !== 'freight'), selected: r.stored.id === job.selected_quote_id, confidence: r.stored.confidence,
    })),
    suggested_id: rank.best?.stored.id ?? null, selected_id: job.selected_quote_id, customer_quote: customerQuote, margin: shipmentMargin(job, settings.default_margin_pct),
    open_questions: openQuestions(job).ambiguities, assumptions: openQuestions(job).assumptions, missing: job.stage === 'enquiry' ? missingFor(job, openQuestions(job).ambiguities.map((a) => a.field)) : [], pending_amendment: pendingAmendment(job),
  };
}
