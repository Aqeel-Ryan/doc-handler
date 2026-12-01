import { withTenant, type Tx } from '@marsa/db';
import { recordSuggestion, withAiTrace, type AiCall } from '@marsa/kernel';
import {
  audit, DOC_FAMILIES, DocType, EXTRACTION_SCHEMA_VERSION, fieldTypeOf, type DocFamily, type DocumentFieldView, type LayoutDoc, type LlmStructuredOutput,
  type NormalisedValue, type ShipmentContext,
} from '@marsa/kernel';
import type { Deps } from '../deps.ts';
import { snippetFor } from './evidence.ts';
import { classifyDocument, classifyHeuristic, type ClassificationReport } from './classify.ts';
import { gate, otherDetails, postprocess, postprocessWith, type FieldCandidate } from './postprocess.ts';
import { secondRead } from './second-read.ts';
import { planEscalation } from './escalate.ts';
import { applyChecks } from './validators.ts';
import { regionsFor, visionEscalate } from './vision-escalate.ts';
import { EXTRACTION_SCHEMA_VERSION_V2, v2Spec, v2StructureSpec } from '../extract-v2/spec.ts';
import { applyToShipment, type AppliedField } from './apply.ts';
import { documentVerifiers, fieldVerifiers } from '../verify/tier-a.ts';
import { decodeZatcaQr } from '@marsa/kernel';
import { decideDirection, findSellerVat, INVOICE_TYPES, listOwnVats, normaliseVat } from './direction.ts';
import { CassetteMissing, decodeQr, ObjectMissing, OcrCassetteMissing, renderForVision, visionImages } from '@marsa/platform';
import { refreshReplacementProposal } from '../versions/replace.ts';
import { applyDualRead, dualReadPaths, type DualReadOutcome } from './dual-read.ts';

/**
 * EXTRACT stage for one document version:
 *   classify -> (triage if < 0.80) -> layout -> structure (cached on content hash) -> ground,
 *   parse and score -> verify -> apply deadlines/context -> gate (auto-apply or review) -> reconcile.
 */
/**
 * Seconds per pipeline stage, saved on document_version.stage_timings at every exit (including
 * triage and errors) so slow stages can be found per document. A stage that did not run is null.
 */
export type StageName = 'cleanup_s' | 'ocr_s' | 'classify_s' | 'extract_s' | 'vision_s' | 'validators_s';
export class StageClock {
  readonly stages: Record<StageName, number | null> = { cleanup_s: null, ocr_s: null, classify_s: null, extract_s: null, vision_s: null, validators_s: null };
  private readonly start = performance.now();
  extractCached: boolean | null = null;
  ocrSource: string | null = null;

  async time<T>(stage: StageName, fn: () => Promise<T> | T): Promise<T> {
    const t = performance.now();
    try {
      return await fn();
    } finally {
      this.add(stage, (performance.now() - t) / 1000);
    }
  }
  add(stage: StageName, seconds: number) {
    this.stages[stage] = (this.stages[stage] ?? 0) + seconds;
  }
  set(stage: StageName, seconds: number) {
    this.stages[stage] = seconds;
  }
  toJSON(ended: string) {
    const r = (n: number | null) => (n == null ? null : Math.round(n * 100) / 100);
    return {
      ...Object.fromEntries(Object.entries(this.stages).map(([k, v]) => [k, r(v)])),
      total_s: r((performance.now() - this.start) / 1000),
      extract_cached: this.extractCached, ocr_source: this.ocrSource, ended, at: new Date().toISOString(),
    };
  }
}

/** Types the v1 schema cannot represent: read with the v2 catalogue whatever the company's setting. */
const V2_ONLY = new Set<string>(['supplier_invoice']);

