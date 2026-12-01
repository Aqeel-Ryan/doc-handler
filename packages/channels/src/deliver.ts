import type { Db } from '@marsa/db';
import { withTenant } from '@marsa/db';
import type { ChannelAdapter } from './adapter.ts';
import type { LinkedPerson } from './identity.ts';
import type { ChannelKind, InboundMessage, Out, SendResult } from './types.ts';

/**
 * WhatsApp's rule: free-form messages only within 24 hours of the person's last message to us. Outside it only a pre-approved template may be
 * sent. Telegram has no such window. A reply to a message that just arrived is inside the window by definition; an alert MARSA starts itself
 * may not be (sendNotice). Replies beyond the free tier are billable by Meta (owner's note, not checked against Meta's current price list), so
 * a template is only used when the window is closed and one is configured (WA_TEMPLATE_NAME); otherwise nothing is sent and the reason is logged.
 */
export const WINDOW_HOURS = 24;
export const windowOpen = (lastInboundAt: Date | null, now: Date): boolean => !!lastInboundAt && now.getTime() - lastInboundAt.getTime() < WINDOW_HOURS * 3_600_000;

export interface Template { name: string; language: string }
export type Delivery = { sent: true; template: boolean; providerMessageId?: string } | { sent: false; reason: 'outside_window_no_template' | 'send_failed'; error?: string };

/** Decides free-form or template for one message, then sends. Never throws. */
export async function deliver(adapter: ChannelAdapter, to: string, out: Out, p: { inWindow: boolean; template: Template | null; templateParams?: string[] }, log: (m: string) => void = console.log): Promise<Delivery> {
  if (adapter.kind === 'whatsapp' && !p.inWindow && out.kind !== 'template') {
    if (!p.template) { log('whatsapp: not sent: outside the 24-hour window and no template is configured (WA_TEMPLATE_NAME)'); return { sent: false, reason: 'outside_window_no_template' }; }
    const r = await adapter.send(to, { kind: 'template', name: p.template.name, language: p.template.language, params: p.templateParams ?? [] }, { audience: 'person' });
    return r.ok ? { sent: true, template: true, providerMessageId: r.providerMessageId } : { sent: false, reason: 'send_failed', error: r.error };
  }
  const r: SendResult = await adapter.send(to, out, { audience: 'person' });
  return r.ok ? { sent: true, template: out.kind === 'template', providerMessageId: r.providerMessageId } : { sent: false, reason: 'send_failed', error: r.error };
}

/** Records a message in the chat log (the log is append-only for the app; a repeat of a provider id is ignored). */
export async function logMessage(db: Db, p: LinkedPerson, direction: 'in' | 'out', providerMessageId: string | null, body: unknown, status: 'received' | 'sent' | 'failed', extra: { error?: string; shipmentId?: string | null } = {}): Promise<void> {
  await withTenant(db, p.tenantId, (tx) => tx.query(
    `INSERT INTO channel_message (tenant_id, person_channel_id, kind, direction, provider_message_id, body, status, error, shipment_id)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING`,
    [p.personChannelId, p.kind as ChannelKind, direction, providerMessageId, JSON.stringify(body), status, extra.error ?? null, extra.shipmentId ?? null]));
}

/** Replies to a message that has just arrived, in order. */
export async function replyTo(db: Db, adapter: ChannelAdapter, msg: InboundMessage, person: LinkedPerson | null, outs: Out[], opts: { now: Date; template: Template | null; log?: (m: string) => void }): Promise<void> {
  const inWindow = windowOpen(msg.at, opts.now);
  for (const out of outs) {
    const d = await deliver(adapter, msg.replyTo, out, { inWindow, template: opts.template, templateParams: [] }, opts.log);
    if (person) await logMessage(db, person, 'out', d.sent ? d.providerMessageId ?? null : null, out, d.sent ? 'sent' : 'failed', d.sent ? {} : { error: d.reason }).catch(() => undefined);
  }
}

/**
 * A message MARSA starts itself to a linked person (an alert): inside the window it goes as written; outside it only as the template (with the
 * text as its one parameter), and without a template it is not sent. Only ever to the person's own bound address.
 */
export async function sendNotice(db: Db, adapter: ChannelAdapter, person: LinkedPerson, text: string, opts: { now: Date; template: Template | null; log?: (m: string) => void }): Promise<Delivery> {
  const last = await withTenant(db, person.tenantId, async (tx) => (await tx.query(`SELECT last_inbound_at FROM person_channel WHERE id = $1 AND verified_at IS NOT NULL`, [person.personChannelId])).rows[0]?.last_inbound_at as Date | null | undefined);
  const d = await deliver(adapter, adapter.kind === 'whatsapp' ? person.address : person.address, { kind: 'text', text }, { inWindow: windowOpen(last ?? null, opts.now), template: opts.template, templateParams: [text.slice(0, 200)] }, opts.log);
  await logMessage(db, person, 'out', d.sent ? d.providerMessageId ?? null : null, { type: 'text', text }, d.sent ? 'sent' : 'failed', d.sent ? {} : { error: d.reason }).catch(() => undefined);
  return d;
}
