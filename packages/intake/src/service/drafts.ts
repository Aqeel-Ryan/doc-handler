import type { Tx } from '@spot/db';
import { addTimeline, audit, choiceValue, footerOwner, greetingName, pickDraftLanguage, stampFooter, assertNoPlaceholder } from '@spot/kernel';
import { customerHabits } from '../inbox/habits.ts';
import { hasArabic } from '../read/text.ts';

/**
 * Drafts for the customer. The automation writes DRAFTS only; a person presses Send in a later round (the one Send route).
 * Who it goes to (product spec, "Who gets the reply"): the customer, never the inside sender; the inside sender is never added to To or Cc
 * automatically. One recorded click re-addresses it to the requester instead. The common mailbox is in Cc by default (editable), so the repository
 * holds the whole conversation. When the customer's original Message-ID is known, In-Reply-To and References are set so the customer sees one conversation;
 * otherwise the subject is "Re: original subject".
 */
export type Language = 'en' | 'ar' | 'both';
export interface QuestionNote { field?: string; text: string; options?: string[] }

export interface DraftAddressing { to: string[]; cc: string[]; basis: 'customer' | 'requester'; inReplyTo: string | null; references: string[]; subject: string }

export function addressDraft(o: {
  basis: 'customer' | 'requester';
  customerEmail: string | null; requesterEmail: string | null; commonMailbox: string | null;
  originalMessageId: string | null; originalSubject: string | null; reference: string;
}): DraftAddressing {
  const target = o.basis === 'requester' ? o.requesterEmail : o.customerEmail;
  const to = target ? [target.toLowerCase()] : [];
  // the common mailbox is in Cc by default; never the other party's own address twice
  const cc = o.commonMailbox && !to.includes(o.commonMailbox.toLowerCase()) ? [o.commonMailbox.toLowerCase()] : [];
  const base = (o.originalSubject ?? '').trim().replace(/^((re|fw|fwd|رد|إعادة توجيه)\s*:\s*)+/i, '').trim();
  const subject = base ? `Re: ${base}` : `Re: ${o.reference}`;
  return { to, cc, basis: o.basis, inReplyTo: o.originalMessageId, references: o.originalMessageId ? [o.originalMessageId] : [], subject };
}

const DIVIDER = '————————————';

/**
 * The assumptions a CUSTOMER may be told (decision 83). Only a reading of their own words that they can correct. Never: a place (the home-country reading, "Doha" as Doha in Qatar, is our own business, and
 * what is in doubt is a question instead), a value we only suggest to the coordinator, our own doubts about the reading, a line with nothing quoted in it, or the same thing twice.
 */
const forCustomer = (notes: QuestionNote[]): QuestionNote[] => {
  const seen = new Set<string>();
  return notes.filter((a) => {
    const text = a.text.trim();
    const internal = !text || ['place', 'origin', 'destination', 'mail', 'parties'].includes(a.field ?? '') || !!(a as { suggest?: string }).suggest || /is not certain|^taken as\b/i.test(text);
    if (internal || seen.has(text)) return false;
    seen.add(text);
    return true;
  });
};

