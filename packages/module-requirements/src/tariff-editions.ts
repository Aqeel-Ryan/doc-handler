import { createHash } from 'node:crypto';
import type { Tx } from '@marsa/db';
import { audit, isTariffCode, tariffCodeLengthOf } from '@marsa/kernel';
import { lookupTariffLine, normaliseTariffCode } from './tariff-lookup.ts';

/**
 * Tariff editions. An official tariff is imported per country with its source and effective date; a newer edition closes the previous one (nothing is deleted). The tariff bundled
 * before versioning is one edition of unknown source ("GCC – source unknown, imported before versioning"): it still answers, but its rates are marked "source unknown – re-import from
 * official tariff" and it is only used for a country that has no imported edition.
 */
export const LEGACY_EDITION_ID = '00000000-0000-4000-8000-000000000b01';
export const LEGACY_EDITION_NAME = 'GCC – source unknown, imported before versioning';
export const LEGACY_RATE_NOTE = 'source unknown – re-import from official tariff';

export interface EditionInfo { id: string; name: string; source: string; source_url: string | null; country: string | null; legacy: boolean; effective_from: string | null; effective_to: string | null }
export interface TariffForCountry {
  status: 'found' | 'not_found' | 'unavailable'; code12: string; edition: EditionInfo | null; rate_note: string | null; message?: string;
  line?: { description_en: string | null; description_ar: string | null; duty_percent: number | null; duty_specific: { amount: number; currency: string | null; unit: string | null } | null; duty_printed: string | null; is_prohibited: boolean; is_restricted: boolean; unit: string | null; permit_authority: string | null; notes: string | null };
}
export class TariffImportError extends Error { constructor(public code: 'invalid' | 'conflict', message: string, public problems: string[] = []) { super(message); } }

// a pg `date` arrives as a Date at local midnight: read its local parts, not its UTC ones
const day = (d: unknown) => { if (!d) return null; if (typeof d === 'string') return d.slice(0, 10); const x = d as Date; return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
const toEdition = (r: Record<string, unknown>): EditionInfo => ({ id: r.id as string, name: r.name as string, source: r.source as string, source_url: (r.source_url as string | null) ?? null, country: r.country ? String(r.country).trim() : null, legacy: r.kind === 'bundled', effective_from: day(r.effective_from), effective_to: day(r.effective_to) });

function csv(text: string): string[][] {
  const t = text.replace(/^\uFEFF/, '');
  const first = t.split(/\r?\n/, 1)[0] ?? '';
  const sep = (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = []; let row: string[] = []; let cell = ''; let q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;
    if (q) { if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; continue; }
    if (c === '"') q = true; else if (c === sep) { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some((x) => x.trim())) rows.push(row); row = []; } else cell += c;
  }
  row.push(cell); if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}
const COLS: Record<string, string[]> = {
  code: ['code', 'code12', 'hs', 'hs_code', 'tariff_code'], description_en: ['description_en', 'description', 'english'], description_ar: ['description_ar', 'arabic'],
  duty_percent: ['duty_percent', 'duty', 'rate', 'duty_rate'], duty_specific_amount: ['duty_specific_amount', 'specific_amount'], duty_specific_currency: ['duty_specific_currency', 'specific_currency'],
  duty_specific_unit: ['duty_specific_unit', 'specific_unit'], unit: ['unit', 'uom', 'unit_of_measure'], permit_authority: ['permit_authority', 'authority', 'permit'], notes: ['notes', 'note', 'remarks'], duty_printed: ['duty_printed', 'duty_text'], prohibited: ['prohibited', 'is_prohibited'], restricted: ['restricted', 'is_restricted'],
};
const yes = (v: string) => /^(1|y|yes|true|x)$/i.test(v.trim());

export interface ParsedTariff { lines: Array<{ code12: string; description_en: string | null; description_ar: string | null; duty_percent: number | null; amount: number | null; currency: string | null; unit: string | null; printed: string | null; prohibited: boolean; restricted: boolean; uom: string | null; authority: string | null; notes: string | null }>; problems: string[]; sha256: string }

