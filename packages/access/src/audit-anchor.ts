import { withoutTenant, withTenant, type Db } from '@marsa/db';
import { anchorKey, type Anchor, type AnchorStore } from '@marsa/kernel';

/**
 * The daily anchoring job (D-61). For every company whose audit chain has links, writes {company, day, head link number, head hash} to the anchor store, once: the store refuses a second
 * write for the same company and day, so the first head of the day stands. One operator-audit row per day says how many were written, and a failure is a row and a log line (never silent).
 * Does nothing without a store (AUDIT_ANCHOR_BUCKET or AUDIT_ANCHOR_DIR unset): anchoring is off until configured.
 */
export async function runAuditAnchoring(db: Db, now: Date, store: AnchorStore | null): Promise<string[]> {
  if (!store) return [];
  const day = now.toISOString().slice(0, 10);
  const done = await withoutTenant(db, async (tx) => !!(await tx.query(`SELECT 1 FROM platform_audit WHERE action = 'audit_chain.anchored' AND data->>'day' = $1 AND data->>'store' = $2 AND (data->>'failed')::int = 0 LIMIT 1`, [day, store.id])).rows[0]);
  if (done) return [];
  const lines: string[] = [];
  let written = 0, existed = 0, failed = 0;
  try {
    await store.ensureReady();
    const ids = await withoutTenant(db, async (tx) => (await tx.query(`SELECT tenant_id FROM tenant_directory ORDER BY tenant_id`)).rows.map((r) => r.tenant_id as string));
    for (const t of ids) {
      const head = await withTenant(db, t, async (tx) => (await tx.query(`SELECT seq, encode(hash, 'hex') AS hash FROM audit_chain_head`)).rows[0]);
      if (!head || Number(head.seq) < 1) continue;
      const a: Anchor = { tenantId: t, day, seq: Number(head.seq), hash: head.hash as string, anchoredAt: now.toISOString() };
      try { if ((await store.putIfAbsent(anchorKey(t, day), `${JSON.stringify(a)}\n`)) === 'written') written++; else existed++; }
      catch (e) { failed++; lines.push(`the anchor for company ${t} was not written: ${(e as Error).message.slice(0, 160)}`); }
    }
  } catch (e) { failed++; lines.push(`audit anchoring failed: ${(e as Error).message.slice(0, 200)}`); }
  await withoutTenant(db, (tx) => tx.query(`INSERT INTO platform_audit (actor, action, data) VALUES ('system:audit-chain', 'audit_chain.anchored', $1)`, [JSON.stringify({ day, store: store.id, written, existed, failed })]));
  return lines;
}
