import {
  BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res,
  UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { withoutViewer, withTenant } from '@marsa/db';
import { actorNames, audit } from '@marsa/kernel';
import { createJobForShipment, jobOfShipment, linkShipmentToJob } from '@marsa/module-workflow';
import { workflowActor } from '../../common/workflow-actor.ts';
import {
  addExpectedDocument, createShipment, extractionV2Enabled, ingestUpload, queries, reconcileShipment, reextractPreview, reextractShipment, removeExpectedDocument,
  retryExtraction, saveShipmentContact, setShipmentArchived, shipmentContacts, updateShipment, type Deps,
} from '@marsa/module-consistency';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { mapErrors, parse, workflowHttpError } from '../../common/http.ts';
import { Need } from '../../common/permission.guard.ts';
import { visibleShipment } from '../../common/visibility.ts';
import * as S from '../../schemas.ts';
import { InModule, Platform } from '../../common/module.guard.ts';

@Platform()
@Controller()
export class ShipmentsController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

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
    const s = await withoutViewer(() => createShipment(this.deps, req.tenantId, b, req.actor, req.session?.userId ?? null));
    // Generic on purpose: says the reference is taken, nothing about a shipment the person may not see.
    if (!s) throw new ConflictException('That reference is already in use. Choose another one.');
    return s;
  }

  /** The job this file belongs to, if the person may see that job (the screens open the file inside its job). Null for a plain upload, or a job in another department. */
  @Need('shipment.view')
  @Get('shipments/:id/job')
  async jobOf(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    if (!req.session) return null;
    return withTenant(this.deps.db, req.tenantId, (tx) => jobOfShipment(tx, workflowActor(req), id));
  }

  /** A plain upload (a file with no job) is linked to an existing job, or a job is made for it. Audit-logged; the same job permissions as everywhere. */
  @Need('finding.resolve')
  @Post('shipments/:id/link-job')
  @HttpCode(200)
  async linkJob(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: { job_id?: unknown }) {
    if (typeof body?.job_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.job_id)) throw new BadRequestException('Choose a job.');
    const jobId = body.job_id;
    try { await withTenant(this.deps.db, req.tenantId, (tx) => linkShipmentToJob(tx, workflowActor(req), id, jobId)); } catch (e) { return workflowHttpError(e); }
    return { ok: true, job_id: jobId };
  }

  @Need('finding.resolve')
  @Post('shipments/:id/create-job')
  @HttpCode(200)
  async createJob(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    try { return await withTenant(this.deps.db, req.tenantId, (tx) => createJobForShipment(tx, workflowActor(req), id)); } catch (e) { return workflowHttpError(e); }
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


  @InModule('documents')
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
      // The earliest other copy this person can see (row-level security hides the rest); none: no reference at all.
      else if (r.earlier) earlier = await queries.earlierCopy(this.deps.db, req.tenantId, r.documentVersionId, r.documentId);
      return { documentId: r.documentId, documentVersionId: r.documentVersionId, duplicate: r.duplicate, sameShipment: !!r.sameShipment, earlier };
    } catch (e) {
      mapErrors(e);
    }
  }

  @InModule('documents')
  @Need('finding.resolve')
  @Post('shipments/:id/reconcile')
  @HttpCode(200)
  async reconcile(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await visibleShipment(this.deps, req, id);
    return withoutViewer(() => reconcileShipment(this.deps, req.tenantId, id));
  }

  @InModule('documents')
  @Need('finding.resolve')
  @Post('shipments/:id/retry-extraction')
  @HttpCode(200)
  async retryShipment(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await visibleShipment(this.deps, req, id);
    return { queued: await withoutViewer(() => retryExtraction(this.deps, req.tenantId, { shipmentId: id }, req.actor)) };
  }

  /** CSV of the shipments the person can see (same list as All shipments). */
  @Need('data.export')
  @Get('export/shipments.csv')
  async exportCsv(@Req() req: AuthedRequest, @Res() res: Response) {
    const rows = await queries.listShipments(this.deps.db, req.tenantId, { archived: false });
    const cell = (v: unknown) => {
      const s = v == null ? '' : v instanceof Date ? v.toISOString() : String(v);
      // Quote everything; neutralise spreadsheet formulas.
      return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
    };
    const cols = ['reference', 'booking_no', 'bl_no', 'direction', 'mode', 'origin_country', 'destination_country', 'party', 'documents', 'open_findings', 'next_deadline', 'created_at'];
    const csv = [cols.join(','), ...rows.map((r: Record<string, unknown>) => cols.map((c) => cell(r[c])).join(','))].join('\r\n');
    await withTenant(this.deps.db, req.tenantId, (tx) => audit(tx, { actor: req.actor, action: 'data.exported', entity: 'export', entityId: 'shipments.csv', data: { rows: rows.length } }));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="shipments.csv"');
    res.setHeader('Cache-Control', 'no-store');
    res.end(csv);
  }

  /** "Add expected document": a manual entry for this shipment's Documents checklist. Requirements themselves still come only from the rules. */
  @InModule('documents')
  @Need('document.upload')
  @Post('shipments/:id/expected-documents')
  @HttpCode(200)
  async addExpected(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(S.ExpectedDocument, body);
    await visibleShipment(this.deps, req, id);
    return withoutViewer(() => addExpectedDocument(this.deps, req.tenantId, id, b.doc_type, req.actor));
  }

  @InModule('documents')
  @Need('document.upload')
  @Delete('shipments/:id/expected-documents/:docType')
  async removeExpected(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('docType') docType: string) {
    await visibleShipment(this.deps, req, id);
    return withoutViewer(() => removeExpectedDocument(this.deps, req.tenantId, id, docType, req.actor));
  }

  /** Who the parties on this shipment are. */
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
      mapErrors(e);
    }
  }

  @InModule('documents')
  @Need('team.manage')
  @Get('shipments/:id/reextract')
  async reextractInfo(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await visibleShipment(this.deps, req, id);
    return { enabled: await extractionV2Enabled(this.deps.db, req.tenantId), ...(await reextractPreview(this.deps.db, req.tenantId, id)) };
  }

  /** Owner only: read this shipment's documents again with the extraction that is on. Never automatic. */
  @InModule('documents')
  @Need('team.manage')
  @Post('shipments/:id/reextract')
  @HttpCode(200)
  async reextract(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await visibleShipment(this.deps, req, id);
    return withoutViewer(() => reextractShipment(this.deps, req.tenantId, id, req.actor));
  }
}
