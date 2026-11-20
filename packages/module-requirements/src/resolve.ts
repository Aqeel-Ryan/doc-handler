import type { Tx } from '@marsa/db';
import type { Requirement, RequirementContext } from '@marsa/kernel';

/**
 * Resolves the documents a shipment needs, from the company's RULES STORE (customs_rule), never from code. The rules are the company's: uploaded as a CSV, or the Qatar import
 * rules migrated from the old built-in copy (marked unverified until a person confirms them: docs/records/QATAR-RULES-PROVENANCE.md). No rule for the shipment's country,
 * direction and kind of zone: no requirements (presence rules then raise nothing; never guess).
 */
export async function resolveRequirements(tx: Tx, ctx: RequirementContext): Promise<Requirement[]> {
  const country = ctx.direction === 'export' ? ctx.originCountry : ctx.destinationCountry;
  const rows = await documentRequirements(tx, { direction: ctx.direction, country, isFreeZone: ctx.isFreeZone });
  return rows.map((r) => ({ key: r.key, label: r.label, satisfiedBy: r.satisfiedBy as Requirement['satisfiedBy'], basis: r.basis, source: 'module-requirements' as const }));
}

/**
 * The document requirements of a shipment: rules for its country (destination on an import, origin on an export) and direction that name the document types that satisfy them.
 * A free-zone shipment gets none from rules written for the mainland (no guessing). Unverified rules still apply, and say so in their basis, until a person confirms them.
 */
async function documentRequirements(tx: Tx, q: { direction: string | null; country: string | null; isFreeZone: boolean }): Promise<Array<{ key: string; label: string; satisfiedBy: string[]; basis: string; verified: boolean }>> {
  if (!q.direction || !q.country) return [];
  const rows = (await tx.query(
    `SELECT r.rule_key, r.label, r.satisfied_by, r.basis, r.verification FROM customs_rule r JOIN customs_rule_set s ON s.id = r.rule_set_id AND s.active
     WHERE r.country = upper($1) AND r.rule_key IS NOT NULL AND cardinality(r.satisfied_by) > 0 AND r.hs_prefix = '' AND (r.direction = 'any' OR r.direction = $2)
       AND (r.free_zone IS NULL OR r.free_zone = $3) AND ($3 = false OR r.free_zone = true) ORDER BY s.uploaded_at, r.source_line`, [q.country, q.direction, q.isFreeZone])).rows;
  const seen = new Set<string>();
  return rows.filter((r) => !seen.has(r.rule_key) && seen.add(r.rule_key)).map((r) => ({ key: r.rule_key, label: r.label ?? r.rule_key, satisfiedBy: r.satisfied_by, basis: `${r.basis ?? ''}${r.verification === 'unverified' ? ' [unverified rule: not yet confirmed by a person]' : ''}`.trim(), verified: r.verification === 'verified' }));
}