export function composeQuestions(o: { language: Language; reference: string; contactName: string | null; questions: QuestionNote[]; assumptions: QuestionNote[] }): { body: string } {
  const assumed = forCustomer(o.assumptions);
  const en = () => {
    const name = greetingName(o.contactName, null);
    const l: string[] = [name ? `Hello ${name},` : 'Hello,', '', `Thank you for your request. Our reference is ${o.reference}.`, ''];
    if (o.questions.length) {
      l.push('To price it we need you to confirm:', '');
      o.questions.forEach((q, i) => { l.push(`${i + 1}. ${q.text}`); if (q.options?.length) l.push(`   Choices: ${q.options.join('; ')}`); });
      l.push('');
    }
    if (assumed.length) {
      l.push('So that nothing waits, we have taken the following. Tell us only if any of it is wrong:', '', ...assumed.map((a) => `- ${a.text}`), '');
    }
    l.push('Kind regards');
    return l.join('\n');
  };
  const ar = () => {
    const name = greetingName(o.contactName, null);
    const l: string[] = [name ? `السيد/السيدة ${name}،` : 'تحية طيبة،', '', `شكراً لطلبكم. مرجعنا هو ${o.reference}.`, ''];
    if (o.questions.length) {
      l.push('لنتمكن من تسعير الطلب نرجو تأكيد ما يلي:', '');
      o.questions.forEach((q, i) => { l.push(`${i + 1}. ${q.text}`); if (q.options?.length) l.push(`   الخيارات: ${q.options.join('؛ ')}`); });
      l.push('');
    }
    if (assumed.length) {
      l.push('حتى لا يتأخر شيء، افترضنا ما يلي. أخبرونا فقط إن كان أي منه غير صحيح:', '', ...assumed.map((a) => `- ${a.text}`), '');
    }
    l.push('مع أطيب التحيات');
    return l.join('\n');
  };
  if (o.language === 'ar') return { body: ar() };
  if (o.language === 'both') return { body: `${en()}\n\n${DIVIDER}\n\n${ar()}` };
  return { body: en() };
}

/**
 * Writes (or refreshes) the one open "questions for the customer" draft of an RFQ from what the RFQ still asks and assumes. Nothing is sent.
 * No questions and no assumptions: no draft (and an open one is cancelled: there is nothing to ask).
 */
