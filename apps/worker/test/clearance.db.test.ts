import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPool, withTenant, type Db } from '@marsa/db';
import { loadEnv } from '@marsa/db/env';
import type { Deps } from '@marsa/module-consistency';
import { createUser } from '@marsa/access';
import { enableCountry } from '@marsa/module-workflow';
import { migrate } from '../../../packages/db/src/migrate.ts';
import { seedReferenceTables, seedTenant } from '../../../tools/scripts/seed.ts';
import { customsClearanceEverywhere, customsEverywhere, jobClocksEverywhere } from '../src/sales.ts';

/**
 * The clearance pass is Customs' own: a company with ONLY Customs (no Operations and Documentation) still gets the free-time alert, the manifest task, the audit selection and the re-export
 * alert; a company without Customs gets none of them. (They used to sit inside the Operations pass, so a Customs-only company never had them.)
 */
loadEnv();
let db: Db, only: string, none: string, deps: Deps;
const NOW = new Date('2026-11-28T09:00:00Z');
const rows = <R>(t: string, sql: string, p: unknown[] = []) => withTenant(db, t, async (x) => (await x.query(sql, p)).rows as R[]);

async function job(t: string, ref: string) {
  return withTenant(db, t, async (x) => {
    const j = (await x.query(`INSERT INTO job (tenant_id, reference, current_department, stage, status, source, created_by, direction, destination_country, destination_port) VALUES (app_current_tenant(), $1, 'customs', 'declaration_prep', 'open', 'manual', 'test', 'import', 'SA', 'SADMM') RETURNING id`, [ref])).rows[0].id as string;
    const s = (await x.query(`INSERT INTO shipment (tenant_id, reference, direction, mode) VALUES (app_current_tenant(), $1, 'import', 'FCL') RETURNING id`, [`S-${ref}`])).rows[0].id as string;
    await x.query(`UPDATE job SET shipment_id = $2 WHERE id = $1`, [j, s]);
    await x.query(`INSERT INTO deadline (tenant_id, shipment_id, kind, due_at, timezone) VALUES (app_current_tenant(), $1, 'eta_final', $2, 'UTC')`, [s, new Date(NOW.getTime() + 20 * 3_600_000)]);
    await x.query(`INSERT INTO customs_declaration (tenant_id, job_id, status, kind) VALUES (app_current_tenant(), $1, 'draft', 'import')`, [j]);
    await x.query(`INSERT INTO job_free_time (tenant_id, job_id, kind, start_event, start_date, free_days, source, set_by) VALUES (app_current_tenant(), $1, 'port_storage', 'Discharge', '2026-11-26', 3, 'entered', 'test')`, [j]);
    return j;
  });
}
beforeAll(async () => {
  await migrate(); await seedReferenceTables(); db = createPool();
  only = randomUUID(); none = randomUUID();
  await seedTenant(db, only, `Clearance only ${only.slice(0, 6)}`, { modules: ['customs'] });
  await seedTenant(db, none, `Clearance none ${none.slice(0, 6)}`, { modules: ['sales'] });
  for (const t of [only, none]) await withTenant(db, t, (x) => enableCountry(x, 'user:test', 'SA')); // the Saudi profile: it is what gives the manifest task its windows
  for (const t of [only, none]) await withTenant(db, t, (x) => createUser(x, { email: `o.${randomUUID().slice(0, 6)}@clr.test`, displayName: 'Owner', role: 'owner', password: 'a-long-password-1', verified: true }, 'test'));
  await job(only, `CLR-${only.slice(0, 6)}`); await job(none, `CLR-${none.slice(0, 6)}`);
  deps = { db, now: () => NOW, rules: null } as unknown as Deps;
});
afterAll(async () => db.end());

describe('the clearance pass', () => {
  it('a Customs-only company gets the free-time alert and the manifest task from the passes', async () => {
    const out = [...(await customsClearanceEverywhere(deps, NOW)), ...(await jobClocksEverywhere(deps, NOW))].filter((l) => l.startsWith(`CLR-${only.slice(0, 6)}`)).join(' | ');
    expect(out).toMatch(/free time|alerted/i);
    expect(out).toMatch(/manifest/);
    const titles = (await rows<{ title: string }>(only, `SELECT title FROM user_task`)).map((r) => r.title).join(' | ');
    expect(titles).toMatch(/free time left/);
    expect(titles).toMatch(/find the manifest number/);
  });
  it('a company without Customs gets no Customs work from the clearance pass (free time is Core and is for everyone)', async () => {
    await customsClearanceEverywhere(deps, NOW);
    await jobClocksEverywhere(deps, NOW);
    const titles = (await rows<{ title: string }>(none, `SELECT title FROM user_task`)).map((r) => r.title);
    expect(titles.some((x) => /free time left/.test(x))).toBe(true);          // the clocks are for everyone
    expect(titles.filter((x) => !/free time left/.test(x))).toEqual([]);      // and nothing else: no manifest task, no audit, no re-export alert
  });
  it('a customs job that came by email or from a TMS has no shipment file and is still worked: its worksheet is started', async () => {
    const j = await withTenant(db, only, async (x) => (await x.query(`INSERT INTO job (tenant_id, reference, current_department, stage, status, source, created_by, direction, destination_country, destination_port) VALUES (app_current_tenant(), $1, 'customs', 'declaration_prep', 'open', 'email', 'test', 'import', 'SA', 'SADMM') RETURNING id`, [`NS-${only.slice(0, 6)}`])).rows[0].id as string);
    expect(await rows(only, `SELECT 1 FROM customs_declaration WHERE job_id = $1`, [j])).toHaveLength(0);
    await customsEverywhere(deps, NOW);
    expect(await rows(only, `SELECT 1 FROM customs_declaration WHERE job_id = $1`, [j])).toHaveLength(1);
  });
});
