import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, GoneException, HttpCode, HttpException, Inject, NotFoundException, Param, ParseUUIDPipe, Post,
  Query, Req, Res, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { z } from 'zod';
import {
  AgentError, agentPrototypeEnabled, applyChoice, caseTimeline, decisionCounts, deliverWaiting, fileUnfiled, getCard, handleInbound, NO_FILE, setAgentPrototype,
  waitingCards,
} from '@marsa/agent';
import {
  CARD_IMAGE_TYPES, cardImageOnChannel, channelForUser, channelsOfUser, conversation, intakeById, putSimMedia, SimChannel, simAddress, simInbound, SimMedia, unfiledFiles, unfiledView,
  upsertPersonChannel, type InboundContent,
} from '@marsa/channels';
import { storedCrops } from '@marsa/platform';
import { withTenant } from '@marsa/db';
import type { Deps } from '@marsa/module-consistency';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { parse } from '../../common/http.ts';
import { Need, requireCan } from '../../common/permission.guard.ts';
import { visibleShipment } from '../../common/visibility.ts';
import * as S from '../../schemas.ts';
import { Platform } from '../../common/module.guard.ts';

/** What the simulator page sends. Local to this controller: the simulator is development only. */
const SimReplyTo = z.string().min(1).max(200).nullable().optional();
const SimInbound = z.discriminatedUnion('type', [
  z.object({ type: z.literal('button'), id: z.string().min(1).max(256), title: z.string().max(40), replyTo: SimReplyTo }).strict(),
  z.object({ type: z.literal('text'), text: z.string().trim().min(1).max(1000), replyTo: SimReplyTo }).strict(),
]);
/** The text fields of a forwarded file (multipart, so every field arrives as a string). */
const SimFileFields = z.object({ caption: z.string().max(1024).optional(), replyTo: z.string().min(1).max(200).optional() }).strict();
const SimImageQuery = z.object({ key: z.string().min(1).max(512) }).strict();
const FileUnfiled = z.object({ shipment_id: z.string().uuid() }).strict();

/** Cards belong to people: a service login never has decision cards. */
function personId(req: AuthedRequest): string {
  if (req.principal.kind !== 'user') throw new ForbiddenException('Only a signed-in person has decision cards.');
  return req.principal.userId;
}

function mapError(e: unknown): never {
  if (e instanceof AgentError) {
    if (e.code === 'not_found') throw new NotFoundException(e.message);
    if (e.code === 'off') throw new NotFoundException('The agent prototype is not switched on for this company.');
    if (e.code === 'expired') throw new GoneException('This decision has expired.');
    if (e.code === 'closed') throw new ConflictException('This decision has already been made.');
    if (e.code === 'stale') throw new ConflictException('The message changed after this decision was raised. Open the latest one.');
    throw new BadRequestException(e.message);
  }
  throw e;
}

/**
 * Agent prototype (docs/plans/AGENT-PROTOTYPE.md): decision cards and the company switch, OFF by default.
 * Nothing here sends. A Send choice is accepted only from the signed-in confirm page (via "web"), bound to the
 * draft's content hash; the send itself is wired in Slice 2 through the existing Send route (D-35).
 */
