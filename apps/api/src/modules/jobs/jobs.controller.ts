import { Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import { DEPARTMENT_INFO, DEPARTMENTS, type Department } from '@marsa/access';
import { withoutViewer, withTenant } from '@marsa/db';
import type { Deps } from '@marsa/module-consistency';
import { cancelJob, createJob, getJob, handOff, resumeJob, listJobs, queueCounts, setStage, STAGES, updateJobDetails, type JobInput } from '@marsa/module-workflow';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { workflowActor } from '../../common/workflow-actor.ts';
import { messagesOnly, parse, workflowHttpError } from '../../common/http.ts';
import { AnyUser, Need } from '../../common/permission.guard.ts';
import { Platform } from '../../common/module.guard.ts';

const CancelBody = z.object({ reason: z.string().trim().max(300).optional() }).strict();
const text = z.string().trim().max(300).nullable().optional();
const country = z.string().trim().length(2).transform((s) => s.toUpperCase()).nullable().optional();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Dates look like 2026-12-31').nullable().optional();
const Piece = z.object({
  qty: z.number().int().positive().max(100_000), length_cm: z.number().positive().max(10_000), width_cm: z.number().positive().max(10_000), height_cm: z.number().positive().max(10_000),
  weight_kg: z.number().positive().max(1e6).nullable().optional(),
}).strict();
const JobFields = {
  pieces: z.array(Piece).max(100).nullable().optional(),
  customer_name: text,
  customer_email: z.string().trim().toLowerCase().email('That is not an email address').max(200).nullable().optional(),
  direction: z.enum(['import', 'export', 'transit']).nullable().optional(),
  mode: z.enum(['FCL', 'LCL', 'AIR', 'FTL', 'LTL']).nullable().optional(),
  origin_country: country, origin_port: text, destination_country: country, destination_port: text,
  commodity: text, container_type: text,
  container_count: z.number().int().positive().max(10_000).nullable().optional(),
  pallet_count: z.number().int().positive().max(100_000).nullable().optional(),
  weight_kg: z.number().positive().max(1e9).nullable().optional(),
  volume_cbm: z.number().positive().max(1e7).nullable().optional(),
  incoterm: z.string().trim().max(10).nullable().optional(),
  ready_date: day, required_by: day,
};
const NewJob = z.object(JobFields).strict();
const JobPatch = z.object(JobFields).strict();
const StageBody = z.object({ stage: z.string().max(40), note: z.string().trim().max(500).optional() }).strict();
const HandBody = z.object({ to: z.enum(DEPARTMENTS), note: z.string().trim().max(1000).optional() }).strict();

/**
 * Jobs and the hand-off between departments. Which jobs a person can see is decided in @marsa/module-workflow from
 * their role and department: an invisible job is a 404, like an invisible shipment.
 */
@Platform()
@Controller()
export class JobsController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  /** The catalogue: departments (what they own, where jobs go next) and each one's stages. For the UI. */
  @AnyUser()
  @Get('departments')
  departments() {
    return DEPARTMENTS.map((d) => ({ department: d, ...DEPARTMENT_INFO[d], stages: STAGES[d] }));
  }

  @Need('job.view')
  @Get('jobs')
  async list(@Req() req: AuthedRequest, @Query('scope') scope?: string, @Query('department') department?: string, @Query('q') q?: string, @Query('status') status?: string) {
    const actor = workflowActor(req);
    const dept = DEPARTMENTS.includes(department as Department) ? (department as Department) : undefined;
    return withTenant(this.deps.db, req.tenantId, (tx) => listJobs(tx, actor, scope === 'handed_on' ? 'handed_on' : 'queue', { department: dept, q, status }));
  }

  @Need('job.view')
  @Get('jobs/counts')
  async counts(@Req() req: AuthedRequest) {
    const actor = workflowActor(req);
    return withTenant(this.deps.db, req.tenantId, (tx) => queueCounts(tx, actor));
  }

  @Need('job.view')
  @Get('jobs/:id')
  async one(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const actor = workflowActor(req);
    const job = await withTenant(this.deps.db, req.tenantId, (tx) => getJob(tx, actor, id));
    if (!job) throw new NotFoundException('Not found.');
    return job;
  }

  @Need('job.create')
  @Post('jobs')
  async create(@Req() req: AuthedRequest, @Body() body: unknown) {
    const actor = workflowActor(req);
    const b = parse(NewJob, body, messagesOnly) as JobInput;
    try {
      return await withTenant(this.deps.db, req.tenantId, (tx) => createJob(tx, actor, b, { now: this.deps.now() }));
    } catch (e) {
      workflowHttpError(e);
    }
  }

  @Need('job.work')
  @Patch('jobs/:id')
  async update(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const actor = workflowActor(req);
    const b = parse(JobPatch, body, messagesOnly) as JobInput;
    try {
      return await withTenant(this.deps.db, req.tenantId, (tx) => updateJobDetails(tx, actor, id, b));
    } catch (e) {
      workflowHttpError(e);
    }
  }

  @Need('job.work')
  @Post('jobs/:id/stage')
  @HttpCode(200)
  async stage(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const actor = workflowActor(req);
    const b = parse(StageBody, body, messagesOnly);
    try {
      return await withTenant(this.deps.db, req.tenantId, (tx) => setStage(tx, actor, id, b.stage, b.note));
    } catch (e) {
      workflowHttpError(e);
    }
  }

  /** "I'm done with my part": pass the job to the next department. Visibility was checked in the workflow code; the shipment file Operations receives is opened tenant-wide. */
  @Need('job.handoff')
  @Post('jobs/:id/handoff')
  @HttpCode(200)
  async handoff(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const actor = workflowActor(req);
    const b = parse(HandBody, body, messagesOnly);
    try {
      return await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => handOff(tx, actor, id, b.to, b.note)));
    } catch (e) {
      workflowHttpError(e);
    }
  }

  /** The customer asked to cancel and the job was paused (nothing is sent, no timer runs): they did not mean it. */
  @Need('job.work')
  @Post('jobs/:id/resume')
  @HttpCode(200)
  async resume(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const actor = workflowActor(req);
    try {
      await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => resumeJob(tx, actor, id)));
      return { ok: true };
    } catch (e) {
      workflowHttpError(e);
    }
  }

  /** A person confirms the cancellation: the job is closed. Says who still holds a request that cannot be recalled. */
  @Need('job.work')
  @Post('jobs/:id/cancel')
  @HttpCode(200)
  async cancel(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const actor = workflowActor(req);
    const b = parse(CancelBody, body, messagesOnly);
    try {
      return await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => cancelJob(tx, actor, id, b.reason)));
    } catch (e) {
      workflowHttpError(e);
    }
  }
}
