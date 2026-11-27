import type { Tx } from '@marsa/db';
import { audit, customerKey } from '@marsa/kernel';
import { WorkflowError } from './jobs.ts';

/** The company's authorisation to clear for a customer (a power of attorney or licence), per country or port, with its expiry. The pre-check reads these. */
export interface BrokerAuth { id: string; country: string; port: string | null; reference: string; valid_from: string | null; expires_on: string; created_by: string; revoked: boolean }
const ymd = (d: unknown) => { if (!d) return null; const x = d as Date; return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };

export async function listBrokerAuth(tx: Tx, customer: string | null): Promise<BrokerAuth[]> {
  return (await tx.query(`SELECT id, country, port, reference, valid_from, expires_on, created_by, revoked_at IS NOT NULL AS revoked FROM broker_authorisation WHERE customer_key = $1 ORDER BY expires_on DESC`, [customerKey(customer)])).rows
    .map((r) => ({ id: r.id, country: String(r.country).trim(), port: r.port, reference: r.reference, valid_from: ymd(r.valid_from), expires_on: ymd(r.expires_on)!, created_by: r.created_by, revoked: r.revoked }));
}
export async function addBrokerAuth(tx: Tx, actor: string, customer: string | null, a: { country: string; port?: string | null; reference: string; validFrom?: string | null; expiresOn: string }): Promise<void> {
  const ck = customerKey(customer);
  if (!ck) throw new WorkflowError('invalid', 'Say which customer this is for.');
  const country = a.country.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) throw new WorkflowError('invalid', 'Give the country as its two letters.');
  if (!a.reference.trim()) throw new WorkflowError('invalid', 'Give the reference of the authorisation (the power of attorney or licence number).');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a.expiresOn)) throw new WorkflowError('invalid', 'Give the date it expires.');
  if (a.validFrom && (!/^\d{4}-\d{2}-\d{2}$/.test(a.validFrom) || a.validFrom > a.expiresOn)) throw new WorkflowError('invalid', 'It must start before it expires.');
  await tx.query(`INSERT INTO broker_authorisation (tenant_id, customer_key, country, port, reference, valid_from, expires_on, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7)`, [ck, country, a.port?.trim().toUpperCase() || null, a.reference.trim(), a.validFrom || null, a.expiresOn, actor]);
  await audit(tx, { actor, action: 'customs.broker_auth_added', entity: 'customer', entityId: null, data: { customer: ck, country, port: a.port ?? null, expires_on: a.expiresOn } });
}
export async function revokeBrokerAuth(tx: Tx, actor: string, id: string): Promise<void> {
  const r = await tx.query(`UPDATE broker_authorisation SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL`, [id]);
  if (!r.rowCount) throw new WorkflowError('not_found', 'There is no such authorisation, or it is already ended.');
  await audit(tx, { actor, action: 'customs.broker_auth_revoked', entity: 'broker_authorisation', entityId: id, data: {} });
}
