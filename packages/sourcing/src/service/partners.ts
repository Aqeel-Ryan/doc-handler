import { isCountryCode, type Tx } from '@spot/db';
import { audit, COUNTRY_CODES, flagDuplicatesFor, plainPlaceName, PORT_ROW_SQL, PortResolver, portModeOfLane, type PortMode, type PortRow } from '@spot/kernel';
import type { Mode } from '../contracts.ts';
import { parseCsvLines } from './csv.ts';
import type { Capabilities } from './capability.ts';
import { clip, EMAIL_RE, nameNorm, SourcingError } from './errors.ts';

/**
 * A company's freight partners (overseas agents, lines, airlines, hauliers) and the routes they serve.
 * One CSV row is one partner and (when it names an origin and a destination) one route; the rows of one partner name are one partner.
 * Nothing here is ever guessed: a country that is not one, a port name that several places answer to, a mode that is not a mode: each is a PROBLEM
 * on that line, reported to the person before anything is written (parsePartnerCsv writes nothing; importPartners writes the rows that were fine).
 */

export const PARTNER_KINDS = ['agent', 'shipping_line', 'nvocc', 'airline', 'haulier', 'co_loader'] as const;
export type PartnerKind = (typeof PARTNER_KINDS)[number];
export const MODES: readonly Mode[] = ['FCL', 'LCL', 'AIR', 'FTL', 'LTL'];

export interface PartnerRow {
  line: number;
  name: string; kind: PartnerKind; country: string | null; language: 'en' | 'ar'; contact: string | null; emails: string[];
  /** null on all four = a partner with no route on this line. */
  origin_country: string | null; origin_locode: string | null; destination_country: string | null; destination_locode: string | null;
  /** null = every mode */
  mode: Mode | null;
}
export interface CsvProblem { line: number; message: string }
export interface ParsedPartners { rows: PartnerRow[]; problems: CsvProblem[] }

const ALIASES: Record<string, string[]> = {
  name: ['partner', 'partner name', 'partner_name', 'name', 'company', 'agent', 'الشريك', 'اسم الشريك'],
  emails: ['email', 'emails', 'e-mail', 'email address', 'contact email', 'rate desk email', 'البريد', 'البريد الإلكتروني'],
  kind: ['kind', 'type', 'partner type', 'النوع'],
  country: ['country', 'partner country', 'hq country', 'الدولة'],
  language: ['language', 'lang', 'اللغة'],
  contact: ['contact', 'contact name', 'contact person', 'جهة الاتصال'],
  origin_country: ['origin_country', 'origin country', 'from country', 'pol country', 'from', 'دولة المنشأ'],
  origin_port: ['origin_port', 'origin port', 'from port', 'pol', 'port of loading', 'origin airport', 'ميناء المنشأ'],
  destination_country: ['destination_country', 'destination country', 'to country', 'pod country', 'to', 'دولة الوصول'],
  destination_port: ['destination_port', 'destination port', 'to port', 'pod', 'port of discharge', 'destination airport', 'ميناء الوصول'],
  mode: ['mode', 'modes', 'load', 'service', 'fcl/lcl', 'الوضع', 'طريقة الشحن'],
};

const KINDS: Record<string, PartnerKind> = {
  agent: 'agent', 'overseas agent': 'agent', overseas_agent: 'agent', 'overseas-agent': 'agent', forwarder: 'agent', 'freight forwarder': 'agent', وكيل: 'agent',
  shipping_line: 'shipping_line', 'shipping line': 'shipping_line', 'shipping-line': 'shipping_line', line: 'shipping_line', carrier: 'shipping_line', 'ocean carrier': 'shipping_line', 'خط ملاحي': 'shipping_line',
  nvocc: 'nvocc',
  airline: 'airline', gsa: 'airline', 'air line': 'airline', 'air carrier': 'airline', 'air cargo': 'airline', 'طيران': 'airline',
  haulier: 'haulier', hauler: 'haulier', haulage: 'haulier', trucker: 'haulier', trucking: 'haulier', transporter: 'haulier', 'road carrier': 'haulier', 'نقل بري': 'haulier',
  co_loader: 'co_loader', 'co-loader': 'co_loader', coloader: 'co_loader', 'co loader': 'co_loader', consolidator: 'co_loader', 'مجمّع': 'co_loader',
};

