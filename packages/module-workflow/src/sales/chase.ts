import { customerLanguage, type DraftLanguage } from '../drafts/language.ts';
import { composeFromTemplates, type Composed } from '../email-templates/engine.ts';
import { senderVars } from '../email-templates/sender.ts';
import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { addEvent, WorkflowError } from '../jobs.ts';
import { AUTOMATION, companyName } from './sourcing.ts';

/**
 * Chasing a message that has had no answer. For what we sent a customer or a partner and are waiting on (a quotation, a request for a price, a request for
 * documents, a question about an enquiry): after CHASE_AFTER_HOURS with no reply a reminder is DRAFTED for a person to review and send (never sent by itself);
 * after each sent reminder the wait is the same again; after MAX_UNANSWERED_REMINDERS reminders and one more wait, the person who has the job and the Owners and Managers
 * are told in their Alerts, once. A reply stops it (the message is marked replied), so does the job closing. One open draft per message at any time.
 */
export const CHASED_KINDS = ['rfq', 'customer_quote', 'document_request', 'enquiry_clarification'] as const;
export const CHASE_AFTER_HOURS = 48;
export const CHASE_LAST_WAIT_HOURS = 72;
export const MAX_UNANSWERED_REMINDERS = 2;
const H = 3_600_000;

/** A message to a partner (a rate request), not to the customer. */
const isPartnerSide = (m: { kind: string; partner_id?: unknown }) => m.kind === 'rfq' || !!m.partner_id;

const KIND_WORDS: Record<string, string> = { rfq: 'our request for a price', customer_quote: 'our quotation', document_request: 'our request for documents', enquiry_clarification: 'our questions about your enquiry' };

const KIND_WORDS_AR: Record<string, string> = { rfq: 'طلبنا للحصول على سعر', customer_quote: 'عرض سعرنا', document_request: 'طلبنا للمستندات', enquiry_clarification: 'أسئلتنا حول استفساركم' };

/**
 * Who a reminder is written to. A reminder on a rate request goes to a freight partner, who must never see our customer's name (the customer is ours to know, not the agent's):
 * it greets the partner by name, or "Dear Partner" when there is no name. Every other reminder greets the customer.
 */
export interface ChaseTo { reference: string; customer_name: string | null; partner?: { name: string | null } | null }

/** The words after "Dear" (English) or "السيد/السيدة" (Arabic). */
export function chaseRecipient(to: ChaseTo, l: 'en' | 'ar'): string {
  if (to.partner) { const n = to.partner.name?.trim(); return l === 'en' ? (n ? `${n} team` : 'Partner') : (n || 'الشريك الكريم'); }
  return to.customer_name ?? (l === 'en' ? 'Sir/Madam' : 'الفاضل');
}

/** The same reminder in Arabic (D-64). */
export function chaseMessageAr(m: { kind: string; subject: string; sent_at: Date }, job: ChaseTo, company: string, step: number): { subject: string; body: string } {
  const sent = m.sent_at.toISOString().slice(0, 10);
  return {
    subject: `${/^(Re|رد):/i.test(m.subject) ? '' : 'رد: '}${m.subject}`,
    body: [
      `السيد/السيدة ${chaseRecipient(job, 'ar')}،`, '',
      `كتبنا إليكم بتاريخ ${sent} بشأن ${KIND_WORDS_AR[m.kind] ?? 'رسالتنا'} المتعلق بـ ${job.reference}، ولم نتلقَّ رداً بعد.`, '',
      step > 1 ? 'نكون ممتنين لردّ قصير حتى نواصل العمل.' : 'هل يمكنكم إفادتنا متى يناسبكم ذلك؟ وإن كنتم قد ردّدتم بالفعل فنرجو تجاهل هذه الرسالة.', '',
      'مع أطيب التحيات،', company,
    ].join('\n'),
  };
}

