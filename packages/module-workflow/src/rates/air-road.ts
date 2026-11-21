/**
 * Air and road pricing arithmetic over the company's OWN rate sheets (brief section 2.3, item 3). Pure: no database, no clock. Nothing here is a rate: every number comes from a sheet line
 * the caller passes in, and a missing weight, volume or break is reported, never filled in.
 *
 * AIR  weight-break sheet: per lane, a rate per kg for each break (from 0 kg, from 45 kg, from 100 kg ... as the sheet's own columns say), an optional minimum charge. Chargeable weight is
 *      the greater of the actual weight and the volumetric weight (the pieces' length x width x height in cm3 over the divisor, or the job's volume when no pieces are given; the divisor
 *      is a company setting, default 6000 cm3 per kg), then rounded UP to a multiple of the company's rounding step (default 0.5 kg; 0 is off). Per-kg fuel and security surcharges are
 *      charged on the chargeable weight. When the chargeable weight is below a higher break and charging at that break costs less, the cheaper charge is used and said so (a company
 *      setting, on by default). Both settings are the company's: this file assumes no airline's rule.
 * ROAD FTL  one rate per truck for a truck type on a lane, times the number of trucks.
 *      LTL  a rate per kg, per pallet or per CBM, with an optional minimum charge.
 *      GCC cross-border charges are surcharge lines on the sheet (basis per truck, per kg, per pallet or flat), applied when the lane crosses a border.
 */
export const DEFAULT_VOLUMETRIC_DIVISOR = 6000;

export interface Piece { qty: number; length_cm: number; width_cm: number; height_cm: number; weight_kg?: number | null }

/** Pieces as stored (jsonb): only well-formed ones (a whole quantity and three dimensions above zero) are kept; anything else is dropped, never repaired. */
export function parsePieces(v: unknown): Piece[] {
  if (!Array.isArray(v)) return [];
  const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : typeof x === 'string' && x.trim() !== '' && Number.isFinite(Number(x)) ? Number(x) : NaN);
  const out: Piece[] = [];
  for (const raw of v) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const qty = num(r.qty), l = num(r.length_cm), w = num(r.width_cm), h = num(r.height_cm), kg = num(r.weight_kg);
    if (!(Number.isInteger(qty) && qty > 0 && qty <= 100000 && l > 0 && w > 0 && h > 0)) continue;
    out.push({ qty, length_cm: l, width_cm: w, height_cm: h, weight_kg: kg > 0 ? kg : null });
  }
  return out;
}
export const piecesVolumeCm3 = (pieces: readonly Piece[]): number => pieces.reduce((n, p) => n + p.qty * p.length_cm * p.width_cm * p.height_cm, 0);
export const piecesCount = (pieces: readonly Piece[]): number => pieces.reduce((n, p) => n + p.qty, 0);
/** The pieces' own weights added up, only when EVERY piece states one (a partial total would understate the cargo). */
export const piecesWeightKg = (pieces: readonly Piece[]): number | null => (pieces.length && pieces.every((p) => p.weight_kg != null && p.weight_kg > 0) ? round(pieces.reduce((n, p) => n + p.qty * p.weight_kg!, 0), 3) : null);

export interface Chargeable {
  actualKg: number; volumetricKg: number | null; chargeableKg: number; basis: 'actual' | 'volumetric'; divisor: number;
  /** The weight that governed, before the company's rounding. */
  governingKg: number; roundUpTo: number | null; roundedUp: boolean;
  /** Where the volume came from: the pieces' dimensions, or the job's volume. */
  volumeSource: 'pieces' | 'volume' | null; volumeCm3: number | null;
  /** Where the actual weight came from: the job's weight, or the pieces' own weights. */
  weightSource: 'job' | 'pieces' | null; pieceCount: number;
}

/** Volumetric weight of a volume in CBM: 1 CBM is 1,000,000 cm3. */
export const volumetricKg = (volumeCbm: number, divisor: number = DEFAULT_VOLUMETRIC_DIVISOR): number => (volumeCbm * 1_000_000) / divisor;

export function chargeableWeight(i: { actualKg: number | null; volumeCbm: number | null; pieces?: readonly Piece[] | null; divisor?: number; roundUpTo?: number | null }): Chargeable | null {
  const divisor = i.divisor ?? DEFAULT_VOLUMETRIC_DIVISOR;
  if (!(divisor > 0)) throw new RangeError('The volumetric divisor must be above zero.');
  const pieces = i.pieces ?? [];
  const fromPieces = pieces.length > 0;
  const jobKg = i.actualKg != null && i.actualKg > 0 ? i.actualKg : null;
  const pieceKg = fromPieces ? piecesWeightKg(pieces) : null;
  const actual = jobKg ?? pieceKg;
  const volumeCm3 = fromPieces ? piecesVolumeCm3(pieces) : i.volumeCbm != null && i.volumeCbm > 0 ? i.volumeCbm * 1_000_000 : null;
  const vol = volumeCm3 != null && volumeCm3 > 0 ? volumeCm3 / divisor : null;
  if (actual === null && vol === null) return null;
  const useVol = vol !== null && (actual === null || vol > actual);
  const governing = useVol ? vol! : actual!;
  const step = i.roundUpTo && i.roundUpTo > 0 ? i.roundUpTo : null;
  const kg = step ? Math.ceil(round(governing, 6) / step - 1e-9) * step : governing;
  return {
    actualKg: actual ?? 0, volumetricKg: vol === null ? null : round(vol, 3), chargeableKg: round(kg, 3), basis: useVol ? 'volumetric' : 'actual', divisor,
    governingKg: round(governing, 3), roundUpTo: step, roundedUp: step !== null && round(kg, 3) > round(governing, 3),
    volumeSource: volumeCm3 != null && volumeCm3 > 0 ? (fromPieces ? 'pieces' : 'volume') : null, volumeCm3: volumeCm3 != null && volumeCm3 > 0 ? round(volumeCm3, 3) : null,
    weightSource: jobKg !== null ? 'job' : pieceKg !== null ? 'pieces' : null, pieceCount: piecesCount(pieces),
  };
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
  /** The break the chargeable weight falls in, and what it would cost there (before any comparison with a higher break). */
  plain: { breakFromKg: number; ratePerKg: number; charge: number };
  /** Set when a higher break was cheaper and was used. */
  higherBreakUsed: { breakFromKg: number; ratePerKg: number; charge: number; saved: number } | null;
}

/**
 * Air freight on a weight-break line. The break that applies is the highest whose start is at or below the chargeable weight. With `considerHigherBreak`, when the chargeable weight is below a higher
 * break and that break's rate on that break's minimum weight costs less, the cheapest such charge is used and said so (the quote shows both figures).
 */
export function airFreight(i: { breaks: readonly WeightBreak[]; chargeableKg: number; minimum?: number | null; considerHigherBreak?: boolean; /** @deprecated the old name */ considerNextBreak?: boolean }): AirFreight {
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
  if (i.considerHigherBreak ?? i.considerNextBreak) {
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