const MODE_WORDS: Record<string, Mode[] | 'all'> = {
  fcl: ['FCL'], lcl: ['LCL'], air: ['AIR'], ftl: ['FTL'], ltl: ['LTL'],
  sea: ['FCL', 'LCL'], ocean: ['FCL', 'LCL'], road: ['FTL', 'LTL'], truck: ['FTL', 'LTL'], all: 'all', both: 'all', any: 'all', every: 'all', '*': 'all',
};

/** A country as written: ISO-2 (two letters) or a name the kernel knows. null = not a country we can read. */
export function readCountry(s: string): string | null {
  const t = s.trim();
  if (!t) return null;
  if (/^[A-Za-z]{2}$/.test(t)) { const u = t.toUpperCase(); return u === 'UK' ? 'GB' : u; }
  return COUNTRY_CODES[t.toLowerCase().replace(/\s+/g, ' ')] ?? null;
}

/** "FCL", "FCL/LCL", "sea", "all", "" -> the modes (null = every mode); a word that is not a mode -> an error text. */
export function readModes(s: string): { modes: Mode[] | null } | { error: string } {
  const toks = s.toLowerCase().split(/[\s/;,|+&]+/).filter(Boolean);
  if (!toks.length) return { modes: null };
  const out = new Set<Mode>();
  for (const t of toks) {
    const m = MODE_WORDS[t];
    if (!m) return { error: `mode “${s}” is not FCL, LCL, AIR, FTL, LTL or blank (blank, ALL and BOTH mean every mode).` };
    if (m === 'all') return { modes: null };
    m.forEach((x) => out.add(x));
  }
  return { modes: [...out] };
}

/** The reference places a CSV's port names are read against (the company's own confirmed aliases first). */
export async function loadPortResolver(tx: Tx): Promise<PortResolver> {
  const rows = (await tx.query(PORT_ROW_SQL)).rows as PortRow[];
  const aliases = new Map((await tx.query(`SELECT alias_norm, locode FROM company_port_alias`)).rows.map((r) => [r.alias_norm as string, r.locode as string]));
  return new PortResolver(rows, aliases);
}

const LOCODE_RE = /^[A-Z]{2}[A-Z2-9]{3}$/;

function resolvePort(text: string, country: string, modes: Mode[] | null, ports: PortResolver | undefined, what: string): { locode: string | null } | { problem: string } {
  const t = text.trim();
  if (!t) return { locode: null };
  const pm: PortMode = modes && modes.length ? (modes.every((m) => portModeOfLane(m) === 'air') ? 'air' : modes.every((m) => portModeOfLane(m) === 'road') ? 'road' : 'sea') : 'sea';
  if (!ports) {
    if (LOCODE_RE.test(t)) return t.slice(0, 2) === country ? { locode: t } : { problem: `${what} “${t}” is not in ${country}.` };
    return { problem: `${what} “${t}” cannot be looked up here: write its UN/LOCODE (for example QAHMD), or leave it blank for the whole country.` };
  }
  const r = ports.resolve(t.replace(/\s+/g, ' '), country, pm);
  if (r.status === 'known') {
    if (r.country !== country) return { problem: `${what} “${t}” is ${r.name} (${r.code}) in ${r.country}, not in ${country}.` };
    if (r.assumed) return { problem: `${what} “${t}” could be more than one place: write its UN/LOCODE.` };
    return { locode: r.code };
  }
  if (r.status === 'empty') return { locode: null };
  const sug = r.suggestions.slice(0, 4).map((s) => `${s.code} ${s.name}`).join('; ');
  return { problem: `${what} “${t}” ${r.reason === 'ambiguous' ? 'could be more than one place' : r.reason === 'no_airport' ? 'has no airport' : 'is not a place we know'}${sug ? ` (${sug})` : ''}: write its UN/LOCODE, or leave it blank for the whole country.` };
}

