import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normaliseCommercial } from '../normalise/text.ts';
import { canonicalPortCode } from '../port-codes.ts';

/**
 * Reference data (SPEC §5.3 Tier A). The seed CSVs here are deliberately partial and are
 * marked incomplete: a lookup miss against an incomplete table is `cannot_verify`, never `failed`.
 * Load the full UNECE UN/LOCODE release with tools/scripts/import-unlocode.ts to make it authoritative.
 */
export interface Place {
  code: string;
  country: string;
  timezone: string | null;
}

export interface ReferenceData {
  unlocode(code: string): Place | undefined;
  /** Resolves a printed place name ("DUBAI (JEBEL ALI)", "BUSAN, KOREA") to a UN/LOCODE. */
  placeByName(name: string): Place | undefined;
  scac(code: string): { code: string; name: string } | undefined;
  currency(code: string): { code: string; name: string } | undefined;
  fxRate(base: string, quote: string, on: string): { rate: number; source: string } | undefined;
  complete: { unlocode: boolean; scac: boolean; currency: boolean };
}

const here = path.dirname(fileURLToPath(import.meta.url));

export function readCsv(file: string): Array<Record<string, string>> {
  const [head, ...lines] = fs.readFileSync(path.join(here, file), 'utf8').trim().split('\n');
  const cols = head!.split(',');
  return lines.map((l) => {
    const cells = l.split(',');
    // last column may contain commas (fx source); join the overflow back
    const extra = cells.splice(cols.length - 1).join(',');
    cells.push(extra);
    return Object.fromEntries(cols.map((c, i) => [c, cells[i] ?? '']));
  });
}

/** Country names as they appear after place names on transport documents. */
const COUNTRY_WORDS = /\b(KOREA|REPUBLIC OF KOREA|CHINA|PRC|JAPAN|INDIA|TURKEY|TURKIYE|UAE|U A E|UNITED ARAB EMIRATES|QATAR|STATE OF QATAR|GERMANY|ITALY|SAUDI ARABIA|KSA|OMAN|SINGAPORE|PAKISTAN|KENYA|SRI LANKA|NETHERLANDS|BELGIUM)\b/g;

export function buildReferenceData(rows: {
  unlocode: Array<{ code: string; country: string; timezone: string | null; names: string[] }>;
  scac: Array<{ code: string; name: string }>;
  currency: Array<{ code: string; name: string }>;
  fx: Array<{ base: string; quote: string; rate: number; valid_from: string; source: string }>;
  complete: ReferenceData['complete'];
}): ReferenceData {
  const byCode = new Map<string, Place>();
  const byName = new Map<string, Place>();
  for (const r of rows.unlocode) {
    const place = { code: r.code, country: r.country, timezone: r.timezone };
    byCode.set(r.code, place);
    // a place found by its name carries the canonical (sea) code, so two documents that write it with different codes agree
    const named = { ...place, code: canonicalPortCode(r.code) };
    for (const n of r.names) byName.set(normaliseCommercial(n), named);
  }
  const scac = new Map(rows.scac.map((r) => [r.code, r]));
  const ccy = new Map(rows.currency.map((r) => [r.code, r]));
  return {
    unlocode: (c) => byCode.get(c.toUpperCase().replace(/\s/g, '')),
    placeByName(name) {
      const n = normaliseCommercial(name);
      if (byName.has(n)) return byName.get(n);
      // Prefer the most specific bracketed / trailing component: "DUBAI (JEBEL ALI)" -> JEBEL ALI
      const bracket = name.match(/\(([^)]+)\)/);
      if (bracket && byName.has(normaliseCommercial(bracket[1]!))) return byName.get(normaliseCommercial(bracket[1]!));
      const stripped = normaliseCommercial(n.replace(COUNTRY_WORDS, ' '));
      if (byName.has(stripped)) return byName.get(stripped);
      const first = normaliseCommercial(name.split(/[,\-—(]/)[0] ?? '');
      return byName.get(first);
    },
    scac: (c) => scac.get(c.toUpperCase()),
    currency: (c) => ccy.get(c.toUpperCase()),
    fxRate(base, quote, on) {
      const cands = rows.fx
        .filter((r) => r.base === base && r.quote === quote && r.valid_from <= on)
        .sort((a, b) => (a.valid_from < b.valid_from ? 1 : -1));
      return cands[0] ? { rate: cands[0].rate, source: cands[0].source } : undefined;
    },
    complete: rows.complete,
  };
}

/** The seed tables shipped in the repo. All marked incomplete. */
export function seedReferenceData(): ReferenceData {
  return buildReferenceData({
    unlocode: readCsv('unlocode.csv').map((r) => ({
      code: r.code!, country: r.country!, timezone: r.timezone || null, names: (r.names ?? '').split('|'),
    })),
    scac: readCsv('scac.csv').map((r) => ({ code: r.code!, name: r.name! })),
    currency: readCsv('currency.csv').map((r) => ({ code: r.code!, name: r.name! })),
    fx: readCsv('fx.csv').map((r) => ({
      base: r.base!, quote: r.quote!, rate: Number(r.rate), valid_from: r.valid_from!, source: r.source!,
    })),
    complete: { unlocode: false, scac: false, currency: false },
  });
}
