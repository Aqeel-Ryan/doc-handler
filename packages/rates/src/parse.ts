import { canonicalCurrency, portModeOfLane, type PortMode, type PortResolver } from '@spot/kernel';
import { parseCsvLines, type CsvRow } from '@spot/sourcing/service';
import { round } from './arith.ts';
import { BASES_BY_MODE, CONTAINER_SIZES, DEFAULT_BASIS, GCC_COUNTRIES, type LineBasis, type Section, type SheetMode, type SurchargeBasisName, type SurchargeKind } from './types.ts';

/**
 * Reads a rate sheet's CSV. PURE: no database (the places are resolved by the resolver the caller gives, the same one an RFQ's places go through). Nothing is guessed:
 * an unknown or ambiguous place, a basis that does not fit the mode, a number that is not a number: each is a PROBLEM on that line of the file, with a code the screen turns into words
 * in both languages, and the line is left out. One bad line never blocks the rest, and nothing is written here.
 */
export interface SheetProblem { line: number; code: string; params: Record<string, string>; message: string; suggestions?: Array<{ code: string; name: string; country: string }> }

/** The English text of each problem; `{x}` is filled from the problem's params. The web has the same strings (with Arabic). */
export const PROBLEM_TEXT: Record<string, string> = {
  file_empty: 'The file has no rows. The first row must be the column names.',
  missing_column: 'The file needs a “{column}” column.',
  row_type: 'The row type “{value}” is not rate, surcharge, border or fee.',
  origin_empty: 'The origin is empty.',
  destination_empty: 'The destination is empty.',
  origin_unknown: 'The origin “{raw}” is not a place Spot knows. Write its UN/LOCODE, or add your company’s name for it in Settings and check again.',
  origin_ambiguous: 'The origin “{raw}” could be more than one place. Write its UN/LOCODE, or add your company’s name for it in Settings and check again.',
  origin_no_airport: 'The origin “{raw}” has no airport. Write the airport’s code (IATA or UN/LOCODE), or add your company’s name for it in Settings and check again.',
  destination_unknown: 'The destination “{raw}” is not a place Spot knows. Write its UN/LOCODE, or add your company’s name for it in Settings and check again.',
  destination_ambiguous: 'The destination “{raw}” could be more than one place. Write its UN/LOCODE, or add your company’s name for it in Settings and check again.',
  destination_no_airport: 'The destination “{raw}” has no airport. Write the airport’s code (IATA or UN/LOCODE), or add your company’s name for it in Settings and check again.',
  amount_bad: 'The rate “{value}” is not a number above zero.',
  min_bad: 'The minimum charge “{value}” is not a number above zero.',
  basis_bad: 'The basis “{value}” does not fit a {mode} sheet. Use {allowed}.',
  basis_missing: 'This part-load rate does not say what it is charged per: kg, pallet or cbm.',
  equipment_bad: 'The container size “{value}” is not one of 20GP, 40GP, 40HC, 20RF, 40RF, 20OT, 40OT, 20FR, 40FR.',
  section_bad: 'The section “{value}” is not origin, freight or destination.',
  break_bad: 'The weight break “{value}” is not a weight in kg.',
  break_range: 'The break’s “to” weight must be above its “from” weight.',
  transit_bad: 'The transit time “{value}” is not a whole number of days between 1 and 365.',
  routing_bad: 'The routing “{value}” is not direct or via a hub.',
  duplicate: 'This is the same line as line {other}.',
  currency_other: 'This line is in {value} and the sheet is in {sheet}. Put each currency in its own sheet.',
  label_missing: 'Say what the charge is (its label).',
  surcharge_basis_missing: 'Say what the charge is per: container, cbm, kg, truck, pallet, shipment or %.',
  surcharge_basis_bad: 'The basis “{value}” is not one Spot knows (per container, cbm, kg, truck, pallet, shipment or %).',
  surcharge_amount_bad: 'The amount “{value}” is not a number (zero or more).',
  percent_range: 'A percentage must be between 0 and 100.',
  percent_border: 'A border-crossing charge cannot be a percentage.',
  applies_bad: 'It applies to line “{value}”, which is not a rate line of this file.',
  applies_left_out: 'It applies to line {value}, which has a problem and was left out.',
  border_mode: 'Border-crossing lines are for road sheets (FTL or LTL).',
  country_bad: 'The country “{value}” is not a GCC state (SA, AE, QA, KW, BH or OM).',
};
const fill = (t: string, p: Record<string, string>) => t.replace(/\{(\w+)\}/g, (_m, k: string) => p[k] ?? '');
export const problemText = (code: string, params: Record<string, string>): string => fill(PROBLEM_TEXT[code] ?? code, params);

