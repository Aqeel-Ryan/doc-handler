/**
 * Air and road pricing arithmetic over the company's OWN rate sheets. PURE: no database, no clock. Nothing here is a rate: every number comes from a sheet line the caller passes in,
 * and a missing weight, volume or break is reported, never filled in. (A port of the old air-road.ts: the golden tests keep its hand-worked numbers.)
 *
 * AIR  weight breaks: per lane, a rate per kg for each break (from 0 kg, from 45 kg, from 100 kg ... as the sheet's own rows say) and an optional minimum charge. The chargeable weight is
 *      the greater of the actual weight and the volume x 167 kg per cbm (1,000,000 cm3 / 6000 cm3 per kg, rounded the way the trade quotes it). The break that applies is the highest whose
 *      start is at or below the chargeable weight.
 * FTL  one rate per truck for a truck type on a lane, times the number of trucks.
 * LTL  a rate per kg, per pallet or per cbm, with an optional minimum charge.
 * GCC border-crossing charges are surcharge lines on the sheet (per truck, per shipment ...), applied only when the lane crosses a border.
 */
export const AIR_KG_PER_CBM = 167;

export const round = (n: number, dp: number): number => { const f = 10 ** dp; return Math.round((n + Number.EPSILON) * f) / f; };
export const round2 = (n: number): number => round(n, 2);

/** Weight or measure: LCL is charged on the greater of the volume in cbm and the weight in tonnes, never under 1. */
export const revenueTons = (cbm: number | null, kg: number | null): number => Math.max(cbm ?? 0, (kg ?? 0) / 1000, 1);

/** Volumetric weight of a volume in cbm: `kgPerCbm` (default 167). A divisor, when the caller has one (cm3 per kg), gives 1,000,000 / divisor. */
export const volumetricKg = (volumeCbm: number, kgPerCbm: number = AIR_KG_PER_CBM): number => volumeCbm * kgPerCbm;

export interface Chargeable { actualKg: number; volumetricKg: number | null; chargeableKg: number; basis: 'actual' | 'volumetric'; kgPerCbm: number }

/** The chargeable weight: the greater of the actual weight and the volumetric weight. Null when the cargo gives neither. */
export function chargeableWeight(i: { actualKg: number | null; volumeCbm: number | null; kgPerCbm?: number; divisor?: number }): Chargeable | null {
  const factor = i.kgPerCbm ?? (i.divisor != null ? (i.divisor > 0 ? 1_000_000 / i.divisor : NaN) : AIR_KG_PER_CBM);
  if (!(factor > 0)) throw new RangeError('The volumetric divisor must be above zero.');
  const actual = i.actualKg != null && i.actualKg > 0 ? i.actualKg : null;
  const vol = i.volumeCbm != null && i.volumeCbm > 0 ? i.volumeCbm * factor : null;
  if (actual === null && vol === null) return null;
  const useVol = vol !== null && (actual === null || vol > actual);
  return { actualKg: actual ?? 0, volumetricKg: vol === null ? null : round(vol, 3), chargeableKg: round(useVol ? vol! : actual!, 3), basis: useVol ? 'volumetric' : 'actual', kgPerCbm: round(factor, 4) };
}

export interface WeightBreak { fromKg: number; ratePerKg: number }

/** The sheet's own breaks, sorted, with no break repeated and every rate above zero. Throws on a sheet that cannot be priced. */
export function normaliseBreaks(breaks: readonly WeightBreak[]): WeightBreak[] {
  const b = [...breaks].sort((x, y) => x.fromKg - y.fromKg);
  if (!b.length) throw new RangeError('A weight-break line needs at least one break.');
  for (let i = 0; i < b.length; i++) {
    if (!(b[i]!.ratePerKg > 0) || !(b[i]!.fromKg >= 0)) throw new RangeError('A break needs a weight from 0 and a rate above zero.');
    if (i && b[i]!.fromKg === b[i - 1]!.fromKg) throw new RangeError(`Two breaks start at ${b[i]!.fromKg} kg.`);
  }
  return b;
}

export interface AirFreight {
  charge: number; ratePerKg: number; breakFromKg: number; chargedKg: number; minimumApplied: boolean; notes: string[];
  plain: { breakFromKg: number; ratePerKg: number; charge: number };
  higherBreakUsed: { breakFromKg: number; ratePerKg: number; charge: number; saved: number } | null;
}

/**
 * Air freight on a weight-break line. The break that applies is the highest whose start is at or below the chargeable weight. With `considerHigherBreak` (off unless asked), when the chargeable
 * weight is below a higher break and that break's rate on that break's minimum weight costs less, that charge is used and said so.
 */
