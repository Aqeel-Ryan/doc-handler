import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerCompany } from '@marsa/access';
import { createPool, withTenant, type Db } from '@marsa/db';
import { loadEnv } from '@marsa/db/env';
import { migrate } from '../../db/src/migrate.ts';
import { seedReferenceTables } from '../../../tools/scripts/seed.ts';
import { draftStatusReply, jobRow, liveStatusLines, statusMessage } from '../src/index.ts';

/** "Where is my shipment?" is answered with a draft that carries what we hold about the journey (and says nothing where we hold nothing). A person reviews and sends it. */
loadEnv();
let db: Db;
let T: string;
const tx = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const TODAY = new Date('2026-11-12T00:00:00Z');

beforeAll(async () => {
  await migrate(); await seedReferenceTables(); db = createPool();
  T = (await registerCompany(db, { companyName: 'Noor Freight', country: 'QA', ownerName: 'Noor', email: `${randomUUID()}@noor.test`, password: 'a-long-password-1' })).tenantId;
});
afterAll(async () => db.end());

async function jobWith(legs: Array<Record<string, unknown>> | null) {
  return tx(async (t) => {
    let shipmentId: string | null = null;
    if (legs) {
      shipmentId = (await t.query(`INSERT INTO shipment (tenant_id, reference, booking_no, bl_no) VALUES (app_current_tenant(), $1, 'BKG-77', 'HBL-9001') RETURNING id`, [`S-${randomUUID().slice(0, 6)}`])).rows[0].id as string;
      let n = 0;
      for (const l of legs) {
        await t.query(
          `INSERT INTO shipment_leg (tenant_id, shipment_id, sequence, vessel, voyage, load_port, discharge_port, scheduled_departure, latest_departure, scheduled_arrival, latest_arrival, last_update_at, update_source)
           VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [shipmentId, ++n, l.vessel, l.voyage, l.from, l.to, l.sd ?? null, l.ld ?? null, l.sa ?? null, l.la ?? null, l.upd ?? null, l.src ?? null]);
      }
    }
    const id = (await t.query(
      `INSERT INTO job (tenant_id, reference, current_department, stage, created_by, customer_name, customer_email, shipment_id) VALUES (app_current_tenant(), $1, 'operations', 'in_transit', 'test', 'Argus', 'buyer@argus.example', $2) RETURNING id`,
      [`JOB-${randomUUID().slice(0, 8)}`, shipmentId])).rows[0].id as string;
    return jobRow((await t.query(`SELECT * FROM job WHERE id = $1`, [id])).rows[0]);
  });
}
const draftBody = (jobId: string) => tx(async (t) => (await t.query(`SELECT body, status, kind, to_addrs FROM job_message WHERE job_id = $1 AND kind = 'status_update'`, [jobId])).rows);

describe('the status reply carries live data', () => {
  it('vessel, voyage, ports, the dates (and that one moved), when it was last updated and from where', async () => {
    const job = await jobWith([{ vessel: 'MSC AURORA', voyage: 'FA441W', from: 'BUSAN', to: 'HAMAD PORT', sd: '2026-11-05T00:00:00Z', ld: '2026-11-06T00:00:00Z', sa: '2026-12-25T00:00:00Z', la: '2026-12-28T00:00:00Z', upd: '2026-11-11T09:00:00Z', src: 'aisstream' }]);
    expect(await tx((t) => draftStatusReply(t, job))).toBe(true);
    const [m] = await draftBody(job.id);
    expect(m).toMatchObject({ status: 'draft', kind: 'status_update', to_addrs: ['buyer@argus.example'] });
    expect(m.body).toContain('What we hold about the journey:');
    expect(m.body).toContain('MSC AURORA FA441W, BUSAN to HAMAD PORT');
    expect(m.body).toContain('sailed 6 November 2026 (changed from the first schedule)');
    expect(m.body).toContain('expected to arrive 28 December 2026 (changed from the first schedule)');
    expect(m.body).toContain('Bill of lading HBL-9001');
    expect(m.body).toContain('Last updated 11 November 2026, from live vessel tracking. Dates can still move.');
  });
  it('a dated future sailing reads as "sails", and a job with no shipment says only where it stands', async () => {
    const lines = liveStatusLines({ legs: [{ vessel: 'FEEDER ONE', voyage: 'FD101', from: 'BUSAN', to: 'SINGAPORE', departure: '2026-11-20', departureMoved: false, arrival: null, arrivalMoved: false }], updatedAt: null, source: null, booking: 'BKG-77', bl: null }, TODAY);
    expect(lines.join('\n')).toContain('sails 20 November 2026');
    expect(lines.join('\n')).not.toContain('Last updated');
    const job = await jobWith(null);
    await tx((t) => draftStatusReply(t, job));
    const [m] = await draftBody(job.id);
    expect(m.body).not.toContain('What we hold');
    expect(m.body).toContain('Where it stands:');
  });
  it('a shipment with no legs adds nothing made up; the plain message is unchanged', async () => {
    const plain = statusMessage(await jobWith(null), 'Noor Freight');
    expect(plain.body).toContain('Where it stands:');
    expect(liveStatusLines(null, TODAY)).toEqual([]);
    expect(liveStatusLines({ legs: [{ vessel: null, voyage: null, from: null, to: null, departure: null, departureMoved: false, arrival: null, arrivalMoved: false }], updatedAt: null, source: null, booking: null, bl: null }, TODAY)).toEqual([]);
  });
});
