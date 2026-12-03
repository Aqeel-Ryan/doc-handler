import { withoutTenant, withTenant, type Db, type Tx } from '@spot/db';

/**
 * A mail the intake took in but never finished (a crash between the ledger row and its outcome) is never left as "received": after a while it becomes a card
 * for a person, with the reason. Nothing is dropped. Returns how many it turned into cards.
 */
export async function sweepStaleLedger(tx: Tx, olderThanMinutes = 10): Promise<number> {
  const rows = (await tx.query(`SELECT id, mailbox_id, from_addr, subject, received_at FROM inbound_ledger WHERE outcome = 'received' AND created_at < now() - make_interval(mins => $1) FOR UPDATE SKIP LOCKED`, [olderThanMinutes])).rows;
  for (const r of rows) {
    const reason = 'Processing did not finish. A person should look at it.';
    await tx.query(`INSERT INTO triage_item (tenant_id, ledger_id, mailbox_id, kind, from_addr, subject, received_at, reason) VALUES (app_current_tenant(), $1, $2, 'processing_failed', $3, $4, $5, $6)`, [r.id, r.mailbox_id, r.from_addr, r.subject, r.received_at, reason]);
    await tx.query(`UPDATE inbound_ledger SET outcome = 'person', reason = $2, finished_at = now() WHERE id = $1`, [r.id, reason]);
  }
  return rows.length;
}

export async function sweepAll(db: Db, olderThanMinutes = 10): Promise<number> {
  const tenants = await withoutTenant(db, async (tx) => (await tx.query(`SELECT tenant_id FROM company_directory`)).rows.map((r) => r.tenant_id as string));
  let n = 0;
  for (const t of tenants) n += await withTenant(db, t, (tx) => sweepStaleLedger(tx, olderThanMinutes));
  return n;
}
