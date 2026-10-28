import { CallHandler, ExecutionContext, Injectable, NestInterceptor, NotFoundException } from '@nestjs/common';
import { Observable } from 'rxjs';
import { viewer, withTenant, type Tx } from '@marsa/db';
import type { Deps } from '@marsa/module-consistency';
import type { AuthedRequest } from './auth.ts';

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

const notFound = () => new NotFoundException('Not found.');

export async function visibleShipment(deps: Deps, req: AuthedRequest, id: string) {
  const s = await withTenant(deps.db, req.tenantId, async (tx) => (await tx.query(
    `SELECT id, reference, direction, is_retrospective, archived_at FROM shipment WHERE id = $1 AND deleted_at IS NULL`, [id])).rows[0]);
  if (!s) throw notFound();
  return s as { id: string; reference: string; direction: string | null; is_retrospective: boolean; archived_at: Date | null };
}

export async function visibleDocument(deps: Deps, req: AuthedRequest, id: string) {
  const d = await withTenant(deps.db, req.tenantId, async (tx) => (await tx.query(`SELECT d.id, d.shipment_id FROM document d JOIN shipment s ON s.id = d.shipment_id WHERE d.id = $1 AND s.deleted_at IS NULL`, [id])).rows[0]);
  if (!d) throw notFound();
  return d as { id: string; shipment_id: string };
}

export async function visibleFinding(deps: Deps, req: AuthedRequest, id: string) {
  const f = await withTenant(deps.db, req.tenantId, async (tx) => (await tx.query(
    `SELECT f.id, f.shipment_id, f.owner_party_role, f.state, f.mode, s.direction, s.is_retrospective
     FROM finding f JOIN shipment s ON s.id = f.shipment_id WHERE f.id = $1 AND s.deleted_at IS NULL`, [id])).rows[0]);
  if (!f) throw notFound();
  return f as { id: string; shipment_id: string; owner_party_role: string; state: string; mode: string; direction: string | null; is_retrospective: boolean };
}

export async function visibleTask(deps: Deps, req: AuthedRequest, id: string) {
  const t = await withTenant(deps.db, req.tenantId, async (tx) => (await tx.query(`SELECT t.id, t.document_id FROM review_task t JOIN document d ON d.id = t.document_id JOIN shipment s ON s.id = d.shipment_id WHERE t.id = $1 AND s.deleted_at IS NULL`, [id])).rows[0]);
  if (!t) throw notFound();
  return t as { id: string; document_id: string };
}

export async function isParticipant(tx: Tx, shipmentId: string, userId: string | null | undefined): Promise<boolean> {
  if (!userId) return false;
  return !!(await tx.query(`SELECT 1 FROM shipment_participant WHERE shipment_id = $1 AND user_id = $2 AND removed_at IS NULL`, [shipmentId, userId])).rows[0];
}

/** Actor display: real names for users, "service: x", and "unverified" for anything recorded before sign-in existed. */
export async function actorNames(tx: Tx, actors: string[]): Promise<Map<string, { name: string; unverified: boolean }>> {
  const ids = [...new Set(actors.map((a) => a.match(/^user:([0-9a-f-]{36})$/i)?.[1]).filter(Boolean) as string[])];
  const users = new Map((ids.length ? (await tx.query(`SELECT id, display_name FROM app_user WHERE id = ANY($1)`, [ids])).rows : [])
    .map((u) => [`user:${u.id}`, u.display_name as string]));
  const out = new Map<string, { name: string; unverified: boolean }>();
  for (const a of actors) {
    if (users.has(a)) out.set(a, { name: users.get(a)!, unverified: false });
    else if (a.startsWith('service:')) out.set(a, { name: `service: ${a.slice(8)}`, unverified: false });
    else if (a === 'system:restore') out.set(a, { name: 'restore', unverified: true });
    else if (a.startsWith('system:')) out.set(a, { name: 'MARSA', unverified: false });
    // Old header-based actors (user:web, user:api, user:test …): the name was never checked.
    else out.set(a, { name: a.replace(/^user:/, ''), unverified: true });
  }
  return out;
}
