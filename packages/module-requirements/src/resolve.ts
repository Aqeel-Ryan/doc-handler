import type { Requirement, RequirementContext } from '@marsa/kernel';
import { jurisdictions } from './jurisdictions.ts';

/**
 * Resolves the documents a shipment needs. Jurisdictions are pluggable configuration
 * (SPEC §3): Qatar is implemented; UAE and Saudi are added as entries, not rewrites.
 * Unknown jurisdiction -> no requirements (presence rules then raise nothing; never guess).
 */
export async function resolveRequirements(ctx: RequirementContext): Promise<Requirement[]> {
  const country = ctx.direction === 'export' ? ctx.originCountry : ctx.destinationCountry;
  const j = country ? jurisdictions[country] : undefined;
  if (!j) return [];
  return j.requirements(ctx).map((r) => ({ ...r, source: 'module-requirements' as const }));
}
