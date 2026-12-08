import { randomUUID } from 'node:crypto';
import type { Tx } from '@spot/db';
import { numberHmac, openWa, sealWa, waBind } from '../whatsapp/keys.ts';
import type { WaEvent, WaInbound } from '../whatsapp/payload.ts';
import { STALE_MINUTES } from './rules.ts';

/**
 * WHAT THE STAFF LINE'S WEBHOOK KEEPS (WHATSAPP-RECONCILE 4.4 step 4: "the webhook only records"). Each message or tap is one row, deduplicated by Meta's id (a second delivery changes nothing). The text and
 * the number are SEALED and wiped the moment the message is answered (claimStaffEvents); nothing else of a staff message is kept (Aqeel keeps no words of a WhatsApp question or answer: markers only). Nothing is sent from
 * here: no reply, no read receipt, no typing indicator.
 */
export async function saveStaffEvents(tx: Tx, connectionId: string, events: WaEvent[]): Promise<{ saved: number; duplicates: number }> {
  let saved = 0, duplicates = 0;
  for (const e of events) {
    if (e.type !== 'message') continue;
    const m = e as WaInbound;
    if (!m.from) continue;   // a username-only sender cannot be a linked number: never answered, nothing kept
    const id = randomUUID();
    const kind = m.buttonId ? 'tap' : m.kind === 'text' ? 'text' : 'other';
    const r = await tx.query(
      `INSERT INTO wa_staff_event (id, tenant_id, connection_id, wamid, number_hmac, number_sealed, kind, body_sealed, button_id, at) VALUES ($1, app_current_tenant(), $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (tenant_id, wamid) DO NOTHING`,
      [id, connectionId, m.wamid, numberHmac(m.from), sealWa(m.from, waBind('wa_staff_event', 'number', id)), kind, kind === 'text' && m.text ? sealWa(m.text.slice(0, 4096), waBind('wa_staff_event', 'body', id)) : null, kind === 'tap' ? m.buttonId : null, m.at]);
    if (r.rowCount) saved++; else duplicates++;
  }
  return { saved, duplicates };
}

export interface StaffEvent { id: string; hmac: string; number: string | null; kind: 'text' | 'tap' | 'other'; text: string | null; buttonId: string | null; at: Date }
/**
 * The line's messages not answered yet, oldest first, CLAIMED (marked answered) and their text and number WIPED in the same step, so a second worker or a second delivery cannot answer one twice and nothing of
 * the message stays stored. A message older than 10 minutes is wiped and never answered (the person has moved on). The opened text and number live only in memory, for this answer.
 */
export async function claimStaffEvents(tx: Tx, connectionId: string, now: Date, limit = 20): Promise<StaffEvent[]> {
  await tx.query(`UPDATE wa_staff_event SET handled_at = $2, body_sealed = NULL, number_sealed = NULL WHERE connection_id = $1 AND handled_at IS NULL AND at < $2::timestamptz - make_interval(mins => $3)`, [connectionId, now, STALE_MINUTES]);
  const rows = (await tx.query(
    `SELECT id, number_hmac, number_sealed, kind, body_sealed, button_id, at FROM wa_staff_event WHERE connection_id = $1 AND handled_at IS NULL ORDER BY at, created_at LIMIT $2 FOR UPDATE SKIP LOCKED`, [connectionId, limit])).rows;
  if (!rows.length) return [];
  await tx.query(`UPDATE wa_staff_event SET handled_at = $2, body_sealed = NULL, number_sealed = NULL WHERE id = ANY($1::uuid[])`, [rows.map((r) => r.id), now]);
  return rows.map((r) => ({
    id: r.id, hmac: r.number_hmac, number: openWa(r.number_sealed, waBind('wa_staff_event', 'number', r.id)), kind: r.kind, text: openWa(r.body_sealed, waBind('wa_staff_event', 'body', r.id)), buttonId: r.button_id ?? null, at: new Date(r.at),
  }));
}