/** Reads a tariff CSV. Every code must be exactly `length` digits, the country profile's tariff code length (with none given: digits only, 6 or more; spaces and dots are removed); a row that is not, a repeated code or a rate that is not a number is a problem, with its row number. */
export function parseTariffCsv(text: string, length: number | null = null): ParsedTariff {
  const rows = csv(text);
  const problems: string[] = [];
  const head = (rows[0] ?? []).map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, '_'));
  const at = (k: string) => head.findIndex((h) => COLS[k]!.includes(h));
  const ix = Object.fromEntries(Object.keys(COLS).map((k) => [k, at(k)])) as Record<string, number>;
  if (ix.code! < 0) return { lines: [], problems: ['The first row must name the columns, and one of them must be "code".'], sha256: createHash('sha256').update(text).digest('hex') };
  const seen = new Set<string>();
  const lines: ParsedTariff['lines'] = [];
  rows.slice(1).forEach((r, n) => {
    const at1 = (k: string) => (ix[k]! >= 0 ? (r[ix[k]!] ?? '').trim() : '');
    const where = `Row ${n + 2}`;
    const code12 = normaliseTariffCode(at1('code'));
    if (!isTariffCode(code12, length)) { problems.push(`${where}: "${at1('code')}" is not a ${length ? `${length}-digit code` : 'tariff code (digits only)'}.`); return; }
    if (seen.has(code12)) { problems.push(`${where}: ${code12} appears twice.`); return; }
    const num = (k: string): number | null | 'bad' => { const v = at1(k).replace('%', '').trim(); if (!v) return null; if (/^(free|exempt)$/i.test(v)) return 0; const x = Number(v); return Number.isFinite(x) && x >= 0 ? x : 'bad'; };
    const pct = num('duty_percent'), amt = num('duty_specific_amount');
    if (pct === 'bad' || amt === 'bad') { problems.push(`${where}: the duty is not a number.`); return; }
    seen.add(code12);
    lines.push({ code12, description_en: at1('description_en') || null, description_ar: at1('description_ar') || null, duty_percent: pct, amount: amt, currency: at1('duty_specific_currency').toUpperCase().slice(0, 3) || null, unit: at1('duty_specific_unit') || null, printed: at1('duty_printed') || null, prohibited: yes(at1('prohibited')), restricted: yes(at1('restricted')), uom: at1('unit') || null, authority: at1('permit_authority') || null, notes: at1('notes') || null });
  });
  return { lines, problems, sha256: createHash('sha256').update(text).digest('hex') };
}

/** Imports one country's official tariff as a new edition. Refused while any row has a problem (nothing partial is stored). A newer edition closes the one before it on the day before. */
export async function importTariff(tx: Tx, actor: string, a: { country: string; name: string; source: string; effectiveFrom: string; text: string; /** where the file was published (a web address), kept beside the source text */ sourceUrl?: string | null; /** false for the operator script, which runs for no company: the edition itself records who imported it and when */ audit?: boolean }): Promise<{ editionId: string; lines: number }> {
  const country = a.country.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) throw new TariffImportError('invalid', 'Give the country as its two letters.');
  if (a.name.trim().length < 2) throw new TariffImportError('invalid', 'Give this edition a name.');
  if (!a.source.trim()) throw new TariffImportError('invalid', 'Give the source of this tariff (the authority and its document).');
  if (a.sourceUrl && !/^https?:\/\/\S+$/i.test(a.sourceUrl.trim())) throw new TariffImportError('invalid', 'The source address must be a web address starting with http:// or https://.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a.effectiveFrom)) throw new TariffImportError('invalid', 'Give the date this edition takes effect.');
  const profile = (await tx.query(`SELECT fields FROM country_profile_version WHERE country = $1 AND region = '' ORDER BY version DESC LIMIT 1`, [country])).rows[0]?.fields as Parameters<typeof tariffCodeLengthOf>[0];
  const p = parseTariffCsv(a.text, tariffCodeLengthOf(profile));
  if (p.problems.length) throw new TariffImportError('invalid', `${p.problems.length} row(s) cannot be imported.`, p.problems.slice(0, 100));
  if (!p.lines.length) throw new TariffImportError('invalid', 'There is nothing to import: no rows.');
  if ((await tx.query(`SELECT 1 FROM tariff_edition WHERE file_sha256 = $1`, [p.sha256])).rows[0]) throw new TariffImportError('conflict', 'This exact file was imported before.');
  const latest = (await tx.query(`SELECT id, effective_from FROM tariff_edition WHERE kind = 'imported' AND country = $1 ORDER BY effective_from DESC LIMIT 1`, [country])).rows[0];
  if (latest && day(latest.effective_from)! >= a.effectiveFrom) throw new TariffImportError('conflict', `An edition for ${country} that takes effect on ${day(latest.effective_from)} already exists. A new edition must take effect later.`);
  const id = (await tx.query(`INSERT INTO tariff_edition (country, name, source, kind, effective_from, line_count, file_sha256, imported_by, source_url) VALUES ($1, $2, $3, 'imported', $4, $5, $6, $7, $8) RETURNING id`, [country, a.name.trim(), a.source.trim(), a.effectiveFrom, p.lines.length, p.sha256, actor, a.sourceUrl?.trim() || null])).rows[0].id as string;
  if (latest) await tx.query(`UPDATE tariff_edition SET effective_to = ($2::date - 1) WHERE id = $1 AND effective_to IS NULL`, [latest.id, a.effectiveFrom]);
  const CH = 1000;
  for (let i = 0; i < p.lines.length; i += CH) {
    const part = p.lines.slice(i, i + CH);
    await tx.query(
      `INSERT INTO tariff_line (edition_id, code12, description_en, description_ar, duty_percent, duty_specific_amount, duty_specific_currency, duty_specific_unit, duty_printed, is_prohibited, is_restricted, unit, permit_authority, notes)
       SELECT $1, * FROM unnest($2::text[], $3::text[], $4::text[], $5::numeric[], $6::numeric[], $7::text[], $8::text[], $9::text[], $10::boolean[], $11::boolean[], $12::text[], $13::text[], $14::text[])`,
      [id, part.map((l) => l.code12), part.map((l) => l.description_en), part.map((l) => l.description_ar), part.map((l) => l.duty_percent), part.map((l) => l.amount), part.map((l) => l.currency), part.map((l) => l.unit), part.map((l) => l.printed), part.map((l) => l.prohibited), part.map((l) => l.restricted), part.map((l) => l.uom), part.map((l) => l.authority), part.map((l) => l.notes)]);
  }
  if (a.audit !== false) await audit(tx, { actor, action: 'customs.tariff_imported', entity: 'tariff_edition', entityId: id, data: { country, name: a.name, effective_from: a.effectiveFrom, lines: p.lines.length } });
  return { editionId: id, lines: p.lines.length };
}

