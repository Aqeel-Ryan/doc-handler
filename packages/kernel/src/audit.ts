import type { Tx } from '@marsa/db';

export interface AuditInput {
  actor: string; // user:<id> | system:<component>
  action: string;
  entity: string;
  entityId?: string | null;
  data?: Record<string, unknown>;
}

/** Append-only. The table rejects UPDATE/DELETE at grant and trigger level. */
export async function audit(tx: Tx, e: AuditInput): Promise<void> {
  await tx.query(
    `INSERT INTO audit_entry (tenant_id, actor, action, entity, entity_id, data)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5)`,
    [e.actor, e.action, e.entity, e.entityId ?? null, JSON.stringify(e.data ?? {})],
  );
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

/**
 * Newest audit entries first, 200 at a time. scoped: only entries about shipments, documents and
 * problems the caller can see (row-level security hides the rest of those tables).
 */
export async function auditEntries(tx: Tx, before: string | null, scoped: boolean) {
  const rows = (await tx.query(
    `SELECT a.id, a.at, a.actor, a.action, a.entity, a.entity_id, a.data FROM audit_entry a
     WHERE ($1::bigint IS NULL OR a.id < $1)
       AND (NOT $2 OR (a.entity = 'shipment' AND a.entity_id IN (SELECT id::text FROM shipment))
                   OR (a.entity = 'document' AND a.entity_id IN (SELECT id::text FROM document))
                   OR (a.entity = 'finding' AND a.entity_id IN (SELECT id::text FROM finding)))
     ORDER BY a.id DESC LIMIT 200`, [before, scoped])).rows;
  const names = await actorNames(tx, rows.map((r) => r.actor));
  return rows.map((r) => ({ ...r, actor_name: names.get(r.actor)?.name, actor_unverified: names.get(r.actor)?.unverified }));
}
