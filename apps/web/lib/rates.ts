import { uiText } from './tr';

/** Rate sheets as the API sends them (GET /rates/sheets, /rates/sheets/:id, POST /rates/sheets/preview). No React here. Every English text goes through uiText(). */
export type SheetMode = 'FCL' | 'LCL' | 'AIR' | 'FTL' | 'LTL';
export const SHEET_MODES: SheetMode[] = ['FCL', 'LCL', 'AIR', 'FTL', 'LTL'];
export interface SheetRow {
  id: string; name: string; mode: SheetMode; currency: string; validFrom: string; validTo: string | null; version: number; status: 'draft' | 'active' | 'superseded'; note: string | null;
  createdBy: string; createdAt: string; activatedAt: string | null; lines: number; surcharges: number;
}
export interface PlaceBit { code: string; name: string }
export interface SheetLineRow {
  id: string; lineNo: number; section: 'origin' | 'freight' | 'destination'; origin: PlaceBit; destination: PlaceBit; equipmentKey: string | null; basis: string; amount: number; minCharge: number | null;
  breakFrom: number | null; breakTo: number | null; transitDays: number | null; label: string; carrier: string | null; routing: 'direct' | 'via_hub' | null; viaPort: string | null; scope: string | null; note: string | null;
}
export interface SheetSurchargeRow {
  id: string; lineNo: number; kind: 'surcharge' | 'border' | 'fee'; section: 'origin' | 'freight' | 'destination'; appliesTo: 'all' | 'line'; appliesLineNo: number | null; label: string; amount: number; basis: string; currency: string | null;
  fromCountry: string | null; toCountry: string | null; origin: PlaceBit | null; destination: PlaceBit | null; equipmentKey: string | null; note: string | null;
}
export interface SheetDetail extends SheetRow { rateLines: SheetLineRow[]; surchargeLines: SheetSurchargeRow[] }
export interface SheetProblem { line: number; code: string; params: Record<string, string>; message: string; suggestions?: Array<{ code: string; name: string; country: string }> }
export interface SheetPreview {
  rows: number; lines: number; surcharges: number; problems: SheetProblem[]; version: number; replaces: { id: string; version: number; status: string } | null;
  /** From a workbook: the sheet read, the row of the column names, the merged ranges that were filled in. Problem lines are then the sheet's own Excel row numbers. */
  source?: { sheet: string; headerRow: number; mergedCells: string[]; notes: Array<{ code: 'rows_above_header' | 'sheet_cut'; params: Record<string, string | number> }> };
}
/** A workbook with several sheets, no sheet chosen yet (POST /rates/sheets/preview answers 200 with this). */
export interface SheetChoices { needsSheet: true; sheets: Array<{ name: string; rows: number; firstRow: string[] }> }
/** What "Use my rate sheets" answers (POST /rfqs/:id/sourcing/sheet-quotes). */
export interface LaneSheetResult { laneId: string; seq: number; priced: boolean; reason: 'priced' | 'places_not_confirmed' | 'no_sheet' | 'no_matching_line' | 'not_priced' | 'out_of_date'; created: number; unchanged: number }
export interface SheetQuotesResult {
  /** One entry per lane of the RFQ. */
  byLane?: LaneSheetResult[];
  created: number; unchanged: number; superseded: number; problem: 'places_not_confirmed' | null; sheets: number; matched: number;
  notPriced: Array<{ sheetName: string; sheetVersion: number; lineNo: number; code: string; why: string }>;
  outOfDate: Array<{ sheetName: string; sheetVersion: number; validFrom: string; validTo: string | null }>;
}

