import type { Tx } from '@marsa/db';

/** Country names (and a few common spellings) -> ISO 3166 alpha-2. Enough for freight enquiries; extend as needed. */
export const COUNTRY_CODES: Record<string, string> = {
  qatar: 'QA', uae: 'AE', 'united arab emirates': 'AE', dubai: 'AE', 'abu dhabi': 'AE', 'saudi arabia': 'SA', ksa: 'SA', saudi: 'SA', kuwait: 'KW', bahrain: 'BH', oman: 'OM',
  india: 'IN', pakistan: 'PK', bangladesh: 'BD', 'sri lanka': 'LK', china: 'CN', 'hong kong': 'HK', taiwan: 'TW', japan: 'JP', korea: 'KR', 'south korea': 'KR', singapore: 'SG',
  malaysia: 'MY', indonesia: 'ID', thailand: 'TH', vietnam: 'VN', philippines: 'PH', turkey: 'TR', egypt: 'EG', 'united kingdom': 'GB', uk: 'GB', england: 'GB', germany: 'DE',
  netherlands: 'NL', belgium: 'BE', france: 'FR', italy: 'IT', spain: 'ES', usa: 'US', 'united states': 'US', america: 'US', canada: 'CA', australia: 'AU', brazil: 'BR', 'south africa': 'ZA',
};

export interface PortPlace { country: string; port: string | null; code: string | null }

/** Ports by name and alias, from the UN/LOCODE reference table, so "Busan", "Pusan" and "KRPUS" are the same place. */
export class PortIndex {
  private readonly byName = new Map<string, PortPlace>();
  private readonly byCode = new Map<string, PortPlace>();

  constructor(rows: Array<{ code: string; country: string; name: string }>) {
    for (const r of rows) {
      const names = String(r.name).split('|').map((n) => n.trim()).filter(Boolean);
      const place: PortPlace = { country: r.country, port: titleCase(names[0] ?? r.code), code: r.code };
      this.byCode.set(r.code.toUpperCase(), place);
      for (const n of names) this.byName.set(norm(n), place);
    }
  }

  /** "Busan", "Busan, South Korea", "Port of Hamad", "KRPUS" or "Qatar" -> where it is. Null when unknown. */
  resolve(text: string): PortPlace | null {
    const parts = text.split(/[,/]/).map((p) => norm(p)).filter(Boolean);
    let port: PortPlace | null = null;
    let country: string | null = null;
    for (const p of parts) {
      const hit = this.byName.get(p) ?? this.byName.get(p.replace(/^port( of)? /, '')) ?? (/^[a-z]{5}$/.test(p) ? this.byCode.get(p.toUpperCase()) : undefined);
      if (hit && !port) port = hit;
      const c = COUNTRY_CODES[p] ?? (/^[a-z]{2}$/.test(p) && Object.values(COUNTRY_CODES).includes(p.toUpperCase()) ? p.toUpperCase() : undefined);
      if (c && !country) country = c;
    }
    if (port) return { ...port, country: port.country };
    return country ? { country, port: null, code: null } : null;
  }

  /**
   * Every distinct port that answers to this name: it is one of the port's names, or a whole-word part of one ("Doha" is in
   * "Hamad Port Doha" as well as being Doha port itself). More than one means the customer's word does not say which port.
   */
  candidates(text: string): PortPlace[] {
    const q = norm(text.replace(/^port( of)? /i, ''));
    if (!q) return [];
    const found = new Map<string, PortPlace>();
    for (const [alias, place] of this.byName) {
      if (alias === q || ` ${alias} `.includes(` ${q} `)) found.set(place.code ?? alias, place);
    }
    return [...found.values()];
  }

  /** Every alias, longest first (for finding places inside a sentence). */
  get names(): string[] {
    return [...this.byName.keys()].sort((a, b) => b.length - a.length);
  }
  placeFor(name: string): PortPlace | undefined { return this.byName.get(name); }
}

export async function loadPortIndex(tx: Tx): Promise<PortIndex> {
  return new PortIndex((await tx.query(`SELECT code, country, name FROM ref_unlocode`)).rows);
}

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const titleCase = (s: string) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
