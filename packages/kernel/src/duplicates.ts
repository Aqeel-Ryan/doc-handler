import { withoutTenant, withTenant, type Db, type Tx } from '@spot/db';

/**
 * POSSIBLE DUPLICATES (decision 47: clean data). Customers, contacts and partners that look alike are FLAGGED for a person. NOTHING is ever merged, changed or hidden by this.
 *   similar_name   the names are the same once legal words (LLC, Ltd, Trading ...) and punctuation are dropped, or nearly (one typo)
 *   shared_email   the same email address is kept on two customers (their contacts), or on two partners
 *   shared_domain  two customers have contacts at the same company domain (a public mail domain such as gmail.com never counts)
 * A person may say "Not a duplicate": that pair is then never flagged again (the row stays, with who decided and when).
 */
export type DuplicateEntity = 'customer' | 'contact' | 'partner';
export type DuplicateReason = 'similar_name' | 'shared_email' | 'shared_domain' | 'shared_address';
export interface DuplicatePair { entity: DuplicateEntity; a: string; b: string; reason: DuplicateReason; score: number }
export interface DuplicateMark { id: string; name: string; reason: DuplicateReason; score: number }

/** Words that say what kind of company it is, not which one: dropped before names are compared. */
const NOISE = new Set(['llc', 'ltd', 'limited', 'co', 'company', 'inc', 'corp', 'corporation', 'gmbh', 'fze', 'fzco', 'fzc', 'wll', 'llp', 'pjsc', 'sa', 'bv', 'pte', 'pvt', 'plc', 'the', 'and', 'of', 'trading', 'trdg', 'general', 'est', 'establishment', 'group', 'holding', 'holdings', 'intl', 'international']);
const PUBLIC_DOMAINS = new Set(['gmail.com', 'googlemail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'live.com', 'icloud.com', 'aol.com', 'proton.me', 'protonmail.com', 'msn.com', 'qq.com', '163.com', '126.com', 'yandex.com', 'mail.com', 'gmx.com']);

export const nameTokens = (name: string): string[] => name.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/\./g, '').split(/[^a-z0-9؀-ۿ]+/).filter((t) => t && !NOISE.has(t));
export const nameKey = (name: string): string => nameTokens(name).join(' ');
export const domainOf = (email: string): string | null => { const m = /@([^@\s]+)$/.exec(email.trim().toLowerCase()); return m ? m[1]! : null; };

function distance(a: string, b: string): number {
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length]!;
}

/** 1 for the same name once the noise is dropped, 0.9 for one typo in a long name, 0.8 when one name's words are all in the other's (two or more words), else 0. */
export function nameSimilarity(a: string, b: string): number {
  const ta = nameTokens(a), tb = nameTokens(b);
  if (!ta.length || !tb.length) return 0;
  const ka = ta.join(' '), kb = tb.join(' ');
  if (ka === kb) return 1;
  if (ka.length >= 6 && kb.length >= 6 && Math.abs(ka.length - kb.length) <= 1 && distance(ka, kb) <= 1) return 0.9;
  const [small, big] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  if (small.length >= 2 && small.every((t) => big.includes(t))) return 0.8;
  return 0;
}

/** Names compared in blocks (the first three letters of the first word) so a long list stays cheap. */
export function similarNamePairs(items: ReadonlyArray<{ id: string; name: string }>): Array<{ a: string; b: string; score: number }> {
  const blocks = new Map<string, Array<{ id: string; name: string }>>();
  for (const it of items) { const k = nameKey(it.name).slice(0, 3); if (!k) continue; (blocks.get(k) ?? blocks.set(k, []).get(k)!).push(it); }
  const out: Array<{ a: string; b: string; score: number }> = [];
  for (const group of blocks.values()) for (let i = 0; i < group.length; i++) for (let j = i + 1; j < group.length; j++) {
    const s = nameSimilarity(group[i]!.name, group[j]!.name);
    if (s > 0) out.push({ a: group[i]!.id, b: group[j]!.id, score: s });
  }
  return out;
}

