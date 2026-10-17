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
