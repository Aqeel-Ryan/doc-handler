import { DEFAULT_VOLUMETRIC_DIVISOR, isWm } from '@spot/kernel';
import { airFreight, chargeableWeight, revenueTons, round, round2, type Chargeable } from './arith.ts';
import type { LineBasis, Section, SheetCargo, SheetLine, SheetMode, SheetSurcharge, SurchargeKind } from './types.ts';

/**
 * One quote worked out from a sheet. PURE. Every number is a sheet line multiplied by what the RFQ itself holds; a quantity the RFQ does not give is NOT guessed (the quote is not made and the
 * reason is said), a truck count the RFQ does not give is no exception (round 2.0 of batch 2: the old "no truck count means one truck" rule is gone; the line is not priced and the note says to ask the customer or enter it). The result is a list of STEPS: each names the sheet line
 * (its row number in the upload) it came from, the quantity, and what it came to, so a person can check every figure against the file.
 */
export interface PriceStep {
  /** 'rate' the line itself; 'minimum' the sheet's minimum charge taking over; 'extra' a rate line of the origin or destination part of the lane. */
  kind: 'rate' | 'minimum' | 'extra' | SurchargeKind;
  section: Section; lineNo: number; label: string; basis: LineBasis | 'percent_of_freight'; unit: string; qty: number; amount: number; total: number; currency: string;
  /** The break the chargeable weight fell in (air). */
  breakFromKg?: number;
  /** Said in words by the screen from the code: minimum (the sheet's minimum charge took over); lcl_minimum (round 3.0: a per-cbm W/M quantity under 1 is charged as 1 cbm, and said). */
  noteCode?: 'minimum' | 'lcl_minimum';
  noteParams?: Record<string, string | number>;
}
export type PriceResult =
  | { ok: true; unit: 'per_container' | 'per_cbm' | 'per_kg' | 'per_truck' | 'per_pallet' | 'lump_sum'; unitAmount: number; currency: string; freight: number; steps: PriceStep[]; chargeable: Chargeable | null; revenueTons: number | null; notes: string[] }
  | { ok: false; why: string; code: string; params?: Record<string, string> };

