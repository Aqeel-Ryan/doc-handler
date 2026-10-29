import { withTenant, type Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import type { Deps } from '../deps.ts';
import type { PairingQuestion } from './match.ts';
import type { PairingDecisions } from './checks.ts';

/** Answers already given for this packing list: invoice line index -> packing line index (or null: no matching line). */
export async function pairingDecisions(tx: Tx, packingDocumentId: string | undefined): Promise<PairingDecisions> {
  if (!packingDocumentId) return {};
  const rows = (await tx.query<{ invoice_line: number; packing_line: number | null }>(
    `SELECT invoice_line, packing_line FROM pairing_decision WHERE document_id = $1`, [packingDocumentId])).rows;
  return Object.fromEntries(rows.map((r) => [r.invoice_line, r.packing_line]));
}

/**
 * One open "pairing" review task per packing list that has questions; it is closed (cancelled) when the questions are gone.
 * Reconcile calls this, so an answer, a new document version or a corrected line number all update the task.
 */
export async function syncPairingTasks(tx: Tx, packingDocumentIds: string[], questions: Array<{ documentId: string; items: PairingQuestion[] }>): Promise<void> {
  const open = new Map(questions.map((q) => [q.documentId, q.items]));
  for (const id of packingDocumentIds) {
    const items = open.get(id);
    if (items?.length) {
      await tx.query(
        `INSERT INTO review_task (tenant_id, document_id, kind, reason) VALUES (app_current_tenant(), $1, 'pairing', $2)
         ON CONFLICT (document_id, kind) WHERE state = 'open' DO UPDATE SET reason = EXCLUDED.reason`,
        [id, JSON.stringify({ message: `Which packing list line matches ${items.length === 1 ? 'an invoice line' : `${items.length} invoice lines`}?`, items })]);
    } else {
      await tx.query(`UPDATE review_task SET state = 'cancelled', completed_at = now() WHERE document_id = $1 AND kind = 'pairing' AND state = 'open'`, [id]);
    }
  }
}

export class PairingError extends Error {}

/** A person's answers. Stored, audited, and the shipment is checked again. */
export async function answerPairing(deps: Deps, tenantId: string, documentId: string, answers: Array<{ invoiceLine: number; packingLine: number | null }>, actor: string) {
  const shipmentId = await withTenant(deps.db, tenantId, async (tx) => {
    const d = (await tx.query(`SELECT shipment_id, doc_type FROM document WHERE id = $1`, [documentId])).rows[0];
    if (!d || d.doc_type !== 'packing_list') throw new PairingError('pairing questions are asked on a packing list');
    for (const a of answers) {
      await tx.query(
        `INSERT INTO pairing_decision (tenant_id, shipment_id, document_id, invoice_line, packing_line, decided_by)
         VALUES (app_current_tenant(), $1, $2, $3, $4, $5)
         ON CONFLICT (document_id, invoice_line) DO UPDATE SET packing_line = EXCLUDED.packing_line, decided_by = EXCLUDED.decided_by, decided_at = now()`,
        [d.shipment_id, documentId, a.invoiceLine, a.packingLine, actor]);
      await audit(tx, { actor, action: 'pairing.decided', entity: 'document', entityId: documentId, data: a });
    }
    return d.shipment_id as string;
  });
  await deps.queue.enqueue({ type: 'reconcile', tenantId, shipmentId });
  return { shipmentId };
}
