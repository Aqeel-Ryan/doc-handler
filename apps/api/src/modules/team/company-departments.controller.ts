import { Body, Controller, Get, HttpCode, Inject, Put, Req } from '@nestjs/common';
import { z } from 'zod';
import { DEPARTMENT_INFO, DEPARTMENTS, departmentsConfirmed, departmentUsage, LAYOUT_TEMPLATES, listCompanyDepartments, saveCompanyDepartments } from '@marsa/access';
import { withTenant } from '@marsa/db';
import type { Deps } from '@marsa/module-consistency';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { authHttpError, messagesOnly, parse } from '../../common/http.ts';
import { Need } from '../../common/permission.guard.ts';
import { Platform } from '../../common/module.guard.ts';

const Save = z.object({
  departments: z.array(z.object({ id: z.string().uuid().nullish(), name: z.string().max(200), functions: z.array(z.string().max(40)).max(10) }).strict()).min(1).max(12),
  // The setup wizard confirms the layout; later edits from Settings leave it confirmed.
  confirm: z.boolean().optional(),
}).strict();

/**
 * How the company groups its work into departments: which of the six functions (Sales, Documentation, Operations, Customs,
 * Transport, Accounts) share a department. Owner only. Saved layouts are audited. Nothing else changes by itself: jobs keep
 * moving through the functions, and each person sees the jobs of the functions their department covers.
 */
@Platform()
@Controller('company/departments')
@Need('team.manage')
export class CompanyDepartmentsController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Get()
  async get(@Req() req: AuthedRequest) {
    const { departments, usage, confirmed } = await withTenant(this.deps.db, req.tenantId, async (tx) => ({
      departments: await listCompanyDepartments(tx), usage: await departmentUsage(tx), confirmed: await departmentsConfirmed(tx),
    }));
    return {
      confirmed,
      departments: departments.map((d) => ({ ...d, people: usage[d.id]?.people ?? 0, invites: usage[d.id]?.invites ?? 0 })),
      functions: DEPARTMENTS.map((f) => ({ function: f, label: DEPARTMENT_INFO[f].label, short: DEPARTMENT_INFO[f].short, owns: DEPARTMENT_INFO[f].owns, next: DEPARTMENT_INFO[f].next })),
      templates: LAYOUT_TEMPLATES,
    };
  }

  @Put()
  @HttpCode(200)
  async save(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(Save, body, messagesOnly);
    try {
      const departments = await withTenant(this.deps.db, req.tenantId, (tx) => saveCompanyDepartments(tx, b.departments, req.actor, { confirm: b.confirm }));
      return { departments };
    } catch (e) {
      authHttpError(e);
    }
  }
}
