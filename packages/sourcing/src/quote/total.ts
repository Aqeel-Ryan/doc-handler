import type { TotalFor } from '../contracts.ts';
import { round2 } from '@spot/intake';
import { isWm } from '@spot/kernel';

/** Weight or measure: LCL is charged on the greater of the volume in cbm and the weight in tonnes, never under 1. */
export const revenueTons = (job: { volume_cbm: number | null; weight_kg?: number | null }): number => Math.max(job.volume_cbm ?? 0, (job.weight_kg ?? 0) / 1000, 1);

const positive = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);

/**
 * What the partner's unit price comes to for THIS shipment. Null whenever the lane or the cargo lacks what the unit needs: nothing is guessed
 * (a per-kg price with no weight, a per-truck price on a sea lane). The count comes from the lane's equipment, the cargo facts from `cargo`.
 */
export const totalFor: TotalFor = (unit, unitAmount, lane, cargo, said) => {
  const eq = lane.equipment;
  switch (unit) {
    case 'lump_sum': return round2(unitAmount);
    case 'per_container': { const n = lane.mode === 'FCL' ? positive(eq.count) : null; return n == null ? null : round2(unitAmount * n); }
    case 'per_cbm': {
      // the ONE W/M rule (@spot/kernel isWm, shared with the charge reader, the tariff and the rate sheets): W/M needs BOTH the volume and the weight (owner, 2026-12-08: a missing one is asked,
      // never 0); a per-cbm price that is not W/M (off LCL, no W/M in the partner's words) is charged on the volume and needs it
      const cbm = positive(cargo.volumeCbm) ?? positive(eq.cbm);
      const kg = positive(cargo.weightKg) ?? positive(eq.kg);
      if (isWm(lane.mode, said)) return cbm != null && kg != null ? round2(unitAmount * revenueTons({ volume_cbm: cbm, weight_kg: kg })) : null;
      return cbm != null ? round2(unitAmount * cbm) : null;
    }
    case 'per_kg': {
      const kg = lane.mode === 'AIR' ? positive(eq.chargeable_kg) ?? positive(cargo.weightKg) : positive(eq.chargeable_kg) ?? positive(cargo.weightKg) ?? positive(eq.kg);
      return lane.mode === 'FCL' || kg == null ? null : round2(unitAmount * kg);
    }
    case 'per_truck': { const n = lane.mode === 'FTL' ? positive(eq.trucks) : null; return n == null ? null : round2(unitAmount * n); }
    case 'per_pallet': { const n = lane.mode === 'LTL' ? positive(eq.pallets) : null; return n == null ? null : round2(unitAmount * n); }
    default: return null;
  }
};
