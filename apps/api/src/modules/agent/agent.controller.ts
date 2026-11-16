import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, GoneException, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  AgentError, agentPrototypeEnabled, applyChoice, caseTimeline, decisionCounts, deliverWaiting, getCard, handleInbound, setAgentPrototype, waitingCards,
} from '@marsa/agent';
import { channelForUser, conversation, SimChannel, simAddress, upsertPersonChannel } from '@marsa/channels';
import { withTenant } from '@marsa/db';
import type { Deps } from '@marsa/module-consistency';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { parse } from '../../common/http.ts';
import { Need, requireCan } from '../../common/permission.guard.ts';
import { visibleShipment } from '../../common/visibility.ts';
import * as S from '../../schemas.ts';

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
      const [w, counts] = await Promise.all([waitingCards(this.deps.db, req.tenantId, userId, now), decisionCounts(this.deps.db, req.tenantId, now)]);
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
      if (option?.kind === 'dismiss' || option?.kind === 'confirm') await requireCan(this.deps, req, 'finding.resolve');
      return await applyChoice(this.deps, req.tenantId, card, {
        optionId: b.option, userId, via: b.via, contentHash: b.content_hash ?? null, reason: b.reason ?? null, actor: req.actor, now,
      });
    } catch (e) { mapError(e); }
  }

  /** Development only: the signed-in person's simulator conversation, after delivering any cards waiting for them. */
  @Need('shipment.view')
  @Get('sim/whatsapp/messages')
  async simMessages(@Req() req: AuthedRequest) {
    const userId = personId(req);
    if (!this.simAllowed()) throw new NotFoundException();
    if (!(await agentPrototypeEnabled(this.deps.db, req.tenantId))) return { enabled: false, messages: [] };
    const ch = await this.simChannel(req, userId);
    try { await deliverWaiting(this.deps, req.tenantId, userId, new SimChannel(), { webOrigin: webOrigin() }); } catch (e) { mapError(e); }
    return { enabled: true, messages: await conversation(this.deps.db, req.tenantId, ch.id) };
  }

  /** Development only: a tap or a typed message in the simulator, handled exactly as the WhatsApp webhook handles one. */
  @Need('shipment.view')
  @Post('sim/whatsapp/inbound')
  @HttpCode(200)
  async simInbound(@Req() req: AuthedRequest, @Body() body: unknown) {
    const userId = personId(req);
    if (!this.simAllowed()) throw new NotFoundException();
    const content = parse(S.SimInbound, body);
    const ch = await this.simChannel(req, userId);
    const now = this.deps.now();
    const r = await handleInbound(this.deps, new SimChannel(), { kind: 'whatsapp_sim', from: ch.address, providerMessageId: `sim:${randomUUID()}`, at: now, content }, { webOrigin: webOrigin(), now });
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
