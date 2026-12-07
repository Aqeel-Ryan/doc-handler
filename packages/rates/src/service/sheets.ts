import { isCurrencyCode, type Tx } from '@spot/db';
import { audit, canonicalCurrency, loadPortResolver } from '@spot/kernel';
import { placeName } from '@spot/sourcing/service';
import { parseSheetCsv, parseSheetGrid, type ParsedSheet, type SheetProblem } from '../parse.ts';
import { decodeBase64, MAX_XLSX_BYTES, readWorkbook, type SheetChoice, type WorkbookNote } from '../workbook.ts';
import { SHEET_MODES, type LineBasis, type Section, type SheetMode, type SheetStatus, type SurchargeBasisName, type SurchargeKind } from '../types.ts';
import { RatesError } from './errors.ts';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const bad = (m: string): never => { throw new RatesError('invalid', m); };

export interface SheetInput { name?: string; mode?: string; currency?: string; csv?: string; /** An Excel workbook (.xlsx) as base64, instead of `csv`; `sheet` is the sheet to read when it has more than one. */ xlsx?: string; sheet?: string; validFrom?: string | null; validTo?: string | null; note?: string | null }
export interface SheetView {
  id: string; name: string; mode: SheetMode; currency: string; validFrom: string; validTo: string | null; version: number; status: SheetStatus; note: string | null; createdBy: string; createdAt: string; activatedAt: string | null;
  lines: number; surcharges: number;
}
export interface PlaceView { code: string; name: string }
export interface LineView {
  id: string; lineNo: number; section: Section; origin: PlaceView; destination: PlaceView; equipmentKey: string | null; basis: LineBasis; amount: number; minCharge: number | null; breakFrom: number | null; breakTo: number | null;
  transitDays: number | null; label: string; carrier: string | null; routing: 'direct' | 'via_hub' | null; viaPort: string | null; scope: string | null; note: string | null;
}
export interface SurchargeView {
  id: string; lineNo: number; kind: SurchargeKind; section: Section; appliesTo: 'all' | 'line'; appliesLineNo: number | null; label: string; amount: number; basis: SurchargeBasisName; currency: string | null;
  fromCountry: string | null; toCountry: string | null; origin: PlaceView | null; destination: PlaceView | null; equipmentKey: string | null; note: string | null;
}
export interface SheetDetail extends SheetView { rateLines: LineView[]; surchargeLines: SurchargeView[] }

export interface PreviewResult {
  /** Data rows read from the file. */
  rows: number; lines: number; surcharges: number; problems: SheetProblem[];
  /** From a workbook: the sheet read, the row its column names are on, the merged ranges that were filled in, and what was skipped. Problem `line`s are the sheet's own Excel row numbers. */
  source?: { sheet: string; headerRow: number; mergedCells: string[]; notes: WorkbookNote[] };
  /** The version this upload would be, and the sheet it will replace once activated (null: a new name). */
  version: number; replaces: { id: string; version: number; status: SheetStatus } | null;
}

/** A workbook with more than one sheet and no `sheet` chosen: nothing is read; the person picks. */
export interface NeedsSheet { needsSheet: true; sheets: SheetChoice[] }

function cleanInput(i: SheetInput): { name: string; mode: SheetMode; currency: string; csv: string; xlsx: string | null; sheet: string | null; validFrom: string | null; validTo: string | null; note: string | null } {
  const name = String(i.name ?? '').trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 120) bad('Give the sheet a name (2 to 120 letters), for example “Shanghai FCL Q4”.');
  if (!(SHEET_MODES as readonly string[]).includes(String(i.mode))) bad('Choose the mode of the sheet: FCL, LCL, AIR, FTL or LTL.');
  const currency = canonicalCurrency(String(i.currency ?? ''));   // an unambiguous name (RMB, euro) is its code; a typed '$' is USD and dirham AED (decision 64); 'dollar' is still refused
  if (!/^[A-Z]{3}$/.test(currency) || !isCurrencyCode(currency)) bad('The currency is a 3-letter code such as USD or QAR, one of the standard currency codes.');
  const xlsx = i.xlsx ? String(i.xlsx) : null;
  const csv = xlsx ? '' : String(i.csv ?? '');
  if (!xlsx && !csv.trim()) bad('Choose the file or paste its text.');
  if (csv.length > 900_000) bad('The file is too large (about 900 KB at most). Split it into two sheets.');
  const sheet = i.sheet ? String(i.sheet).slice(0, 120) : null;
  const vf = i.validFrom ? String(i.validFrom) : null, vt = i.validTo ? String(i.validTo) : null;
  for (const d of [vf, vt]) if (d && (!DATE.test(d) || Number.isNaN(Date.parse(d)))) bad('Give the dates as YYYY-MM-DD.');
  if (vf && vt && vt < vf) bad('The last day cannot be before the first day.');
  const note = i.note == null || !String(i.note).trim() ? null : String(i.note).trim().slice(0, 300);
  return { name, mode: i.mode as SheetMode, currency, csv, xlsx, sheet, validFrom: vf, validTo: vt, note };
}

