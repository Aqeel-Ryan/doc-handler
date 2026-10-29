import {
  BadRequestException, Body, Controller, Delete, Get, HttpCode, Patch, Query, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Req, Res,
  UploadedFile, UseInterceptors, PayloadTooLargeException, UnsupportedMediaTypeException, ConflictException, UnprocessableEntityException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { withoutViewer, withTenant } from '@marsa/db';
import { audit } from '@marsa/kernel';
import {
  addFindingComment, chooseDocumentSubtype, completeTask, retryExtraction, ingestUpload, purgeAllDue, purgeCandidates, purgeShipment, setTolerance,
  SettingsError, toleranceView, queries, reconcileShipment, ReviewError, setDocumentType, readAgain,
  shipmentDocumentLegs, documentProblems, setHandling, requestDrafts, shipmentContacts, saveShipmentContact, JobError,
  answerPairing, decideReplacement, ReplacementError, extractionV2Enabled, setExtractionV2, reextractShipment, reextractPreview, PairingError,
  setFindingState, setShipmentArchived, ShipmentError, submitFieldReview, updateShipment, UploadRejected, type Deps,
} from '@marsa/module-consistency';
import { lookupTariffLine } from '@marsa/module-requirements';
import { ManualProvider, listLegs, refreshShipment, saveLeg, setTrackingSettings, timeHistory, trackingSettings, TrackingError } from '@marsa/module-tracking';
import type { ZodTypeAny, z } from 'zod';
import { DEPS, type AuthedRequest } from './auth.ts';
import { AnyUser, Need, Public, requireCan } from './permissions.ts';
import { actorNames, isParticipant, visibleDocument, visibleFinding, visibleShipment, visibleTask } from './visibility.ts';
import { isCustomerRecipient } from '@marsa/access';
import { meFor } from './auth-controller.ts';
import { homeData } from './home.ts';
import { openApiDocument } from './openapi.ts';
import * as S from './schemas.ts';


function parse<T extends ZodTypeAny>(schema: T, body: unknown): z.infer<T> {
  const r = schema.safeParse(body ?? {});
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  return r.data;
}

function mapErrors(err: unknown): never {
  if (err instanceof UploadRejected) {
    if (err.code === 'not_found') throw new NotFoundException(err.message);
    if (err.code === 'too_large') throw new PayloadTooLargeException(err.message);
    if (err.code === 'extension' || err.code === 'mime_mismatch') throw new UnsupportedMediaTypeException(err.message);
    if (err.code === 'page_limit') throw new ConflictException(err.message);
    if (err.code === 'unreadable') throw new UnprocessableEntityException(err.message);
    throw new BadRequestException(err.message);
  }
  if (err instanceof ReviewError) throw new BadRequestException(err.message);
  if (err instanceof SettingsError) throw new BadRequestException(err.message);
  if (err instanceof ShipmentError) {
    if (err.code === 'not_found') throw new NotFoundException(err.message);
    throw new ConflictException(err.message);
  }
  throw err;
}

@Controller()
export class SystemController {
  @Public()
  @Get('health') health() {
    return { ok: true };
  }
  @Public()
  @Get('openapi.json') openapi() {
    return openApiDocument();
  }
}

@Controller()
export class RequirementsController {
  // "not found" is an answer from the tariff, not an error: always 200.
  @Need('shipment.view')
  @Get('customs-lookup/:code')
  customsLookup(@Param('code') code: string) {
    return lookupTariffLine(code);
  }
}

@Controller()
export class ConsistencyController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @AnyUser()
  @Get('me')
  me(@Req() req: AuthedRequest) {
    return meFor(this.deps, req);
  }

  @Need('shipment.view')
  @Get('home')
  home(@Req() req: AuthedRequest) {
    return homeData(this.deps, req.tenantId, this.deps.now(), req.actor, req.session?.timezone);
  }

  @Need('shipment.view')
  @Get('home/counts')
  async homeCounts(@Req() req: AuthedRequest) {
    const h = await homeData(this.deps, req.tenantId, this.deps.now(), req.actor, req.session?.timezone);
    return { today: h.counts.needYou, review: h.counts.review };
  }

  @Need('shipment.view')
  @Get('today')
  today(@Req() req: AuthedRequest) {
    return queries.today(this.deps.db, req.tenantId, this.deps.now());
  }

  @AnyUser()
  @Get('tenant')
  tenant(@Req() req: AuthedRequest) {
    return withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(`SELECT name, country FROM tenant LIMIT 1`)).rows[0] ?? null);
  }

  @Need('shipment.view')
  @Get('shipments')
  shipments(@Req() req: AuthedRequest, @Query('archived') archived?: string, @Query('q') q?: string, @Query('unassigned') unassigned?: string) {
    // "Unassigned" only means something to people who can see every shipment.
    const onlyUnassigned = unassigned === '1' && (!req.session || req.session.scope === 'all');
    return queries.listShipments(this.deps.db, req.tenantId, { archived: archived === '1' || archived === 'true', q: q?.slice(0, 100) ?? null, unassigned: onlyUnassigned });
  }

  @Need('shipment.create')
  @Post('shipments')
  async createShipment(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(S.CreateShipment, body);
    // Tenant-wide: the reference must be unique across the company, including shipments the person cannot see.
    return withoutViewer(() => withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await tx.query(
        `INSERT INTO shipment (tenant_id, reference, is_retrospective, direction, mode, origin_country, destination_country, booking_no, bl_no, is_free_zone)
         VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (tenant_id, reference) DO NOTHING RETURNING *`,
        [b.reference, b.is_retrospective ?? false, b.direction ?? null, b.mode ?? null, b.origin_country ?? null, b.destination_country ?? null,
          b.booking_no || null, b.bl_no || null, b.is_free_zone ?? false]);
      // Generic on purpose: says the reference is taken, nothing about a shipment the person may not see.
      if (!r.rows[0]) throw new ConflictException('That reference is already in use. Choose another one.');
      await audit(tx, { actor: req.actor, action: 'shipment.created', entity: 'shipment', entityId: r.rows[0].id, data: b });
      if (req.session) {
        await tx.query(
          `INSERT INTO shipment_participant (tenant_id, shipment_id, user_id, source, added_by) VALUES (app_current_tenant(), $1, $2, 'creator', $3)`,
          [r.rows[0].id, req.session.userId, req.actor]);
        await audit(tx, { actor: req.actor, action: 'shipment.participant_added', entity: 'shipment', entityId: r.rows[0].id, data: { user_id: req.session.userId, source: 'creator' } });
      }
      return r.rows[0];
    }));
  }

  @Need('shipment.view')
  @Get('shipments/:id')
  async shipment(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const f = await queries.shipmentFile(this.deps.db, req.tenantId, id, this.deps.rules);
    if (!f) throw new NotFoundException();
    const names = await withTenant(this.deps.db, req.tenantId, (tx) => actorNames(tx, [
      ...f.timeline.map((e) => e.actor as string), ...f.findings.flatMap((x) => x.activity.map((a: { actor: string }) => a.actor)),
    ]));
    const label = (a: string) => ({ actor_name: names.get(a)?.name ?? a, actor_unverified: names.get(a)?.unverified ?? true });
    return {
      ...f,
      timeline: f.timeline.map((e) => ({ ...e, ...label(e.actor) })),
      findings: f.findings.map((x) => ({ ...x, activity: x.activity.map((a: { actor: string }) => ({ ...a, ...label(a.actor) })) })),
    };
  }

  @Need('shipment.create')
  @Patch('shipments/:id')
  async editShipment(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(S.UpdateShipment, body);
    try {
      await visibleShipment(this.deps, req, id);
      return await withoutViewer(() => updateShipment(this.deps, req.tenantId, id, b, req.actor));
    } catch (e) {
      mapErrors(e);
    }
  }

  @Need('shipment.archive')
  @Post('shipments/:id/archive')
  @HttpCode(200)
  async archiveShipment(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(S.ArchiveShipment, body);
    try {
      await visibleShipment(this.deps, req, id);
      return await withoutViewer(() => setShipmentArchived(this.deps, req.tenantId, id, b.archived, req.actor));
    } catch (e) {
      mapErrors(e);
    }
  }

  @Need('document.upload')
  @Post('shipments/:id/documents')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 25 * 1024 * 1024 } }))
  async upload(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: Express.Multer.File | undefined, @Body() body: unknown) {
    if (!file) throw new BadRequestException('file is required');
    const b = parse(S.UploadFields, body);
    await visibleShipment(this.deps, req, id);
    try {
      const r = await withoutViewer(() => ingestUpload(this.deps, {
        tenantId: req.tenantId, shipmentId: id, filename: file.originalname, bytes: new Uint8Array(file.buffer),
        docType: b.doc_type ?? null, actor: req.actor, confirmLargeDocument: b.confirm_large_document === 'true',
        idempotencyKey: (req.headers['idempotency-key'] as string | undefined) ?? null,
      }));
      // "This file was already uploaded": point at the earlier upload only if this person can see it.
      let earlier: { shipmentId: string; reference: string } | null = null;
      if (r.sameShipment) earlier = { shipmentId: id, reference: (await visibleShipment(this.deps, req, id)).reference };
      else if (r.earlier) {
        // The earliest other copy this person can see (row-level security hides the rest); none: no reference at all.
        const s = await withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(
          `SELECT s.id, s.reference FROM document_version v JOIN document d ON d.id = v.document_id JOIN shipment s ON s.id = d.shipment_id
           WHERE v.content_sha256 = (SELECT content_sha256 FROM document_version WHERE id = $1) AND d.id <> $2
           ORDER BY v.created_at LIMIT 1`, [r.documentVersionId, r.documentId])).rows[0]);
        earlier = s ? { shipmentId: s.id, reference: s.reference } : null;
      }
      return { documentId: r.documentId, documentVersionId: r.documentVersionId, duplicate: r.duplicate, sameShipment: !!r.sameShipment, earlier };
    } catch (e) {
      mapErrors(e);
    }
  }

  @Need('finding.resolve')
  @Post('shipments/:id/reconcile')
  @HttpCode(200)
  async reconcile(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await visibleShipment(this.deps, req, id);
    return withoutViewer(() => reconcileShipment(this.deps, req.tenantId, id));
  }

  @Need('shipment.view')
  @Get('documents/:id/file')
  async file(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const f = await queries.documentFile(this.deps.db, req.tenantId, id);
    if (!f) throw new NotFoundException();
    let bytes: Uint8Array;
    try {
      bytes = await this.deps.store.get(f.object_key, f.object_version_id);
    } catch {
      throw new NotFoundException('stored file not found');
    }
    res.setHeader('Content-Type', f.mime_type);
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(f.filename)}"`);
    // Never cached: a shared phone must not keep a file after sign-out or a change of access.
    res.setHeader('Cache-Control', 'no-store');
    res.end(Buffer.from(bytes));
  }

  @Need('shipment.view')
  @Get('documents/:id/review')
  async review(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const r = await queries.documentForReview(this.deps.db, req.tenantId, id);
    if (!r) throw new NotFoundException();
    return r;
  }

  @Need('finding.resolve')
  @Post('documents/:id/review')
  @HttpCode(200)
  async submitReview(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(S.ReviewSubmission, body);
    try {
      await visibleDocument(this.deps, req, id);
      return await withoutViewer(() => submitFieldReview(this.deps, req.tenantId, id, b.decisions, req.actor));
    } catch (e) {
      mapErrors(e);
    }
  }

  /** Answers to "which packing list line matches invoice line 3?" (extraction v2). */
  @Need('finding.resolve')
  @Post('documents/:id/pairing')
  @HttpCode(200)
  async pairing(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(S.PairingAnswers, body);
    try {
      await visibleDocument(this.deps, req, id);
      return await withoutViewer(() => answerPairing(this.deps, req.tenantId, id, b.answers.map((a) => ({ invoiceLine: a.invoice_line, packingLine: a.packing_line })), req.actor));
    } catch (e) {
      if (e instanceof PairingError) throw new BadRequestException(e.message);
      throw e;
    }
  }

  // ── vessel tracking (module-tracking; a company setting, off by default) ──
  @Need('team.manage')
  @Get('settings/tracking')
  async trackingSettingsGet(@Req() req: AuthedRequest) {
    const t = await trackingSettings(this.deps.db, req.tenantId);
    return { enabled: t.enabled, alert_hours: t.alertHours, provider: 'manual' };
  }

  @Need('team.manage')
  @Post('settings/tracking')
  @HttpCode(200)
  async trackingSettingsSet(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(S.TrackingSettings, body);
    try {
      const t = await setTrackingSettings(this.deps.db, req.tenantId, { enabled: b.enabled, alertHours: b.alert_hours }, req.actor);
      return { enabled: t.enabled, alert_hours: t.alertHours };
    } catch (e) {
      if (e instanceof TrackingError) throw new BadRequestException(e.message);
      throw e;
    }
  }

  /** The Voyage panel: saved legs with their times, else the legs the documents describe (no dates yet), plus the history of every change. */
  @Need('shipment.view')
  @Get('shipments/:id/voyage')
  async voyage(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await visibleShipment(this.deps, req, id);
    const t = await trackingSettings(this.deps.db, req.tenantId);
    if (!t.enabled) return { enabled: false, legs: [], history: [], alert_hours: t.alertHours, provider: 'manual' };
    const saved = await listLegs(this.deps.db, req.tenantId, id);
    // Legs a person has saved win; legs the documents describe and nobody has dated yet are listed beside them.
    const docs = await shipmentDocumentLegs(this.deps.db, req.tenantId, id);
    const fromDocs = docs.legs.filter((l) => !saved.some((s) => s.sequence === l.sequence)).map((l) => ({
      id: null, sequence: l.sequence, vessel: l.vessel, imo: l.imo, voyage: l.voyage, loadPort: l.loadPort, dischargePort: l.dischargePort,
      scheduledDeparture: null, latestDeparture: null, scheduledArrival: null, latestArrival: null, lastUpdateAt: null, updateSource: null, fromDocuments: true,
    }));
    const legs = [...saved, ...fromDocs].sort((a, b) => a.sequence - b.sequence);
    return { enabled: true, legs, history: await timeHistory(this.deps.db, req.tenantId, id), alert_hours: t.alertHours, provider: 'manual', from_documents: docs.from };
  }

  /** A person enters or updates a leg's dates (the Manual provider). Every change is kept; a large arrival move alerts the people on the shipment. */
  @Need('document.upload')
  @Post('shipments/:id/voyage/legs/:sequence')
  @HttpCode(200)
  async saveVoyageLeg(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('sequence') sequence: string, @Body() body: unknown) {
    const b = parse(S.LegBody, body);
    await visibleShipment(this.deps, req, id);
    if (!(await trackingSettings(this.deps.db, req.tenantId)).enabled) throw new ConflictException('Vessel tracking is not switched on for this company.');
    const d = (v: string | null | undefined) => (v === undefined ? undefined : v === null ? null : new Date(v));
    try {
      return await withoutViewer(() => saveLeg(this.deps.db, req.tenantId, id, {
        sequence: Number(sequence), vessel: b.vessel, imo: b.imo, voyage: b.voyage, loadPort: b.load_port, dischargePort: b.discharge_port,
        scheduledDeparture: d(b.scheduled_departure), latestDeparture: d(b.latest_departure), scheduledArrival: d(b.scheduled_arrival), latestArrival: d(b.latest_arrival),
      }, 'manual', req.actor, this.deps.now()));
    } catch (e) {
      if (e instanceof TrackingError) throw new BadRequestException(e.message);
      throw e;
    }
  }

  /** Ask the provider again. With the Manual provider (the only one shipped) nothing is asked of anyone. */
  @Need('document.upload')
  @Post('shipments/:id/voyage/refresh')
  @HttpCode(200)
  async refreshVoyage(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await visibleShipment(this.deps, req, id);
    if (!(await trackingSettings(this.deps.db, req.tenantId)).enabled) throw new ConflictException('Vessel tracking is not switched on for this company.');
    const r = await withoutViewer(() => refreshShipment(this.deps.db, req.tenantId, id, new ManualProvider(), req.actor, this.deps.now()));
    return { ...r, note: 'No live tracking provider is connected: dates are entered by hand.' };
  }

  /** "Add expected document": a manual entry for this shipment's Documents checklist. Requirements themselves still come only from the rules. */
  @Need('document.upload')
  @Post('shipments/:id/expected-documents')
  @HttpCode(200)
  async addExpected(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(S.ExpectedDocument, body);
    await visibleShipment(this.deps, req, id);
    return withoutViewer(() => withTenant(this.deps.db, req.tenantId, async (tx) => {
      await tx.query(`INSERT INTO shipment_expected_document (tenant_id, shipment_id, doc_type, added_by) VALUES (app_current_tenant(), $1, $2, $3) ON CONFLICT (shipment_id, doc_type) DO NOTHING`, [id, b.doc_type, req.actor]);
      await audit(tx, { actor: req.actor, action: 'shipment.expected_document_added', entity: 'shipment', entityId: id, data: { doc_type: b.doc_type } });
      return { ok: true };
    }));
  }

  @Need('document.upload')
  @Delete('shipments/:id/expected-documents/:docType')
  async removeExpected(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('docType') docType: string) {
    await visibleShipment(this.deps, req, id);
    return withoutViewer(() => withTenant(this.deps.db, req.tenantId, async (tx) => {
      await tx.query(`DELETE FROM shipment_expected_document WHERE shipment_id = $1 AND doc_type = $2`, [id, docType]);
      await audit(tx, { actor: req.actor, action: 'shipment.expected_document_removed', entity: 'shipment', entityId: id, data: { doc_type: docType } });
      return { ok: true };
    }));
  }

  // ── the review job: problems on this document, how each is handled, the request to send, who the parties are ──
  @Need('shipment.view')
  @Get('documents/:id/problems')
  async problemsOnDocument(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await visibleDocument(this.deps, req, id);
    return documentProblems(this.deps, req.tenantId, id);
  }

  @Need('finding.resolve')
  @Post('findings/:id/handling')
  @HttpCode(200)
  async handling(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(S.FindingHandling, body);
    await visibleFinding(this.deps, req, id);
    try {
      return await withoutViewer(() => setHandling(this.deps, req.tenantId, id, b.handling, b.note ?? null, req.actor));
    } catch (e) {
      if (e instanceof JobError) throw new BadRequestException(e.message);
      throw e;
    }
  }

  @Need('message.draft')
  @Get('documents/:id/request-drafts')
  async requestDraftsFor(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await visibleDocument(this.deps, req, id);
    return requestDrafts(this.deps, req.tenantId, id);
  }

  @Need('shipment.view')
  @Get('shipments/:id/contacts')
  async contacts(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await visibleShipment(this.deps, req, id);
    return shipmentContacts(this.deps, req.tenantId, id);
  }

  @Need('message.draft')
  @Post('shipments/:id/contacts/:role')
  @HttpCode(200)
  async saveContact(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('role') role: string, @Body() body: unknown) {
    const b = parse(S.ShipmentContactBody, body);
    await visibleShipment(this.deps, req, id);
    if (!/^[a-z_]{3,30}$/.test(role)) throw new BadRequestException('unknown party role');
    try {
      return await withoutViewer(() => saveShipmentContact(this.deps, req.tenantId, id, role, { name: b.name, email: b.email }, req.actor));
    } catch (e) {
      if (e instanceof JobError) throw new BadRequestException(e.message);
      throw e;
    }
  }

  /** One click: Replace (the new file becomes the next version), Keep both, or Not related. Never automatic. */
  @Need('finding.resolve')
  @Post('replacements/:id/decide')
  @HttpCode(200)
  async decideReplacementProposal(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(S.ReplacementDecisionBody, body);
    const p = await withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(`SELECT incoming_document_id FROM replacement_proposal WHERE id = $1`, [id])).rows[0]);
    if (!p) throw new NotFoundException();
    await visibleDocument(this.deps, req, p.incoming_document_id);
    try {
      return await withoutViewer(() => decideReplacement(this.deps, req.tenantId, id, b.decision, req.actor));
    } catch (e) {
      if (e instanceof ReplacementError) throw new ConflictException(e.message);
      throw e;
    }
  }

  @Need('team.manage')
  @Get('settings/extraction-v2')
  async extractionV2(@Req() req: AuthedRequest) {
    return { enabled: await extractionV2Enabled(this.deps.db, req.tenantId) };
  }

  /** Owner only. Off by default. Only changes how documents are read from now on; nothing is read again by itself. */
  @Need('team.manage')
  @Post('settings/extraction-v2')
  @HttpCode(200)
  async setV2(@Req() req: AuthedRequest, @Body() body: unknown) {
    return setExtractionV2(this.deps.db, req.tenantId, parse(S.ExtractionV2, body).enabled, req.actor);
  }

  @Need('team.manage')
  @Get('shipments/:id/reextract')
  async reextractInfo(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await visibleShipment(this.deps, req, id);
    return { enabled: await extractionV2Enabled(this.deps.db, req.tenantId), ...(await reextractPreview(this.deps.db, req.tenantId, id)) };
  }

  /** Owner only: read this shipment's documents again with the extraction that is on. Never automatic. */
  @Need('team.manage')
  @Post('shipments/:id/reextract')
  @HttpCode(200)
  async reextract(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await visibleShipment(this.deps, req, id);
    return withoutViewer(() => reextractShipment(this.deps, req.tenantId, id, req.actor));
  }

  @Need('finding.resolve')
  @Post('documents/:id/type')
  @HttpCode(200)
  async setType(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(S.SetType, body);
    try {
      await visibleDocument(this.deps, req, id);
      await withoutViewer(() => setDocumentType(this.deps, req.tenantId, id, b.doc_type, req.actor));
      return { ok: true };
    } catch (e) {
      mapErrors(e);
    }
  }

  /** Re-runs extraction where it could not run or failed (not for low-confidence review). */
  @Need('finding.resolve')
  @Post('documents/:id/retry-extraction')
  @HttpCode(200)
  async retryDocument(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    try {
      await visibleDocument(this.deps, req, id);
      return { queued: await withoutViewer(() => retryExtraction(this.deps, req.tenantId, { documentId: id }, req.actor)) };
    } catch (e) {
      mapErrors(e);
    }
  }

  /** A document stuck "being read" (its reading job was lost): put the same job back in the queue. */
  @Need('document.upload')
  @Post('documents/:id/read-again')
  @HttpCode(200)
  async readDocumentAgain(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    try {
      await visibleDocument(this.deps, req, id);
      await withoutViewer(() => readAgain(this.deps, req.tenantId, id, req.actor));
      return { ok: true };
    } catch (e) {
      mapErrors(e);
    }
  }

  @Need('finding.resolve')
  @Post('shipments/:id/retry-extraction')
  @HttpCode(200)
  async retryShipment(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await visibleShipment(this.deps, req, id);
    return { queued: await withoutViewer(() => retryExtraction(this.deps, req.tenantId, { shipmentId: id }, req.actor)) };
  }

  /** One-click draft vs final for a document extracted under its family (D-25). */
  @Need('finding.resolve')
  @Post('documents/:id/subtype')
  @HttpCode(200)
  async setSubtype(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(S.SetType, body);
    try {
      await visibleDocument(this.deps, req, id);
      return await withoutViewer(() => chooseDocumentSubtype(this.deps, req.tenantId, id, b.doc_type, req.actor));
    } catch (e) {
      mapErrors(e);
    }
  }

  @Need('shipment.view')
  @Get('review-tasks')
  tasks(@Req() req: AuthedRequest) {
    return queries.reviewQueue(this.deps.db, req.tenantId);
  }

  /** Guided review: the documents with something open, one item each; optionally one shipment or one document. */
  @Need('shipment.view')
  @Get('review-items')
  items(@Req() req: AuthedRequest, @Query('shipment') shipment?: string, @Query('document') document?: string) {
    const ok = (v?: string) => (v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) ? v : undefined);
    if ((shipment && !ok(shipment)) || (document && !ok(document))) throw new BadRequestException('Not a valid id.');
    return queries.reviewItems(this.deps.db, req.tenantId, { shipmentId: ok(shipment), documentId: ok(document) });
  }

  @Need('finding.resolve')
  @Post('review-tasks/:id/complete')
  @HttpCode(200)
  async complete(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(S.TaskComplete, body);
    await visibleTask(this.deps, req, id);
    if (!(await withoutViewer(() => completeTask(this.deps, req.tenantId, id, req.actor, b.note)))) throw new NotFoundException();
    return { ok: true };
  }

  @Need('finding.resolve')
  @Post('findings/:id/state')
  @HttpCode(200)
  async findingState(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(S.FindingStateChange, body);
    await visibleFinding(this.deps, req, id);
    // Tenant-wide: calibration counts every finding of the rule in the company, as before.
    const r = await withoutViewer(() => setFindingState(this.deps, req.tenantId, id, b.state, req.actor, b.note));
    if (!r) throw new NotFoundException();
    return r;
  }

  @Need(['finding.resolve', 'message.draft'])
  @Post('findings/:id/comments')
  @HttpCode(200)
  async comment(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(S.FindingComment, body);
    await visibleFinding(this.deps, req, id);
    const r = await withoutViewer(() => addFindingComment(this.deps, req.tenantId, id, b.text, req.actor));
    if (!r) throw new NotFoundException();
    return r;
  }

  /** Phase 1: approving a draft records it in the audit trail. Nothing is sent (docs/NEXT-OCR-AND-UI.md). */
  @Need('message.approve_send')
  @Post('findings/:id/draft/approve')
  @HttpCode(200)
  async approveDraft(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(S.DraftApprove, body);
    const f = await visibleFinding(this.deps, req, id);
    const onShipment = await withTenant(this.deps.db, req.tenantId, (tx) => isParticipant(tx, f.shipment_id, req.session?.userId));
    await requireCan(this.deps, req, 'message.approve_send', { isParticipant: onShipment, recipientIsCustomer: isCustomerRecipient(f.direction, f.owner_party_role) });
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const f = (await tx.query(`SELECT id FROM finding WHERE id = $1 AND state = 'open'`, [id])).rows[0];
      if (!f) throw new NotFoundException('no open finding with that id');
      await audit(tx, { actor: req.actor, action: 'draft.approved', entity: 'finding', entityId: id, data: { text: b.text } });
      return { ok: true };
    });
  }

  // ── settings: rule tolerances only. No roles in Phase 1; admin-only before a second user (D-24) ──

  @Need('settings.templates_rules')
  @Get('settings/tolerances')
  tolerances(@Req() req: AuthedRequest) {
    return toleranceView(this.deps.db, req.tenantId, this.deps.rules);
  }

  @Need('settings.templates_rules')
  @Post('settings/tolerances/:ruleId')
  @HttpCode(200)
  async saveTolerance(@Req() req: AuthedRequest, @Param('ruleId') ruleId: string, @Body() body: unknown) {
    const b = parse(S.ToleranceOverride, body);
    await requireCan(this.deps, req, 'settings.templates_rules', { part: 'rules' });
    try {
      return await setTolerance(this.deps.db, req.tenantId, this.deps.rules, ruleId, b, req.actor);
    } catch (e) {
      mapErrors(e);
    }
  }

  @Need('settings.templates_rules')
  @Delete('settings/tolerances/:ruleId')
  async resetTolerance(@Req() req: AuthedRequest, @Param('ruleId') ruleId: string) {
    await requireCan(this.deps, req, 'settings.templates_rules', { part: 'rules' });
    try {
      return await setTolerance(this.deps.db, req.tenantId, this.deps.rules, ruleId, null, req.actor);
    } catch (e) {
      mapErrors(e);
    }
  }

  // ── purge of archived shipments past retention ──

  @Need('records.purge')
  @Get('purge')
  purgePreview(@Req() req: AuthedRequest) {
    // Company-wide by nature (Owner only): the preview and the purge see the same set.
    return withoutViewer(() => purgeCandidates(this.deps, req.tenantId));
  }

  /**
   * Owner only. Default 5 years from the archive date. Shortening needs confirm_shorter: true and is
   * audited with a warning flag; 365 days (the old default) is one of the choices.
   */
  @Need('records.purge')
  @Post('settings/retention')
  @HttpCode(200)
  async setRetention(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(S.Retention, body);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const before = (await tx.query(`SELECT purge_retention_days FROM company_setting LIMIT 1`)).rows[0]?.purge_retention_days ?? 1825;
      if (b.days === before) return { days: before };
      const shorter = b.days < before;
      if (shorter && !b.confirm_shorter) {
        throw new ConflictException(`Shorter than now (${before} days): records become deletable sooner. Confirm to continue.`);
      }
      await tx.query(
        `INSERT INTO company_setting (tenant_id, purge_retention_days, updated_by) VALUES (app_current_tenant(), $1, $2)
         ON CONFLICT (tenant_id) DO UPDATE SET purge_retention_days = EXCLUDED.purge_retention_days, updated_at = now(), updated_by = EXCLUDED.updated_by`,
        [b.days, req.actor]);
      await audit(tx, { actor: req.actor, action: 'settings.purge_retention_changed', entity: 'settings', entityId: 'purge_retention_days', data: { from: before, to: b.days, shortened: shorter } });
      return { days: b.days, shortened: shorter };
    });
  }

  @Need('records.purge')
  @Post('purge/shipments/:id')
  @HttpCode(200)
  async purgeOne(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    try {
      return await withoutViewer(() => purgeShipment(this.deps, req.tenantId, id, req.actor));
    } catch (e) {
      mapErrors(e);
    }
  }

  @Need('records.purge')
  @Post('purge/all')
  @HttpCode(200)
  async purgeEverything(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(S.PurgeAll, body);
    return withoutViewer(async () => {
      const { candidates } = await purgeCandidates(this.deps, req.tenantId);
      if (candidates.length !== b.expected_count) {
        throw new ConflictException(`${candidates.length} shipment(s) are due for purge, not ${b.expected_count}; reload the preview`);
      }
      return purgeAllDue(this.deps, req.tenantId, req.actor);
    });
  }

  @Need('shipment.view')
  @Get('fields/:id/provenance')
  async provenance(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const r = await queries.fieldProvenance(this.deps.db, req.tenantId, id);
    if (!r) throw new NotFoundException();
    return r;
  }
}
