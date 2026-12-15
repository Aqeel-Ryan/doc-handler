import { canonicalPortCode, type PortMode } from './port-codes.ts';
import type { PortRef, PortResolution, PortRow, PortSuggestion } from './ports.ts';

export function jaroWinkler(a: string, b: string): number {
  if (a === b) return 1;
  if (!a || !b) return 0;
  const range = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const am: boolean[] = new Array(a.length).fill(false), bm: boolean[] = new Array(b.length).fill(false);
  let m = 0;
  for (let i = 0; i < a.length; i++) {
    for (let j = Math.max(0, i - range); j < Math.min(b.length, i + range + 1); j++) {
      if (!bm[j] && a[i] === b[j]) { am[i] = bm[j] = true; m++; break; }
    }
  }
  if (!m) return 0;
  let t = 0, k = 0;
  for (let i = 0; i < a.length; i++) if (am[i]) { while (!bm[k]) k++; if (a[i] !== b[k]) t++; k++; }
  const jaro = (m / a.length + m / b.length + (m - t / 2) / m) / 3;
  let l = 0;
  while (l < 4 && a[l] === b[l]) l++;
  return jaro + l * 0.1 * (1 - jaro);
}

/** Arabic letters folded the way people write them: no marks, no tatweel, one alef, ya for alef maksura, ha for ta marbuta; Arabic-Indic digits to ASCII. */
const foldArabic = (s: string) => s.replace(/[ً-ٰٟـ]/g, '').replace(/[آأإٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
  .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0));

/**
 * A name as written, with only case, accents, Arabic marks and punctuation ignored: "Port Klang", "port klang" and "PORT-KLANG" are one key.
 * "Port", "Mina" and "Puerto" are kept: they are part of the name. This is also the key of a company's own alias (company_port_alias.alias_norm).
 */
export const fullKey = (s: string) => foldArabic(s.normalize('NFKD').replace(/[̀-ͯ]/g, '')).toLowerCase().replace(/[^a-z0-9؀-ۿ]+/g, ' ').trim().replace(/\s+/g, ' ');
/** The loose key: also drops "port of", "port", "the", "seaport", "terminal" ("Port of Hamad" is Hamad). */
export const looseKey = (s: string) => fullKey(s).replace(/\b(port of|port|the|seaport|terminal)\b/g, ' ').trim().replace(/\s+/g, ' ');

/** The ways a UN/LOCODE name is also written: the whole name, without a trailing "(...)", before a "/" (the place it lies in), before a ",", and without UNECE's "BGN/PCGN1956 - " prefix. */
const nameForms = (n: string): string[] => {
  const bare = n.replace(/^BGN\/PCGN\d+\s*-\s*/i, '');
  return [...new Set([n, bare, bare.replace(/\s*\([^)]*\)\s*$/, ''), bare.split('/')[0]!, bare.split(',')[0]!].map(fullKey).filter(Boolean))];
};

/** Country names (and a few common spellings) -> ISO 3166 alpha-2. Used only to read "Busan, South Korea". */
export const COUNTRY_CODES: Record<string, string> = {
  qatar: 'QA', uae: 'AE', 'united arab emirates': 'AE', 'saudi arabia': 'SA', ksa: 'SA', kuwait: 'KW', bahrain: 'BH', oman: 'OM', jordan: 'JO', iraq: 'IQ', iran: 'IR',
  india: 'IN', pakistan: 'PK', bangladesh: 'BD', 'sri lanka': 'LK', china: 'CN', 'hong kong': 'HK', taiwan: 'TW', japan: 'JP', korea: 'KR', 'south korea': 'KR', singapore: 'SG',
  malaysia: 'MY', indonesia: 'ID', thailand: 'TH', vietnam: 'VN', philippines: 'PH', turkey: 'TR', egypt: 'EG', 'united kingdom': 'GB', uk: 'GB', england: 'GB', germany: 'DE',
  netherlands: 'NL', belgium: 'BE', france: 'FR', italy: 'IT', spain: 'ES', usa: 'US', 'united states': 'US', america: 'US', canada: 'CA', australia: 'AU', brazil: 'BR', 'south africa': 'ZA',
};

