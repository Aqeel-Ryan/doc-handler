import { createHash, createHmac, randomBytes } from 'node:crypto';
import { buildDictionary, CODE_LIST_VERSION, DICTIONARY_CSV_HEADER, dictionaryCsvRow, loadExportClasses, type DictionaryRow, type ExportClass, type Tx } from '@spot/db';
import { audit } from '@spot/kernel';
import { csvText } from '../csv.ts';
import { zipOf, type ZipEntry } from '../zip.ts';

/**
 * THE OWNER'S DATASET EXPORT (decision 47). One ZIP per company, built inside that company's own transaction (row-level security: no other company's row can be read), holding:
 *   data/<table>.csv   one CSV per table, UTF-8 with a byte order mark and no cell a spreadsheet could run as a formula, only the columns whose export class lets them out
 *   dictionary.csv     what every column in the files is (the data dictionary rows of those columns)
 *   manifest.json      schema version, row counts, a sha256 per file, the export time in UTC, the company's time zone, the code-list versions, what was included
 *   README.txt         what the folder is and is not
 * What is written is decided by packages/db/dictionary/export-classes.json and nothing else: `export` as it is, `export_pseudonym` as a stable pseudonym (an HMAC under a random key made for this export and kept nowhere), `export_opt_in` only
 * when the Owner asked for it. `never` columns (mail text, model output, secrets, security, anything not clearly structured company data) are never selected from the database at all.
 * Instants are ISO 8601 UTC; calendar dates are YYYY-MM-DD in the company's time zone (manifest.timeZone). This gives the Owner RFQ-level data in an export while the screens stay aggregate (decision 47's note).
 * The act is audited (who, when, which classes, how many rows); nothing here sends mail or changes the company's data.
 */
export interface DatasetOptions { /** For tests only: the key the pseudonyms are made with (default: a fresh random key). */ pseudonymKey?: Buffer | string; /** Write the export_opt_in columns too (names, emails, phones and the typed notes the Owner may choose to include). Default false. */ includeOptIn?: boolean; now?: Date }
/** The most rows one table may hold for the export to be built (it is built in memory). Above it the export is refused with a plain message. */
export const DATASET_MAX_ROWS = 200_000;
export class DatasetTooLarge extends Error { constructor(readonly table: string, readonly rows: number) { super(`The table ${table} has ${rows} rows, more than the ${DATASET_MAX_ROWS} one download can hold. Ask your support contact for a split export.`); } }
export interface DatasetFile { name: string; table: string; rows: number; columns: string[]; sha256: string; bytes: number }
export interface DatasetManifest {
  product: 'MARSA Spot'; kind: 'company-dataset'; format: 1; schemaVersion: string; exportedAtUtc: string; company: { id: string; name: string }; timeZone: string; instants: string; dates: string;
  classesIncluded: ExportClass[]; includeOptIn: boolean; pseudonyms: string; codeLists: { version: string; tables: Record<string, number> }; files: DatasetFile[]; totalRows: number; neverExported: string;
}
export interface DatasetResult { zip: Buffer; manifest: DatasetManifest; fileName: string }

const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const qi = (s: string) => `"${s.replace(/"/g, '""')}"`;
/** A pseudonym: HMAC-SHA256 of the value under a random key made for THIS export and kept nowhere (not in the file, not in the database). The same value gives the same pseudonym everywhere inside one export, so rows can be joined; two exports of the same company give different pseudonyms, and nobody can recompute one by guessing a value. */
export const pseudonym = (key: Buffer | string, v: string): string => `p_${createHmac('sha256', key).update(v.trim().toLowerCase()).digest('hex').slice(0, 16)}`;

