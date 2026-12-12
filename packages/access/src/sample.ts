import type { Tx } from '@spot/db';
import { audit } from '@spot/kernel';

/**
 * THE SAMPLE MAILBOX OF A PERSON (round 7.5). A sample company has no real mailbox, ever (the database refuses one). When a person signs up to a sample company they are given one built-in sample mailbox:
 * provider 'sample' (made-up mail held in the product's own code, packages/mail/src/inbox/sample.ts), allowed to "send" so the Send step can be tried; the Send route does the whole flow on screen and nothing leaves.
 * The sample RFQs are linked to the made-up mails they came from (ids only, as for any RFQ), and one made-up mail becomes a Possible RFQ. The ids are the ones of SAMPLE_MAILS; a test keeps them in step.
 */
export const SAMPLE_MAIL_LINKS: ReadonlyArray<{ customerRef: string; mails: ReadonlyArray<{ id: string; role: 'customer' | 'partner' | 'sent'; direction: 'in' | 'out' }> }> = [
  { customerRef: 'SAMPLE-1', mails: [{ id: 'sample-1', role: 'customer', direction: 'in' }, { id: 'sample-8', role: 'sent', direction: 'out' }] },
  { customerRef: 'SAMPLE-2', mails: [{ id: 'sample-2', role: 'customer', direction: 'in' }] },
  { customerRef: 'SAMPLE-3', mails: [{ id: 'sample-3', role: 'partner', direction: 'in' }, { id: 'sample-4', role: 'partner', direction: 'in' }] },
  { customerRef: 'SAMPLE-6', mails: [{ id: 'sample-5', role: 'customer', direction: 'in' }] },
];
/** The made-up mail that is a Possible RFQ (it does not say what is to be shipped). */
export const SAMPLE_POSSIBLE_RFQ = { id: 'sample-6', from: 'sami@sample-unknown.example', name: 'Sami (sample)', subject: 'Do you do shipping?', reason: 'The mail asks about shipping but says nothing about what, from where or to where.' } as const;

/** Inside a sample company's transaction: the person's sample mailbox, the links from the sample RFQs to the made-up mails, and the Possible RFQ. */
export async function giveSampleMailbox(tx: Tx, userId: string, address: string): Promise<string> {
  const id = (await tx.query(
    `INSERT INTO mailbox (tenant_id, user_id, kind, provider, address, status, mail_tier, send_allowed, sync_state)
     VALUES (app_current_tenant(), $1, 'personal', 'sample', $2, 'connected', 'read', true, 'preview') RETURNING id`, [userId, address.toLowerCase()])).rows[0].id as string;
  await tx.query(`INSERT INTO mailbox_registry (mailbox_id, tenant_id) VALUES ($1, app_current_tenant())`, [id]);
  for (const l of SAMPLE_MAIL_LINKS) {
    const rfq = (await tx.query(`SELECT id FROM rfq WHERE customer_ref = $1`, [l.customerRef])).rows[0] as { id: string } | undefined;
    if (!rfq) continue;
    for (const m of l.mails) {
      await tx.query(
        `INSERT INTO rfq_mail_ref (tenant_id, rfq_id, mailbox_id, provider_id, role, direction, received_at) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, now()) ON CONFLICT DO NOTHING`, [rfq.id, id, m.id, m.role, m.direction]);
    }
  }
  const p = SAMPLE_POSSIBLE_RFQ;
  await tx.query(
    `INSERT INTO triage_item (tenant_id, mailbox_id, provider_ref, kind, from_addr, from_name, subject, received_at, reason) VALUES (app_current_tenant(), $1, $2, 'other', $3, $4, $5, now() - interval '3 hours', $6)`,
    [id, p.id, p.from, p.name, p.subject, p.reason]);
  await audit(tx, { actor: 'system:sample', action: 'sample.mailbox_given', entity: 'mailbox', entityId: id, data: { provider: 'sample' } });
  return id;
}