export async function processDocumentVersion(deps: Deps, tenantId: string, documentVersionId: string): Promise<void> {
  const clock = new StageClock();
  let ended = 'error';
  try {
    await runPipeline(deps, tenantId, documentVersionId, clock);
    ended = (await withTenant(deps.db, tenantId, async (tx) => (await tx.query(
      `SELECT d.status FROM document_version v JOIN document d ON d.id = v.document_id WHERE v.id = $1`, [documentVersionId])).rows[0]?.status)) ?? 'unknown';
  } finally {
    await withTenant(deps.db, tenantId, (tx) => tx.query(
      `UPDATE document_version SET stage_timings = $2 WHERE id = $1`, [documentVersionId, JSON.stringify(clock.toJSON(ended))]))
      .catch(() => {}); // timing is diagnostics; never mask the pipeline's own outcome
  }
}

async function runPipeline(deps: Deps, tenantId: string, documentVersionId: string, clock: StageClock): Promise<void> {
  const loaded = await withTenant(deps.db, tenantId, async (tx) => {
    const r = await tx.query(
      `SELECT dv.*, d.shipment_id, d.doc_type, d.doc_type_source, d.id AS doc_id
       FROM document_version dv JOIN document d ON d.id = dv.document_id WHERE dv.id = $1`, [documentVersionId]);
    return r.rows[0];
  });
  if (!loaded) throw new Error(`document version ${documentVersionId} not found`);

  let bytes: Uint8Array;
  try {
    bytes = await deps.store.get(loaded.object_key, loaded.object_version_id);
  } catch (err) {
    // Permanent: queue retries cannot bring a deleted file back. Not offered for retry either.
    if (!(err instanceof ObjectMissing)) throw err;
    await toReview(deps, tenantId, loaded.doc_id, 'extraction_review', {
      reason: 'file_missing', message: 'The stored file for this document is missing from file storage, so it cannot be read.', detail: err.message,
    });
    return;
  }
  let layout: LayoutDoc;
  try {
    layout = await clock.time('ocr_s', () => deps.ocr.extract(bytes, loaded.mime_type, { languages: ['en', 'ar'] }));
    clock.ocrSource = layout.provider;
    if (layout.timings) {
      // image OCR reports cleanup and engine time itself; the wall time above covers both
      clock.set('cleanup_s', layout.timings.cleanupMs / 1000);
      clock.set('ocr_s', layout.timings.ocrMs / 1000);
    }
  } catch (err) {
    // No OCR on this environment (no sidecar, no recording): a person keys the fields in.
    if (err instanceof OcrCassetteMissing || /OCR sidecar URL not configured/.test((err as Error).message)) {
      await toReview(deps, tenantId, loaded.doc_id, 'extraction_review', {
        reason: 'ocr_unavailable', message: 'Scanned or image document: OCR is not configured on this environment. Enter the fields manually.',
      });
      return;
    }
    throw err;
  }

  if (layout.needsOcr) {
    await toReview(deps, tenantId, loaded.doc_id, 'extraction_review', layout.source === 'ocr'
      ? { reason: 'ocr_no_text', message: 'OCR found almost no text on this scan. Check the image quality, or enter the fields manually.' }
      : { reason: 'no_text_layer', message: 'Scanned or image document: no OCR provider for images is configured yet. Enter the fields manually.' });
    return;
  }

  // ── classify ──
  let docType: DocType | null = loaded.doc_type;
  let pendingSubtype: { family: DocFamily; report: ClassificationReport } | null = null;
  const heuristic = await clock.time('classify_s', () => classifyHeuristic(layout));
  if (loaded.doc_type_source === 'user' || loaded.doc_type_source === 'human_triage') {
    if (heuristic.docType && heuristic.confidence >= 0.9 && heuristic.docType !== docType) {
      await toReview(deps, tenantId, loaded.doc_id, 'classification_triage', {
        reason: 'declared_type_disagrees',
        message: `Uploaded as ${docType}, but the document title reads as ${heuristic.docType}.`,
        declared: docType, detected: heuristic.docType, evidence: heuristic.evidence,
      }, 'triage');
      return;
    }
  } else {
    const { result: decided, calls: classifyCalls } = await withAiTrace(() => classifyDocument(deps, layout, heuristic, (fn) => clock.time('classify_s', fn)));
    await withTenant(deps.db, tenantId, async (tx) => {
      await tx.query(
        `UPDATE document SET doc_type = $2, doc_type_confidence = $3, doc_type_source = $4, doc_family = $5 WHERE id = $1`,
        [loaded.doc_id, decided.docType, decided.confidence, decided.source, decided.family]);
      await audit(tx, { actor: 'system:extract', action: 'document.classified', entity: 'document', entityId: loaded.doc_id, data: { ...decided.report } });
      // the AI decision trail: what the document was taken to be, by the model when it was asked and by the title and layout rules when it was not
      await recordSuggestion(tx, { kind: 'document_classification', subjectType: 'document', subjectId: loaded.doc_id, shipmentId: loaded.shipment_id, source: decided.source === 'llm' ? 'model' : 'rules', calls: decided.source === 'llm' ? classifyCalls : [], promptVersion: decided.source === 'llm' ? undefined : 'classify-heuristic', model: decided.source === 'llm' ? undefined : null, inputRefs: { document_id: loaded.doc_id, pages_read: 1 }, output: { doc_type: decided.docType, outcome: decided.outcome, candidates: decided.report.candidates }, certainty: Math.round(decided.confidence * 100) / 100 });
    });
    if (decided.outcome === 'triage') {
      await toReview(deps, tenantId, loaded.doc_id, 'classification_triage', {
        reason: 'low_classification_confidence', message: 'Could not tell what kind of document this is.',
        candidate: decided.docType, confidence: decided.confidence, ...decided.report,
      }, 'triage');
      return;
    }
    docType = decided.docType;
    if (decided.outcome === 'family') {
      pendingSubtype = { family: decided.family!, report: decided.report };
      docType = DOC_FAMILIES[decided.family!].schemaType; // shared field catalogue
    }
  }
  // ── whose invoice: the seller's VAT number decides, not the title (extract/direction.ts) ──
  let qrFound: Awaited<ReturnType<typeof decodeQr>> | undefined;
  if (docType && !pendingSubtype && (INVOICE_TYPES as readonly string[]).includes(docType) && loaded.doc_type_source !== 'user' && loaded.doc_type_source !== 'human_triage') {
    qrFound = await decodeQr(bytes, loaded.mime_type);
    let qrVat: string | null = null;
    if (qrFound) { try { qrVat = decodeZatcaQr(qrFound.text).vatNo; } catch { /* a QR that is not an e-invoice names no seller */ } }
    const seller = findSellerVat(layout, qrVat);
    const own = (await withTenant(deps.db, tenantId, (tx) => listOwnVats(tx))).map((o) => normaliseVat(o.vat_no));
    const verdict = decideDirection(seller, own);
    const want = verdict.outcome === 'own' ? 'forwarder_invoice' : verdict.outcome === 'supplier' ? 'supplier_invoice' : null;
    const was = docType;
    await withTenant(deps.db, tenantId, async (tx) => {
      if (want && want !== was) await tx.query(`UPDATE document SET doc_type = $2, doc_type_confidence = 1, doc_type_source = 'heuristic' WHERE id = $1`, [loaded.doc_id, want]);
      await audit(tx, { actor: 'system:extract', action: 'document.direction', entity: 'document', entityId: loaded.doc_id, data: { outcome: verdict.outcome, reason: verdict.reason, from: was, to: want ?? was, sellerVat: seller.shown, via: seller.from } });
      await recordSuggestion(tx, { kind: 'document_classification', subjectType: 'document', subjectId: loaded.doc_id, shipmentId: loaded.shipment_id, source: 'rules', calls: [], promptVersion: 'direction-by-vat-2026-11-30.1',
        inputRefs: { document_id: loaded.doc_id, seller_vat: seller.shown, via: seller.from }, output: { direction: verdict.outcome, doc_type: want ?? was, overridden_from: want && want !== was ? was : null, reason: verdict.reason }, certainty: verdict.outcome === 'unconfirmed' ? 'unsure' : 'certain' } as never);
      if (verdict.outcome === 'unconfirmed') await openTask(tx, loaded.doc_id, 'manual_verification', { message: `Direction unconfirmed (own invoice or a supplier's?): ${verdict.reason}`, kind: 'direction_unconfirmed' });
    });
    if (want) docType = want;
  }
  const dt = docType!;

  // ── structure (cache on content hash) ──
  await withTenant(deps.db, tenantId, (tx) => tx.query(`UPDATE document SET status = 'extracting' WHERE id = $1`, [loaded.doc_id]));
  // Extraction v2 when the company switched it on (default off) and the provider can do it, or always for a type only v2 can read (the supplier invoice, whose lines v1 has no schema for); otherwise v1, unchanged.
  const useV2 = !!deps.llm.structureV2 && (V2_ONLY.has(dt) || await withTenant(deps.db, tenantId, async (tx) => !!(await tx.query(`SELECT extraction_v2 FROM company_setting`)).rows[0]?.extraction_v2));
  const schemaVersion = useV2 ? EXTRACTION_SCHEMA_VERSION_V2 : EXTRACTION_SCHEMA_VERSION;
  const cached = await withTenant(deps.db, tenantId, async (tx) => (await tx.query(
    `SELECT id, raw_output, model FROM extraction WHERE content_sha256 = $1 AND doc_type = $2 AND schema_version = $3 AND status = 'succeeded'`,
    [loaded.content_sha256, dt, schemaVersion])).rows[0]);

  let extractionId: string;
  let firstReadModel: string | null = null;
  let structCalls: AiCall[] = [];
  let output: LlmStructuredOutput;
  clock.extractCached = !!cached;
  if (cached) {
    extractionId = cached.id;
    firstReadModel = cached.model ?? null;
    output = cached.raw_output;
  } else {
    let r;
    try {
      const traced = await withAiTrace(() => clock.time('extract_s', () => useV2 ? deps.llm.structureV2!(layout, dt, schemaVersion, v2StructureSpec(dt)) : deps.llm.structure(layout, dt, schemaVersion)));
      r = traced.result; structCalls = traced.calls;
    } catch (err) {
      // No model configured (no recorded output, no credentials): a person keys the fields in.
      // Transient failures (network, rate limits) rethrow so the queue retries.
      if (err instanceof CassetteMissing || /api[_ ]?key|authentication|credentials/i.test((err as Error).message)) {
        await toReview(deps, tenantId, loaded.doc_id, 'extraction_review', {
          reason: 'extraction_unavailable',
          message: 'Automatic extraction is not configured on this environment. Enter the fields manually.',
        });
        return;
      }
      throw err;
    }
    const status = r.status === 'ok' ? 'succeeded' : r.status;
    extractionId = await withTenant(deps.db, tenantId, async (tx) => (await tx.query(
      `INSERT INTO extraction (tenant_id, content_sha256, doc_type, schema_version, provider, model, prompt_version, status,
         repair_attempted, raw_output, input_tokens, output_tokens)
       VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (tenant_id, content_sha256, doc_type, schema_version) DO UPDATE SET
         status = EXCLUDED.status, raw_output = EXCLUDED.raw_output, model = EXCLUDED.model, repair_attempted = EXCLUDED.repair_attempted
       RETURNING id`,
      [loaded.content_sha256, dt, schemaVersion, r.meta.provider, r.meta.model, r.meta.promptVersion, status,
        r.meta.repairAttempted, r.status === 'ok' ? JSON.stringify(r.output) : JSON.stringify({ error: r.error }),
        r.meta.inputTokens ?? null, r.meta.outputTokens ?? null])).rows[0].id);
    if (r.status !== 'ok') {
      await toReview(deps, tenantId, loaded.doc_id, 'extraction_review', {
        reason: `extraction_${r.status}`, message: `Automatic extraction failed (${r.status}): ${r.error}. Enter the fields manually.`,
      });
      return;
    }
    output = r.output;
    firstReadModel = r.meta.model ?? null;
  }

  let candidates = useV2 ? postprocessWith(v2Spec(dt), layout, output) : postprocess(dt, layout, output);
  // Format checks (container check digit, reference shape, dates, amounts, weights, currency, one value in two fields): a failure is the `failed_check` trigger below and keeps the value out of auto-apply.
  // A supplier invoice may carry an e-invoice QR code: its text is decoded from the page image by code (never asked of the model), so the checks compare exactly what the code holds.
  if (dt === 'supplier_invoice') {
    const qr = qrFound !== undefined ? qrFound : await decodeQr(bytes, loaded.mime_type);
    if (qr) candidates.push({ path: 'invoice.qr_text', type: 'text', raw: qr.text, norm: { t: 'text', v: qr.text, commercial: qr.text }, confidence: 1, reasons: ['decoded from the QR code on the page'], page: qr.page, bbox: null, blockIds: [], critical: false, decoded: true });
  }
  applyChecks(candidates);
  // A scan is cross-checked against the page image first, so a disagreement can be a routing trigger.
  const dual = layout.source === 'ocr' ? await clock.time('vision_s', () => dualRead(deps, bytes, loaded.mime_type, dt, candidates)) : null;
  // Model routing: only the fields with a trigger go to the task's escalation model (Sonnet by default for scans); accepted only on agreement (D-43). Its model is logged per field.
  const plan = planEscalation(dt, layout, candidates);
  let second: Awaited<ReturnType<typeof secondRead>> | null = null;
  if (plan) {
    try {
      // A scan: the stronger model reads the page IMAGE (full page + a close-up per flagged field), because it cannot fix an error in OCR text it is handed. If the image cannot be rendered or read, the text second read runs as before.
      if (layout.source === 'ocr') {
        try {
          const pagesAsked = [...new Set(candidates.filter((c) => plan.paths.has(c.path) && c.page !== null).map((c) => c.page!))];
          if (plan.absent.size) for (let p = 1; p <= Math.min(layout.pageCount || 1, 3); p++) pagesAsked.push(p);
          const render = await renderForVision(bytes, loaded.mime_type, pagesAsked.slice(0, 4), regionsFor(candidates, new Set(plan.paths.keys())));
          second = await clock.time('vision_s', () => visionEscalate(deps.llm, plan.model, render, dt, candidates, plan.paths, plan.absent));
          if (second.asked) candidates = second.candidates; else second = null;
        } catch (err) {
          if (!(err instanceof CassetteMissing)) throw err;
          second = null;
        }
      }
      if (!second) {
        second = await secondRead(deps.llm, plan.model, layout, dt, candidates, (c) => plan.paths.has(c.path), plan.paths, plan.absent, { replaceOnDisagree: true });
        candidates = second.candidates;
      }
    } catch (err) {
      if (!(err instanceof CassetteMissing)) throw err;
    }
  }
  // Checked again on what the escalation left: a corrected value that passes is released, a value still failing stays held whoever confirmed it.
  applyChecks(candidates);
  // Everything else printed on the document, for people to read: never a field, never reconciled.
  const other = otherDetails(layout, output, candidates);

  await withTenant(deps.db, tenantId, async (tx) => {
    const fieldIds = await persistFields(tx, documentVersionId, extractionId, candidates, layout, firstReadModel, { documentId: loaded.doc_id, shipmentId: loaded.shipment_id, calls: structCalls });
    if (second?.asked) {
      await audit(tx, { actor: 'system:extract', action: 'document.second_read', entity: 'document', entityId: loaded.doc_id,
        data: { asked: second.asked, accepted: second.accepted, ...second.usage } });
    }
    await tx.query(`UPDATE document_version SET other_details = $2 WHERE id = $1`, [documentVersionId, JSON.stringify(other.details)]);
    const ctx = await shipmentContext(tx, tenantId, loaded.shipment_id, deps.now());
    const cannotVerifyCritical = await clock.time('validators_s', () => runVerifiers(tx, deps, dt, documentVersionId, ctx));

    const current = await currentFields(tx, documentVersionId);
    // Draft vs final changes which milestone the document belongs to: apply to the shipment only once it is chosen.
    const issues = pendingSubtype ? [] : await applyToShipment(tx, deps.ref, { shipmentId: loaded.shipment_id, docType: dt, documentId: loaded.doc_id, fields: current, layout });

    if (issues.some((i) => i.kind === 'match_conflict')) {
      await tx.query(`UPDATE document SET status = 'match_conflict', status_detail = $2 WHERE id = $1`,
        [loaded.doc_id, issues.map((i) => i.detail).join('; ')]);
      await openTask(tx, loaded.doc_id, 'match_conflict', { message: 'This document may belong to another shipment.', issues });
      await audit(tx, { actor: 'system:extract', action: 'document.match_conflict', entity: 'document', entityId: loaded.doc_id, data: { issues } });
      return;
    }
    for (const issue of issues) {
      await openTask(tx, loaded.doc_id, 'manual_verification', { message: issue.detail, kind: issue.kind });
    }
    for (const c of cannotVerifyCritical) {
      await openTask(tx, loaded.doc_id, 'manual_verification', { message: `${c.path}: ${c.detail}`, kind: 'cannot_verify' });
    }

    // gate on the current rows (human corrections included)
    const reasons = new Map(candidates.map((c) => [c.path, c.reasons]));
    const g = gate(current.map((f) => ({ path: f.path, confidence: f.confidence, critical: f.critical, reasons: reasons.get(f.path) ?? [] })));
    // A value the dual read saw that OCR extraction lacks is a critical field we may have missed.
    for (const m of dual?.missing ?? []) {
      g.blocking.push({ path: m.path, confidence: 0, critical: true, reasons: [`dual read found "${m.value}" but OCR extraction has no matching value`] });
      g.autoApply = false;
    }
    const status = g.autoApply && !pendingSubtype ? 'applied' : 'review';
    await tx.query(`UPDATE document SET status = $2, status_detail = NULL WHERE id = $1`, [loaded.doc_id, status]);
    if (pendingSubtype) {
      const fam = DOC_FAMILIES[pendingSubtype.family];
      await openTask(tx, loaded.doc_id, 'subtype_choice', {
        message: `${fam.label}: draft or final? The markings do not decide it.`,
        family: pendingSubtype.family, options: fam.members, ...pendingSubtype.report,
      });
    }
    if (!g.autoApply) {
      await openTask(tx, loaded.doc_id, 'extraction_review', {
        reason: 'critical_fields_below_threshold',
        message: 'Some critical fields need confirmation.',
        fields: g.blocking.map((b) => ({ path: b.path, confidence: b.confidence, reasons: b.reasons })),
      });
    }
    await refreshReplacementProposal(tx, loaded.doc_id); // the number and type are known now
    await audit(tx, {
      actor: 'system:extract', action: 'document.extracted', entity: 'document', entityId: loaded.doc_id,
      data: { docType: pendingSubtype ? null : dt, family: pendingSubtype?.family ?? null, versionId: documentVersionId, fields: fieldIds.size, cached: !!cached, status, source: layout.source, provider: layout.provider, dualRead: dual,
        otherDetails: { kept: other.details.length, dropped: other.dropped } },
    });
  });

  await deps.queue.enqueue({ type: 'reconcile', tenantId, shipmentId: loaded.shipment_id });
}

