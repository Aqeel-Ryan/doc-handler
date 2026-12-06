import type { Tx } from '@spot/db';
import { noteAppliedEdit, senderRef, type Scope } from '@spot/kernel';
import { emailDomain, isFreeMailDomain } from '../read/index.ts';

/**
 * WHERE THE WORDS OF AN RFQ CAME FROM, for the learning (docs/plans/LEARNING.md 3.2: "sender (contact email or domain)"). The sender's company domain; for a public webmail address the whole address. Stored only as a
 * keyed hash (never the address). `from` says which address: the verified customer's (`customer`) or the colleague who asked inside the company (`requester`, falling back to the customer's).
 */
export async function senderScope(tx: Tx, rfqId: string, from: 'customer' | 'requester', o: { create?: boolean } = { create: true }): Promise<Scope | null> {
  const r = (await tx.query(`SELECT customer_email, requested_by_email FROM rfq WHERE id = $1`, [rfqId])).rows[0] as { customer_email: string | null; requested_by_email: string | null } | undefined;
  const email = (from === 'requester' ? r?.requested_by_email ?? r?.customer_email : r?.customer_email ?? r?.requested_by_email)?.trim().toLowerCase();
  if (!email || !email.includes('@')) return null;
  const d = emailDomain(email);
  const key = d && !isFreeMailDomain(d) ? d : email;
  const ref = await senderRef(tx, key, o);
  return ref ? { type: 'sender', ref } : null;
}

/**
 * A later edit of a value a recommendation put on the RFQ is a correction (decision 46): the customer's name, the goods. (The customer pick, the places and the container type are caught where they change:
 * `pickCustomer`, `updateLane`.) Each does nothing unless the server really applied a recommendation to that target on that RFQ.
 */
export async function noteCustomerNameEdit(tx: Tx, actor: string, customerId: string, name: string): Promise<void> {
  for (const r of (await tx.query(`SELECT id FROM rfq WHERE customer_id = $1`, [customerId])).rows) await noteAppliedEdit(tx, { actor, rfqId: r.id as string, target: 'customer_name', value: name });
}
export async function noteGoodsEdit(tx: Tx, actor: string, rfqId: string, goods: string | null | undefined): Promise<void> {
  if (typeof goods === 'string' && goods.trim()) await noteAppliedEdit(tx, { actor, rfqId, target: 'image.goods', value: goods });
}
