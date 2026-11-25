import { createHash } from 'node:crypto';
import readXlsx, { readSheetNames } from 'read-excel-file/node';
import { withTenant, type Db } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { WorkflowError } from '../jobs.ts';
import { parseCsv } from '../sales/text.ts';
import { CURRENCIES } from '../sales/quotes.ts';
import type { PortResolver } from './ports.ts';

/**
 * The company's own rate sheets, from Excel or CSV, in the same three steps as the client import: (1) read the file and suggest which column is which (a sheet is chosen first
 * in a workbook), (2) a validation report for every row, written before anything is saved, (3) save the rows that passed. MARSA ships no rate and fetches none: a quote built
 * later points at a line of a sheet imported here. A rate with no valid date is kept but said to have none; a row that cannot be read is reported and skipped.
 */
export type Dataset = 'rates' | 'surcharges';
export const RATE_FIELDS = ['mode', 'origin_port', 'destination_port', 'container_type', 'amount', 'currency', 'minimum', 'transit_days', 'carrier', 'valid_from', 'valid_to', 'notes', 'basis', 'break_from_kg', 'via'] as const;
/** Every mode a sheet can price: sea (FCL, LCL), air (AIR: weight breaks), road (FTL per truck, LTL per kg, pallet or CBM). */
export type Mode = 'FCL' | 'LCL' | 'AIR' | 'FTL' | 'LTL';
export const MODES: readonly Mode[] = ['FCL', 'LCL', 'AIR', 'FTL', 'LTL'];
export const modeOf = (raw: string): Mode | null => { const m = raw.toUpperCase().replace(/[^A-Z]/g, ''); return m.startsWith('FCL') ? 'FCL' : m.startsWith('LCL') ? 'LCL' : m === 'AIR' || m.startsWith('AIRFREIGHT') || m.startsWith('AIRCARGO') ? 'AIR' : m === 'FTL' || m.startsWith('FULLTRUCK') ? 'FTL' : m === 'LTL' || m.startsWith('LESSTHANTRUCK') ? 'LTL' : null; };
export const SURCHARGE_FIELDS = ['code', 'name', 'section', 'basis', 'amount', 'currency', 'mode', 'origin_port', 'destination_port', 'container_type', 'valid_from', 'valid_to', 'via'] as const;
export const FIELDS: Record<Dataset, readonly string[]> = { rates: RATE_FIELDS, surcharges: SURCHARGE_FIELDS };
export type Mapping = Record<string, number>;
export interface Table { headers: string[]; rows: string[][]; sheet: string | null }
export interface Defaults { mode?: Mode | null; currency?: string | null; basis?: string | null; section?: string | null }
export const MAX_ROWS = 20000;

const SYN: Record<string, RegExp> = {
  mode: /^(mode|service|shipment type|load type|fcl\/lcl|fcl ?\/ ?lcl|نوع الشحن)$/i,
  origin_port: /^(pol|port of loading|origin|origin port|from|load port|loading port|ميناء الشحن|من)$/i,
  destination_port: /^(pod|port of discharge|destination|destination port|to|discharge port|ميناء التفريغ|إلى|الى)$/i,
  container_type: /^(equipment|container|container type|cntr|size|size\/type|type|equip|حجم الحاوية)$/i,
  amount: /^(rate|amount|price|freight|ocean freight|o\/f|all[- ]?in|total|cost|السعر|المبلغ)$/i,
  currency: /^(currency|curr|ccy|cur|العملة)$/i,
  minimum: /^(min|m|minimum|min\.? charge|minimum charge|الحد الأدنى)$/i,
  transit_days: /^(transit|transit time|transit days|tt|days|مدة العبور)$/i,
  carrier: /^(carrier|line|shipping line|liner|service provider|الناقل|الخط)$/i,
  valid_from: /^(valid from|effective|effective date|from date|start|valid_from|يبدأ من)$/i,
  valid_to: /^(valid to|valid until|expiry|expires|expiry date|until|end|validity|valid_to|ينتهي في)$/i,
  notes: /^(notes?|remarks?|comments?|ملاحظات)$/i,
  break_from_kg: /^(break|weight break|from kg|from weight|min weight|min kg|break kg|weight from|break from kg)$/i,
  via: /^(via|routing|route|t\/s|ts port|t\/s port|transshipment|transhipment|transshipment port|transhipment port|transit port|ميناء الترانزيت|عبر)$/i,
  code: /^(code|charge code|surcharge code|رمز)$/i,
  name: /^(name|charge|charge name|surcharge|description|desc|item|البند|الوصف)$/i,
  section: /^(section|applies to|group|category|type of charge|القسم)$/i,
  basis: /^(basis|unit|per|calc|calculation|rate basis|rate per|charged per|الوحدة|أساس)$/i,
};