/** Runs the vision cross-check over the original page images and adjusts candidate confidence in place. */
async function dualRead(deps: Deps, bytes: Uint8Array, mimeType: string, docType: DocType, candidates: Parameters<typeof applyDualRead>[1]): Promise<DualReadOutcome> {
  if (!deps.vision) return applyDualRead(docType, candidates, { status: 'error', error: 'no vision reader configured' });
  try {
    const r = await deps.vision.read(await visionImages(bytes, mimeType), docType, dualReadPaths(docType));
    return applyDualRead(docType, candidates, r);
  } catch (err) {
    // Fail safe: an unavailable cross-check keeps scanned values out of auto-apply, never lets them through.
    return applyDualRead(docType, candidates, { status: 'error', error: (err as Error).message });
  }
}

/**
 * Called when the queue has used every attempt on an extraction job. Without this the document would
 * stay "Checking…" forever; instead it goes to review with the error and can be retried.
 * Leaves a document alone if something else already moved it on.
 */
export async function markExtractionFailed(deps: Deps, tenantId: string, documentVersionId: string, error: string): Promise<void> {
  const doc = await withTenant(deps.db, tenantId, async (tx) => (await tx.query(
    `SELECT d.id, d.status FROM document_version v JOIN document d ON d.id = v.document_id WHERE v.id = $1`, [documentVersionId])).rows[0]);
  if (!doc || !['received', 'extracting'].includes(doc.status)) return;
  await toReview(deps, tenantId, doc.id, 'extraction_review', {
    reason: 'extraction_error', message: `Automatic extraction stopped after repeated errors: ${error}`,
  });
}