/**
 * Reads the CSV into partner rows. Bad rows are reported by line and skipped; one bad row never blocks the rest. Writes nothing: the API shows
 * `rows` and `problems` as a preview, and importPartners(rows) writes it when the person agrees. `ports` (see loadPortResolver) lets port NAMES be read;
 * without it only a UN/LOCODE is accepted as a port.
 */
export function parsePartnerCsv(text: string, ports?: PortResolver): ParsedPartners {
  const grid = parseCsvLines(text);
  const problems: CsvProblem[] = [];
  if (grid.length < 2) return { rows: [], problems: [{ line: 1, message: 'The file has no rows. The first row must be the column names.' }] };
  const header = grid[0]!.cells.map((h) => h.toLowerCase().trim());
  const idx = Object.fromEntries(Object.keys(ALIASES).map((k) => [k, header.findIndex((h) => ALIASES[k]!.includes(h))])) as Record<string, number>;
  for (const need of ['name', 'emails']) if (idx[need]! < 0) problems.push({ line: grid[0]!.line, message: `Missing a “${ALIASES[need]![0]}” column.` });
  if (problems.length) return { rows: [], problems };
  const rows: PartnerRow[] = [];
  for (const { line, cells } of grid.slice(1)) {
    const get = (k: string) => (idx[k]! >= 0 ? (cells[idx[k]!] ?? '').trim() : '');
    const name = get('name');
    const bad = (message: string) => void problems.push({ line, message });
    if (!name) { bad('No partner name.'); continue; }
    if (name.length > 160) { bad(`${name.slice(0, 30)}…: the name is longer than 160 characters.`); continue; }
    const emails = [...new Set(get('emails').split(/[;\s,|]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))];
    const badEmail = emails.find((e) => !EMAIL_RE.test(e));
    if (!emails.length || badEmail) { bad(badEmail ? `${name}: “${badEmail}” is not an email address.` : `${name}: no email address.`); continue; }
    const kindRaw = get('kind');
    const kind = kindRaw ? KINDS[kindRaw.toLowerCase().replace(/\s+/g, ' ')] : 'agent';
    if (!kind) { bad(`${name}: kind “${kindRaw}” is not agent, shipping line, NVOCC, airline, haulier or co-loader.`); continue; }
    const langRaw = get('language').toLowerCase();
    const language: 'en' | 'ar' | null = !langRaw || ['en', 'english', 'eng', 'إنجليزي', 'الإنجليزية'].includes(langRaw) ? 'en' : ['ar', 'arabic', 'arb', 'عربي', 'العربية'].includes(langRaw) ? 'ar' : null;
    if (!language) { bad(`${name}: language “${get('language')}” must be en or ar.`); continue; }
    const countryRaw = get('country');
    const pcountry = countryRaw ? readCountry(countryRaw) : null;
    if (countryRaw && (!pcountry || !isCountryCode(pcountry))) { bad(`${name}: country “${countryRaw}” is not a country (use the two-letter code, for example CN).`); continue; }
    const oRaw = get('origin_country'), dRaw = get('destination_country');
    const oc = oRaw ? readCountry(oRaw) : null, dc = dRaw ? readCountry(dRaw) : null;
    if ((oRaw && oc && !isCountryCode(oc)) || (dRaw && dc && !isCountryCode(dc))) { bad(`${name}: the route country “${oc && !isCountryCode(oc) ? oRaw : dRaw}” is not on the country list (use the two-letter code, for example CN).`); continue; }
    const hasRoute = !!(oRaw || dRaw || get('origin_port') || get('destination_port'));
    let origin_locode: string | null = null, destination_locode: string | null = null, modes: Mode[] | null = null;
    if (hasRoute) {
      if (!oc) { bad(`${name}: origin country “${oRaw}” is not a country.`); continue; }
      if (!dc) { bad(`${name}: destination country “${dRaw}” is not a country.`); continue; }
      const m = readModes(get('mode'));
      if ('error' in m) { bad(`${name}: ${m.error}`); continue; }
      modes = m.modes;
      const op = resolvePort(get('origin_port'), oc, modes, ports, 'origin port');
      if ('problem' in op) { bad(`${name}: ${op.problem}`); continue; }
      const dp = resolvePort(get('destination_port'), dc, modes, ports, 'destination port');
      if ('problem' in dp) { bad(`${name}: ${dp.problem}`); continue; }
      origin_locode = op.locode; destination_locode = dp.locode;
    }
    const base = { line, name, kind, country: pcountry, language, contact: get('contact') || null, emails, origin_country: hasRoute ? oc : null, origin_locode, destination_country: hasRoute ? dc : null, destination_locode };
    for (const mode of hasRoute ? (modes ?? [null]) : [null]) rows.push({ ...base, mode });
  }
  return { rows, problems };
}