const sheetOf = (name: string | null) => name ?? '';
export async function sheetNames(bytes: Uint8Array, filename: string): Promise<string[]> {
  if (!/\.xlsx$/i.test(filename)) return [];
  return readSheetNames(Buffer.from(bytes)).catch(() => { throw new WorkflowError('invalid', 'That file could not be read as an Excel workbook (.xlsx).'); });
}

export async function parseRateTable(bytes: Uint8Array, filename: string, sheet?: string | null): Promise<Table> {
  let grid: string[][];
  let used: string | null = null;
  if (/\.xlsx$/i.test(filename)) {
    const names = await sheetNames(bytes, filename);
    used = sheet && names.includes(sheet) ? sheet : (names[0] ?? null);
    if (sheet && !names.includes(sheet)) throw new WorkflowError('invalid', `The workbook has no sheet called “${sheet}”. Sheets: ${names.join(', ')}.`);
    const rows = await readXlsx(Buffer.from(bytes), used ? { sheet: used } : undefined).catch(() => { throw new WorkflowError('invalid', 'That sheet could not be read.'); });
    grid = rows.map((r) => r.map((c) => (c == null ? '' : c instanceof Date ? c.toISOString().slice(0, 10) : String(c))));
  } else if (/\.(csv|txt|tsv)$/i.test(filename)) {
    grid = parseCsv(new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, ''));
  } else throw new WorkflowError('invalid', 'Upload an Excel (.xlsx) or CSV file.');
  grid = grid.filter((r) => r.some((c) => String(c ?? '').trim()));
  if (grid.length < 2) throw new WorkflowError('invalid', 'The sheet needs a header row and at least one rate.');
  if (grid.length - 1 > MAX_ROWS) throw new WorkflowError('invalid', `That sheet has ${grid.length - 1} rows; the limit is ${MAX_ROWS}. Split it.`);
  const headers = grid[0]!.map((h) => String(h ?? '').trim()).slice(0, 60);
  return { headers, rows: grid.slice(1).map((r) => headers.map((_, i) => String(r[i] ?? '').trim())), sheet: sheetOf(used) || null };
}

export function suggestMapping(dataset: Dataset, headers: string[]): Mapping {
  const m: Mapping = {};
  for (const f of FIELDS[dataset]) { const i = headers.findIndex((h, idx) => SYN[f]?.test(h.trim()) && !Object.values(m).includes(idx)); if (i >= 0) m[f] = i; }
  return m;
}

