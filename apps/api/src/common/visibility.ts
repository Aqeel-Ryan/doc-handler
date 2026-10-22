import { CallHandler, ExecutionContext, Injectable, NestInterceptor, NotFoundException } from '@nestjs/common';
import { Observable } from 'rxjs';
import { viewer } from '@marsa/db';
import { queries, type Deps } from '@marsa/module-consistency';
import type { AuthedRequest } from './auth.guard.ts';

/**
 * The one visible-shipments path. Every signed-in request runs inside viewer.run(): every query the
 * request makes (lists, counts, search, Today, Review, files, provenance, audit) is filtered by
 * row-level security. Changing routes first look the target up here (an invisible id is 404, never
 * 403), then do the work tenant-wide with withoutViewer() so shared logic (calibration, duplicate
 * detection) sees the whole company as before.
 */
@Injectable()
export class ViewerInterceptor implements NestInterceptor {
  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    if (!req.session) return next.handle();
    const v = { userId: req.session.userId, scope: req.session.scope };
    return new Observable((sub) => viewer.run(v, () => next.handle().subscribe(sub)));
  }
}

const found = <T>(row: T | null): T => {
  if (!row) throw new NotFoundException('Not found.');
  return row;
};

export const visibleShipment = async (deps: Deps, req: AuthedRequest, id: string) => found(await queries.shipmentById(deps.db, req.tenantId, id));
export const visibleDocument = async (deps: Deps, req: AuthedRequest, id: string) => found(await queries.documentById(deps.db, req.tenantId, id));
export const visibleFinding = async (deps: Deps, req: AuthedRequest, id: string) => found(await queries.findingById(deps.db, req.tenantId, id));
export const visibleTask = async (deps: Deps, req: AuthedRequest, id: string) => found(await queries.taskById(deps.db, req.tenantId, id));
