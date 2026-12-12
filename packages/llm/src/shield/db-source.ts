import { withTenant, type Db, type Tx } from '@spot/db';
import { ShieldRefused, type DictionarySource } from '../gateway.ts';
import { buildDictionary, type Dictionary, type DictionaryRecords } from './dictionary.ts';
import { foldKey } from './fold.ts';
import { COMMON } from './words.ts';

/**
 * The product's dictionary source (NAME-SHIELD.md 3.2, 3.3; reconcile N10): each company's names, loaded inside withTenant (row-level security applies) and kept in
 * process memory only. NO new table: a cheap fingerprint of the source tables (counts, latest created_at and updated_at, and a hash sum of the names where a table has no updated_at) is checked at most every 30 seconds, and the dictionary is
 * rebuilt when it changed or after 5 minutes at the latest. One build per company at a time; at most 20 companies kept. Nothing is stored or logged.
 * No company in context: refused (the gateway does not call the model).
 */
export interface DbDictionaryOptions { ttlMs?: number; checkMs?: number; maxCompanies?: number; now?: () => number }

// One row per table, each a count, the latest timestamps the table has, and (where a rename leaves no timestamp: customer, app_user, company, company_domain have no
// updated_at) a sum of hashtext() over the very fields the dictionary reads, so a renamed record changes the fingerprint at the next check, not after the 5-minute rebuild.
// Same scans as the counts: still one cheap query. The sum is only compared for equality, never stored or logged.
const FINGERPRINT = `SELECT * FROM
  (SELECT count(*) AS c, max(created_at) AS ct, sum(hashtext(name)) AS ch FROM customer) AS c,
  (SELECT count(*) AS cc, max(created_at) AS cct, max(updated_at) AS ccu, sum(hashtext(concat_ws('|', name, email, phone))) AS cch FROM customer_contact) AS cc,
  (SELECT count(*) AS p, max(created_at) AS pct, max(updated_at) AS pt, sum(hashtext(concat_ws('|', name, contact_name, array_to_string(emails, ',')))) AS ph FROM freight_partner) AS p,
  (SELECT count(*) AS u, max(created_at) AS ut, sum(hashtext(concat_ws('|', display_name, handle, email))) AS uh FROM app_user) AS u,
  (SELECT count(*) AS y, max(updated_at) AS yt FROM rfq_party) AS y,
  (SELECT count(*) AS d, sum(hashtext(domain)) AS dh FROM company_domain) AS d,
  (SELECT sum(hashtext(name)) AS nh FROM company) AS n,
  (SELECT count(*) AS a, sum(hashtext(alias_norm)) AS ah FROM company_port_alias) AS a`;

/** Every record the dictionary is built from, for the company in context. Parties: the last 24 months, at most 50,000 names. */
/** `now`: the clock the place cache is kept by (the source's injected clock; round 4.0 W3 review, N9). */
export async function loadDictionaryRecords(tx: Tx, now: () => number = Date.now): Promise<DictionaryRecords> {
  const q = async <T>(sql: string): Promise<T[]> => (await tx.query(sql)).rows as T[];
  const customers = await q<{ id: string; name: string }>(`SELECT id::text, name FROM customer`);
  const contacts = await q<{ id: string; name: string; email: string | null; phone: string | null }>(`SELECT id::text, name, email, phone FROM customer_contact`);
  const partners = await q<{ id: string; name: string; contact_name: string | null; emails: string[] }>(`SELECT id::text, name, contact_name, emails FROM freight_partner`);
  const users = await q<{ id: string; display_name: string; handle: string | null; email: string }>(`SELECT id::text, display_name, handle, email FROM app_user`);
  const parties = await q<{ name: string }>(`SELECT DISTINCT name FROM rfq_party WHERE updated_at > now() - interval '24 months' LIMIT 50000`);
  const company = await q<{ id: string; name: string }>(`SELECT id::text, name FROM company`);
  const domains = await q<{ domain: string }>(`SELECT domain FROM company_domain`);
  const r: DictionaryRecords = {
    customers,
    partners: partners.map((p) => ({ id: p.id, name: p.name })),
    // the kind each placeholder carries is decided here, from the table a record comes from (NAME-SHIELD.md 16)
    persons: [
      ...contacts.map((c) => ({ id: `contact:${c.id}`, name: c.name, kind: 'CUSTOMER' as const })),
      ...partners.filter((p) => p.contact_name).map((p) => ({ id: `partner-contact:${p.id}`, name: p.contact_name!, kind: 'PARTNER' as const })),
      ...users.map((u) => ({ id: `user:${u.id}`, name: u.display_name, handle: u.handle, kind: 'COLLEAGUE' as const })),
    ],
    parties: parties.map((p, i) => ({ id: `party:${i}:${p.name}`, name: p.name })),
    ownCompany: company,
    emails: [
      ...contacts.filter((c) => c.email).map((c) => ({ address: c.email!, kind: 'CUSTOMER' as const })),
      ...partners.flatMap((p) => (p.emails ?? []).map((address) => ({ address, kind: 'PARTNER' as const }))),
      ...users.map((u) => ({ address: u.email, kind: 'COLLEAGUE' as const })),
    ],
    ownDomains: domains.map((d) => d.domain),
    phones: contacts.filter((c) => c.phone).map((c) => ({ phone: c.phone!, kind: 'CUSTOMER' as const })),
  };
  // places that collide with a name form: the port table and the company's own aliases (a name equal to a place is hidden only with a cue)
  const forms = new Set<string>();
  for (const x of [...(r.customers ?? []), ...(r.partners ?? []), ...(r.parties ?? []), ...(r.ownCompany ?? []), ...(r.persons ?? [])]) {
    const k = foldKey(x.name);
    for (let n = 1; n <= Math.min(k.length, 4); n++) forms.add(k.slice(0, n).join(' '));
  }
  const list = [...forms];
  if (list.length) {
    const hit = (await tx.query(
      `SELECT lower(name_ascii) AS n FROM ref_unlocode WHERE lower(name_ascii) = ANY($1::text[]) OR lower(name) = ANY($1::text[])
       UNION SELECT alias_norm FROM company_port_alias WHERE alias_norm = ANY($1::text[])`, [list])).rows as Array<{ n: string }>;
    r.protectedNames = hit.map((h) => h.n);
  }
  // round 4.0: a company found only by its legal-form words never takes a place: the company's own aliases, and the resolver's ports, airports and multimodal places
  const aliases = await q<{ n: string }>(`SELECT alias_norm AS n FROM company_port_alias`);
  r.protectedNames = [...new Set([...(r.protectedNames ?? []), ...aliases.map((a) => a.n)])];
  r.placeKeys = await placeKeys(tx, now);
  return r;
}