const ordered = (x: string, y: string): [string, string] => (x < y ? [x, y] : [y, x]);

/** Every pair that looks alike right now (nothing is written). */
export async function findDuplicatePairs(tx: Tx, entity: 'customer' | 'partner'): Promise<DuplicatePair[]> {
  const out: DuplicatePair[] = [];
  const add = (reason: DuplicateReason, x: string, y: string, score: number, e: DuplicateEntity = entity) => { if (x !== y) { const [a, b] = ordered(x, y); out.push({ entity: e, a, b, reason, score }); } };
  if (entity === 'customer') {
    const cs = (await tx.query(`SELECT id, name FROM customer`)).rows as Array<{ id: string; name: string }>;
    for (const p of similarNamePairs(cs)) add('similar_name', p.a, p.b, p.score);
    const contacts = (await tx.query(`SELECT id, customer_id, email FROM customer_contact WHERE email IS NOT NULL`)).rows as Array<{ id: string; customer_id: string; email: string }>;
    const byEmail = new Map<string, Array<{ id: string; customer: string }>>(), byDomain = new Map<string, Set<string>>();
    for (const k of contacts) {
      const e = k.email.toLowerCase();
      (byEmail.get(e) ?? byEmail.set(e, []).get(e)!).push({ id: k.id, customer: k.customer_id });
      const d = domainOf(e);
      if (d && !PUBLIC_DOMAINS.has(d)) (byDomain.get(d) ?? byDomain.set(d, new Set()).get(d)!).add(k.customer_id);
    }
    for (const list of byEmail.values()) for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      if (list[i]!.customer !== list[j]!.customer) { add('shared_email', list[i]!.customer, list[j]!.customer, 1); add('shared_email', list[i]!.id, list[j]!.id, 1, 'contact'); }
    }
    for (const set of byDomain.values()) { const ids = [...set]; for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) add('shared_domain', ids[i]!, ids[j]!, 0.7); }
  } else {
    const ps = (await tx.query(`SELECT id, name, emails FROM freight_partner`)).rows as Array<{ id: string; name: string; emails: string[] }>;
    for (const p of similarNamePairs(ps)) add('similar_name', p.a, p.b, p.score);
    const byAddr = new Map<string, string[]>();
    for (const p of ps) for (const e of new Set(p.emails.map((x) => x.toLowerCase()))) (byAddr.get(e) ?? byAddr.set(e, []).get(e)!).push(p.id);
    for (const ids of byAddr.values()) for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) add('shared_address', ids[i]!, ids[j]!, 1);
  }
  // one row per pair: the strongest reason
  const best = new Map<string, DuplicatePair>();
  for (const p of out) { const k = `${p.entity}:${p.a}:${p.b}`; const cur = best.get(k); if (!cur || p.score > cur.score) best.set(k, p); }
  return [...best.values()];
}

/** Writes the flags: new pairs are added, a pair that no longer looks alike is removed, a pair a person marked "Not a duplicate" is never touched. Returns how many are open. */
export async function refreshDuplicateFlags(tx: Tx, entity: 'customer' | 'partner'): Promise<number> {
  const pairs = await findDuplicatePairs(tx, entity);
  const entities = entity === 'customer' ? ['customer', 'contact'] : ['partner'];
  for (const p of pairs) {
    await tx.query(
      `INSERT INTO duplicate_flag (tenant_id, entity, a_id, b_id, reason, score) VALUES (app_current_tenant(), $1, $2, $3, $4, $5)
       ON CONFLICT (tenant_id, entity, a_id, b_id) DO UPDATE SET reason = EXCLUDED.reason, score = EXCLUDED.score, updated_at = now() WHERE duplicate_flag.status = 'open'`,
      [p.entity, p.a, p.b, p.reason, p.score]);
  }
  const keep = pairs.map((p) => `${p.entity}:${p.a}:${p.b}`);
  await tx.query(`DELETE FROM duplicate_flag WHERE entity = ANY($1::text[]) AND status = 'open' AND NOT (entity || ':' || a_id::text || ':' || b_id::text) = ANY($2::text[])`, [entities, keep]);
  return (await tx.query(`SELECT count(*)::int AS n FROM duplicate_flag WHERE entity = $1 AND status = 'open'`, [entity])).rows[0].n as number;
}