export function chaseMessage(m: { kind: string; subject: string; sent_at: Date }, job: ChaseTo, company: string, step: number): { subject: string; body: string } {
  const sent = m.sent_at.toISOString().slice(0, 10);
  return {
    subject: `${m.subject.startsWith('Re:') ? '' : 'Re: '}${m.subject}`,
    body: [
      `Dear ${chaseRecipient(job, 'en')},`, '',
      `We wrote to you on ${sent} with ${KIND_WORDS[m.kind] ?? 'our message'} about ${job.reference}, and we have not had an answer yet.`, '',
      step > 1 ? 'We would be grateful for a short reply so we can keep this moving.' : 'Could you let us know when you can? If you have already replied, please ignore this note.', '',
      'Best regards,', company,
    ].join('\n'),
  };
}

/** The merge fields of a chaser in one language. */
export function chaseFields(m: { kind: string; subject: string; sent_at: Date }, job: ChaseTo, company: string, step: number, l: 'en' | 'ar'): Record<string, string | null> {
  const en = l === 'en';
  const plain = m.subject.replace(/^\s*(Re|رد):\s*/i, '');
  return {
    // customer_name is the CUSTOMER's name, and nothing else: on a reminder to a partner it is empty (the partner never sees it); the partner's name is partner_name
    recipient_name: chaseRecipient(job, l), customer_name: job.partner ? null : chaseRecipient(job, l), partner_name: job.partner?.name?.trim() || null, job_number: job.reference, company_name: company,
    original_subject: plain, reply_subject: (en ? chaseMessage(m, job, company, step) : chaseMessageAr(m, job, company, step)).subject,
    what_we_sent: (en ? KIND_WORDS : KIND_WORDS_AR)[m.kind] ?? (en ? 'our message' : 'رسالتنا'), sent_date: m.sent_at.toISOString().slice(0, 10), reminder_number: String(step),
    reminder_request: step > 1
      ? (en ? 'We would be grateful for a short reply so we can keep this moving.' : 'نكون ممتنين لردّ قصير حتى نواصل العمل.')
      : (en ? 'Could you let us know when you can? If you have already replied, please ignore this note.' : 'هل يمكنكم إفادتنا متى يناسبكم ذلك؟ وإن كنتم قد ردّدتم بالفعل فنرجو تجاهل هذه الرسالة.'),
  };
}

/**
 * The words of a chaser: the person's own template, else the company's, else the code's own wording. `of` is the message being chased. `only` is the Template dropdown.
 */
export async function composeChaseEmail(tx: Tx, job: { reference: string; customer_name: string | null }, c: { of: string; step: number }, o: { lang: DraftLanguage; userId: string | null; only?: 'user' | 'company' | 'default'; company?: string }): Promise<Composed> {
  const orig = (await tx.query(`SELECT m.kind, m.subject, m.sent_at, m.partner_id, p.name AS partner_name FROM job_message m LEFT JOIN freight_partner p ON p.id = m.partner_id WHERE m.id = $1`, [c.of])).rows[0];
  if (!orig) throw new WorkflowError('not_found', 'The message this reminder is about is gone.');
  const company = o.company ?? await companyName(tx);
  const m = { kind: orig.kind as string, subject: orig.subject as string, sent_at: new Date(orig.sent_at) };
  const sender = await senderVars(tx, o.userId);
  const to: ChaseTo = isPartnerSide(orig) ? { reference: job.reference, customer_name: null, partner: { name: (orig.partner_name as string | null) ?? null } } : job;
  return composeFromTemplates(tx, {
    kind: 'chase', lang: to.partner ? 'en' : o.lang, userId: o.userId, only: o.only,
    fallback: { en: () => chaseMessage(m, to, company, c.step), ar: () => chaseMessageAr(m, to, company, c.step) },
    vars: (l) => ({ ...chaseFields(m, to, company, c.step, l), ...sender }),
  });
}

