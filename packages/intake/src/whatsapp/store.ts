import { randomUUID } from 'node:crypto';
import { withoutTenant, type Db, type Tx } from '@spot/db';
import { audit } from '@spot/kernel';
import { numberHmac, openWa, sealWa, waBind } from './keys.ts';
import { keyHash } from './signature.ts';
import { stopOf } from './rules.ts';
import { recordStopHash, stopRecordOf } from './stops.ts';
import type { WaEvent, WaInbound, WaTemplateUpdate } from './payload.ts';

/**
 * WHAT THE WEBHOOK WRITES (WHATSAPP-RECONCILE 4.3 step 2). Inbound messages only: an outgoing row is written by a person's press alone (the Send route, the chat reply route), never here (tested:
 * packages/intake/test/whatsapp-store.db.test.ts "no outbound row"). Each message is one row whose text is SEALED; Meta's message id makes a second delivery change nothing. A STOP is applied at once, here,
 * so no template can go after it even before the worker sorts the chat. A status updates our own outgoing message; an edit replaces the sealed text and a deletion ("revoke") removes it. Nothing is ever sent
 * back: no reply, no read receipt, no typing indicator (decisions 5 and 31).
 */
export interface Line { id: string; tenantId: string; phoneNumberId: string; enabled: boolean; templatesAllowed: boolean; appSecretSealed: string | null; status: string; purpose: 'customer' | 'staff' }

/** The company and line of a webhook key, read before the company is known (the registry holds only the key's hash). */
export async function lineOfKey(db: Db, key: string): Promise<{ tenantId: string; connectionId: string } | null> {
  if (!/^[A-Za-z0-9_-]{24,128}$/.test(key)) return null;
  const r = await withoutTenant(db, async (tx) => (await tx.query(`SELECT tenant_id, connection_id FROM whatsapp_registry WHERE key_hash = $1`, [keyHash(key)])).rows[0]);
  return r ? { tenantId: r.tenant_id as string, connectionId: r.connection_id as string } : null;
}

const lineOf = (r: Record<string, any>): Line => ({ id: r.id, tenantId: r.tenant_id, phoneNumberId: r.phone_number_id, enabled: r.enabled === true, templatesAllowed: r.templates_allowed !== false, appSecretSealed: r.app_secret_sealed ?? null, status: r.status, purpose: r.purpose === 'staff' ? 'staff' : 'customer' });
export async function loadLine(tx: Tx, connectionId: string): Promise<Line | null> {
  const r = (await tx.query(`SELECT * FROM whatsapp_connection WHERE id = $1`, [connectionId])).rows[0];
  return r ? lineOf(r) : null;
}
/** The company's customer line, or null. */
export async function customerLine(tx: Tx): Promise<Line | null> {
  const r = (await tx.query(`SELECT * FROM whatsapp_connection WHERE purpose = 'customer'`)).rows[0];
  return r ? lineOf(r) : null;
}
/** The app secret the line's signatures are checked with: the one the Admin set on the connection screen, sealed on the line (round 4.5: no server setting stands in for it). Null: nothing is accepted. */
export function appSecretOf(line: Pick<Line, 'id' | 'appSecretSealed'>, env: NodeJS.ProcessEnv = process.env): string | null {
  return openWa(line.appSecretSealed, waBind('whatsapp_connection', 'app_secret', line.id), env);
}

/** The retention days the Admin set (decision 33: 7 to 90, default 30). */
export async function retentionDays(tx: Tx): Promise<number> {
  const d = Number((await tx.query(`SELECT whatsapp_retention_days FROM company_setting`)).rows[0]?.whatsapp_retention_days ?? 30);
  return Math.min(90, Math.max(7, Number.isFinite(d) ? d : 30));
}

