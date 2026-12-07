import type { Tx } from '@spot/db';
import { addTimeline, addWorkingHours, audit, enCount, footerOwner, nextWorkingMoment, stampFooter, assertNoPlaceholder } from '@spot/kernel';
import { alertAssignee, companyCalendar, companyInfo, loadRfqContext, loadRfqLanes } from './context.ts';
import { SOURCING_ACTOR } from './errors.ts';
import { partnerReminderMessage, toRequestInput, type RequestLane } from './request-text.ts';

/**
 * Chasing a partner who has not answered a request. For every request that was SENT (by a person: this code never sends) with no reply and no stop, on an RFQ that is
 * open and still sourcing: when the company's wait (rfq_wait_hours) has passed since it was sent, a reminder is DRAFTED; when CHASE_LAST_WAIT_HOURS have passed since the
 * last reminder, a second; at most MAX_UNANSWERED_REMINDERS. A person sends a reminder (Round 4): the next one is not drafted while one still waits as a draft. After the
 * last reminder and one more wait with no answer, the person who has the RFQ gets ONE alert (chase_exhausted) and the chase for that partner stops.
 * A reply stops it (recordPartnerReply sets chase_stopped_at). Hours are WORKING hours (the company's working days, hours, time zone and holidays: the same calendar as
 * the unclaimed alert), and a reminder is never due outside working time: when the wait ends at night or on a day off, it falls due at the next working start.
 */
export const CHASE_LAST_WAIT_HOURS = 72;
export const MAX_UNANSWERED_REMINDERS = 2;

export interface ChaseResult { reminded: number; exhausted: number; actions: string[] }

