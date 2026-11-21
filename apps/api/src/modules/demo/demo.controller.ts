import { Controller, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, Post, Req } from '@nestjs/common';
import type { Deps } from '@marsa/module-consistency';
import { WorkflowError } from '@marsa/module-workflow';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { workflowHttpError } from '../../common/http.ts';
import { Platform } from '../../common/module.guard.ts';
import { AnyUser, Public } from '../../common/permission.guard.ts';
import { requireOperator, type Rq } from '../operator/operator.controller.ts';
import { createDemoCompany, isDemo, play } from './player.ts';
import { SCENARIOS } from './scenarios.ts';

/** The demo company and its scenario player (docs/guides/demo.md). Scenarios run only in a company marked demo, by its Owner or Manager; the operator makes the demo company. */
@Platform()
@Controller()
export class DemoController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @AnyUser()
  @Get('demo')
  async list(@Req() req: AuthedRequest) {
    const demo = await isDemo(this.deps.db, req.tenantId);
    return { demo, scenarios: demo ? SCENARIOS.map((s) => ({ id: s.id, en: s.en, ar: s.ar, steps: s.steps.length })) : [] };
  }

  @AnyUser()
  @Post('demo/scenarios/:id/play')
  @HttpCode(200)
  async run(@Req() req: AuthedRequest, @Param('id') id: string) {
    const s = req.session;
    if (!s || !['owner', 'manager'].includes(s.role)) throw new ForbiddenException('Owners and Managers play the scenarios.');
    if (!SCENARIOS.some((x) => x.id === id)) throw new NotFoundException();
    try { return await play(this.deps, req.tenantId, s.userId, req.actor, id); }
    catch (e) { if (e instanceof WorkflowError && e.code === 'forbidden') throw new ForbiddenException(e.message); return workflowHttpError(e); }
  }

  /** The operator makes a demo company; the sign-in details are returned once. */
  @Public()
  @Post('operator/demo')
  @HttpCode(200)
  async make(@Req() req: Rq) {
    await requireOperator(this.deps, req, true);
    return createDemoCompany(this.deps.db, this.deps.now());
  }
}
