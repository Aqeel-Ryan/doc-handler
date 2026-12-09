import { revenueTons, type MissingQuantity } from '@spot/sourcing/quote';
import { isWm } from '@spot/kernel';
import { round2 } from '../margin/price.ts';

// The destination tariff arithmetic. PURE: no database. A line is multiplied by what the RFQ itself holds; a basis whose quantity the RFQ does not give is NOT guessed (the line is left unpriced and said).

export const TARIFF_MODES = ['FCL', 'LCL', 'AIR', 'FTL', 'LTL'] as const;
export const TARIFF_BASES = ['per_container', 'per_cbm', 'per_kg', 'per_truck', 'per_pallet', 'per_shipment', 'per_bl', 'per_awb'] as const;
export const TARIFF_EQUIPMENT = ['20GP', '40GP', '40HC', '20RF', '40RF', '20OT', '40OT', '20FR', '40FR'] as const;
export type TariffBasis = (typeof TARIFF_BASES)[number];

export interface TariffLine {
  id: string; locode: string; mode: string; equipmentKey: string | null; label: string; amount: number; currency: string; basis: TariffBasis;
  validFrom: string; validTo: string | null; note: string | null; createdBy: string; active: boolean;
}
/** What the RFQ holds: the lane's mode and equipment, and the cargo totals. */
export interface TariffCargo { mode: string; equipment: Record<string, unknown>; volumeCbm?: number | null; weightKg?: number | null }
export interface PricedTariffLine { id: string; label: string; basis: TariffBasis; amount: number; currency: string; quantity: number; total: number; /** Set when the W/M minimum of 1 cbm took over: the cargo's own W/M figure (round 3.0: said, never hidden). */ minimum_wm?: number }
/** `what`: the quantity the RFQ does not state, as the code word of the charge notes (worded in either language by the quoting reasons). */
export interface UnpricedTariffLine { id: string; label: string; basis: TariffBasis; why: string; what: MissingQuantity }
export interface TariffPricing { priced: PricedTariffLine[]; unpriced: UnpricedTariffLine[]; totals: Array<{ currency: string; total: number }> }

const positive = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null;
};

/** The size key of an RFQ's container type: "40 HC", "40hq" and "40'HC" are 40HC. Null when the RFQ names none (or not for FCL). */
export function equipmentKeyOf(mode: string, equipment: Record<string, unknown> | null | undefined): string | null {
  if (mode !== 'FCL') return null;
  const e = equipment ?? {};
  const t = e.container_type ?? e.containerType;
  if (typeof t !== 'string') return null;
  const k = t.toUpperCase().replace(/[\s'’]/g, '').replace('HQ', 'HC');
  return k || null;
}

/** The words of a missing quantity in the tariff's own (English) sentence. */
const WHY: Record<MissingQuantity, string> = {
  container_count: 'the RFQ does not say how many containers', truck_count: 'the RFQ does not say how many trucks', pallet_count: 'the RFQ does not say how many pallets',
  weight: 'the RFQ has no weight', volume: 'the RFQ has no volume', volume_and_weight: 'the RFQ has neither a volume nor a weight', volume_or_weight: 'the RFQ has neither a volume nor a weight',
};
const cargoFigures = (c: TariffCargo) => {
  const eq = Object.fromEntries(Object.entries(c.equipment ?? {}).map(([k, v]) => [k.replace(/[A-Z]/g, (x) => `_${x.toLowerCase()}`), v]));
  return { eq, cbm: positive(c.volumeCbm) ?? positive(eq.cbm), kg: positive(c.weightKg) ?? positive(eq.kg) };
};

/**
 * The quantity a basis multiplies by for this cargo; null when the RFQ does not give what the basis needs (`what` names it). Owner's ruling (2026-12-08), the same in the charge reader, `totalFor`
 * and the rate sheets (the ONE rule, @spot/kernel isWm): on LCL a per-cbm line is W/M and needs BOTH the volume and the weight (never one of them with the other taken as 0); on other modes a per-cbm line needs the volume and is
 * charged on it; a per-kg line needs the weight.
 */
export function quantityFor(basis: TariffBasis, c: TariffCargo): { qty: number | null; why: string; what?: MissingQuantity } {
  const { eq, cbm, kg } = cargoFigures(c);
  const miss = (what: MissingQuantity) => ({ qty: null, why: WHY[what], what });
  switch (basis) {
    case 'per_shipment': case 'per_bl': case 'per_awb': return { qty: 1, why: '' };
    case 'per_container': return c.mode === 'FCL' && positive(eq.count) != null ? { qty: positive(eq.count), why: '' } : miss('container_count');
    case 'per_cbm':
      if (isWm(c.mode)) return cbm == null || kg == null ? miss(cbm == null && kg == null ? 'volume_and_weight' : cbm == null ? 'volume' : 'weight') : { qty: revenueTons({ volume_cbm: cbm, weight_kg: kg }), why: '' };
      return cbm == null ? miss('volume') : { qty: cbm, why: '' };
    case 'per_kg': {
      const w = positive(eq.chargeable_kg) ?? kg;
      return w == null ? miss('weight') : { qty: w, why: '' };
    }
    case 'per_truck': return positive(eq.trucks) != null ? { qty: positive(eq.trucks), why: '' } : miss('truck_count');
    case 'per_pallet': return positive(eq.pallets) != null ? { qty: positive(eq.pallets), why: '' } : miss('pallet_count');
  }
}

/** The cargo's own W/M figure (the greater of cbm and tonnes) BEFORE the minimum of 1: an LCL per-cbm line with both figures stated; null otherwise. */
function wmOf(b: TariffBasis, c: TariffCargo): number | null {
  if (b !== 'per_cbm' || !isWm(c.mode)) return null;
  const { cbm, kg } = cargoFigures(c);
  return cbm == null || kg == null ? null : Math.max(cbm, kg / 1000);
}

/** Multiplies each line by its basis for this cargo (LCL per cbm: W/M, the greater of cbm and tonnes, never under 1; other modes per cbm: the volume). Totals per currency, rounded to 2 places. */
export function priceTariffLines(lines: TariffLine[], cargo: TariffCargo): TariffPricing {
  const priced: PricedTariffLine[] = [], unpriced: UnpricedTariffLine[] = [];
  for (const l of lines) {
    const q = quantityFor(l.basis, cargo);
    if (q.qty == null) { unpriced.push({ id: l.id, label: l.label, basis: l.basis, why: q.why, what: q.what! }); continue; }
    const wm = wmOf(l.basis, cargo);
    priced.push({ id: l.id, label: l.label, basis: l.basis, amount: l.amount, currency: l.currency, quantity: q.qty, total: round2(l.amount * q.qty), ...(wm != null && wm < 1 ? { minimum_wm: round2(wm) } : {}) });
  }
  const m = new Map<string, number>();
  for (const p of priced) m.set(p.currency, round2((m.get(p.currency) ?? 0) + p.total));
  return { priced, unpriced, totals: [...m].map(([currency, total]) => ({ currency, total })) };
}
