import type { Tx } from '@spot/db';

/**
 * WHERE AN RFQ HEADER VALUE CAME FROM (decision 47). One append-only row per field each time its value is set or confirmed:
 *   read_by_model       the model had a part in reading it from the customer's mail or image (model_task names the task, never the answer)
 *   read_by_rules       rules read it
 *   confirmed_by_person a person confirmed or copied it
 *   typed               a person typed or edited it
 * `by_user` is the person when the actor is 'user:<uuid>'. `evidence` is one short sentence (at most 300 characters), or null. This is a record only: nothing reads it to decide anything.
 */
export type FieldHow = 'read_by_model' | 'read_by_rules' | 'confirmed_by_person' | 'typed';
/** The RFQ header fields a source is kept for (the first version): the cargo, the Incoterm, the dates and the two places. */
export const SOURCE_FIELDS: readonly string[] = ['goods', 'weight_kg', 'volume_cbm', 'pieces', 'incoterm', 'ready_date', 'needed_by', 'origin', 'destination', 'mode', 'dangerous_goods', 'reefer', 'out_of_gauge', 'cargo_piece_size', 'cargo_piece_weight', 'cargo_stackable', 'cargo_dangerous_goods', 'cargo_temperature'];
const PERSON = /^user:([0-9a-f-]{36})$/i;

export async function recordFieldSources(tx: Tx, o: { rfqId: string; fields: readonly string[]; how: FieldHow; actor: string; evidence?: string | null; modelTask?: string | null }): Promise<number> {
  const fields = [...new Set(o.fields.map((f) => (f === 'weightKg' ? 'weight_kg' : f === 'volumeCbm' ? 'volume_cbm' : f)))].filter((f) => SOURCE_FIELDS.includes(f));
  if (!fields.length) return 0;
  const by = PERSON.exec(o.actor)?.[1] ?? null;
  const evidence = o.evidence ? Array.from(o.evidence.replace(/\s+/g, ' ').trim()).slice(0, 300).join('') || null : null;
  await tx.query(
    `INSERT INTO rfq_field_source (tenant_id, rfq_id, field, how, by_user, evidence, model_task) SELECT app_current_tenant(), $1, f, $2, $3, $4, $5 FROM unnest($6::text[]) AS f`,
    [o.rfqId, o.how, by, evidence, o.how === 'read_by_model' ? (o.modelTask ?? null) : null, fields]);
  return fields.length;
}