const AIR = (r: PortRef) => r.air;

/** Names forwarders write that UN/LOCODE spells another way, or that several places answer to where trade means one of them (owner, 14 Dec 2026). A company's own confirmed alias comes first. */
export const TRADE_NAMES: Record<string, string> = {
  'nhava sheva': 'INNSA', jnpt: 'INNSA', frankfurt: 'DEFRA', cochin: 'INCOK', kochi: 'INCOK', dammam: 'SADMM', yantian: 'CNYTN', rotterdam: 'NLRTM', antwerp: 'BEANR', genoa: 'ITGOA',
  alexandria: 'EGALY', sokhna: 'EGSOK', 'ain sokhna': 'EGSOK', aqaba: 'JOAQJ', 'umm qasr': 'IQUQR',
};

/** A country's plain name for "taken as Doha, Qatar": the longest written name we know for the code, else the code. */
export function countryName(cc: string): string {
  const names = Object.entries(COUNTRY_CODES).filter(([, c]) => c === cc).map(([n]) => n).sort((a, b) => b.length - a.length);
  return names[0] ? names[0].replace(/\b\w/g, (m) => m.toUpperCase()) : cc;
}

/** Names that stay a question on purpose, with the places to choose from ("Doha port" is Doha or Hamad Port: forwarders mean both). Keyed by fullKey. */
export const DEFAULT_QUESTION_HINTS: Record<string, string[]> = { 'doha port': ['QADOH', 'QAHMD'] };

export class PortResolver {
  private byCode = new Map<string, PortRef>();
  private byFull = new Map<string, PortRef[]>();
  private byLoose = new Map<string, PortRef[]>();
  private byAirport = new Map<string, PortRef[]>();
  private countries = new Set<string>();
  private all: PortRef[] = [];

  /** `aliases`: the company's confirmed aliases, alias_norm (fullKey of what was written) -> LOCODE. */
  /**
   * `opts.loose` (default false): also match a name with "port of", "port", "terminal" dropped. Off by default because it silently answers a different place:
   * in UN/LOCODE "Doha port" would be Doha (QADOH), while forwarders mean Hamad Port (QAHMD). Off, such a name is uncertain; the loose match is then offered as a one-click suggestion.
   * `opts.homeCountry`: the company's own country. A name that several places answer to, exactly one of them in that country, is taken as that one: a stated, correctable assumption.
   * `opts.questions`: names that stay a question on purpose (fullKey -> LOCODEs to choose from).
   */
  constructor(rows: PortRow[], private readonly aliases: Map<string, string> = new Map(), private readonly opts: { loose?: boolean; homeCountry?: string | null; questions?: Record<string, string[]> } = {}) {
    for (const r of rows) {
      const names = [...new Set([r.name, r.nameAscii ?? ''].flatMap((x) => String(x).split('|')).map((x) => x.trim()).filter(Boolean))];
      const fn = r.functions ?? '';
      const ref: PortRef = {
        code: r.code.toUpperCase(), country: r.country.trim().toUpperCase(), name: r.name.split('|')[0]!.trim() || r.code, names, functions: fn, iata: r.iata ? r.iata.toUpperCase() : null,
        sea: fn[0] === '1', air: fn[3] === '4', road: fn[2] === '3', border: fn[7] === 'B',
      };
      this.all.push(ref);
      this.byCode.set(ref.code, ref);
      this.countries.add(ref.country);
      const add = (m: Map<string, PortRef[]>, k: string) => { if (!k) return; const l = m.get(k) ?? m.set(k, []).get(k)!; if (!l.some((x) => x.code === ref.code)) l.push(ref); };
      for (const n of names) { for (const fk of nameForms(n)) { add(this.byFull, fk); add(this.byLoose, looseKey(fk)); } add(this.byLoose, looseKey(n)); }
      // UN/LOCODE manual 3.9.1: the IATA column holds the IATA code only if it differs from the location code. So an airport row's airport code is its IATA
      // column when it has one, else the last three letters of its code.
      if (ref.air) add(this.byAirport, ref.iata ?? ref.code.slice(2));
    }
  }
  ref(code: string): PortRef | undefined { return this.byCode.get(code.toUpperCase()); }
  /** The same reference index with another set of company aliases (the index is shared, not copied). */
  withAliases(aliases: Map<string, string>): PortResolver { return Object.assign(Object.create(PortResolver.prototype) as PortResolver, this, { aliases }); }
  /** The same index for a company of this country (the company's own country decides a name that several places answer to). */
  withHome(homeCountry: string | null, questions: Record<string, string[]> = DEFAULT_QUESTION_HINTS): PortResolver {
    return Object.assign(Object.create(PortResolver.prototype) as PortResolver, this, { opts: { ...this.opts, homeCountry, questions } });
  }

