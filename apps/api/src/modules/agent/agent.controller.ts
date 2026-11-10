import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, GoneException, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import {
  AgentError, agentPrototypeEnabled, caseTimeline, chooseOption, cockpitCounts, getCard, raiseCards, setAgentPrototype, waitingCards, type Channel,
} from '@marsa/agent';
import { withoutViewer } from '@marsa/db';
import { setFindingState, submitFieldReview, type Deps } from '@marsa/module-consistency';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { parse } from '../../common/http.ts';
import { Need, requireCan } from '../../common/permission.guard.ts';
import { visibleShipment } from '../../common/visibility.ts';
import * as S from '../../schemas.ts';

/** Cards belong to people: a service login never has a cockpit. */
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
 * Agent prototype (docs/AGENT-PROTOTYPE.md): the cockpit, decision cards and the company switch, OFF by default.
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

  /** The cockpit: at most three cards waiting for this person, ranked like Today, and the counts at the edges. */
  @Need('shipment.view')
  @Get('cockpit')
  async cockpit(@Req() req: AuthedRequest) {
    const userId = personId(req);
    if (!(await agentPrototypeEnabled(this.deps.db, req.tenantId))) return { enabled: false };
    const now = this.deps.now();
    try {
      const [w, counts] = await Promise.all([waitingCards(this.deps.db, req.tenantId, userId, now), cockpitCounts(this.deps.db, req.tenantId, now)]);
      return { enabled: true, cards: w.cards, more: w.more, counts };
    } catch (e) { mapError(e); }
  }

  /** One card, for the confirm page and the simulator. */
  @Need('shipment.view')
  @Get('cockpit/cards/:id')
  async card(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    personId(req);
    try { return await getCard(this.deps.db, req.tenantId, id, this.deps.now()); } catch (e) { mapError(e); }
  }

  /** A case's timeline: every card and what was chosen. */
  @Need('shipment.view')
  @Get('cockpit/cases/:shipmentId')
  async timeline(@Req() req: AuthedRequest, @Param('shipmentId', ParseUUIDPipe) shipmentId: string) {
    personId(req);
    await visibleShipment(this.deps, req, shipmentId);
    try { return await caseTimeline(this.deps.db, req.tenantId, shipmentId); } catch (e) { mapError(e); }
  }

  /**
   * A person picks an option on a card. From the cockpit or a chat, Send answers "confirm" and Not an error answers
   * "reason": the person is taken to a signed-in page, which chooses via "web" (with the content hash it showed, or
   * the reason given).
   */
  @Need('shipment.view')
  @Post('cockpit/cards/:id/choose')
  @HttpCode(200)
  async choose(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const userId = personId(req);
    const b = parse(S.ChooseOption, body);
    const via = b.via as Channel;
    if (via === 'whatsapp_sim' && process.env.NODE_ENV === 'production') throw new NotFoundException();
    const now = this.deps.now();
    try {
      const card = await getCard(this.deps.db, req.tenantId, id, now);
      await visibleShipment(this.deps, req, card.shipment_id);
      const option = card.options.find((o) => o.id === b.option);
      if (option?.kind === 'send' && via === 'web') await requireCan(this.deps, req, 'message.approve_send');
      if ((option?.kind === 'dismiss' && via === 'web') || option?.kind === 'confirm') await requireCan(this.deps, req, 'finding.resolve');
      const r = await chooseOption(this.deps.db, req.tenantId, {
        decisionId: id, optionId: b.option, userId, via, contentHash: b.content_hash ?? null, reason: b.reason ?? null, now,
      });
      // "Not an error" is the person's verdict on each problem: a false positive with their reason (SPEC §8).
      // The card then leaves because its problems are closed; the agent itself can never do this (D-05).
      if (r.status === 'chosen' && option?.kind === 'dismiss') {
        for (const fid of r.findingIds) await withoutViewer(() => setFindingState(this.deps, req.tenantId, fid, 'false_positive', req.actor, b.reason ?? undefined));
        await raiseCards(this.deps.db, req.tenantId, card.shipment_id, req.actor, now);
      }
      // A reading check: the person confirms the held value as printed, or says the document does not print it (Review's step). Reconciliation
      // then judges it like any confirmed value (C4: the held value raised nothing by itself).
      if (r.status === 'chosen' && option?.kind === 'confirm' && r.reading?.documentId && r.reading.path) {
        // "Not on document" removes the reading (value null), as Review does; "Reading is right" confirms it as read.
        const decision = r.reading.absent ? { path: r.reading.path, value: null } : { path: r.reading.path };
        await withoutViewer(() => submitFieldReview(this.deps, req.tenantId, r.reading!.documentId, [decision], req.actor));
        await raiseCards(this.deps.db, req.tenantId, card.shipment_id, req.actor, now);
      }
      return r;
    } catch (e) { mapError(e); }
  }
}