/** The party (customer number) of an inbound message: found by the number's keyed hash (or the username id), else made. The number and the profile name are sealed. */
async function partyFor(tx: Tx, line: Line, m: WaInbound): Promise<string> {
  const hmac = m.from ? numberHmac(m.from) : null;
  const found = (await tx.query(
    hmac ? `SELECT id FROM wa_party WHERE connection_id = $1 AND number_hmac = $2` : `SELECT id FROM wa_party WHERE connection_id = $1 AND number_hmac IS NULL AND bsuid = $2`, [line.id, hmac ?? m.bsuid])).rows[0];
  if (found) {
    if (m.profileName) await tx.query(`UPDATE wa_party SET profile_name_sealed = $2 WHERE id = $1`, [found.id, sealWa(m.profileName, waBind('wa_party', 'profile_name', found.id))]);
    if (m.bsuid) await tx.query(`UPDATE wa_party SET bsuid = coalesce(bsuid, $2) WHERE id = $1`, [found.id, m.bsuid]);
    return found.id as string;
  }
  const id = randomUUID();
  // round 5.0: a number that said STOP before (kept as its keyed hash only, ./stops.ts) starts stopped, even when its earlier row was deleted or it was never held
  const stopped = await stopRecordOf(tx, { numberHmac: hmac, bsuid: m.bsuid });
  const ins = await tx.query(
    `INSERT INTO wa_party (id, tenant_id, connection_id, number_sealed, number_hmac, bsuid, profile_name_sealed, stopped_at, stop_unsure) VALUES ($1, app_current_tenant(), $2, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING RETURNING id`,
    [id, line.id, m.from ? sealWa(m.from, waBind('wa_party', 'number', id)) : null, hmac, m.bsuid, m.profileName ? sealWa(m.profileName, waBind('wa_party', 'profile_name', id)) : null, stopped?.at ?? null, stopped?.unsure ?? false]);
  if (ins.rowCount) return id;
  return partyFor(tx, line, m);   // made at the same moment by another delivery: read it
}

/**
 * A STOP on a number: recorded at once, no template from then on, NOTHING sent back (decision 5). An unsure reading is applied too (the safe direction) and flagged for a person. Round 5.0: kept ALSO as the
 * number's keyed hash (./stops.ts), which outlives the number's row.
 */
async function applyStop(tx: Tx, partyId: string, at: Date, stop: 'stop' | 'unsure'): Promise<void> {
  // never backwards: a late, older STOP does not move the stop before a newer one; and a definite stop is never lowered to unsure (only a definite one clears the flag)
  const p = (await tx.query(
    `UPDATE wa_party SET stopped_at = greatest(coalesce(stopped_at, '-infinity'::timestamptz), $2), stop_unsure = CASE WHEN stopped_at IS NULL THEN $3 ELSE stop_unsure AND $3 END WHERE id = $1 RETURNING number_hmac, bsuid`,
    [partyId, at, stop === 'unsure'])).rows[0];
  if (p) await recordStopHash(tx, { numberHmac: p.number_hmac ?? null, bsuid: p.bsuid ?? null }, at, stop);
  await audit(tx, { actor: 'system:whatsapp', action: 'whatsapp.stop', entity: 'wa_party', entityId: partyId, data: { unsure: stop === 'unsure' } });
}

/**
 * While the line is SWITCHED OFF no customer message is kept and no number is made, but a STOP from a number we already hold is still applied (W3 review 4.3, blocking): otherwise an opt-in recorded
 * before, then a STOP sent while the line was off, would let a template go once the line is on again. The number is found by its keyed hash (or the username id) only; no text is stored.
 * Round 5.0 (the owner, 9 Dec 2026): a STOP from a number NOT yet held is recorded too, as its keyed hash only (./stops.ts): when that number writes later, it starts stopped.
 */
export async function applyStopsWhileOff(tx: Tx, line: Line, events: WaEvent[]): Promise<number> {
  let n = 0;
  for (const e of events) {
    // a message we already hold, edited to read STOP while the line is off: the stop goes on its number (the edited words are not kept)
    if (e.type === 'edit') {
      const stop = stopOf(e.text);
      if (!stop) continue;
      const m = (await tx.query(`SELECT party_id, kind FROM wa_message WHERE wamid = $1 AND direction = 'in'`, [e.wamid])).rows[0];
      if (!m || m.kind !== 'text') continue;
      await applyStop(tx, m.party_id as string, e.at, stop);
      n++;
      continue;
    }
    if (e.type !== 'message' || e.kind !== 'text') continue;
    const stop = stopOf(e.text);
    if (!stop) continue;
    const hmac = e.from ? numberHmac(e.from) : null;
    const p = (await tx.query(
      hmac ? `SELECT id FROM wa_party WHERE connection_id = $1 AND number_hmac = $2` : `SELECT id FROM wa_party WHERE connection_id = $1 AND number_hmac IS NULL AND bsuid = $2`, [line.id, hmac ?? e.bsuid])).rows[0];
    if (p) await applyStop(tx, p.id as string, e.at, stop);
    else if (await recordStopHash(tx, { numberHmac: hmac, bsuid: e.bsuid }, e.at, stop)) await audit(tx, { actor: 'system:whatsapp', action: 'whatsapp.stop_kept', entity: 'company', entityId: null, data: { unsure: stop === 'unsure', held: false } });
    else continue;
    n++;
  }
  return n;
}

