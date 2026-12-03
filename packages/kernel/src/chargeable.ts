import type { Tx } from '@spot/db';

/** The usual volumetric divisor for air freight: cm3 per kg. The company can change it in Settings; this is only the value a company starts with. */
export const DEFAULT_VOLUMETRIC_DIVISOR = 6000;

const round = (n: number, dp: number): number => { const f = 10 ** dp; return Math.round((n + Number.EPSILON) * f) / f; };

export interface Chargeable { actualKg: number; volumetricKg: number | null; chargeableKg: number; basis: 'actual' | 'volumetric'; /** The divisor used (cm3 per kg). */ divisor: number }

/**
 * THE chargeable weight: the greater of the actual weight and the volume (cbm) x 1,000,000 / divisor (cm3 per kg), rounded the way the trade quotes it. The one function in the product:
 * the quote readers, the rate-sheet quotes and the screens all come here. Null when the cargo gives neither a weight nor a volume. A divisor that is not above zero throws.
 */
export function chargeableWeight(i: { actualKg: number | null; volumeCbm: number | null; divisor: number }): Chargeable | null {
  if (!(typeof i.divisor === 'number' && i.divisor > 0 && Number.isFinite(i.divisor))) throw new RangeError('The volumetric divisor must be above zero.');
  const factor = 1_000_000 / i.divisor;
  const actual = i.actualKg != null && i.actualKg > 0 ? i.actualKg : null;
  const vol = i.volumeCbm != null && i.volumeCbm > 0 ? i.volumeCbm * factor : null;
  if (actual === null && vol === null) return null;
  const useVol = vol !== null && (actual === null || vol > actual);
  return { actualKg: actual ?? 0, volumetricKg: vol === null ? null : round(vol, 3), chargeableKg: round(useVol ? vol! : actual!, 3), basis: useVol ? 'volumetric' : 'actual', divisor: i.divisor };
}

/** The company's volumetric divisor (cm3 per kg) from its setting. Run inside a tenant transaction. */
export async function volumetricDivisor(tx: Tx): Promise<number> {
  const r = await tx.query(`SELECT volumetric_divisor FROM company_setting LIMIT 1`);
  const n = Number(r.rows[0]?.volumetric_divisor);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_VOLUMETRIC_DIVISOR;
}
