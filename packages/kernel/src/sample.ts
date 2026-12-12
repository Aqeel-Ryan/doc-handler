import type { Db, Tx } from '@spot/db';
import { withTenant } from '@spot/db';

/**
 * SAMPLE MODE (round 7.5). A sample company is a normal company with made-up data and a built-in sample mailbox, so a prospect can try the flow before connecting a mailbox.
 * No real mail is read in it and NOTHING LEAVES IT: no mail, no WhatsApp message, no model call. The flag is the table `company_sample` (migration 0079), which the application can only read:
 * only the operator's fixed function writes it. Every port that could reach a person or a provider checks it at the port itself (the mail ports by provider 'sample', the send door, the WhatsApp
 * send, the model gateway's dictionary source), not only in the routes. The one thing a sample company still gets from MARSA is the Admin's own sign-up, password-reset and access-end mail.
 */
export const SAMPLE_PROVIDER = 'sample' as const;
/** The visible mark on a sample company's RFQ reference and on what it "sends". */
export const SAMPLE_TAG = 'Sample';
export const SAMPLE_BANNER = 'Sample data: everything here is made up and nothing is sent.';
export const SAMPLE_NOT_SENT = 'Sample: not sent';
export const SAMPLE_NO_MAILBOX = 'This is a sample company: it has its own sample mailbox, and no real mailbox can be connected to it.';
export const SAMPLE_NO_WHATSAPP = 'This is a sample company: nothing leaves it, so no WhatsApp line can be connected.';
export const SAMPLE_NO_MODEL = 'a sample company never calls the model';

/** A thing a sample company must never do (a real mailbox, a real send, a model call). The API answers 403 `sample_company` with the sentence. */
export class SampleRefused extends Error {
  constructor(message: string) { super(message); this.name = 'SampleRefused'; }
}

/** Inside a company transaction: is this company a sample company? */
export async function isSampleCompany(tx: Tx): Promise<boolean> {
  return !!(await tx.query(`SELECT 1 FROM company_sample`)).rows[0];
}
/** The same, by company id, with the app's pool (a port that has only the id). */
export async function isSampleTenant(db: Db, tenantId: string): Promise<boolean> {
  return withTenant(db, tenantId, (tx) => isSampleCompany(tx));
}