const pos = (v: unknown): number | null => { const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v; return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null; };
const UNIT_OF: Record<LineBasis, string> = { per_container: 'container', per_cbm: 'cbm', per_kg: 'kg', per_truck: 'truck', per_pallet: 'pallet', per_shipment: 'shipment', per_awb: 'awb' };
export const normEquipment = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const k = v.toUpperCase().replace(/[\s'’"._-]+/g, '').replace(/HQ$/, 'HC');
  return k || null;
};

/** Said when a per-truck line meets an RFQ with no truck count (also the API's message). */
export const NO_TRUCKS_WHY = 'The RFQ has no truck count: ask the customer or enter it.';

interface Quantity { qty: number; unit: string }
type Q = { ok: true; q: Quantity; chargeable: Chargeable | null; tons: number | null } | { ok: false; why: string; code: string; params?: Record<string, string> };

/** What a basis multiplies by for this cargo and mode. A per-kg basis is the CHARGEABLE weight for air and the actual weight otherwise. */
export function quantityOf(basis: LineBasis | 'percent_of_freight', mode: SheetMode, c: SheetCargo, freight = 0): Q {
  const e = c.equipment ?? {};
  const miss = (what: string, code: string): Q => ({ ok: false, why: `The RFQ has no ${what}, which this rate is charged on.`, code, params: { what } });
  switch (basis) {
    case 'per_shipment': case 'per_awb': return { ok: true, q: { qty: 1, unit: UNIT_OF[basis] }, chargeable: null, tons: null };
    case 'percent_of_freight': return { ok: true, q: { qty: freight, unit: 'percent' }, chargeable: null, tons: null };
    case 'per_container': { const n = mode === 'FCL' ? pos(e.count) : null; return n == null ? miss('container count', 'no_containers') : { ok: true, q: { qty: n, unit: 'container' }, chargeable: null, tons: null }; }
    case 'per_cbm': {
      const cbm = pos(c.volumeCbm) ?? pos(e.cbm), kg = pos(c.weightKg) ?? pos(e.kg);
      if (isWm(mode)) {   // the ONE W/M rule (@spot/kernel isWm), shared with the charge reader, the tariff and totalFor
        // W/M: the greater of the volume in cbm and the weight in tonnes, never under 1. Needs BOTH (owner, 2026-12-08: the same in the charge reader, the tariff and totalFor); each missing one is named
        if (cbm == null || kg == null) return (cbm == null && kg == null ? miss('volume and weight', 'no_volume_weight') : cbm == null ? miss('volume', 'no_volume') : miss('weight', 'no_weight'));
        const t = revenueTons(cbm, kg);
        return { ok: true, q: { qty: t, unit: 'cbm' }, chargeable: null, tons: t };
      }
      return cbm == null ? miss('volume', 'no_volume') : { ok: true, q: { qty: cbm, unit: 'cbm' }, chargeable: null, tons: null };
    }
    case 'per_kg': {
      if (mode === 'AIR') {
        const ch = chargeableWeight({ actualKg: pos(c.weightKg) ?? pos(e.kg), volumeCbm: pos(c.volumeCbm) ?? pos(e.cbm), divisor: c.volumetricDivisor ?? DEFAULT_VOLUMETRIC_DIVISOR }) ?? (pos(e.chargeable_kg) ? { actualKg: pos(e.chargeable_kg)!, volumetricKg: null, chargeableKg: pos(e.chargeable_kg)!, basis: 'actual' as const, divisor: c.volumetricDivisor ?? DEFAULT_VOLUMETRIC_DIVISOR } : null);
        return ch == null ? miss('weight or volume', 'no_weight') : { ok: true, q: { qty: ch.chargeableKg, unit: 'kg' }, chargeable: ch, tons: null };
      }
      const kg = pos(c.weightKg) ?? pos(e.kg);
      return kg == null ? miss('weight', 'no_weight') : { ok: true, q: { qty: kg, unit: 'kg' }, chargeable: null, tons: null };
    }
    case 'per_truck': {
      const n = pos(e.trucks);
      if (n != null) return { ok: true, q: { qty: n, unit: 'truck' }, chargeable: null, tons: null };
      // no truck count is NOT one truck: the line is not priced and a person is told what to do (the needs-a-person path of every missing quantity)
      return { ok: false, why: NO_TRUCKS_WHY, code: 'no_trucks', params: { what: 'truck count' } };
    }
    case 'per_pallet': { const n = pos(e.pallets); return n == null ? miss('pallet count', 'no_pallets') : { ok: true, q: { qty: n, unit: 'pallet' }, chargeable: null, tons: null }; }
  }
}

const unitOfQuote = (b: LineBasis): 'per_container' | 'per_cbm' | 'per_kg' | 'per_truck' | 'per_pallet' | 'lump_sum' => (b === 'per_shipment' || b === 'per_awb' ? 'lump_sum' : b);

/** The surcharges of the sheet that apply to this line and lane. A border line applies only to road lanes that cross from one state to another (and, when it names states, those states). */
export function applicableSurcharges(all: readonly SheetSurcharge[], x: { mode: SheetMode; lineIds: ReadonlySet<string>; originLocode: string; destLocode: string; equipmentKey: string | null; originCountry: string; destCountry: string }): SheetSurcharge[] {
  return all.filter((s) => {
    if (s.appliesTo === 'line' && !(s.lineId && x.lineIds.has(s.lineId))) return false;
    if (s.originLocode && s.originLocode !== x.originLocode) return false;
    if (s.destLocode && s.destLocode !== x.destLocode) return false;
    if (s.equipmentKey && s.equipmentKey !== x.equipmentKey) return false;
    if (s.kind === 'border') {
      if (x.mode !== 'FTL' && x.mode !== 'LTL') return false;
      if (x.originCountry === x.destCountry) return false;
      if (s.fromCountry && s.fromCountry !== x.originCountry) return false;
      if (s.toCountry && s.toCountry !== x.destCountry) return false;
    }
    return true;
  });
}

export interface PriceInput {
  mode: SheetMode; currency: string;
  /** The freight-section line that applies. For air: the break row the chargeable weight falls in. */
  line: SheetLine;
  /** Air: the lane's weight-break rows (the chosen one included). Other modes: just the line. */
  group: readonly SheetLine[];
  /** Rate lines of the origin or destination part of the same lane. */
  extras: readonly SheetLine[];
  /** The surcharges that apply (see applicableSurcharges). */
  surcharges: readonly SheetSurcharge[];
  cargo: SheetCargo;
}

/** Picks the weight-break row of a lane for a chargeable weight: the highest whose start is at or below it (a row with no start begins at 0). */
export function breakRow(rows: readonly SheetLine[], kg: number): SheetLine | null {
  let pick: SheetLine | null = null;
  for (const r of [...rows].sort((a, b) => (a.breakFrom ?? 0) - (b.breakFrom ?? 0))) if ((r.breakFrom ?? 0) <= kg) pick = r;
  return pick;
}

/** The cargo's own W/M figure (the greater of cbm and tonnes) BEFORE the minimum of 1 cbm; null when it is not an LCL per-cbm quantity or the RFQ states neither figure. */
function lclRawWm(basis: LineBasis | 'percent_of_freight', mode: SheetMode, c: SheetCargo): number | null {
  if (basis !== 'per_cbm' || mode !== 'LCL') return null;
  const e = c.equipment ?? {};
  const cbm = pos(c.volumeCbm) ?? pos(e.cbm), kg = pos(c.weightKg) ?? pos(e.kg);
  return cbm == null || kg == null ? null : Math.max(cbm, kg / 1000);
}
/** The coded note of a step whose quantity is the W/M minimum (said by the comparison and the breakdown), or nothing. */
const lclNote = (basis: LineBasis | 'percent_of_freight', mode: SheetMode, c: SheetCargo): Pick<PriceStep, 'noteCode' | 'noteParams'> => {
  const wm = lclRawWm(basis, mode, c);
  return wm != null && wm < 1 ? { noteCode: 'lcl_minimum', noteParams: { wm: round2(wm) } } : {};
};

export function priceFromSheet(i: PriceInput): PriceResult {
  const steps: PriceStep[] = [];
  const notes: string[] = [];
  let line = i.line;
  let chargeable: Chargeable | null = null, tons: number | null = null;
  let freightBase: number, unitAmount: number, unit: ReturnType<typeof unitOfQuote>;
  const fail = (r: Extract<Q, { ok: false }>): PriceResult => ({ ok: false, why: `${line.label || `line ${line.lineNo}`} (line ${line.lineNo}): ${r.why}`, code: r.code, params: { line: String(line.lineNo), ...(r.params ?? {}) } });

  if (i.mode === 'AIR') {
    const q = quantityOf('per_kg', 'AIR', i.cargo);
    if (!q.ok) return fail(q);
    chargeable = q.chargeable;
    const w = q.q.qty;
    const rows = i.group.filter((g) => g.basis === 'per_kg');
    const row = breakRow(rows, w);
    if (!row) return { ok: false, why: `No weight break of the sheet starts at or below ${round(w, 3)} kg (line ${line.lineNo}).`, code: 'no_break', params: { line: String(line.lineNo), kg: String(round(w, 3)) } };
    line = row;
    const min = row.minCharge ?? rows.find((r) => r.minCharge != null && (r.breakFrom ?? 0) === Math.min(...rows.map((x) => x.breakFrom ?? 0)))?.minCharge ?? rows.find((r) => r.minCharge != null)?.minCharge ?? null;
    const af = airFreight({ breaks: [{ fromKg: row.breakFrom ?? 0, ratePerKg: row.amount }], chargeableKg: w, minimum: min });
    const gross = round2(w * row.amount);
    steps.push({ kind: 'rate', section: 'freight', lineNo: row.lineNo, label: row.label, basis: 'per_kg', unit: 'kg', qty: w, amount: row.amount, total: gross, currency: i.currency, breakFromKg: row.breakFrom ?? 0 });
    if (af.minimumApplied) steps.push({ kind: 'minimum', section: 'freight', lineNo: row.lineNo, label: row.label, basis: 'per_kg', unit: 'kg', qty: 1, amount: min!, total: af.charge, currency: i.currency, noteCode: 'minimum', noteParams: { minimum: min! } });
    freightBase = af.charge; unitAmount = row.amount; unit = 'per_kg';
  } else {
    const q = quantityOf(line.basis, i.mode, i.cargo);
    if (!q.ok) return fail(q);
    tons = q.tons;
    const gross = round2(line.amount * q.q.qty);
    steps.push({ kind: 'rate', section: 'freight', lineNo: line.lineNo, label: line.label, basis: line.basis, unit: q.q.unit, qty: q.q.qty, amount: line.amount, total: gross, currency: i.currency, ...lclNote(line.basis, i.mode, i.cargo) });
    freightBase = gross;
    if (line.minCharge != null && gross < line.minCharge) {
      steps.push({ kind: 'minimum', section: 'freight', lineNo: line.lineNo, label: line.label, basis: line.basis, unit: q.q.unit, qty: 1, amount: line.minCharge, total: line.minCharge, currency: i.currency, noteCode: 'minimum', noteParams: { minimum: line.minCharge } });
      freightBase = line.minCharge;
    }
    unitAmount = line.amount; unit = unitOfQuote(line.basis);
  }

  let freight = freightBase;
  const origin = i.surcharges.filter((s) => s.section === 'origin'), dest = i.surcharges.filter((s) => s.section === 'destination'), fr = i.surcharges.filter((s) => s.section === 'freight');
  const apply = (s: SheetSurcharge): string | null => {
    const q = quantityOf(s.basis, i.mode, i.cargo, freightBase);
    if (!q.ok) return `${s.label} (line ${s.lineNo}): ${q.why}`;
    const cur = s.basis === 'percent_of_freight' ? i.currency : s.currency ?? i.currency;
    if (s.section === 'freight' && cur !== i.currency) return `${s.label} (line ${s.lineNo}): it is in ${cur} and the freight is in ${i.currency}.`;
    const total = s.basis === 'percent_of_freight' ? round2((freightBase * s.amount) / 100) : round2(s.amount * q.q.qty);
    steps.push({ kind: s.kind, section: s.section, lineNo: s.lineNo, label: s.label, basis: s.basis, unit: q.q.unit, qty: s.basis === 'percent_of_freight' ? 1 : q.q.qty, amount: s.amount, total, currency: cur, ...lclNote(s.basis, i.mode, i.cargo) });
    if (s.section === 'freight') freight = round2(freight + total);
    return null;
  };
  for (const s of fr) { const why = apply(s); if (why) return { ok: false, why, code: 'surcharge_unpriced', params: { line: String(s.lineNo) } }; }
  for (const x of i.extras) {
    const q = quantityOf(x.basis, i.mode, i.cargo);
    if (!q.ok) return { ok: false, why: `${x.label || `line ${x.lineNo}`} (line ${x.lineNo}): ${q.why}`, code: q.code, params: { line: String(x.lineNo) } };
    const gross = round2(x.amount * q.q.qty);
    steps.push({ kind: 'extra', section: x.section, lineNo: x.lineNo, label: x.label, basis: x.basis, unit: q.q.unit, qty: q.q.qty, amount: x.amount, total: x.minCharge != null && gross < x.minCharge ? x.minCharge : gross, currency: i.currency, ...lclNote(x.basis, i.mode, i.cargo) });
  }
  for (const s of [...origin, ...dest]) { const why = apply(s); if (why) return { ok: false, why, code: 'surcharge_unpriced', params: { line: String(s.lineNo) } }; }
  return { ok: true, unit, unitAmount, currency: i.currency, freight: round2(freight), steps, chargeable, revenueTons: tons, notes };
}
