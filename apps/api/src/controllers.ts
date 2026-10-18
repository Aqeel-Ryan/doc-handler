import {
  BadRequestException, Body, Controller, Delete, Get, HttpCode, Patch, Query, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Req, Res,
  UploadedFile, UseInterceptors, PayloadTooLargeException, UnsupportedMediaTypeException, ConflictException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { withTenant } from '@marsa/db';
import { audit } from '@marsa/kernel';
import {
  addFindingComment, chooseDocumentSubtype, completeTask, deleteShipment, ingestUpload, purgeAllDue, purgeCandidates, purgeShipment, setTolerance,
  SettingsError, toleranceView, queries, reconcileShipment, ReviewError, setDocumentType,
  setFindingState, setShipmentArchived, ShipmentError, submitFieldReview, updateShipment, UploadRejected, type Deps,
} from '@marsa/module-consistency';
import { lookupTariffLine } from '@marsa/module-requirements';
import type { ZodTypeAny, z } from 'zod';
import type { AuthedRequest } from './auth.ts';
import { openApiDocument } from './openapi.ts';
import * as S from './schemas.ts';

export const DEPS = Symbol('DEPS');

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
  @Get('health') health() {
    return { ok: true };
  }
  @Get('openapi.json') openapi() {
    return openApiDocument();
  }
}

@Controller()
export class RequirementsController {
  // "not found" is an answer from the tariff, not an error: always 200.
  @Get('customs-lookup/:code')
  customsLookup(@Param('code') code: string) {
    return lookupTariffLine(code);
  }
}

