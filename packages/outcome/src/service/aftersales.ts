import { withoutTenant, withTenant, type Db, type Tx } from '@spot/db';
import { addTimeline, addWorkingHours, audit, choiceValue, footerOwner, nextWorkingMoment, greetingName, stampFooter, assertNoPlaceholder } from '@spot/kernel';
import { BOTH_DIVIDER, dayText, followUpSentence, loadTemplate, quotationNumber, renderTemplate, TEMPLATE_FOLLOW_UP, type TemplateLanguage } from '@spot/quoting/quotation';
import { alertAssignee, companyCalendar, companyInfo } from '@spot/sourcing/service';
import { recordOutcome } from './outcome.ts';

/**
 * After a quotation is sent (the worker pass 'aftersales', every 15 minutes). It writes alerts, DRAFTS and outcomes; it never sends: a reminder is a draft a person reads and sends.
 *   (c) validity passed with no answer: the RFQ closes as expired (how 'system'), the quotation is 'expired', the person who has it is alerted;
 *   (a) validity within EXPIRY_ALERT_DAYS: ONE alert 'quote_expiring' (expiry_alerted_at);
 *   (b) a reminder DRAFT after the company's wait (rfq_wait_hours) in WORKING hours since sending; a second REMINDER_GAP_HOURS working hours after the first; at most MAX_CUSTOMER_REMINDERS;
 *       none on a day off or outside working hours; only for RFQs that are open; never while a reminder draft still waits, or after the customer has written back.
 * The reminder text never carries cost or markup: its words come from the template (placeholders: name, reference, route, validity, signature).
 */
export const AFTERSALES_ACTOR = 'system:aftersales';
export const EXPIRY_ALERT_DAYS = 2;
export const MAX_CUSTOMER_REMINDERS = 2;
export const REMINDER_GAP_HOURS = 72;

export interface AfterSalesResult { expired: number; expiring: number; reminded: number; actions: string[] }

/** The calendar day in the company's time zone (YYYY-MM-DD). */
const localDay = (d: Date, zone: string): string => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const addDays = (iso: string, n: number): string => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

