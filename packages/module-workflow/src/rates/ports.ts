import type { Tx } from '@marsa/db';
import { audit, aliasKey } from '@marsa/kernel';
import { WorkflowError } from '../jobs.ts';

/** The port resolver (aliases, UN/LOCODE, names; never a guess) lives in the kernel so tracking uses the same one. */
export { PortResolver, loadPortResolver, aliasKey, type PortRef, type PortResolution } from '@marsa/kernel';

/** A person confirmed what a name means: saved as the company's alias. The code must be a UN/LOCODE in the reference table. */
export async function savePortAlias(tx: Tx, actor: string, alias: string, code: string): Promise<{ alias: string; code: string }> {
  const k = aliasKey(alias), c = code.toUpperCase().trim();
  if (k.length < 2) throw new WorkflowError('invalid', 'The name is too short to be an alias.');
  if (!/^[A-Z]{2}[A-Z2-9]{3}$/.test(c)) throw new WorkflowError('invalid', 'A UN/LOCODE is two letters for the country and three for the place, like QAHMD.');
  if (!(await tx.query(`SELECT 1 FROM ref_unlocode WHERE code = $1`, [c])).rows[0]) throw new WorkflowError('invalid', `${c} is not in the UN/LOCODE reference table loaded here. Load the full table (END-CHECKLIST) or choose a listed port.`);
  await tx.query(`INSERT INTO port_alias (tenant_id, alias_key, alias, code, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4) ON CONFLICT (tenant_id, alias_key) DO UPDATE SET code = EXCLUDED.code, created_by = EXCLUDED.created_by, created_at = now()`, [k, alias.trim().slice(0, 120), c, actor]);
  await audit(tx, { actor, action: 'ports.alias_saved', entity: 'port_alias', entityId: null, data: { alias: alias.trim().slice(0, 120), code: c } });
  return { alias: alias.trim(), code: c };
}

export async function listPortAliases(tx: Tx) {
  return (await tx.query(`SELECT a.alias, a.code, r.name AS port_name, a.created_by, a.created_at FROM port_alias a LEFT JOIN ref_unlocode r ON r.code = a.code ORDER BY a.created_at DESC`)).rows;
}
export async function deletePortAlias(tx: Tx, actor: string, alias: string): Promise<void> {
  const r = await tx.query(`DELETE FROM port_alias WHERE alias_key = $1 RETURNING code`, [aliasKey(alias)]);
  if (!r.rowCount) throw new WorkflowError('not_found', 'Not found.');
  await audit(tx, { actor, action: 'ports.alias_removed', entity: 'port_alias', entityId: null, data: { alias } });
}
