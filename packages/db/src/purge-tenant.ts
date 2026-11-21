import type { Db } from './index.ts';

/**
 * Permanently deletes a closed company's data. Needs the OWNER connection (the app role cannot delete most tables).
 * Keeps, on purpose: the tenant row (name blanked), its tenant_directory row, and its audit_entry rows (append-only), so the audit
 * history of the company and of who closed it survives. Everything else with a tenant_id is deleted, in whatever order the foreign
 * keys allow. All or nothing: if some table cannot be emptied the whole purge is rolled back.
 * Object storage: the files partners attached to rate replies (partner_reply_attachment) belong to this company alone, so they are deleted here,
 * through `purgeObject`, BEFORE the commit (a failure rolls the rows back so the purge can be run again). With such files on record and no
 * `purgeObject` given, the purge is refused rather than leaving them behind. Document files are not touched (keyed by content hash, may be shared).
 */
const KEEP = new Set(['tenant', 'tenant_directory', 'audit_entry', 'audit_chain', 'audit_chain_head', 'audit_chain_checkpoint', 'schema_migration']);

export async function purgeTenantData(owner: Db, tenantId: string, opts: { dryRun?: boolean; now?: Date; purgeObject?: (key: string) => Promise<number> } = {}): Promise<Record<string, number>> {
  if (!/^[0-9a-f-]{36}$/i.test(tenantId)) throw new Error(`invalid tenant id: ${tenantId}`);
  const client = await owner.connect();
  const counts: Record<string, number> = {};
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
    await client.query(`SELECT set_config('marsa.closing_company', 'on', true)`);
    const st = (await client.query(`SELECT status FROM tenant_directory WHERE tenant_id = $1`, [tenantId])).rows[0]?.status;
    if (st !== 'closed') throw new Error(`company is ${st ?? 'unknown'}, not closed: only a closed company can be purged`);
    const objectKeys = (await client.query(`SELECT object_key FROM partner_reply_attachment WHERE tenant_id = $1`, [tenantId])).rows.map((r) => r.object_key as string);
    if (objectKeys.length && !opts.dryRun && !opts.purgeObject) throw new Error(`this company has ${objectKeys.length} stored partner attachment(s): the purge needs the object store to delete them`);
    let pending = (await client.query(
      `SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'tenant_id'
       AND table_name IN (SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE')
       ORDER BY table_name`)).rows.map((r) => r.table_name as string).filter((t) => !KEEP.has(t));
    for (let round = 0; pending.length && round < 12; round++) {
      const blocked: string[] = [];
      for (const t of pending) {
        await client.query('SAVEPOINT purge_table');
        try {
          const r = await client.query(`DELETE FROM "${t}" WHERE tenant_id = $1`, [tenantId]);
          counts[t] = (counts[t] ?? 0) + (r.rowCount ?? 0);
          await client.query('RELEASE SAVEPOINT purge_table');
        } catch (e) {
          await client.query('ROLLBACK TO SAVEPOINT purge_table');
          if ((e as { code?: string }).code !== '23503') throw new Error(`purge of ${t} failed: ${(e as Error).message}`);
          blocked.push(t);
        }
      }
      if (blocked.length === pending.length && round > 0 && blocked.join() === pending.join()) throw new Error(`could not empty: ${blocked.join(', ')} (rows elsewhere still point at them)`);
      pending = blocked;
    }
    if (pending.length) throw new Error(`could not empty: ${pending.join(', ')}`);
    counts.object_storage_files = objectKeys.length;
    if (!opts.dryRun) for (const key of objectKeys) await opts.purgeObject!(key);
    const now = opts.now ?? new Date();
    await client.query(`UPDATE tenant SET name = $2 WHERE id = $1`, [tenantId, `Closed company ${tenantId.slice(0, 8)}`]);
    await client.query(`UPDATE tenant_directory SET status = 'purged', purged_at = $2 WHERE tenant_id = $1`, [tenantId, now]);
    await client.query(
      `INSERT INTO audit_entry (tenant_id, actor, action, entity, entity_id, data) VALUES ($1::uuid, 'system:purge-closed', 'company.purged', 'tenant', $1::text, $2)`,
      [tenantId, JSON.stringify({ deleted: counts })]);
    await client.query(opts.dryRun ? 'ROLLBACK' : 'COMMIT');
    return counts;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}