@Controller()
export class ConsistencyController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Get('today')
  today(@Req() req: AuthedRequest) {
    return queries.today(this.deps.db, req.tenantId, this.deps.now());
  }

  @Get('tenant')
  tenant(@Req() req: AuthedRequest) {
    return withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(`SELECT name, country FROM tenant LIMIT 1`)).rows[0] ?? null);
  }

  @Get('shipments')
  shipments(@Req() req: AuthedRequest, @Query('archived') archived?: string) {
    return queries.listShipments(this.deps.db, req.tenantId, { archived: archived === '1' || archived === 'true' });
  }

  @Post('shipments')
  async createShipment(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(S.CreateShipment, body);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await tx.query(
        `INSERT INTO shipment (tenant_id, reference, is_retrospective) VALUES (app_current_tenant(), $1, $2)
         ON CONFLICT (tenant_id, reference) DO NOTHING RETURNING *`, [b.reference, b.is_retrospective ?? false]);
      if (!r.rows[0]) throw new ConflictException(`shipment ${b.reference} already exists`);
      await audit(tx, { actor: req.actor, action: 'shipment.created', entity: 'shipment', entityId: r.rows[0].id, data: b });
      return r.rows[0];
    });
  }

  @Get('shipments/:id')
  async shipment(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const f = await queries.shipmentFile(this.deps.db, req.tenantId, id, this.deps.rules);
    if (!f) throw new NotFoundException();
    return f;
  }

  @Patch('shipments/:id')
  async editShipment(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(S.UpdateShipment, body);
    try {
      return await updateShipment(this.deps, req.tenantId, id, b, req.actor);
    } catch (e) {
      mapErrors(e);
    }
  }

  @Post('shipments/:id/archive')
  @HttpCode(200)
  async archiveShipment(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(S.ArchiveShipment, body);
    try {
      return await setShipmentArchived(this.deps, req.tenantId, id, b.archived, req.actor);
    } catch (e) {
      mapErrors(e);
    }
  }

  @Delete('shipments/:id')
  async removeShipment(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    try {
      return await deleteShipment(this.deps, req.tenantId, id, req.actor);
    } catch (e) {
      mapErrors(e);
    }
  }

  @Post('shipments/:id/documents')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 25 * 1024 * 1024 } }))
  async upload(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: Express.Multer.File | undefined, @Body() body: unknown) {
    if (!file) throw new BadRequestException('file is required');
    const b = parse(S.UploadFields, body);
    try {
      return await ingestUpload(this.deps, {
        tenantId: req.tenantId, shipmentId: id, filename: file.originalname, bytes: new Uint8Array(file.buffer),
        docType: b.doc_type ?? null, actor: req.actor, confirmLargeDocument: b.confirm_large_document === 'true',
        idempotencyKey: (req.headers['idempotency-key'] as string | undefined) ?? null,
      });
    } catch (e) {
      mapErrors(e);
    }
  }

  @Post('shipments/:id/reconcile')
  @HttpCode(200)
  reconcile(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return reconcileShipment(this.deps, req.tenantId, id);
  }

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
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.end(Buffer.from(bytes));
  }

  @Get('documents/:id/review')
  async review(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const r = await queries.documentForReview(this.deps.db, req.tenantId, id);
    if (!r) throw new NotFoundException();
    return r;
  }

  @Post('documents/:id/review')
  @HttpCode(200)
  async submitReview(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(S.ReviewSubmission, body);
    try {
      return await submitFieldReview(this.deps, req.tenantId, id, b.decisions, req.actor);
    } catch (e) {
      mapErrors(e);
    }
  }

  @Post('documents/:id/type')
  @HttpCode(200)
  async setType(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(S.SetType, body);
    try {
      await setDocumentType(this.deps, req.tenantId, id, b.doc_type, req.actor);
      return { ok: true };
    } catch (e) {
      mapErrors(e);
    }
  }

  /** One-click draft vs final for a document extracted under its family (D-25). */
  @Post('documents/:id/subtype')
  @HttpCode(200)
  async setSubtype(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(S.SetType, body);
    try {
      return await chooseDocumentSubtype(this.deps, req.tenantId, id, b.doc_type, req.actor);
    } catch (e) {
      mapErrors(e);
    }
  }

  @Get('review-tasks')
  tasks(@Req() req: AuthedRequest) {
    return queries.reviewQueue(this.deps.db, req.tenantId);
  }

  @Post('review-tasks/:id/complete')
  @HttpCode(200)
  async complete(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(S.TaskComplete, body);
    if (!(await completeTask(this.deps, req.tenantId, id, req.actor, b.note))) throw new NotFoundException();
    return { ok: true };
  }

  @Post('findings/:id/state')
  @HttpCode(200)
  async findingState(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(S.FindingStateChange, body);
    const r = await setFindingState(this.deps, req.tenantId, id, b.state, req.actor, b.note);
    if (!r) throw new NotFoundException();
    return r;
  }

  @Post('findings/:id/comments')
  @HttpCode(200)
  async comment(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(S.FindingComment, body);
    const r = await addFindingComment(this.deps, req.tenantId, id, b.text, req.actor);
    if (!r) throw new NotFoundException();
    return r;
  }

  /** Phase 1: approving a draft records it in the audit trail. Nothing is sent (docs/NEXT-OCR-AND-UI.md). */
  @Post('findings/:id/draft/approve')
  @HttpCode(200)
  async approveDraft(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(S.DraftApprove, body);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const f = (await tx.query(`SELECT id FROM finding WHERE id = $1 AND state = 'open'`, [id])).rows[0];
      if (!f) throw new NotFoundException('no open finding with that id');
      await audit(tx, { actor: req.actor, action: 'draft.approved', entity: 'finding', entityId: id, data: { text: b.text } });
      return { ok: true };
    });
  }

  // ── settings: rule tolerances only. No roles in Phase 1; admin-only before a second user (D-24) ──

  @Get('settings/tolerances')
  tolerances(@Req() req: AuthedRequest) {
    return toleranceView(this.deps.db, req.tenantId, this.deps.rules);
  }

  @Post('settings/tolerances/:ruleId')
  @HttpCode(200)
  async saveTolerance(@Req() req: AuthedRequest, @Param('ruleId') ruleId: string, @Body() body: unknown) {
    const b = parse(S.ToleranceOverride, body);
    try {
      return await setTolerance(this.deps.db, req.tenantId, this.deps.rules, ruleId, b, req.actor);
    } catch (e) {
      mapErrors(e);
    }
  }

  @Delete('settings/tolerances/:ruleId')
  async resetTolerance(@Req() req: AuthedRequest, @Param('ruleId') ruleId: string) {
    try {
      return await setTolerance(this.deps.db, req.tenantId, this.deps.rules, ruleId, null, req.actor);
    } catch (e) {
      mapErrors(e);
    }
  }

  // ── purge of archived shipments past retention ──

  @Get('purge')
  purgePreview(@Req() req: AuthedRequest) {
    return purgeCandidates(this.deps, req.tenantId);
  }

  @Post('purge/shipments/:id')
  @HttpCode(200)
  async purgeOne(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    try {
      return await purgeShipment(this.deps, req.tenantId, id, req.actor);
    } catch (e) {
      mapErrors(e);
    }
  }

  @Post('purge/all')
  @HttpCode(200)
  async purgeEverything(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(S.PurgeAll, body);
    const { candidates } = await purgeCandidates(this.deps, req.tenantId);
    if (candidates.length !== b.expected_count) {
      throw new ConflictException(`${candidates.length} shipment(s) are due for purge, not ${b.expected_count}; reload the preview`);
    }
    return purgeAllDue(this.deps, req.tenantId, req.actor);
  }

  @Get('fields/:id/provenance')
  async provenance(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const r = await queries.fieldProvenance(this.deps.db, req.tenantId, id);
    if (!r) throw new NotFoundException();
    return r;
  }
}
