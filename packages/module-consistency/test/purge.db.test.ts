import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { purgeCandidates, purgeShipment, reconcileShipment, setShipmentArchived, setTolerance, ShipmentError, SettingsError } from '../src/index.ts';
import { makeDeps, newShipment, newTenant, setupDb, weightMismatchShipment } from './testkit.ts';

let db: Db;
let T: string;
beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db);
  // These tests describe the 365-day rule. Since migration 0008 that is an explicit Owner choice (default: 5 years).
  await withTenant(db, T, (tx) => tx.query(`INSERT INTO company_setting (tenant_id, purge_retention_days) VALUES (app_current_tenant(), 365)`));
});
afterAll(async () => db.end());

const count = (sql: string, args: unknown[]) => withTenant(db, T, async (tx) => (await tx.query(sql, args)).rows[0].n as number);
const archiveDaysAgo = (id: string, days: number) => withTenant(db, T, (tx) =>
  tx.query(`UPDATE shipment SET archived_at = now() - make_interval(days => $2), archived_by = 'user:test' WHERE id = $1`, [id, days]));

describe('purge of archived shipments past retention', () => {
  it('deletes files and every document-derived row, keeps a content-free record', async () => {
    const deps = makeDeps(db);
    const { shipmentId } = await weightMismatchShipment(db, T);
    await reconcileShipment(deps, T, shipmentId);
    deps.store.objects.set('k', new Uint8Array([1])); // testkit documents use object key "k"
    await archiveDaysAgo(shipmentId, 400);

    const preview = await purgeCandidates(deps, T);
    expect(preview.candidates.map((c) => c.id)).toContain(shipmentId);
    expect(await count(`SELECT count(*)::int AS n FROM document WHERE shipment_id = $1`, [shipmentId])).toBe(4); // dry run changed nothing

    const r = await purgeShipment(deps, T, shipmentId, 'user:admin');
    expect(r).toMatchObject({ documents: 4, filesDeleted: 1, filesFailed: 0 });
    expect(deps.store.objects.has('k')).toBe(false);
    for (const [table, where] of [['shipment', 'id'], ['document', 'shipment_id'], ['finding', 'shipment_id'], ['deadline', 'shipment_id']]) {
      expect(await count(`SELECT count(*)::int AS n FROM ${table} WHERE ${where} = $1`, [shipmentId]), table).toBe(0);
    }
    const rec = await withTenant(db, T, async (tx) => (await tx.query(`SELECT * FROM purge_record WHERE shipment_id = $1`, [shipmentId])).rows[0]);
    expect(rec).toMatchObject({ purged_by: 'user:admin', documents: 4, files_failed: 0, retention_days: 365, archived_by: 'user:test' });
    expect(rec.pending_object_keys).toEqual([]);
    const audit = await withTenant(db, T, async (tx) => (await tx.query(
      `SELECT data FROM audit_entry WHERE action = 'shipment.purged' AND entity_id = $1`, [shipmentId])).rows);
    expect(Object.keys(audit[0].data).sort()).toEqual(['archived_at', 'documents', 'file_hashes', 'reference', 'retention_days']);
  });

  it('refuses a shipment that is not archived, or archived too recently', async () => {
    const deps = makeDeps(db);
    const live = await newShipment(db, T);
    await expect(purgeShipment(deps, T, live, 'user:admin')).rejects.toBeInstanceOf(ShipmentError);
    const recent = await newShipment(db, T);
    await setShipmentArchived(deps, T, recent, true, 'user:test');
    await expect(purgeShipment(deps, T, recent, 'user:admin')).rejects.toThrow(/not archived for more than 365 days/);
    expect((await purgeCandidates(deps, T)).candidates.map((c) => c.id)).not.toContain(recent);
  });

  it('keeps storage keys it could not delete for the next purge to retry', async () => {
    const deps = makeDeps(db);
    const { shipmentId } = await weightMismatchShipment(db, T);
    await archiveDaysAgo(shipmentId, 400);
    const purge = deps.store.purge.bind(deps.store);
    deps.store.purge = async () => { throw new Error('storage down'); };
    expect(await purgeShipment(deps, T, shipmentId, 'user:admin')).toMatchObject({ filesDeleted: 0, filesFailed: 1 });
    const pending = () => withTenant(db, T, async (tx) => (await tx.query(
      `SELECT pending_object_keys FROM purge_record WHERE shipment_id = $1`, [shipmentId])).rows[0].pending_object_keys);
    expect(await pending()).toEqual(['k']);

    deps.store.purge = purge;
    deps.store.objects.set('k', new Uint8Array([1]));
    const next = await newShipment(db, T);
    await archiveDaysAgo(next, 400);
    await purgeShipment(deps, T, next, 'user:admin'); // retries the earlier failure
    expect(await pending()).toEqual([]);
  });
});

describe('rule tolerance overrides', () => {
  it('a wider gross-weight tolerance closes the finding; reset brings it back', async () => {
    const deps = makeDeps(db);
    const { shipmentId } = await weightMismatchShipment(db, T); // 171 vs 176.5 kg = 3.2%
    const open = () => count(`SELECT count(*)::int AS n FROM finding WHERE shipment_id = $1 AND state = 'open'`, [shipmentId]);
    await reconcileShipment(deps, T, shipmentId);
    expect(await open()).toBe(1);

    await setTolerance(db, T, deps.rules, 'R6.gross_weight', { type: 'relative', value: 0.05 }, 'user:admin');
    await reconcileShipment(deps, T, shipmentId);
    expect(await open()).toBe(0);

    await setTolerance(db, T, deps.rules, 'R6.gross_weight', null, 'user:admin');
    await reconcileShipment(deps, T, shipmentId);
    expect(await open()).toBe(1);
  });

  it('rejects rules without a tolerance and relative values above 1', async () => {
    const deps = makeDeps(db);
    await expect(setTolerance(db, T, deps.rules, 'R1.consignee_name', { type: 'absolute', value: 1 }, 'u')).rejects.toBeInstanceOf(SettingsError);
    await expect(setTolerance(db, T, deps.rules, 'R6.gross_weight', { type: 'relative', value: 5 }, 'u')).rejects.toThrow(/fraction/);
  });
});
