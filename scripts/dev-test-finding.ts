// DEVELOPMENT ONLY: puts one clearly labelled test problem on a shipment, so a person can try "Read and
// send" end to end when no real problem exists (e.g. the live Zoho check, where automatic reading is off).
//   pnpm exec tsx scripts/dev-test-finding.ts MARSA-TEST-ZOHO-001
// Refuses when NODE_ENV=production. Titled "Test only", rule TEST.live_check, audited. Close it afterwards.
import { createHash } from 'node:crypto';
import { createPool, withTenant } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { loadEnv } from '../packages/db/src/env.ts';
import { DEV_TENANT_ID } from './seed.ts';

loadEnv();
if (process.env.NODE_ENV === 'production') throw new Error('dev-test-finding is for development only');
const reference = process.argv[2];
if (!reference) { console.error('usage: pnpm exec tsx scripts/dev-test-finding.ts <shipment reference>'); process.exit(2); }

const db = createPool();
await withTenant(db, DEV_TENANT_ID, async (tx) => {
  const s = (await tx.query(`SELECT id, direction FROM shipment WHERE upper(reference) = upper($1) AND archived_at IS NULL`, [reference])).rows[0];
  if (!s) throw new Error(`no open shipment ${reference}`);
  if (!s.direction) await tx.query(`UPDATE shipment SET direction = 'import' WHERE id = $1`, [s.id]);
  const f = (await tx.query(
    `INSERT INTO finding (tenant_id, shipment_id, rule_id, rule_version, fingerprint, severity, mode, field_path, subject_key, title, detail, owner_party_role, evidence)
     VALUES (app_current_tenant(), $1, 'TEST.live_check', '1', $2, 'info', 'live', 'test.live_check', 'test', 'Test only: live mailbox check',
       'Created by scripts/dev-test-finding.ts so a message can be sent in Sandbox. Not a real problem; close it afterwards.', 'consignee', '[]')
     ON CONFLICT DO NOTHING RETURNING id`, [s.id, createHash('sha256').update(`test-live-check:${s.id}`).digest('hex')])).rows[0];
  if (!f) { console.log(`${reference} already has the test problem`); return; }
  await audit(tx, { actor: 'script:dev-test-finding', action: 'finding.test_created', entity: 'finding', entityId: f.id, data: { shipment_id: s.id, reference } });
  console.log(`test problem added to ${reference}`);
});
await db.end();
