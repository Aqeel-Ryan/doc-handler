import { withTenant, type Db } from '@marsa/db';

/**
 * Bonded cargo: the date until which it may stay under bond is whatever the authority or the warehouse told the person who recorded it (MARSA sets none and assumes none).
 * An internal reminder alerts the people on the shipment when that date is within the company's warning window (company setting, 7 days unless changed), once per job and date.
 */
export async function bondedTick(db: Db, tenantId: string, now: Date = new Date()): Promise<number> {
  return withTenant(db, tenantId, async (tx) => {
    const warn = Number((await tx.query(`SELECT bonded_warn_days AS d FROM company_setting`)).rows[0]?.d ?? 7);
    const jobs = (await tx.query(
      `SELECT j.id, j.reference, j.shipment_id, to_char(j.bonded_until, 'YYYY-MM-DD') AS until, j.bonded_warehouse, (j.bonded_until - $1::date) AS days
       FROM job j WHERE j.status = 'open' AND j.customs_regime = 'bonded' AND j.bonded_until IS NOT NULL AND j.bonded_until - $1::date <= $2`, [now.toISOString().slice(0, 10), warn])).rows;
    let n = 0;
    for (const j of jobs) {
      const people = j.shipment_id ? (await tx.query(`SELECT DISTINCT user_id FROM shipment_participant WHERE shipment_id = $1 AND removed_at IS NULL`, [j.shipment_id])).rows.map((r) => r.user_id as string) : [];
      const ids = people.length ? people : (await tx.query(`SELECT id FROM app_user WHERE role IN ('owner', 'manager') AND status = 'active'`)).rows.map((r) => r.id as string);
      for (const id of ids) {
        const done = (await tx.query(`SELECT 1 FROM user_alert WHERE user_id = $1 AND kind = 'bonded_due' AND data->>'job_id' = $2 AND data->>'until' = $3`, [id, j.id, j.until])).rows[0];
        if (done) continue;
        await tx.query(`INSERT INTO user_alert (tenant_id, user_id, kind, shipment_id, job_id, data, created_at) VALUES (app_current_tenant(), $1, 'bonded_due', $2, $3, $4, $5)`,
          [id, j.shipment_id, j.id, JSON.stringify({ reference: j.reference, job_id: j.id, until: j.until, days: Number(j.days), warehouse: j.bonded_warehouse }), now]);
        n++;
      }
    }
    return n;
  });
}
