import { Body, Controller, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { withTenant } from '@spot/db';
import { can } from '@spot/access';
import { buildDataset, DatasetTooLarge } from '@spot/outcome/service';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, forbidden } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';

/**
 * The Owner's dataset export (decision 47: each company's data is its own dataset for AI later; the export goes to the Owner). ONE ZIP of the company's own tables, built inside that company's transaction.
 * Owner only (report.view): the Admin, the Manager and the coordinators are refused (403). Rate-limited (rate-limit.guard.ts) and audited (dataset.exported). Mail text, model output, secrets and security data are never in it.
 * The role definitions still hold for the screens: the Owner sees no RFQ in the app; this file is the one place the Owner holds RFQ-level data, by the owner's decision.
 */
@Controller('dataset')
export class DatasetController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Post('export') @HttpCode(200)
  async export(@Req() req: AuthedRequest, @Body() body: unknown, @Res() res: Response) {
    if (!can(req.session, 'report.view')) throw forbidden('Only the Owner exports the company’s dataset.');
    const b = parse(z.object({ includeOptIn: z.boolean().optional() }).strict(), body ?? {});
    const out = await withTenant(this.deps.db, req.tenantId, (tx) => buildDataset(tx, req.actor, { includeOptIn: b.includeOptIn === true, now: this.deps.now() })).catch((e: unknown) => { if (e instanceof DatasetTooLarge) throw new Coded(413, 'too_large', e.message); throw e; });
    res.status(200).set({ 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${out.fileName}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }).end(out.zip);
  }
}