/** For each id: the others it may duplicate (open flags only), with the name to show. */
export async function duplicateMarks(tx: Tx, entity: 'customer' | 'partner', ids: readonly string[]): Promise<Map<string, DuplicateMark[]>> {
  const out = new Map<string, DuplicateMark[]>();
  if (!ids.length) return out;
  const table = entity === 'customer' ? 'customer' : 'freight_partner';
  const rows = (await tx.query(
    `SELECT f.a_id, f.b_id, f.reason, f.score, ca.name AS a_name, cb.name AS b_name FROM duplicate_flag f
       JOIN ${table} ca ON ca.id = f.a_id JOIN ${table} cb ON cb.id = f.b_id
      WHERE f.entity = $1 AND f.status = 'open' AND (f.a_id = ANY($2::uuid[]) OR f.b_id = ANY($2::uuid[])) ORDER BY f.score DESC, cb.name`, [entity, ids])).rows;
  const push = (id: string, m: DuplicateMark) => { (out.get(id) ?? out.set(id, []).get(id)!).push(m); };
  for (const r of rows) {
    if (ids.includes(r.a_id)) push(r.a_id, { id: r.b_id, name: r.b_name, reason: r.reason, score: Number(r.score) });
    if (ids.includes(r.b_id)) push(r.b_id, { id: r.a_id, name: r.a_name, reason: r.reason, score: Number(r.score) });
  }
  return out;
}

/** A person says the two are NOT the same. Recorded (who, when); the pair is never flagged again. A pair not flagged yet is recorded too. */
export async function markNotDuplicate(tx: Tx, entity: 'customer' | 'partner', userId: string, x: string, y: string): Promise<boolean> {
  const table = entity === 'customer' ? 'customer' : 'freight_partner';
  if ((await tx.query(`SELECT count(*)::int AS n FROM ${table} WHERE id = ANY($1::uuid[])`, [[x, y]])).rows[0].n !== 2 || x === y) return false;
  const [a, b] = ordered(x, y);
  await tx.query(
    `INSERT INTO duplicate_flag (tenant_id, entity, a_id, b_id, reason, score, status, decided_by, decided_at) VALUES (app_current_tenant(), $1, $2, $3, 'similar_name', NULL, 'not_duplicate', $4, now())
     ON CONFLICT (tenant_id, entity, a_id, b_id) DO UPDATE SET status = 'not_duplicate', decided_by = $4, decided_at = now(), updated_at = now()`, [entity, a, b, userId]);
  return true;
}

/** Writes the pairs found for ONE row and removes that row's open flags that no longer hold. A pair a person marked "Not a duplicate" is never touched. */
async function writePairsFor(tx: Tx, entities: string[], id: string, pairs: DuplicatePair[]): Promise<void> {
  for (const p of pairs) {
    await tx.query(
      `INSERT INTO duplicate_flag (tenant_id, entity, a_id, b_id, reason, score) VALUES (app_current_tenant(), $1, $2, $3, $4, $5)
       ON CONFLICT (tenant_id, entity, a_id, b_id) DO UPDATE SET reason = EXCLUDED.reason, score = EXCLUDED.score, updated_at = now() WHERE duplicate_flag.status = 'open'`,
      [p.entity, p.a, p.b, p.reason, p.score]);
  }
  const keep = pairs.map((p) => `${p.entity}:${p.a}:${p.b}`);
  await tx.query(`DELETE FROM duplicate_flag WHERE entity = ANY($1::text[]) AND status = 'open' AND (a_id = $2 OR b_id = $2) AND NOT (entity || ':' || a_id::text || ':' || b_id::text) = ANY($3::text[])`, [entities, id, keep]);
}

