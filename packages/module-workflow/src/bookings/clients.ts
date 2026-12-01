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
  await tx.query(`UPDATE client SET emails = COALESCE((SELECT array_agg(DISTINCT x) FROM unnest(emails || $2::text[]) x), '{}'), domains = COALESCE((SELECT array_agg(DISTINCT x) FROM unnest(domains || $3::text[]) x), '{}') WHERE id = $1`, [clientId, [email.toLowerCase()], dom ? [dom] : []]);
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

export interface MergeSnapshot {
  loser: { name: string; name_key: string; cr_no: string | null; tax_no: string | null; domains: string[]; emails: string[]; alias_keys: string[] };
  winner_before: { cr_no: string | null; tax_no: string | null; domains: string[]; emails: string[] };
  aliases_added: string[];
  bookings: string[];
  consignee_bookings: string[];
}

/**
 * Merge `loser` into `winner`: bookings, aliases and contacts move over; the loser keeps its row (pointing at the winner) so nothing is lost or dangling.
 * What it changed is written to client_merge, so the merge can be undone (undoMerge) as long as it has not been undone already.
 */
export async function mergeClients(tx: Tx, actor: string, winnerId: string, loserId: string): Promise<string> {
  if (winnerId === loserId) throw new WorkflowError('invalid', 'Choose two different clients.');
  const rows = (await tx.query(`SELECT id, name, cr_no, tax_no, domains, emails, name_key FROM client WHERE id = ANY($1) AND merged_into IS NULL FOR UPDATE`, [[winnerId, loserId]])).rows;
  const w = rows.find((r) => r.id === winnerId), l = rows.find((r) => r.id === loserId);
  if (!w || !l) throw new WorkflowError('not_found', 'Both clients must exist and not be merged already.');
  const loserAliases = (await tx.query(`SELECT alias_key FROM client_alias WHERE client_id = $1`, [loserId])).rows.map((r) => r.alias_key as string);
  const winnerAliases = new Set((await tx.query(`SELECT alias_key FROM client_alias WHERE client_id = $1`, [winnerId])).rows.map((r) => r.alias_key as string));
  const added = [...new Set([l.name_key as string, ...loserAliases])].filter((k) => !winnerAliases.has(k) && k !== w.name_key);
  const bookings = (await tx.query(`SELECT id FROM booking WHERE client_id = $1`, [loserId])).rows.map((r) => r.id as string);
  const consignee = (await tx.query(`SELECT id FROM booking WHERE consignee_client_id = $1`, [loserId])).rows.map((r) => r.id as string);
  const snapshot: MergeSnapshot = {
    loser: { name: l.name, name_key: l.name_key, cr_no: l.cr_no, tax_no: l.tax_no, domains: l.domains, emails: l.emails, alias_keys: loserAliases },
    winner_before: { cr_no: w.cr_no, tax_no: w.tax_no, domains: w.domains, emails: w.emails }, aliases_added: added, bookings, consignee_bookings: consignee,
  };
  // The loser's numbers go on the winner only where it has none (the unique indexes would refuse a second owner).
  await tx.query(`UPDATE client SET cr_no = NULL, tax_no = NULL, merged_into = $2 WHERE id = $1`, [loserId, winnerId]);
  await tx.query(
    `UPDATE client SET cr_no = COALESCE(cr_no, $2), tax_no = COALESCE(tax_no, $3), domains = COALESCE((SELECT array_agg(DISTINCT x) FROM unnest(domains || $4::text[]) x), '{}'), emails = COALESCE((SELECT array_agg(DISTINCT x) FROM unnest(emails || $5::text[]) x), '{}') WHERE id = $1`,
    [winnerId, l.cr_no, l.tax_no, l.domains, l.emails]);
  await tx.query(`INSERT INTO client_alias (tenant_id, client_id, alias, alias_key) VALUES (app_current_tenant(), $1, $2, $3) ON CONFLICT DO NOTHING`, [winnerId, l.name, l.name_key]);
  await tx.query(`INSERT INTO client_alias (tenant_id, client_id, alias, alias_key) SELECT tenant_id, $1, alias, alias_key FROM client_alias WHERE client_id = $2 ON CONFLICT DO NOTHING`, [winnerId, loserId]);
  await tx.query(`DELETE FROM client_alias WHERE client_id = $1`, [loserId]);
  await tx.query(`UPDATE booking SET client_id = $1 WHERE client_id = $2`, [winnerId, loserId]);
  await tx.query(`UPDATE booking SET consignee_client_id = $1 WHERE consignee_client_id = $2`, [winnerId, loserId]);
  const id = (await tx.query(`INSERT INTO client_merge (tenant_id, winner_id, loser_id, snapshot, merged_by) VALUES (app_current_tenant(), $1, $2, $3, $4) RETURNING id`, [winnerId, loserId, JSON.stringify(snapshot), actor])).rows[0].id as string;
  await audit(tx, { actor, action: 'client.merged', entity: 'client', entityId: winnerId, data: { merge_id: id, loser: loserId, loser_name: l.name, bookings: bookings.length } });
  return id;
}

