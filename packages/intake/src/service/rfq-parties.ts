import type { Tx } from '@spot/db';
import { audit } from '@spot/kernel';
import type { PartyRead } from '../read/parties.ts';

/**
 * The parties a mail named, stored with the RFQ it made: one row per role (consignee, shipper, notify), source 'mail', the NAME only. Never the line, never an address.
 * Editing them later (and screening them) is packages/sanctions (parties.ts); this is only the write at creation, so the intake does not depend on screening.
 */
export async function storeMailParties(tx: Tx, rfqId: string, parties: PartyRead[], actor: string): Promise<number> {
  let n = 0;
  for (const p of parties) {
    const r = await tx.query(
      `INSERT INTO rfq_party (tenant_id, rfq_id, role, name, source, read_by, created_by) VALUES (app_current_tenant(), $1, $2, $3, 'mail', 'rules', $4) ON CONFLICT (rfq_id, role) DO NOTHING`,
      [rfqId, p.role, p.name.slice(0, 200), actor]);
    n += r.rowCount ?? 0;
  }
  if (n) await audit(tx, { actor, action: 'rfq.parties_read', entity: 'rfq', entityId: rfqId, data: { roles: parties.map((p) => p.role), source: 'mail', read_by: 'rules' } });
  return n;
}
