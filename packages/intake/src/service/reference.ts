import type { Tx } from '@spot/db';

/** The next RFQ reference for the company, RFQ-YYYY-NNNN (the counter row is locked by the update, so two at once never share a number). */
export async function nextReference(tx: Tx, now = new Date()): Promise<string> {
  const year = now.getUTCFullYear();
  const n = (await tx.query(
    `INSERT INTO rfq_counter (tenant_id, year, last_n) VALUES (app_current_tenant(), $1, 1)
     ON CONFLICT (tenant_id, year) DO UPDATE SET last_n = rfq_counter.last_n + 1 RETURNING last_n`, [year])).rows[0].last_n as number;
  return `RFQ-${year}-${String(n).padStart(4, '0')}`;
}