/** One pass over the whole company (the worker calls it every minute). Returns what was done, for the log. */
export async function chaseTick(tx: Tx, now: Date): Promise<string[]> {
  const out: string[] = [];
  const sent = (await tx.query(
    `SELECT m.id, m.job_id, m.kind, m.subject, m.to_addrs, m.cc_addrs, m.sent_at, m.partner_id, j.reference, j.customer_name, j.assignee_user_id
     FROM job_message m JOIN job j ON j.id = m.job_id
     WHERE m.status = 'sent' AND m.replied_at IS NULL AND m.chase_of IS NULL AND m.kind = ANY($1) AND j.status = 'open' AND m.sent_at < $2
       AND NOT (m.kind = 'document_request' AND EXISTS (SELECT 1 FROM job_document_item i WHERE i.job_id = j.id AND i.status <> 'not_needed'))  -- a job with a checklist is chased by the follow-up engine
     ORDER BY m.sent_at`,
    [CHASED_KINDS, new Date(now.getTime() - CHASE_AFTER_HOURS * H)])).rows;
  const company = sent.length ? await companyName(tx) : '';
  for (const m of sent) {
    const chases = (await tx.query(`SELECT status, sent_at, chase_step, replied_at FROM job_message WHERE chase_of = $1 ORDER BY chase_step`, [m.id])).rows;
    if (chases.some((c) => c.replied_at)) continue; // answered a reminder: the original is as good as answered
    if (chases.some((c) => c.status === 'draft' || c.status === 'sending')) continue; // a reminder is waiting for a person
    const sentChases = chases.filter((c) => c.status === 'sent');
    const lastAt = new Date((sentChases.at(-1)?.sent_at ?? m.sent_at) as string).getTime();
    if (sentChases.length >= MAX_UNANSWERED_REMINDERS) {
      if (now.getTime() < lastAt + CHASE_LAST_WAIT_HOURS * H) continue;
      if ((await tx.query(`SELECT 1 FROM user_alert WHERE kind = 'chase_escalated' AND job_id = $1 AND data->>'message_id' = $2`, [m.job_id, m.id])).rows[0]) continue;
      const who = (await tx.query(`SELECT id FROM app_user WHERE status = 'active' AND (id = $1 OR role IN ('owner', 'manager'))`, [m.assignee_user_id])).rows.map((r) => r.id as string);
      for (const uid of new Set(who)) {
        await tx.query(`INSERT INTO user_alert (tenant_id, user_id, kind, job_id, data) VALUES (app_current_tenant(), $1, 'chase_escalated', $2, $3)`,
          [uid, m.job_id, JSON.stringify({ reference: m.reference, message_id: m.id, subject: m.subject, kind: m.kind, reminders: sentChases.length, sent_at: m.sent_at })]);
      }
      await addEvent(tx, m.job_id, { department: null, kind: 'chase.escalated', actor: AUTOMATION.label, summary: `No answer after ${sentChases.length} reminders to ${(m.to_addrs as string[]).join(', ')}. Please call.` });
      await audit(tx, { actor: AUTOMATION.label, action: 'chase.escalated', entity: 'job', entityId: m.job_id, data: { message_id: m.id } });
      out.push(`escalated ${m.reference}: no answer after ${sentChases.length} reminders`);
      continue;
    }
    if (now.getTime() < lastAt + CHASE_AFTER_HOURS * H) continue;
    const step = sentChases.length + 1;
    // a partner is written to in English whatever the customer's language is: the customer's name is not used to pick it
    const lang = isPartnerSide(m) ? 'en' : await customerLanguage(tx, { customer_email: (m.to_addrs as string[])[0] ?? null, customer_name: m.customer_name });
    const who = { reference: m.reference, customer_name: m.customer_name };
    const c = await composeChaseEmail(tx, who, { of: m.id, step }, { lang, userId: null, company });
    await tx.query(
      `INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, cc_addrs, subject, body, created_by, chase_of, chase_step, language, spec) VALUES (app_current_tenant(), $1, 'chase', $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [m.job_id, m.to_addrs, [...new Set([...(m.cc_addrs as string[]), ...c.defaultCc])], c.subject, c.body, AUTOMATION.label, m.id, step, lang, JSON.stringify({ kind: 'chase', of: m.id, step, template: c.used, ...(c.empty.length ? { blocked_fields: c.empty } : {}) })]);
    await addEvent(tx, m.job_id, { department: null, kind: 'chase.drafted', actor: AUTOMATION.label, summary: `No answer to ${KIND_WORDS[m.kind] ?? 'our message'} yet: reminder ${step} is drafted for you to review and send.` });
    out.push(`drafted reminder ${step} for ${m.reference}`);
  }
  return out;
}
