import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';

/** Company-wide settings (one company_setting row per tenant; missing means defaults). Every change is audited. */

export async function tenantInfo(tx: Tx) {
  return (await tx.query(`SELECT id, name, country FROM tenant LIMIT 1`)).rows[0] ?? null;
}


/**
 * Purge retention in days (default 5 years). Shortening needs confirmShorter; without it nothing
 * changes and the result says so.
 */
export async function setRetention(tx: Tx, days: number, confirmShorter: boolean, actor: string):
  Promise<{ days: number; shortened?: boolean } | { needsConfirm: true; before: number }> {
  const before = (await tx.query(`SELECT purge_retention_days FROM company_setting LIMIT 1`)).rows[0]?.purge_retention_days ?? 1825;
  if (days === before) return { days: before };
  const shorter = days < before;
  if (shorter && !confirmShorter) return { needsConfirm: true, before };
  await tx.query(
    `INSERT INTO company_setting (tenant_id, purge_retention_days, updated_by) VALUES (app_current_tenant(), $1, $2)
     ON CONFLICT (tenant_id) DO UPDATE SET purge_retention_days = EXCLUDED.purge_retention_days, updated_at = now(), updated_by = EXCLUDED.updated_by`,
    [days, actor]);
  await audit(tx, { actor, action: 'settings.purge_retention_changed', entity: 'settings', entityId: 'purge_retention_days', data: { from: before, to: days, shortened: shorter } });
  return { days, shortened: shorter };
}