/** The SQL expression that reads one column in its export form: instants as UTC ISO text, dates as YYYY-MM-DD, everything else as it is. */
function selectExpr(r: DictionaryRow): string {
  const c = `${qi(r.table)}.${qi(r.column)}`;
  if (r.type.startsWith('timestamp with time zone')) return `to_char(${c} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
  if (r.type === 'date') return `to_char(${c}, 'YYYY-MM-DD')`;
  return c;
}
const cellOf = (v: unknown): unknown => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : v);
/** Numbers and booleans are written as they are (a negative number must stay a number); text goes through the spreadsheet-safe writer. */
function csvOf(header: string[], rows: unknown[][]): string {
  const safe = (v: unknown): string => {
    if (typeof v === 'number' || typeof v === 'boolean') return String(v);
    let s = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '\uFEFF' + [header, ...rows].map((r) => r.map(safe).join(',')).join('\r\n') + '\r\n';
}

export async function buildDataset(tx: Tx, actor: string, o: DatasetOptions = {}): Promise<DatasetResult> {
  const now = o.now ?? new Date();
  const includeOptIn = o.includeOptIn === true;
  const pkey = o.pseudonymKey ?? randomBytes(32);
  const allowed: ExportClass[] = includeOptIn ? ['export', 'export_pseudonym', 'export_opt_in'] : ['export', 'export_pseudonym'];
  const tenant = (await tx.query(`SELECT c.id, c.name, s.timezone FROM company c LEFT JOIN company_setting s ON s.tenant_id = c.id`)).rows[0] as { id: string; name: string; timezone: string | null } | undefined;
  if (!tenant) throw new Error('No company is set for this export.');
  const { rows: dict, tables } = await buildDictionary(tx);
  const classes = loadExportClasses().classes;
  const files: DatasetFile[] = [], entries: ZipEntry[] = [];
  const outRows: DictionaryRow[] = [];
  for (const t of tables) {
    // a table with a tenant_id is read inside this company's transaction AND filtered to it again; a table without one is a public code list (ref_*) and nothing else
    if (!t.tenantScoped && !t.table.startsWith('ref_')) continue;
    const cols = dict.filter((r) => r.table === t.table && allowed.includes((classes[`${r.table}.${r.column}`] ?? 'never') as ExportClass));
    if (!cols.length) continue;
    const total = Number((await tx.query(`SELECT count(*) AS n FROM ${qi(t.table)}${t.tenantScoped ? ` WHERE ${qi(t.table)}.tenant_id = app_current_tenant()` : ''}`)).rows[0].n);
    if (total > DATASET_MAX_ROWS) throw new DatasetTooLarge(t.table, total);
    const sel = cols.map((r) => selectExpr(r)).join(', ');
    const where = t.tenantScoped ? ` WHERE ${qi(t.table)}.tenant_id = app_current_tenant()` : '';
    const res = await tx.query({ text: `SELECT ${sel} FROM ${qi(t.table)}${where} ORDER BY ${cols.map((_, i) => i + 1).join(', ')}`, rowMode: 'array' });
    const rows = (res.rows as unknown[][]).map((row) => row.map((v, i) => {
      const cls = classes[`${cols[i]!.table}.${cols[i]!.column}`];
      if (cls === 'export_pseudonym' && v !== null && v !== undefined) return Array.isArray(v) ? JSON.stringify(v.map((x) => pseudonym(pkey, String(x)))) : pseudonym(pkey, String(v));
      return cellOf(v);
    }));
    const header = cols.map((r) => r.column);
    const data = Buffer.from(csvOf(header, rows), 'utf8');
    const name = `data/${t.table}.csv`;
    files.push({ name, table: t.table, rows: rows.length, columns: header, sha256: sha256(data), bytes: data.length });
    entries.push({ name, data });
    outRows.push(...cols);
  }
  const dictCsv = Buffer.from(csvText([DICTIONARY_CSV_HEADER, ...outRows.map(dictionaryCsvRow)]), 'utf8');
  const lists: Record<string, number> = {};
  for (const f of files) if (f.table.startsWith('ref_')) lists[f.table] = f.rows;
  const schemaVersion = ((await tx.query(`SELECT name FROM schema_migration ORDER BY name DESC LIMIT 1`)).rows[0] as { name?: string } | undefined)?.name ?? 'unknown';
  const manifest: DatasetManifest = {
    product: 'MARSA Spot', kind: 'company-dataset', format: 1, schemaVersion, exportedAtUtc: now.toISOString(), company: { id: tenant.id, name: tenant.name }, timeZone: tenant.timezone ?? 'unknown',
    instants: 'ISO 8601, UTC (a trailing Z)', dates: "YYYY-MM-DD, a calendar day in the company's time zone (timeZone)", classesIncluded: allowed, includeOptIn,
    pseudonyms: 'Columns of class export_pseudonym hold p_<16 hex>: an HMAC-SHA256 of the value under a random key made for this export and kept nowhere. The same value has the same pseudonym everywhere in this export, and a different one in any other export.', codeLists: { version: CODE_LIST_VERSION, tables: lists },
    files: [...files, { name: 'dictionary.csv', table: '', rows: outRows.length, columns: DICTIONARY_CSV_HEADER, sha256: sha256(dictCsv), bytes: dictCsv.length }],
    totalRows: files.reduce((n, f) => n + f.rows, 0),
    neverExported: 'Mail text (partner replies, drafts, sent mail, Aqeel messages), model output, secrets and sign-in data, sanctions lists, files and mail identifiers. See dictionary: export_class never.',
  };
  const readme = Buffer.from(`MARSA Spot: ${tenant.name}'s own dataset\r\nExported ${manifest.exportedAtUtc} (UTC). Time zone of calendar dates: ${manifest.timeZone}.\r\n\r\ndata/        one CSV per table (UTF-8, opens in Excel)\r\ndictionary.csv   what each column is, its unit, its code list, its export class\r\nmanifest.json    row counts and a sha256 for every file\r\n\r\nThis is ${tenant.name}'s own data only. It holds no mail text, no model output and no secrets.\r\n\r\nRead this before you train on it: old closed RFQs were labelled by a migration, not by a person. Where an RFQ closed before outcomes were enforced, its outcome row was invented from the RFQ's status (how = system, recorded_by = system:migration or system:integrity) with a default reason (other, no_response), its closed_at was filled from other dates (lost_at, won_at, updated_at, created_at), and a country typed UK was rewritten to GB. Treat those labels as low-confidence (filter rfq_outcome on how = hand or mail for labels a person or a customer's reply gave).\r\n${includeOptIn ? 'The opt-in columns (names, emails, phones, typed notes) ARE included.' : 'The opt-in columns (names, emails, phones, typed notes) are NOT included.'}\r\n`, 'utf8');
  const manifestBuf = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  const zip = zipOf([{ name: 'README.txt', data: readme }, { name: 'manifest.json', data: manifestBuf }, { name: 'dictionary.csv', data: dictCsv }, ...entries]);
  await audit(tx, { actor, action: 'dataset.exported', entity: 'company', entityId: tenant.id, data: { classes: allowed, includeOptIn, files: files.length, rows: manifest.totalRows, bytes: zip.length, schemaVersion } });
  const day = now.toISOString().slice(0, 10).replace(/-/g, '');
  const slug = tenant.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'company';
  return { zip, manifest, fileName: `${slug}-dataset-${day}.zip` };
}