export const PARTNER_TEMPLATE_CSV = [
  'partner,email,kind,country,language,contact,origin_country,origin_port,destination_country,destination_port,mode',
  'Han River Logistics,rates@hanriver.example,agent,KR,en,Min-jun Park,KR,Busan,QA,QAHMD,LCL',
  'Han River Logistics,rates@hanriver.example,agent,KR,en,Min-jun Park,KR,Busan,QA,QAHMD,FCL',
  'Gulf Line,"pricing@gulfline.example;ops@gulfline.example",shipping_line,AE,ar,,CN,,QA,,FCL',
  'Sky Cargo GSA,air@skycargo.example,airline,DE,en,,DE,,QA,DOH,AIR',
  'Anatolia Trucking,dispatch@anatolia.example,haulier,TR,en,,TR,,QA,,FTL/LTL',
  'Cargo Pool Asia,consol@cargopool.example,co_loader,SG,en,,SG,,QA,,LCL',
  '',
].join('\n');

export interface ImportResult { partners_added: number; partners_updated: number; routes_added: number; rows_skipped: number; problems: CsvProblem[]; screened?: number; hits?: number }
/** Called once for every partner the import ADDED (a partner of the same name is never renamed by an import). Returns how many possible matches it opened. The API passes the sanctions screening; sourcing does not know sanctions. */
export type ImportScreen = (partnerId: string) => Promise<{ newHits: number }>;

/** Adds partners (merging emails into an existing partner of the same name) and their routes. Safe to run again with the same file: nothing is doubled. */
export async function importPartners(tx: Tx, rows: PartnerRow[], actor: string, skipped = 0, screen?: ImportScreen): Promise<ImportResult> {
  const r: ImportResult = { partners_added: 0, partners_updated: 0, routes_added: 0, rows_skipped: skipped, problems: [] };
  const known = new Set((await tx.query(`SELECT code FROM ref_unlocode WHERE code = ANY($1)`, [[...new Set(rows.flatMap((x) => [x.origin_locode, x.destination_locode]).filter((c): c is string => !!c))]])).rows.map((x) => x.code as string));
  const ids = new Map<string, string>();
  const touched = new Set<string>(), fresh = new Set<string>();
  for (const row of rows) {
    const missing = [row.origin_locode, row.destination_locode].find((c) => c && !known.has(c));
    if (missing) { r.rows_skipped++; r.problems.push({ line: row.line, message: `${row.name}: the place ${missing} is not in the places list.` }); continue; }
    const key = nameNorm(row.name);
    let id = ids.get(key);
    if (!id) {
      const existing = (await tx.query(`SELECT id, emails FROM freight_partner WHERE name_norm = $1`, [key])).rows[0];
      if (existing) {
        id = existing.id as string;
        const merged = [...new Set([...(existing.emails as string[]), ...row.emails])];
        if (merged.length !== (existing.emails as string[]).length) { await tx.query(`UPDATE freight_partner SET emails = $2, updated_at = now() WHERE id = $1`, [id, merged]); if (!fresh.has(id)) touched.add(id); }
      } else {
        id = (await tx.query(
          `INSERT INTO freight_partner (tenant_id, name, name_norm, kind, country, emails, language, contact_name, created_by, source) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, 'import') RETURNING id`,
          [row.name, key, row.kind, row.country, row.emails, row.language, row.contact, actor])).rows[0].id as string;
        r.partners_added++;
        fresh.add(id);
      }
      ids.set(key, id);
    } else {
      const cur = (await tx.query(`SELECT emails FROM freight_partner WHERE id = $1`, [id])).rows[0].emails as string[];
      const merged = [...new Set([...cur, ...row.emails])];
      if (merged.length !== cur.length) { await tx.query(`UPDATE freight_partner SET emails = $2, updated_at = now() WHERE id = $1`, [id, merged]); if (!fresh.has(id)) touched.add(id); }
    }
    if (row.origin_country && row.destination_country) {
      const added = await tx.query(
        `INSERT INTO partner_route (tenant_id, partner_id, mode, origin_country, origin_locode, destination_country, destination_locode, created_by, source)
         VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, 'import') ON CONFLICT DO NOTHING`,
        [id, row.mode, row.origin_country, row.origin_locode, row.destination_country, row.destination_locode, actor]);
      r.routes_added += added.rowCount ?? 0;
    }
  }
  r.partners_updated = touched.size;   // a partner that already existed and got a new email, counted once
  if (screen) {   // every partner the import added is name-checked now (sanctions); a partner that was already there is not asked again
    r.screened = 0; r.hits = 0;
    for (const id of fresh) { const s = await screen(id); r.screened++; r.hits += s.newHits; }
  }
  for (const pid of new Set([...fresh, ...touched])) await flagDuplicatesFor(tx, 'partner', pid);
  await audit(tx, { actor, action: 'partners.imported', entity: 'partner', entityId: null, data: { partners_added: r.partners_added, partners_updated: r.partners_updated, routes_added: r.routes_added, rows_skipped: r.rows_skipped, screened: r.screened ?? null, new_hits: r.hits ?? null } });
  return r;
}

