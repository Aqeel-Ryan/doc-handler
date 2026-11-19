import { BadRequestException, Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { withoutViewer } from '@marsa/db';
import {
  answerPairing, chooseDocumentSubtype, completeTask, decideReplacement, documentProblems, queries, readAgain, replacementIncomingDocument, requestDrafts,
  retryExtraction, setDocumentType, submitFieldReview, type Deps,
} from '@marsa/module-consistency';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { mapErrors, parse } from '../../common/http.ts';
import { Need } from '../../common/permission.guard.ts';
import { visibleDocument, visibleTask } from '../../common/visibility.ts';
import * as S from '../../schemas.ts';
import { InModule } from '../../common/module.guard.ts';

/** Documents, the review queue and field provenance. */
@InModule('documents')
@Controller()
export class DocumentsController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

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
      mapErrors(e);
    }
  }

  // ── the review job: problems on this document and the request to send ──
  @Need('shipment.view')
  @Get('documents/:id/problems')
  async problemsOnDocument(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await visibleDocument(this.deps, req, id);
    return documentProblems(this.deps, req.tenantId, id);
  }

  @Need('message.draft')
  @Get('documents/:id/request-drafts')
  async requestDraftsFor(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await visibleDocument(this.deps, req, id);
    return requestDrafts(this.deps, req.tenantId, id, req.session?.displayName ?? null);
  }

  /** One click: Replace (the new file becomes the next version), Keep both, or Not related. Never automatic. */
  @Need('finding.resolve')
  @Post('replacements/:id/decide')
  @HttpCode(200)
  async decideReplacementProposal(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(S.ReplacementDecisionBody, body);
    const incoming = await replacementIncomingDocument(this.deps.db, req.tenantId, id);
    if (!incoming) throw new NotFoundException();
    await visibleDocument(this.deps, req, incoming);
    try {
      return await withoutViewer(() => decideReplacement(this.deps, req.tenantId, id, b.decision, req.actor));
    } catch (e) {
      mapErrors(e);
    }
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

  @Need('shipment.view')
  @Get('fields/:id/provenance')
  async provenance(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const r = await queries.fieldProvenance(this.deps.db, req.tenantId, id);
    if (!r) throw new NotFoundException();
    return r;
  }
}