export async function afterSalesTenant(tx: Tx, now: Date): Promise<AfterSalesResult> {
  const out: AfterSalesResult = { expired: 0, expiring: 0, reminded: 0, actions: [] };
  const company = await companyInfo(tx);
  const cal = await companyCalendar(tx);
  const today = localDay(now, cal.timeZone);
  const quotes = (await tx.query(
    `SELECT q.id, q.rfq_id, q.version, q.language, q.sent_at, q.message_id, q.reminders_sent, q.last_reminder_at, q.expiry_alerted_at, to_char(q.valid_until, 'YYYY-MM-DD') AS valid_until,
            r.reference, r.assignee_id, r.customer_id, r.contact_id,
            (SELECT c.name FROM customer c WHERE c.id = r.customer_id AND c.tenant_id = r.tenant_id) AS customer_name, (SELECT k.name FROM customer_contact k WHERE k.id = r.contact_id AND k.tenant_id = r.tenant_id) AS contact_name,
            (SELECT u.signature FROM app_user u WHERE u.id = r.assignee_id AND u.tenant_id = r.tenant_id) AS signature,
            (SELECT string_agg(coalesce(o.name, l.origin_text, l.origin_locode, '?') || ' to ' || coalesce(d.name, l.dest_text, l.dest_locode, '?'), ', ' ORDER BY l.seq) FROM rfq_lane l
               LEFT JOIN ref_unlocode o ON o.code = l.origin_locode LEFT JOIN ref_unlocode d ON d.code = l.dest_locode WHERE l.rfq_id = r.id) AS route
     FROM customer_quote q JOIN rfq r ON r.id = q.rfq_id AND r.tenant_id = q.tenant_id
     WHERE q.status = 'sent' AND q.sent_at IS NOT NULL AND r.status = 'open' ORDER BY q.sent_at, q.id`)).rows;
  const working = +nextWorkingMoment(now, cal) === +now;
  for (const q of quotes) {
    if (today > q.valid_until) {   // (c) the validity ended with no answer
      await recordOutcome(tx, AFTERSALES_ACTOR, q.rfq_id, { outcome: 'expired', how: 'system', quoteId: q.id, now });
      // no alert: nobody is waiting on the person (the RFQ closed itself, and the timeline and the archive say so): decision 37 item 7, docs/records/ALERTS-QUIET.md
      out.expired++; out.actions.push(`expired: ${q.reference}`);
      continue;
    }
    if (!q.expiry_alerted_at && q.valid_until <= addDays(today, EXPIRY_ALERT_DAYS)) {   // (a) once
      await tx.query(`UPDATE customer_quote SET expiry_alerted_at = $2 WHERE id = $1`, [q.id, now]);
      // no alert: informational (the reminder DRAFT after the wait is what waits on the person): docs/records/ALERTS-QUIET.md
      out.expiring++; out.actions.push(`expiring: ${q.reference}`);
    }
    // (b) a reminder draft
    const n = Number(q.reminders_sent);
    if (!working || n >= MAX_CUSTOMER_REMINDERS) continue;
    const from = n === 0 ? new Date(q.sent_at) : new Date(q.last_reminder_at ?? q.sent_at);
    if (now < nextWorkingMoment(addWorkingHours(from, n === 0 ? company.waitHours : REMINDER_GAP_HOURS, cal), cal)) continue;
    const waiting = (await tx.query(`SELECT 1 FROM rfq_message WHERE rfq_id = $1 AND kind = 'customer_reminder' AND status = 'draft'`, [q.rfq_id])).rowCount;
    if (waiting) continue;
    const answered = (await tx.query(`SELECT 1 FROM customer_answer WHERE rfq_id = $1 AND created_at > $2`, [q.rfq_id, q.sent_at])).rowCount;
    if (answered) continue;   // the customer wrote back: a person reads that, not a reminder
    const sent = (await tx.query(`SELECT to_addrs, cc_addrs, recipient_basis, rfc_message_id, references_ids, mailbox_id, channel FROM rfq_message WHERE id = $1`, [q.message_id])).rows[0];
    if (sent?.channel === 'whatsapp') {
      // decision 69 (round 4.3): on WhatsApp the follow-up is prepared ONLY for a person who switched it on (ask-once choice 11, off by default; decision 51), as a DRAFT they read and send (decision 5):
      // the approved template outside the 24-hour window, the same words inside it. At most one per customer per RFQ per day. Nothing is prepared for an RFQ nobody holds.
      if (!q.assignee_id || (await choiceValue({ tx }, q.assignee_id, 'whatsapp_follow_up')) !== 'on') continue;
      const today = (await tx.query(`SELECT 1 FROM rfq_message WHERE rfq_id = $1 AND channel = 'whatsapp' AND wa_template = $2 AND created_at > $3::timestamptz - interval '1 day'`, [q.rfq_id, TEMPLATE_FOLLOW_UP, now])).rowCount;
      if (today) continue;
      const words = followUpSentence(quotationNumber(q.reference, Number(q.version)), q.valid_until);
      const draftId = (await tx.query(
        `INSERT INTO rfq_message (tenant_id, rfq_id, kind, status, recipient_basis, subject, body, language, channel, wa_template, wa_body, created_by)
         VALUES (app_current_tenant(), $1, 'customer_reminder', 'draft', 'customer', $2, '', 'en', 'whatsapp', $3, $4, $5) RETURNING id`,
        [q.rfq_id, `Follow-up on ${q.reference}`, TEMPLATE_FOLLOW_UP, words, AFTERSALES_ACTOR])).rows[0].id as string;
      await tx.query(`UPDATE customer_quote SET reminders_sent = $2, last_reminder_at = $3 WHERE id = $1`, [q.id, n + 1, now]);
      await addTimeline(tx, { rfqId: q.rfq_id, actor: AFTERSALES_ACTOR, kind: 'quote.reminder_drafted', data: { step: n + 1, version: q.version, channel: 'whatsapp' } });
      await audit(tx, { actor: AFTERSALES_ACTOR, action: 'quote.reminder_drafted', entity: 'customer_quote', entityId: q.id, data: { step: n + 1, channel: 'whatsapp', draft: draftId } });
      await alertAssignee(tx, q.rfq_id, q.assignee_id, 'draft_ready', `${q.reference}: a WhatsApp follow-up to the customer is ready to review.`);
      out.reminded++; out.actions.push(`whatsapp follow-up ${n + 1} drafted: ${q.reference}`);
      continue;
    }
    if (!sent || !sent.to_addrs?.length) continue;
    const langs: TemplateLanguage[] = q.language === 'both' ? ['en', 'ar'] : [q.language === 'ar' ? 'ar' : 'en'];
    const vars = { customer_name: greetingName(q.contact_name, q.customer_name), reference: q.reference, route: q.route ?? '', valid_until: dayText(q.valid_until), signature: String(q.signature ?? '').trim(), company_name: company.name };
    const parts = await Promise.all(langs.map(async (l) => renderTemplate('customer_reminder', l, vars, await loadTemplate(tx, 'customer_reminder', l))));
    const subject = parts[0]!.subject;
    const body = parts.map((p) => p.body).join(`\n\n${BOTH_DIVIDER}\n\n`);
    const refs = [...(sent.references_ids ?? []), ...(sent.rfc_message_id ? [sent.rfc_message_id] : [])];
    assertNoPlaceholder('a draft', [subject, body]);   // name shield (decision 28)
    const reminderId = (await tx.query(
      `INSERT INTO rfq_message (tenant_id, rfq_id, kind, status, recipient_basis, to_addrs, cc_addrs, subject, body, language, in_reply_to, references_ids, mailbox_id, created_by)
       VALUES (app_current_tenant(), $1, 'customer_reminder', 'draft', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [q.rfq_id, sent.recipient_basis, sent.to_addrs, sent.cc_addrs, subject, body, q.language, sent.rfc_message_id ?? null, refs, sent.mailbox_id, AFTERSALES_ACTOR])).rows[0].id as string;
    await stampFooter(tx, reminderId, 'rfq.customer_reminder', await footerOwner(tx, AFTERSALES_ACTOR, q.rfq_id));   // the RFQ's coordinator's own footer
    await tx.query(`UPDATE customer_quote SET reminders_sent = $2, last_reminder_at = $3 WHERE id = $1`, [q.id, n + 1, now]);
    await addTimeline(tx, { rfqId: q.rfq_id, actor: AFTERSALES_ACTOR, kind: 'quote.reminder_drafted', data: { step: n + 1, version: q.version } });
    await audit(tx, { actor: AFTERSALES_ACTOR, action: 'quote.reminder_drafted', entity: 'customer_quote', entityId: q.id, data: { step: n + 1 } });
    await alertAssignee(tx, q.rfq_id, q.assignee_id, 'draft_ready', `${q.reference}: a reminder to the customer is ready to review.`);
    out.reminded++; out.actions.push(`reminder ${n + 1} drafted: ${q.reference}`);
  }
  return out;
}

/** One pass for every company; a failure in one company never stops the others. */
export async function afterSalesTick(db: Db, now = new Date()): Promise<number> {
  const tenants = await withoutTenant(db, async (tx) => (await tx.query(`SELECT tenant_id FROM company_directory`)).rows.map((r) => r.tenant_id as string));
  let n = 0;
  for (const t of tenants) {
    try { const r = await withTenant(db, t, (tx) => afterSalesTenant(tx, now)); n += r.expired + r.expiring + r.reminded; } catch (e) { console.error(`[worker] aftersales for a company failed: ${e instanceof Error ? e.message : 'failed'}`); }
  }
  return n;
}
