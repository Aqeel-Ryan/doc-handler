// Seeds the agent prototype's demo (docs/plans/AGENT-PROTOTYPE.md, step 2: surfaces first) into the dev tenant.
//   pnpm seed:agent-demo            seed (running it again adds nothing)
//   pnpm seed:agent-demo --reset    purge the two demo shipments first, then seed them again
// Replays synthetic MRS-4448 (two planted problems) and MRS-4468 (the clean control) from recorded model output,
// answers the values extraction held back as a careful reviewer would (fixtures/agent-demo/review-answers.json:
// confirmed as printed unless the file says otherwise), adds the shipment contacts from
// fixtures/agent-demo/contacts.json, switches the agent prototype on and raises the decision cards.
// Cassette mode only: nothing is sent to a model, and nothing is sent anywhere. Running it again adds nothing.
import fs from 'node:fs';
import path from 'node:path';
import { createPool, withTenant } from '@marsa/db';
import { raiseCards, setAgentPrototype } from '@marsa/agent';
import {
  createDeps, createShipment, handleJob, ingestUpload, InlineQueue, purgeShipment, reconcileShipment, saveShipmentContact, setShipmentArchived, submitFieldReview,
  type FieldDecision,
} from '@marsa/module-consistency';
import { loadEnv } from '../../packages/db/src/env.ts';
import { DEV_TENANT_ID, seedReferenceTables, seedTenant } from './seed.ts';

loadEnv();
process.env.LLM_MODE = 'cassette';
process.env.OCR_MODE = 'cassette';

const CORPUS = 'fixtures/corpora/synthetic';
const SHIPMENTS = [
  { reference: 'MRS-4448', dir: 'MRS-4448_Al', direction: 'import' },
  { reference: 'MRS-4468', dir: 'MRS-4468_Gulf', direction: 'export' },
];
const DEMO = 'fixtures/agent-demo';
const answers: Record<string, Record<string, Record<string, string | null>>> =
  JSON.parse(fs.readFileSync(path.join(DEMO, 'review-answers.json'), 'utf8'));
const contacts: Record<string, Array<{ party_role: string; name: string; email: string }>> =
  JSON.parse(fs.readFileSync(path.join(DEMO, 'contacts.json'), 'utf8'));

const db = createPool();
await seedReferenceTables();
await seedTenant(db, DEV_TENANT_ID, 'Demo Forwarder W.L.L');
const queue = new InlineQueue();
const deps = await createDeps({ db, queue });
queue.handler = (job) => handleJob(deps, job);

const owner = await withTenant(db, DEV_TENANT_ID, async (tx) =>
  (await tx.query(`SELECT id FROM app_user WHERE email = 'owner@marsa.local'`)).rows[0]?.id as string | undefined);
if (!owner) throw new Error('run pnpm db:seed first (no owner@marsa.local)');
const actor = `user:${owner}`;

await setAgentPrototype(db, DEV_TENANT_ID, true, actor);

if (process.argv.includes('--reset')) {
  for (const s of SHIPMENTS) {
    const id = await withTenant(db, DEV_TENANT_ID, async (tx) =>
      (await tx.query(`SELECT id FROM shipment WHERE reference = $1`, [s.reference])).rows[0]?.id as string | undefined);
    if (!id) continue;
    await setShipmentArchived(deps, DEV_TENANT_ID, id, true, actor);
    // Past any retention period, so the purge runs now; the purge record and the audit trail are kept.
    await purgeShipment(deps, DEV_TENANT_ID, id, actor, new Date(Date.now() + 20 * 365 * 86_400_000));
    console.log(`${s.reference}: purged for a fresh seed`);
  }
}

for (const s of SHIPMENTS) {
  const created = await createShipment(deps, DEV_TENANT_ID, { reference: s.reference, direction: s.direction, mode: 'FCL' }, actor, owner);
  const shipmentId = created?.id ?? await withTenant(db, DEV_TENANT_ID, async (tx) =>
    (await tx.query(`SELECT id FROM shipment WHERE reference = $1`, [s.reference])).rows[0].id as string);
  const dir = path.join(CORPUS, 'shipments', s.dir);
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.pdf')).sort()) {
    await ingestUpload(deps, { tenantId: DEV_TENANT_ID, shipmentId, filename: file, bytes: fs.readFileSync(path.join(dir, file)), actor });
  }

  // The reviewer's pass: confirm each value extraction held back, exactly as read (Review → Confirmed).
  const held = await withTenant(db, DEV_TENANT_ID, async (tx) => (await tx.query(
    `SELECT t.document_id, t.reason, (SELECT v.filename FROM document_version v WHERE v.document_id = d.id ORDER BY v.version_no DESC LIMIT 1) AS filename
     FROM review_task t JOIN document d ON d.id = t.document_id
     WHERE d.shipment_id = $1 AND t.state = 'open' AND t.kind = 'extraction_review' AND t.reason->>'reason' = 'critical_fields_below_threshold'`,
    [shipmentId])).rows);
  let confirmed = 0; // values answered (confirmed or removed)
  for (const t of held) {
    const paths: string[] = (t.reason.fields ?? []).map((f: { path: string }) => f.path);
    if (!paths.length) continue;
    const given = answers[s.reference]?.[t.filename] ?? {};
    const decisions: FieldDecision[] = paths.map((p) => (p in given ? { path: p, value: given[p] } : { path: p }));
    await submitFieldReview(deps, DEV_TENANT_ID, t.document_id, decisions, actor);
    confirmed += paths.length;
  }

  for (const c of contacts[s.reference] ?? []) {
    await saveShipmentContact(deps, DEV_TENANT_ID, shipmentId, c.party_role, { name: c.name, email: c.email }, actor);
  }
  await reconcileShipment(deps, DEV_TENANT_ID, shipmentId);
  const r = await raiseCards(db, DEV_TENANT_ID, shipmentId, 'seed:agent-demo', new Date());

  const findings = await withTenant(db, DEV_TENANT_ID, async (tx) => (await tx.query(
    `SELECT rule_id, field_path, owner_party_role FROM finding WHERE shipment_id = $1 AND state = 'open' ORDER BY rule_id`, [shipmentId])).rows);
  console.log(`${s.reference}: ${confirmed} held value(s) answered · ${findings.length} open problem(s) · ${r.raised.length} card(s) raised, ${r.withdrawn.length} withdrawn`);
  for (const f of findings) console.log(`  [${f.rule_id}] ${f.field_path} (${f.owner_party_role})`);
}
await db.end();
