import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { queries, reconcileShipment } from '../src/index.ts';
import { makeDeps, newTenant, ownerClient, setupDb, weightMismatchShipment } from './testkit.ts';

const DOMAIN_TABLES = [
  'tenant', 'tenant_entitlement', 'lane_checklist', 'party', 'contact', 'entity_alias', 'shipment', 'deadline',
  'ingest_envelope', 'document', 'document_version', 'extraction', 'extracted_field', 'verification_result',
  'review_task', 'finding', 'suppressed_candidate', 'calibration_event', 'rule_tenant_state', 'scheduled_action', 'audit_entry',
  'agent_case', 'agent_decision', 'person_channel', 'channel_message', 'chat_intake',
];

let db: Db;
let A: string;
let B: string;
let shipA: string;
let shipB: string;

beforeAll(async () => {
  db = await setupDb();
  A = await newTenant(db, 'Tenant A');
  B = await newTenant(db, 'Tenant B');
  const deps = makeDeps(db);
  shipA = (await weightMismatchShipment(db, A)).shipmentId;
  shipB = (await weightMismatchShipment(db, B)).shipmentId;
  await reconcileShipment(deps, A, shipA);
  await reconcileShipment(deps, B, shipB);
});
afterAll(async () => db.end());

describe('RLS fails closed (C7)', () => {
  it('every domain table carries tenant_id and has FORCE RLS', async () => {
    const c = ownerClient();
    await c.connect();
    const r = await c.query(`SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = ANY($1)`, [DOMAIN_TABLES]);
    const cols = await c.query(`SELECT table_name FROM information_schema.columns WHERE column_name = 'tenant_id' AND table_name = ANY($1)`, [DOMAIN_TABLES]);
    await c.end();
    expect(r.rows).toHaveLength(DOMAIN_TABLES.length);
    expect(r.rows.every((x) => x.relrowsecurity && x.relforcerowsecurity)).toBe(true);
    expect(new Set(cols.rows.map((x) => x.table_name))).toEqual(new Set(DOMAIN_TABLES));
  });

  it('no tenant set -> zero rows from every table, even though rows exist', async () => {
    const c = await db.connect();
    try {
      for (const t of DOMAIN_TABLES) {
        expect((await c.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n, t).toBe(0);
      }
      await c.query(`SELECT set_config('app.tenant_id', '', false)`);
      expect((await c.query(`SELECT count(*)::int AS n FROM finding`)).rows[0].n).toBe(0);
    } finally {
      await c.query(`RESET app.tenant_id`).catch(() => {});
      c.release();
    }
  });

  it('no tenant set -> writes are rejected', async () => {
    const c = await db.connect();
    try {
      await expect(c.query(`INSERT INTO shipment (tenant_id, reference) VALUES ($1, 'X')`, [A])).rejects.toThrow(/row-level security/);
    } finally {
      c.release();
    }
  });

  it('the schema owner is filtered too (FORCE)', async () => {
    const c = ownerClient();
    await c.connect();
    expect((await c.query(`SELECT count(*)::int AS n FROM finding`)).rows[0].n).toBe(0);
    await c.end();
  });
});

describe('tenant isolation on every query path', () => {
  it('direct table reads under A see only A', async () => {
    await withTenant(db, A, async (tx) => {
      for (const t of DOMAIN_TABLES) {
        const r = await tx.query(`SELECT DISTINCT tenant_id FROM ${t}`);
        expect(r.rows.every((x) => x.tenant_id === A), t).toBe(true);
      }
    });
  });

  it('read models under A never return B data', async () => {
    const deps = makeDeps(db);
    const results = [
      await queries.today(db, A, deps.now()),
      await queries.listShipments(db, A),
      await queries.shipmentFile(db, A, shipA),
      await queries.reviewQueue(db, A),
    ];
    const json = JSON.stringify(results);
    expect(json).not.toContain(B);
    expect(json).not.toContain(shipB);
    expect(json).toContain(shipA);
  });

  it("A cannot open B's shipment by id", async () => {
    expect(await queries.shipmentFile(db, A, shipB)).toBeNull();
    const deps = makeDeps(db);
    await expect(reconcileShipment(deps, A, shipB)).rejects.toThrow(/not found/);
  });

  it("A cannot attach rows to B's shipment (composite FK)", async () => {
    await expect(withTenant(db, A, (tx) => tx.query(
      `INSERT INTO document (tenant_id, shipment_id) VALUES (app_current_tenant(), $1)`, [shipB]))).rejects.toThrow(/foreign key/);
  });

  it('A cannot write rows labelled as B', async () => {
    await expect(withTenant(db, A, (tx) => tx.query(
      `INSERT INTO shipment (tenant_id, reference) VALUES ($1, 'sneaky')`, [B]))).rejects.toThrow(/row-level security/);
  });
});

describe('audit is append-only', () => {
  it('app role cannot UPDATE or DELETE (grant level)', async () => {
    await expect(withTenant(db, A, (tx) => tx.query(`UPDATE audit_entry SET action = 'x'`))).rejects.toThrow(/permission denied/);
    await expect(withTenant(db, A, (tx) => tx.query(`DELETE FROM audit_entry`))).rejects.toThrow(/permission denied/);
  });
  it('even the owner cannot (trigger)', async () => {
    const c = ownerClient();
    await c.connect();
    await c.query(`SELECT set_config('app.tenant_id', $1, false)`, [A]);
    await expect(c.query(`UPDATE audit_entry SET action = 'x'`)).rejects.toThrow(/append-only/);
    await expect(c.query(`DELETE FROM audit_entry`)).rejects.toThrow(/append-only/);
    await c.end();
  });
});
