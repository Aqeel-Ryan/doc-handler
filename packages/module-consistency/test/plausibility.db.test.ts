import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { reconcileShipment } from '../src/index.ts';
import { addDocument, makeDeps, newShipment, newTenant, setupDb } from './testkit.ts';

/** The packages-per-container check, end to end: a booking that says 640 pallets for two 45' containers shows up as a problem (a warning) on the file. */
let db: Db, T: string;
const now = new Date('2026-11-10T08:00:00Z');
beforeAll(async () => { db = await setupDb(); T = await newTenant(db, 'Plausibility'); });
afterAll(async () => db.end());

const jobFor = (s: string, count: number, type: string) => withTenant(db, T, (tx) => tx.query(
  `INSERT INTO job (tenant_id, reference, current_department, stage, created_by, customer_email, customer_name, shipment_id, container_count, container_type) VALUES (app_current_tenant(), $1, 'operations', 'file_opened', 'test', 'a@b.example', 'X', $2, $3, $4)`,
  [`JOB-${s.slice(0, 6)}`, s, count, type]));
const open = (s: string) => withTenant(db, T, async (tx) => (await tx.query(`SELECT rule_id, severity, title FROM finding WHERE shipment_id = $1 AND state = 'open'`, [s])).rows as Array<{ rule_id: string; severity: string; title: string }>);

describe('640 pallets in 2 × 45G1', () => {
  it('is raised as a warning, and nothing else says anything about it', async () => {
    const s = await newShipment(db, T);
    await jobFor(s, 2, '45G1');
    await addDocument(db, T, s, 'booking_confirmation', { 'cargo.package_count': ['640', 'integer'], 'cargo.package_type': ['Pallets', 'text'] });
    await reconcileShipment(makeDeps(db, { now }), T, s);
    const f = (await open(s)).filter((x) => x.rule_id === 'P2.pallets_per_container');
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ severity: 'warning' });
    expect(f[0]!.title).toMatch(/640 pallets cannot fit in 2 × 45/);
  });
  it('is closed when the number is corrected', async () => {
    const s = await newShipment(db, T);
    await jobFor(s, 2, '45G1');
    const d = await addDocument(db, T, s, 'booking_confirmation', { 'cargo.package_count': ['640', 'integer'], 'cargo.package_type': ['Pallets', 'text'] });
    await reconcileShipment(makeDeps(db, { now }), T, s);
    expect((await open(s)).some((x) => x.rule_id === 'P2.pallets_per_container')).toBe(true);
    await withTenant(db, T, (tx) => tx.query(`UPDATE extracted_field SET value_raw = '44', value_norm = '{"t":"number","v":44}'::jsonb WHERE id = $1`, [d.fieldIds['cargo.package_count']]));
    await reconcileShipment(makeDeps(db, { now }), T, s);
    expect((await open(s)).some((x) => x.rule_id === 'P2.pallets_per_container')).toBe(false);
  });
});
