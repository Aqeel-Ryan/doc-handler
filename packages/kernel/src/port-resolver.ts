import type { Tx } from '@marsa/db';
import { canonicalPortCode, type PortMode } from './port-codes.ts';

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

/**
 * Ports, normalised to UN/LOCODE. Order of trust:
 *   1. the company's own alias ("Doha port" -> QAHMD), which a person confirmed earlier;
 *   2. a UN/LOCODE written as such ("QAHMD"), when it is in the reference table;
 *   3. one of the reference names of a port (ref_unlocode), exactly (ignoring case, punctuation, "port of" and a trailing country code).
 * Anything else is UNCERTAIN: MARSA offers suggestions (similar names, the same country first) and a person picks one, which is then saved as the company's alias.
 * Nothing is guessed: an uncertain port is never matched automatically.
 */
export interface PortRef { code: string; country: string; name: string; names: string[]; /** curated in the seed (a name here is one we chose to know) */ seed?: boolean; /** the UN/LOCODE function says sea port, or it is one of the seed's curated ports (a forwarder's own list: e.g. CNSHA, which UNECE lists as the airport but every booking system uses for Shanghai port) */ seaPort?: boolean }
export type PortResolution =
  | { status: 'known'; code: string; country: string; name: string; via: 'alias' | 'code' | 'name' }
  | { status: 'uncertain'; raw: string; suggestions: Array<{ code: string; country: string; name: string; score: number }> }
  | { status: 'empty' };

export const aliasKey = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\bport of\b|\bport\b|\bthe\b|\bseaport\b|\bterminal\b/g, ' ').replace(/[^a-z0-9؀-ۿ]+/g, ' ').trim().replace(/\s+/g, ' ');
/** A name as written, only case, accents and punctuation ignored: "Port Klang", "port klang" and "PORT-KLANG" are one key. "Port", "Mina" and "Puerto" are kept: they are part of the name. */
export const fullKey = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9؀-ۿ]+/g, ' ').trim().replace(/\s+/g, ' ');
/** The ways a UN/LOCODE name is also written: the whole name, without a trailing "(...)", before a "/" (the place it lies in), before a ",". */
const nameForms = (n: string): string[] => [...new Set([n, n.replace(/\s*\([^)]*\)\s*$/, ''), n.split('/')[0]!, n.split(',')[0]!].map((x) => fullKey(x)).filter(Boolean))];
const titleCase = (s: string) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

export class PortResolver {
  private byCode = new Map<string, PortRef>();
  private byName = new Map<string, PortRef[]>();
  /** Names exactly as written (nothing stripped): tried before the loose match. */
  private byFull = new Map<string, PortRef[]>();
  constructor(refs: Array<{ code: string; country: string; name: string; source?: string | null; functions?: string | null }>, private readonly aliases: Map<string, string>) {
    for (const r of refs) {
      const names = String(r.name).split('|').map((x) => x.trim()).filter(Boolean);
      const ref: PortRef = { code: r.code, country: r.country.trim(), name: titleCase(names[0] ?? r.code), names, seed: r.source === 'seed', seaPort: (r.functions ?? '')[0] === '1' || (r.source === 'seed' && !r.functions) };   // a curated place with no function is a port we chose; one the seed marks as a road terminal is not
      this.byCode.set(r.code, ref);
      for (const n of names) for (const fk of nameForms(n)) { const l = this.byFull.get(fk) ?? this.byFull.set(fk, []).get(fk)!; if (!l.some((x) => x.code === ref.code)) l.push(ref); }
      for (const n of names) { const k = aliasKey(n); const list = this.byName.get(k) ?? this.byName.set(k, []).get(k)!; if (!list.some((x) => x.code === ref.code)) list.push(ref); }
    }
  }
  ref(code: string): PortRef | undefined { return this.byCode.get(code.toUpperCase()); }
  /** The same reference index with another set of company aliases (the index is shared, not copied). */
  withAliases(aliases: Map<string, string>): PortResolver { return Object.assign(Object.create(PortResolver.prototype) as PortResolver, this, { aliases }); }

  /** A found place, with its code made canonical for the leg's mode (a sea leg's "CNSHA" is CNSGH; an air leg's stays CNSHA). */
  private known(r: { code: string; country: string; name: string }, via: 'alias' | 'code' | 'name', mode: PortMode): PortResolution {
    const code = canonicalPortCode(r.code, mode);
    if (code === r.code) return { status: 'known', code: r.code, country: r.country, name: r.name, via };
    const c = this.byCode.get(code);
    return { status: 'known', code, country: c?.country ?? code.slice(0, 2), name: c?.name ?? r.name, via };
  }

