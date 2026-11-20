import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { WorkflowError } from '../jobs.ts';
import { jaroWinkler } from '../sanctions/match.ts';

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

/** A person confirmed what a name means: saved as the company's alias. The code must be a UN/LOCODE in the reference table. */
export async function savePortAlias(tx: Tx, actor: string, alias: string, code: string): Promise<{ alias: string; code: string }> {
  const k = aliasKey(alias), c = code.toUpperCase().trim();
  if (k.length < 2) throw new WorkflowError('invalid', 'The name is too short to be an alias.');
  if (!/^[A-Z]{2}[A-Z2-9]{3}$/.test(c)) throw new WorkflowError('invalid', 'A UN/LOCODE is two letters for the country and three for the place, like QAHMD.');
  if (!(await tx.query(`SELECT 1 FROM ref_unlocode WHERE code = $1`, [c])).rows[0]) throw new WorkflowError('invalid', `${c} is not in the UN/LOCODE reference table loaded here. Load the full table (END-CHECKLIST) or choose a listed port.`);
  await tx.query(`INSERT INTO port_alias (tenant_id, alias_key, alias, code, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4) ON CONFLICT (tenant_id, alias_key) DO UPDATE SET code = EXCLUDED.code, created_by = EXCLUDED.created_by, created_at = now()`, [k, alias.trim().slice(0, 120), c, actor]);
  await audit(tx, { actor, action: 'ports.alias_saved', entity: 'port_alias', entityId: null, data: { alias: alias.trim().slice(0, 120), code: c } });
  return { alias: alias.trim(), code: c };
}

export async function listPortAliases(tx: Tx) {
  return (await tx.query(`SELECT a.alias, a.code, r.name AS port_name, a.created_by, a.created_at FROM port_alias a LEFT JOIN ref_unlocode r ON r.code = a.code ORDER BY a.created_at DESC`)).rows;
}
export async function deletePortAlias(tx: Tx, actor: string, alias: string): Promise<void> {
  const r = await tx.query(`DELETE FROM port_alias WHERE alias_key = $1 RETURNING code`, [aliasKey(alias)]);
  if (!r.rowCount) throw new WorkflowError('not_found', 'Not found.');
  await audit(tx, { actor, action: 'ports.alias_removed', entity: 'port_alias', entityId: null, data: { alias } });
}
