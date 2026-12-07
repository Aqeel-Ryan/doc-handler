import { revenueTons } from '@spot/sourcing/quote';
import { round2 } from '../margin/price.ts';

// The destination tariff arithmetic. PURE: no database. A line is multiplied by what the RFQ itself holds; a basis whose quantity the RFQ does not give is NOT guessed (the line is left unpriced and said).

export const TARIFF_MODES = ['FCL', 'LCL', 'AIR', 'FTL', 'LTL'] as const;
export const TARIFF_BASES = ['per_container', 'per_cbm', 'per_kg', 'per_truck', 'per_pallet', 'per_shipment', 'per_bl', 'per_awb'] as const;
export const TARIFF_EQUIPMENT = ['20GP', '40GP', '40HC'] as const;
export type TariffBasis = (typeof TARIFF_BASES)[number];

export interface TariffLine {
  id: string; locode: string; mode: string; equipmentKey: string | null; label: string; amount: number; currency: string; basis: TariffBasis;
  validFrom: string; validTo: string | null; note: string | null; createdBy: string; active: boolean;
}
/** What the RFQ holds: the lane's mode and equipment, and the cargo totals. */
export interface TariffCargo { mode: string; equipment: Record<string, unknown>; volumeCbm?: number | null; weightKg?: number | null }
export interface PricedTariffLine { id: string; label: string; basis: TariffBasis; amount: number; currency: string; quantity: number; total: number; /** Set when the W/M minimum of 1 cbm took over: the cargo's own W/M figure (round 3.0: said, never hidden). */ minimum_wm?: number }
export interface UnpricedTariffLine { id: string; label: string; basis: TariffBasis; why: string }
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

/** The quantity a basis multiplies by for this cargo; null when the RFQ does not give what the basis needs. */
export function quantityFor(basis: TariffBasis, c: TariffCargo): { qty: number | null; why: string } {
  const eq = Object.fromEntries(Object.entries(c.equipment ?? {}).map(([k, v]) => [k.replace(/[A-Z]/g, (x) => `_${x.toLowerCase()}`), v]));
  switch (basis) {
    case 'per_shipment': case 'per_bl': case 'per_awb': return { qty: 1, why: '' };
    case 'per_container': return c.mode === 'FCL' && positive(eq.count) != null ? { qty: positive(eq.count), why: '' } : { qty: null, why: 'the RFQ does not say how many containers' };
    case 'per_cbm': {
      const cbm = positive(c.volumeCbm) ?? positive(eq.cbm), kg = positive(c.weightKg) ?? positive(eq.kg);
      return cbm == null && kg == null ? { qty: null, why: 'the RFQ has neither a volume nor a weight' } : { qty: revenueTons({ volume_cbm: cbm, weight_kg: kg }), why: '' };
    }
    case 'per_kg': {
      const kg = positive(eq.chargeable_kg) ?? positive(c.weightKg) ?? positive(eq.kg);
      return kg == null ? { qty: null, why: 'the RFQ has no weight' } : { qty: kg, why: '' };
    }
    case 'per_truck': return positive(eq.trucks) != null ? { qty: positive(eq.trucks), why: '' } : { qty: null, why: 'the RFQ does not say how many trucks' };
    case 'per_pallet': return positive(eq.pallets) != null ? { qty: positive(eq.pallets), why: '' } : { qty: null, why: 'the RFQ does not say how many pallets' };
  }
}

/** The cargo's own W/M figure (the greater of cbm and tonnes) BEFORE the minimum of 1; null when neither is stated. */
function wmOf(_b: TariffBasis, c: TariffCargo): number | null {
  const eq = Object.fromEntries(Object.entries(c.equipment ?? {}).map(([k, v]) => [k.replace(/[A-Z]/g, (x) => `_${x.toLowerCase()}`), v]));
  const cbm = positive(c.volumeCbm) ?? positive(eq.cbm), kg = positive(c.weightKg) ?? positive(eq.kg);
  return cbm == null && kg == null ? null : Math.max(cbm ?? 0, (kg ?? 0) / 1000);
}

/** Multiplies each line by its basis for this cargo (LCL per cbm: the greater of cbm and tonnes, never under 1). Totals per currency, rounded to 2 places. */
export function priceTariffLines(lines: TariffLine[], cargo: TariffCargo): TariffPricing {
  const priced: PricedTariffLine[] = [], unpriced: UnpricedTariffLine[] = [];
  for (const l of lines) {
    const q = quantityFor(l.basis, cargo);
    if (q.qty == null) { unpriced.push({ id: l.id, label: l.label, basis: l.basis, why: q.why }); continue; }
    const wm = l.basis === 'per_cbm' ? wmOf(l.basis, cargo) : null;
    priced.push({ id: l.id, label: l.label, basis: l.basis, amount: l.amount, currency: l.currency, quantity: q.qty, total: round2(l.amount * q.qty), ...(wm != null && wm < 1 ? { minimum_wm: round2(wm) } : {}) });
  }
  const m = new Map<string, number>();
  for (const p of priced) m.set(p.currency, round2((m.get(p.currency) ?? 0) + p.total));
  return { priced, unpriced, totals: [...m].map(([currency, total]) => ({ currency, total })) };
}
