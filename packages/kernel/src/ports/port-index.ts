import { canonicalPortCode } from './port-codes.ts';
import { COUNTRY_CODES, fullKey } from './port-resolver.ts';
import type { PortRow } from './ports.ts';

export interface PortPlace { country: string; port: string | null; code: string | null }

/**
 * Places by name, for FINDING a place in free text (an email, a file name). It decides nothing about a lane: a name held by more than one place is "ambiguous" here
 * (never picked by rank), and the lane's place still goes through PortResolver and, if uncertain, a person.
 */
export class PortIndex {
  private readonly byName = new Map<string, PortPlace[]>();
  private readonly byCode = new Map<string, PortPlace>();
  private readonly countries = new Set<string>();

  constructor(rows: PortRow[]) {
    for (const r of rows) {
      const place: PortPlace = { country: r.country.trim(), port: r.name.split('|')[0]!.trim() || r.code, code: canonicalPortCode(r.code) };
      this.byCode.set(r.code.toUpperCase(), place);
      this.countries.add(place.country);
      for (const n of [...new Set([r.name, r.nameAscii ?? ''].flatMap((x) => x.split('|')).map(fullKey).filter(Boolean))]) {
        const l = this.byName.get(n) ?? this.byName.set(n, []).get(n)!;
        if (!l.some((p) => p.code === place.code)) l.push(place);
      }
    }
  }

  /** The places that answer to exactly this name ("Port of" and a country are ignored). More than one means the word does not say which. */
  matches(text: string): PortPlace[] {
    const q = fullKey(text.replace(/^port of /i, ''));
    return this.byName.get(q) ?? [];
  }

  /** "Busan", "Busan, South Korea", "KRPUS" or "Qatar" -> where it is. Null when unknown or when several places have the name (unless the text names the country that picks one). */
  resolve(text: string): PortPlace | null {
    let port: PortPlace | null = null, country: string | null = null, ambiguous = false;
    const parts = text.split(/[,/]/).map((p) => p.trim()).filter(Boolean);
    for (const p of parts) {
      const c = COUNTRY_CODES[fullKey(p)] ?? (/^[A-Z]{2}$/.test(p) && this.countries.has(p) ? p : undefined);
      if (c && !country) country = c;
    }
    for (const p of parts) {
      const code = /^[A-Z]{2}[A-Z2-9]{3}$/.test(p) ? this.byCode.get(canonicalPortCode(p)) ?? this.byCode.get(p) : undefined;
      if (code) { port ??= code; continue; }
      const hits = this.matches(p).filter((h) => !country || h.country === country);
      if (hits.length === 1) port ??= hits[0]!;
      else if (hits.length > 1) ambiguous = true;
    }
    if (port) return port;
    if (ambiguous) return null;
    return country ? { country, port: null, code: null } : null;
  }

  /** Every name a place answers to, longest first (for scanning a sentence). */
  get names(): string[] { return [...this.byName.keys()].sort((a, b) => b.length - a.length); }
}
