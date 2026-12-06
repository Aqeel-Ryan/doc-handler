import type { Tx } from '@spot/db';
import { fullKey, PortResolver } from './port-resolver.ts';
import { recordReview, type ReviewInput } from '../review-log.ts';
import { PORT_ROW_SQL, type PortRow } from './ports.ts';

/**
 * The company's own place names: what a person confirmed once ("Doha port" -> QAHMD). Stored in company_port_alias (alias_norm = fullKey of the words, locode).
 * Row-level security filters by company, so every function here runs inside withTenant. An alias is only ever saved from a person's confirmation, never from a guess.
 */
export const aliasNorm = fullKey;

let refCache: { key: string; rows: PortRow[] } | null = null;
async function refRows(tx: Tx): Promise<PortRow[]> {
  const key = (await tx.query(`SELECT (SELECT count(*) FROM ref_unlocode)::text || '|' || coalesce((SELECT loaded_at::text FROM ref_dataset WHERE name = 'unlocode'), '') AS k`)).rows[0].k as string;
  if (!refCache || refCache.key !== key) refCache = { key, rows: (await tx.query(PORT_ROW_SQL)).rows as PortRow[] };
  return refCache.rows;
}
let resolverCache: { rows: PortRow[]; base: PortResolver } | null = null;

/** The reference table is read and indexed once (it holds about 116,000 places after the full import) and again only when it changes. The company's aliases are read every time. */
export async function loadPortResolver(tx: Tx): Promise<PortResolver> {
  const rows = await refRows(tx);
  if (!resolverCache || resolverCache.rows !== rows) resolverCache = { rows, base: new PortResolver(rows) };
  const home = ((await tx.query(`SELECT trim(country) AS c FROM company LIMIT 1`)).rows[0]?.c as string | undefined) ?? null;
  return resolverCache.base.withAliases(await loadCompanyAliases(tx)).withHome(home);
}

export async function loadCompanyAliases(tx: Tx): Promise<Map<string, string>> {
  return new Map((await tx.query(`SELECT alias_norm, locode FROM company_port_alias`)).rows.map((r) => [r.alias_norm as string, r.locode as string]));
}

/** Saves (or changes) the company's alias for what was written. The words must make a key of 2 to 120 characters and the place must be in ref_unlocode. */
export async function saveCompanyAlias(tx: Tx, written: string, locode: string, confirmedBy: string | null, source: 'confirmed' | 'manual' = 'confirmed', context: { rfqId?: string | null; ctx?: ReviewInput['ctx'] } = {}): Promise<{ aliasNorm: string; locode: string }> {
  const key = aliasNorm(written);
  if (key.length < 2 || key.length > 120) throw new Error('An alias needs 2 to 120 characters.');
  const code = locode.trim().toUpperCase();
  const found = await tx.query(`SELECT 1 FROM ref_unlocode WHERE code = $1`, [code]);
  if (!found.rowCount) throw new Error(`${code} is not a place in the UN/LOCODE table.`);
  const before = confirmedBy && source === 'confirmed' ? (await loadPortResolver(tx)).resolve(written) : null;
  const systemBefore = before === null ? null : before.status === 'known' ? before.code : before.status === 'uncertain' ? before.suggestions[0]?.code ?? null : null;
  await tx.query(
    `INSERT INTO company_port_alias (tenant_id, alias_norm, locode, confirmed_by, source) VALUES (app_current_tenant(), $1, $2, $3, $4)
     ON CONFLICT (tenant_id, alias_norm) DO UPDATE SET locode = EXCLUDED.locode, confirmed_by = EXCLUDED.confirmed_by, confirmed_at = now(), source = EXCLUDED.source`,
    [key, code, confirmedBy, source]);
  // review log R1: a person confirming what a written place means (not the Settings list, which is a manual entry). The system's answer is what the resolver said BEFORE this alias existed.
  if (source === 'confirmed' && confirmedBy) {
    await recordReview(tx, { kind: 'place', actor: confirmedBy, field: 'locode', rfqId: context.rfqId ?? null, ctx: context.ctx ?? null, systemAnswer: systemBefore, personAnswer: code });
  }
  return { aliasNorm: key, locode: code };
}

export async function removeCompanyAlias(tx: Tx, written: string): Promise<boolean> {
  return (await tx.query(`DELETE FROM company_port_alias WHERE alias_norm = $1`, [aliasNorm(written)])).rowCount === 1;
}

export async function listCompanyAliases(tx: Tx): Promise<Array<{ id: string; aliasNorm: string; locode: string; placeName: string | null; source: 'starter' | 'confirmed' | 'manual'; confirmedBy: string | null; confirmedAt: Date }>> {
  return (await tx.query(`SELECT a.id, a.alias_norm AS "aliasNorm", a.locode, u.name AS "placeName", a.source, a.confirmed_by AS "confirmedBy", a.confirmed_at AS "confirmedAt"
                          FROM company_port_alias a LEFT JOIN ref_unlocode u ON u.code = a.locode ORDER BY a.alias_norm`)).rows;
}