  /** Every airport-function place whose airport code is this (usually one; a few codes name two places, e.g. BOM). */
  /** Places whose airport code is this. A place that carries the code in its own IATA column beats places that only END in those letters (BOM is the airport INCSI, not also the city INBOM). */
  byAirportCode(code: string): PortRef[] {
    const k = code.trim().toUpperCase();
    const hits = this.byAirport.get(k) ?? [];
    const explicit = hits.filter((h) => h.iata === k);
    return explicit.length ? explicit : hits;
  }

  /** A found place, with its code made canonical for the leg's mode (a sea leg's "CNSHA" is CNSGH; an air leg's stays CNSHA). */
  private known(r: { code: string; country: string; name: string }, via: 'alias' | 'code' | 'airport_code' | 'name', mode: PortMode, assumed?: string): PortResolution {
    // the canonical code for the leg's mode (a sea leg's CNSHA is CNSGH) only when the table really holds it: a code that is not a place is never returned
    const canon = canonicalPortCode(r.code, mode);
    const code = canon !== r.code && !this.byCode.has(canon) && this.byCode.has(r.code) ? r.code : canon;
    if (code === r.code) return { status: 'known', code: r.code, country: r.country, name: r.name, via, ...(assumed ? { assumed } : {}) };
    const c = this.byCode.get(code);
    return { status: 'known', code, country: c?.country ?? code.slice(0, 2), name: c?.name ?? r.name, via, ...(assumed ? { assumed } : {}) };
  }

  countryOf(s: string): string | null {
    const k = fullKey(s);
    const code = k.toUpperCase();
    return COUNTRY_CODES[k] ?? (/^[a-z]{2}$/.test(k) && (this.countries.has(code) || Object.values(COUNTRY_CODES).includes(code)) ? code : null);
  }

  /** "Busan, South Korea", "Jebel Ali, AE", "Jebel Ali (AE)": the country is a hint, the place is the rest. */
  private split(text: string): { name: string; hint: string | null } {
    const parts = text.split(',').map((p) => p.trim()).filter(Boolean);
    if (parts.length > 1) {
      const suffix = this.countryOf(parts[parts.length - 1]!);
      if (suffix) return { name: parts.slice(0, -1).join(', '), hint: suffix };
      const prefix = this.countryOf(parts[0]!);
      if (prefix) return { name: parts.slice(1).join(', '), hint: prefix };
    }
    const m = /^(.*\S)[\s(-]+([A-Z]{2})\)?$/.exec(text);
    if (m) { const cc = this.countryOf(m[2]!); if (cc) return { name: m[1]!.trim(), hint: cc }; }
    return { name: text, hint: null };
  }

  /**
   * Narrows the places that answer to a name. The country the text names, if it names one. Air: only places with the airport function (a place without one is not the answer
   * for an air lane, even when it is the only one of that name: the airport is often another row). Sea or road: when several answer, the ones with that mode's function.
   * Still several: they are all returned and the caller says uncertain.
   */
  private narrow(hits: PortRef[], hint: string | null, mode: PortMode): PortRef[] {
    let h = hint ? hits.filter((r) => r.country === hint) : hits;
    if (mode === 'air') return h.filter(AIR);
    if (h.length > 1) {
      const pick = mode === 'sea' ? h.filter((r) => r.sea) : h.filter((r) => r.road || r.border);
      if (pick.length) h = pick;
    }
    return h;
  }

