import type { Tx } from '@spot/db';
import { auditAreaOf } from './audit-area.ts';
import { assertNoPlaceholderIn } from './placeholder.ts';

export interface AuditInput {
  actor: string; // user:<id> | system:<component>
  action: string;
  entity: string;
  entityId?: string | null;
  data?: Record<string, unknown>;
}

/** Append-only (grants and triggers refuse UPDATE/DELETE). Every row is also hash-chained by a trigger. */
export async function audit(tx: Tx, e: AuditInput): Promise<void> {
  assertNoPlaceholderIn('the audit log', e.data);   // name shield (decision 28): a placeholder is never stored
  await tx.query(
    `INSERT INTO audit_entry (tenant_id, actor, action, entity, entity_id, data)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5)`,
    [e.actor, e.action, e.entity, e.entityId ?? null, JSON.stringify(e.data ?? {})],
  );
}

/** Actor display: real names for users, "service: x", the product for system actors. */
export async function actorNames(tx: Tx, actors: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(actors.map((a) => a.match(/^user:([0-9a-f-]{36})$/i)?.[1]).filter(Boolean) as string[])];
  const users = new Map((ids.length ? (await tx.query(`SELECT id, display_name FROM app_user WHERE id = ANY($1)`, [ids])).rows : [])
    .map((u) => [`user:${u.id}`, u.display_name as string]));
  const out = new Map<string, string>();
  for (const a of actors) out.set(a, users.get(a) ?? (a.startsWith('system:') ? 'MARSA Spot' : a.replace(/^user:/, '')));
  return out;
}

/** Newest audit entries first, 200 at a time, only the ones of `area` (the Admin's security events or the Owner's business events). */
export async function auditEntries(tx: Tx, before: string | null, area: 'security' | 'business') {
  type Row = { id: string | number; at: Date; actor: string; action: string; entity: string; entity_id: string | null; data: Record<string, unknown> };
  const out: Row[] = [];
  let cursor = before;
  for (let page = 0; page < 40 && out.length < 200; page++) {
    const rows = (await tx.query(
      `SELECT a.id, a.at, a.actor, a.action, a.entity, a.entity_id, a.data FROM audit_entry a
       WHERE ($1::bigint IS NULL OR a.id < $1) ORDER BY a.id DESC LIMIT 500`, [cursor])).rows;
    if (!rows.length) break;
    for (const r of rows as Row[]) if (out.length < 200 && auditAreaOf(r.action) === area) out.push(r);
    cursor = String(rows[rows.length - 1]!.id);
    if (rows.length < 500) break;
  }
  const names = await actorNames(tx, out.map((r) => r.actor));
  return out.map((r) => ({ ...r, actor_name: names.get(r.actor) }));
}
