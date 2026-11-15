import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { withoutViewer, withTenant } from '@marsa/db';
import type { Deps } from '@marsa/module-consistency';
import { listTriage, resolveTriage } from '@marsa/module-workflow';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { messagesOnly, parse, workflowHttpError } from '../../common/http.ts';
import { Need } from '../../common/permission.guard.ts';
import { workflowActor } from '../../common/workflow-actor.ts';

const Action = z.object({}).strict();
const ACTIONS = { dismiss: 'dismiss', 'make-job': 'make_job', 'as-new': 'as_new', 'as-change': 'as_change' } as const;

/**
 * Mail MARSA could not safely act on, in front of a person (Sales): an enquiry the rules could not read, a staff forward, a mail that could be a new
 * shipment or a change of route. A person decides; nothing is guessed and nothing is dropped.
 */
@Controller()
export class TriageController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Need('job.view')
  @Get('inbound-triage')
  async list(@Req() req: AuthedRequest) {
    const actor = workflowActor(req);
    return withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => listTriage(tx, actor)));
  }

  @Need('job.work')
  @Post('inbound-triage/:id/:action')
  @HttpCode(200)
  async resolve(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('action') action: string, @Body() body: unknown) {
    parse(Action, body, messagesOnly);
    const a = ACTIONS[action as keyof typeof ACTIONS];
    if (!a) throw new BadRequestException('Unknown action.');
    const actor = workflowActor(req);
    try {
      return await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => resolveTriage(tx, actor, id, a, this.deps.now())));
    } catch (e) {
      workflowHttpError(e);
    }
  }
}