export interface PartnerRoute { id: string; mode: Mode | null; origin_country: string; origin_locode: string | null; destination_country: string; destination_locode: string | null }
export interface Partner { id: string; name: string; kind: PartnerKind; country: string | null; emails: string[]; language: 'en' | 'ar'; contact_name: string | null; notes: string | null; active: boolean; capabilities: Capabilities; created_at: Date; updated_at: Date; routes: PartnerRoute[] }

const PARTNER_SQL = `SELECT p.id, p.name, p.kind, trim(p.country) AS country, p.emails, p.language, p.contact_name, p.notes, p.active, p.capabilities, p.created_at, p.updated_at,
  coalesce(json_agg(json_build_object('id', r.id, 'mode', r.mode, 'origin_country', trim(r.origin_country), 'origin_locode', r.origin_locode, 'destination_country', trim(r.destination_country), 'destination_locode', r.destination_locode)
    ORDER BY r.origin_country, r.destination_country, r.mode NULLS FIRST, r.origin_locode NULLS FIRST, r.destination_locode NULLS FIRST) FILTER (WHERE r.id IS NOT NULL), '[]') AS routes
  FROM freight_partner p LEFT JOIN partner_route r ON r.partner_id = p.id AND r.tenant_id = p.tenant_id`;

export async function listPartners(tx: Tx): Promise<Partner[]> {
  return (await tx.query(`${PARTNER_SQL} GROUP BY p.id ORDER BY lower(p.name)`)).rows as Partner[];
}
export async function getPartner(tx: Tx, id: string): Promise<Partner | null> {
  return ((await tx.query(`${PARTNER_SQL} WHERE p.id = $1 GROUP BY p.id`, [id])).rows[0] as Partner | undefined) ?? null;
}

export interface NewPartner { name: string; emails: string[]; kind?: PartnerKind; language?: 'en' | 'ar'; country?: string | null; contact_name?: string | null; notes?: string | null }

