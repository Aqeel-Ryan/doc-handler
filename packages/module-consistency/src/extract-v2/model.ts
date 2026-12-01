import { GROUPS_V2 } from '@marsa/kernel';

/** A stored value as the checks see it (a subset of extracted_field / SnapshotField). */
export interface FieldRow { id?: string; path: string; raw: string | null; norm?: { t: string; v: unknown } | null; confidence?: number; page?: number | null }

export function parseNumber(s: string | null | undefined): number | null {
  if (!s) return null;
  const m = s.replace(/\s/g, '').match(/-?\d[\d.,]*/);
  if (!m) return null;
  let t = m[0];
  // 1.234,56 / 1,234.56 / 1234,5 / 1,234
  if (t.includes(',') && t.includes('.')) t = t.lastIndexOf(',') > t.lastIndexOf('.') ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  else if (t.includes(',')) t = /,\d{3}$/.test(t) && !/^\d{1,3},\d{3}$/.test(t) ? t.replace(/,/g, '') : /,\d{1,2}$/.test(t) ? t.replace(',', '.') : t.replace(/,/g, '');
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}
/** Numeric value: the normalised number when the pipeline made one, else parsed from the printed text. */
export const numOf = (f: FieldRow | undefined): number | null => (!f ? null : f.norm?.t === 'number' && typeof f.norm.v === 'number' ? f.norm.v : parseNumber(f.raw));
export const textOf = (f: FieldRow | undefined): string | null => (f?.raw ?? null)?.trim() || null;
const codeOf = (f: FieldRow | undefined): string | null => {
  const v = f?.norm && 'v' in f.norm && typeof f.norm.v === 'string' ? f.norm.v : f?.raw ?? null;
  return v ? v.replace(/[^0-9A-Za-z]/g, '').toUpperCase() : null;
};

/** Items of a group, in index order: `{ sub-field: row }` per item. */
export function groupItems(rows: FieldRow[], group: string): Array<{ index: number; f: Record<string, FieldRow> }> {
  const re = new RegExp(`^${group.replace(/\./g, '\\.')}\\[(\\d+)\\]\\.([a-z_]+)$`);
  const by = new Map<number, Record<string, FieldRow>>();
  for (const r of rows) {
    const m = re.exec(r.path);
    if (m) (by.get(Number(m[1])) ?? by.set(Number(m[1]), {}).get(Number(m[1]))!)[m[2]!] = r;
  }
  return [...by].sort((a, b) => a[0] - b[0]).map(([index, f]) => ({ index, f }));
}

export interface Line {
  index: number; lineNo: number | null; description: string | null; hs: string | null; qty: number | null; unit: string | null;
  packages: number | null; amount: number | null; netKg: number | null; grossKg: number | null; fields: Record<string, FieldRow>;
}
export function linesOf(rows: FieldRow[], group: 'commercial.lines' | 'packing.lines'): Line[] {
  return groupItems(rows, group).map(({ index, f }) => ({
    index, lineNo: numOf(f.line_no), description: textOf(f.description), hs: codeOf(f.hs_code), qty: numOf(f.quantity), unit: textOf(f.unit)?.toUpperCase() ?? null,
    packages: numOf(f.packages), amount: numOf(f.amount), netKg: numOf(f.net_weight_kg), grossKg: numOf(f.gross_weight_kg), fields: f,
  }));
}

export interface Leg {
  sequence: number; vessel: string | null; imo: string | null; voyage: string | null; loadPort: string | null; dischargePort: string | null;
  departure: string | null; arrival: string | null; /** built from the single vessel/voyage/port values of a document without legs */ synthetic: boolean;
  /** sea unless the leg is a flight (from an air waybill's routing). A flight's "voyage" is its flight number. */
  mode?: 'sea' | 'air';
}
const dateOf = (f: FieldRow | undefined) => (f?.norm?.t === 'date' && typeof f.norm.v === 'string' ? f.norm.v : textOf(f));
/** Journey legs of one document. A document with only the single routing values (the current extraction) gives one synthetic leg. */
/** The flights on an air waybill's routing, in order, as air legs: the airport where one ends is where the next begins (a hub airport works exactly like a sea hub). Flight numbers lose their space ("EK 323" is EK323). */
export function flightLegsOf(rows: FieldRow[]): Leg[] {
  return groupItems(rows, 'routing.flights').map(({ index, f }) => ({
    sequence: numOf(f.sequence) ?? index + 1, vessel: null, imo: null, voyage: textOf(f.flight_no)?.toUpperCase().replace(/\s+/g, '') ?? null,
    loadPort: textOf(f.from_airport)?.toUpperCase() ?? null, dischargePort: textOf(f.to_airport)?.toUpperCase() ?? null, departure: dateOf(f.date), arrival: dateOf(f.date), synthetic: false, mode: 'air' as const,
  })).sort((a, b) => a.sequence - b.sequence);
}

export function legsOf(rows: FieldRow[]): Leg[] {
  const flights = flightLegsOf(rows);
  if (flights.length && !groupItems(rows, 'routing.legs').length) return flights;
  const items = groupItems(rows, 'routing.legs');
  if (items.length) {
    return items.map(({ index, f }) => ({
      sequence: numOf(f.sequence) ?? index + 1, vessel: textOf(f.vessel), imo: codeOf(f.imo), voyage: textOf(f.voyage)?.toUpperCase() ?? null,
      loadPort: textOf(f.load_port), dischargePort: textOf(f.discharge_port), departure: dateOf(f.departure), arrival: dateOf(f.arrival), synthetic: false,
    })).sort((a, b) => a.sequence - b.sequence);
  }
  const one = (p: string) => rows.find((r) => r.path === p);
  const leg: Leg = {
    sequence: 1, vessel: textOf(one('routing.vessel')), imo: codeOf(one('routing.imo')), voyage: textOf(one('routing.voyage'))?.toUpperCase() ?? null,
    loadPort: textOf(one('routing.pol')), dischargePort: textOf(one('routing.pod')), departure: dateOf(one('routing.etd')), arrival: dateOf(one('routing.eta_pod')), synthetic: true,
  };
  return leg.vessel || leg.voyage || leg.loadPort || leg.dischargePort ? [leg] : [];
}

export interface Container {
  index: number; number: string; seal: string | null; sizeType: string | null; packages: number | null; weightKg: number | null;
  volumeCbm: number | null; goods: string | null; hs: string | null; fields: Record<string, FieldRow>;
}
export function containersOf(rows: FieldRow[]): Container[] {
  const grouped = groupItems(rows, 'cargo.containers');
  if (grouped.length) {
    return grouped.filter(({ f }) => f.number?.raw).map(({ index, f }) => ({
      index, number: f.number!.raw!.toUpperCase().replace(/[\s\-./]/g, ''), seal: textOf(f.seal), sizeType: textOf(f.size_type),
      packages: numOf(f.packages), weightKg: numOf(f.weight_kg), volumeCbm: numOf(f.volume_cbm), goods: textOf(f.goods_description), hs: codeOf(f.hs_code), fields: f,
    }));
  }
  return [];
}

export const GROUP_PATHS = Object.keys(GROUPS_V2);
