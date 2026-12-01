import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { applyToShipment, type AppliedField } from '../src/extract/apply.ts';
import { addDocument, makeDeps, newShipment, newTenant, setupDb } from './testkit.ts';

/** The last free day and the final ETA are accepted only from an arrival notice for the FINAL port of discharge. A hub agent's notice keeps its last free day on that leg, as information. */
let db: Db, T: string;
beforeAll(async () => { db = await setupDb(); T = await newTenant(db, 'TransshipLfd'); });
afterAll(async () => db.end());


/** What a person would type for each code: the load port and the discharge port of a leg are different places, so they are different text. */
const NAME: Record<string, string> = { CNSHA: 'Shanghai', AEJEA: 'Jebel Ali', QAHMD: 'Hamad Port' };
async function setup(legs: Array<[string, string]>) {
  const s = await newShipment(db, T);
  await withTenant(db, T, async (tx) => {
    let n = 0;
    for (const [from, to] of legs) await tx.query(`INSERT INTO shipment_leg (tenant_id, shipment_id, sequence, load_port, discharge_port, load_locode, discharge_locode) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6)`, [s, ++n, NAME[from] ?? from, NAME[to] ?? to, from, to]);
  });
  const deps = makeDeps(db);
  const apply = async (pod: string) => {
    const d = await addDocument(db, T, s, 'arrival_notice', { 'routing.pod': [pod, 'place'], 'routing.last_free_day': ['20-Nov-2026', 'date'], 'routing.eta_final': ['14-Nov-2026', 'date'] });
    const fields: AppliedField[] = [['routing.pod', pod, { t: 'text', v: pod }], ['routing.last_free_day', '20-Nov-2026', { t: 'date', v: '2026-11-20' }], ['routing.eta_final', '14-Nov-2026', { t: 'date', v: '2026-11-14' }]]
      .map(([path, raw, norm]) => ({ id: d.fieldIds[path as string]!, path: path as string, raw: raw as string, norm: norm as never, confidence: 0.99 }));
    return withTenant(db, T, (tx) => applyToShipment(tx, deps.ref, { shipmentId: s, docType: 'arrival_notice', documentId: d.documentId, fields, layout: null }));
  };
  const deadlines = () => withTenant(db, T, async (tx) => (await tx.query(`SELECT kind FROM deadline WHERE shipment_id = $1`, [s])).rows.map((r) => r.kind as string));
  const info = () => withTenant(db, T, async (tx) => (await tx.query(`SELECT sequence, info_last_free_day FROM shipment_leg WHERE shipment_id = $1 AND info_last_free_day IS NOT NULL`, [s])).rows);
  return { apply, deadlines, info };
}

describe('the last free day belongs to the final port', () => {
  it('a notice for the final port sets last_free_day and eta_final', async () => {
    const x = await setup([['CNSHA', 'AEJEA'], ['AEJEA', 'QAHMD']]);
    await x.apply('HAMAD PORT');
    expect((await x.deadlines()).sort()).toEqual(['eta_final', 'last_free_day']);
    expect(await x.info()).toEqual([]);
  });
  it('a notice from the hub agent (Jebel Ali) sets neither: its last free day is kept on that leg as information only', async () => {
    const x = await setup([['CNSHA', 'AEJEA'], ['AEJEA', 'QAHMD']]);
    await x.apply('JEBEL ALI');
    expect(await x.deadlines()).toEqual([]);
    expect(await x.info()).toMatchObject([{ sequence: 1 }]);
  });
  it('with a single leg nothing says it is a hub: the notice sets the deadlines as before', async () => {
    const x = await setup([['CNSHA', 'QAHMD']]);
    await x.apply('JEBEL ALI');
    expect((await x.deadlines()).sort()).toEqual(['eta_final', 'last_free_day']);
  });
});
