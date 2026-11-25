import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { jobRow, WorkflowError, type Actor } from '../jobs.ts';
import { chaseMessage, chaseMessageAr } from '../sales/chase.ts';
import { companyName } from '../sales/sourcing.ts';
import { liveStatus, statusMessage, statusMessageAr, transshipmentMessage } from '../sales/followups.ts';
import { reminderMessage, reminderMessageAr } from '../accounts.ts';
import { templateFor } from '../phase8/config.ts';
import { composeDraft, isDraftLanguage, type DraftLanguage } from './language.ts';
import type { InvoiceRow } from '../accounts.ts';

/**
 * A person chooses the language of ONE draft before approving it (D-64): the draft is written again from the same facts in the language chosen (English, Arabic or both). Only a draft that has
 * not been sent can be rewritten, and a rewrite replaces the text, so a hand edit of the old text is lost (the screen says so). A kind with no template in the language chosen stops with
 * the message that says which one is missing; nothing is changed then. The choice is kept on the draft (job_message.language).
 */
export async function redraftInLanguage(tx: Tx, actor: Actor, jobId: string, messageId: string, language: unknown): Promise<{ subject: string; body: string; language: DraftLanguage }> {
  if (!isDraftLanguage(language)) throw new WorkflowError('invalid', 'Choose English, Arabic or both.');
  const m = (await tx.query(`SELECT * FROM job_message WHERE id = $1 AND job_id = $2 FOR UPDATE`, [messageId, jobId])).rows[0];
  if (!m) throw new WorkflowError('not_found', 'Not found.');
  if (m.status !== 'draft') throw new WorkflowError('conflict', 'Only a draft can be edited.');
  const spec = m.spec as { kind?: string } & Record<string, any> | null;
  if (!spec?.kind) throw new WorkflowError('invalid', 'This draft cannot be written again in another language: it was written by hand or before languages existed.');
  const job = jobRow((await tx.query(`SELECT * FROM job WHERE id = $1`, [jobId])).rows[0]);
  const company = await companyName(tx);
  let out: { subject: string; body: string };
  if (spec.kind === 'chase') {
    const orig = (await tx.query(`SELECT kind, subject, sent_at FROM job_message WHERE id = $1`, [spec.of])).rows[0];
    if (!orig) throw new WorkflowError('not_found', 'The message this reminder is about is gone.');
    const o = { kind: orig.kind, subject: orig.subject, sent_at: new Date(orig.sent_at) }, who = { reference: job.reference, customer_name: job.customer_name };
    out = composeDraft('chase', language, { en: () => chaseMessage(o, who, company, spec.step), ar: () => chaseMessageAr(o, who, company, spec.step) });
  } else if (spec.kind === 'status_update') {
    const live = await liveStatus(tx, job);
    const en = statusMessage(job, company, live), ar = statusMessageAr(job, company, live);
    const custom = async (l: 'en' | 'ar', std: { subject: string; body: string }) => (await templateFor(tx, 'status_update', l, { customer: job.customer_name ?? '', reference: job.reference, company, status: '' })) ?? std;
    const [e, a] = [await custom('en', en), await custom('ar', ar)];
    out = composeDraft('status update', language, { en: () => e, ar: () => a });
  } else if (spec.kind === 'transshipment_notice') {
    const live = await liveStatus(tx, job);
    const t = transshipmentMessage(job, company, live, spec as never);
    out = composeDraft('status update', language, { en: () => t.en, ar: () => t.ar });
  } else if (spec.kind === 'payment_reminder') {
    const inv = { invoice_no: spec.invoice_no, currency: String((await tx.query(`SELECT currency FROM customer_invoice WHERE job_id = $1 AND invoice_no = $2`, [jobId, spec.invoice_no])).rows[0]?.currency ?? '').trim(), due_date: (await tx.query(`SELECT due_date FROM customer_invoice WHERE job_id = $1 AND invoice_no = $2`, [jobId, spec.invoice_no])).rows[0]?.due_date ?? null } as Pick<InvoiceRow, 'invoice_no' | 'currency' | 'due_date'>;
    const instr = (await tx.query(`SELECT payment_instructions FROM company_setting`)).rows[0]?.payment_instructions ?? null;
    out = composeDraft('payment reminder', language, { en: () => reminderMessage(job, inv, spec.outstanding, spec.days, company, instr, spec.round), ar: () => reminderMessageAr(job, inv, spec.outstanding, spec.days, company, instr, spec.round) });
  } else throw new WorkflowError('invalid', 'This kind of draft cannot be written again in another language.');
  await tx.query(`UPDATE job_message SET subject = $2, body = $3, language = $4 WHERE id = $1`, [messageId, out.subject, out.body, language]);
  await audit(tx, { actor: actor.label, action: 'draft.language_changed', entity: 'job_message', entityId: messageId, data: { language, kind: spec.kind } });
  return { ...out, language };
}
