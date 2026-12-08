import type { Tx } from '@spot/db';
import { audit, saveChoice, waAlertKey } from '@spot/kernel';
import { maskedNumber, numberHmac, openWa, sealWa, waBind } from '../whatsapp/keys.ts';
import { FAILED_TRIES_PER_HOUR, IDLE_DAYS, LINK_CODE_MINUTES, linkCodeHash, MAY_LINK_SQL, newLinkCode } from './rules.ts';
import { kindsFor, STAFF_KINDS } from './templates.ts';

/**
 * WHO IS ON THE STAFF LINE (decision 67; WHATSAPP-RECONCILE 4.4 step 1). A coordinator or a Manager makes a one-time code on their account page and sends it from their phone to the staff number; that number
 * is then linked to them: sealed (WA key ring) and found by a keyed hash, as a customer's number on the customer line. An unlinked number gets NO reply, ever; a wrong, used or expired code gets none
 * either (the failed tries are counted, 5 an hour). Unlinking, deactivation, a role that may no longer link and 90 idle days all remove the link and the stored number.
 */
export interface StaffLine { id: string; phoneNumberId: string; enabled: boolean; templatesAllowed: boolean; tokenSealed: string | null; lastFour: string | null; /** Meta answered a sync since the token, the number or the account last changed */ synced: boolean }
const lineOf = (r: Record<string, any>): StaffLine => ({ id: r.id, phoneNumberId: r.phone_number_id, enabled: r.enabled === true, templatesAllowed: r.templates_allowed !== false, tokenSealed: r.token_sealed ?? null, lastFour: r.last_four ?? null, synced: r.status !== 'pending' });
/** The company's staff line (the Admin connects it; round 4.5 builds the screen), or null. */
export async function staffLine(tx: Tx): Promise<StaffLine | null> {
  const r = (await tx.query(`SELECT * FROM whatsapp_connection WHERE purpose = 'staff'`)).rows[0];
  return r ? lineOf(r) : null;
}

export interface Identity { id: string; userId: string; connectionId: string; number: string; lastInboundAt: Date | null; stoppedAt: Date | null; linkedAt: Date; role: string; alsoCoordinator: boolean; language: 'en' | 'ar'; displayName: string }

/** A one-time code for this person (only its hash is kept; an earlier unused code of theirs stops working). The caller has checked the person may link. */
export async function makeLinkCode(tx: Tx, userId: string, now: Date): Promise<{ code: string; expiresAt: Date }> {
  const code = newLinkCode();
  const expiresAt = new Date(now.getTime() + LINK_CODE_MINUTES * 60_000);
  await tx.query(`DELETE FROM whatsapp_link_code WHERE user_id = $1 AND used_at IS NULL`, [userId]);
  await tx.query(`INSERT INTO whatsapp_link_code (tenant_id, user_id, code_hash, created_at, expires_at) VALUES (app_current_tenant(), $1, $2, $3, $4)`, [userId, linkCodeHash(code), now, expiresAt]);
  await audit(tx, { actor: `user:${userId}`, action: 'whatsapp.link_code_made', entity: 'user', entityId: userId, data: { minutes: LINK_CODE_MINUTES } });
  return { code, expiresAt };
}

/**
 * A code sent from a number to the staff line. Linked: the number is sealed on the person's row (one number per person; a number linked before to someone else is moved). Otherwise null and a failed try is
 * counted; past 5 tries an hour from that number nothing is looked at. The caller answers ONLY a linked result.
 */