export interface ParsedLine {
  lineNo: number; section: Section; originLocode: string; destLocode: string; equipmentKey: string | null; basis: LineBasis; amount: number; minCharge: number | null;
  breakFrom: number | null; breakTo: number | null; transitDays: number | null; label: string; carrier: string | null; routing: 'direct' | 'via_hub' | null; viaPort: string | null; scope: string | null; note: string | null;
}
export interface ParsedSurcharge {
  lineNo: number; kind: SurchargeKind; section: Section; appliesTo: 'all' | 'line'; appliesLineNo: number | null; label: string; amount: number; basis: SurchargeBasisName; currency: string | null;
  fromCountry: string | null; toCountry: string | null; originLocode: string | null; destLocode: string | null; equipmentKey: string | null; note: string | null;
}
export interface ParsedSheet { lines: ParsedLine[]; surcharges: ParsedSurcharge[]; problems: SheetProblem[]; /** Data rows read (blank lines are not counted). */ rowsRead: number }

// ───────────────────────── columns ─────────────────────────

const foldKey = (s: string): string => s.normalize('NFKC').replace(/[ً-ٰٟـ]/g, '').replace(/[آأإٱ]/g, 'ا').replace(/ى/g, 'ي').toLowerCase().replace(/[\s_\-./()]+/g, ' ').trim();
/** English header names (forgiving), plus Arabic names for the main columns. The first name of each is the one the template uses. */
export const COLUMNS = {
  type: ['type', 'row type', 'kind', 'row', 'نوع', 'نوع السطر'],
  origin: ['origin', 'from', 'pol', 'origin port', 'origin airport', 'origin place', 'loading port', 'place of loading', 'port of loading', 'المنشأ', 'من', 'ميناء التحميل', 'مكان التحميل'],
  destination: ['destination', 'to', 'pod', 'dest', 'destination port', 'destination airport', 'destination place', 'discharge port', 'port of discharge', 'الوجهة', 'الى', 'ميناء التفريغ', 'مكان التفريغ'],
  equipment: ['equipment', 'container', 'container type', 'container size', 'size', 'truck', 'truck type', 'equipment key', 'vehicle', 'الحاوية', 'حجم الحاوية', 'نوع الشاحنة', 'المعدات', 'نوع الحاوية'],
  basis: ['basis', 'unit', 'per', 'charged per', 'charge basis', 'uom', 'الاساس', 'الوحدة', 'الاحتساب'],
  rate: ['rate', 'amount', 'price', 'freight', 'rate per unit', 'unit rate', 'cost', 'السعر', 'المبلغ', 'التعرفة'],
  minimum: ['minimum', 'min', 'min charge', 'minimum charge', 'الحد الادنى', 'ادنى مبلغ'],
  break_from: ['break from kg', 'from kg', 'weight from', 'break from', 'break kg', 'min kg', 'kg from', 'break', 'من كجم', 'من كغ', 'الشريحة من'],
  break_to: ['break to kg', 'to kg', 'weight to', 'break to', 'max kg', 'up to kg', 'kg to', 'الى كجم', 'حتى كجم'],
  transit_days: ['transit days', 'transit', 'transit time', 'tt', 'days', 'transit time days', 'مدة النقل', 'ايام العبور', 'مدة العبور'],
  label: ['label', 'description', 'charge', 'name', 'charge name', 'item', 'البند', 'الوصف', 'اسم الرسم'],
  note: ['note', 'notes', 'remarks', 'comment', 'ملاحظات', 'ملاحظة'],
  carrier: ['carrier', 'line', 'airline', 'agent', 'shipping line', 'الناقل', 'شركة الشحن'],
  routing: ['routing', 'service', 'direct via', 'المسار'],
  via: ['via', 'via port', 'transshipment', 'transshipment port', 'via hub', 'عبر'],
  scope: ['scope', 'coverage', 'covers', 'rate covers', 'النطاق', 'التغطية'],
  section: ['section', 'component', 'part', 'applies at', 'القسم', 'المكون'],
  applies_to: ['applies to', 'applies', 'applies to line', 'applies to row', 'ينطبق على'],
  currency: ['currency', 'ccy', 'cur', 'العملة'],
  from_country: ['from country', 'border from', 'country from', 'leaves', 'من دولة', 'دولة المغادرة'],
  to_country: ['to country', 'border to', 'country to', 'enters', 'الى دولة', 'دولة الدخول'],
} as const;
type Col = keyof typeof COLUMNS;
const ALIAS = new Map<string, Col>();
for (const [k, names] of Object.entries(COLUMNS)) for (const n of names) if (!ALIAS.has(foldKey(n))) ALIAS.set(foldKey(n), k as Col);

