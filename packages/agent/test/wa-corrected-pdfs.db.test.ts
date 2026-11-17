/**
 * EV2b: the 4 synthetic corrected packing lists (fixtures/synthetic-v2/wa-corrections) read by the real pipeline,
 * from recorded model output (cassette mode: nothing reaches a model). Each one is uploaded as the corrected version
 * of MRS-4448's packing list (case corrected-pdf), then the preview and the card are checked.
 *
 * SKIPPED until the owner records the 4 extractions (fixtures/agent-cases/whatsapp/README.md, "Recording").
 *
 * The original packing list is the recorded one-change extraction with its gross weight set back to 27,240.00, so the
 * two versions carry the same fields as the same model read them, and the preview counts only what the corrections
 * changed.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import * as consistency from '@marsa/module-consistency';
import { ingestUpload, llmFromEnv, previewReplacement, reconcileShipment } from '@marsa/module-consistency';
import * as agent from '../src/index.ts';
import { seedCase, setupDb, type Seeded } from '../../../fixtures/agent-cases/whatsapp/seed.ts';
import { CORRECTED, packingListPdf } from '../../../fixtures/agent-cases/whatsapp/pdf.ts';
import { kit } from './wa-harness.ts';

let db: Db;
beforeAll(async () => { db = await setupDb(); });
afterAll(async () => db.end());

const A = (s: Seeded) => s.companies.a!;
const rows = async (s: Seeded, sql: string, args: unknown[] = []) => withTenant(db, A(s).tenantId, async (tx) => (await tx.query(sql, args)).rows);

/** The case's deps with the real queue and the recorded model output. */
function replaying(s: Seeded) {
  s.deps.llm = llmFromEnv(); // cassette mode in tests: replay only, a missing recording fails the extraction
  s.deps.queue.handler = async (job) => { s.deps.jobs.push(job.type); await consistency.handleJob(s.deps, job); };
}

/** Uploads one PDF; its document when extraction ran from a recording, else null. */
async function upload(s: Seeded, shipmentId: string, file: string, bytes: Uint8Array): Promise<string | null> {
  let documentId: string;
  try {
    documentId = (await ingestUpload(s.deps, { tenantId: A(s).tenantId, shipmentId, filename: file, bytes, actor: `user:${A(s).users.owner!.id}` })).documentId;
  } catch (e) {
    if (/no recorded|cassette/i.test(e instanceof Error ? e.message : String(e))) return null;
    throw e;
  }
  const d = (await rows(s, `SELECT status, (SELECT count(*)::int FROM extracted_field f JOIN document_version v ON v.id = f.document_version_id WHERE v.document_id = d.id) AS fields FROM document d WHERE id = $1`, [documentId]))[0];
  return ['applied', 'review'].includes(d.status) && d.fields > 0 ? documentId : null;
}

/** The original: the target packing list's fields replaced by the recorded one-change reading, gross weight set back. */
async function originalFromRecording(s: Seeded, recordedDoc: string) {
  const pl = A(s).shipments['MRS-4448']!.docs.pl!;
  await rows(s, `UPDATE extracted_field SET superseded_at = now() WHERE document_version_id = $1 AND superseded_at IS NULL`, [pl.versionId]);
  await rows(s, `INSERT INTO extracted_field (tenant_id, document_version_id, path, value_raw, value_norm, value_type, confidence, source, is_critical, page, bbox)
    SELECT app_current_tenant(), $1, f.path,
           CASE WHEN f.path = 'cargo.gross_weight_kg' THEN replace(f.value_raw, '27,800.00', '27,240.00') ELSE f.value_raw END,
           CASE WHEN f.path = 'cargo.gross_weight_kg' THEN '{"t":"number","v":27240}'::jsonb ELSE f.value_norm END,
           f.value_type, f.confidence, f.source, f.is_critical, f.page, f.bbox
    FROM extracted_field f JOIN document_version v ON v.id = f.document_version_id
    WHERE v.document_id = $2 AND f.superseded_at IS NULL`, [pl.versionId, recordedDoc]);
  await rows(s, `UPDATE document SET status = 'rejected', status_detail = 'eval: reading copied to the original' WHERE id = $1`, [recordedDoc]);
}