/** Puts a merge back as it was: the loser is its own client again, with its own details, aliases and bookings; the winner is as it was before. */
export async function undoMerge(tx: Tx, actor: string, mergeId: string): Promise<void> {
  const m = (await tx.query(`SELECT * FROM client_merge WHERE id = $1 FOR UPDATE`, [mergeId])).rows[0];
  if (!m) throw new WorkflowError('not_found', 'Not found.');
  if (m.undone_at) throw new WorkflowError('conflict', 'This merge was already undone.');
  const snap = m.snapshot as MergeSnapshot;
  const loser = (await tx.query(`SELECT merged_into FROM client WHERE id = $1 FOR UPDATE`, [m.loser_id])).rows[0];
  if (!loser || loser.merged_into !== m.winner_id) throw new WorkflowError('conflict', 'This client was merged again since: undo that merge first.');
  await tx.query(`UPDATE client SET cr_no = $2, tax_no = $3, domains = $4, emails = $5 WHERE id = $1`, [m.winner_id, snap.winner_before.cr_no, snap.winner_before.tax_no, snap.winner_before.domains, snap.winner_before.emails]);
  await tx.query(`UPDATE client SET merged_into = NULL, cr_no = $2, tax_no = $3, domains = $4, emails = $5 WHERE id = $1`, [m.loser_id, snap.loser.cr_no, snap.loser.tax_no, snap.loser.domains, snap.loser.emails]);
  const names = new Map<string, string>(); // alias_key -> alias text, from what the winner holds now
  for (const r of (await tx.query(`SELECT alias, alias_key FROM client_alias WHERE client_id = $1`, [m.winner_id])).rows) names.set(r.alias_key, r.alias);
  await tx.query(`DELETE FROM client_alias WHERE client_id = $1 AND alias_key = ANY($2)`, [m.winner_id, snap.aliases_added]);
  for (const k of snap.loser.alias_keys) await tx.query(`INSERT INTO client_alias (tenant_id, client_id, alias, alias_key) VALUES (app_current_tenant(), $1, $2, $3) ON CONFLICT DO NOTHING`, [m.loser_id, names.get(k) ?? k, k]);
  if (snap.bookings.length) await tx.query(`UPDATE booking SET client_id = $1 WHERE id = ANY($2) AND client_id = $3`, [m.loser_id, snap.bookings, m.winner_id]);
  if (snap.consignee_bookings.length) await tx.query(`UPDATE booking SET consignee_client_id = $1 WHERE id = ANY($2) AND consignee_client_id = $3`, [m.loser_id, snap.consignee_bookings, m.winner_id]);
  await tx.query(`UPDATE client_merge SET undone_by = $2, undone_at = now() WHERE id = $1`, [mergeId, actor]);
  await audit(tx, { actor, action: 'client.merge_undone', entity: 'client', entityId: m.winner_id, data: { merge_id: mergeId, loser: m.loser_id } });
}

export async function mergeLog(tx: Tx, limit = 50) {
  return (await tx.query(
    `SELECT m.id, m.merged_at, m.merged_by, m.undone_at, m.undone_by, w.name AS winner_name, l.name AS loser_name, m.winner_id, m.loser_id,
            jsonb_array_length(m.snapshot->'bookings') AS bookings, (m.undone_at IS NULL AND COALESCE(l.merged_into = m.winner_id, false)) AS can_undo
     FROM client_merge m JOIN client w ON w.id = m.winner_id JOIN client l ON l.id = m.loser_id ORDER BY m.merged_at DESC LIMIT $1`, [limit])).rows;
}