export interface Saved { saved: number; duplicates: number; statuses: number; orphans: number; changes: number; stops: number; templates: number }
const STATUS_ORDER: Record<string, number> = { sending: 0, sent: 1, delivered: 2, read: 3, failed: 4 };

/** Saves one webhook's events for one line. Runs in the company's transaction; the webhook answers 200 only after it committed (Meta retries otherwise). */
export async function saveEvents(tx: Tx, line: Line, events: WaEvent[], now: Date): Promise<Saved> {
  const out: Saved = { saved: 0, duplicates: 0, statuses: 0, orphans: 0, changes: 0, stops: 0, templates: 0 };
  const days = await retentionDays(tx);
  for (const e of events) {
    if (e.type === 'message') {
      const partyId = await partyFor(tx, line, e);
      const id = randomUUID();
      const stop = e.kind === 'text' ? stopOf(e.text) : null;
      const r = await tx.query(
        `INSERT INTO wa_message (id, tenant_id, party_id, direction, wamid, kind, body_sealed, media_mime, media_size, status, reply_to_wamid, button_id, at, expires_at, sorted, sorted_at)
         VALUES ($1, app_current_tenant(), $2, 'in', $3, $4, $5, $6, $7, 'received', $8, $9, $10, $10::timestamptz + make_interval(days => $11), $12, $13)
         ON CONFLICT (tenant_id, wamid) WHERE wamid IS NOT NULL DO NOTHING RETURNING id`,
        [id, partyId, e.wamid, e.kind, e.text ? sealWa(e.text, waBind('wa_message', 'body', id)) : null, e.media?.mime && /^[a-z]+\/[A-Za-z0-9.+_-]{1,80}$/.test(e.media.mime) ? e.media.mime : null, e.media?.size ?? null,
          e.replyTo, e.buttonId, e.at, days, stop ? 'stop' : null, stop ? now : null]);
      if (!r.rowCount) { out.duplicates++; continue; }
      out.saved++;
      // a photo, document or voice note (the owner's ruling, 8 Dec 2026): noted here, downloaded, scanned and sealed by the worker; kept for the same days as the text
      if (e.media?.id) await tx.query(
        `INSERT INTO wa_media (tenant_id, message_id, meta_media_id, declared_mime, size, expires_at) VALUES (app_current_tenant(), $1, $2, $3, $4, $5::timestamptz + make_interval(days => $6))`,
        [id, e.media.id, e.media.mime && /^[a-z]+\/[A-Za-z0-9.+_-]{1,80}$/.test(e.media.mime) ? e.media.mime : null, e.media.size, e.at, days]);
      // the 24-hour window runs from the customer's latest message
      await tx.query(`UPDATE wa_party SET last_inbound_at = greatest(coalesce(last_inbound_at, '-infinity'::timestamptz), $2), last_message_at = greatest(coalesce(last_message_at, '-infinity'::timestamptz), $2) WHERE id = $1`, [partyId, e.at]);
      if (stop) { await applyStop(tx, partyId, e.at, stop); out.stops++; }
    } else if (e.type === 'status') {
      // our own outgoing message only; a status never moves backwards (a late "sent" after "read" changes nothing)
      const r = await tx.query(
        `UPDATE wa_message SET status = $2, error = CASE WHEN $2 = 'failed' THEN $3 ELSE error END
          WHERE wamid = $1 AND direction = 'out' AND (CASE status WHEN 'sending' THEN 0 WHEN 'sent' THEN 1 WHEN 'delivered' THEN 2 WHEN 'read' THEN 3 ELSE 4 END) < $4 RETURNING id`,
        [e.wamid, e.status, e.error, STATUS_ORDER[e.status]]);
      if (r.rowCount) out.statuses++;
      else if (!(await tx.query(`SELECT 1 FROM wa_message WHERE wamid = $1`, [e.wamid])).rowCount) out.orphans++;
    } else if (e.type === 'edit' || e.type === 'revoke') {
      const m = (await tx.query(`SELECT id, party_id, kind FROM wa_message WHERE wamid = $1 AND direction = 'in'`, [e.wamid])).rows[0];
      if (!m) { out.orphans++; continue; }
      if (e.type === 'revoke') {
        await tx.query(`UPDATE wa_message SET body_sealed = NULL, revoked_at = $2 WHERE id = $1`, [m.id, e.at]);
        await tx.query(`UPDATE wa_media SET status = 'deleted', reason = 'The customer deleted the message.' WHERE message_id = $1 AND status IN ('pending', 'stored')`, [m.id]);   // its file goes at the next purge pass
      }
      else {
        await tx.query(`UPDATE wa_message SET body_sealed = $2, edited_at = $3 WHERE id = $1 AND revoked_at IS NULL`, [m.id, e.text ? sealWa(e.text, waBind('wa_message', 'body', m.id)) : null, e.at]);
        // a message edited to read STOP is a stop, by the same rule as a new one (W3 review 4.3)
        const stop = m.kind === 'text' ? stopOf(e.text) : null;
        if (stop) { await applyStop(tx, m.party_id as string, e.at, stop); await tx.query(`UPDATE wa_message SET sorted = coalesce(sorted, 'stop'), sorted_at = coalesce(sorted_at, $2) WHERE id = $1`, [m.id, e.at]); out.stops++; }
      }
      out.changes++;
    } else if (e.type === 'template') {
      await applyTemplate(tx, line.id, e);
      out.templates++;
    } else if (e.type === 'account') {
      // a restriction switches template sending off until the Admin looks (the safe direction); a line waiting for its sync stays 'pending' (the restriction is kept in templates_allowed)
      await tx.query(`UPDATE whatsapp_connection SET last_account_update_at = $2, templates_allowed = CASE WHEN $3 THEN false ELSE templates_allowed END, status = CASE WHEN $3 AND status <> 'pending' THEN 'restricted' ELSE status END WHERE id = $1`, [line.id, now, e.restricted]);
    }
  }
  await tx.query(`UPDATE whatsapp_connection SET last_webhook_at = $2 WHERE id = $1`, [line.id, now]);
  return out;
}

