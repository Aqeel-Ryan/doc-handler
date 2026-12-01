import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPool, withTenant, type Db } from '@marsa/db';
import { listLegs, saveLeg } from '@marsa/module-tracking';
import { newTenant, setupDb } from './helpers.ts';

/** Shanghai's two codes (migration 0105): the table says what UNECE says, and a leg keeps the typed text and stores the canonical code. */
let db: Db, T: string, ship: string;
const run = randomUUID().slice(0, 6);
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);

beforeAll(async () => {
  db = await setupDb();
  // These four are airport entries in UNECE's table. A database that has loaded UN/LOCODE has them (on the old shared test database they were left by the seed and repaired by 0105);
  // a fresh database has not loaded it, so the test puts the same rows there, exactly as the import would write them.
  const owner = createPool(process.env.DATABASE_OWNER_URL);
  try {
    await owner.query(`INSERT INTO ref_unlocode (code, country, name, timezone, source, functions) VALUES
      ('CNSHA', 'CN', 'Shanghai Hongqiao International Apt', NULL, 'unlocode', '---4----'), ('CNNGB', 'CN', 'Ningbo Lishe International Apt', NULL, 'unlocode', '---4----'),
      ('CNSZX', 'CN', 'Shenzhen Baoan International Apt', NULL, 'unlocode', '---45---'), ('CNTAO', 'CN', 'Qingdao Jiaodong International Apt', NULL, 'unlocode', '---4----') ON CONFLICT (code) DO NOTHING`);
  } finally { await owner.end(); }
  T = await newTenant(db, 'PortCodes');
  ship = await sql(async (t) => (await t.query(`INSERT INTO shipment (tenant_id, reference, direction, mode, origin_country, destination_country) VALUES (app_current_tenant(), $1, 'import', 'FCL', 'CN', 'QA') RETURNING id`, [`PC-${run}`])).rows[0].id as string);
});
afterAll(async () => { await db.end(); });

describe('the reference table after 0105', () => {
  it('CNSGH is the curated Shanghai seaport; CNSHA is the airport again; QAUMS is Mesaieed', async () => {
    const rows = (await sql((t) => t.query(`SELECT code, name, source, functions FROM ref_unlocode WHERE code IN ('CNSGH','CNSHA','CNNBO','CNSNZ','CNQIN','QAUMS')`))).rows;
    const by = Object.fromEntries(rows.map((r) => [r.code, r]));
    expect(by.CNSGH).toMatchObject({ source: 'seed' }); expect(String(by.CNSGH.name)).toMatch(/^SHANGHAI/i);
    expect(by.CNSHA).toMatchObject({ source: 'unlocode', functions: '---4----' }); expect(by.CNSHA.name).toMatch(/Hongqiao/);
    for (const c of ['CNNBO', 'CNSNZ', 'CNQIN', 'QAUMS']) expect(by[c]).toMatchObject({ source: 'seed' });
  });
});

describe('a leg keeps what was typed and stores the canonical code', () => {
  it('sea: "Shanghai (CNSHA)" is saved as CNSGH; an explicit raw code CNSHA is stored as CNSGH; the typed text stays', async () => {
    await saveLeg(db, T, ship, { sequence: 1, loadPort: 'Shanghai (CNSHA)', dischargePort: 'Hamad', loadCode: 'CNSHA' }, 'user', 'user:test');
    const l = (await listLegs(db, T, ship)).find((x) => x.sequence === 1)!;
    expect(l.loadCode).toBe('CNSGH');
    expect(l.loadPort).toBe('Shanghai (CNSHA)');
    expect(l.dischargeCode).toBe('QAHMD');
  });
  it('typed text alone ("Shanghai") gives the same code', async () => {
    await saveLeg(db, T, ship, { sequence: 2, loadPort: 'Shanghai', dischargePort: 'Hamad' }, 'user', 'user:test');
    expect((await listLegs(db, T, ship)).find((x) => x.sequence === 2)!.loadCode).toBe('CNSGH');
  });
  it('air: CNSHA is Shanghai Hongqiao Airport and is kept', async () => {
    await saveLeg(db, T, ship, { sequence: 3, mode: 'air', loadPort: 'CNSHA', dischargePort: 'Doha' }, 'user', 'user:test');
    expect((await listLegs(db, T, ship)).find((x) => x.sequence === 3)!.loadCode).toBe('CNSHA');
  });
});
