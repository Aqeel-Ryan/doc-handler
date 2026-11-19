import { Body, Controller, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { isCustomerRecipient, isParticipant } from '@marsa/access';
import { withoutViewer, withTenant } from '@marsa/db';
import { addFindingComment, approveDraft, setFindingState, setHandling, type Deps } from '@marsa/module-consistency';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { mapErrors, parse } from '../../common/http.ts';
import { Need, requireCan } from '../../common/permission.guard.ts';
import { visibleFinding } from '../../common/visibility.ts';
import * as S from '../../schemas.ts';
import { InModule } from '../../common/module.guard.ts';

@InModule('documents')
@Controller()
export class FindingsController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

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

  /** Phase 1: approving a draft records it in the audit trail. Nothing is sent (docs/archive/NEXT-OCR-AND-UI.md). */
  @Need('message.approve_send')
  @Post('findings/:id/draft/approve')
  @HttpCode(200)
  async approveDraft(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(S.DraftApprove, body);
    const f = await visibleFinding(this.deps, req, id);
    const onShipment = await withTenant(this.deps.db, req.tenantId, (tx) => isParticipant(tx, f.shipment_id, req.session?.userId));
    await requireCan(this.deps, req, 'message.approve_send', { isParticipant: onShipment, recipientIsCustomer: isCustomerRecipient(f.direction, f.owner_party_role) });
    const r = await approveDraft(this.deps, req.tenantId, id, b.text, req.actor);
    if (!r) throw new NotFoundException('no open finding with that id');
    return r;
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
      mapErrors(e);
    }
  }
}