/**
 * K1 (WHATSAPP-TEMPLATES): one template's state as Meta reports it, from a webhook (status, category or quality) or from the Admin's "Sync with Meta" (all three at once). The category is stored only as Meta
 * reports it (never assumed). THE SAFETY SWITCH-OFF: a re-classification away from utility, a pause or disabling, or a RED rating HOLDS the template until the Admin looks; nothing here un-holds it.
 */
export async function applyTemplate(tx: Tx, connectionId: string, e: Omit<WaTemplateUpdate, 'type'>): Promise<'reclassified' | 'paused' | 'red' | null> {
  const hold = (e.category && e.category !== 'utility') ? 'reclassified' : e.status === 'paused' || e.status === 'disabled' ? 'paused' : e.quality === 'red' ? 'red' : null;
  await tx.query(
    `INSERT INTO wa_template (tenant_id, connection_id, name, language, category, status, quality, held, held_reason) VALUES (app_current_tenant(), $1, $2, $3, $4::text, coalesce($5::text, 'pending'), coalesce($6::text, 'unknown'), $7::text IS NOT NULL, $7::text)
     ON CONFLICT (tenant_id, connection_id, name, language) DO UPDATE SET status = coalesce($5, wa_template.status), category = coalesce($4, wa_template.category), quality = coalesce($6, wa_template.quality),
       held = wa_template.held OR $7::text IS NOT NULL, held_reason = CASE WHEN wa_template.held THEN wa_template.held_reason ELSE $7::text END, updated_at = now()`,
    [connectionId, e.name, e.language, e.category ?? null, e.status ?? null, e.quality ?? null, hold]);
  if (hold) await audit(tx, { actor: 'system:whatsapp', action: 'whatsapp.line_template_held', entity: 'wa_template', entityId: null, data: { name: e.name, why: hold } });
  return hold;
}