/**
 * The resolver's places as folded keys, loaded once per process and kept a day (reference data, the same for every company): the UN/LOCODE places with a sea, airport or
 * multimodal function, without the ones that are a common word (Star, Golden, Union ...: never a name by themselves anyway). Shared by every dictionary, never copied.
 */
const PLACE_TTL_MS = 24 * 60 * 60_000;
let placeCache: { at: number; keys: Promise<ReadonlySet<string>> } | null = null;
const COMMON_SET = new Set(COMMON);
async function placeKeys(tx: Tx, now: () => number): Promise<ReadonlySet<string>> {
  const t = now();
  if (placeCache && t - placeCache.at >= 0 && t - placeCache.at < PLACE_TTL_MS) return placeCache.keys;
  const keys = (async () => {
    const rows = (await tx.query(`SELECT DISTINCT name, name_ascii FROM ref_unlocode WHERE substr(functions, 1, 1) = '1' OR substr(functions, 4, 1) = '4' OR substr(functions, 6, 1) = '6'`)).rows as Array<{ name: string; name_ascii: string | null }>;
    const out = new Set<string>();
    for (const r of rows) for (const n of [r.name, r.name_ascii]) { const k = n ? foldKey(n).join(' ') : ''; if (k && !COMMON_SET.has(k)) out.add(k); }
    return out as ReadonlySet<string>;
  })();
  placeCache = { at: t, keys };
  keys.catch(() => { if (placeCache?.keys === keys) placeCache = null; });
  return keys;
}

export function dbDictionarySource(db: Db, o: DbDictionaryOptions = {}): DictionarySource {
  const ttl = o.ttlMs ?? 5 * 60_000, check = o.checkMs ?? 30_000, max = o.maxCompanies ?? 20, now = o.now ?? Date.now;
  const cache = new Map<string, { dict: Dictionary; builtAt: number; checkedAt: number; print: string }>();
  const building = new Map<string, Promise<Dictionary>>();
  const fresh = async (tenantId: string): Promise<Dictionary> => withTenant(db, tenantId, async (tx) => {
    const t = now();
    const c = cache.get(tenantId);
    if (c && t - c.builtAt < ttl && t - c.checkedAt < check) return c.dict;
    const print = JSON.stringify((await tx.query(FINGERPRINT)).rows[0] ?? {});
    if (c && t - c.builtAt < ttl && c.print === print) { c.checkedAt = t; return c.dict; }
    const dict = buildDictionary(await loadDictionaryRecords(tx, now));
    cache.delete(tenantId);
    cache.set(tenantId, { dict, builtAt: t, checkedAt: t, print });
    while (cache.size > max) cache.delete(cache.keys().next().value!);
    return dict;
  });
  // round 7.5: a sample company never calls the model. Read from company_sample (the application can only read it); remembered for a short while per company.
  const sample = new Map<string, { at: number; is: boolean }>();
  const isSample = async (tenantId: string): Promise<boolean> => {
    const t = now(), c = sample.get(tenantId);
    if (c && t - c.at < 30_000) return c.is;
    const is = await withTenant(db, tenantId, async (tx) => !!(await tx.query(`SELECT 1 FROM company_sample`)).rows[0]);
    sample.set(tenantId, { at: t, is });
    if (sample.size > 500) sample.delete(sample.keys().next().value!);
    return is;
  };
  return {
    async load(tenantId) {
      if (!tenantId) throw new ShieldRefused('no_tenant');
      if (await isSample(tenantId).catch(() => { throw new ShieldRefused('no_dictionary'); })) throw new ShieldRefused('sample_company');
      const running = building.get(tenantId);
      if (running) return running;
      const p = fresh(tenantId).catch((e) => { if (e instanceof ShieldRefused) throw e; throw new ShieldRefused('no_dictionary'); }).finally(() => building.delete(tenantId));
      building.set(tenantId, p);
      return p;
    },
  };
}