const sheetSql = `SELECT s.id, s.name, s.mode, trim(s.currency) AS currency, to_char(s.valid_from, 'YYYY-MM-DD') AS valid_from, to_char(s.valid_to, 'YYYY-MM-DD') AS valid_to, s.version, s.status, s.note, s.created_by,
  s.created_at, s.activated_at, (SELECT count(*) FROM rate_line l WHERE l.sheet_id = s.id)::int AS lines, (SELECT count(*) FROM rate_surcharge x WHERE x.sheet_id = s.id)::int AS surcharges FROM rate_sheet s`;
const sheetView = (r: Record<string, any>): SheetView => ({
  id: r.id, name: r.name, mode: r.mode, currency: r.currency, validFrom: r.valid_from, validTo: r.valid_to, version: r.version, status: r.status, note: r.note, createdBy: r.created_by,
  createdAt: new Date(r.created_at).toISOString(), activatedAt: r.activated_at ? new Date(r.activated_at).toISOString() : null, lines: r.lines, surcharges: r.surcharges,
});

/** Reads the upload (CSV text, or the chosen sheet of a workbook) with the one reader. A workbook of several sheets with none chosen is answered with the list. */
async function readUpload(tx: Tx, c: ReturnType<typeof cleanInput>): Promise<NeedsSheet | { parsed: ParsedSheet; source?: PreviewResult['source'] }> {
  const resolver = await loadPortResolver(tx);
  if (!c.xlsx) return { parsed: parseSheetCsv(c.csv, { mode: c.mode, currency: c.currency, resolver }) };
  const bytes = decodeBase64(c.xlsx);
  if (!bytes || !bytes.byteLength) return bad('The file could not be read. Save it as .xlsx or CSV and try again.');
  if (bytes.byteLength > MAX_XLSX_BYTES) return bad('The file is larger than 10 MB.');
  const w = readWorkbook(bytes, c.sheet ?? undefined);
  if ('error' in w) throw new RatesError('invalid', w.error, w.params);
  if ('needsSheet' in w) return w;
  return { parsed: parseSheetGrid(w.grid, { mode: c.mode, currency: c.currency, resolver }), source: { sheet: w.sheet, headerRow: w.headerRow, mergedCells: w.mergedCells, notes: w.notes } };
}

/** What an upload would be: the lines and problems it holds, and the version it would become. Writes NOTHING. */
export async function previewSheet(tx: Tx, input: SheetInput): Promise<PreviewResult> {
  const r = await previewUpload(tx, input);
  if ('needsSheet' in r) throw new RatesError('invalid', 'The workbook has more than one sheet. Choose the sheet to read.');
  return r;
}

/** The same, for an upload that may be a workbook of several sheets: answers the list of sheets (`needsSheet`) until one is chosen. */
export async function previewUpload(tx: Tx, input: SheetInput): Promise<PreviewResult | NeedsSheet> {
  const c = cleanInput(input);
  const r = await readUpload(tx, c);
  if ('needsSheet' in r) return r;
  const prior = await priorVersions(tx, c.name, c.mode);
  return { rows: r.parsed.rowsRead, lines: r.parsed.lines.length, surcharges: r.parsed.surcharges.length, problems: r.parsed.problems, ...(r.source ? { source: r.source } : {}), version: prior.next, replaces: prior.current };
}

