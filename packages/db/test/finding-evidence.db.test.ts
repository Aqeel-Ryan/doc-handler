import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createPool, withTenant, type Db } from '../src/index.ts';
import { loadEnv } from '../src/env.ts';
import { migrate } from '../src/migrate.ts';
import { registerCompany } from '../../access/src/index.ts';

/** The database refuses a problem whose evidence is not the shared shape, whoever writes it. */
loadEnv();
let db: Db, T: string;
const ins = (evidence: unknown) => withTenant(db, T, async (t) => {
  const s = (await t.query(`INSERT INTO shipment (tenant_id, reference, direction) VALUES (app_current_tenant(), $1, 'import') RETURNING id`, [`EV-${randomUUID().slice(0, 8)}`])).rows[0].id;
  await t.query(`INSERT INTO finding (tenant_id, shipment_id, rule_id, rule_version, fingerprint, severity, mode, field_path, subject_key, title, detail, owner_party_role, evidence) VALUES (app_current_tenant(), $1, 'X.test', '1', $2, 'warning', 'live', 'p', 's', 't', 'd', 'forwarder', $3)`, [s, randomUUID().replace(/-/g, '').padEnd(64, '0'), JSON.stringify(evidence)]);
});
beforeAll(async () => { await migrate(); db = createPool(); T = (await registerCompany(db, { companyName: `Ev ${randomUUID().slice(0, 6)}`, country: 'QA', ownerName: 'E', email: `${randomUUID()}@e.test`, password: 'a-long-password-1' })).tenantId; });
afterAll(async () => db.end());

describe('finding evidence shape', () => {
  it('accepts a list of well-formed items and the empty list', async () => {
    await ins([]);
    await ins([{ role: 'subject', fieldId: '', documentId: 'd', docType: 'packing_list', path: 'p', raw: null, confidence: 1, page: null, bbox: null }]);
  });
  it('refuses an object, a missing key, a wrong role and a wrong type', async () => {
    await expect(ins({ grade: 'high' })).rejects.toThrow(/finding_evidence_shape/);
    await expect(ins([{ documentId: 'd' }])).rejects.toThrow(/finding_evidence_shape/);
    await expect(ins([{ role: 'nope', fieldId: '', documentId: 'd', docType: 'x', path: 'p', raw: null, confidence: 1, page: null }])).rejects.toThrow(/finding_evidence_shape/);
    await expect(ins([{ role: 'subject', fieldId: '', documentId: 'd', docType: 'x', path: 'p', raw: null, confidence: 'high', page: null }])).rejects.toThrow(/finding_evidence_shape/);
  });
});