@Platform()
@Controller()
export class AgentController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Need('team.manage')
  @Get('settings/agent-prototype')
  async settingGet(@Req() req: AuthedRequest) {
    return { enabled: await agentPrototypeEnabled(this.deps.db, req.tenantId) };
  }

  @Need('team.manage')
  @Post('settings/agent-prototype')
  @HttpCode(200)
  async settingSet(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(S.AgentPrototype, body);
    return setAgentPrototype(this.deps.db, req.tenantId, b.enabled, req.actor);
  }

  /** The cards waiting for this person (at most three, ranked like Today), and the counts. */
  @Need('shipment.view')
  @Get('decisions')
  async waiting(@Req() req: AuthedRequest) {
    const userId = personId(req);
    if (!(await agentPrototypeEnabled(this.deps.db, req.tenantId))) return { enabled: false };
    const now = this.deps.now();
    try {
      // Reading-check cards raised here carry their picture (CORR5).
      const [w, counts] = await Promise.all([
        waitingCards(this.deps.db, req.tenantId, userId, now, 3, { pictures: storedCrops(this.deps.store) }), decisionCounts(this.deps.db, req.tenantId, now),
      ]);
      return { enabled: true, cards: w.cards, more: w.more, counts };
    } catch (e) { mapError(e); }
  }

  /** One card, for the confirm page and the simulator. */
  @Need('shipment.view')
  @Get('decisions/cards/:id')
  async card(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    personId(req);
    try { return await getCard(this.deps.db, req.tenantId, id, this.deps.now()); } catch (e) { mapError(e); }
  }

  /** A case's timeline: every card and what was chosen. */
  @Need('shipment.view')
  @Get('decisions/cases/:shipmentId')
  async timeline(@Req() req: AuthedRequest, @Param('shipmentId', ParseUUIDPipe) shipmentId: string) {
    personId(req);
    await visibleShipment(this.deps, req, shipmentId);
    try { return await caseTimeline(this.deps.db, req.tenantId, shipmentId); } catch (e) { mapError(e); }
  }

  /**
   * A person picks an option on a signed-in decision page (via "web"): Send with the content hash the page showed,
   * Not an error with the reason. Chats answer through the simulator route or the WhatsApp webhook instead.
   */
  @Need('shipment.view')
  @Post('decisions/cards/:id/choose')
  @HttpCode(200)
  async choose(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const userId = personId(req);
    const b = parse(S.ChooseOption, body);
    const now = this.deps.now();
    try {
      const card = await getCard(this.deps.db, req.tenantId, id, now);
      await visibleShipment(this.deps, req, card.shipment_id);
      const option = card.options.find((o) => o.id === b.option);
      if (option?.kind === 'send') await requireCan(this.deps, req, 'message.approve_send');
      // Accept replaces a document, as the web's Replace does: the same permission. Its effect runs inside applyChoice
      // (applyCardEffect, CHAT6), never a second time here.
      if (option?.kind === 'dismiss' || option?.kind === 'confirm' || option?.kind === 'accept') await requireCan(this.deps, req, 'finding.resolve');
      return await applyChoice(this.deps, req.tenantId, card, {
        optionId: b.option, userId, via: b.via, contentHash: b.content_hash ?? null, reason: b.reason ?? null, actor: req.actor, now,
      });
    } catch (e) { mapError(e); }
  }

  /**
   * Files this person forwarded to the chat that wait to be filed ("File it later on the web"), newest first. Only their
   * own forwards, whatever their scope: the forwarder owns what they forward (16 Nov 2026; managers seeing everyone's is
   * a later business decision). Names and types only: no object keys or hashes.
   */
  @Need('shipment.view')
  @Get('whatsapp/unfiled')
  async unfiled(@Req() req: AuthedRequest) {
    const userId = personId(req);
    const rows = await withTenant(this.deps.db, req.tenantId, (tx) => unfiledFiles(tx, { userId, limit: 100 }));
    return { files: rows.map(unfiledView) };
  }

  /**
   * Files one of this person's unfiled forwards on a shipment they can see. The checks (their own file, still unfiled,
   * not a spreadsheet, the shipment visible) and the filing itself are chat's fileUnfiled, the same path as the chat's
   * list. Someone else's file and a missing one are the same 404; so are a hidden and a missing shipment.
   */
  @Need('document.upload')
  @Post('whatsapp/unfiled/:id/file')
  @HttpCode(200)
  async fileUnfiledRoute(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const userId = personId(req);
    const b = parse(FileUnfiled, body);
    // The channel the file came in on, if it is one of this person's; otherwise any of theirs, so fileUnfiled refuses it as not theirs.
    const ch = await withTenant(this.deps.db, req.tenantId, async (tx) => {
      const mine = await channelsOfUser(tx, userId);
      const row = await intakeById(tx, id);
      return mine.find((c) => c.id === row?.person_channel_id) ?? mine[0] ?? null;
    });
    if (!ch) throw new NotFoundException(NO_FILE);
    const scope = req.session?.scope ?? 'assigned';
    const r = await fileUnfiled(this.deps, { tenantId: req.tenantId, ch, userId, scope }, id, b.shipment_id, { now: this.deps.now() });
    if ('refused' in r) throw new HttpException(r.message, r.status);
    return { documentId: r.documentId };
  }

  /** Development only: the signed-in person's simulator conversation, after delivering any cards waiting for them. */
  @Need('shipment.view')
  @Get('sim/whatsapp/messages')
  async simMessages(@Req() req: AuthedRequest) {
    const userId = personId(req);
    if (!this.simAllowed()) throw new NotFoundException();
    if (!(await agentPrototypeEnabled(this.deps.db, req.tenantId))) return { enabled: false, messages: [] };
    const ch = await this.simChannel(req, userId);
    try {
      await deliverWaiting(this.deps, req.tenantId, userId, new SimChannel(), { webOrigin: webOrigin(), pictures: storedCrops(this.deps.store) });
    } catch (e) { mapError(e); }
    return { enabled: true, messages: await conversation(this.deps.db, req.tenantId, ch.id) };
  }

  /**
   * Development only: a tap or a typed message in the simulator, handled exactly as the WhatsApp webhook handles one.
   * replyTo is the provider_message_id of the conversation row the person replied to, as WhatsApp's context.id.
   */
  @Need('shipment.view')
  @Post('sim/whatsapp/inbound')
  @HttpCode(200)
  async simInbound(@Req() req: AuthedRequest, @Body() body: unknown) {
    const userId = personId(req);
    if (!this.simAllowed()) throw new NotFoundException();
    const { replyTo, ...content } = parse(SimInbound, body);
    return this.simHandle(req, userId, content, replyTo ?? null);
  }

  /**
   * Development only: a file forwarded in the simulator. The bytes go to object storage under the company, and the
   * chat sees the same file content as a document or photo from WhatsApp; its MediaSource reads them back by id.
   */
  @Need('shipment.view')
  @Post('sim/whatsapp/file')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 25 * 1024 * 1024 } }))
  async simFile(@Req() req: AuthedRequest, @UploadedFile() file: Express.Multer.File | undefined, @Body() body: unknown) {
    const userId = personId(req);
    if (!this.simAllowed()) throw new NotFoundException();
    if (!file) throw new BadRequestException('file is required');
    const b = parse(SimFileFields, body);
    const content = await putSimMedia(this.deps.store, req.tenantId, {
      bytes: new Uint8Array(file.buffer), filename: file.originalname || null, mimeType: file.mimetype || null, caption: b.caption ?? null,
    });
    return this.simHandle(req, userId, content, b.replyTo ?? null);
  }

  /**
   * Development only: a card's picture, by its object key. Served only when the key is under this company, a card
   * sent to this person in the simulator carries it, and that card's shipment is visible to them. Never cached.
   */
  @Need('shipment.view')
  @Get('sim/whatsapp/image')
  async simImage(@Req() req: AuthedRequest, @Query() query: unknown, @Res() res: Response) {
    const userId = personId(req);
    if (!this.simAllowed()) throw new NotFoundException();
    const { key } = parse(SimImageQuery, query);
    if (!key.startsWith(`tenants/${req.tenantId}/`) || key.includes('..')) throw new NotFoundException();
    const ch = await this.simChannel(req, userId);
    const sent = await withTenant(this.deps.db, req.tenantId, (tx) => cardImageOnChannel(tx, ch.id, key));
    if (!sent || !(CARD_IMAGE_TYPES as readonly string[]).includes(sent.mimeType)) throw new NotFoundException();
    if (sent.decisionId) {
      let shipmentId: string;
      try { shipmentId = (await getCard(this.deps.db, req.tenantId, sent.decisionId, this.deps.now())).shipment_id; } catch (e) { mapError(e); }
      await visibleShipment(this.deps, req, shipmentId);
    }
    let bytes: Uint8Array;
    try { bytes = await this.deps.store.get(key); } catch { throw new NotFoundException('stored image not found'); }
    res.setHeader('Content-Type', sent.mimeType);
    res.setHeader('Cache-Control', 'no-store');
    res.end(Buffer.from(bytes));
  }

  private async simHandle(req: AuthedRequest, userId: string, content: InboundContent, replyTo: string | null) {
    const ch = await this.simChannel(req, userId);
    const now = this.deps.now();
    // The same chat code as the webhook: only the transport and the MediaSource differ.
    const media = new SimMedia(this.deps.store, req.tenantId);
    const r = await handleInbound(this.deps, new SimChannel(), simInbound(ch.address, content, replyTo, now), {
      webOrigin: webOrigin(), now, media, pictures: storedCrops(this.deps.store),
    });
    return { outcome: r, messages: await conversation(this.deps.db, req.tenantId, ch.id) };
  }

  private simAllowed() { return process.env.NODE_ENV !== 'production'; }

  /** The person's simulator address: created verified on first use (it is their own signed-in session). */
  private async simChannel(req: AuthedRequest, userId: string) {
    return withTenant(this.deps.db, req.tenantId, async (tx) => (await channelForUser(tx, userId, 'whatsapp_sim'))
      ?? upsertPersonChannel(tx, { userId, kind: 'whatsapp_sim', address: simAddress(userId), verified: true, actor: req.actor, now: this.deps.now() }));
  }
}

/** Where links in chat replies point: the web app. */
export const webOrigin = () => process.env.WEB_ORIGIN ?? 'http://localhost:3000';
