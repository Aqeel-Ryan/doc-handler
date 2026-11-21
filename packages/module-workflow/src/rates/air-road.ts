/**
 * Air and road pricing arithmetic over the company's OWN rate sheets (brief section 2.3, item 3). Pure: no database, no clock. Nothing here is a rate: every number comes from a sheet line
 * the caller passes in, and a missing weight, volume or break is reported, never filled in.
 *
 * AIR  weight-break sheet: per lane, a rate per kg for each break (from 0 kg, from 45 kg, from 100 kg ... as the sheet's own columns say), an optional minimum charge. Chargeable weight is
 *      the greater of the actual weight and the volumetric weight (volume in cm3 over the divisor; the divisor is a company setting, default 6000 cm3 per kg). Per-kg fuel and security
 *      surcharges are charged on the chargeable weight. The airline's rounding of chargeable weight is not assumed: `roundUpTo` is off unless the company sets it.
 * ROAD FTL  one rate per truck for a truck type on a lane, times the number of trucks.
 *      LTL  a rate per kg, per pallet or per CBM, with an optional minimum charge.
 *      GCC cross-border charges are surcharge lines on the sheet (basis per truck, per kg, per pallet or flat), applied when the lane crosses a border.
 */
export const DEFAULT_VOLUMETRIC_DIVISOR = 6000;

export interface Chargeable { actualKg: number; volumetricKg: number | null; chargeableKg: number; basis: 'actual' | 'volumetric'; divisor: number }

/** Volumetric weight of a volume in CBM: 1 CBM is 1,000,000 cm3. */
export const volumetricKg = (volumeCbm: number, divisor: number = DEFAULT_VOLUMETRIC_DIVISOR): number => (volumeCbm * 1_000_000) / divisor;

export function chargeableWeight(i: { actualKg: number | null; volumeCbm: number | null; divisor?: number; roundUpTo?: number | null }): Chargeable | null {
  const divisor = i.divisor ?? DEFAULT_VOLUMETRIC_DIVISOR;
  if (!(divisor > 0)) throw new RangeError('The volumetric divisor must be above zero.');
  const actual = i.actualKg != null && i.actualKg > 0 ? i.actualKg : null;
  const vol = i.volumeCbm != null && i.volumeCbm > 0 ? volumetricKg(i.volumeCbm, divisor) : null;
  if (actual === null && vol === null) return null;
  const useVol = vol !== null && (actual === null || vol > actual);
  let kg = useVol ? vol! : actual!;
  if (i.roundUpTo && i.roundUpTo > 0) kg = Math.ceil(kg / i.roundUpTo - 1e-9) * i.roundUpTo;
  return { actualKg: actual ?? 0, volumetricKg: vol, chargeableKg: round(kg, 3), basis: useVol ? 'volumetric' : 'actual', divisor };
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

export interface AirFreight { charge: number; ratePerKg: number; breakFromKg: number; chargedKg: number; minimumApplied: boolean; notes: string[] }

/**
 * Air freight on a weight-break line. The break that applies is the highest whose start is at or below the chargeable weight. With `considerNextBreak` (off unless a company asks), when the
 * chargeable weight is below the next break and that break's rate on the next break's minimum weight costs less, the cheaper charge is used and said so.
 */
export function airFreight(i: { breaks: readonly WeightBreak[]; chargeableKg: number; minimum?: number | null; considerNextBreak?: boolean }): AirFreight {
  const b = normaliseBreaks(i.breaks);
  const w = i.chargeableKg;
  if (!(w > 0)) throw new RangeError('The chargeable weight must be above zero.');
  let idx = 0;
  for (let k = 0; k < b.length; k++) if (b[k]!.fromKg <= w) idx = k;
  let use = b[idx]!, chargedKg = w;
  let charge = w * use.ratePerKg;
  const notes: string[] = [];
  const next = b[idx + 1];
  if (i.considerNextBreak && next && next.fromKg * next.ratePerKg < charge) {
    notes.push(`Charged at the ${next.fromKg} kg break (${next.fromKg} kg at ${next.ratePerKg} per kg) because it costs less than ${round(w, 3)} kg at ${use.ratePerKg} per kg.`);
    use = next; chargedKg = next.fromKg; charge = next.fromKg * next.ratePerKg;
  }
  const min = i.minimum != null && i.minimum > 0 ? i.minimum : null;
  const minimumApplied = min !== null && charge < min;
  if (minimumApplied) { notes.push(`The sheet's minimum charge (${min}) applies.`); charge = min!; }
  return { charge: round(charge, 2), ratePerKg: use.ratePerKg, breakFromKg: use.fromKg, chargedKg: round(chargedKg, 3), minimumApplied, notes };
}

export type RoadBasis = 'per_truck' | 'per_kg' | 'per_pallet' | 'per_cbm';
export interface RoadFreight { charge: number; qty: number; unit: string; minimumApplied: boolean; notes: string[] }

/** FTL: a rate per truck times the trucks. LTL: a rate per kg, pallet or CBM times the quantity, at least the sheet's minimum. A missing quantity is an error the caller reports. */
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

export type SurchargeBasis = 'per_kg' | 'per_pallet' | 'per_truck' | 'per_cbm' | 'per_shipment' | 'flat' | 'percent_of_freight';
/** A per-kg surcharge is charged on the CHARGEABLE weight for air and the actual weight for road; the caller passes the quantity that applies. */
export function surchargeTotal(i: { basis: SurchargeBasis; amount: number; qtyKg?: number | null; pallets?: number | null; trucks?: number | null; volumeCbm?: number | null; freight: number }): { total: number; qty: number } | null {
  switch (i.basis) {
    case 'per_kg': return i.qtyKg != null && i.qtyKg > 0 ? { total: round(i.amount * i.qtyKg, 2), qty: i.qtyKg } : null;
    case 'per_pallet': return i.pallets != null && i.pallets > 0 ? { total: round(i.amount * i.pallets, 2), qty: i.pallets } : null;
    case 'per_truck': return { total: round(i.amount * (i.trucks ?? 1), 2), qty: i.trucks ?? 1 };
    case 'per_cbm': return i.volumeCbm != null && i.volumeCbm > 0 ? { total: round(i.amount * i.volumeCbm, 2), qty: i.volumeCbm } : null;
    case 'percent_of_freight': return { total: round((i.freight * i.amount) / 100, 2), qty: 1 };
    default: return { total: round(i.amount, 2), qty: 1 };
  }
}

const need = (v: number | null | undefined, what: string): number => { if (v == null || !(v > 0)) throw new RangeError(`The job has no ${what}, which this rate is charged on.`); return v; };
const round = (n: number, dp: number) => { const f = 10 ** dp; return Math.round((n + Number.EPSILON) * f) / f; };
