import { withoutTenant, withTenant, type Db, type Tx } from '@spot/db';
import { needsPerson } from '../read/triage.ts';
import { alertProcessingFailed } from './inbound.ts';

/**
 * A mail the intake took in but never finished (a crash between the ledger row and its outcome) is never left as "received": after a while it becomes a Possible RFQ
 * (reason processing_failed, one plain alert to the mailbox's person). Nothing is dropped. Returns how many it turned into cards.
 */
export async function sweepStaleLedger(tx: Tx, olderThanMinutes = 10): Promise<number> {
  const rows = (await tx.query(`SELECT id, mailbox_id, received_at, provider_ref FROM inbound_ledger WHERE outcome = 'received' AND created_at < now() - make_interval(mins => $1) FOR UPDATE SKIP LOCKED`, [olderThanMinutes])).rows;
  for (const r of rows) {
    const why = needsPerson('processing_failed');
    const made = await tx.query(`INSERT INTO triage_item (tenant_id, ledger_id, mailbox_id, provider_ref, kind, received_at, reason) VALUES (app_current_tenant(), $1, $2, $3, 'processing_failed', $4, $5) RETURNING id`, [r.id, r.mailbox_id, r.provider_ref, r.received_at, why.reason]);
    await tx.query(`UPDATE inbound_ledger SET outcome = 'person', reason = 'possible RFQ: processing_failed', finished_at = now() WHERE id = $1`, [r.id]);
    await alertProcessingFailed(tx, made.rows[0].id as string, r.mailbox_id);
  }
  return rows.length;
}

export async function sweepAll(db: Db, olderThanMinutes = 10): Promise<number> {
  const tenants = await withoutTenant(db, async (tx) => (await tx.query(`SELECT tenant_id FROM company_directory`)).rows.map((r) => r.tenant_id as string));
  let n = 0;
  for (const t of tenants) n += await withTenant(db, t, (tx) => sweepStaleLedger(tx, olderThanMinutes));
  return n;
}