export interface DuplicateGroup { kind: 'number' | 'name'; a: ClientRow; b: ClientRow; reasons: string[] }
/**
 * What the merge screen shows. FIRST pairs that share a CR or tax number once spaces, dashes and case are ignored ("12345-67" and "1234567"): that is the
 * same company on paper. THEN pairs whose names look alike or that share a mail domain, as candidates only: a person decides each one.
 */
export async function duplicateGroups(tx: Tx): Promise<DuplicateGroup[]> {
  const all = (await tx.query(`SELECT id, name, name_key, cr_no, tax_no, domains, emails FROM client WHERE merged_into IS NULL ORDER BY name`)).rows as Array<ClientRow & { name_key: string }>;
  const row = (c: ClientRow & { name_key: string }): ClientRow => ({ id: c.id, name: c.name, cr_no: c.cr_no, tax_no: c.tax_no, domains: c.domains, emails: c.emails });
  const out: DuplicateGroup[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    const a = all[i]!, b = all[j]!, reasons: string[] = [];
    if (squash(a.cr_no) && squash(a.cr_no) === squash(b.cr_no)) reasons.push(`same CR number (${a.cr_no} and ${b.cr_no})`);
    if (squash(a.tax_no) && squash(a.tax_no) === squash(b.tax_no)) reasons.push(`same tax number (${a.tax_no} and ${b.tax_no})`);
    if (reasons.length) { out.push({ kind: 'number', a: row(a), b: row(b), reasons }); seen.add(`${a.id}|${b.id}`); }
  }
  for (const d of await duplicateCandidates(tx)) if (!seen.has(`${d.a.id}|${d.b.id}`) && !seen.has(`${d.b.id}|${d.a.id}`)) out.push({ kind: 'name', a: d.a, b: d.b, reasons: d.reasons });
  return out;
}

// ───────────────────────── how a customer wants shipment notices ─────────────────────────

export type NoticeChannel = 'email' | 'whatsapp' | 'both';
export interface NoticePreference { clientId: string; channel: NoticeChannel; whatsapp: string | null }
const E164 = /^\+[1-9][0-9]{6,14}$/;

/** The client a customer's email belongs to: its exact address, else its domain when exactly one client has that domain. Null when unknown or ambiguous. */
export async function noticePreferenceFor(tx: Tx, email: string | null | undefined): Promise<NoticePreference | null> {
  const e = (email ?? '').trim().toLowerCase();
  if (!e.includes('@')) return null;
  const byAddr = (await tx.query(`SELECT id, notice_channel, notice_whatsapp FROM client WHERE $1 = ANY(emails) LIMIT 2`, [e])).rows;
  const rows = byAddr.length ? byAddr : (await tx.query(`SELECT id, notice_channel, notice_whatsapp FROM client WHERE $1 = ANY(domains) LIMIT 2`, [e.split('@')[1]])).rows;
  return rows.length === 1 ? { clientId: rows[0].id, channel: rows[0].notice_channel, whatsapp: rows[0].notice_whatsapp } : null;
}

/** Sets the channel(s) a client's notices are drafted for. WhatsApp needs a number in international format. Telegram is never offered: it is not a customer channel. */
export async function setNoticePreference(tx: Tx, actor: string, clientId: string, p: { channel: NoticeChannel; whatsapp?: string | null }): Promise<NoticePreference> {
  if (!['email', 'whatsapp', 'both'].includes(p.channel)) throw new WorkflowError('invalid', 'Choose email, WhatsApp or both.');
  const number = (p.whatsapp ?? '').replace(/[\s()-]/g, '') || null;
  if (number && !E164.test(number)) throw new WorkflowError('invalid', 'The WhatsApp number must be in international format, like +97455512345.');
  if (p.channel !== 'email' && !number) throw new WorkflowError('invalid', 'Add the customer\'s WhatsApp number first.');
  const r = await tx.query(`UPDATE client SET notice_channel = $2, notice_whatsapp = $3 WHERE id = $1 RETURNING id`, [clientId, p.channel, number]);
  if (!r.rowCount) throw new WorkflowError('not_found', 'Not found.');
  await audit(tx, { actor, action: 'client.notice_preference', entity: 'client', entityId: clientId, data: { channel: p.channel, whatsapp: number ? `…${number.slice(-3)}` : null } });
  return { clientId, channel: p.channel, whatsapp: number };
}
