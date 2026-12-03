import type { PortMode } from './port-codes.ts';

/** A row of ref_unlocode as the resolver reads it. */
export interface PortRow {
  code: string;
  country: string;
  name: string;
  nameAscii?: string | null;
  /** The 8-position UN/LOCODE function string: 1 sea, 2 rail, 3 road, 4 airport, 5 postal, 6 multimodal, 7 fixed, B border crossing. */
  functions?: string | null;
  iata?: string | null;
  source?: string | null;
}

/** The columns to select from ref_unlocode, aliased to PortRow. */
export const PORT_ROW_SQL = `SELECT code, trim(country) AS country, name, name_ascii AS "nameAscii", functions, iata, source FROM ref_unlocode`;

export interface PortRef {
  code: string;
  country: string;
  /** The reference name, as published. */
  name: string;
  names: string[];
  functions: string;
  iata: string | null;
  sea: boolean;
  air: boolean;
  road: boolean;
  border: boolean;
}

/** `loose`: found only by dropping "port of" / "port" from the words; offered as a one-click suggestion that saves an alias, never taken on its own. */
export interface PortSuggestion { code: string; country: string; name: string; score: number; loose?: boolean }

export type PortResolution =
  /** `via 'airport_code'`: resolved by airport code (UN/LOCODE manual 3.9.1). `assumed`: a stated, correctable assumption ("taken as Doha, Qatar"). */
  | { status: 'known'; code: string; country: string; name: string; via: 'alias' | 'code' | 'airport_code' | 'name'; assumed?: string }
  | { status: 'uncertain'; raw: string; reason: 'unknown' | 'ambiguous' | 'no_airport'; suggestions: PortSuggestion[] }
  | { status: 'empty' };

export type { PortMode };
