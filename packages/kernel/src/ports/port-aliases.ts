import { createHash } from 'node:crypto';
import type { Tx } from '@spot/db';
import { fullKey, PortResolver } from './port-resolver.ts';
import { recordReview, type ReviewInput } from '../review-log.ts';
import type { PlaceMode } from '../learning/apply.ts';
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
export async function loadPortResolver(tx: Tx, o: { rfqId?: string } = {}): Promise<PortResolver> {
  const rows = await refRows(tx);
  if (!resolverCache || resolverCache.rows !== rows) resolverCache = { rows, base: new PortResolver(rows) };
  const home = ((await tx.query(`SELECT trim(country) AS c FROM company LIMIT 1`)).rows[0]?.c as string | undefined) ?? null;
  const aliases = await loadCompanyAliases(tx);
  // what a person confirmed on THIS RFQ (decision 43): the same written text on the same RFQ means the same place, without asking again and without being a company-wide alias
  if (o.rfqId) for (const [k, v] of await loadRfqPlaceAliases(tx, o.rfqId)) aliases.set(k, v);
  return resolverCache.base.withAliases(aliases).withHome(home);
}

export async function loadCompanyAliases(tx: Tx): Promise<Map<string, string>> {
  return new Map((await tx.query(`SELECT alias_norm, locode FROM company_port_alias`)).rows.map((r) => [r.alias_norm as string, r.locode as string]));
}

/** Saves (or changes) the company's alias for what was written. The words must make a key of 2 to 120 characters and the place must be in ref_unlocode. */
export async function saveCompanyAlias(tx: Tx, written: string, locode: string, confirmedBy: string | null, source: 'confirmed' | 'manual' = 'confirmed', context: { rfqId?: string | null; ctx?: ReviewInput['ctx'] } = {}): Promise<{ aliasNorm: string; locode: string; remembered?: false }> {
  const key = aliasNorm(written);
  if (key.length < 2 || key.length > 120) throw new Error('An alias needs 2 to 120 characters.');
  const code = locode.trim().toUpperCase();
  const found = await tx.query(`SELECT 1 FROM ref_unlocode WHERE code = $1`, [code]);
  if (!found.rowCount) throw new Error(`${code} is not a place in the UN/LOCODE table.`);
  const resolver = source === 'confirmed' ? await loadPortResolver(tx) : null;
  if (resolver?.countryOf(written)) return { aliasNorm: key, locode: code, remembered: false };
  const before = confirmedBy ? resolver?.resolve(written) ?? null : null;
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

/**
 * A person confirms what a written place means ON AN RFQ (decision 46): the review is logged and the company's learning takes it (one more agreeing review for this words-and-mode key, from this RFQ), but NO
 * company-wide alias is written here: the words are suggested to everyone after enough agreeing reviews from different RFQs, and not before. (A company-level confirmation with no RFQ, and the Settings list, still
 * write an alias through saveCompanyAlias.) `target` says where on the RFQ the value goes (lane1.origin, lane2.dest, quote:<id>.stop ...).
 */
export async function recordPlaceConfirmation(tx: Tx, actor: string, written: string, locode: string, o: { rfqId: string; ctx?: ReviewInput['ctx']; mode: PlaceMode; target: string }): Promise<{ aliasNorm: string; locode: string; remembered?: false }> {
  const key = aliasNorm(written);
  if (key.length < 2 || key.length > 120) throw new Error('An alias needs 2 to 120 characters.');
  const code = locode.trim().toUpperCase();
  if (!(await tx.query(`SELECT 1 FROM ref_unlocode WHERE code = $1`, [code])).rowCount) throw new Error(`${code} is not a place in the UN/LOCODE table.`);
  const resolver = await loadPortResolver(tx, { rfqId: o.rfqId });
  if (resolver.countryOf(written)) return { aliasNorm: key, locode: code, remembered: false };
  const before = resolver.resolve(written, null, o.mode);
  const systemBefore = before.status === 'known' ? before.code : before.status === 'uncertain' ? before.suggestions[0]?.code ?? null : null;
  await rememberRfqPlace(tx, { rfqId: o.rfqId, written, locode: code, actor });
  await recordReview(tx, { kind: 'place', actor, field: 'locode', rfqId: o.rfqId, ctx: o.ctx ?? null, systemAnswer: systemBefore, personAnswer: code, learn: { phrase: written, value: code, scope: { type: 'company', ref: '' }, mode: o.mode, target: o.target } });
  return { aliasNorm: key, locode: code };
}

/** The field of rfq_confirmation that holds "these written words mean this place" for ONE RFQ. Not a field of the dependency map: what words mean does not change when the lane's facts do. */
export const RFQ_PLACE_FIELD = 'place_text';

/** A person confirmed what written words mean on this RFQ: remembered for this RFQ only (a later confirmation of the same words replaces it). */
export async function rememberRfqPlace(tx: Tx, o: { rfqId: string; written: string; locode: string; actor: string }): Promise<void> {
  const key = aliasNorm(o.written);
  if (key.length < 2) return;
  const hash = createHash('sha256').update(key).digest('hex');
  await tx.query(`UPDATE rfq_confirmation SET state = 'invalidated', ended_at = now(), ended_by = $4, ended_reason = 'replaced' WHERE rfq_id = $1 AND field = $2 AND text_hash = $3 AND state = 'live'`, [o.rfqId, RFQ_PLACE_FIELD, hash, o.actor]);
  const by = /^user:([0-9a-f-]{36})$/i.exec(o.actor)?.[1] ?? null;
  await tx.query(
    `INSERT INTO rfq_confirmation (tenant_id, rfq_id, field, target_key, text_hash, text_shown, answer, basis, by_user) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, 'person', $7)`,
    [o.rfqId, RFQ_PLACE_FIELD, key.slice(0, 80), hash, o.written.slice(0, 300), JSON.stringify({ locode: o.locode }), by]);
}

/** The place words a person confirmed on this RFQ, as the resolver's alias keys. */
export async function loadRfqPlaceAliases(tx: Tx, rfqId: string): Promise<Map<string, string>> {
  const rows = (await tx.query(`SELECT text_shown, answer FROM rfq_confirmation WHERE rfq_id = $1 AND field = $2 AND state = 'live'`, [rfqId, RFQ_PLACE_FIELD])).rows;
  return new Map(rows.filter((r) => r.text_shown && r.answer?.locode).map((r) => [aliasNorm(r.text_shown as string), r.answer.locode as string]));
}
