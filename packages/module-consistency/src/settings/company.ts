import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';

/** Company-wide settings (one company_setting row per tenant; missing means defaults). Every change is audited. */

export async function tenantInfo(tx: Tx) {
  return (await tx.query(`SELECT id, name, country FROM tenant LIMIT 1`)).rows[0] ?? null;
}

/** Sandbox is ON unless the Owner switched to Live. */
export async function sandboxOn(tx: Tx): Promise<boolean> {
  return (await tx.query(`SELECT sandbox_mode FROM company_setting LIMIT 1`)).rows[0]?.sandbox_mode ?? true;
}

export async function setSandbox(tx: Tx, sandbox: boolean, actor: string): Promise<void> {
  const before = await sandboxOn(tx);
  await tx.query(
    `INSERT INTO company_setting (tenant_id, sandbox_mode, updated_by) VALUES (app_current_tenant(), $1, $2)
     ON CONFLICT (tenant_id) DO UPDATE SET sandbox_mode = EXCLUDED.sandbox_mode, updated_at = now(), updated_by = EXCLUDED.updated_by`, [sandbox, actor]);
  if (before !== sandbox) await audit(tx, { actor, action: sandbox ? 'settings.sandbox_on' : 'settings.live_on', entity: 'settings', entityId: 'sandbox_mode', data: { from: before, to: sandbox } });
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
