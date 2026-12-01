import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withoutViewer, withTenant, type Db } from '@marsa/db';
import { seedTenant } from '../../../tools/scripts/seed.ts';
import { Client, newUser, setupDb, startApi, testDeps } from './helpers.ts';
import { addDocument } from './document-fixture.ts';

/** Quantities between the invoice and the packing list, per line and in total with units normalised: a Customs-only company gets this check; with Operations and Documentation on it is not raised twice. */
let db: Db, api: Awaited<ReturnType<typeof startApi>>;
const run = randomUUID().slice(0, 6);

async function company(modules: string[]) {
  const T = randomUUID();
  await seedTenant(db, T, `Qty ${modules.join('-')} ${run}`, { modules: modules as never });
  const c = await new Client(api.base).signIn((await newUser(db, T, 'owner')).email);
  const jobId = (await c.post('/jobs/customs-request', { customer_name: 'Argus', customer_email: 'b@argus.example', direction: 'import', mode: 'FCL', origin_country: 'CN', destination_country: 'QA', commodity: 'Tiles' })).body.id as string;
  const shipment = await withoutViewer(() => withTenant(db, T, async (t) => {
    const s = (await t.query(`INSERT INTO shipment (tenant_id, reference, direction, mode) VALUES (app_current_tenant(), $1, 'import', 'FCL') RETURNING id`, [`Q-${randomUUID().slice(0, 8)}`])).rows[0].id as string;
    await t.query(`UPDATE job SET shipment_id = $2 WHERE id = $1`, [jobId, s]);
    return s;
  }));
  return { T, c, jobId, shipment };
}
const lines = (group: string, rows: Array<[string, string, string]>) => Object.fromEntries(rows.flatMap(([d, q, u], i) => [[`${group}[${i}].line_no`, [String(i + 1), 'integer']], [`${group}[${i}].description`, [d, 'text']], [`${group}[${i}].quantity`, [q, 'text']], [`${group}[${i}].unit`, [u, 'text']]])) as Record<string, [string, 'text' | 'integer']>;
const save = (c: Client, jobId: string) => c.req('PUT', `/jobs/${jobId}/declaration/lines`, { lines: [{ description_en: 'Tiles', description_ar: null, hs_code: null, origin_country: null, quantity: 1, unit: null, value: 100, net_weight_kg: null, permits: [] }] });
const qty = async (c: Client, jobId: string) => ((await c.get(`/jobs/${jobId}/declaration/lines`)).body.checks as Array<{ rule_id: string; subject_key: string; status: string; severity: string; detail: string; documents: Array<{ documentId: string }> }>).filter((x) => x.rule_id === 'CUSTOMS.docs.quantity');
const findings = (T: string, shipment: string) => withoutViewer(() => withTenant(db, T, async (t) => (await t.query(`SELECT subject_key, severity, state FROM finding WHERE shipment_id = $1 AND rule_id = 'CUSTOMS.docs.quantity' ORDER BY subject_key`, [shipment])).rows));

beforeAll(async () => { db = await setupDb(); api = await startApi(testDeps(db)); });
afterAll(async () => { await api.close(); await db.end(); });

describe('Customs alone', () => {
  it('units are normalised (PCS = pieces); a differing line and the total are high findings with both documents', async () => {
    const { T, c, jobId, shipment } = await company(['customs']);
    const inv = await addDocument(db, T, shipment, 'commercial_invoice', lines('commercial.lines', [['Floor tiles', '100', 'PCS'], ['Wall tiles', '50', 'SETS']]));
    const pl = await addDocument(db, T, shipment, 'packing_list', lines('packing.lines', [['Floor tiles', '100', 'pieces'], ['Wall tiles', '45', 'sets']]));
    await save(c, jobId);
    const r = await qty(c, jobId);
    expect(r.find((x) => x.subject_key === 'line:1')!.status).toBe('pass'); // 100 PCS = 100 pieces
    const l2 = r.find((x) => x.subject_key === 'line:2')!;
    expect(l2).toMatchObject({ status: 'fail', severity: 'high' });
    expect(l2.documents.map((d) => d.documentId).sort()).toEqual([inv.documentId, pl.documentId].sort());
    expect(r.find((x) => x.subject_key === 'total')).toMatchObject({ status: 'fail' });
    expect((await findings(T, shipment)).map((f) => [f.subject_key, f.severity, f.state])).toEqual([['line:2', 'warning', 'open'], ['total', 'warning', 'open']]);
  });

  it('matching quantities pass, and fixing the document closes the problem', async () => {
    const { T, c, jobId, shipment } = await company(['customs']);
    await addDocument(db, T, shipment, 'commercial_invoice', lines('commercial.lines', [['Tiles', '100', 'PCS']]));
    await addDocument(db, T, shipment, 'packing_list', lines('packing.lines', [['Tiles', '90', 'PCS']]));
    await save(c, jobId);
    expect((await findings(T, shipment)).length).toBe(2);
    await withoutViewer(() => withTenant(db, T, (t) => t.query(`UPDATE extracted_field SET value_raw = '100' WHERE path = 'packing.lines[0].quantity'`)));
    await save(c, jobId);
    expect((await qty(c, jobId)).every((x) => x.status === 'pass')).toBe(true);
    expect((await findings(T, shipment)).every((f) => f.state === 'resolved')).toBe(true);
  });

  it('with only one of the documents it is not applicable', async () => {
    const { T, c, jobId, shipment } = await company(['customs']);
    await addDocument(db, T, shipment, 'commercial_invoice', lines('commercial.lines', [['Tiles', '100', 'PCS']]));
    await save(c, jobId);
    expect((await qty(c, jobId))[0]).toMatchObject({ status: 'na' });
  });
});

describe('with Operations and Documentation on', () => {
  it('the check still shows its result, but the same mismatch is not raised a second time as a problem', async () => {
    const { T, c, jobId, shipment } = await company(['customs', 'ops_docs']);
    await addDocument(db, T, shipment, 'commercial_invoice', lines('commercial.lines', [['Tiles', '100', 'PCS']]));
    await addDocument(db, T, shipment, 'packing_list', lines('packing.lines', [['Tiles', '90', 'PCS']]));
    await save(c, jobId);
    const r = await qty(c, jobId);
    expect(r.find((x) => x.subject_key === 'line:1')).toMatchObject({ status: 'fail' });
    expect(r.find((x) => x.subject_key === 'line:1')!.detail).toMatch(/Operations/);
    expect(await findings(T, shipment)).toEqual([]);
  });
});