async function toReview(deps: Deps, tenantId: string, documentId: string, kind: 'classification_triage' | 'extraction_review', reason: Record<string, unknown>, status: 'triage' | 'review' = 'review') {
  await withTenant(deps.db, tenantId, async (tx) => {
    await tx.query(`UPDATE document SET status = $2, status_detail = $3 WHERE id = $1`, [documentId, status, String(reason.message ?? '')]);
    await openTask(tx, documentId, kind, reason);
    await audit(tx, { actor: 'system:extract', action: `document.${status}`, entity: 'document', entityId: documentId, data: reason });
  });
}

async function openTask(tx: Tx, documentId: string, kind: string, reason: Record<string, unknown>) {
  await tx.query(
    `INSERT INTO review_task (tenant_id, document_id, kind, reason) VALUES (app_current_tenant(), $1, $2, $3)
     ON CONFLICT (document_id, kind) WHERE state = 'open' DO UPDATE SET reason = EXCLUDED.reason`,
    [documentId, kind, JSON.stringify(reason)]);
}

/** Inserts model-sourced rows; a path already corrected by a human keeps the human value. */
async function persistFields(tx: Tx, versionId: string, extractionId: string, cands: FieldCandidate[], layout: LayoutDoc, firstReadModel: string | null, trail?: { documentId: string; shipmentId: string | null; calls: AiCall[] }): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  const human = new Set((await tx.query<{ path: string }>(
    `SELECT path FROM extracted_field WHERE document_version_id = $1 AND superseded_at IS NULL AND source = 'human'`, [versionId])).rows.map((r) => r.path));
  await tx.query(`UPDATE extracted_field SET superseded_at = now() WHERE document_version_id = $1 AND superseded_at IS NULL AND source = 'llm'`, [versionId]);
  for (const c of cands) {
    if (human.has(c.path)) continue;
    const r = await tx.query<{ id: string }>(
      `INSERT INTO extracted_field (tenant_id, document_version_id, extraction_id, path, value_raw, value_norm, value_type,
         confidence, confidence_reasons, page, bbox, block_ids, source, is_critical, snippet, read_model, escalated_because)
       VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'llm', $12, $13, $14, $15) RETURNING id`,
      [versionId, extractionId, c.path, c.raw, c.norm ? JSON.stringify(c.norm) : null, c.type, c.confidence,
        JSON.stringify(c.reasons), c.page, c.bbox ? JSON.stringify(c.bbox) : null, c.blockIds, c.critical, snippetFor(layout, c.blockIds), c.readModel ?? firstReadModel, c.escalatedBecause ?? []]);
    ids.set(c.path, r.rows[0]!.id);
    // the AI decision trail: each value the model read, with where on the document and how sure it was, until a person confirms or corrects it
    if (trail && !c.decoded) await recordSuggestion(tx, { kind: 'extraction_value', subjectType: 'extracted_field', subjectId: r.rows[0]!.id, shipmentId: trail.shipmentId, source: 'model', calls: trail.calls, model: c.readModel ?? firstReadModel, inputRefs: { document_id: trail.documentId, document_version_id: versionId, extraction_id: extractionId, page: c.page, block_ids: c.blockIds }, output: { path: c.path, value: c.raw }, certainty: c.confidence });
  }
  return ids;
}