function cleanEmails(emails: string[]): string[] {
  const list = [...new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (!list.length || list.some((e) => !EMAIL_RE.test(e))) throw new SourcingError('invalid', 'Every partner needs at least one valid email address.');
  return list;
}
function cleanName(name: string): string {
  const n = name.trim().replace(/\s+/g, ' ');
  if (!n) throw new SourcingError('invalid', 'A partner needs a name.');
  if (n.length > 160) throw new SourcingError('invalid', 'The name is longer than 160 characters.');
  return n;
}
function checkKind(kind: string): PartnerKind {
  if (!(PARTNER_KINDS as readonly string[]).includes(kind)) throw new SourcingError('invalid', `The kind must be one of: ${PARTNER_KINDS.join(', ')}.`);
  return kind as PartnerKind;
}
function checkLanguage(l: string): 'en' | 'ar' {
  if (l !== 'en' && l !== 'ar') throw new SourcingError('invalid', 'The language must be en or ar.');
  return l;
}
function checkCountry(c: string | null | undefined): string | null {
  if (c == null || c === '') return null;
  const cc = readCountry(c);
  if (!cc || !isCountryCode(cc)) throw new SourcingError('invalid', `“${c}” is not a country: use the two-letter code, for example CN.`);
  return cc;
}

export async function createPartner(tx: Tx, actor: string, p: NewPartner): Promise<Partner> {
  const name = cleanName(p.name), emails = cleanEmails(p.emails);
  const kind = checkKind(p.kind ?? 'agent'), language = checkLanguage(p.language ?? 'en'), country = checkCountry(p.country);
  if ((await tx.query(`SELECT 1 FROM freight_partner WHERE name_norm = $1`, [nameNorm(name)])).rowCount) throw new SourcingError('conflict', 'Another partner already has that name.');
  const id = (await tx.query(
    `INSERT INTO freight_partner (tenant_id, name, name_norm, kind, country, emails, language, contact_name, notes, created_by, source) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, 'typed') RETURNING id`,
    [name, nameNorm(name), kind, country, emails, language, p.contact_name?.trim() || null, p.notes ? clip(p.notes, 2000) : null, actor])).rows[0].id as string;
  await flagDuplicatesFor(tx, 'partner', id);
  await audit(tx, { actor, action: 'partner.created', entity: 'partner', entityId: id, data: { name, kind } });
  return (await getPartner(tx, id))!;
}

export interface PartnerPatch { name?: string; emails?: string[]; kind?: PartnerKind; language?: 'en' | 'ar'; country?: string | null; contact_name?: string | null; notes?: string | null; active?: boolean }

export async function updatePartner(tx: Tx, actor: string, id: string, patch: PartnerPatch): Promise<Partner> {
  const cur = (await tx.query(`SELECT id FROM freight_partner WHERE id = $1 FOR UPDATE`, [id])).rows[0];
  if (!cur) throw new SourcingError('not_found', 'That partner could not be found.');
  const sets: string[] = [];
  const vals: unknown[] = [id];
  const set = (col: string, v: unknown) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
  if (patch.name !== undefined) {
    const name = cleanName(patch.name);
    if ((await tx.query(`SELECT 1 FROM freight_partner WHERE id <> $1 AND name_norm = $2`, [id, nameNorm(name)])).rowCount) throw new SourcingError('conflict', 'Another partner already has that name.');
    set('name', name); set('name_norm', nameNorm(name));
  }
  if (patch.emails !== undefined) set('emails', cleanEmails(patch.emails));
  if (patch.kind !== undefined) set('kind', checkKind(patch.kind));
  if (patch.language !== undefined) set('language', checkLanguage(patch.language));
  if (patch.country !== undefined) set('country', checkCountry(patch.country));
  if (patch.contact_name !== undefined) set('contact_name', patch.contact_name?.trim() || null);
  if (patch.notes !== undefined) set('notes', patch.notes ? clip(patch.notes, 2000) : null);
  if (patch.active !== undefined) set('active', !!patch.active);
  if (sets.length) {
    await tx.query(`UPDATE freight_partner SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`, vals);
    if ('name' in patch || 'emails' in patch) await flagDuplicatesFor(tx, 'partner', id);
    await audit(tx, { actor, action: 'partner.updated', entity: 'partner', entityId: id, data: { fields: Object.keys(patch) } });
  }
  return (await getPartner(tx, id))!;
}

export interface NewRoute { mode?: Mode | null; origin_country: string; origin_locode?: string | null; destination_country: string; destination_locode?: string | null }

/** Adds a route; the same route twice is a conflict, never a duplicate. A port must exist and lie in the route's country. */
export async function addRoute(tx: Tx, actor: string, partnerId: string, route: NewRoute): Promise<PartnerRoute> {
  if (!(await tx.query(`SELECT 1 FROM freight_partner WHERE id = $1`, [partnerId])).rowCount) throw new SourcingError('not_found', 'That partner could not be found.');
  const oc = readCountry(route.origin_country), dc = readCountry(route.destination_country);
  if (!oc) throw new SourcingError('invalid', 'The origin country is not a country.');
  if (!dc) throw new SourcingError('invalid', 'The destination country is not a country.');
  const mode = route.mode ?? null;
  if (mode !== null && !MODES.includes(mode)) throw new SourcingError('invalid', 'The mode must be FCL, LCL, AIR, FTL, LTL, or blank for every mode.');
  for (const [code, cc, what] of [[route.origin_locode, oc, 'origin'], [route.destination_locode, dc, 'destination']] as const) {
    if (!code) continue;
    const row = (await tx.query(`SELECT trim(country) AS country FROM ref_unlocode WHERE code = $1`, [code])).rows[0];
    if (!row) throw new SourcingError('invalid', `The ${what} place ${code} is not in the places list.`);
    if (row.country !== cc) throw new SourcingError('invalid', `The ${what} place ${code} is not in ${cc}.`);
  }
  const r = await tx.query(
    `INSERT INTO partner_route (tenant_id, partner_id, mode, origin_country, origin_locode, destination_country, destination_locode, created_by, source)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, 'typed') ON CONFLICT DO NOTHING RETURNING id, mode, trim(origin_country) AS origin_country, origin_locode, trim(destination_country) AS destination_country, destination_locode`,
    [partnerId, mode, oc, route.origin_locode ?? null, dc, route.destination_locode ?? null, actor]);
  if (!r.rowCount) throw new SourcingError('conflict', 'This partner already has that route.');
  await audit(tx, { actor, action: 'partner.route_added', entity: 'partner', entityId: partnerId, data: { route: { mode, from: route.origin_locode ?? oc, to: route.destination_locode ?? dc } } });
  return r.rows[0] as PartnerRoute;
}

export async function removeRoute(tx: Tx, actor: string, routeId: string): Promise<void> {
  const r = await tx.query(`DELETE FROM partner_route WHERE id = $1 RETURNING partner_id`, [routeId]);
  if (!r.rowCount) throw new SourcingError('not_found', 'That route could not be found.');
  await audit(tx, { actor, action: 'partner.route_removed', entity: 'partner', entityId: r.rows[0].partner_id as string });
}

// ───────────────────────── matching ─────────────────────────

/** The lane as matching reads it: what a person confirmed. A place that is not confirmed has no LOCODE and so no country. */
export interface MatchLane { mode: Mode; originLocode: string | null; destLocode: string | null; originText?: string | null; destText?: string | null }
export interface PartnerMatch { partnerId: string; name: string; emails: string[]; kind: PartnerKind; language: 'en' | 'ar'; capabilities: Capabilities; reason: string; routeId: string }
export interface NearMiss { partnerId: string; name: string; emails: string[]; kind: PartnerKind; language: 'en' | 'ar'; capabilities: Capabilities; why: string }
export interface MatchResult { lane: { mode: Mode; origin: string | null; destination: string | null; originCountry: string | null; destCountry: string | null }; matches: PartnerMatch[]; nearMisses: NearMiss[]; /** Why nobody can be matched at all (a place not confirmed), else null. */ problem: string | null }

/** A place name for people: UNECE's "BGN/PCGN1956 - " prefix is dropped and an all-capitals name is written in title case (the one function lives in the kernel). */
export const placeName = plainPlaceName;

/**
 * The active partners with a route for this lane. A route matches when: its origin and destination COUNTRY equal the lane's (taken from the lane's confirmed
 * UN/LOCODEs); a route that names a port names the lane's; a route with a mode has the lane's mode (null = every mode). Each match carries the REASON.
 * `nearMisses` are the active partners that serve the two countries but not this mode or port, with why, so a coordinator can add one by hand.
 * A place that is not confirmed gives no match and a stated reason (`problem`).
 */
export async function matchPartners(tx: Tx, lane: MatchLane): Promise<MatchResult> {
  const places = (await tx.query(`SELECT code, trim(country) AS country, name, name_ascii FROM ref_unlocode WHERE code = ANY($1)`, [[lane.originLocode, lane.destLocode].filter(Boolean)])).rows;
  const of = (code: string | null) => places.find((p) => p.code === code);
  const o = of(lane.originLocode), d = of(lane.destLocode);
  const oName = o ? placeName(o.name, o.name_ascii) : null, dName = d ? placeName(d.name, d.name_ascii) : null;
  const out: MatchResult = { lane: { mode: lane.mode, origin: oName, destination: dName, originCountry: o?.country ?? null, destCountry: d?.country ?? null }, matches: [], nearMisses: [], problem: null };
  if (!o || !d) {
    const parts = [!o ? `the origin${lane.originText ? ` (“${lane.originText}”)` : ''}` : null, !d ? `the destination${lane.destText ? ` (“${lane.destText}”)` : ''}` : null].filter(Boolean);
    out.problem = `${parts.join(' and ')} ${parts.length > 1 ? 'are' : 'is'} not confirmed, so no partner can be matched: pick the place first.`;
    return out;
  }
  const partners = (await tx.query(
    `SELECT p.id, p.name, p.emails, p.kind, p.language, p.capabilities, r.id AS route_id, r.mode, r.origin_locode, r.destination_locode
     FROM freight_partner p JOIN partner_route r ON r.partner_id = p.id AND r.tenant_id = p.tenant_id
     WHERE p.active AND r.origin_country = $1 AND r.destination_country = $2 ORDER BY lower(p.name), r.created_at, r.id`, [o.country, d.country])).rows;
  const byPartner = new Map<string, typeof partners>();
  for (const r of partners) (byPartner.get(r.id) ?? byPartner.set(r.id, []).get(r.id)!).push(r);
  const cc = `${o.country}->${d.country}`;
  for (const rs of byPartner.values()) {
    const p = rs[0]!;
    const base = { partnerId: p.id as string, name: p.name as string, emails: p.emails as string[], kind: p.kind as PartnerKind, language: p.language as 'en' | 'ar', capabilities: (p.capabilities ?? {}) as Capabilities };
    // the best route: the one that names the most (a port, then a mode), among those that fit
    const fits = rs.filter((r) => (r.mode === null || r.mode === lane.mode) && (r.origin_locode === null || r.origin_locode === lane.originLocode) && (r.destination_locode === null || r.destination_locode === lane.destLocode));
    if (fits.length) {
      const score = (r: (typeof rs)[number]) => (r.origin_locode ? 1 : 0) + (r.destination_locode ? 1 : 0) + (r.mode ? 1 : 0);
      const best = fits.slice().sort((a, b) => score(b) - score(a))[0]!;
      const ports = best.origin_locode && best.destination_locode ? 'ports match at both ends' : best.origin_locode ? 'origin port match' : best.destination_locode ? 'destination port match' : 'any port';
      out.matches.push({ ...base, routeId: best.route_id, reason: `${lane.mode} ${oName}->${dName}: route ${cc}, ${ports}, ${best.mode ? `${best.mode} only` : 'every mode'}` });
      continue;
    }
    const why = new Set<string>();
    for (const r of rs) {
      if (r.mode !== null && r.mode !== lane.mode) why.add(`serves ${cc} for ${r.mode}, not ${lane.mode}`);
      if (r.origin_locode !== null && r.origin_locode !== lane.originLocode) why.add(`its origin port is ${r.origin_locode}, not ${lane.originLocode}`);
      if (r.destination_locode !== null && r.destination_locode !== lane.destLocode) why.add(`its destination port is ${r.destination_locode}, not ${lane.destLocode}`);
    }
    out.nearMisses.push({ ...base, why: `serves the countries (${cc}) but ${[...why].join('; ')}` });
  }
  return out;
}