  resolve(raw: string | null | undefined, countryHint?: string | null, mode: PortMode = 'sea'): PortResolution {
    const text = (raw ?? '').trim();
    if (!text) return { status: 'empty' };
    // "Jebel Ali, AE" / "Jebel Ali (AE)": the country is a hint, the port is the rest
    const m = /^(.*?)[\s,(/-]+([A-Za-z]{2})\)?$/.exec(text);
    const hint = (countryHint ?? (m && m[1]!.trim().length >= 2 ? m[2] : null))?.toUpperCase() ?? null;
    const name = m && m[1]!.trim().length >= 2 && /^[A-Za-z]{2}$/.test(m[2]!) ? m[1]!.trim() : text;
    for (const candidate of [text, name]) {
      const k = aliasKey(candidate);
      const a = this.aliases.get(k);
      if (a && this.byCode.has(a)) return this.known(this.byCode.get(a)!, 'alias', mode);
      if (a) return this.known({ code: a, country: a.slice(0, 2), name: candidate }, 'alias', mode); // an alias to a code the small reference table does not hold
    }
    const asCode = text.toUpperCase().replace(/\s+/g, '');
    if (/^[A-Z]{2}[A-Z2-9]{3}$/.test(asCode) && (this.byCode.has(asCode) || canonicalPortCode(asCode, mode) !== asCode)) return this.known(this.byCode.get(asCode) ?? { code: asCode, country: asCode.slice(0, 2), name: asCode }, 'code', mode);
    // 1. The name exactly as written ("Port Klang", "Mina Zayed", "Puerto Madryn"): "Port", "Mina" and "Puerto" are part of the name here, never stripped.
    for (const candidate of [name, text]) {
      const exact = this.choose(this.byFull.get(fullKey(candidate)) ?? [], hint);
      if (exact.length === 1) return this.known(exact[0]!, 'name', mode);
      if (exact.length > 1) return { status: 'uncertain', raw: text, suggestions: this.suggest(name, hint) };
    }
    // 2. The loose match: "Port of Hamad" is Hamad.
    for (const candidate of [name, text]) {
      const hits = this.choose(this.byName.get(aliasKey(candidate)) ?? [], hint);
      if (hits.length === 1) return this.known(hits[0]!, 'name', mode);
    }
    return { status: 'uncertain', raw: text, suggestions: this.suggest(name, hint) };
  }

  /**
   * Several places answer to a name (the full UN/LOCODE table has many homonyms). In order: only the places in the country the text names, if it names one; a place with the port function
   * over an inland one; the one we curated (the seed); then, if still several, they are all returned and the caller says uncertain: a person picks.
   */
  private choose(hits: PortRef[], hint: string | null): PortRef[] {
    let h = hint ? hits.filter((r) => r.country === hint) : hits;
    if (h.length > 1) { const ports = h.filter((r) => r.seaPort); if (ports.length) h = ports; }
    if (h.length > 1) { const seeded = h.filter((r) => r.seed); if (seeded.length === 1) h = seeded; }
    return h;
  }

  /** Similar names (and a code that looks like a UN/LOCODE but is not in the table), best first. Suggestions only. */
  suggest(text: string, hint: string | null, max = 5): Array<{ code: string; country: string; name: string; score: number }> {
    const q = aliasKey(text);
    if (!q) return [];
    const scored = new Map<string, { code: string; country: string; name: string; score: number }>();
    for (const [k, refs] of this.byName) {
      let s = jaroWinkler(q, k);
      if (` ${k} `.includes(` ${q} `) || ` ${q} `.includes(` ${k} `)) s = Math.max(s, 0.9);
      for (const r of refs) {
        const score = s + (hint && r.country === hint ? 0.05 : 0);
        if (score >= 0.8 && (scored.get(r.code)?.score ?? 0) < score) scored.set(r.code, { code: r.code, country: r.country, name: r.name, score: Math.round(Math.min(score, 1) * 100) / 100 });
      }
    }
    return [...scored.values()].sort((a, b) => b.score - a.score).slice(0, max);
  }
}

/** The reference table is large once the full UN/LOCODE release is loaded (about 116,000 places): it is read and indexed once, and again only when it changes. The company's aliases are read every time. */
let refCache: { key: string; base: PortResolver } | null = null;
export const refKey = async (tx: Tx): Promise<string> =>
  (await tx.query(`SELECT (SELECT count(*) FROM ref_unlocode)::text || '|' || coalesce((SELECT loaded_at::text FROM ref_dataset WHERE name = 'unlocode'), '') AS k`)).rows[0].k as string;

export async function loadPortResolver(tx: Tx): Promise<PortResolver> {
  const key = await refKey(tx);
  if (!refCache || refCache.key !== key) refCache = { key, base: new PortResolver((await tx.query(`SELECT code, country, name, source, functions FROM ref_unlocode`)).rows, new Map()) };
  const aliases = new Map((await tx.query(`SELECT alias_key, code FROM port_alias`)).rows.map((r) => [r.alias_key as string, r.code as string]));
  return refCache.base.withAliases(aliases);
}

