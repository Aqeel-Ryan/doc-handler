import { Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import { DEPARTMENT_INFO, DEPARTMENTS, type Department } from '@marsa/access';
import { withoutViewer, withTenant } from '@marsa/db';
import { queries, type Deps } from '@marsa/module-consistency';
import { addEvent, allocateEnquiry, departmentPeople, mayAllocate, salesManagers, cancelJob, createJob, gapsBeforeMoving, getJob, handOff, jobReferences, resumeJob, listJobs, queueCounts, setStage, STAGES, updateJobDetails, type JobInput } from '@marsa/module-workflow';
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
const StageBody = z.object({ stage: z.string().max(40), note: z.string().trim().max(500).optional(), /** "Move on anyway": the person has seen what is still open and says they know. */ acknowledge: z.boolean().optional() }).strict();
const HandBody = z.object({ to: z.enum(DEPARTMENTS), note: z.string().trim().max(1000).optional(), /** One named person of that department; left out, the department's queue (as before). */ to_user_id: z.string().uuid().nullable().optional() }).strict();
const AllocateBody = z.object({ user_id: z.string().uuid().nullable() }).strict();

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

  /** The other references of one job (file, booking, B/L, containers). 404 for a job the person may not see. */
  @Need('job.view')
  @Get('jobs/:id/references')
  async references(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const r = await withTenant(this.deps.db, req.tenantId, (tx) => jobReferences(tx, workflowActor(req), id));
    if (!r) throw new NotFoundException();
    return r;
  }

  @Need('job.view')
  @Get('jobs')
  async list(@Req() req: AuthedRequest, @Query('scope') scope?: string, @Query('department') department?: string, @Query('q') q?: string, @Query('status') status?: string) {
    const actor = workflowActor(req);
    const dept = DEPARTMENTS.includes(department as Department) ? (department as Department) : undefined;
    return withTenant(this.deps.db, req.tenantId, (tx) => listJobs(tx, actor, scope === 'handed_on' ? 'handed_on' : 'queue', { department: dept, q, status }));
  }

  /**
   * The Jobs screen in one read: the same jobs `GET /jobs` gives (the person's queue, or what they handed on, optionally one department), each with who has it and what state it
   * is in, the four numbers above the list, and the latest events on those jobs. Nothing here widens what the person may see.
   */
  @Need('job.view')
  @Get('jobs/board')
  async board(@Req() req: AuthedRequest, @Query('scope') scope?: string, @Query('department') department?: string, @Query('q') q?: string) {
    const actor = workflowActor(req);
    const dept = DEPARTMENTS.includes(department as Department) ? (department as Department) : undefined;
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const jobs = await listJobs(tx, actor, scope === 'handed_on' ? 'handed_on' : 'queue', { department: dept, q });
      const ids = jobs.map((j) => j.id);
      const extra = ids.length ? (await tx.query(
        `SELECT j.id, u.display_name AS who, j.assignee_user_id,
                (SELECT count(*)::int FROM job_message m WHERE m.job_id = j.id AND m.status = 'draft') AS drafts
         FROM job j LEFT JOIN app_user u ON u.id = j.assignee_user_id WHERE j.id = ANY($1)`, [ids])).rows : [];
      const by = new Map(extra.map((r) => [r.id as string, r]));
      const auto = new Set(DEPARTMENTS.flatMap((d) => STAGES[d].filter((x) => x.auto).map((x) => `${d}:${x.key}`)));
      const rows = jobs.map((j) => {
        const e = by.get(j.id);
        const paused = !!j.details?.paused;
        const status = ['lost', 'cancelled'].includes(j.status) ? 'lost' : ['done', 'won'].includes(j.status) ? 'done' : paused ? 'paused' : auto.has(`${j.current_department}:${j.stage}`) && !(e?.drafts > 0) ? 'working' : 'to_check';
        return {
          id: j.id, reference: j.reference, client_name: j.customer_name, mode: j.mode, direction: j.direction, container_type: j.container_type, container_count: j.container_count,
          origin: { country: j.origin_country, port: j.origin_port }, destination: { country: j.destination_country, port: j.destination_port },
          stage: j.current_department, status, todo: status === 'to_check' || status === 'paused',
          who: e?.who ?? null, who_id: e?.assignee_user_id ?? null, stage_label: j.stage_label, drafts: e?.drafts ?? 0, paused_reason: paused ? ((j.details?.paused as { reason?: string } | undefined)?.reason ?? null) : null, updated_at: j.updated_at,
        };
      });
      const activity = ids.length ? (await tx.query(
        `SELECT e.created_at AS at, e.summary, '/jobs/' || e.job_id AS href FROM job_event e WHERE e.job_id = ANY($1) ORDER BY e.created_at DESC LIMIT 14`, [ids])).rows : [];
      return {
        rows, activity,
        kpis: { to_check: rows.filter((r) => r.status === 'to_check').length, working: rows.filter((r) => r.status === 'working').length, paused: rows.filter((r) => r.status === 'paused').length, done: rows.filter((r) => r.status === 'done' || r.status === 'lost').length },
      };
    });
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
      // What is still open for the step being left (documents missing, no tariff code, no truck booked...). Said once, plainly; "Move on anyway" repeats the request with acknowledge.
      const job = await withTenant(this.deps.db, req.tenantId, (tx) => getJob(tx, actor, id));
      let gaps: string[] = [];
      if (job) {
        const signals = job.shipment_id ? await withoutViewer(() => queries.fileSignals(this.deps.db, req.tenantId, job.shipment_id!, this.deps.rules)) : null;
        gaps = await withTenant(this.deps.db, req.tenantId, (tx) => gapsBeforeMoving(tx, job, b.stage, signals, this.deps.now()));
        if (gaps.length && !b.acknowledge) throw new ConflictException({ message: 'Some of this step is still open.', code: 'incomplete', gaps });
      }
      return await withTenant(this.deps.db, req.tenantId, async (tx) => {
        const r = await setStage(tx, actor, id, b.stage, b.note);
        const stillOpen = gaps.join(' ');
        if (gaps.length) await addEvent(tx, id, { department: job!.current_department, kind: 'stage.moved_anyway', actor: actor.label, summary: `Moved on with this still open: ${stillOpen}` });
        return r;
      });
    } catch (e) {
      if (e instanceof ConflictException) throw e;
      workflowHttpError(e);
    }
  }

  /** The active Sales managers an enquiry can be allocated to, with how many open items each has. Only the people who may allocate see the list. */
  @Need('job.view')
  @Get('sales/managers')
  async salesManagersList(@Req() req: AuthedRequest) {
    if (!req.session || !mayAllocate(req.session.role)) throw new ForbiddenException('Only an Owner, a Manager or a Sales manager can allocate an enquiry.');
    return withTenant(this.deps.db, req.tenantId, (tx) => salesManagers(tx));
  }

  /** Allocates (or reassigns, or with user_id null removes) the Sales manager overseeing an enquiry. A task is made for them, the audit log and the job's history say who did it. */
  @Need('job.view')
  @Post('jobs/:id/allocate')
  @HttpCode(200)
  async allocate(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const actor = workflowActor(req);
    if (!mayAllocate(actor.role)) throw new ForbiddenException('Only an Owner, a Manager or a Sales manager can allocate an enquiry.');
    const b = parse(AllocateBody, body, messagesOnly);
    try {
      return await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => allocateEnquiry(tx, actor, id, b.user_id, this.deps.now())));
    } catch (e) {
      workflowHttpError(e);
    }
  }

  /** The people of a department a job can be handed to by name: name, role and their open items. */
  @Need('job.handoff')
  @Get('departments/:department/people')
  async departmentPeopleList(@Req() req: AuthedRequest, @Param('department') department: string) {
    if (!(DEPARTMENTS as readonly string[]).includes(department)) throw new NotFoundException();
    return withTenant(this.deps.db, req.tenantId, (tx) => departmentPeople(tx, department as Department));
  }

  /** "I'm done with my part": pass the job to the next department. Visibility was checked in the workflow code; the shipment file Operations receives is opened tenant-wide. */
  @Need('job.handoff')
  @Post('jobs/:id/handoff')
  @HttpCode(200)
  async handoff(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const actor = workflowActor(req);
    const b = parse(HandBody, body, messagesOnly);
    try {
      return await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => handOff(tx, actor, id, b.to, b.note, b.to_user_id ?? null)));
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
