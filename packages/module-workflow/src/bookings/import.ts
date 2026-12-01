import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import readXlsx from 'read-excel-file/node';
import { WorkflowError } from '../jobs.ts';
import { parseCsv } from '../sales/text.ts';
import { createClient, domainOf, nameKey, nameScore, STRONG } from './clients.ts';

/**
 * Importing the client master from a CSV or Excel file, in three steps the screen walks through: (1) read the file and suggest which column is which,
 * (2) a validation report for every row, written before anything is saved, (3) save the rows that passed. Nothing existing is overwritten or merged:
 * a row that is already in the master is reported and skipped. Running the same file twice adds nothing the second time.
 */
export const IMPORT_FIELDS = ['name', 'cr_no', 'tax_no', 'email', 'domain', 'alias'] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];
export type Mapping = Partial<Record<ImportField, number>>; // column index
export interface Table { headers: string[]; rows: string[][] }
export const MAX_ROWS = 5000;

const SYNONYMS: Record<ImportField, RegExp> = {
  name: /^(client|customer|company|account|organi[sz]ation|name|client name|customer name|company name|legal name|اسم العميل|العميل|الشركة|اسم الشركة|الاسم)$/i,
  cr_no: /^(cr|c\.?r\.?( ?(no|number|#))?|commercial reg(istration)?( ?(no|number))?|registration( ?(no|number))?|trade licen[sc]e|السجل التجاري|رقم السجل التجاري|سجل تجاري)$/i,
  tax_no: /^(vat|trn|tax( ?(id|no|number))?|vat ?(no|number|id)|tax registration( number)?|الرقم الضريبي|رقم ضريبي)$/i,
  email: /^(e-?mail|emails?|e-?mail address|contact e-?mail|البريد|البريد الإلكتروني)$/i,
  domain: /^(domain|mail domain|web ?site|website|url|النطاق)$/i,
  alias: /^(arabic name|name \(arabic\)|name ar|alias|also known as|other name|trade name|الاسم بالعربي|اسم آخر)$/i,
};

/** The first row is the header. CSV (comma or semicolon, UTF-8 with or without a BOM) or the first sheet of an .xlsx. */
export async function parseTable(bytes: Uint8Array, filename: string): Promise<Table> {
  let grid: string[][];
  if (/\.xlsx$/i.test(filename)) {
    const rows = await readXlsx(Buffer.from(bytes)).catch(() => { throw new WorkflowError('invalid', 'That file could not be read as an Excel workbook (.xlsx).'); });
    grid = rows.map((r) => r.map((c) => (c == null ? '' : c instanceof Date ? c.toISOString().slice(0, 10) : String(c))));
  } else if (/\.(csv|txt|tsv)$/i.test(filename)) {
    let text = new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
    const first = text.split(/\r?\n/, 1)[0] ?? '';
    if ((first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0)) text = text.split('\n').map((l) => l.replace(/;/g, ',')).join('\n');
    grid = parseCsv(text);
  } else throw new WorkflowError('invalid', 'Upload a CSV or an Excel (.xlsx) file.');
  grid = grid.filter((r) => r.some((c) => String(c ?? '').trim()));
  if (grid.length < 2) throw new WorkflowError('invalid', 'The file needs a header row and at least one client.');
  if (grid.length - 1 > MAX_ROWS) throw new WorkflowError('invalid', `That file has ${grid.length - 1} rows; the limit is ${MAX_ROWS}. Split it.`);
  const headers = grid[0]!.map((h) => String(h ?? '').trim()).slice(0, 40);
  return { headers, rows: grid.slice(1).map((r) => headers.map((_, i) => String(r[i] ?? '').trim())) };
}

/** A guess for each field from the headers (English and Arabic). The person confirms or changes it. */
export function suggestMapping(headers: string[]): Mapping {
  const m: Mapping = {};
  for (const f of IMPORT_FIELDS) { const i = headers.findIndex((h, idx) => SYNONYMS[f].test(h) && !Object.values(m).includes(idx)); if (i >= 0) m[f] = i; }
  return m;
}

export interface RowReport { line: number; status: 'ok' | 'warn' | 'skip'; messages: string[]; client?: { name: string; cr_no: string | null; tax_no: string | null; emails: string[]; domains: string[]; aliases: string[] } }
export interface Report { total: number; ok: number; warn: number; skip: number; rows: RowReport[]; problems: Array<{ message: string; rows: number }> }

const squash = (s: string | null | undefined) => (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const NUMBER = /^[A-Za-z0-9][A-Za-z0-9 ./-]{2,24}$/;
const EMAIL = /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/;

/** The report for every row, written before anything is saved. Reads the master (as the person) to find clients already there. */
export async function validateImport(tx: Tx, table: Table, mapping: Mapping): Promise<Report> {
  if (mapping.name === undefined || mapping.name < 0 || mapping.name >= table.headers.length) throw new WorkflowError('invalid', 'Choose which column holds the client name.');
  const used = Object.values(mapping).filter((v): v is number => typeof v === 'number');
  if (new Set(used).size !== used.length) throw new WorkflowError('invalid', 'One column cannot be two things. Check the column choices.');
  const existing = (await tx.query(`SELECT id, name, name_key, cr_no, tax_no FROM client WHERE merged_into IS NULL`)).rows as Array<{ id: string; name: string; name_key: string; cr_no: string | null; tax_no: string | null }>;
  const byCr = new Map(existing.filter((c) => squash(c.cr_no)).map((c) => [squash(c.cr_no), c]));
  const byTax = new Map(existing.filter((c) => squash(c.tax_no)).map((c) => [squash(c.tax_no), c]));
  const byKey = new Map(existing.map((c) => [c.name_key, c]));
  const seenCr = new Map<string, number>(), seenTax = new Map<string, number>(), seenKey = new Map<string, number>();
  const cell = (r: string[], f: ImportField) => (mapping[f] === undefined ? '' : (r[mapping[f]!] ?? '').trim());
  const rows: RowReport[] = [];
  table.rows.forEach((r, i) => {
    const line = i + 2; // the header is line 1
    const msgs: string[] = [];
    let skip = false;
    const name = cell(r, 'name');
    const key = nameKey(name);
    if (!name) { rows.push({ line, status: 'skip', messages: ['No client name.'] }); return; }
    if (name.length > 200) { rows.push({ line, status: 'skip', messages: ['The name is longer than 200 characters.'] }); return; }
    if (!key) { rows.push({ line, status: 'skip', messages: ['The name is only legal-form words (W.L.L., LLC...). Write the company name.'] }); return; }
    let cr: string | null = cell(r, 'cr_no') || null, tax: string | null = cell(r, 'tax_no') || null;
    if (cr && !NUMBER.test(cr)) { msgs.push(`CR number "${cr}" does not look like a number: left empty.`); cr = null; }
    if (tax && !NUMBER.test(tax)) { msgs.push(`Tax number "${tax}" does not look like a number: left empty.`); tax = null; }
    const emails: string[] = [];
    for (const e of cell(r, 'email').split(/[;,\s]+/).filter(Boolean)) { if (EMAIL.test(e)) emails.push(e.toLowerCase()); else msgs.push(`"${e}" is not an email address: left out.`); }
    const domains = new Set<string>();
    for (const d of cell(r, 'domain').split(/[;,\s]+/).filter(Boolean)) {
      const dom = d.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
      if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(dom)) { msgs.push(`"${d}" is not a domain: left out.`); continue; }
      if (domainOf(`x@${dom}`) === null) { msgs.push(`${dom} is a free-mail domain: not used to recognise the client.`); continue; }
      domains.add(dom);
    }
    for (const e of emails) { const d = domainOf(e); if (d) domains.add(d); }
    const aliases = cell(r, 'alias').split(/[;|]+/).map((a) => a.trim()).filter(Boolean);
    // Already in the master, or the same as an earlier row of this file: skipped, with the reason.
    const dupe = (what: string, hit: { name: string } | undefined) => { if (hit) { msgs.push(`${what} is already in the client master as ${hit.name}.`); skip = true; } };
    if (cr) dupe(`CR number ${cr}`, byCr.get(squash(cr)));
    if (tax) dupe(`Tax number ${tax}`, byTax.get(squash(tax)));
    if (!skip) dupe(`The name`, byKey.get(key));
    const again = (map: Map<string, number>, k: string, what: string) => { if (k && map.has(k)) { msgs.push(`${what} is the same as line ${map.get(k)} of this file.`); skip = true; } };
    if (cr) again(seenCr, squash(cr), `CR number ${cr}`);
    if (tax) again(seenTax, squash(tax), `Tax number ${tax}`);
    if (!skip) again(seenKey, key, 'The name');
    if (!skip) {
      if (cr) seenCr.set(squash(cr), line); if (tax) seenTax.set(squash(tax), line); seenKey.set(key, line);
      const near = existing.find((c) => nameScore(key, c.name_key) >= STRONG);
      if (near) msgs.push(`Looks like ${near.name} (already there). Added anyway: check the duplicates screen.`);
    }
    rows.push({ line, status: skip ? 'skip' : msgs.length ? 'warn' : 'ok', messages: msgs, ...(skip ? {} : { client: { name, cr_no: cr, tax_no: tax, emails: [...new Set(emails)], domains: [...domains], aliases } }) });
  });
  const count = (s: RowReport['status']) => rows.filter((x) => x.status === s).length;
  const tally = new Map<string, number>();
  for (const r of rows) for (const m of r.messages) { const k = m.replace(/"[^"]*"/g, '"…"').replace(/\b\d{1,2}\b of this file/, 'N of this file').replace(/line \d+/, 'line N').replace(/(CR|Tax) number \S+/, '$1 number').replace(/ as .*$/, '').replace(/\(already there\)/, ''); tally.set(k, (tally.get(k) ?? 0) + 1); }
  return { total: rows.length, ok: count('ok'), warn: count('warn'), skip: count('skip'), rows, problems: [...tally].map(([message, n]) => ({ message, rows: n })).sort((a, b) => b.rows - a.rows) };
}

/** Saves what the report passed (ok and warn rows), in one transaction, and audits the counts. Returns the report it acted on. */
export async function commitImport(tx: Tx, actor: string, table: Table, mapping: Mapping, filename: string): Promise<Report & { added: number }> {
  const report = await validateImport(tx, table, mapping);
  let added = 0;
  for (const r of report.rows) {
    if (!r.client) continue;
    await createClient(tx, actor, { name: r.client.name, cr_no: r.client.cr_no, tax_no: r.client.tax_no, emails: r.client.emails, domains: r.client.domains, aliases: r.client.aliases });
    added++;
  }
  await audit(tx, { actor, action: 'client.imported', entity: 'client', entityId: null, data: { filename: filename.slice(0, 120), rows: report.total, added, skipped: report.skip, warnings: report.warn } });
  return { ...report, added };
}
