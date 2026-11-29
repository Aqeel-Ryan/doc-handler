import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { DOC_FIELDS, OTHER_DETAILS_KEY, type LlmProvider, type LlmResult, type LlmStructuredOutput } from '@marsa/kernel';
import { v1Spec } from '../src/extract/postprocess.ts';
import { v2Spec } from '../src/extract-v2/spec.ts';
import { ingestUpload } from '../src/index.ts';
import { saveOwnVats } from '../src/extract/direction.ts';
import { makeDeps, newTenant, setupDb } from './testkit.ts';

/**
 * Whose invoice is it, by the seller's VAT number and not by the title. The made-up pages (fixtures/supplier-invoice-qr) all say only TAX INVOICE and its Arabic; the model (a stand-in that answers
 * what a model would for a plain title: "the forwarder's own invoice") is overridden when the seller's number is not one of the company's own, and the reason is recorded in the AI decision trail.
 */
const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../fixtures/supplier-invoice-qr');
const meta = { provider: 'stub', model: 'stub', promptVersion: 'x', repairAttempted: false };
const blank = { value: '', block_ids: [] as string[], confidence: 'unsure' as const };
/** What a model returns when it finds nothing: every field empty. */
const fieldsOf = (spec: { paths: readonly string[]; def: (p: string) => { kind: string } }): LlmStructuredOutput => ({ ...Object.fromEntries(spec.paths.map((p) => [p, spec.def(p).kind === 'scalar' ? blank : []])), [OTHER_DETAILS_KEY]: [] }) as unknown as LlmStructuredOutput;
const stub: LlmProvider = {
  id: 'stub',
  classify: async () => ({ status: 'ok', output: { docType: 'forwarder_invoice', confidence: 'certain', candidates: [{ docType: 'forwarder_invoice', confidence: 'certain' }], cues: ['TAX INVOICE'] }, meta }) as LlmResult<never>,
  structure: async (_l, dt) => ({ status: 'ok', output: fieldsOf(v1Spec(dt as keyof typeof DOC_FIELDS)), meta }),
  structureV2: async (_l, dt) => ({ status: 'ok', output: fieldsOf(v2Spec(dt)), meta }),
};

let db: Db, withOwn: string, withoutOwn: string;
const read = async (t: string, file: string) => {
  const deps = makeDeps(db, { llm: stub });
  const shipmentId = await withTenant(db, t, async (tx) => (await tx.query(`INSERT INTO shipment (tenant_id, reference) VALUES (app_current_tenant(), $1) RETURNING id`, [`DIR-${file}`])).rows[0].id as string);
  await ingestUpload(deps, { tenantId: t, shipmentId, filename: file, bytes: new Uint8Array(fs.readFileSync(path.join(dir, file))), actor: 'user:test' });
  return withTenant(db, t, async (tx) => {
    const d = (await tx.query(`SELECT d.id, d.doc_type, d.doc_type_source FROM document d JOIN document_version v ON v.document_id = d.id WHERE v.filename = $1`, [file])).rows[0];
    const trail = (await tx.query(`SELECT output FROM ai_suggestion WHERE subject_id = $1 AND kind = 'document_classification' AND prompt_version LIKE 'direction-by-vat%'`, [String(d.id)])).rows.map((r) => r.output as Record<string, unknown>);
    const tasks = (await tx.query(`SELECT reason FROM review_task WHERE document_id = $1 AND state = 'open'`, [d.id])).rows.map((r) => r.reason as { kind?: string; message?: string });
    return { type: d.doc_type as string, source: d.doc_type_source as string, trail, tasks };
  });
};

beforeAll(async () => {
  db = await setupDb();
  withOwn = await newTenant(db, 'DirectionOwn'); withoutOwn = await newTenant(db, 'DirectionNone');
  await withTenant(db, withOwn, (tx) => saveOwnVats(tx, 'user:test', [{ country: 'SA', vat_no: '311 111 111 111 113' }]));
}, 120_000);
afterAll(async () => { await db.end(); });

describe('direction by the seller’s VAT number, with the company’s own number set', () => {
  it('a supplier’s invoice titled only TAX INVOICE is a supplier invoice, overriding the model, and the trail says why', async () => {
    const r = await read(withOwn, 'SIN-207_supplier_invoice.pdf');
    expect(r.type).toBe('supplier_invoice');
    expect(r.source).toBe('heuristic');   // decided by code, not by the model
    expect(r.trail).toEqual([expect.objectContaining({ direction: 'supplier', doc_type: 'supplier_invoice', overridden_from: 'forwarder_invoice', reason: expect.stringMatching(/300000000000003.*not one of the company.s own/) })]);
    expect(r.tasks.filter((t) => t.kind === 'direction_unconfirmed')).toEqual([]);
  });
  it('our own invoice, the same plain title with our VAT number as the seller, stays our own invoice', async () => {
    const r = await read(withOwn, 'OWN-301_own_invoice.pdf');
    expect(r.type).toBe('forwarder_invoice');
    expect(r.trail).toEqual([expect.objectContaining({ direction: 'own', doc_type: 'forwarder_invoice', overridden_from: null, reason: expect.stringMatching(/311111111111113.*one of the company.s own/) })]);
    expect(r.tasks.filter((t) => t.kind === 'direction_unconfirmed')).toEqual([]);
  });
  it('no VAT number on the page: the model’s classification stands and the document is marked "direction unconfirmed" for a person', async () => {
    const r = await read(withOwn, 'SIN-208_supplier_invoice.pdf');
    expect(r.type).toBe('forwarder_invoice');
    expect(r.trail).toEqual([expect.objectContaining({ direction: 'unconfirmed', overridden_from: null, reason: expect.stringMatching(/No VAT number of the seller/) })]);
    expect(r.tasks).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'direction_unconfirmed', message: expect.stringMatching(/Direction unconfirmed/) })]));
  });
});

describe('a company that has not entered its own numbers', () => {
  it('overrides nothing and says there is nothing to compare with', async () => {
    const r = await read(withoutOwn, 'SIN-207_supplier_invoice.pdf');
    expect(r.type).toBe('forwarder_invoice');
    expect(r.tasks).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'direction_unconfirmed', message: expect.stringMatching(/has not entered its own VAT numbers/) })]));
  });
});
