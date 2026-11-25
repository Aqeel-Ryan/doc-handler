import type { Tx } from '@marsa/db';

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
export interface PortRef { code: string; country: string; name: string; names: string[] }
export type PortResolution =
  | { status: 'known'; code: string; country: string; name: string; via: 'alias' | 'code' | 'name' }
  | { status: 'uncertain'; raw: string; suggestions: Array<{ code: string; country: string; name: string; score: number }> }
  | { status: 'empty' };

export const aliasKey = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\bport of\b|\bport\b|\bthe\b|\bseaport\b|\bterminal\b/g, ' ').replace(/[^a-z0-9؀-ۿ]+/g, ' ').trim().replace(/\s+/g, ' ');
const titleCase = (s: string) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

export class PortResolver {
  private byCode = new Map<string, PortRef>();
  private byName = new Map<string, PortRef[]>();
  constructor(refs: Array<{ code: string; country: string; name: string }>, private readonly aliases: Map<string, string>) {
    for (const r of refs) {
      const names = String(r.name).split('|').map((x) => x.trim()).filter(Boolean);
      const ref: PortRef = { code: r.code, country: r.country.trim(), name: titleCase(names[0] ?? r.code), names };
      this.byCode.set(r.code, ref);
      for (const n of names) { const k = aliasKey(n); const list = this.byName.get(k) ?? this.byName.set(k, []).get(k)!; if (!list.some((x) => x.code === ref.code)) list.push(ref); }
    }
  }
  ref(code: string): PortRef | undefined { return this.byCode.get(code.toUpperCase()); }

  resolve(raw: string | null | undefined, countryHint?: string | null): PortResolution {
    const text = (raw ?? '').trim();
    if (!text) return { status: 'empty' };
    // "Jebel Ali, AE" / "Jebel Ali (AE)": the country is a hint, the port is the rest
    const m = /^(.*?)[\s,(/-]+([A-Za-z]{2})\)?$/.exec(text);
    const hint = (countryHint ?? (m && m[1]!.trim().length >= 2 ? m[2] : null))?.toUpperCase() ?? null;
    const name = m && m[1]!.trim().length >= 2 && /^[A-Za-z]{2}$/.test(m[2]!) ? m[1]!.trim() : text;
    for (const candidate of [text, name]) {
      const k = aliasKey(candidate);
      const a = this.aliases.get(k);
      if (a && this.byCode.has(a)) { const r = this.byCode.get(a)!; return { status: 'known', code: r.code, country: r.country, name: r.name, via: 'alias' }; }
      if (a) return { status: 'known', code: a, country: a.slice(0, 2), name: candidate, via: 'alias' }; // an alias to a code the small reference table does not hold
    }
    const asCode = text.toUpperCase().replace(/\s+/g, '');
    if (/^[A-Z]{2}[A-Z2-9]{3}$/.test(asCode) && this.byCode.has(asCode)) { const r = this.byCode.get(asCode)!; return { status: 'known', code: r.code, country: r.country, name: r.name, via: 'code' }; }
    for (const candidate of [name, text]) {
      const hits = (this.byName.get(aliasKey(candidate)) ?? []).filter((r) => !hint || r.country === hint);
      if (hits.length === 1) return { status: 'known', code: hits[0]!.code, country: hits[0]!.country, name: hits[0]!.name, via: 'name' };
    }
    return { status: 'uncertain', raw: text, suggestions: this.suggest(name, hint) };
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

export async function loadPortResolver(tx: Tx): Promise<PortResolver> {
  const refs = (await tx.query(`SELECT code, country, name FROM ref_unlocode`)).rows;
  const aliases = new Map((await tx.query(`SELECT alias_key, code FROM port_alias`)).rows.map((r) => [r.alias_key as string, r.code as string]));
  return new PortResolver(refs, aliases);
}

