import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { withoutViewer, withTenant } from '@marsa/db';
import type { Deps } from '@marsa/module-consistency';
import { acknowledgeLateRequest, listLateRequests, resolveLateRequest } from '@marsa/module-workflow';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { messagesOnly, parse, workflowHttpError } from '../../common/http.ts';
import { Need } from '../../common/permission.guard.ts';
import { workflowActor } from '../../common/workflow-actor.ts';

const Resolve = z.object({ resolution: z.enum(['handled', 'not_a_change']), note: z.string().trim().max(300).optional() }).strict();

/**
 * A customer's request to change or cancel a job that has left Sales, handed to the department that holds it: the queue, "I'm on it", and closing it.
 * (The alerts and the escalation are created by the mail flow and the worker's timer.)
 */
@Controller()
export class LateController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  /** Every open late-change request on a job the caller may see, most urgent first. */
  @Need('job.view')
  @Get('late-requests')
  async queue(@Req() req: AuthedRequest) {
    const actor = workflowActor(req);
    return withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => listLateRequests(tx, actor)));
  }

  @Need('job.view')
  @Get('jobs/:id/late-requests')
  async forJob(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const actor = workflowActor(req);
    return withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => listLateRequests(tx, actor, { jobId: id, includeClosed: true })));
  }

  @Need('job.work')
  @Post('late-requests/:id/acknowledge')
  @HttpCode(200)
  async acknowledge(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const actor = workflowActor(req);
    try {
      await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => acknowledgeLateRequest(tx, actor, id)));
      return { ok: true };
    } catch (e) {
      workflowHttpError(e);
    }
  }

  @Need('job.work')
  @Post('late-requests/:id/resolve')
  @HttpCode(200)
  async resolve(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const actor = workflowActor(req);
    const b = parse(Resolve, body, messagesOnly);
    try {
      await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => resolveLateRequest(tx, actor, id, b.resolution, b.note)));
      return { ok: true };
    } catch (e) {
      workflowHttpError(e);
    }
  }
}
