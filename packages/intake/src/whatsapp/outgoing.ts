import { randomUUID } from 'node:crypto';
import type { Tx } from '@spot/db';
import { openWa, sealWa, waBind } from './keys.ts';
import { retentionDays } from './store.ts';
import { stopRecordOf } from './stops.ts';
import { maySend, mayWriteFree, needDetailsSentence, quotationSentence, followUpSentence, templateStateOf, TEMPLATE_FOLLOW_UP, TEMPLATE_NEED_DETAILS, TEMPLATE_QUOTATION, waDayText, type PartyState, type SendCheck, type TemplateState } from './rules.ts';
import type { WaLineAccess } from './transport.ts';

/**
 * What a person's press needs to put a WhatsApp message on the wire, and what is written after: the number (opened in memory), the line, whether the 24-hour window, the opt-in and the STOP allow it, and the
 * outgoing row. Used by the one Send route (an RFQ draft: the quotation, the need-details and follow-up templates) and by the chat reply route (a person's own words). Never by the webhook or the worker.
 */
export interface SendTarget { partyId: string; number: string; state: PartyState; connectionId: string; phoneNumberId: string; lineOn: boolean; templatesAllowed: boolean; tokenSealed: string | null; /** Meta answered a sync since the token, the number or the account last changed (status not 'pending') */ synced: boolean }

export async function sendTarget(tx: Tx, partyId: string): Promise<SendTarget | null> {
  const p = (await tx.query(
    `SELECT p.id, p.number_sealed, p.number_hmac, p.bsuid, p.last_inbound_at, p.stopped_at, p.opt_in_at, c.id AS connection_id, c.phone_number_id, c.enabled, c.templates_allowed, c.token_sealed, c.purpose, c.status
       FROM wa_party p JOIN whatsapp_connection c ON c.id = p.connection_id AND c.tenant_id = p.tenant_id WHERE p.id = $1`, [partyId])).rows[0];
  if (!p || p.purpose !== 'customer') return null;
  const number = openWa(p.number_sealed, waBind('wa_party', 'number', p.id));
  if (!number) return null;   // a number Meta gave only as a username id cannot be written to here
  // round 5.0: the STOP kept as the number's keyed hash (./stops.ts) counts too, the later of the two: every template check and the reply check read this state
  const kept = await stopRecordOf(tx, { numberHmac: p.number_hmac ?? null, bsuid: p.bsuid ?? null });
  const stoppedAt = [p.stopped_at ? new Date(p.stopped_at) : null, kept?.at ?? null].filter((x): x is Date => !!x).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
  return { partyId: p.id, number, state: { lastInboundAt: p.last_inbound_at, stoppedAt, optInAt: p.opt_in_at }, connectionId: p.connection_id, phoneNumberId: p.phone_number_id, lineOn: p.enabled === true, templatesAllowed: p.templates_allowed !== false, tokenSealed: p.token_sealed ?? null, synced: p.status !== 'pending' };
}

/**
 * The line's token: the one the Admin set on the connection screen, sealed on the line (round 4.5: no setting on the server stands in for it any more). Null: the line cannot send. A line whose token, number
 * or account changed is 'pending' until Meta answers the next sync: nothing goes with an unproven token (W3 4.5).
 */
export function lineAccess(t: Pick<SendTarget, 'connectionId' | 'phoneNumberId' | 'tokenSealed' | 'synced'>, env: NodeJS.ProcessEnv = process.env): WaLineAccess | null {
  if (!t.synced) return null;
  const token = openWa(t.tokenSealed, waBind('whatsapp_connection', 'token', t.connectionId), env);
  return token ? { phoneNumberId: t.phoneNumberId, token } : null;
}

/** May this template (English, decision 52) be sent on the line now: approved, utility, not red, not held (K1). */
export async function templateState(tx: Tx, connectionId: string, name: string): Promise<TemplateState> {
  return templateStateOf((await tx.query(`SELECT status, category, quality, held FROM wa_template WHERE connection_id = $1 AND name = $2 AND language = 'en'`, [connectionId, name])).rows[0]);
}

/** Free text from a person in the chat: only inside the window, never as an answer to the STOP itself. */
export const replyCheck = (t: SendTarget, now: Date): SendCheck => mayWriteFree(t.state, now, t.lineOn);
/** An RFQ draft on WhatsApp: inside the window as a session message; outside it only its approved template, with a recorded opt-in and never after STOP. */
export async function draftCheck(tx: Tx, t: SendTarget, template: string | null, now: Date): Promise<SendCheck> {
  return maySend(t.state, now, { lineOn: t.lineOn, templatesAllowed: t.templatesAllowed, template: template ? await templateState(tx, t.connectionId, template) : 'not_approved' });
}

