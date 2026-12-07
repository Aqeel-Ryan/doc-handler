import { withoutTenant, withTenant, type Db, type Tx } from '@spot/db';

/**
 * THE HAND-OVER PDF'S RETENTION (decision 66; the owner's ruling of round 3.3). The PDF made for a prepared hand-over mail is stored under `handover/<company>/<rfq>/...`.
 *   KEPT      once its mail was sent: it stays with the RFQ, like the quotation PDF.
 *   DELETED   when its draft is cancelled or replaced (the object, then its message_file row; the cancelled mail itself stays on record), when drafting fails after the file was stored
 *             (the object, in the same flow), and when the RFQ is removed (its rows go with it, so the sweep finds the object that no row holds).
 * A failure to delete is logged and never blocks the person: the sweep (worker pass "handover-files") tries again, so nothing is left behind.
 */
export interface HandoverFileStore {
  purge(key: string): Promise<number>;
  list?(prefix: string): Promise<Array<{ key: string; modifiedAt: Date }>>;
}

/** Where a company's (and an RFQ's) hand-over PDFs are stored. */
export const handoverPrefix = (tenantId: string, rfqId?: string): string => `handover/${tenantId}/${rfqId ? `${rfqId}/` : ''}`;
export const handoverKey = (tenantId: string, rfqId: string, kind: string, sha256: string, at: Date): string => `${handoverPrefix(tenantId, rfqId)}${kind}-${sha256.slice(0, 16)}-${at.getTime()}.pdf`;

/** An object that no row holds is left alone this long, so a draft being written right now (the PDF is stored just before its row) is never swept. */
export const HANDOVER_ORPHAN_GRACE_MS = 60 * 60 * 1000;

const log = (what: string, e: unknown) => console.error(`[handover-files] ${what}: ${e instanceof Error ? e.message : 'failed'}`);

/** The stored hand-over files whose mail was cancelled (replaced by a new draft, or cancelled when the RFQ was reopened): the ones to delete. */
export async function cancelledHandoverFiles(tx: Tx, rfqId?: string): Promise<Array<{ messageId: string; key: string }>> {
  const rows = (await tx.query(
    `SELECT f.message_id, f.object_key FROM message_file f JOIN rfq_message m ON m.id = f.message_id AND m.tenant_id = f.tenant_id
      WHERE f.handover_kind IS NOT NULL AND f.object_key IS NOT NULL AND m.kind = 'handover' AND m.status = 'cancelled'${rfqId ? ' AND m.rfq_id = $1' : ''}`, rfqId ? [rfqId] : [])).rows;
  return rows.map((r) => ({ messageId: r.message_id as string, key: r.object_key as string }));
}

/** Deletes each object, then its row. A failure is logged and the row stays, so the sweep tries again. */
async function purgeFiles(db: Db, tenantId: string, store: HandoverFileStore, files: Array<{ messageId: string; key: string }>): Promise<{ purged: number; failed: number }> {
  let purged = 0, failed = 0;
  for (const f of files) {
    try {
      await store.purge(f.key);
      await withTenant(db, tenantId, (tx) => tx.query(`DELETE FROM message_file WHERE message_id = $1 AND object_key = $2`, [f.messageId, f.key]));
      purged++;
    } catch (e) { failed++; log(`could not delete ${f.key} (the sweep tries again)`, e); }
  }
  return { purged, failed };
}

/** Right after a flow that cancelled hand-over drafts (a new draft replaced one; the RFQ was reopened): their files go now. Never throws. */
export async function purgeCancelledHandoverFiles(db: Db, tenantId: string, store: HandoverFileStore, rfqId?: string): Promise<{ purged: number; failed: number }> {
  try {
    const files = await withTenant(db, tenantId, (tx) => cancelledHandoverFiles(tx, rfqId));
    return await purgeFiles(db, tenantId, store, files);
  } catch (e) { log('could not list the cancelled hand-over files (the sweep tries again)', e); return { purged: 0, failed: 1 }; }
}

/** Drafting failed after the PDF was stored: the object goes in the same flow. Never throws (a failure is logged; the sweep finds the object, which no row holds). */
export async function dropUnusedHandoverPdf(store: HandoverFileStore, key: string): Promise<boolean> {
  try { await store.purge(key); return true; } catch (e) { log(`could not delete ${key} after a failed draft (the sweep removes it)`, e); return false; }
}

/**
 * THE SWEEP, company by company: (1) the files of cancelled hand-over mails (a delete that failed in the flow); (2) every stored object under `handover/<company>/` that no message_file row holds,
 * older than the grace period (drafting failed and its own delete failed too; or the RFQ was removed with its rows). A sent hand-over has its row, so it stays.
 */
export async function sweepHandoverFiles(db: Db, store: HandoverFileStore, now: Date = new Date(), o: { tenants?: string[] } = {}): Promise<{ purged: number; orphans: number; failed: number }> {
  const tenants = o.tenants ?? await withoutTenant(db, async (tx) => (await tx.query(`SELECT tenant_id FROM company_directory`)).rows.map((r) => r.tenant_id as string));
  let purged = 0, orphans = 0, failed = 0;
  for (const t of tenants) {
    const c = await purgeCancelledHandoverFiles(db, t, store);
    purged += c.purged; failed += c.failed;
    if (!store.list) continue;
    try {
      const objects = (await store.list(handoverPrefix(t))).filter((o) => now.getTime() - o.modifiedAt.getTime() >= HANDOVER_ORPHAN_GRACE_MS);
      if (!objects.length) continue;
      const held = new Set(await withTenant(db, t, async (tx) => (await tx.query(`SELECT object_key FROM message_file WHERE object_key = ANY($1)`, [objects.map((o) => o.key)])).rows.map((r) => r.object_key as string)));
      for (const o of objects) {
        if (held.has(o.key)) continue;
        try { await store.purge(o.key); orphans++; } catch (e) { failed++; log(`could not delete the orphan ${o.key}`, e); }
      }
    } catch (e) { failed++; log(`could not list the hand-over files of a company`, e); }
  }
  return { purged, orphans, failed };
}