/**
 * Called after a customer, contact or partner is created or changed (inside the same transaction): compares THAT row with the others and updates its flags. The lists only READ the flags.
 * For a contact change, pass its customer's id.
 */
export async function flagDuplicatesFor(tx: Tx, entity: 'customer' | 'partner', id: string): Promise<void> {
  const out: DuplicatePair[] = [];
  const add = (reason: DuplicateReason, other: string, score: number, e: DuplicateEntity = entity) => { if (other !== id) { const [a, b] = ordered(id, other); out.push({ entity: e, a, b, reason, score }); } };
  if (entity === 'customer') {
    const me = (await tx.query(`SELECT name FROM customer WHERE id = $1`, [id])).rows[0] as { name: string } | undefined;
    if (!me) return;
    for (const o of (await tx.query(`SELECT id, name FROM customer WHERE id <> $1`, [id])).rows as Array<{ id: string; name: string }>) { const sc = nameSimilarity(me.name, o.name); if (sc > 0) add('similar_name', o.id, sc); }
    const mine = (await tx.query(`SELECT id, email FROM customer_contact WHERE customer_id = $1 AND email IS NOT NULL`, [id])).rows as Array<{ id: string; email: string }>;
    const emails = mine.map((m) => m.email.toLowerCase()), domains = [...new Set(emails.map((e) => domainOf(e)).filter((d): d is string => !!d && !PUBLIC_DOMAINS.has(d)))];
    if (emails.length || domains.length) {
      const others = (await tx.query(`SELECT id, customer_id, lower(email) AS email FROM customer_contact WHERE customer_id <> $1 AND email IS NOT NULL`, [id])).rows as Array<{ id: string; customer_id: string; email: string }>;
      for (const o of others) {
        if (emails.includes(o.email)) { add('shared_email', o.customer_id, 1); const m = mine.find((x) => x.email.toLowerCase() === o.email)!; const [a, b] = ordered(m.id, o.id); out.push({ entity: 'contact', a, b, reason: 'shared_email', score: 1 }); }
        else { const d = domainOf(o.email); if (d && domains.includes(d)) add('shared_domain', o.customer_id, 0.7); }
      }
    }
  } else {
    const me = (await tx.query(`SELECT name, emails FROM freight_partner WHERE id = $1`, [id])).rows[0] as { name: string; emails: string[] } | undefined;
    if (!me) return;
    const mine = new Set(me.emails.map((e) => e.toLowerCase()));
    for (const o of (await tx.query(`SELECT id, name, emails FROM freight_partner WHERE id <> $1`, [id])).rows as Array<{ id: string; name: string; emails: string[] }>) {
      if (o.emails.some((e) => mine.has(e.toLowerCase()))) add('shared_address', o.id, 1);
      else { const sc = nameSimilarity(me.name, o.name); if (sc > 0) add('similar_name', o.id, sc); }
    }
  }
  const best = new Map<string, DuplicatePair>();
  for (const p of out) { const k = `${p.entity}:${p.a}:${p.b}`; const c = best.get(k); if (!c || p.score > c.score) best.set(k, p); }
  await writePairsFor(tx, entity === 'customer' ? ['customer', 'contact'] : ['partner'], id, [...best.values()]);
}

/** The daily worker pass (off-peak): the full recompute for every company, both kinds. Also the one-off backfill (tools/scripts/backfill-duplicate-flags.ts). */
export async function refreshDuplicatesAll(db: Db): Promise<number> {
  const tenants = await withoutTenant(db, async (tx) => (await tx.query(`SELECT tenant_id FROM company_directory`)).rows.map((r) => r.tenant_id as string));
  let n = 0;
  for (const t of tenants) {
    try { n += await withTenant(db, t, async (tx) => (await refreshDuplicateFlags(tx, 'customer')) + (await refreshDuplicateFlags(tx, 'partner'))); }
    catch (e) { console.error(`[worker] duplicate pass for a company failed: ${e instanceof Error ? e.message : 'failed'}`); }
  }
  return n;
}
