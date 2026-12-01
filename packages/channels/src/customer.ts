import type { Db } from '@marsa/db';
import type { ApprovalGrant } from '@marsa/kernel';
import type { ChannelAdapter } from './adapter.ts';
import type { Out } from './types.ts';
import { windowOpen, type Template } from './deliver.ts';

/**
 * WhatsApp to a CUSTOMER (an outside party). Three rules, each enforced here or at the one route that uses this:
 *   1. Sending is OFF until the company's Meta business verification is done and an Owner switches it on (WA_CUSTOMER_SENDING=on). Drafts can be made; nothing leaves.
 *   2. Every message needs a person's approval of exactly that text, through the ApprovalGate (the adapter refuses without a grant, and refuses Telegram whatever the grant says).
 *   3. WhatsApp's 24-hour rule: free text only within 24 hours of the customer's last message to us; otherwise only the approved template (WA_TEMPLATE_NAME), with the text as
 *      its one parameter; with no template configured the message is NOT sent.
 * Telegram is never a customer channel.
 */
export const CUSTOMER_SENDING_OFF = 'Sending WhatsApp messages to customers is switched off until your Meta business verification is complete. Nothing was sent. Email the customer instead, or ask your Owner when it will be on.';
export const customerSendingOn = (env: NodeJS.ProcessEnv = process.env) => env.WA_CUSTOMER_SENDING === 'on';

export type CustomerPlan = { mode: 'text' } | { mode: 'template'; template: Template } | { mode: 'blocked'; reason: string };

export function planCustomerMessage(p: { lastInboundAt: Date | null; now: Date; template: Template | null }): CustomerPlan {
  if (windowOpen(p.lastInboundAt, p.now)) return { mode: 'text' };
  if (p.template) return { mode: 'template', template: p.template };
  return { mode: 'blocked', reason: 'The customer has not written to us in the last 24 hours, and no approved message template is set up (WA_TEMPLATE_NAME). WhatsApp does not allow a free-form message then.' };
}

/** A template parameter may not hold new lines or tabs, or more than four spaces in a row, and is limited in length. */
export const templateText = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, 900);

export type CustomerDelivery = { sent: true; template: boolean; providerMessageId?: string } | { sent: false; error: string };

/** Sends one approved message. The grant is required by the adapter (kind whatsapp_external or customer_notification). Never throws. */
export async function sendToCustomer(adapter: ChannelAdapter, to: string, body: string, plan: CustomerPlan, grant: ApprovalGrant): Promise<CustomerDelivery> {
  if (adapter.kind !== 'whatsapp') return { sent: false, error: 'Customers are reached by WhatsApp or email only.' };
  if (plan.mode === 'blocked') return { sent: false, error: plan.reason };
  const out: Out = plan.mode === 'template' ? { kind: 'template', name: plan.template.name, language: plan.template.language, params: [templateText(body)] } : { kind: 'text', text: body };
  const r = await adapter.send(to, out, { audience: 'external', grant });
  return r.ok ? { sent: true, template: plan.mode === 'template', providerMessageId: r.providerMessageId } : { sent: false, error: r.error ?? 'send failed' };
}

/** A customer wrote to our business number: their 24-hour window opens. Only the number and the time are kept. */
export async function noteCustomerInbound(db: Db, address: string, at: Date): Promise<void> {
  if (!/^\+[1-9][0-9]{6,14}$/.test(address)) return;
  await db.query(`INSERT INTO customer_whatsapp_window (address, last_inbound_at) VALUES ($1, $2) ON CONFLICT (address) DO UPDATE SET last_inbound_at = GREATEST(customer_whatsapp_window.last_inbound_at, EXCLUDED.last_inbound_at)`, [address, at]);
  if (Math.random() < 0.01) await db.query(`DELETE FROM customer_whatsapp_window WHERE last_inbound_at < now() - interval '3 days'`).catch(() => undefined);
}
export async function customerWindow(db: Db, address: string): Promise<Date | null> {
  return ((await db.query(`SELECT last_inbound_at FROM customer_whatsapp_window WHERE address = $1`, [address])).rows[0]?.last_inbound_at as Date | undefined) ?? null;
}
