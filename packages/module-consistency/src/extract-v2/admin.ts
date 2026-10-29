import { withTenant, type Db } from '@marsa/db';
import { audit } from '@marsa/kernel';
import type { Deps } from '../deps.ts';

/** The company switch for extraction v2. Default OFF. Only changes what documents read from now on; nothing is re-read by itself. */
export async function extractionV2Enabled(db: Db, tenantId: string): Promise<boolean> {
  return withTenant(db, tenantId, async (tx) => !!(await tx.query(`SELECT extraction_v2 FROM company_setting`)).rows[0]?.extraction_v2);
}

export async function setExtractionV2(db: Db, tenantId: string, on: boolean, actor: string): Promise<{ enabled: boolean }> {
  return withTenant(db, tenantId, async (tx) => {
    const before = !!(await tx.query(`SELECT extraction_v2 FROM company_setting`)).rows[0]?.extraction_v2;
    await tx.query(
      `INSERT INTO company_setting (tenant_id, extraction_v2, updated_by) VALUES (app_current_tenant(), $1, $2)
       ON CONFLICT (tenant_id) DO UPDATE SET extraction_v2 = EXCLUDED.extraction_v2, updated_at = now(), updated_by = EXCLUDED.updated_by`, [on, actor]);
    if (before !== on) await audit(tx, { actor, action: on ? 'settings.extraction_v2_on' : 'settings.extraction_v2_off', entity: 'settings', entityId: 'extraction_v2', data: { from: before, to: on } });
    return { enabled: on };
  });
}

/** What reading a shipment's documents again costs, in words. Shown before anyone presses the button. */
export const reextractNote = (n: number) =>
  `Reading ${n} document${n === 1 ? '' : 's'} again makes ${n} call${n === 1 ? '' : 's'} to the extraction service (about one per document; long or scanned documents use more). Values you confirmed or corrected are kept.`;

export async function reextractPreview(db: Db, tenantId: string, shipmentId: string) {
  const n = await withTenant(db, tenantId, async (tx) => (await tx.query(
    `SELECT count(*)::int AS n FROM document WHERE shipment_id = $1 AND doc_type IS NOT NULL AND status IN ('applied', 'review')`, [shipmentId])).rows[0].n as number);
  return { documents: n, note: reextractNote(n) };
}

/** Reads the shipment's current documents again with the extraction that is switched on. Only when a person asks. */
export async function reextractShipment(deps: Deps, tenantId: string, shipmentId: string, actor: string) {
  const versions = await withTenant(deps.db, tenantId, async (tx) => (await tx.query<{ id: string; document_id: string }>(
    `SELECT v.id, d.id AS document_id FROM document d
     JOIN LATERAL (SELECT id FROM document_version WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) v ON true
     WHERE d.shipment_id = $1 AND d.doc_type IS NOT NULL AND d.status IN ('applied', 'review')`, [shipmentId])).rows);
  await withTenant(deps.db, tenantId, (tx) => audit(tx, { actor, action: 'shipment.reextract_requested', entity: 'shipment', entityId: shipmentId, data: { documents: versions.length } }));
  for (const v of versions) await deps.queue.enqueue({ type: 'extract', tenantId, documentVersionId: v.id });
  return { queued: versions.length, note: reextractNote(versions.length) };
}
