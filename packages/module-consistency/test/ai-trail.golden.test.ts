import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { CassetteLlmProvider } from '@marsa/platform';
import { ocrFromEnv, llmModels, visionFromEnv, CASSETTE_DIR } from '../src/factory.ts';
import { ingestUpload, submitFieldReview } from '../src/index.ts';
import { makeDeps, newTenant, setupDb } from './testkit.ts';

/**
 * The AI decision trail through the REAL pipeline (recorded model output): a document's classification and every value read from it leave a record with the model, the recording it was
 * replayed from, where on the page it was read and how sure it was; a person confirming or correcting a value decides it.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const corpus = path.join(root, 'test-corpus-synthetic');
let db: Db, T: string, shipmentId: string;

beforeAll(async () => {
  db = await setupDb(); T = await newTenant(db, 'Trail');
  const deps = makeDeps(db, { llm: new CassetteLlmProvider(null, CASSETTE_DIR, 'cassette', llmModels()), ocr: ocrFromEnv(), vision: visionFromEnv(), now: new Date('2026-10-01T00:00:00Z') });
  const dir = fs.readdirSync(path.join(corpus, 'shipments')).filter((d) => !d.startsWith('.')).sort()[0]!;
  shipmentId = await withTenant(db, T, async (tx) => (await tx.query(`INSERT INTO shipment (tenant_id, reference) VALUES (app_current_tenant(), $1) RETURNING id`, [`TRAIL-${dir}`])).rows[0].id as string);
  for (const file of fs.readdirSync(path.join(corpus, 'shipments', dir)).filter((f) => /\.(pdf)$/i.test(f)).sort().slice(0, 2)) {
    await ingestUpload(deps, { tenantId: T, shipmentId, filename: file, bytes: new Uint8Array(fs.readFileSync(path.join(corpus, 'shipments', dir, file))), actor: 'user:golden' });
  }
  (globalThis as { __deps?: unknown }).__deps = deps;
}, 300_000);
afterAll(async () => db?.end());

const rows = (kind: string) => withTenant(db, T, async (tx) => (await tx.query(`SELECT * FROM ai_suggestion WHERE kind = $1 AND shipment_id = $2 ORDER BY created_at`, [kind, shipmentId])).rows);

describe('document reading leaves a trail', () => {
  it('each document\'s type is recorded, with what decided it', async () => {
    const r = await rows('document_classification');
    expect(r.length).toBeGreaterThanOrEqual(1);
    for (const x of r) {
      expect(['model', 'rules']).toContain(x.source);
      expect(x.output.doc_type).toBeTruthy();
      expect(x.input_refs.document_id).toBeTruthy();
      if (x.source === 'model') expect(x.recording_id).toMatch(/^[0-9a-f]{32}$/);
    }
  });
  it('each value read is recorded with the model, the recording, the place on the page and the certainty; none is decided yet', async () => {
    const r = await rows('extraction_value');
    expect(r.length).toBeGreaterThan(5);
    const x = r[0];
    expect(x).toMatchObject({ source: 'model', decision: 'pending', decided_by: null });
    expect(x.model).toBeTruthy();
    expect(x.recording_id).toMatch(/^[0-9a-f]{32}$/);
    expect(x.input_refs.document_version_id).toBeTruthy();
    expect(Number(x.certainty)).toBeGreaterThan(0);
    expect(x.output.path).toBeTruthy();
  });
  it('a person confirming a value accepts it; correcting one edits it; the record keeps both the suggestion and the decision', async () => {
    const deps = (globalThis as { __deps?: never }).__deps as never as Parameters<typeof submitFieldReview>[0];
    const r = await rows('extraction_value');
    const b = r.find((x) => /^parties\.[a-z_]+_name$/.test(x.output.path))!;
    const a = r.find((x) => x.input_refs.document_id === b.input_refs.document_id && x.id !== b.id)!;
    await submitFieldReview(deps, T, a.input_refs.document_id, [{ path: a.output.path }, { path: b.output.path, value: 'CORRECTED BY A PERSON' }], 'user:reviewer');
    const after = await withTenant(db, T, async (tx) => (await tx.query(`SELECT id, decision, decided_by, output, decision_output FROM ai_suggestion WHERE id = ANY($1)`, [[a.id, b.id]])).rows);
    const A = after.find((x) => x.id === a.id), B = after.find((x) => x.id === b.id);
    expect(A).toMatchObject({ decision: 'accepted', decided_by: 'user:reviewer' });
    expect(B).toMatchObject({ decision: 'edited', decided_by: 'user:reviewer' });
    expect(B.output.value).not.toBe('CORRECTED BY A PERSON'); // what the model said is kept
    expect(B.decision_output.value).toBe('CORRECTED BY A PERSON');
  });
});