export async function redeemLinkCode(tx: Tx, line: StaffLine, number: string, code: string, now: Date): Promise<{ userId: string; displayName: string } | null> {
  const hmac = numberHmac(number);
  const tries = Number((await tx.query(`SELECT count(*)::int AS n FROM whatsapp_link_try WHERE number_hmac = $1 AND at > $2::timestamptz - interval '1 hour'`, [hmac, now])).rows[0].n);
  const fail = async () => { await tx.query(`INSERT INTO whatsapp_link_try (tenant_id, connection_id, number_hmac, at) VALUES (app_current_tenant(), $1, $2, $3)`, [line.id, hmac, now]); return null; };
  if (tries >= FAILED_TRIES_PER_HOUR) return fail();
  const c = (await tx.query(
    `SELECT c.id, c.user_id, u.display_name FROM whatsapp_link_code c JOIN app_user u ON u.id = c.user_id AND u.tenant_id = c.tenant_id JOIN company_setting s ON s.tenant_id = c.tenant_id
      WHERE c.code_hash = $1 AND c.used_at IS NULL AND c.expires_at > $2 AND ${MAY_LINK_SQL} FOR UPDATE OF c`, [linkCodeHash(code), now])).rows[0];
  if (!c) return fail();
  await tx.query(`UPDATE whatsapp_link_code SET used_at = $2 WHERE id = $1`, [c.id, now]);
  await tx.query(`DELETE FROM whatsapp_identity WHERE user_id = $1 OR (connection_id = $2 AND number_hmac = $3)`, [c.user_id, line.id, hmac]);
  const id = (await tx.query(`SELECT gen_random_uuid() AS id`)).rows[0].id as string;
  await tx.query(
    `INSERT INTO whatsapp_identity (id, tenant_id, user_id, connection_id, number_sealed, number_hmac, linked_at, last_inbound_at) VALUES ($1, app_current_tenant(), $2, $3, $4, $5, $6, $6)`,
    [id, c.user_id, line.id, sealWa(number, waBind('whatsapp_identity', 'number', id)), hmac, now]);
  await audit(tx, { actor: `user:${c.user_id}`, action: 'whatsapp.linked', entity: 'user', entityId: c.user_id, data: { line: line.id } });
  return { userId: c.user_id, displayName: c.display_name };
}

/** The linked person of a number on the line, re-read now: active and still allowed a staff line (role, Managers switch), and not idle 90 days. Anything else removes the link (and the number) and is null. */
export async function identityByNumber(tx: Tx, connectionId: string, hmac: string, now: Date): Promise<Identity | null> {
  const r = (await tx.query(
    `SELECT i.*, u.role, u.also_coordinator, u.language, u.display_name, u.status, ${MAY_LINK_SQL} AS may
       FROM whatsapp_identity i JOIN app_user u ON u.id = i.user_id AND u.tenant_id = i.tenant_id JOIN company_setting s ON s.tenant_id = i.tenant_id
      WHERE i.connection_id = $1 AND i.number_hmac = $2`, [connectionId, hmac])).rows[0];
  if (!r) return null;
  const idle = now.getTime() - new Date(r.last_inbound_at ?? r.linked_at).getTime() > IDLE_DAYS * 86_400_000;
  if (!r.may || idle) { await removeIdentity(tx, r.user_id, 'system:whatsapp', idle ? 'idle' : r.status !== 'active' ? 'deactivated' : 'may_not_link'); return null; }
  return identityOf(r);
}
/** The person's own link, re-read the same way; null when they have none (or may no longer have one). */
export async function identityOfUser(tx: Tx, userId: string, now: Date): Promise<Identity | null> {
  const r = (await tx.query(`SELECT number_hmac, connection_id FROM whatsapp_identity WHERE user_id = $1`, [userId])).rows[0];
  return r ? identityByNumber(tx, r.connection_id, r.number_hmac, now) : null;
}
function identityOf(r: Record<string, any>): Identity | null {
  const number = openWa(r.number_sealed, waBind('whatsapp_identity', 'number', r.id));
  if (!number) return null;
  return { id: r.id, userId: r.user_id, connectionId: r.connection_id, number, lastInboundAt: r.last_inbound_at ?? null, stoppedAt: r.stopped_at ?? null, linkedAt: r.linked_at, role: r.role, alsoCoordinator: r.also_coordinator === true && r.role === 'owner', language: r.language === 'ar' ? 'ar' : 'en', displayName: r.display_name };
}

/** Unlink: the link and the stored number go; the person's answers about the updates stay (they apply again after a new link). */
export async function removeIdentity(tx: Tx, userId: string, actor: string, why: 'unlinked' | 'deactivated' | 'idle' | 'may_not_link' | 'by_message'): Promise<boolean> {
  const r = await tx.query(`DELETE FROM whatsapp_identity WHERE user_id = $1`, [userId]);
  await tx.query(`UPDATE wa_staff_out SET status = 'dropped', reason = 'unlinked' WHERE user_id = $1 AND status = 'queued'`, [userId]);
  if (r.rowCount) await audit(tx, { actor, action: 'whatsapp.unlinked', entity: 'user', entityId: userId, data: { why } });
  return !!r.rowCount;
}