const BASIS_WORDS: Record<string, SurchargeBasisName> = {
  'per container': 'per_container', container: 'per_container', cntr: 'per_container', ctr: 'per_container', 'per cntr': 'per_container', per_container: 'per_container', 'لكل حاوية': 'per_container', حاوية: 'per_container',
  'per cbm': 'per_cbm', cbm: 'per_cbm', 'w m': 'per_cbm', wm: 'per_cbm', 'per w m': 'per_cbm', m3: 'per_cbm', 'per m3': 'per_cbm', per_cbm: 'per_cbm', 'لكل متر مكعب': 'per_cbm', 'متر مكعب': 'per_cbm',
  'per kg': 'per_kg', kg: 'per_kg', kgs: 'per_kg', 'per kgs': 'per_kg', per_kg: 'per_kg', 'لكل كجم': 'per_kg', كجم: 'per_kg', 'لكل كغ': 'per_kg',
  'per truck': 'per_truck', truck: 'per_truck', trip: 'per_truck', 'per trip': 'per_truck', ftl: 'per_truck', per_truck: 'per_truck', 'لكل شاحنة': 'per_truck', شاحنة: 'per_truck',
  'per pallet': 'per_pallet', pallet: 'per_pallet', pallets: 'per_pallet', plt: 'per_pallet', per_pallet: 'per_pallet', 'لكل طبلية': 'per_pallet', 'لكل منصة': 'per_pallet', طبلية: 'per_pallet',
  'per shipment': 'per_shipment', shipment: 'per_shipment', flat: 'per_shipment', 'lump sum': 'per_shipment', lumpsum: 'per_shipment', 'per bl': 'per_shipment', bl: 'per_shipment', 'per b l': 'per_shipment', per_shipment: 'per_shipment', 'لكل شحنة': 'per_shipment', شحنة: 'per_shipment',
  'per awb': 'per_awb', awb: 'per_awb', per_awb: 'per_awb',
  percent: 'percent_of_freight', percentage: 'percent_of_freight', 'of freight': 'percent_of_freight', 'percent of freight': 'percent_of_freight', percent_of_freight: 'percent_of_freight', '%': 'percent_of_freight', 'نسبة': 'percent_of_freight',
};
const basisOf = (raw: string): SurchargeBasisName | null => BASIS_WORDS[foldKey(raw).replace(/^\s*/, '')] ?? BASIS_WORDS[raw.trim().toLowerCase()] ?? null;
const ROW_TYPES: Record<string, 'rate' | SurchargeKind> = {
  rate: 'rate', line: 'rate', freight: 'rate', سعر: 'rate', تعرفة: 'rate',
  surcharge: 'surcharge', sur: 'surcharge', supplement: 'surcharge', 'رسم اضافي': 'surcharge', 'رسوم اضافية': 'surcharge',
  border: 'border', 'border crossing': 'border', 'gcc border': 'border', crossing: 'border', حدود: 'border', معبر: 'border', 'معبر حدودي': 'border',
  fee: 'fee', charge: 'fee', local: 'fee', رسم: 'fee', رسوم: 'fee',
};
const SECTION_WORDS: Record<string, Section> = {
  origin: 'origin', 'origin charges': 'origin', 'origin local': 'origin', pol: 'origin', المنشا: 'origin', 'رسوم المنشا': 'origin',
  freight: 'freight', 'ocean freight': 'freight', 'air freight': 'freight', الشحن: 'freight', 'الشحن البحري': 'freight', 'الشحن الجوي': 'freight',
  destination: 'destination', 'destination charges': 'destination', pod: 'destination', الوجهة: 'destination', 'رسوم الوجهة': 'destination',
};