export async function chaseTick(tx: Tx, now: Date): Promise<ChaseResult> {
  const out: ChaseResult = { reminded: 0, exhausted: 0, actions: [] };
  const company = await companyInfo(tx);
  const cal = await companyCalendar(tx);
  const due = (await tx.query(
    `SELECT m.id, m.rfq_id, m.partner_id, m.lane_id, m.lane_ids, m.subject, m.language, coalesce(m.sent_at, m.updated_at) AS sent_at, m.reminders_sent, m.mailbox_id, p.name AS partner_name, p.emails AS partner_emails, r.reference, r.assignee_id,
            (SELECT max(x.sent_at) FROM rfq_message x WHERE x.rfq_id = m.rfq_id AND x.partner_id = m.partner_id AND x.kind = 'partner_reminder' AND x.status = 'sent') AS last_sent_reminder,
            (SELECT count(*) FROM rfq_message x WHERE x.rfq_id = m.rfq_id AND x.partner_id = m.partner_id AND x.kind = 'partner_reminder' AND x.status = 'draft') AS open_reminders,
            m.last_reminder_at
     FROM rfq_message m JOIN rfq r ON r.id = m.rfq_id AND r.tenant_id = m.tenant_id JOIN freight_partner p ON p.id = m.partner_id AND p.tenant_id = m.tenant_id
     WHERE m.kind = 'partner_request' AND m.status = 'sent' AND m.chase_stopped_at IS NULL AND r.status = 'open' AND r.stage = 'sourcing'
       AND NOT EXISTS (SELECT 1 FROM partner_reply pr WHERE pr.rfq_id = m.rfq_id AND pr.partner_id = m.partner_id)
     ORDER BY m.sent_at, m.id`)).rows;
  for (const m of due) {
    if (Number(m.open_reminders) > 0) continue;   // a reminder is waiting for a person: one at a time
    const n = Number(m.reminders_sent);
    const sentAt = new Date(m.sent_at).getTime();
    const lastAt = Math.max(m.last_reminder_at ? new Date(m.last_reminder_at).getTime() : 0, m.last_sent_reminder ? new Date(m.last_sent_reminder).getTime() : 0);
    if (n >= MAX_UNANSWERED_REMINDERS) {
      if (now < nextWorkingMoment(addWorkingHours(new Date(lastAt), CHASE_LAST_WAIT_HOURS, cal), cal)) continue;
      await tx.query(`UPDATE rfq_message SET chase_stopped_at = $2, updated_at = now() WHERE id = $1`, [m.id, now]);
      await alertAssignee(tx, m.rfq_id, m.assignee_id, 'chase_exhausted', `${m.reference}: ${m.partner_name} has not answered after ${enCount(Number(n), 'reminder')}. Please call.`);
      await addTimeline(tx, { rfqId: m.rfq_id, actor: SOURCING_ACTOR, kind: 'chase.exhausted', data: { partner: m.partner_name, partner_id: m.partner_id, reminders: n } });
      await audit(tx, { actor: SOURCING_ACTOR, action: 'chase.exhausted', entity: 'rfq', entityId: m.rfq_id, data: { partner_id: m.partner_id, message_id: m.id } });
      out.exhausted++; out.actions.push(`chase exhausted: ${m.reference} / ${m.partner_name}`);
      continue;
    }
    const dueAt = nextWorkingMoment(addWorkingHours(new Date(n === 0 ? sentAt : lastAt), n === 0 ? company.waitHours : CHASE_LAST_WAIT_HOURS, cal), cal);
    if (now < dueAt) continue;
    const ctx = await loadRfqContext(tx, m.rfq_id, m.lane_id);
    const input = toRequestInput(ctx.facts);
    const step = n + 1;
    // a request that listed two lanes is ONE request, and its reminder names both
    const laneIds = (m.lane_ids as string[] | null) ?? [];
    const lanes: RequestLane[] | undefined = laneIds.length > 1 ? (await loadRfqLanes(tx, m.rfq_id)).filter((l) => laneIds.includes(l.id)).map((l) => ({ mode: l.mode, origin: { name: l.originName, locode: l.originLocode ?? '' }, destination: { name: l.destName, locode: l.destLocode ?? '' }, equipment: l.equipment })) : undefined;
    const msg = partnerReminderMessage({ reference: ctx.reference, lane: input.lane, lanes, partner: { name: m.partner_name }, company: company.name, requestedOn: new Date(m.sent_at), step, language: m.language === 'ar' ? 'ar' : 'en', requestSubject: m.subject || null });
    assertNoPlaceholder('a draft', [msg.subject, msg.body]);   // name shield (decision 28)
    const reminderId = (await tx.query(
      `INSERT INTO rfq_message (tenant_id, rfq_id, kind, recipient_basis, to_addrs, subject, body, language, mailbox_id, partner_id, lane_id, created_by)
       VALUES (app_current_tenant(), $1, 'partner_reminder', 'partner', $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [m.rfq_id, m.partner_emails, msg.subject, msg.body, m.language === 'ar' ? 'ar' : 'en', m.mailbox_id, m.partner_id, m.lane_id, SOURCING_ACTOR])).rows[0].id as string;
    await stampFooter(tx, reminderId, 'rfq.partner_reminder', await footerOwner(tx, SOURCING_ACTOR, m.rfq_id));   // the RFQ's coordinator's own footer (the worker has none)
    await tx.query(`UPDATE rfq_message SET reminders_sent = $2, last_reminder_at = $3, updated_at = now() WHERE id = $1`, [m.id, step, now]);
    await addTimeline(tx, { rfqId: m.rfq_id, actor: SOURCING_ACTOR, kind: 'chase.reminder_drafted', data: { partner: m.partner_name, partner_id: m.partner_id, step } });
    await alertAssignee(tx, m.rfq_id, m.assignee_id, 'draft_ready', `${m.reference}: reminder ${step} to ${m.partner_name} is ready to review.`);
    out.reminded++; out.actions.push(`reminder ${step} drafted: ${m.reference} / ${m.partner_name}`);
  }
  return out;
}

const PARTNER_KINDS_SQL = `('partner_request', 'partner_reminder', 'partner_followup')`;

/** An RFQ that is paused, cancelled or closed: every unsent message to a partner is withdrawn. What was already sent cannot be recalled (see partnersStillHolding). */
export async function withdrawPartnerDrafts(tx: Tx, rfqId: string, actor: string): Promise<number> {
  const r = await tx.query(`UPDATE rfq_message SET status = 'cancelled', updated_at = now() WHERE rfq_id = $1 AND status = 'draft' AND kind IN ${PARTNER_KINDS_SQL} RETURNING id`, [rfqId]);
  const n = r.rowCount ?? 0;
  if (n) {
    await addTimeline(tx, { rfqId, actor, kind: 'sourcing.drafts_withdrawn', data: { count: n } });
    await audit(tx, { actor, action: 'sourcing.drafts_withdrawn', entity: 'rfq', entityId: rfqId, data: { count: n } });
  }
  return n;
}

export interface HoldingPartner { partner_id: string; name: string; sent_at: Date | null }
/** The partners who were asked (the request was sent) and have not answered: their requests cannot be recalled, only followed by a message. */
export async function partnersStillHolding(tx: Tx, rfqId: string): Promise<HoldingPartner[]> {
  return (await tx.query(
    `SELECT m.partner_id, p.name, m.sent_at FROM rfq_message m JOIN freight_partner p ON p.id = m.partner_id AND p.tenant_id = m.tenant_id
     WHERE m.rfq_id = $1 AND m.kind = 'partner_request' AND m.status = 'sent' AND NOT EXISTS (SELECT 1 FROM partner_reply pr WHERE pr.rfq_id = m.rfq_id AND pr.partner_id = m.partner_id)
     ORDER BY p.name`, [rfqId])).rows as HoldingPartner[];
}
