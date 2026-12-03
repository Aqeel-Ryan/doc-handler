import type { Tx } from '@spot/db';

export interface AuditInput {
  actor: string; // user:<id> | system:<component>
  action: string;
  entity: string;
  entityId?: string | null;
  data?: Record<string, unknown>;
}

/** Append-only (grants and triggers refuse UPDATE/DELETE). Every row is also hash-chained by a trigger. */
export async function audit(tx: Tx, e: AuditInput): Promise<void> {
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

/** Newest audit entries first, 200 at a time. */
export async function auditEntries(tx: Tx, before: string | null) {
  const rows = (await tx.query(
    `SELECT a.id, a.at, a.actor, a.action, a.entity, a.entity_id, a.data FROM audit_entry a
     WHERE ($1::bigint IS NULL OR a.id < $1) ORDER BY a.id DESC LIMIT 200`, [before])).rows;
  const names = await actorNames(tx, rows.map((r) => r.actor));
  return rows.map((r) => ({ ...r, actor_name: names.get(r.actor) }));
}
