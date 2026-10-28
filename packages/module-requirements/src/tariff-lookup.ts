import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type * as Sqlite from 'node:sqlite';

// Loaded via require: Vite 5 (vitest 2) does not know node:sqlite is a builtin and fails to resolve the import.
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof Sqlite;

/**
 * Read-only lookup of one 12-digit code in the GCC tariff (packages/module-requirements/data/marsa_customs_lookup.sqlite).
 * Returns only what the database holds for that code. It does not calculate duty, apply exemptions,
 * compare descriptions or search by text; a code that is not an exact match is "not found", never "invalid".
 */

export const TARIFF_NOT_FOUND_MESSAGE = 'not found in this edition, check';

export interface TariffLineFound {
  status: 'found';
  code12: string;
  description_en: string | null;
  description_ar: string | null;
  /** Heading > parent lines > this line, as printed. */
  hierarchy_en: string | null;
  hierarchy_ar: string | null;
  /** Duty cell as printed, e.g. "5%", "PROHIBITED", "Special Goods"; null where the tariff prints none. */
  duty_printed: string | null;
  duty_percent: number | null;
  is_prohibited: boolean;
  is_special_goods: boolean;
  unit_amount: number | null;
  page: number;
}

export interface TariffLineNotFound {
  status: 'not_found';
  code12: string;
  message: typeof TARIFF_NOT_FOUND_MESSAGE;
}

export type TariffLookupResult = TariffLineFound | TariffLineNotFound;

interface Row {
  code12: string;
  description_en: string | null;
  description_ar: string | null;
  path_en: string | null;
  path_ar: string | null;
  duty_printed: string | null;
  duty_percent: number | null;
  is_prohibited: number;
  is_special_goods: number;
  unit_amount: number | null;
  page: number;
}

const DEFAULT_DB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data/marsa_customs_lookup.sqlite');

/** Spaces and dots are the only characters removed; everything else is matched as given. */
export function normaliseTariffCode(input: string): string {
  return input.replace(/[\s.]/g, '');
}

const emptyToNull = (v: string | null) => (v === '' ? null : v);

export class TariffLookup {
  private readonly db: Sqlite.DatabaseSync;
  private readonly stmt: Sqlite.StatementSync;

  constructor(file = process.env.CUSTOMS_LOOKUP_DB ?? DEFAULT_DB) {
    // readOnly is supported by Node >= 22.12; @types/node 22.10 does not declare it yet.
    this.db = new DatabaseSync(file, { readOnly: true } as Sqlite.DatabaseSyncOptions);
    this.db.exec('PRAGMA query_only = ON');
    this.stmt = this.db.prepare(`SELECT code12, description_en, description_ar, path_en, path_ar, duty_printed, duty_percent,
      is_prohibited, is_special_goods, unit_amount, page FROM tariff_lines WHERE code12 = ?`);
  }

  lookup(input: string): TariffLookupResult {
    const code12 = normaliseTariffCode(input);
    const r = this.stmt.get(code12) as Row | undefined;
    if (!r) return { status: 'not_found', code12, message: TARIFF_NOT_FOUND_MESSAGE };
    return {
      status: 'found',
      code12: r.code12,
      description_en: emptyToNull(r.description_en),
      description_ar: emptyToNull(r.description_ar),
      hierarchy_en: emptyToNull(r.path_en),
      hierarchy_ar: emptyToNull(r.path_ar),
      duty_printed: emptyToNull(r.duty_printed),
      duty_percent: r.duty_percent,
      is_prohibited: r.is_prohibited === 1,
      is_special_goods: r.is_special_goods === 1,
      unit_amount: r.unit_amount,
      page: r.page,
    };
  }

  close() {
    this.db.close();
  }
}

let shared: TariffLookup | undefined;

/** Looks up one code against the shared read-only connection (opened on first use). */
export function lookupTariffLine(input: string): TariffLookupResult {
  shared ??= new TariffLookup();
  return shared.lookup(input);
}