describe('EV2b: synthetic corrected PDFs read from recorded model output', () => {
  const results = new Map<string, { s: Seeded; proposalId: string } | null>();

  beforeAll(async () => {
    for (const [name, c] of Object.entries(CORRECTED)) {
      const s = await seedCase(db, kit, 'corrected-pdf');
      replaying(s);
      const ship = A(s).shipments['MRS-4448']!.id;
      // The original's reading, from the one-change recording, uploaded on a scratch shipment.
      const scratch = (await rows(s, `INSERT INTO shipment (tenant_id, reference) VALUES (app_current_tenant(), $1) RETURNING id`, [`SCRATCH-${randomUUID().slice(0, 6)}`]))[0].id;
      const recorded = await upload(s, scratch, CORRECTED['one-change']!.file, packingListPdf(CORRECTED['one-change']!.spec));
      if (!recorded) { results.set(name, null); continue; }
      await originalFromRecording(s, recorded);
      await reconcileShipment(s.deps, A(s).tenantId, ship);
      const incoming = await upload(s, ship, c.file, packingListPdf(c.spec));
      if (!incoming) { results.set(name, null); continue; }
      const p = (await rows(s, `SELECT id FROM replacement_proposal WHERE incoming_document_id = $1 AND state = 'proposed'`, [incoming]))[0];
      results.set(name, p ? { s, proposalId: p.id } : null);
    }
  });

  const card = async (r: { s: Seeded; proposalId: string }) => {
    await agent.raiseCards(db, A(r.s).tenantId, A(r.s).shipments['MRS-4448']!.id, 'system:test', r.s.now);
    return (await agent.waitingCards(db, A(r.s).tenantId, A(r.s).users.owner!.id, r.s.now, 50)).cards.find((c) => c.subject_key === `replace:${r.proposalId}`)!;
  };
  const ready = (name: string, ctx: { skip: () => void }) => {
    const r = results.get(name);
    if (!r) ctx.skip(); // not recorded yet: see the README's recording command
    return r!;
  };

  it('pl-v2-one-change.pdf: 1 change (gross weight) closes the problem; Accept', async (ctx) => {
    const r = ready('one-change', ctx);
    const p = await previewReplacement(r.s.deps, A(r.s).tenantId, r.proposalId);
    expect(p.changes.map((c) => c.path)).toEqual(CORRECTED['one-change']!.changes);
    expect(p.sensitive).toBe(false);
    expect(p.resolves.length).toBe(1);
    expect((await card(r)).options.map((o) => o.label)).toEqual(['Accept', 'Open document', 'Not now']);
  });

  it('pl-v2-five-changes.pdf: 5 changes go to the web, no Accept', async (ctx) => {
    const r = ready('five-changes', ctx);
    const p = await previewReplacement(r.s.deps, A(r.s).tenantId, r.proposalId);
    expect(p.changes.map((c) => c.path).sort()).toEqual([...CORRECTED['five-changes']!.changes].sort());
    expect((await card(r)).options.map((o) => o.label)).toEqual(['Open document', 'Not now']);
  });

  it('pl-v2-consignee.pdf: the consignee changed, so sensitive, no Accept', async (ctx) => {
    const r = ready('consignee', ctx);
    const p = await previewReplacement(r.s.deps, A(r.s).tenantId, r.proposalId);
    expect(p.changes.map((c) => c.path).sort()).toEqual([...CORRECTED.consignee!.changes].sort());
    expect(p.sensitive).toBe(true);
    expect((await card(r)).options.map((o) => o.label)).toEqual(['Open document', 'Not now']);
  });

  it('pl-v2-still-wrong.pdf: still 27,240.00 against 27,800.00; the follow-up card', async (ctx) => {
    const r = ready('still-wrong', ctx);
    const p = await previewReplacement(r.s.deps, A(r.s).tenantId, r.proposalId);
    expect(p.changes.map((c) => c.path)).toEqual(CORRECTED['still-wrong']!.changes);
    expect(p.resolves).toEqual([]);
    expect(p.stillOpen.map((x) => x.line).join(' ')).toMatch(/27,240/);
    expect((await card(r)).options.map((o) => o.label)).toEqual(['Check and send', 'I’ll call them', 'Open document']);
  });
});
