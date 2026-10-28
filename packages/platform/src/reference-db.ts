import { withoutTenant, type Db } from '@marsa/db';
import { buildReferenceData, type ReferenceData } from '@marsa/kernel';

/** Loads reference tables from Postgres once per process. */
export async function loadReferenceData(db: Db): Promise<ReferenceData> {
  return withoutTenant(db, async (c) => {
    const [loc, scac, ccy, fx, ds] = await Promise.all([
      c.query(`SELECT code, country, timezone, name FROM ref_unlocode`),
      c.query(`SELECT code, name FROM ref_scac`),
      c.query(`SELECT code, name FROM ref_currency`),
      c.query(`SELECT base, quote, rate, to_char(valid_from, 'YYYY-MM-DD') AS valid_from, source FROM ref_fx_rate`),
      c.query<{ name: string; is_complete: boolean }>(`SELECT name, is_complete FROM ref_dataset`),
    ]);
    const complete = new Map(ds.rows.map((r) => [r.name, r.is_complete]));
    return buildReferenceData({
      unlocode: loc.rows.map((r) => ({ code: r.code, country: r.country, timezone: r.timezone, names: String(r.name).split('|') })),
      scac: scac.rows,
      currency: ccy.rows,
      fx: fx.rows.map((r) => ({ ...r, rate: Number(r.rate) })),
      complete: {
        unlocode: complete.get('unlocode') === true,
        scac: complete.get('scac') === true,
        currency: complete.get('currency') === true,
      },
    });
  });
}