export async function currentFields(tx: Tx, versionId: string): Promise<Array<AppliedField & { critical: boolean; type: string }>> {
  const r = await tx.query(
    `SELECT id, path, value_raw, value_norm, confidence, is_critical, value_type FROM extracted_field
     WHERE document_version_id = $1 AND superseded_at IS NULL`, [versionId]);
  return r.rows.map((x) => ({ id: x.id, path: x.path, raw: x.value_raw, norm: x.value_norm as NormalisedValue | null, confidence: x.confidence, critical: x.is_critical, type: x.value_type }));
}

export async function shipmentContext(tx: Tx, tenantId: string, shipmentId: string, now: Date): Promise<ShipmentContext> {
  const s = (await tx.query(`SELECT direction, mode, origin_country, destination_country FROM shipment WHERE id = $1`, [shipmentId])).rows[0];
  const t = (await tx.query(`SELECT country FROM tenant WHERE id = app_current_tenant()`)).rows[0];
  const jurisdiction = s?.direction === 'export' ? s.origin_country : s?.destination_country ?? t?.country ?? 'QA';
  return { tenantId, shipmentId, jurisdiction: jurisdiction ?? 'QA', direction: s?.direction, mode: s?.mode, now };
}

/** Runs field and document verifiers on the current fields; returns critical fields that came back cannot_verify. */
export async function runVerifiers(tx: Tx, deps: Deps, docType: DocType, versionId: string, ctx: ShipmentContext) {
  const fields = await currentFields(tx, versionId);
  const cannot: Array<{ path: string; detail: string }> = [];
  const verifiers = fieldVerifiers(deps.ref);
  const save = async (fieldId: string, verifierId: string, o: { status: string; detail?: string; source: string; checkedAt: Date; evidence?: unknown }) => {
    await tx.query(
      `INSERT INTO verification_result (tenant_id, extracted_field_id, verifier_id, status, detail, source, checked_at, evidence)
       VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (extracted_field_id, verifier_id) DO UPDATE SET status = EXCLUDED.status, detail = EXCLUDED.detail,
         source = EXCLUDED.source, checked_at = EXCLUDED.checked_at, evidence = EXCLUDED.evidence`,
      [fieldId, verifierId, o.status, o.detail ?? null, o.source, o.checkedAt, o.evidence === undefined ? null : JSON.stringify(o.evidence)]);
  };
  for (const f of fields) {
    if (!f.raw) continue;
    const type = f.type ?? fieldTypeOf(f.path);
    for (const v of verifiers.filter((v) => v.field === type)) {
      const o = await v.verify(f.raw, ctx);
      await save(f.id, v.id, o);
      if (o.status === 'cannot_verify' && f.critical) cannot.push({ path: f.path, detail: o.detail ?? 'cannot verify' });
    }
  }
  const view: DocumentFieldView = {
    docType,
    get: (p) => { const f = fields.find((x) => x.path === p); return f ? { id: f.id, raw: f.raw, norm: f.norm, confidence: f.confidence } : undefined; },
    list: (prefix) => fields.filter((x) => x.path.startsWith(prefix)).map((f) => ({ path: f.path, id: f.id, raw: f.raw, norm: f.norm, confidence: f.confidence })),
  };
  // One verifier may report several checks on one field (gross ≥ net, density): worst status wins.
  const rank = { failed: 2, cannot_verify: 1, verified: 0 } as const;
  for (const dv of documentVerifiers) {
    const byField = new Map<string, { status: 'verified' | 'failed' | 'cannot_verify'; details: string[]; source: string; checkedAt: Date; evidence: unknown[] }>();
    for (const r of await dv.verify(view, ctx)) {
      const cur = byField.get(r.fieldId);
      if (!cur) {
        byField.set(r.fieldId, { status: r.outcome.status, details: [r.outcome.detail ?? ''], source: r.outcome.source, checkedAt: r.outcome.checkedAt, evidence: [r.outcome.evidence] });
      } else {
        if (rank[r.outcome.status] > rank[cur.status]) cur.status = r.outcome.status;
        cur.details.push(r.outcome.detail ?? '');
        cur.evidence.push(r.outcome.evidence);
      }
    }
    for (const [fieldId, o] of byField) {
      await save(fieldId, dv.id, { status: o.status, detail: o.details.filter(Boolean).join('; '), source: o.source, checkedAt: o.checkedAt, evidence: o.evidence });
    }
  }
  return cannot;
}

export type { LayoutDoc };