  /**
   * Order of trust (a place is never guessed):
   *   1. the company's own alias, which a person confirmed earlier (company_port_alias), spelled exactly (case, accents, punctuation ignored);
   *   2. a UN/LOCODE written as such ("QAHMD", upper case), when it is in the table;
   *   3. air legs only: a three-letter airport code that exactly one airport-function place has (its IATA column, or when that is blank the last three letters of its code: manual 3.9.1);
   *   4. one of the reference names of exactly one place, spelled exactly (case, accents and punctuation ignored); with opts.loose also without "port of";
   * Anything else is "uncertain" with suggestions (similar names, the same country first) and a person picks one, which is then saved as the company's alias.
   * Two places of one name, an unknown name, a name whose only place has no airport on an air leg: all uncertain.
   */
  resolve(raw: string | null | undefined, countryHint?: string | null, mode: PortMode = 'sea'): PortResolution {
    const text = (raw ?? '').trim().replace(/\s+/g, ' ');
    if (!text) return { status: 'empty' };
    const sp = this.split(text);
    const hint = sp.hint ?? countryHint?.toUpperCase() ?? null;
    const name = sp.name;
    const uncertain = (reason: 'unknown' | 'ambiguous' | 'no_airport', extra: PortRef[] = []): PortResolution => {
      const sug = this.suggest(name, hint, 5, mode);
      for (const r of extra.slice().reverse()) if (!sug.some((s) => s.code === r.code)) sug.unshift({ code: r.code, country: r.country, name: r.name, score: 0.95 });
      // the loose match ("Doha port" is Doha) is only a suggestion, one click to accept and save as the company's alias
      const loose = this.narrow(this.byLoose.get(looseKey(name)) ?? [], hint, mode);
      const looseOne = loose.length === 1 ? loose[0]! : this.opts.homeCountry && loose.filter((r) => r.country === this.opts.homeCountry).length === 1 ? loose.find((r) => r.country === this.opts.homeCountry)! : null;
      if (looseOne && fullKey(name) !== looseKey(name) && !sug.some((s) => s.code === looseOne.code && s.loose)) sug.unshift({ code: looseOne.code, country: looseOne.country, name: looseOne.name, score: 0.97, loose: true });
      return { status: 'uncertain', raw: text, reason, suggestions: sug.slice(0, 5) };
    };

    // An old confirmation of a bare country code must never resolve it as a port.
    const bareCountry = this.countryOf(text);
    if (text.length === 2 && bareCountry) return { status: 'uncertain', raw: text, reason: 'unknown', suggestions: [] };

    // 1. the company's own alias
    for (const candidate of bareCountry ? [] : [text, name]) {
      const a = this.aliases.get(fullKey(candidate));
      if (a && (!hint || a.startsWith(hint))) { const r = this.byCode.get(a); return this.known(r ?? { code: a, country: a.slice(0, 2), name: candidate }, 'alias', mode); }
    }
    // 1a. the trade's own name for a port
    const trade = TRADE_NAMES[fullKey(name)];
    const tradeRef = trade ? this.byCode.get(trade) : undefined;
    if (tradeRef && (!hint || tradeRef.country === hint) && (mode !== 'air' || tradeRef.air)) return this.known(tradeRef, 'name', mode);
    // 1b. a name that stays a question on purpose
    const q = this.opts.questions?.[fullKey(text)];
    if (q) { const refs = q.map((c) => this.byCode.get(c)).filter((r): r is PortRef => !!r); if (refs.length > 1) return uncertain('ambiguous', refs); }
    // 2. a code, only when it is written as one (no lower case letters). A word that is also a code ("CAIRO" is a Canadian code) and also a place name is a tie.
    const asCode = text.toUpperCase().replace(/\s+/g, '');
    const typedAsCode = text === text.toUpperCase();
    const codeHit = /^[A-Z]{2}[A-Z2-9]{3}$/.test(asCode) && typedAsCode ? this.byCode.get(asCode) ?? (canonicalPortCode(asCode, mode) !== asCode ? this.byCode.get(canonicalPortCode(asCode, mode)) : undefined) : undefined;
    const nameHits = this.byFull.get(fullKey(name)) ?? this.byFull.get(fullKey(text)) ?? [];
    if (codeHit) {
      if (nameHits.some((n) => n.code !== codeHit.code)) return uncertain('ambiguous', [codeHit, ...nameHits]);
      return this.known(codeHit, 'code', mode);
    }
    if (/^[A-Z]{2}[A-Z2-9]{3}$/.test(asCode) && typedAsCode && !this.byCode.has(asCode) && canonicalPortCode(asCode, mode) !== asCode) return this.known({ code: asCode, country: asCode.slice(0, 2), name: asCode }, 'code', mode);
    // 3. airport code, air legs only: exactly one airport-function place has it
    if (mode === 'air' && /^[A-Za-z]{3}$/.test(text)) {
      const hits = this.byAirportCode(text);
      if (hits.length === 1) return this.known(hits[0]!, 'airport_code', mode);
      if (hits.length > 1) return uncertain('ambiguous', hits);
    }
    // 4. names: the full name as written ("Port Klang", "Mina Zayed", "Puerto Madryn"), then the loose form ("Port of Hamad" is Hamad)
    let sawName = false;
    for (const candidate of [name, text]) {
      const all = this.byFull.get(fullKey(candidate)) ?? [];
      if (all.length) sawName = true;
      const exact = this.narrow(all, hint, mode);
      if (exact.length === 1) return this.known(exact[0]!, 'name', mode);
      if (exact.length > 1) {
        // several places answer; exactly one is in the company's own country: take it, say so, and let a person correct it
        const home = this.opts.homeCountry ? exact.filter((r) => r.country === this.opts.homeCountry) : [];
        if (home.length === 1) return this.known(home[0]!, 'name', mode, `taken as ${home[0]!.name}, ${countryName(home[0]!.country)}`);
        return uncertain('ambiguous', exact);
      }
    }
    for (const candidate of this.opts.loose ? [name, text] : []) {
      const all = this.byLoose.get(looseKey(candidate)) ?? [];
      if (all.length) sawName = true;
      const hits = this.narrow(all, hint, mode);
      if (hits.length === 1) return this.known(hits[0]!, 'name', mode);
      if (hits.length > 1) return uncertain('ambiguous', hits);
    }
    return uncertain(mode === 'air' && sawName ? 'no_airport' : 'unknown');
  }

