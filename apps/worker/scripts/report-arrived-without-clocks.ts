// Lists the jobs that had ALREADY arrived at their port of discharge by sea and have no free-time clock, so staff can add the days by hand. Read-only: nothing is changed or back-filled.
// From the arrival onward the clocks start by themselves (docs/plans/DIVERSION-ROAD.md); a job that arrived before that is only on this list.
//   pnpm report:arrived-without-clocks [--tenant <id>]        a CSV on the screen (redirect it to a file); one line per job, the company first
import { createPool, withoutTenant, withTenant } from '@marsa/db';
import { loadEnv } from '@marsa/db/env';
import { arrivedWithoutClocks } from '@marsa/module-workflow';

loadEnv();
const arg = (n: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : undefined; };
const cell = (v: unknown) => { const t = v == null ? '' : String(v); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
const db = createPool();
try {
  const tenants = await withoutTenant(db, async (tx) => (await tx.query(`SELECT tenant_id, name FROM tenant_directory WHERE status = 'active' AND ($1::uuid IS NULL OR tenant_id = $1)`, [arg('--tenant') ?? null])).rows);
  console.log('company,job,mode,clocks_to_add,customer,stage,department,owner,port,arrived_on,days_since_arrival,last_free_day_on_notice,open_it');
  let n = 0;
  for (const t of tenants) {
    for (const r of await withTenant(db, t.tenant_id, (tx) => arrivedWithoutClocks(tx))) {
      n++;
      console.log([t.name, r.reference, r.mode, r.clocks_to_add, r.customer, r.stage, r.department, r.owner, r.port, r.arrived_on, r.days_since, r.last_free_day_on_notice, `/jobs/${r.job_id}`].map(cell).join(','));
    }
  }
  console.error(`${n} job(s) arrived with no free-time clock, in ${tenants.length} compan${tenants.length === 1 ? 'y' : 'ies'}. Add the days on each job (Job > Free time): MARSA assumes none.`);
} finally { await db.end(); }
