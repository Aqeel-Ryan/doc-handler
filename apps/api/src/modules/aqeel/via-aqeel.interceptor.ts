// The five card routes carry @ViaAqeel(action). With no x-aqeel-card header, or a header that names no card of this person for this route, nothing changes.
// With one, the card is checked again BEFORE the route runs (pending, in time, same facts, same body), used once, and its outcome recorded. The route itself does the work.
import { Inject, Injectable, mixin, UseInterceptors, type CallHandler, type ExecutionContext, type NestInterceptor, type Type } from '@nestjs/common';
import { catchError, from, mergeMap, throwError, type Observable } from 'rxjs';
import { withTenant } from '@spot/db';
import { markVia } from '@spot/kernel';
import { CARD_HEADER, claimCard, finishCard, type CardAction } from '@spot/aqeel/service';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded } from '../../common/errors.ts';
import { requestLang } from '../../common/lang.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function interceptorFor(action: CardAction): Type<NestInterceptor> {
  @Injectable()
  class ViaAqeelInterceptor implements NestInterceptor {
    constructor(@Inject(DEPS) private readonly deps: Deps) {}
    async intercept(ctx: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
      const req = ctx.switchToHttp().getRequest<AuthedRequest>();
      const id = String(req.headers[CARD_HEADER] ?? '');
      if (!UUID.test(id)) return next.handle();
      const user = { id: req.session.id, role: req.session.role, alsoCoordinator: req.session.alsoCoordinator };
      const params = req.params as { id?: string; mid?: string };
      const claim = await withTenant(this.deps.db, req.tenantId, (tx) => claimCard(tx, user, id, { action, rfqId: params.id, messageId: params.mid, body: (req.body ?? {}) as Record<string, unknown> }, { now: this.deps.now(), lang: requestLang(req) }));
      if (claim.kind === 'none') return next.handle();
      if (claim.kind === 'refused') throw new Coded(409, claim.code, claim.message);
      markVia('aqeel');   // the card was claimed: every review this request writes says it came by Aqeel (never for a header that named no card, nor a refused one)
      const done = (status: number, code: string | null) => withTenant(this.deps.db, req.tenantId, (tx) => finishCard(tx, user, id, status, code));
      return next.handle().pipe(
        mergeMap((value) => from(done(200, null).then(() => value))),
        catchError((e: unknown) => {
          const status = (e as { getStatus?: () => number }).getStatus?.() ?? 500;
          return from(done(status, (e as { code?: string }).code ?? null)).pipe(mergeMap(() => throwError(() => e)));
        }),
      );
    }
  }
  return mixin(ViaAqeelInterceptor);
}

export const ViaAqeel = (action: CardAction): MethodDecorator => UseInterceptors(interceptorFor(action));