// ── normalising a cell ──
const AR = '٠١٢٣٤٥٦٧٨٩';
export const portKey = (s: string): string => s.normalize('NFKC').toLowerCase().replace(/[٠-٩]/g, (d) => String(AR.indexOf(d))).replace(/\b(port|of|the|seaport|terminal)\b/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
/** "Jebel Ali, AE" gives the port and the country; "Jebel Ali" gives the port only. */
export function splitPort(raw: string): { port: string; country: string | null } {
  const m = /^(.*?)[,(/ -]+([A-Za-z]{2})\)?$/.exec(raw.trim());
  return m && m[1]!.trim().length >= 2 ? { port: m[1]!.trim(), country: m[2]!.toUpperCase() } : { port: raw.trim(), country: null };
}
export function normContainer(raw: string | null | undefined): string | null {
  const s = (raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!s) return null;
  if (/^(20|20FT|20DC|20GP|20ST|20STD|20FEET)$/.test(s)) return '20GP';
  if (/^(40|40FT|40DC|40GP|40ST|40STD|40FEET)$/.test(s)) return '40GP';
  if (/^(40HC|40HQ|40HIGHCUBE|40FTHC)$/.test(s)) return '40HC';
  if (/^(45HC|45HQ)$/.test(s)) return '45HC';
  if (/^(20RF|20REEFER|20RE)$/.test(s)) return '20RF';
  if (/^(40RF|40RH|40REEFER|40RE)$/.test(s)) return '40RF';
  return s;
}
export function parseNumber(raw: string): number | null {
  let s = raw.trim().replace(/[٠-٩]/g, (d) => String(AR.indexOf(d))).replace(/[\s'’]/g, '').replace(/[A-Za-z$€£]+$/, '').replace(/^[A-Za-z$€£]+/, '');
  if (!s) return null;
  if (/^\d{1,3}(\.\d{3})+,\d+$/.test(s)) s = s.replace(/\./g, '').replace(',', '.'); // 1.250,50
  else s = s.replace(/,(?=\d{3}(\D|$))/g, '').replace(',', '.');   // 1,250.50 or 12,5
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
/** 2026-12-31, 31/12/2026 (day first, as written in the Gulf), 31-Dec-2026, 31 Dec 2026. */
export function parseDay(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  const ok = (y: number, mo: number, d: number) => { const dt = new Date(Date.UTC(y, mo - 1, d)); return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d ? `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null; };
  if (m) return ok(+m[1]!, +m[2]!, +m[3]!);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(t);
  if (m) return ok(m[3]!.length === 2 ? 2000 + +m[3]! : +m[3]!, +m[2]!, +m[1]!);
  m = /^(\d{1,2})[ -]([A-Za-z]{3})[a-z]*[ -,]*(\d{2}|\d{4})$/.exec(t);
  const mon = m ? ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(m[2]!.toLowerCase()) : -1;
  return m && mon >= 0 ? ok(m[3]!.length === 2 ? 2000 + +m[3]! : +m[3]!, mon + 1, +m[1]!) : null;
}
const ROAD_BASIS: Record<string, string> = { truck: 'per_truck', 'per truck': 'per_truck', trip: 'per_truck', 'per trip': 'per_truck', ftl: 'per_truck', kg: 'per_kg', kgs: 'per_kg', 'per kg': 'per_kg', pallet: 'per_pallet', pallets: 'per_pallet', 'per pallet': 'per_pallet', plt: 'per_pallet', cbm: 'per_cbm', 'per cbm': 'per_cbm', m3: 'per_cbm', 'per m3': 'per_cbm' };
const BASIS: Record<string, string> = { kg: 'per_kg', 'per kg': 'per_kg', 'per kgs': 'per_kg', pallet: 'per_pallet', 'per pallet': 'per_pallet', truck: 'per_truck', 'per truck': 'per_truck', trip: 'per_truck', 'per trip': 'per_truck', container: 'per_container', 'per container': 'per_container', cntr: 'per_container', ctr: 'per_container', 'per cntr': 'per_container', teu: 'per_container', cbm: 'per_cbm', 'per cbm': 'per_cbm', 'w/m': 'per_cbm', wm: 'per_cbm', 'per w/m': 'per_cbm', ton: 'per_cbm', bl: 'per_bl', 'b/l': 'per_bl', 'per b/l': 'per_bl', 'per bl': 'per_bl', shipment: 'per_shipment', 'per shipment': 'per_shipment', flat: 'flat', 'lump sum': 'flat', lumpsum: 'flat', '%': 'percent_of_freight', percent: 'percent_of_freight', 'of freight': 'percent_of_freight', 'percent of freight': 'percent_of_freight', per_container: 'per_container', per_cbm: 'per_cbm', per_bl: 'per_bl', per_shipment: 'per_shipment', percent_of_freight: 'percent_of_freight' };
const SECTION: Record<string, string> = { origin: 'origin', 'origin local': 'origin', 'origin charges': 'origin', pol: 'origin', freight: 'freight', 'ocean freight': 'freight', destination: 'destination', 'destination charges': 'destination', pod: 'destination', 'destination local': 'destination', other: 'other' };

export interface RateRow { originCode: string | null; destinationCode: string | null; mode: Mode; originPort: string; originKey: string; originCountry: string | null; destinationPort: string; destinationKey: string; destinationCountry: string | null; containerType: string | null; basis: string | null; breaks: Array<{ fromKg: number; ratePerKg: number }> | null; amount: number; currency: string; minimum: number | null; transitDays: number | null; carrier: string | null; validFrom: string | null; validTo: string | null; notes: string | null; /** from the sheet only: direct, or via a transshipment port (the port as written and as resolved) */ routing: 'direct' | 'via_hub' | null; viaPort: string | null; viaCode: string | null; line: number }
export interface SurchargeRow { originCode: string | null; destinationCode: string | null; code: string; name: string; section: 'origin' | 'freight' | 'destination' | 'other'; basis: string; amount: number; currency: string | null; applies: 'cross_border' | null; mode: Mode | null; originKey: string | null; destinationKey: string | null; containerType: string | null; validFrom: string | null; validTo: string | null; /** a surcharge that applies only when the rate is routed via this hub */ viaCode: string | null; line: number }
export interface RowReport { line: number; status: 'ok' | 'warn' | 'skip'; messages: string[] }
export interface UncertainPort { raw: string; rows: number; suggestions: Array<{ code: string; country: string; name: string; score: number }> }
export interface Report<T> { ports: UncertainPort[]; dataset: Dataset; total: number; ok: number; warn: number; skip: number; rows: RowReport[]; accepted: T[]; problems: Array<{ message: string; rows: number }> }

export function validateRates(table: Table, mapping: Mapping, d: Defaults, today: string, ports?: PortResolver): Report<RateRow> {
  const unsure = new Map<string, UncertainPort>();
  need(mapping, ['origin_port', 'destination_port', 'amount'], table);
  if (mapping.mode === undefined && !d.mode) throw new WorkflowError('invalid', 'Choose the column that says the mode (FCL, LCL, AIR, FTL or LTL), or say which one this whole sheet is.');
  if (mapping.currency === undefined && !d.currency) throw new WorkflowError('invalid', 'Choose the currency column, or say the currency of the whole sheet.');
  const rep = run('rates', table, mapping, (cell, line, msgs): RateRow | null => {
    const mode = modeOf(cell('mode') || d.mode || '');
    if (!mode) { msgs.push(`Mode “${cell('mode')}” is not FCL, LCL, AIR, FTL or LTL: row skipped.`); return null; }
    const o = splitPort(cell('origin_port')), de = splitPort(cell('destination_port'));
    if (!o.port || !de.port) { msgs.push('Origin or destination port is empty: row skipped.'); return null; }
    const oc = portCode(ports, cell('origin_port'), msgs, unsure), dc = portCode(ports, cell('destination_port'), msgs, unsure);
    const amount = parseNumber(cell('amount'));
    if (amount == null || !(amount > 0)) { msgs.push(`The rate “${cell('amount')}” is not a number above zero: row skipped.`); return null; }
    const currency = (cell('currency') || d.currency || '').toUpperCase().trim();
    if (!/^[A-Z]{3}$/.test(currency)) { msgs.push(`Currency “${cell('currency')}” is not a 3-letter code: row skipped.`); return null; }
    if (!CURRENCIES.includes(currency)) msgs.push(`Currency ${currency} has no exchange rate in MARSA's list: it can be shown, but not compared with other currencies until a rate is added.`);
    const ct = mode === 'FTL' || mode === 'LTL' ? (cell('container_type').toUpperCase().replace(/[^A-Z0-9]/g, '') || null) : normContainer(cell('container_type'));
    if (mode === 'FCL' && !ct) msgs.push('No container type: this rate will apply to any container type.');
    if (mode === 'FTL' && !ct) msgs.push('No truck type: this rate will apply to any truck type.');
    // Road: how the rate is charged. FTL is per truck unless the sheet says otherwise; LTL has no default, a row that does not say is not guessed.
    const basisRaw = (cell('basis') || d.basis || '').toLowerCase().trim();
    const roadBasis = ROAD_BASIS[basisRaw] ?? null;
    let basis: string | null = null;
    if (mode === 'FTL') { basis = roadBasis ?? 'per_truck'; if (basis !== 'per_truck') { msgs.push(`A full-truck rate is charged per truck; “${cell('basis')}” is not: row skipped.`); return null; } }
    if (mode === 'LTL') { if (!roadBasis || roadBasis === 'per_truck') { msgs.push(`A part-load rate is charged per kg, per pallet or per CBM; “${cell('basis')}” is not understood: row skipped.`); return null; } basis = roadBasis; }
    // Air: the rate is per kg from a weight break (kg). A row with no break starts at 0 kg.
    let fromKg: number | null = null;
    if (mode === 'AIR') {
      fromKg = cell('break_from_kg') ? parseNumber(cell('break_from_kg')) : 0;
      if (fromKg == null || fromKg < 0) { msgs.push(`Weight break “${cell('break_from_kg')}” is not a weight in kg: row skipped.`); return null; }
    }
    const min = cell('minimum') ? parseNumber(cell('minimum')) : null;
    if (cell('minimum') && (min == null || min <= 0)) msgs.push(`Minimum “${cell('minimum')}” is not a number: ignored.`);
    const tt = cell('transit_days') ? parseNumber(cell('transit_days')) : null;
    if (cell('transit_days') && (tt == null || tt <= 0 || tt > 200 || !Number.isInteger(tt))) msgs.push(`Transit “${cell('transit_days')}” is not a number of days: ignored.`);
    const vf = cell('valid_from') ? parseDay(cell('valid_from')) : null, vt = cell('valid_to') ? parseDay(cell('valid_to')) : null;
    if (cell('valid_from') && !vf) msgs.push(`Valid-from “${cell('valid_from')}” is not a date: ignored.`);
    if (cell('valid_to') && !vt) msgs.push(`Valid-to “${cell('valid_to')}” is not a date: ignored.`);
    if (vf && vt && vt < vf) { msgs.push('Valid-to is before valid-from: row skipped.'); return null; }
    if (vt && vt < today) msgs.push(`This rate expired on ${vt}: kept, but it will not be used.`);
    if (!vt) msgs.push('No end date: it is treated as valid until the sheet says otherwise.');
    return { originCode: oc, destinationCode: dc, mode, originPort: o.port, originKey: portKey(o.port), originCountry: o.country, destinationPort: de.port, destinationKey: portKey(de.port), destinationCountry: de.country, containerType: ct, basis, breaks: mode === 'AIR' ? [{ fromKg: fromKg!, ratePerKg: amount }] : null, amount, currency, minimum: min != null && min > 0 ? min : null, transitDays: tt != null && Number.isInteger(tt) && tt > 0 && tt <= 200 ? tt : null, carrier: cell('carrier') || null, validFrom: vf, validTo: vt, notes: cell('notes').slice(0, 300) || null, ...routingOf(cell('via'), ports, msgs, unsure), line };
  });
  return { ...rep, ports: [...unsure.values()] };
}

export function validateSurcharges(table: Table, mapping: Mapping, d: Defaults, today: string, ports?: PortResolver): Report<SurchargeRow> {
  const unsure = new Map<string, UncertainPort>();
  need(mapping, ['amount'], table);
  if (mapping.name === undefined && mapping.code === undefined) throw new WorkflowError('invalid', 'Choose the column that names the charge (name or code).');
  if (mapping.basis === undefined && !d.basis) throw new WorkflowError('invalid', 'Choose the basis column (per container, per cbm, per B/L, a percentage...), or say the basis of the whole sheet.');
  const rep = run('surcharges', table, mapping, (cell, line, msgs): SurchargeRow | null => {
    const name = (cell('name') || cell('code')).slice(0, 120), code = (cell('code') || cell('name')).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20) || 'CHG';
    if (!name) { msgs.push('No name or code: row skipped.'); return null; }
    const basisRaw = (cell('basis') || d.basis || '').toLowerCase().trim();
    const basis = BASIS[basisRaw] ?? (/%$/.test(cell('amount').trim()) ? 'percent_of_freight' : null);
    if (!basis) { msgs.push(`Basis “${cell('basis')}” is not understood (per container, per cbm, per B/L, per shipment, flat, or a percentage of freight): row skipped.`); return null; }
    const amount = parseNumber(cell('amount'));
    if (amount == null || amount < 0) { msgs.push(`The amount “${cell('amount')}” is not a number: row skipped.`); return null; }
    if (basis === 'percent_of_freight' && amount > 100) { msgs.push('A percentage above 100 is probably a mistake: row skipped.'); return null; }
    const currency = basis === 'percent_of_freight' ? null : (cell('currency') || d.currency || '').toUpperCase().trim();
    if (basis !== 'percent_of_freight' && !/^[A-Z]{3}$/.test(currency ?? '')) { msgs.push(`Currency “${cell('currency')}” is not a 3-letter code: row skipped.`); return null; }
    const section = SECTION[(cell('section') || d.section || 'freight').toLowerCase().trim()] ?? (/border|cross[- ]?border|حدود/i.test(cell('section') || d.section || '') ? 'other' : null);
    if (!section) { msgs.push(`Section “${cell('section')}” is not origin, freight or destination: row skipped.`); return null; }
    const smode = cell('mode') ? modeOf(cell('mode')) : null;
    if (cell('mode') && !smode) { msgs.push(`Mode “${cell('mode')}” is not FCL, LCL, AIR, FTL or LTL: row skipped.`); return null; }
    // A border charge (GCC road lanes) is a sheet line that applies only when the lane crosses a border: its section says so ("border" / "cross-border").
    const crossBorder = /border|cross[- ]?border|customs crossing|حدود/i.test(cell('section') || d.section || '');
    const vf = cell('valid_from') ? parseDay(cell('valid_from')) : null, vt = cell('valid_to') ? parseDay(cell('valid_to')) : null;
    if (vt && vt < today) msgs.push(`Expired on ${vt}: kept, but it will not be used.`);
    const soc = cell('origin_port') ? portCode(ports, cell('origin_port'), msgs, unsure) : null, sdc = cell('destination_port') ? portCode(ports, cell('destination_port'), msgs, unsure) : null;
    return { originCode: soc, destinationCode: sdc, code, name, section: section as SurchargeRow['section'], basis, amount, currency, applies: crossBorder ? 'cross_border' : null, mode: smode, originKey: cell('origin_port') ? portKey(splitPort(cell('origin_port')).port) : null, destinationKey: cell('destination_port') ? portKey(splitPort(cell('destination_port')).port) : null, containerType: normContainer(cell('container_type')), validFrom: vf, validTo: vt, viaCode: cell('via') ? portCode(ports, cell('via'), msgs, unsure) : null, line };
  });
  return { ...rep, ports: [...unsure.values()] };
}

/** The routing a sheet line states: "direct" (or nothing / a dash) is direct only when it SAYS so; a port is via that hub (kept as written and resolved; an unknown port is put to a person, never guessed). Blank says nothing. */
function routingOf(raw: string, ports: PortResolver | undefined, msgs: string[], unsure: Map<string, UncertainPort>): { routing: 'direct' | 'via_hub' | null; viaPort: string | null; viaCode: string | null } {
  const t = raw.trim();
  if (!t) return { routing: null, viaPort: null, viaCode: null };
  if (/^(direct|non[- ]?stop|مباشر)$/i.test(t)) return { routing: 'direct', viaPort: null, viaCode: null };
  return { routing: 'via_hub', viaPort: t.slice(0, 100), viaCode: portCode(ports, t, msgs, unsure) };
}

/** The UN/LOCODE of a port cell: known (alias, code or reference name), or uncertain (noted on the row, collected for a person to confirm). Without a resolver: none. */
function portCode(ports: PortResolver | undefined, raw: string, msgs: string[], unsure: Map<string, UncertainPort>): string | null {
  if (!ports) return null;
  const r = ports.resolve(raw);
  if (r.status === 'known') return r.code;
  if (r.status === 'uncertain') {
    msgs.push(`Port “${raw}” is not recognised: confirm which port it is before importing.`);
    const u = unsure.get(raw) ?? { raw, rows: 0, suggestions: r.suggestions };
    u.rows++; unsure.set(raw, u);
  }
  return null;
}

function need(mapping: Mapping, fields: string[], table: Table) {
  for (const f of fields) if (mapping[f] === undefined || mapping[f]! < 0 || mapping[f]! >= table.headers.length) throw new WorkflowError('invalid', `Choose which column holds “${f.replace('_', ' ')}”.`);
  const used = Object.values(mapping);
  if (new Set(used).size !== used.length) throw new WorkflowError('invalid', 'One column cannot be two things. Check the column choices.');
}
function run<T>(dataset: Dataset, table: Table, mapping: Mapping, one: (cell: (f: string) => string, line: number, msgs: string[]) => T | null): Report<T> {
  const rows: RowReport[] = [], accepted: T[] = [];
  const tally = new Map<string, number>();
  table.rows.forEach((r, i) => {
    const line = i + 2;
    const msgs: string[] = [];
    const out = one((f) => (mapping[f] === undefined ? '' : (r[mapping[f]!] ?? '').trim()), line, msgs);
    if (out) accepted.push(out);
    for (const m of msgs) tally.set(m.replace(/“[^”]*”/g, '“…”').replace(/\d{4}-\d{2}-\d{2}/, 'DATE'), (tally.get(m.replace(/“[^”]*”/g, '“…”').replace(/\d{4}-\d{2}-\d{2}/, 'DATE')) ?? 0) + 1);
    rows.push({ line, status: !out ? 'skip' : msgs.length ? 'warn' : 'ok', messages: msgs });
  });
  return { ports: [], dataset, total: rows.length, ok: rows.filter((x) => x.status === 'ok').length, warn: rows.filter((x) => x.status === 'warn').length, skip: rows.filter((x) => x.status === 'skip').length, rows, accepted, problems: [...tally].map(([message, n]) => ({ message, rows: n })).sort((a, b) => b.rows - a.rows) };
}

/**
 * An air sheet in the wizard has one row per lane per weight break (the break in kg and the rate per kg); the rows of a lane (same ports, carrier, currency and validity) become ONE rate line
 * with its breaks, the lowest break's rate as the headline amount and the first row's minimum charge. Rows of other modes pass through unchanged.
 */
export function groupAirBreaks(rows: RateRow[]): RateRow[] {
  const out: RateRow[] = [], air = new Map<string, RateRow>();
  for (const r of rows) {
    if (r.mode !== 'AIR') { out.push(r); continue; }
    const key = [r.originKey, r.destinationKey, r.carrier ?? '', r.currency, r.validFrom ?? '', r.validTo ?? ''].join('|');
    const head = air.get(key);
    if (!head) { const h = { ...r, breaks: [...(r.breaks ?? [])] }; air.set(key, h); out.push(h); continue; }
    if (r.breaks) head.breaks = [...(head.breaks ?? []), ...r.breaks];
    if (head.minimum == null && r.minimum != null) head.minimum = r.minimum;
  }
  for (const h of air.values()) {
    h.breaks = (h.breaks ?? []).sort((a, b) => a.fromKg - b.fromKg).filter((b, i, all) => i === 0 || b.fromKg !== all[i - 1]!.fromKg);
    h.amount = h.breaks[0]?.ratePerKg ?? h.amount;
  }
  return out;
}

export interface SheetMeta { partnerId: string; name: string; label: string; kind: 'contract' | 'spot'; sourceNote?: string | null; validFrom?: string | null; validTo?: string | null; currency?: string | null }
const hashOf = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** Saves the accepted rates as a new rate sheet; a newer sheet from the same partner and name supersedes the older one (kept for history). */
export async function commitRates(db: Db, tenantId: string, meta: SheetMeta, report: Report<RateRow>, bytes: Uint8Array, actor: string): Promise<{ id: string; rates: number; supersedes: string | null }> {
  if (!report.accepted.length) throw new WorkflowError('invalid', 'Nothing to import: no row passed.');
  if (report.ports.length) throw new WorkflowError('conflict', `Confirm these ports first: ${report.ports.map((p) => p.raw).join(', ')}. MARSA does not guess a port.`);
  if (meta.name.trim().length < 2 || !meta.label.trim()) throw new WorkflowError('invalid', 'Name the sheet and give its version or date.');
  for (const d of [meta.validFrom, meta.validTo]) if (d && !parseDay(d)) throw new WorkflowError('invalid', 'A validity date should look like 2026-12-31.');
  return withTenant(db, tenantId, async (tx) => {
    const lines = groupAirBreaks(report.accepted);
    const sha = hashOf(bytes);
    if ((await tx.query(`SELECT 1 FROM rate_sheet WHERE file_sha256 = $1`, [sha])).rows[0]) throw new WorkflowError('conflict', 'This exact file was already imported.');
    if (!(await tx.query(`SELECT 1 FROM freight_partner WHERE id = $1`, [meta.partnerId])).rows[0]) throw new WorkflowError('invalid', 'Choose the freight partner these rates belong to.');
    const prev = (await tx.query(`SELECT id, label FROM rate_sheet WHERE partner_id = $1 AND lower(name) = lower($2) AND status = 'active'`, [meta.partnerId, meta.name.trim()])).rows[0];
    if (prev) await tx.query(`UPDATE rate_sheet SET status = 'superseded' WHERE id = $1`, [prev.id]);
    const id = (await tx.query(`INSERT INTO rate_sheet (tenant_id, partner_id, name, label, kind, source_note, file_sha256, valid_from, valid_to, currency, rate_rows, uploaded_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [meta.partnerId, meta.name.trim(), meta.label.trim(), meta.kind, meta.sourceNote?.slice(0, 300) ?? null, sha, meta.validFrom ?? null, meta.validTo ?? null, meta.currency ?? null, lines.length, actor])).rows[0].id as string;
    for (const r of lines) await tx.query(
      `INSERT INTO rate_line (tenant_id, sheet_id, mode, origin_port, origin_key, origin_country, destination_port, destination_key, destination_country, container_type, amount, currency, minimum, transit_days, carrier, valid_from, valid_to, notes, source_line, origin_code, destination_code, basis, breaks, routing, via_port, via_code)
       VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25)`,
      [id, r.mode, r.originPort, r.originKey, r.originCountry, r.destinationPort, r.destinationKey, r.destinationCountry, r.containerType, r.amount, r.currency, r.minimum, r.transitDays, r.carrier, r.validFrom, r.validTo, r.notes, r.line, r.originCode, r.destinationCode, r.basis, r.breaks ? JSON.stringify(r.breaks) : null, r.routing, r.viaPort, r.viaCode]);
    await audit(tx, { actor, action: 'rates.sheet_imported', entity: 'rate_sheet', entityId: id, data: { name: meta.name, label: meta.label, rates: lines.length, skipped: report.skip, supersedes: prev?.label ?? null } });
    return { id, rates: lines.length, supersedes: (prev?.label as string | undefined) ?? null };
  });
}

/** Attaches surcharges to an existing sheet (once: a changed list is a new sheet version). */
export async function commitSurcharges(db: Db, tenantId: string, sheetId: string, report: Report<SurchargeRow>, actor: string): Promise<{ surcharges: number }> {
  if (!report.accepted.length) throw new WorkflowError('invalid', 'Nothing to import: no row passed.');
  if (report.ports.length) throw new WorkflowError('conflict', `Confirm these ports first: ${report.ports.map((p) => p.raw).join(', ')}. MARSA does not guess a port.`);
  return withTenant(db, tenantId, async (tx) => {
    const s = (await tx.query(`SELECT id, surcharge_rows, status FROM rate_sheet WHERE id = $1 FOR UPDATE`, [sheetId])).rows[0];
    if (!s) throw new WorkflowError('not_found', 'Not found.');
    if (s.surcharge_rows > 0) throw new WorkflowError('conflict', 'This sheet already has surcharges. Import a new version of the whole sheet instead.');
    for (const r of report.accepted) await tx.query(
      `INSERT INTO rate_surcharge (tenant_id, sheet_id, code, name, section, basis, amount, currency, mode, origin_key, destination_key, container_type, valid_from, valid_to, source_line, origin_code, destination_code, applies, via_code) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)`,
      [sheetId, r.code, r.name, r.section, r.basis, r.amount, r.currency, r.mode, r.originKey, r.destinationKey, r.containerType, r.validFrom, r.validTo, r.line, r.originCode, r.destinationCode, r.applies, r.viaCode]);
    await tx.query(`UPDATE rate_sheet SET surcharge_rows = $2 WHERE id = $1`, [sheetId, report.accepted.length]);
    await audit(tx, { actor, action: 'rates.surcharges_imported', entity: 'rate_sheet', entityId: sheetId, data: { surcharges: report.accepted.length, skipped: report.skip } });
    return { surcharges: report.accepted.length };
  });
}
