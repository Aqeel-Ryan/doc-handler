import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Db, Tx } from './index.ts';

/**
 * THE DATA DICTIONARY (decision 47). Built from three places: the database itself (tables, columns, types, foreign keys to the code lists, and the COMMENT of each), packages/db/dictionary/descriptions.json
 * (what each column holds: personal data, mail text, model output, secret) and packages/db/dictionary/export-classes.json (what the Owner's dataset export may write).
 * `pnpm dictionary` writes docs/records/DATA-DICTIONARY.md and .csv from it; the Owner export writes dictionary.csv from it.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const read = <T>(f: string): T => JSON.parse(fs.readFileSync(path.join(here, '..', 'dictionary', f), 'utf8')) as T;

export const EXPORT_CLASSES = ['export', 'export_pseudonym', 'export_opt_in', 'never'] as const;
export type ExportClass = (typeof EXPORT_CLASSES)[number];
export interface Descriptions { tables: Record<string, string>; columns: Record<string, { d: string; f?: string[] }> }
export interface ExportClasses { classes: Record<string, ExportClass> }
export const loadDescriptions = (): Descriptions => read<Descriptions>('descriptions.json');
export const loadExportClasses = (): ExportClasses => read<ExportClasses>('export-classes.json');

export interface DictionaryRow {
  table: string; column: string; position: number; type: string; nullable: boolean;
  /** The plain-English comment stored in the database (COMMENT ON COLUMN). Empty when the column has none. */
  description: string;
  /** The code list (ref_* table) the column is keyed to, when there is one. */
  codeList: string;
  /** utc_instant, company_local_date or none. */
  time: 'utc_instant' | 'company_local_date' | 'none';
  personalData: boolean; mailText: boolean; modelOutput: boolean; secretOrSecurity: boolean;
  exportClass: ExportClass | '';
}

type Q = Pick<Db, 'query'> | Pick<Tx, 'query'>;
/** Every table and column of the public schema (except schema_migration's bookkeeping is included too: nothing is hidden), with its comment, code list and class. */
export async function buildDictionary(db: Q): Promise<{ tables: Array<{ table: string; description: string; tenantScoped: boolean }>; rows: DictionaryRow[] }> {
  const desc = loadDescriptions(), cls = loadExportClasses();
  const cols = (await db.query(
    `SELECT c.relname AS t, obj_description(c.oid, 'pg_class') AS tcm, a.attname AS col, a.attnum AS pos, format_type(a.atttypid, a.atttypmod) AS ty, NOT a.attnotnull AS nullable, col_description(c.oid, a.attnum) AS cm,
            (SELECT r.relname FROM pg_constraint k JOIN pg_class r ON r.oid = k.confrelid WHERE k.conrelid = c.oid AND k.contype = 'f' AND array_length(k.conkey, 1) = 1 AND k.conkey[1] = a.attnum AND r.relname LIKE 'ref\\_%' ORDER BY k.conname LIMIT 1) AS list,
            EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = c.oid AND x.attname = 'tenant_id' AND NOT x.attisdropped) AS scoped
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_attribute a ON a.attrelid = c.oid
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped ORDER BY c.relname, a.attnum`)).rows as Array<Record<string, any>>;
  const tables = new Map<string, { table: string; description: string; tenantScoped: boolean }>();
  const rows: DictionaryRow[] = cols.map((r) => {
    if (!tables.has(r.t)) tables.set(r.t, { table: r.t, description: r.tcm ?? '', tenantScoped: !!r.scoped });
    const f = desc.columns[`${r.t}.${r.col}`]?.f ?? [];
    return {
      table: r.t, column: r.col, position: Number(r.pos), type: r.ty, nullable: !!r.nullable, description: r.cm ?? '', codeList: r.list ?? '',
      time: r.ty.startsWith('timestamp with time zone') ? 'utc_instant' : r.ty === 'date' ? 'company_local_date' : 'none',
      personalData: f.includes('personal'), mailText: f.includes('mail'), modelOutput: f.includes('model'), secretOrSecurity: f.includes('secret') || f.includes('auth'),
      exportClass: cls.classes[`${r.t}.${r.col}`] ?? '',
    };
  });
  return { tables: [...tables.values()], rows };
}

export const DICTIONARY_CSV_HEADER = ['table', 'column', 'type', 'nullable', 'description', 'code_list', 'time', 'personal_data', 'mail_text', 'model_output', 'secret_or_security', 'export_class'];
export const dictionaryCsvRow = (r: DictionaryRow): unknown[] => [r.table, r.column, r.type, r.nullable, r.description, r.codeList, r.time, r.personalData, r.mailText, r.modelOutput, r.secretOrSecurity, r.exportClass];