  /**
   * Similar names (best first), the same country first. Suggestions only, never an answer. On an air leg only places with the airport function are offered,
   * and a three-letter text also offers the airport places of that country whose code ends in those letters (the usual way a UN/LOCODE spells an airport: QADOH for DOH): a hint for a person, not a match.
   */
  suggest(text: string, hint: string | null, max = 5, mode: PortMode = 'sea'): PortSuggestion[] {
    const parts = this.split(text.trim());
    hint = parts.hint ?? hint;
    const q = looseKey(parts.name);
    if (!q) return [];
    const scored = new Map<string, PortSuggestion>();
    const put = (r: PortRef, s: number) => { const score = Math.round(Math.min(s + (hint && r.country === hint ? 0.05 : 0), 1) * 100) / 100; if (score >= 0.8 && (scored.get(r.code)?.score ?? 0) < score) scored.set(r.code, { code: r.code, country: r.country, name: r.name, score }); };
    if (mode === 'air' && /^[A-Za-z]{3}$/.test(text.trim())) {
      const suf = text.trim().toUpperCase();
      for (const r of this.all) if (r.air && r.code.slice(2) === suf) put(r, 0.9);
    }
    for (const [k, refs] of this.byLoose) {
      const contains = ` ${k} `.includes(` ${q} `) || ` ${q} `.includes(` ${k} `);
      if (!contains && Math.abs(k.length - q.length) > Math.max(6, q.length)) continue;
      let s = jaroWinkler(q, k);
      if (contains) s = Math.max(s, 0.9);
      if (s < 0.75) continue;
      for (const r of refs) if (mode !== 'air' || r.air) put(r, s);
    }
    return [...scored.values()].sort((a, b) => b.score - a.score || a.code.localeCompare(b.code)).slice(0, max);
  }
}