/** "1,250.50", "1 250", "USD 3.7" -> a number; anything else null. A comma is a thousands mark when three digits follow it, else a decimal comma. */
export function readNumber(raw: string): number | null {
  let t = raw.trim().replace(/[^\d.,-]/g, '');
  if (!t || /^-/.test(t) || !/\d/.test(t)) return null;
  if (t.includes('.') && t.includes(',')) t = t.lastIndexOf('.') > t.lastIndexOf(',') ? t.replace(/,/g, '') : t.replace(/\./g, '').replace(',', '.');
  else if (t.includes(',')) t = /^\d{1,3}(,\d{3})+$/.test(t) ? t.replace(/,/g, '') : t.replace(',', '.');
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** The container size of a written one: "40 HC", "40hq" and "40'HC" are 40HC; "20ft", "20DC" and "20'" are 20GP. */
export function containerSize(raw: string): string | null {
  const k = raw.toUpperCase().replace(/[\s'’"._-]+/g, '').replace(/HQ$/, 'HC').replace(/HIGHCUBE$/, 'HC');
  if ((CONTAINER_SIZES as readonly string[]).includes(k)) return k;
  if (/^(20|20FT|20DC|20DV|20ST|20)$/.test(k)) return '20GP';
  if (/^(40FT|40DC|40DV|40ST|40)$/.test(k)) return '40GP';
  if (/^40(FT)?HC$/.test(k)) return '40HC';
  // reefer, open top and flat rack (round 6.4): "40RF", "40' reefer" and "40 HC reefer" are 40RF (the list's 40RF is the high cube); "20 reefer" is 20RF
  const kind = /^(20|40)(?:FT)?(?:HC)?(RF|RH|REEFER|OT|OPENTOP|FR|FLATRACK)$/.exec(k);
  if (kind) return `${kind[1]}${/^(RF|RH|REEFER)$/.test(kind[2]!) ? 'RF' : /^(OT|OPENTOP)$/.test(kind[2]!) ? 'OT' : 'FR'}`;
  return null;
}

// ───────────────────────── places ─────────────────────────

export interface PlaceHit { code: string }
export interface PlaceMiss { code: 'unknown' | 'ambiguous' | 'no_airport'; raw: string; suggestions: Array<{ code: string; name: string; country: string }> }
/** The sheet's places go through the very resolver RFQs use: the company's own aliases and home country, the airport rules for air (IATA codes, "no airport"), the road rules for trucks. */
export type PlaceReader = (raw: string) => PlaceHit | PlaceMiss;
const LOCODE_RE = /^[A-Z]{2}[A-Z2-9]{3}$/;
export function placeReader(mode: SheetMode, resolver?: PortResolver | null): PlaceReader {
  const pm: PortMode = portModeOfLane(mode);
  return (raw) => {
    const t = raw.trim().replace(/\s+/g, ' ');
    if (!resolver) return LOCODE_RE.test(t.toUpperCase()) ? { code: t.toUpperCase() } : { code: 'unknown', raw: t, suggestions: [] };
    const r = resolver.resolve(t, null, pm);
    if (r.status === 'known') return r.assumed ? { code: 'ambiguous', raw: t, suggestions: [{ code: r.code, name: r.name, country: r.country }] } : { code: r.code };
    if (r.status === 'empty') return { code: 'unknown', raw: t, suggestions: [] };
    const seen = new Set<string>();
    return { code: r.reason, raw: t, suggestions: r.suggestions.filter((s) => (seen.has(s.code) ? false : (seen.add(s.code), true))).slice(0, 4).map((s) => ({ code: s.code, name: s.name, country: s.country })) };
  };
}

// ───────────────────────── the file ─────────────────────────

/**
 * Reads the CSV into lines and surcharges. The first row names the columns (English or Arabic names, in any order). `mode` and `currency` are the sheet's own: a row of another currency is a problem.
 * A rate row is per mode: FCL per container (a size, or any size), LCL per cbm, AIR per kg with its weight break (the row's "from kg"; none = 0), FTL per truck (a truck type, or any),
 * LTL per kg, pallet or cbm (it must say which). A surcharge, border or fee row has a label, an amount, a basis and the line it applies to ("all", or the row number of a rate line).
 */
export function parseSheetCsv(csv: string, o: { mode: SheetMode; currency: string; resolver?: PortResolver | null }): ParsedSheet {
  return parseSheetGrid(parseCsvLines(csv), o);
}

/** How many of these cells are column names Spot knows (English or Arabic): how a header row is found in a workbook. */
export const knownHeaderCount = (cells: string[]): number => cells.filter((c) => ALIAS.has(foldKey(c))).length;

/** The same reader over a table that is already cells (a workbook's sheet): the first row is the header, `line` of each row is the number the person sees (the file's line, the sheet's Excel row). */
export function parseSheetGrid(grid: CsvRow[], o: { mode: SheetMode; currency: string; resolver?: PortResolver | null }): ParsedSheet {
  const out: ParsedSheet = { lines: [], surcharges: [], problems: [], rowsRead: 0 };
  const problem = (line: number, code: string, params: Record<string, string> = {}, suggestions?: SheetProblem['suggestions']) => void out.problems.push({ line, code, params, message: problemText(code, params), ...(suggestions?.length ? { suggestions } : {}) });
  if (grid.length < 2) { problem(grid[0]?.line ?? 1, 'file_empty'); return out; }
  const idx: Partial<Record<Col, number>> = {};
  grid[0]!.cells.forEach((h, i) => { const c = ALIAS.get(foldKey(h)); if (c && idx[c] === undefined) idx[c] = i; });
  for (const [col, names] of [['origin', 'origin'], ['destination', 'destination'], ['rate', 'rate']] as const) if (idx[col] === undefined) problem(grid[0]!.line, 'missing_column', { column: names });
  if (out.problems.length) return out;
  const read = placeReader(o.mode, o.resolver);
  const sheetCur = canonicalCurrency(o.currency);
  const seen = new Map<string, number>();
  const rateLines = new Set<number>();          // rows of rate lines that were accepted (a surcharge may only apply to one of those)
  const rateRows = new Set<number>();           // every row that is a rate line, accepted or not
  const wants: Array<{ s: ParsedSurcharge; line: number; raw: string }> = [];

  // pass 1 only to know which rows are rate rows, so a surcharge that applies to a LATER line is read correctly
  const typeOf = (cells: string[]): 'rate' | SurchargeKind | null => { const raw = idx.type === undefined ? '' : (cells[idx.type] ?? '').trim(); return raw ? (ROW_TYPES[foldKey(raw)] ?? null) : 'rate'; };
  for (const { line, cells } of grid.slice(1)) if (typeOf(cells) === 'rate') rateRows.add(line);

  for (const { line, cells } of grid.slice(1)) {
    out.rowsRead++;
    const get = (c: Col) => (idx[c] === undefined ? '' : (cells[idx[c]!] ?? '').trim());
    const type = typeOf(cells);
    if (type === null) { problem(line, 'row_type', { value: get('type') }); continue; }
    const before = out.problems.length;
    const place = (c: 'origin' | 'destination', raw: string): string | null => {
      const r = read(raw);
      if (!('raw' in r)) return r.code;
      const m = r;
      problem(line, `${c}_${m.code}`, { raw: m.raw }, m.suggestions);
      return null;
    };
    const section = ((): Section | null => {
      const raw = get('section');
      if (!raw) return 'freight';
      const s = SECTION_WORDS[foldKey(raw)];
      if (!s) { problem(line, 'section_bad', { value: raw }); return null; }
      return s;
    })();
    const currencyRaw = canonicalCurrency(get('currency'));   // RMB in a cell is CNY; a bare '$' is USD and a bare dirham AED (decision 64); 'dollar' stays as written and does not match the sheet
    const equipRaw = get('equipment');
    const equipment = ((): string | null => {
      if (!equipRaw) return null;
      if (o.mode === 'FCL') { const k = containerSize(equipRaw); if (!k) problem(line, 'equipment_bad', { value: equipRaw }); return k; }
      if (o.mode === 'FTL') return equipRaw.toUpperCase().replace(/[\s'’"._-]+/g, '').slice(0, 40) || null;
      return null;
    })();

    if (type === 'rate') {
      const origin = get('origin') ? place('origin', get('origin')) : (problem(line, 'origin_empty'), null);
      const dest = get('destination') ? place('destination', get('destination')) : (problem(line, 'destination_empty'), null);
      const amount = readNumber(get('rate'));
      if (amount == null || !(amount > 0)) problem(line, 'amount_bad', { value: get('rate') });
      const min = get('minimum') ? readNumber(get('minimum')) : null;
      if (get('minimum') && (min == null || !(min > 0))) problem(line, 'min_bad', { value: get('minimum') });
      let basis: LineBasis | null = null;
      const bRaw = get('basis');
      if (bRaw) {
        const b = basisOf(bRaw);
        if (!b || b === 'percent_of_freight' || !(BASES_BY_MODE[o.mode] as readonly string[]).includes(b)) problem(line, 'basis_bad', { value: bRaw, mode: o.mode, allowed: BASES_BY_MODE[o.mode].map((x) => x.replace('per_', 'per ')).join(', ') });
        else basis = b;
      } else if (DEFAULT_BASIS[o.mode]) basis = DEFAULT_BASIS[o.mode]!;
      else problem(line, 'basis_missing');
      let breakFrom: number | null = null, breakTo: number | null = null;
      if (o.mode === 'AIR') {
        breakFrom = get('break_from') ? readNumber(get('break_from')) : 0;
        if (breakFrom == null) { problem(line, 'break_bad', { value: get('break_from') }); }
        if (get('break_to')) { breakTo = readNumber(get('break_to')); if (breakTo == null) problem(line, 'break_bad', { value: get('break_to') }); else if (breakFrom != null && !(breakTo > breakFrom)) problem(line, 'break_range'); }
      }
      let transit: number | null = null;
      if (get('transit_days')) { const t = readNumber(get('transit_days')); if (t == null || !Number.isInteger(t) || t < 1 || t > 365) problem(line, 'transit_bad', { value: get('transit_days') }); else transit = t; }
      let routing: 'direct' | 'via_hub' | null = null, via: string | null = null;
      const rRaw = get('routing');
      if (rRaw) { const k = foldKey(rRaw); if (/^(direct|non stop|nonstop|مباشر)$/.test(k)) routing = 'direct'; else if (/^(via hub|via|transshipment|transhipment|عبر|ترانزيت)$/.test(k)) routing = 'via_hub'; else problem(line, 'routing_bad', { value: rRaw }); }
      if (get('via')) { routing = 'via_hub'; via = get('via').slice(0, 80); }
      if (currencyRaw && currencyRaw !== sheetCur) problem(line, 'currency_other', { value: currencyRaw, sheet: sheetCur });
      if (out.problems.length > before || section == null || origin == null || dest == null || amount == null || basis == null || breakFrom === null && o.mode === 'AIR') continue;
      const key = [section, origin, dest, equipment ?? '', get('label').toLowerCase(), get('carrier').toLowerCase(), breakFrom ?? ''].join('|');
      const dup = seen.get(key);
      if (dup !== undefined) { problem(line, 'duplicate', { other: String(dup) }); continue; }
      seen.set(key, line);
      rateLines.add(line);
      out.lines.push({
        lineNo: line, section, originLocode: origin, destLocode: dest, equipmentKey: equipment, basis, amount: round(amount, 4), minCharge: min != null && min > 0 ? round(min, 2) : null, breakFrom: o.mode === 'AIR' ? breakFrom : null, breakTo,
        transitDays: transit, label: get('label').slice(0, 120), carrier: get('carrier').slice(0, 120) || null, routing, viaPort: via, scope: get('scope').slice(0, 200) || null, note: get('note').slice(0, 300) || null,
      });
      continue;
    }

    // a surcharge, a border-crossing charge or a fee
    const label = get('label');
    if (!label) problem(line, 'label_missing');
    const isPct = basisOf(get('basis')) === 'percent_of_freight' || /%\s*$/.test(get('rate'));
    let basis: SurchargeBasisName | null = isPct ? 'percent_of_freight' : null;
    if (!isPct) {
      const bRaw = get('basis');
      if (bRaw) { basis = basisOf(bRaw); if (!basis) problem(line, 'surcharge_basis_bad', { value: bRaw }); }
      else if (type === 'border') basis = o.mode === 'FTL' ? 'per_truck' : 'per_shipment';
      else problem(line, 'surcharge_basis_missing');
    }
    const amount = readNumber(get('rate'));
    if (amount == null || amount < 0) problem(line, 'surcharge_amount_bad', { value: get('rate') });
    else if (basis === 'percent_of_freight' && amount > 100) problem(line, 'percent_range');
    if (type === 'border' && basis === 'percent_of_freight') problem(line, 'percent_border');
    if (type === 'border' && o.mode !== 'FTL' && o.mode !== 'LTL') problem(line, 'border_mode');
    const cur = basis === 'percent_of_freight' ? null : (currencyRaw || sheetCur);
    if (cur && cur !== sheetCur && section === 'freight') problem(line, 'currency_other', { value: cur, sheet: sheetCur });
    const countries = (['from_country', 'to_country'] as const).map((c) => {
      const raw = get(c);
      if (!raw) return null;
      const cc = raw.trim().toUpperCase();
      if (!(GCC_COUNTRIES as readonly string[]).includes(cc)) { problem(line, 'country_bad', { value: raw }); return null; }
      return cc;
    });
    const oRaw = get('origin'), dRaw = get('destination');
    const sOrigin = oRaw && !/^(all|any|\*|-)$/i.test(oRaw) ? place('origin', oRaw) : null;
    const sDest = dRaw && !/^(all|any|\*|-)$/i.test(dRaw) ? place('destination', dRaw) : null;
    const aRaw = get('applies_to');
    let appliesLineNo: number | null = null;
    if (aRaw && !/^(all|any|\*|الكل)$/i.test(aRaw)) {
      const n = readNumber(aRaw);
      if (n == null || !Number.isInteger(n) || !rateRows.has(n)) problem(line, 'applies_bad', { value: aRaw });
      else appliesLineNo = n;
    }
    if (out.problems.length > before || section == null || basis == null || amount == null) continue;
    const s: ParsedSurcharge = {
      lineNo: line, kind: type, section, appliesTo: appliesLineNo == null ? 'all' : 'line', appliesLineNo, label: label.slice(0, 120), amount: round(amount, 4), basis, currency: cur, fromCountry: countries[0] ?? null, toCountry: countries[1] ?? null,
      originLocode: sOrigin, destLocode: sDest, equipmentKey: equipment, note: get('note').slice(0, 300) || null,
    };
    wants.push({ s, line, raw: aRaw });
  }
  // a surcharge that applies to a line which was left out is left out too (it would otherwise price the wrong thing)
  for (const w of wants) {
    if (w.s.appliesLineNo != null && !rateLines.has(w.s.appliesLineNo)) { problem(w.line, 'applies_left_out', { value: String(w.s.appliesLineNo) }); continue; }
    out.surcharges.push(w.s);
  }
  out.problems.sort((a, b) => a.line - b.line);
  return out;
}

// ───────────────────────── templates ─────────────────────────

const HEADER = 'type,origin,destination,equipment,basis,rate,minimum,break_from_kg,break_to_kg,transit_days,label,carrier,routing,scope,section,applies_to,currency,from_country,to_country,note';
const row = (v: Partial<Record<string, string>>): string => HEADER.split(',').map((c) => { const x = v[c] ?? ''; return /[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x; }).join(',');
/** A starting file per mode: the column names and a few example rows a person overwrites (the places are examples, not rates anyone is claiming). */
export function templateCsv(mode: SheetMode): string {
  const rows: string[] = [HEADER];
  switch (mode) {
    case 'FCL':
      rows.push(row({ type: 'rate', origin: 'Shanghai', destination: 'QAHMD', equipment: '40HC', basis: 'per container', rate: '2400', transit_days: '24', label: 'Ocean freight', carrier: 'Example Line' }));
      rows.push(row({ type: 'rate', origin: 'Shanghai', destination: 'QAHMD', equipment: '20GP', basis: 'per container', rate: '1500', transit_days: '24', label: 'Ocean freight' }));
      rows.push(row({ type: 'surcharge', origin: 'Shanghai', destination: 'QAHMD', basis: 'per container', rate: '120', label: 'BAF', applies_to: 'all' }));
      rows.push(row({ type: 'fee', basis: 'per shipment', rate: '45', label: 'Documentation', section: 'origin' }));
      break;
    case 'LCL':
      rows.push(row({ type: 'rate', origin: 'Shanghai', destination: 'QAHMD', basis: 'per cbm', rate: '38', minimum: '60', transit_days: '30', label: 'LCL freight' }));
      rows.push(row({ type: 'surcharge', basis: 'per cbm', rate: '6', label: 'THC', section: 'destination' }));
      rows.push(row({ type: 'fee', basis: 'per shipment', rate: '35', label: 'Documentation' }));
      break;
    case 'AIR':
      rows.push(row({ type: 'rate', origin: 'Frankfurt', destination: 'DOH', basis: 'per kg', rate: '6.80', minimum: '150', break_from_kg: '0', break_to_kg: '45', transit_days: '2', label: 'Air freight' }));
      rows.push(row({ type: 'rate', origin: 'Frankfurt', destination: 'DOH', basis: 'per kg', rate: '5.90', break_from_kg: '45', break_to_kg: '100', label: 'Air freight' }));
      rows.push(row({ type: 'rate', origin: 'Frankfurt', destination: 'DOH', basis: 'per kg', rate: '5.10', break_from_kg: '100', label: 'Air freight' }));
      rows.push(row({ type: 'surcharge', basis: 'per kg', rate: '0.85', label: 'Fuel surcharge' }));
      rows.push(row({ type: 'surcharge', basis: 'per kg', rate: '0.12', label: 'Security surcharge' }));
      break;
    case 'FTL':
      rows.push(row({ type: 'rate', origin: 'Dammam', destination: 'Doha', equipment: 'Tautliner', basis: 'per truck', rate: '3400', transit_days: '3', label: 'Road freight' }));
      rows.push(row({ type: 'border', basis: 'per truck', rate: '250', label: 'Salwa border crossing', from_country: 'SA', to_country: 'QA' }));
      rows.push(row({ type: 'surcharge', basis: 'per shipment', rate: '120', label: 'Fuel' }));
      break;
    case 'LTL':
      rows.push(row({ type: 'rate', origin: 'Dammam', destination: 'Doha', basis: 'per kg', rate: '0.42', minimum: '500', transit_days: '4', label: 'Part load per kg' }));
      rows.push(row({ type: 'rate', origin: 'Dammam', destination: 'Riyadh', basis: 'per pallet', rate: '135', label: 'Part load per pallet' }));
      rows.push(row({ type: 'border', basis: 'per shipment', rate: '120', label: 'GCC border crossing', from_country: 'SA', to_country: 'QA' }));
      break;
  }
  return `${rows.join('\n')}\n`;
}