export const STATUS_WORDS: Record<string, string> = { draft: uiText('Draft'), active: uiText('Active'), superseded: uiText('Replaced by a newer version') };
export const SECTION_WORDS: Record<string, string> = { origin: uiText('Origin'), freight: uiText('Freight'), destination: uiText('Destination') };
export const KIND_WORDS: Record<string, string> = { surcharge: uiText('Surcharge'), border: uiText('Border crossing'), fee: uiText('Fee') };
export const BASIS_WORDS: Record<string, string> = {
  per_container: uiText('per container'), per_cbm: uiText('per cbm'), per_kg: uiText('per kg'), per_truck: uiText('per truck'), per_pallet: uiText('per pallet'), per_shipment: uiText('per shipment'), per_awb: uiText('per AWB'),
  percent_of_freight: uiText('% of the freight'),
};
export const MODE_WORDS: Record<SheetMode, string> = { FCL: uiText('FCL: full containers'), LCL: uiText('LCL: part containers'), AIR: uiText('Air freight'), FTL: uiText('FTL: full trucks'), LTL: uiText('LTL: part loads') };
/** Why a line could not be priced for this RFQ (the code the API sends). */
export const NOT_PRICED_WORDS: Record<string, string> = {
  no_containers: uiText('the RFQ does not say how many containers'), no_volume: uiText('the RFQ has no volume'), no_volume_weight: uiText('the RFQ has neither a volume nor a weight'), no_weight: uiText('the RFQ has no weight'), no_trucks: uiText('the RFQ has no truck count: ask the customer or enter it'),
  no_pallets: uiText('the RFQ does not say how many pallets'), no_break: uiText('no weight break of the sheet fits this weight'), surcharge_unpriced: uiText('a charge of the sheet cannot be worked out for this cargo'),
};
/** The text of each problem a file can have. The API sends the code and the values; the same words are in the API's English message. */
export const PROBLEM_WORDS: Record<string, string> = {
  file_empty: uiText('The file has no rows. The first row must be the column names.'),
  missing_column: uiText('The file needs a “{column}” column.'),
  row_type: uiText('The row type “{value}” is not rate, surcharge, border or fee.'),
  origin_empty: uiText('The origin is empty.'),
  destination_empty: uiText('The destination is empty.'),
  origin_unknown: uiText('The origin “{raw}” is not a place Spot knows. Write its UN/LOCODE, or add your company’s name for it in Settings and check again.'),
  origin_ambiguous: uiText('The origin “{raw}” could be more than one place. Write its UN/LOCODE, or add your company’s name for it in Settings and check again.'),
  origin_no_airport: uiText('The origin “{raw}” has no airport. Write the airport’s code (IATA or UN/LOCODE), or add your company’s name for it in Settings and check again.'),
  destination_unknown: uiText('The destination “{raw}” is not a place Spot knows. Write its UN/LOCODE, or add your company’s name for it in Settings and check again.'),
  destination_ambiguous: uiText('The destination “{raw}” could be more than one place. Write its UN/LOCODE, or add your company’s name for it in Settings and check again.'),
  destination_no_airport: uiText('The destination “{raw}” has no airport. Write the airport’s code (IATA or UN/LOCODE), or add your company’s name for it in Settings and check again.'),
  amount_bad: uiText('The rate “{value}” is not a number above zero.'),
  min_bad: uiText('The minimum charge “{value}” is not a number above zero.'),
  basis_bad: uiText('The basis “{value}” does not fit a {mode} sheet. Use {allowed}.'),
  basis_missing: uiText('This part-load rate does not say what it is charged per: kg, pallet or cbm.'),
  equipment_bad: uiText('The container size “{value}” is not one of 20GP, 40GP, 40HC, 20RF, 40RF, 20OT, 40OT, 20FR, 40FR.'),
  section_bad: uiText('The section “{value}” is not origin, freight or destination.'),
  break_bad: uiText('The weight break “{value}” is not a weight in kg.'),
  break_range: uiText('The break’s “to” weight must be above its “from” weight.'),
  transit_bad: uiText('The transit time “{value}” is not a whole number of days between 1 and 365.'),
  routing_bad: uiText('The routing “{value}” is not direct or via a hub.'),
  duplicate: uiText('This is the same line as line {other}.'),
  currency_other: uiText('This line is in {value} and the sheet is in {sheet}. Put each currency in its own sheet.'),
  label_missing: uiText('Say what the charge is (its label).'),
  surcharge_basis_missing: uiText('Say what the charge is per: container, cbm, kg, truck, pallet, shipment or %.'),
  surcharge_basis_bad: uiText('The basis “{value}” is not one Spot knows (per container, cbm, kg, truck, pallet, shipment or %).'),
  surcharge_amount_bad: uiText('The amount “{value}” is not a number (zero or more).'),
  percent_range: uiText('A percentage must be between 0 and 100.'),
  percent_border: uiText('A border-crossing charge cannot be a percentage.'),
  applies_bad: uiText('It applies to line “{value}”, which is not a rate line of this file.'),
  applies_left_out: uiText('It applies to line {value}, which has a problem and was left out.'),
  border_mode: uiText('Border-crossing lines are for road sheets (FTL or LTL).'),
  country_bad: uiText('The country “{value}” is not a GCC state (SA, AE, QA, KW, BH or OM).'),
};