export async function upsertQuestionsDraft(tx: Tx, rfqId: string, actor = 'system:intake', opts: { mailText?: string; /** The person has just answered the ask-once question 8: choose the language again (nothing else about the draft changes). */ redo?: boolean } = {}): Promise<string | null> {
  const r = (await tx.query(
    `SELECT r.reference, r.open_questions, r.assumptions, r.customer_email, r.requested_by_email, r.reply_to_requester, r.thread_message_id, r.thread_subject, r.contact_id, r.customer_id, r.assignee_id,
            c.language AS customer_language, k.email AS contact_email, k.name AS contact_name,
            (SELECT common_mailbox_address FROM company_setting) AS common_mailbox
     FROM rfq r LEFT JOIN customer c ON c.id = r.customer_id AND c.tenant_id = r.tenant_id LEFT JOIN customer_contact k ON k.id = r.contact_id AND k.tenant_id = r.tenant_id
     WHERE r.id = $1`, [rfqId])).rows[0];
  if (!r) return null;
  const questions = (r.open_questions as QuestionNote[]) ?? [], assumptions = (r.assumptions as QuestionNote[]) ?? [];
  if (!questions.length && !forCustomer(assumptions).length) {
    await tx.query(`UPDATE rfq_message SET status = 'cancelled', updated_at = now() WHERE rfq_id = $1 AND kind = 'customer_questions' AND status = 'draft'`, [rfqId]);
    return null;
  }
  const basis = r.reply_to_requester ? 'requester' : 'customer';
  const addr = addressDraft({ basis, customerEmail: r.contact_email ?? r.customer_email, requesterEmail: r.requested_by_email, commonMailbox: r.common_mailbox, originalMessageId: r.thread_message_id, originalSubject: r.thread_subject, reference: r.reference });
  const existing = (await tx.query(`SELECT id, language FROM rfq_message WHERE rfq_id = $1 AND kind = 'customer_questions' AND status = 'draft'`, [rfqId])).rows[0];
  // the language: what a person recorded on the customer, else the customer's own habit (3 or more earlier RFQs), else the language of their mail, else English; a draft already written keeps its language
  const language: Language = existing && opts.mailText === undefined && !opts.redo ? (existing.language as Language)
    : pickDraftLanguage({ customerLanguage: r.customer_language, habit: (await customerHabits(tx, r.customer_id, rfqId)).language?.value ?? null, whenUnknown: r.assignee_id ? ((await choiceValue({ tx }, r.assignee_id, 'draft_language_unknown')) as 'en' | 'ar' | 'both') : 'en', mailIsArabic: opts.mailText === undefined || opts.redo ? null : hasArabic(opts.mailText) });
  const { body } = composeQuestions({ language, reference: r.reference, contactName: r.contact_name, questions, assumptions });
  if (existing) {
    await tx.query(`UPDATE rfq_message SET to_addrs = $2, cc_addrs = $3, subject = $4, body = $5, language = $6, in_reply_to = $7, references_ids = $8, recipient_basis = $9, updated_at = now() WHERE id = $1`,
      [existing.id, addr.to, addr.cc, addr.subject, body, language, addr.inReplyTo, addr.references, basis]);
    return existing.id as string;
  }
  assertNoPlaceholder('a draft', [addr.subject, body]);   // name shield (decision 28)
  const id = (await tx.query(
    `INSERT INTO rfq_message (tenant_id, rfq_id, kind, recipient_basis, to_addrs, cc_addrs, subject, body, language, in_reply_to, references_ids, created_by)
     VALUES (app_current_tenant(), $1, 'customer_questions', $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [rfqId, basis, addr.to, addr.cc, addr.subject, body, language, addr.inReplyTo, addr.references, actor])).rows[0].id as string;
  await stampFooter(tx, id, 'rfq.customer_questions', await footerOwner(tx, actor, rfqId));   // the coordinator's own footer, stored beside the words (migration 0043)
  await addTimeline(tx, { rfqId, actor, kind: 'draft.created', data: { kind: 'customer_questions', to_basis: basis } });
  return id;
}

/** "Send to the requester instead" (and back): re-addresses every open customer-facing draft, and records it. */
export async function setReplyBasis(tx: Tx, rfqId: string, basis: 'customer' | 'requester', actor: string): Promise<{ changed: number }> {
  const r = (await tx.query(`SELECT requested_by_email FROM rfq WHERE id = $1`, [rfqId])).rows[0];
  if (!r) return { changed: 0 };
  if (basis === 'requester' && !r.requested_by_email) throw new Error('Nobody inside asked for this RFQ, so there is no requester to send to.');
  await tx.query(`UPDATE rfq SET reply_to_requester = $2, updated_at = now() WHERE id = $1`, [rfqId, basis === 'requester']);
  const drafts = (await tx.query(`SELECT id FROM rfq_message WHERE rfq_id = $1 AND status = 'draft' AND kind IN ('customer_questions', 'customer_reply', 'quotation', 'customer_reminder')`, [rfqId])).rows;
  for (const d of drafts) await tx.query(`UPDATE rfq_message SET recipient_basis = $2, updated_at = now() WHERE id = $1`, [d.id, basis]);
  await upsertQuestionsDraft(tx, rfqId, actor);   // re-addresses the questions draft (recipient columns come from the basis)
  await addTimeline(tx, { rfqId, actor, kind: 'draft.readdressed', data: { basis, drafts: drafts.length } });
  await audit(tx, { actor, action: 'rfq.reply_basis_changed', entity: 'rfq', entityId: rfqId, data: { basis } });
  return { changed: drafts.length };
}

/**
 * After the person answered ask-once choice 8, the open questions draft is written again in the language they chose, but ONLY when they have not edited it (what is there is exactly what the writer makes for
 * its own language): their words are never overwritten. Returns what happened.
 */
export async function redoQuestionsLanguage(tx: Tx, rfqId: string, actor: string): Promise<'redone' | 'edited' | 'no_draft'> {
  const m = (await tx.query(`SELECT id, body, language FROM rfq_message WHERE rfq_id = $1 AND kind = 'customer_questions' AND status = 'draft'`, [rfqId])).rows[0];
  if (!m) return 'no_draft';
  const r = (await tx.query(`SELECT reference, open_questions, assumptions, contact_id FROM rfq WHERE id = $1`, [rfqId])).rows[0];
  const name = r.contact_id ? ((await tx.query(`SELECT name FROM customer_contact WHERE id = $1`, [r.contact_id])).rows[0]?.name ?? null) : null;
  const same = composeQuestions({ language: m.language as Language, reference: r.reference, contactName: name, questions: (r.open_questions as QuestionNote[]) ?? [], assumptions: (r.assumptions as QuestionNote[]) ?? [] }).body;
  if (same !== m.body) return 'edited';
  await upsertQuestionsDraft(tx, rfqId, actor, { redo: true });
  return 'redone';
}
