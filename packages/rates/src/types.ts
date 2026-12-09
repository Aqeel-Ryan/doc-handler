export const SHEET_MODES = ['FCL', 'LCL', 'AIR', 'FTL', 'LTL'] as const;
export type SheetMode = (typeof SHEET_MODES)[number];
export const LINE_BASES = ['per_container', 'per_cbm', 'per_kg', 'per_truck', 'per_pallet', 'per_shipment', 'per_awb'] as const;
export type LineBasis = (typeof LINE_BASES)[number];
export const SURCHARGE_BASES = [...LINE_BASES, 'percent_of_freight'] as const;
export type SurchargeBasisName = (typeof SURCHARGE_BASES)[number];
export const SECTIONS = ['origin', 'freight', 'destination'] as const;
export type Section = (typeof SECTIONS)[number];
export const SURCHARGE_KINDS = ['surcharge', 'border', 'fee'] as const;
export type SurchargeKind = (typeof SURCHARGE_KINDS)[number];
export const SHEET_STATUSES = ['draft', 'active', 'superseded'] as const;
export type SheetStatus = (typeof SHEET_STATUSES)[number];
/** The company's own container sizes (FCL). */
export const CONTAINER_SIZES = ['20GP', '40GP', '40HC', '20RF', '40RF', '20OT', '40OT', '20FR', '40FR'] as const;
/** The GCC states: border-crossing lines are between these. */
export const GCC_COUNTRIES = ['SA', 'AE', 'QA', 'KW', 'BH', 'OM'] as const;

/** The bases a rate line may carry, per mode. LTL has no default: a row that does not say is not guessed. */
export const BASES_BY_MODE: Record<SheetMode, readonly LineBasis[]> = {
  FCL: ['per_container'], LCL: ['per_cbm'], AIR: ['per_kg'], FTL: ['per_truck'], LTL: ['per_kg', 'per_pallet', 'per_cbm'],
};
export const DEFAULT_BASIS: Partial<Record<SheetMode, LineBasis>> = { FCL: 'per_container', LCL: 'per_cbm', AIR: 'per_kg', FTL: 'per_truck' };

/** A rate line as the pricing reads it. */
export interface SheetLine {
  id: string; lineNo: number; section: Section; originLocode: string; destLocode: string; equipmentKey: string | null; basis: LineBasis; amount: number; minCharge: number | null;
  breakFrom: number | null; breakTo: number | null; transitDays: number | null; label: string; carrier: string | null; routing: 'direct' | 'via_hub' | null; viaPort: string | null; scope: string | null; note: string | null;
}
export interface SheetSurcharge {
  id: string; lineNo: number; kind: SurchargeKind; section: Section; appliesTo: 'all' | 'line'; lineId: string | null; label: string; amount: number; basis: SurchargeBasisName; currency: string | null;
  fromCountry: string | null; toCountry: string | null; originLocode: string | null; destLocode: string | null; equipmentKey: string | null; note: string | null;
}

/** What the RFQ holds about the cargo: the lane's equipment (as the RFQ stores it) and the totals. */
export interface SheetCargo { weightKg: number | null; volumeCbm: number | null; equipment: Record<string, unknown>; /** The company's volumetric divisor (cm3 per kg); the kernel's default when not given. */ volumetricDivisor?: number }
