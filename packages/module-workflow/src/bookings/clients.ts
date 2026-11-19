import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { WorkflowError } from '../jobs.ts';

/**
 * The client master and matching a name to it. Matching is on what a forwarder really has to go on:
 *   a CR or tax number (certain), the mail domain of a person at the client (strong), and the name with the noise taken out (W.L.L., LLC, Ltd, B.V., ذ.م.م).
 * Names are compared within one script. A client known in Arabic and English is matched through its aliases (add the other spelling as an alias): there is no
 * guessing between scripts. Matching never merges or creates anything by itself: it ranks candidates with the reasons, and a person chooses.
 */
const canon = (s: string) => s.normalize('NFKD').replace(/[\u064B-\u065F\u0670\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[\u0300-\u036F]/g, '').toLowerCase();
const LEGAL_NOISE = new Set([
  'wll', 'llc', 'ltd', 'limited', 'co', 'company', 'inc', 'incorporated', 'corp', 'corporation', 'bv', 'nv', 'gmbh', 'ag', 'sa', 'sarl', 'pvt', 'private', 'pjsc', 'psc', 'fze', 'fzco', 'fzc', 'est', 'establishment', 'the',
  'شركة', 'مؤسسة', 'المحدودة', 'محدودة', 'ذمم', 'ذ', 'م', 'ش', 'للتجارة', 'ومشتقاتها',
].map(canon));
const FREE_MAIL = new Set(['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'yahoo.com', 'icloud.com', 'me.com', 'proton.me', 'protonmail.com', 'aol.com', 'zoho.com']);

/** "ARGUS Middle East W.L.L." and "Argus Middle East WLL" give the same key. Arabic is kept as is (diacritics and tatweel removed, alef forms unified). */
export function nameKey(name: string): string {
  const base = canon(name);
  // "w.l.l." and "l.l.c." are one word each, and "ذ.م.م" too, before the punctuation goes.
  const joined = base.replace(/\b([a-z])\.\s*([a-z])\.\s*([a-z])\.?/g, '$1$2$3').replace(/\b([a-z])\.\s*([a-z])\.?(?=\s|$)/g, '$1$2').replace(/ذ\.?\s*م\.?\s*م\.?/g, 'ذمم');
  const tokens = joined.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((t) => t && !LEGAL_NOISE.has(t));
  return tokens.join(' ');
}

const trigrams = (s: string) => { const p = `  ${s} `; const out = new Map<string, number>(); for (let i = 0; i < p.length - 2; i++) out.set(p.slice(i, i + 3), (out.get(p.slice(i, i + 3)) ?? 0) + 1); return out; };
const dice = (a: string, b: string) => {
  if (!a || !b) return 0;
  const A = trigrams(a), B = trigrams(b);
  let hit = 0, na = 0, nb = 0;
  for (const [k, v] of A) { hit += Math.min(v, B.get(k) ?? 0); na += v; }
  for (const v of B.values()) nb += v;
  return (2 * hit) / (na + nb);
};
const tokenSet = (a: string, b: string) => { const A = new Set(a.split(' ')), B = new Set(b.split(' ')); const i = [...A].filter((x) => B.has(x)).length; return i / (A.size + B.size - i || 1); };
/** How alike two keys are, 0 to 1: the better of whole-name and word-by-word, so a missing word or a reordering is forgiven and a different company is not. */
export const nameScore = (a: string, b: string) => (a === b && a ? 1 : Math.max(dice(a, b), tokenSet(a, b)));

export const domainOf = (email: string | null | undefined) => { const d = email?.split('@')[1]?.toLowerCase().trim(); return d && !FREE_MAIL.has(d) ? d : null; };
const squash = (s: string | null | undefined) => (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export interface ClientRow { id: string; name: string; cr_no: string | null; tax_no: string | null; domains: string[]; emails: string[] }
export interface Candidate { client: ClientRow; score: number; level: 'certain' | 'strong' | 'possible'; reasons: string[] }
export const STRONG = 0.85;
export const POSSIBLE = 0.6;
/** Two client records this alike are offered to an admin as possible duplicates (a person decides; nothing merges by itself). */
export const DUPLICATE = 0.75;

/** Ranked candidates, best first. `certain` only for a CR or tax number that is the client's own. */
export async function matchClient(tx: Tx, q: { name?: string | null; cr?: string | null; tax?: string | null; email?: string | null }, limit = 5): Promise<Candidate[]> {
  const clients = (await tx.query(`SELECT c.id, c.name, c.name_key, c.cr_no, c.tax_no, c.domains, c.emails, COALESCE((SELECT array_agg(a.alias_key) FROM client_alias a WHERE a.client_id = c.id), '{}') AS alias_keys
    FROM client c WHERE c.merged_into IS NULL`)).rows as Array<ClientRow & { name_key: string; alias_keys: string[] }>;
  const key = q.name ? nameKey(q.name) : '';
  const dom = domainOf(q.email);
  const out: Candidate[] = [];
  for (const c of clients) {
    const reasons: string[] = [];
    let score = 0;
    let certain = false;
    if (q.cr && squash(q.cr) && squash(q.cr) === squash(c.cr_no)) { certain = true; reasons.push(`CR number ${c.cr_no}`); score = 1; }
    if (q.tax && squash(q.tax) && squash(q.tax) === squash(c.tax_no)) { certain = true; reasons.push(`tax number ${c.tax_no}`); score = 1; }
    if (key) {
      const best = Math.max(nameScore(key, c.name_key), ...c.alias_keys.map((k) => nameScore(key, k)));
      if (best >= POSSIBLE) { reasons.push(best >= 0.999 ? 'same name' : `name ${Math.round(best * 100)}% alike`); score = Math.max(score, best); }
    }
    if (dom && c.domains.includes(dom)) { reasons.push(`mail domain ${dom}`); score = Math.max(score, 0.9); }
    if (q.email && c.emails.includes(q.email.toLowerCase())) { reasons.push(`known address ${q.email.toLowerCase()}`); score = Math.max(score, 0.95); }
    if (!reasons.length) continue;
    out.push({ client: { id: c.id, name: c.name, cr_no: c.cr_no, tax_no: c.tax_no, domains: c.domains, emails: c.emails }, score, level: certain ? 'certain' : score >= STRONG ? 'strong' : 'possible', reasons });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, limit);
}

export async function createClient(tx: Tx, actor: string, c: { name: string; cr_no?: string | null; tax_no?: string | null; domains?: string[]; emails?: string[]; aliases?: string[] }): Promise<ClientRow> {
  const name = c.name.trim();
  if (name.length < 2) throw new WorkflowError('invalid', 'A client needs a name.');
  const key = nameKey(name);
  if (!key) throw new WorkflowError('invalid', 'That name is only legal-form words (W.L.L., LLC...). Write the company name.');
  const clash = (await tx.query(`SELECT id, name FROM client WHERE merged_into IS NULL AND ((cr_no IS NOT NULL AND cr_no = $1) OR (tax_no IS NOT NULL AND tax_no = $2))`, [c.cr_no || null, c.tax_no || null])).rows[0];
  if (clash) throw new WorkflowError('conflict', `${clash.name} already has that CR or tax number.`);
  const r = (await tx.query(
    `INSERT INTO client (tenant_id, name, name_key, cr_no, tax_no, domains, emails, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7) RETURNING id, name, cr_no, tax_no, domains, emails`,
    [name, key, c.cr_no || null, c.tax_no || null, [...new Set((c.domains ?? []).map((d) => d.toLowerCase()))], [...new Set((c.emails ?? []).map((d) => d.toLowerCase()))], actor])).rows[0];
  for (const a of c.aliases ?? []) await tx.query(`INSERT INTO client_alias (tenant_id, client_id, alias, alias_key) VALUES (app_current_tenant(), $1, $2, $3) ON CONFLICT DO NOTHING`, [r.id, a.trim(), nameKey(a)]);
  await audit(tx, { actor, action: 'client.created', entity: 'client', entityId: r.id, data: { name } });
  return r;
}

/** Remembers a person's address and mail domain on the client the booking was matched to, so the next mail from them matches by itself. */
export async function learnContact(tx: Tx, clientId: string, email: string | null | undefined): Promise<void> {
  if (!email) return;
  const dom = domainOf(email);
  await tx.query(`UPDATE client SET emails = (SELECT array_agg(DISTINCT x) FROM unnest(emails || $2::text[]) x), domains = (SELECT array_agg(DISTINCT x) FROM unnest(domains || $3::text[]) x) WHERE id = $1`, [clientId, [email.toLowerCase()], dom ? [dom] : []]);
}

/** Pairs that look like the same client, for the admin's merge screen: same CR or tax number, or names that match closely. */
export async function duplicateCandidates(tx: Tx): Promise<Array<{ a: ClientRow; b: ClientRow; reasons: string[] }>> {
  const all = (await tx.query(`SELECT id, name, name_key, cr_no, tax_no, domains, emails FROM client WHERE merged_into IS NULL ORDER BY name`)).rows as Array<ClientRow & { name_key: string }>;
  const out: Array<{ a: ClientRow; b: ClientRow; reasons: string[] }> = [];
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    const a = all[i]!, b = all[j]!, reasons: string[] = [];
    const s = nameScore(a.name_key, b.name_key);
    if (s >= DUPLICATE) reasons.push(s >= 0.999 ? 'same name' : `names ${Math.round(s * 100)}% alike`);
    if (a.domains.some((d) => b.domains.includes(d))) reasons.push('same mail domain');
    if (reasons.length) out.push({ a: { id: a.id, name: a.name, cr_no: a.cr_no, tax_no: a.tax_no, domains: a.domains, emails: a.emails }, b: { id: b.id, name: b.name, cr_no: b.cr_no, tax_no: b.tax_no, domains: b.domains, emails: b.emails }, reasons });
  }
  return out;
}

/** Merge `loser` into `winner`: bookings, aliases and contacts move over; the loser keeps its row (pointing at the winner) so nothing is lost or dangling. */
export async function mergeClients(tx: Tx, actor: string, winnerId: string, loserId: string): Promise<void> {
  if (winnerId === loserId) throw new WorkflowError('invalid', 'Choose two different clients.');
  const rows = (await tx.query(`SELECT id, name, cr_no, tax_no, domains, emails, name_key FROM client WHERE id = ANY($1) AND merged_into IS NULL FOR UPDATE`, [[winnerId, loserId]])).rows;
  const w = rows.find((r) => r.id === winnerId), l = rows.find((r) => r.id === loserId);
  if (!w || !l) throw new WorkflowError('not_found', 'Both clients must exist and not be merged already.');
  // The loser's numbers go on the winner only where it has none (the unique indexes would refuse a second owner).
  await tx.query(`UPDATE client SET cr_no = NULL, tax_no = NULL, merged_into = $2 WHERE id = $1`, [loserId, winnerId]);
  await tx.query(
    `UPDATE client SET cr_no = COALESCE(cr_no, $2), tax_no = COALESCE(tax_no, $3), domains = (SELECT array_agg(DISTINCT x) FROM unnest(domains || $4::text[]) x), emails = (SELECT array_agg(DISTINCT x) FROM unnest(emails || $5::text[]) x) WHERE id = $1`,
    [winnerId, l.cr_no, l.tax_no, l.domains, l.emails]);
  await tx.query(`INSERT INTO client_alias (tenant_id, client_id, alias, alias_key) VALUES (app_current_tenant(), $1, $2, $3) ON CONFLICT DO NOTHING`, [winnerId, l.name, l.name_key]);
  await tx.query(`INSERT INTO client_alias (tenant_id, client_id, alias, alias_key) SELECT tenant_id, $1, alias, alias_key FROM client_alias WHERE client_id = $2 ON CONFLICT DO NOTHING`, [winnerId, loserId]);
  await tx.query(`DELETE FROM client_alias WHERE client_id = $1`, [loserId]);
  await tx.query(`UPDATE booking SET client_id = $1 WHERE client_id = $2`, [winnerId, loserId]);
  await tx.query(`UPDATE booking SET consignee_client_id = $1 WHERE consignee_client_id = $2`, [winnerId, loserId]);
  await audit(tx, { actor, action: 'client.merged', entity: 'client', entityId: winnerId, data: { loser: loserId, loser_name: l.name } });
}