export function airFreight(i: { breaks: readonly WeightBreak[]; chargeableKg: number; minimum?: number | null; considerHigherBreak?: boolean }): AirFreight {
  const b = normaliseBreaks(i.breaks);
  const w = i.chargeableKg;
  if (!(w > 0)) throw new RangeError('The chargeable weight must be above zero.');
  let idx = 0;
  for (let k = 0; k < b.length; k++) if (b[k]!.fromKg <= w) idx = k;
  let use = b[idx]!, chargedKg = w;
  let charge = w * use.ratePerKg;
  const plain = { breakFromKg: use.fromKg, ratePerKg: use.ratePerKg, charge: round(charge, 2) };
  const notes: string[] = [];
  let higherBreakUsed: AirFreight['higherBreakUsed'] = null;
  if (i.considerHigherBreak) {
    let best: WeightBreak | null = null;
    for (const h of b.slice(idx + 1)) if (h.fromKg * h.ratePerKg < (best ? best.fromKg * best.ratePerKg : charge)) best = h;
    if (best) {
      const bc = best.fromKg * best.ratePerKg;
      notes.push(`Charged at the ${best.fromKg} kg break (${best.fromKg} kg at ${best.ratePerKg} per kg = ${round(bc, 2)}) because it costs less than ${round(w, 3)} kg at ${use.ratePerKg} per kg (${round(charge, 2)}).`);
      higherBreakUsed = { breakFromKg: best.fromKg, ratePerKg: best.ratePerKg, charge: round(bc, 2), saved: round(charge - bc, 2) };
      use = best; chargedKg = best.fromKg; charge = bc;
    }
  }
  const min = i.minimum != null && i.minimum > 0 ? i.minimum : null;
  const minimumApplied = min !== null && charge < min;
  if (minimumApplied) { notes.push(`The sheet's minimum charge (${min}) applies.`); charge = min!; }
  return { charge: round(charge, 2), ratePerKg: use.ratePerKg, breakFromKg: use.fromKg, chargedKg: round(chargedKg, 3), minimumApplied, notes, plain, higherBreakUsed };
}

export type RoadBasis = 'per_truck' | 'per_kg' | 'per_pallet' | 'per_cbm';
export interface RoadFreight { charge: number; qty: number; unit: string; minimumApplied: boolean; notes: string[] }

const need = (v: number | null | undefined, what: string): number => { if (v == null || !(v > 0)) throw new RangeError(`The job has no ${what}, which this rate is charged on.`); return v; };

/** FTL: a rate per truck times the trucks. LTL: a rate per kg, pallet or cbm times the quantity, at least the sheet's minimum. A missing quantity is an error the caller reports. */
export function roadFreight(i: { basis: RoadBasis; rate: number; trucks?: number | null; weightKg?: number | null; pallets?: number | null; volumeCbm?: number | null; minimum?: number | null }): RoadFreight {
  const notes: string[] = [];
  let qty: number, unit: string;
  switch (i.basis) {
    case 'per_truck': qty = i.trucks ?? 1; unit = 'truck'; if (i.trucks == null) notes.push('The job has no truck count: priced for 1 truck.'); break;
    case 'per_kg': qty = need(i.weightKg, 'weight'); unit = 'kg'; break;
    case 'per_pallet': qty = need(i.pallets, 'pallet count'); unit = 'pallet'; break;
    case 'per_cbm': qty = need(i.volumeCbm, 'volume'); unit = 'CBM'; break;
  }
  if (!(i.rate > 0)) throw new RangeError('The rate must be above zero.');
  let charge = i.rate * qty;
  const min = i.minimum != null && i.minimum > 0 ? i.minimum : null;
  const minimumApplied = min !== null && charge < min;
  if (minimumApplied) { notes.push(`The sheet's minimum charge (${min}) applies.`); charge = min!; }
  return { charge: round(charge, 2), qty, unit, minimumApplied, notes };
}

export type SurchargeBasis = 'per_kg' | 'per_pallet' | 'per_truck' | 'per_cbm' | 'per_container' | 'per_shipment' | 'per_awb' | 'percent_of_freight';
/** A per-kg surcharge is charged on the CHARGEABLE weight for air and the actual weight otherwise: the caller passes the quantity that applies. Null when the quantity is missing. */
export function surchargeTotal(i: { basis: SurchargeBasis; amount: number; qtyKg?: number | null; pallets?: number | null; trucks?: number | null; volumeCbm?: number | null; containers?: number | null; freight: number }): { total: number; qty: number } | null {
  const pos = (v: number | null | undefined) => (v != null && v > 0 ? v : null);
  switch (i.basis) {
    case 'per_kg': { const q = pos(i.qtyKg); return q ? { total: round2(i.amount * q), qty: q } : null; }
    case 'per_pallet': { const q = pos(i.pallets); return q ? { total: round2(i.amount * q), qty: q } : null; }
    case 'per_truck': { const q = i.trucks == null ? 1 : pos(i.trucks); return q ? { total: round2(i.amount * q), qty: q } : null; }
    case 'per_cbm': { const q = pos(i.volumeCbm); return q ? { total: round2(i.amount * q), qty: q } : null; }
    case 'per_container': { const q = pos(i.containers); return q ? { total: round2(i.amount * q), qty: q } : null; }
    case 'percent_of_freight': return { total: round2((i.freight * i.amount) / 100), qty: 1 };
    default: return { total: round2(i.amount), qty: 1 };
  }
}
