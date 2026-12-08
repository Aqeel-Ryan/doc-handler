import { withoutTenant, withTenant, type Db, type Tx } from '@spot/db';
import { audit } from '@spot/kernel';
import type { MediaStore } from './media.ts';

/**
 * THE PURGE (decision 33; WHATSAPP-RECONCILE 4.3 step 10): every WhatsApp message whose retention is over is deleted with its sealed text, by the Admin's days (7 to 90, default 30) counted from when it was
 * written: the stored expiry, or the current setting if the Admin shortened it since. What stays is what the RFQ's timeline already holds (counts, the rule, the template's name, the hash of what was sent),
 * never the words. A customer number with no message left and nothing to keep (no recorded opt-in, no STOP, no confirmed contact, no RFQ made from it) is deleted with it (N2 interim). Counts are audited.
 */
export async function purgeWhatsApp(tx: Tx, now: Date, store: MediaStore | null = null): Promise<{ messages: number; parties: number; files: number }> {
  const days = Number((await tx.query(`SELECT whatsapp_retention_days FROM company_setting`)).rows[0]?.whatsapp_retention_days ?? 30);
  // the files first (the owner's ruling, 8 Dec 2026: kept like the text, deleted with it). A message whose file could not be removed from the store stays until a later pass: no object is ever left without its row
  const due = (await tx.query(`SELECT id FROM wa_message WHERE expires_at <= $1 OR at <= $1::timestamptz - make_interval(days => $2)`, [now, days])).rows.map((r) => r.id as string);
  const kept = (await tx.query(`SELECT id, message_id, object_key FROM wa_media WHERE object_key IS NOT NULL AND (message_id = ANY($1::uuid[]) OR status = 'deleted')`, [due])).rows as Array<{ id: string; message_id: string; object_key: string }>;
  const stuck = new Set<string>();
  let files = 0;
  for (const f of kept) {
    try {
      if (!store) throw new Error('no store');
      await store.purge(f.object_key);
      await tx.query(`UPDATE wa_media SET object_key = NULL, status = CASE WHEN status = 'stored' THEN 'deleted' ELSE status END WHERE id = $1`, [f.id]);
      files++;
    } catch { stuck.add(f.message_id); }
  }
  // a customer answer points at its message: the answer stays (what it was read as), the pointer is cleared by the foreign key (ON DELETE SET NULL)
  const messages = (await tx.query(`DELETE FROM wa_message WHERE id = ANY($1::uuid[])`, [due.filter((id) => !stuck.has(id))])).rowCount ?? 0;
  // a number with no message left keeps no profile name (the number itself stays only while it holds an opt-in, a STOP, a contact or an RFQ: below)
  await tx.query(`UPDATE wa_party p SET profile_name_sealed = NULL WHERE profile_name_sealed IS NOT NULL AND NOT EXISTS (SELECT 1 FROM wa_message m WHERE m.party_id = p.id)`);
  const parties = (await tx.query(
    `DELETE FROM wa_party p WHERE NOT EXISTS (SELECT 1 FROM wa_message m WHERE m.party_id = p.id) AND p.opt_in_at IS NULL AND p.stopped_at IS NULL AND p.contact_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM rfq r WHERE r.wa_party_id = p.id)`)).rowCount ?? 0;
  if (messages || parties || files) await audit(tx, { actor: 'system:whatsapp-purge', action: 'whatsapp.purged', entity: 'company', entityId: null, data: { messages, parties, files, days } });
  return { messages, parties, files };
}

/** Once a day, every company; one company failing never stops the others. */
export async function purgeWhatsAppAll(db: Db, now = new Date(), store: MediaStore | null = null): Promise<number> {
  const tenants = await withoutTenant(db, async (tx) => (await tx.query(`SELECT tenant_id FROM company_directory`)).rows.map((r) => r.tenant_id as string));
  let n = 0;
  for (const t of tenants) {
    try { n += (await withTenant(db, t, (tx) => purgeWhatsApp(tx, now, store))).messages; } catch (e) { console.error(`[worker] WhatsApp purge for a company failed: ${e instanceof Error ? e.message : 'failed'}`); }
  }
  return n;
}