export async function listEditions(tx: Tx): Promise<Array<EditionInfo & { line_count: number; imported_at: string }>> {
  return (await tx.query(`SELECT id, country, name, source, source_url, kind, effective_from, effective_to, line_count, imported_at FROM tariff_edition ORDER BY country NULLS FIRST, effective_from DESC NULLS LAST`)).rows.map((r) => ({ ...toEdition(r), line_count: r.line_count, imported_at: new Date(r.imported_at).toISOString() }));
}

/** The edition in force for a country on a day: the imported one whose period holds the day. Null when the country has none (the bundled, source-unknown edition may then answer). */
export async function editionFor(tx: Tx, country: string | null, on: Date): Promise<EditionInfo | null> {
  if (!country) return null;
  const r = (await tx.query(`SELECT * FROM tariff_edition WHERE kind = 'imported' AND country = $1 AND effective_from <= $2::date AND (effective_to IS NULL OR effective_to >= $2::date) ORDER BY effective_from DESC LIMIT 1`, [country, on.toISOString().slice(0, 10)])).rows[0];
  return r ? toEdition(r) : null;
}

/** One code looked up in the edition that applies to the country. With no imported edition, the bundled one answers and its rates carry the "source unknown" note. */
export async function lookupTariffFor(tx: Tx, country: string | null, code: string, on = new Date()): Promise<TariffForCountry> {
  const code12 = normaliseTariffCode(code);
  const ed = await editionFor(tx, country, on);
  if (ed) {
    const r = (await tx.query(`SELECT * FROM tariff_line WHERE edition_id = $1 AND code12 = $2`, [ed.id, code12])).rows[0];
    if (!r) return { status: 'not_found', code12, edition: ed, rate_note: null, message: `Not found in ${ed.name}. Check the code.` };
    return { status: 'found', code12, edition: ed, rate_note: null, line: { description_en: r.description_en, description_ar: r.description_ar, duty_percent: r.duty_percent == null ? null : Number(r.duty_percent), duty_specific: r.duty_specific_amount == null ? null : { amount: Number(r.duty_specific_amount), currency: r.duty_specific_currency?.trim() ?? null, unit: r.duty_specific_unit }, duty_printed: r.duty_printed, is_prohibited: r.is_prohibited, is_restricted: r.is_restricted, unit: r.unit ?? null, permit_authority: r.permit_authority ?? null, notes: r.notes ?? null } };
  }
  const legacy = toEdition((await tx.query(`SELECT * FROM tariff_edition WHERE id = $1`, [LEGACY_EDITION_ID])).rows[0]);
  try {
    const r = lookupTariffLine(code12);
    if (r.status !== 'found') return { status: 'not_found', code12, edition: legacy, rate_note: null, message: r.message };
    return { status: 'found', code12, edition: legacy, rate_note: LEGACY_RATE_NOTE, line: { description_en: r.description_en, description_ar: r.description_ar, duty_percent: r.duty_percent, duty_specific: null, duty_printed: r.duty_printed, is_prohibited: r.is_prohibited, is_restricted: r.is_special_goods, unit: null, permit_authority: null, notes: null } };
  } catch {
    return { status: 'unavailable', code12, edition: legacy, rate_note: null, message: 'The tariff database is not installed on this server.' };
  }
}

/** A tariff answer as the declaration needs it (found, duty, prohibited, special), carrying the edition and the note on its rates. */
export function tariffInfoFor(r: TariffForCountry): { found: boolean; dutyPercent: number | null; prohibited: boolean; special: boolean; description: string | null; editionId: string | null; rateNote: string | null } | null {
  if (r.status === 'unavailable') return null;
  const ed = r.edition?.id ?? null;
  if (r.status !== 'found' || !r.line) return { found: false, dutyPercent: null, prohibited: false, special: false, description: null, editionId: ed, rateNote: null };
  return { found: true, dutyPercent: r.line.duty_percent, prohibited: r.line.is_prohibited, special: r.line.is_restricted, description: r.line.description_en, editionId: ed, rateNote: r.rate_note };
}