/** The words of an RFQ draft's template with its parameters (decision 69), as the template will carry them; null for a draft that has none. */
export async function templateWords(tx: Tx, m: { rfq_id: string; id: string; wa_template: string | null }): Promise<{ text: string; params: string[] } | null> {
  const r = (await tx.query(`SELECT r.reference, (SELECT c.name FROM company c WHERE c.id = r.tenant_id) AS company FROM rfq r WHERE r.id = $1`, [m.rfq_id])).rows[0];
  if (!r) return null;
  if (m.wa_template === TEMPLATE_NEED_DETAILS) return { text: needDetailsSentence(r.reference), params: [r.reference] };
  if (m.wa_template === TEMPLATE_QUOTATION) {
    const q = (await tx.query(`SELECT version FROM customer_quote WHERE message_id = $1 ORDER BY version DESC LIMIT 1`, [m.id])).rows[0];
    const number = quotationNumber(r.reference, Number(q?.version ?? 1));
    return { text: quotationSentence(number, r.company), params: [number, r.company] };
  }
  if (m.wa_template === TEMPLATE_FOLLOW_UP) {
    const q = (await tx.query(`SELECT version, to_char(valid_until, 'YYYY-MM-DD') AS valid_until FROM customer_quote WHERE rfq_id = $1 AND status = 'sent' ORDER BY version DESC LIMIT 1`, [m.rfq_id])).rows[0];
    if (!q) return null;
    const number = quotationNumber(r.reference, Number(q.version));
    return { text: followUpSentence(number, q.valid_until), params: [number, waDayText(q.valid_until)] };
  }
  return null;
}
/** The quotation's number as the customer reads it: the RFQ's reference, and its version after the first. */
export const quotationNumber = (reference: string, version: number): string => (version > 1 ? `${reference}-v${version}` : reference);

/**
 * A person's own reply, CLAIMED before it goes (as mail's claim): the outgoing row is written as 'sending' in the same transaction that checked the window and the hourly limit, so two presses at the limit
 * cannot both pass. After Meta answers, the reply route (a person's press, outside this folder) settles it: 'sent' with Meta's id, or 'failed' with a short reason.
 */
export async function claimOutgoing(tx: Tx, a: { partyId: string; text: string; userId: string; contentHash: string; rfqId: string | null; now: Date }): Promise<string> {
  const id = randomUUID();
  const days = await retentionDays(tx);
  await tx.query(
    `INSERT INTO wa_message (id, tenant_id, party_id, direction, kind, body_sealed, status, sent_by, content_hash, rfq_id, at, expires_at)
     VALUES ($1, app_current_tenant(), $2, 'out', 'text', $3, 'sending', $4, $5, $6, $7, $7::timestamptz + make_interval(days => $8))`,
    [id, a.partyId, sealWa(a.text, waBind('wa_message', 'body', id)), a.userId, a.contentHash, a.rfqId, a.now, days]);
  await touchParty(tx, a.partyId, a.now);
  return id;
}

/** The outgoing row, written after Meta took the message: the person who pressed, the hash of what they read, the sealed words, the template's name. Only ever called from a person's press. */
export async function recordOutgoing(tx: Tx, a: { partyId: string; wamid: string; kind: 'text' | 'interactive' | 'template'; text: string; userId: string; template: string | null; contentHash: string; rfqId: string | null; rfqMessageId: string | null; now: Date }): Promise<string> {
  const id = randomUUID();
  const days = await retentionDays(tx);
  await tx.query(
    `INSERT INTO wa_message (id, tenant_id, party_id, direction, wamid, kind, body_sealed, status, sent_by, template_name, content_hash, rfq_id, rfq_message_id, at, expires_at)
     VALUES ($1, app_current_tenant(), $2, 'out', $3, $4, $5, 'sent', $6, $7, $8, $9, $10, $11, $11::timestamptz + make_interval(days => $12))`,
    [id, a.partyId, a.wamid, a.kind, sealWa(a.text, waBind('wa_message', 'body', id)), a.userId, a.template, a.contentHash, a.rfqId, a.rfqMessageId, a.now, days]);
  await touchParty(tx, a.partyId, a.now);
  return id;
}
/** Round 5.0: the number's last message (in or out), from which its 90 days run (./purge.ts). */
const touchParty = (tx: Tx, partyId: string, at: Date) => tx.query(`UPDATE wa_party SET last_message_at = greatest(coalesce(last_message_at, '-infinity'::timestamptz), $2) WHERE id = $1`, [partyId, at]);

/**
 * THE HOURLY LIMIT (the owner's ruling, 8 Dec 2026: "WhatsApp sends get the same hourly limit as the mail Send route"). The mail limit is the company's `send_hourly_cap` (default 30, the Admin's), counted
 * per MAILBOX: every message that mailbox sent or is sending in the last 60 minutes. A person sends mail from their one own mailbox, so in practice it is per person. WhatsApp has no mailbox: the same cap is
 * counted per PERSON on the line (the same rule per channel, not one shared counter): their quotations, templates and replies sent or being sent in the last 60 minutes. A lock per person keeps two presses
 * at the same moment from both passing.
 */
export async function waHourlyCheck(tx: Tx, userId: string, now: Date): Promise<{ ok: true } | { ok: false; cap: number }> {
  const cap = Number((await tx.query(`SELECT send_hourly_cap FROM company_setting`)).rows[0]?.send_hourly_cap ?? 30);
  await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))`, [`wa-send:${userId}`]);
  const used = Number((await tx.query(
    `SELECT (SELECT count(*) FROM wa_message WHERE direction = 'out' AND sent_by = $1 AND status <> 'failed' AND at > $2::timestamptz - interval '60 minutes')
          + (SELECT count(*) FROM rfq_message WHERE channel = 'whatsapp' AND status = 'sending' AND claimed_by = $1 AND claimed_at > $2::timestamptz - interval '60 minutes') AS n`, [userId, now])).rows[0].n);
  return used >= cap ? { ok: false, cap } : { ok: true };
}
