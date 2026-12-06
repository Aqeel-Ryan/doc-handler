import type { Tx } from '@spot/db';
import { addTimeline, audit, recordReview } from '@spot/kernel';
import type { CustomerEmailSource } from './rfq.ts';

/**
 * "Address not confirmed" (owner item 2). The customer's address on an RFQ is confirmed at once only when it was the VERIFIED sender of the mail the RFQ was made from.
 * Any other source (an unverified sender, a forward with or without a header, a plain request from inside, pasted or typed text) waits until a person confirms it: one click,
 * recorded with who and when (audit and timeline). The one send route refuses a quotation, the customer questions and a customer reminder to an address that is not confirmed.
 */
export const CUSTOMER_KINDS = ['quotation', 'customer_questions', 'customer_reminder', 'customer_reply'] as const;
export const isCustomerKind = (k: string): boolean => (CUSTOMER_KINDS as readonly string[]).includes(k);

export interface CustomerAddressView {
  address: string | null;
  source: CustomerEmailSource | null;
  confirmed: boolean;
  confirmedAt: string | null;
  confirmedBy: string | null;   // the person's name; null when it was the verified sender
  /** Written inside an instruction in the text ("send ... to", "cc", "أرسل"): never used as the customer's. */
  mentioned: string[];
}

export function customerAddressView(r: { customer_email: string | null; customer_email_source: string | null; customer_email_confirmed_at: Date | string | null; mentioned_emails: string[] | null }, confirmedByName: string | null): CustomerAddressView {
  const at = r.customer_email_confirmed_at;
  return {
    address: r.customer_email, source: (r.customer_email_source as CustomerEmailSource | null) ?? null, confirmed: !!r.customer_email && !!at,
    confirmedAt: at ? new Date(at).toISOString() : null, confirmedBy: confirmedByName, mentioned: r.mentioned_emails ?? [],
  };
}

export class AddressError extends Error { constructor(readonly code: 'no_address' | 'already_confirmed', message: string) { super(message); } }

/** A person confirms the customer's address (one click). Recorded with who and when. */
export async function confirmCustomerAddress(tx: Tx, rfqId: string, a: { userId: string; actor: string; now?: Date }): Promise<{ address: string; confirmedAt: string }> {
  const r = (await tx.query(`SELECT customer_email, customer_email_confirmed_at, customer_email_source, customer_id FROM rfq WHERE id = $1 FOR UPDATE`, [rfqId])).rows[0];
  if (!r?.customer_email) throw new AddressError('no_address', 'This RFQ has no customer address to confirm.');
  if (r.customer_email_confirmed_at) throw new AddressError('already_confirmed', 'The customer address was already confirmed.');
  const now = a.now ?? new Date();
  await tx.query(`UPDATE rfq SET customer_email_confirmed_at = $2, customer_email_confirmed_by = $3, updated_at = now() WHERE id = $1`, [rfqId, now, a.userId]);
  await addTimeline(tx, { rfqId, actor: a.actor, kind: 'rfq.customer_address_confirmed', data: { address: r.customer_email, source: r.customer_email_source } });
  await audit(tx, { actor: a.actor, action: 'rfq.customer_address_confirmed', entity: 'rfq', entityId: rfqId, data: { address: r.customer_email, source: r.customer_email_source } });
  await recordReview(tx, { kind: 'customer_address', actor: a.actor, field: 'address', rfqId, ctx: r.customer_id ? { type: 'customer', id: r.customer_id as string } : null, systemAnswer: r.customer_email_source ?? 'address', personAnswer: r.customer_email_source ?? 'address', agreed: true });
  return { address: r.customer_email as string, confirmedAt: now.toISOString() };
}

/**
 * The send guard: the first recipient of a customer message that is the RFQ's customer address while that address is not confirmed; null when the message may go.
 * A contact a person picked from the customer list with another address is the person's choice and is not refused here.
 */
export async function unconfirmedCustomerRecipient(tx: Tx, rfqId: string, recipients: string[]): Promise<string | null> {
  const r = (await tx.query(`SELECT lower(customer_email) AS email, customer_email_confirmed_at FROM rfq WHERE id = $1`, [rfqId])).rows[0];
  if (!r?.email || r.customer_email_confirmed_at) return null;
  return recipients.find((x) => x.trim().toLowerCase() === r.email) ?? null;
}

/** The refusal's template; the API sends it with params { address } and the web fills it in, in English or Arabic. */
export const ADDRESS_NOT_CONFIRMED = 'The customer address {address} is not confirmed: it did not come from a verified sender. Confirm it on the RFQ page, then send.';
