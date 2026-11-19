import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { CASSETTE_DIR, llmModels } from '../src/factory.ts';
import { CassetteLlmProvider } from '@marsa/platform';
import { evaluate, ingestUpload, reconcileShipment } from '../src/index.ts';
import { loadSnapshot } from '../src/reconcile/run.ts';
import { makeDeps, newTenant, setupDb } from './testkit.ts';

/**
 * Golden corpus gate (SPEC §11/§12). Runs the 14-document Argus lifecycle through the real
 * pipeline — text layer, classification, recorded model output, grounding, normalisation,
 * verifiers, deadlines, rules — and asserts the exact finding set. Model output is replayed
 * from fixtures/llm-cassettes, so this tests our code, deterministically, on every commit.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const expected = JSON.parse(fs.readFileSync(path.join(root, 'fixtures/golden/argus.expected.json'), 'utf8'));
const dir = path.join(root, expected.corpus);
// The Argus corpus is local data, kept out of git (CI has none): without it the gate is skipped.
const haveCorpus = fs.existsSync(dir);

let db: Db;
let tenant: string;
let shipmentId: string;
const deps = () => makeDeps(db, { llm: new CassetteLlmProvider(null, CASSETTE_DIR, 'cassette', llmModels()), now: new Date('2026-01-10T00:00:00Z') });

beforeAll(async () => {
  if (!haveCorpus) return;
  db = await setupDb();
  tenant = await newTenant(db, 'Golden');
  const d = deps();
  shipmentId = await withTenant(db, tenant, async (tx) => (await tx.query(
    `INSERT INTO shipment (tenant_id, reference) VALUES (app_current_tenant(), 'ARGUS-GOLDEN') RETURNING id`)).rows[0].id);
  for (const file of Object.keys(expected.documents)) {
    await ingestUpload(d, { tenantId: tenant, shipmentId, filename: file, bytes: new Uint8Array(fs.readFileSync(path.join(dir, file))), actor: 'user:golden' });
  }
  await reconcileShipment(d, tenant, shipmentId);
});
afterAll(async () => db?.end());

const q = (sql: string) => withTenant(db, tenant, async (tx) => (await tx.query(sql, [shipmentId])).rows);

// Skipped: Argus is built on a real bill of lading, so it is never sent to a model and its cassettes cannot be
// recorded (docs/reference/DECISIONS.md D-33). The golden gate moves to a synthetic shipment that carries the Argus planted
// problems and the WLL trap (planned in docs/archive/AGENT-PROTOTYPE.md, "Golden shipment"). Until then this suite is skipped.
describe.skip('Argus lifecycle — Phase 1 acceptance (skipped: D-33)', () => {
  void haveCorpus;
  it('classifies and extracts all 14 documents without human review', async () => {
    const docs = await q(`SELECT v.filename, d.doc_type, d.status, d.status_detail FROM document d JOIN document_version v ON v.document_id = d.id WHERE d.shipment_id = $1`);
    expect(Object.fromEntries(docs.map((d) => [d.filename, d.doc_type]))).toEqual(expected.documents);
    expect(docs.filter((d) => d.status !== 'applied').map((d) => `${d.filename}: ${d.status} ${d.status_detail ?? ''}`)).toEqual([]);
  });

  it('reads the cut-offs in Busan local time', async () => {
    const dl = await q(`SELECT kind, due_at FROM deadline WHERE shipment_id = $1`);
    const got = Object.fromEntries(dl.map((d) => [d.kind, d.due_at.toISOString()]));
    for (const [k, v] of Object.entries(expected.deadlines)) expect(got[k], k).toBe(v);
  });

  it('raises exactly the four planted discrepancies, naming the right field', async () => {
    const open = await q(`SELECT rule_id, subject_key, field_path FROM finding WHERE shipment_id = $1 AND state = 'open' ORDER BY rule_id`);
    expect(open).toEqual(expected.findings);
  });

  it('does not flag the certificate of origin WLL / W.L.L variant — because the names agree, not because it was unsure', async () => {
    await withTenant(db, tenant, async (tx) => {
      const ship = (await tx.query(`SELECT * FROM shipment WHERE id = $1`, [shipmentId])).rows[0];
      const d = deps();
      const outcomes = evaluate(d.rules, await loadSnapshot(tx, d, tenant, ship));
      for (const m of expected.must_agree) {
        expect(outcomes.find((o) => o.ruleId === m.rule_id && o.subjectKey === m.subject_key)?.status, m.why).toBe('satisfied');
      }
      const suppressedR1 = (await tx.query(`SELECT count(*)::int AS n FROM suppressed_candidate WHERE shipment_id = $1 AND rule_id = 'R1.consignee_name'`, [shipmentId])).rows[0].n;
      expect(suppressedR1).toBe(0);
    });
  });

  it('re-running reconciliation is a no-op delta', async () => {
    const r = await reconcileShipment(deps(), tenant, shipmentId);
    expect(r).toMatchObject({ opened: [], reopened: [], resolved: [], unchanged: expected.findings.length });
  });
});