async function priorVersions(tx: Tx, name: string, mode: SheetMode): Promise<{ next: number; current: { id: string; version: number; status: SheetStatus } | null }> {
  const rows = (await tx.query(`SELECT id, version, status, mode FROM rate_sheet WHERE lower(btrim(name)) = lower(btrim($1)) ORDER BY version DESC`, [name])).rows;
  if (rows[0] && rows[0].mode !== mode) throw new RatesError('conflict', 'A sheet called “{name}” already exists as a {mode} sheet. Use another name for a different mode.', { name, mode: rows[0].mode });
  const cur = rows.find((r) => r.status === 'active') ?? null;
  return { next: (rows[0]?.version ?? 0) + 1, current: cur ? { id: cur.id, version: cur.version, status: cur.status } : null };
}

/**
 * Creates a DRAFT sheet from the file. A file with problems is refused (409 with the problems) unless `skipProblems` says to leave the bad lines out: a rate that is missing is better seen than
 * guessed. The same name again is version + 1; nothing about the old sheet changes until the new one is activated.
 */
export async function createSheet(tx: Tx, actor: string, input: SheetInput & { skipProblems?: boolean }): Promise<SheetView & { problems: SheetProblem[] }> {
  const c = cleanInput(input);
  const r = await readUpload(tx, c);
  if ('needsSheet' in r) throw new RatesError('invalid', 'The workbook has more than one sheet. Choose the sheet to read.');
  const parsed: ParsedSheet = r.parsed;
  if (parsed.problems.length && !input.skipProblems) throw new RatesError('refused', 'The file has lines with a problem. Fix them, or import the good lines and leave the bad ones out.', { problems: parsed.problems.length });
  if (!parsed.lines.length) throw new RatesError('invalid', 'There is no rate line in the file that can be imported.');
  const { next } = await priorVersions(tx, c.name, c.mode);
  const today = new Date().toISOString().slice(0, 10);
  const sheetId = (await tx.query(
    `INSERT INTO rate_sheet (tenant_id, name, mode, currency, valid_from, valid_to, version, status, note, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, 'draft', $7, $8) RETURNING id`,
    [c.name, c.mode, c.currency, c.validFrom ?? today, c.validTo, next, c.note, actor])).rows[0].id as string;
  const ids = new Map<number, string>();
  for (const l of parsed.lines) {
    ids.set(l.lineNo, (await tx.query(
      `INSERT INTO rate_line (tenant_id, sheet_id, line_no, section, origin_locode, dest_locode, equipment_key, basis, amount, min_charge, break_kg_from, break_kg_to, transit_days, label, carrier, routing, via_port, scope, note)
       VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) RETURNING id`,
      [sheetId, l.lineNo, l.section, l.originLocode, l.destLocode, l.equipmentKey, l.basis, l.amount, l.minCharge, l.breakFrom, l.breakTo, l.transitDays, l.label, l.carrier, l.routing, l.viaPort, l.scope, l.note])).rows[0].id as string);
  }
  for (const s of parsed.surcharges) {
    await tx.query(
      `INSERT INTO rate_surcharge (tenant_id, sheet_id, line_no, kind, section, applies_to, line_id, label, amount, basis, currency, from_country, to_country, origin_locode, dest_locode, equipment_key, note)
       VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
      [sheetId, s.lineNo, s.kind, s.section, s.appliesTo, s.appliesLineNo == null ? null : ids.get(s.appliesLineNo)!, s.label, s.amount, s.basis, s.currency, s.fromCountry, s.toCountry, s.originLocode, s.destLocode, s.equipmentKey, s.note]);
  }
  await audit(tx, { actor, action: 'rates.sheet_created', entity: 'rate_sheet', entityId: sheetId, data: { name: c.name, mode: c.mode, version: next, lines: parsed.lines.length, surcharges: parsed.surcharges.length, skipped_problems: parsed.problems.length } });
  return { ...sheetView((await tx.query(`${sheetSql} WHERE s.id = $1`, [sheetId])).rows[0]!), problems: parsed.problems };
}

/** Makes a draft the active sheet of its name; the one that was active becomes 'superseded' (kept for history, never used again). A sheet that has already run out cannot be activated. */
export async function activateSheet(tx: Tx, actor: string, id: string, o: { today?: string } = {}): Promise<SheetView> {
  const s = (await tx.query(`SELECT id, name, status, to_char(valid_to, 'YYYY-MM-DD') AS valid_to FROM rate_sheet WHERE id = $1 FOR UPDATE`, [id])).rows[0];
  if (!s) throw new RatesError('not_found', 'That rate sheet could not be found.');
  if (s.status !== 'draft') throw new RatesError('conflict', 'Only a draft can be activated. An active sheet is never changed: upload a new version instead.');
  const today = o.today ?? new Date().toISOString().slice(0, 10);
  if (s.valid_to && s.valid_to < today) throw new RatesError('conflict', 'This sheet has already run out (its last day is in the past), so it is not activated.');
  const old = (await tx.query(`UPDATE rate_sheet SET status = 'superseded' WHERE lower(btrim(name)) = lower(btrim($1)) AND status = 'active' RETURNING id, version`, [s.name])).rows;
  await tx.query(`UPDATE rate_sheet SET status = 'active', activated_at = now() WHERE id = $1`, [id]);
  await audit(tx, { actor, action: 'rates.sheet_activated', entity: 'rate_sheet', entityId: id, data: { name: s.name, superseded: old.map((x) => ({ id: x.id, version: x.version })) } });
  return sheetView((await tx.query(`${sheetSql} WHERE s.id = $1`, [id])).rows[0]!);
}

/** A draft that was never activated can be thrown away. */
export async function discardDraft(tx: Tx, actor: string, id: string): Promise<void> {
  const s = (await tx.query(`SELECT name, status FROM rate_sheet WHERE id = $1 FOR UPDATE`, [id])).rows[0];
  if (!s) throw new RatesError('not_found', 'That rate sheet could not be found.');
  if (s.status !== 'draft') throw new RatesError('conflict', 'Only a draft can be thrown away. A sheet that was active stays as history.');
  await tx.query(`DELETE FROM rate_sheet WHERE id = $1`, [id]);
  await audit(tx, { actor, action: 'rates.sheet_discarded', entity: 'rate_sheet', entityId: id, data: { name: s.name } });
}

export async function listSheets(tx: Tx): Promise<SheetView[]> {
  return (await tx.query(`${sheetSql} ORDER BY lower(s.name), s.version DESC`)).rows.map(sheetView);
}

export async function getSheet(tx: Tx, id: string): Promise<SheetDetail> {
  const s = (await tx.query(`${sheetSql} WHERE s.id = $1`, [id])).rows[0];
  if (!s) throw new RatesError('not_found', 'That rate sheet could not be found.');
  const names = new Map<string, string>();
  const place = async (code: string | null): Promise<PlaceView | null> => {
    if (!code) return null;
    if (!names.has(code)) { const r = (await tx.query(`SELECT name, name_ascii FROM ref_unlocode WHERE code = $1`, [code])).rows[0]; names.set(code, r ? placeName(r.name, r.name_ascii) : code); }
    return { code, name: names.get(code)! };
  };
  const lines = (await tx.query(`SELECT * FROM rate_line WHERE sheet_id = $1 ORDER BY line_no`, [id])).rows;
  const sur = (await tx.query(`SELECT x.*, l.line_no AS applies_line_no FROM rate_surcharge x LEFT JOIN rate_line l ON l.id = x.line_id AND l.tenant_id = x.tenant_id WHERE x.sheet_id = $1 ORDER BY x.line_no`, [id])).rows;
  const num = (v: unknown) => (v == null ? null : Number(v));
  return {
    ...sheetView(s),
    rateLines: await Promise.all(lines.map(async (l) => ({
      id: l.id, lineNo: l.line_no, section: l.section, origin: (await place(l.origin_locode))!, destination: (await place(l.dest_locode))!, equipmentKey: l.equipment_key, basis: l.basis, amount: Number(l.amount), minCharge: num(l.min_charge),
      breakFrom: num(l.break_kg_from), breakTo: num(l.break_kg_to), transitDays: l.transit_days, label: l.label, carrier: l.carrier, routing: l.routing, viaPort: l.via_port, scope: l.scope, note: l.note,
    }))),
    surchargeLines: await Promise.all(sur.map(async (x) => ({
      id: x.id, lineNo: x.line_no, kind: x.kind, section: x.section, appliesTo: x.applies_to, appliesLineNo: x.applies_line_no ?? null, label: x.label, amount: Number(x.amount), basis: x.basis, currency: x.currency ? String(x.currency).trim() : null,
      fromCountry: x.from_country ? String(x.from_country).trim() : null, toCountry: x.to_country ? String(x.to_country).trim() : null, origin: await place(x.origin_locode), destination: await place(x.dest_locode), equipmentKey: x.equipment_key, note: x.note,
    }))),
  };
}