/** STOP pauses alert copies; START lets them go again (only the kinds the person switched on in MARSA). The person's 24-hour window is kept either way. */
export async function setStopped(tx: Tx, identityId: string, stopped: boolean, now: Date): Promise<void> {
  await tx.query(`UPDATE whatsapp_identity SET stopped_at = $2 WHERE id = $1`, [identityId, stopped ? now : null]);
}
/**
 * Round 5.0 (decision 51): the update questions are asked once per link: right after a new link, or (W3 5.0) for a link made before round 5.0, after the answer to the person's next message. True only the
 * first time (the caller then asks); a later call is false. Only kinds still unanswered are asked.
 */
export async function markUpdatesAsked(tx: Tx, userId: string, now: Date): Promise<boolean> {
  return !!(await tx.query(`UPDATE whatsapp_identity SET updates_asked_at = $2 WHERE user_id = $1 AND updates_asked_at IS NULL RETURNING id`, [userId, now])).rowCount;
}
/** The person wrote: the 24-hour window runs from now, and the link is not idle. */
export async function touchIdentity(tx: Tx, identityId: string, at: Date): Promise<void> {
  await tx.query(`UPDATE whatsapp_identity SET last_inbound_at = greatest(coalesce(last_inbound_at, '-infinity'::timestamptz), $2) WHERE id = $1`, [identityId, at]);
}

/**
 * The person's WhatsApp updates, for their role's kinds only (round 5.0, decision 51): each is an ask-once choice (wa_alert_<kind>, packages/kernel/src/choices.ts), on or off, OFF until answered. Asked on
 * WhatsApp right after the link (./ask.ts); changed through Aqeel, or on the account page while Aqeel is off. (Until round 5.0 these were rows of whatsapp_alert_pref: migration 0073 copied them over.)
 */
export async function alertPrefs(tx: Tx, userId: string, who: { role: string; alsoCoordinator?: boolean }): Promise<Array<{ kind: string; on: boolean; answered: boolean }>> {
  const kinds = kindsFor(who);
  const saved = new Map((await tx.query(`SELECT key, value FROM user_choice WHERE user_id = $1 AND key = ANY($2::text[])`, [userId, kinds.map(waAlertKey)])).rows.map((r) => [r.key as string, r.value as string]));
  return kinds.map((kind) => { const v = saved.get(waAlertKey(kind)); return { kind, on: v === 'on', answered: v === 'on' || v === 'off' }; });
}
/** One update on or off: the same saveChoice as every ask-once answer (the audit holds the key and the value only). The caller checks the kind is the person's and that the change may be made here. */
export async function setAlertPref(tx: Tx, userId: string, kind: string, on: boolean, now: Date): Promise<void> {
  if (!STAFF_KINDS.includes(kind)) throw new Error('not a staff-line kind');
  // the time is the answer's: only an alert raised after it is copied (dispatch.ts)
  await saveChoice(tx, { userId, key: waAlertKey(kind), value: on ? 'on' : 'off', actor: `user:${userId}`, at: now });
}

/**
 * What the account page shows: the line (last four digits only), the person's link (the last four of their number), and their updates. `changeHere`: the updates are switched on the account page ONLY while
 * Aqeel is off for the company (decision 51; the owner, 9 Dec 2026); while Aqeel is on they are changed by asking Aqeel, and the page shows no switches (decision 18: not shown in settings).
 */
export async function staffState(tx: Tx, userId: string, who: { role: string; alsoCoordinator?: boolean }, now: Date) {
  const line = await staffLine(tx);
  const me = await identityOfUser(tx, userId, now);
  const aqeelOn = (await tx.query(`SELECT aqeel_enabled FROM company_setting`)).rows[0]?.aqeel_enabled !== false;
  return {
    line: line ? { ready: line.enabled, lastFour: line.lastFour } : null,
    linked: me ? { number: maskedNumber(me.number), linkedAt: new Date(me.linkedAt).toISOString(), stopped: !!me.stoppedAt } : null,
    changeHere: !aqeelOn,
    alerts: aqeelOn ? [] : (await alertPrefs(tx, userId, who)).map(({ kind, on }) => ({ kind, on })),
  };
}
