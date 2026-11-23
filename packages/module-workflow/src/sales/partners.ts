import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { WorkflowError, type JobRow } from '../jobs.ts';
import { COUNTRY_CODES, EMAIL_RE, parseCsv } from './text.ts';

/**
 * A company's freight partners abroad (overseas agents, shipping lines) and the lanes they serve, uploaded as a CSV.
 * One row is one lane; rows with the same partner name are one partner. Columns (header names are forgiving):
 *   partner, email(s), kind, country, origin_country, origin_port, destination_country, destination_port, mode
 */

export interface PartnerRow {
  name: string; kind: 'overseas_agent' | 'shipping_line' | 'nvocc' | 'other'; country: string | null; emails: string[];
  origin_country: string; origin_port: string | null; destination_country: string; destination_port: string | null; mode: 'FCL' | 'LCL' | null; line: number;
}
export interface CsvProblem { line: number; message: string }

const ALIASES: Record<string, string[]> = {
  name: ['partner', 'partner name', 'partner_name', 'name', 'company', 'agent'],
  emails: ['email', 'emails', 'email address', 'contact email', 'contact', 'rate desk email'],
  kind: ['kind', 'type', 'partner type'],
  country: ['country', 'partner country', 'hq country'],
  origin_country: ['origin country', 'origin_country', 'from country', 'pol country', 'from'],
  origin_port: ['origin port', 'origin_port', 'from port', 'pol', 'port of loading'],
  destination_country: ['destination country', 'destination_country', 'to country', 'pod country', 'to'],
  destination_port: ['destination port', 'destination_port', 'to port', 'pod', 'port of discharge'],
  mode: ['mode', 'load', 'service', 'fcl/lcl'],
};
const KINDS: Record<string, PartnerRow['kind']> = {
  agent: 'overseas_agent', 'overseas agent': 'overseas_agent', overseas_agent: 'overseas_agent', 'shipping line': 'shipping_line', shipping_line: 'shipping_line', line: 'shipping_line',
  carrier: 'shipping_line', nvocc: 'nvocc', other: 'other',
};

const country = (s: string): string | null => {
  const t = s.trim();
  if (!t) return null;
  if (/^[A-Za-z]{2}$/.test(t)) return t.toUpperCase();
  return COUNTRY_CODES[t.toLowerCase()] ?? null;
};

/** Reads the CSV into partner lanes. Bad rows are reported by line and skipped; one bad row never blocks the rest. */
export function parsePartnerCsv(text: string): { rows: PartnerRow[]; problems: CsvProblem[] } {
  const grid = parseCsv(text);
  const problems: CsvProblem[] = [];
  if (grid.length < 2) return { rows: [], problems: [{ line: 1, message: 'The file has no rows. The first row must be the column names.' }] };
  const header = grid[0]!.map((h) => h.toLowerCase().trim());
  const col = (key: string) => header.findIndex((h) => ALIASES[key]!.includes(h));
  const idx = Object.fromEntries(Object.keys(ALIASES).map((k) => [k, col(k)])) as Record<string, number>;
  for (const need of ['name', 'emails', 'origin_country', 'destination_country']) {
    if (idx[need]! < 0) problems.push({ line: 1, message: `Missing a “${ALIASES[need]![0]}” column.` });
  }
  if (problems.length) return { rows: [], problems };
  const rows: PartnerRow[] = [];
  grid.slice(1).forEach((cells, i) => {
    const line = i + 2;
    const get = (k: string) => (idx[k]! >= 0 ? (cells[idx[k]!] ?? '').trim() : '');
    const name = get('name');
    const emails = get('emails').split(/[;\s,|]+/).map((e) => e.trim().toLowerCase()).filter(Boolean);
    const oc = country(get('origin_country'));
    const dc = country(get('destination_country'));
    const modeRaw = get('mode').toUpperCase();
    if (!name) return void problems.push({ line, message: 'No partner name.' });
    const badEmail = emails.find((e) => !EMAIL_RE.test(e));
    if (!emails.length || badEmail) return void problems.push({ line, message: badEmail ? `“${badEmail}” is not an email address.` : `${name}: no email address.` });
    if (!oc) return void problems.push({ line, message: `${name}: origin country “${get('origin_country')}” is not a country.` });
    if (!dc) return void problems.push({ line, message: `${name}: destination country “${get('destination_country')}” is not a country.` });
    if (modeRaw && !['FCL', 'LCL', 'BOTH', 'ALL', 'FCL/LCL'].includes(modeRaw)) return void problems.push({ line, message: `${name}: mode must be FCL, LCL or blank for both.` });
    rows.push({
      name, emails, kind: KINDS[get('kind').toLowerCase()] ?? 'overseas_agent', country: country(get('country')),
      origin_country: oc, origin_port: get('origin_port') || null, destination_country: dc, destination_port: get('destination_port') || null,
      mode: modeRaw === 'FCL' || modeRaw === 'LCL' ? modeRaw : null, line,
    });
  });
  return { rows, problems };
}

export const PARTNER_TEMPLATE_CSV = [
  'partner,email,kind,country,origin_country,origin_port,destination_country,destination_port,mode',
  'Han River Logistics,rates@hanriver.example,overseas_agent,KR,KR,Busan,QA,Hamad,LCL',
  'Han River Logistics,rates@hanriver.example,overseas_agent,KR,KR,Busan,QA,Hamad,FCL',
  'Gulf Line,"pricing@gulfline.example;ops@gulfline.example",shipping_line,AE,CN,,QA,,FCL',
  '',
].join('\n');

export interface ImportResult { partners_added: number; partners_updated: number; lanes_added: number; rows_skipped: number }

/** Adds partners (merging emails into an existing partner of the same name) and their lanes. Safe to run again with the same file. */
export async function importPartners(tx: Tx, rows: PartnerRow[], actor: string, skipped = 0): Promise<ImportResult> {
  const r: ImportResult = { partners_added: 0, partners_updated: 0, lanes_added: 0, rows_skipped: skipped };
  const ids = new Map<string, string>();
  for (const row of rows) {
    const key = row.name.toLowerCase().trim();
    let id = ids.get(key);
    if (!id) {
      const existing = (await tx.query(`SELECT id, emails FROM freight_partner WHERE lower(btrim(name)) = $1`, [key])).rows[0];
      if (existing) {
        id = existing.id as string;
        const merged = [...new Set([...(existing.emails as string[]), ...row.emails])];
        if (merged.length !== (existing.emails as string[]).length) { await tx.query(`UPDATE freight_partner SET emails = $2, updated_at = now() WHERE id = $1`, [id, merged]); r.partners_updated++; }
      } else {
        id = (await tx.query(`INSERT INTO freight_partner (tenant_id, name, kind, country, emails) VALUES (app_current_tenant(), $1, $2, $3, $4) RETURNING id`, [row.name, row.kind, row.country, row.emails])).rows[0].id as string;
        r.partners_added++;
      }
      ids.set(key, id);
    } else {
      const cur = (await tx.query(`SELECT emails FROM freight_partner WHERE id = $1`, [id])).rows[0].emails as string[];
      const merged = [...new Set([...cur, ...row.emails])];
      if (merged.length !== cur.length) await tx.query(`UPDATE freight_partner SET emails = $2, updated_at = now() WHERE id = $1`, [id, merged]);
    }
    const added = await tx.query(
      `INSERT INTO partner_lane (tenant_id, partner_id, origin_country, origin_port, destination_country, destination_port, mode)
       VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
      [id, row.origin_country, row.origin_port, row.destination_country, row.destination_port, row.mode]);
    r.lanes_added += added.rowCount ?? 0;
  }
  await audit(tx, { actor, action: 'partners.imported', entity: 'partner', entityId: null, data: { ...r } });
  return r;
}

export async function listPartners(tx: Tx) {
  return (await tx.query(
    `SELECT p.id, p.name, p.kind, p.country, p.emails, p.notes, p.active,
            coalesce(json_agg(json_build_object('id', l.id, 'origin_country', l.origin_country, 'origin_port', l.origin_port, 'destination_country', l.destination_country,
              'destination_port', l.destination_port, 'mode', l.mode) ORDER BY l.origin_country, l.destination_country) FILTER (WHERE l.id IS NOT NULL), '[]') AS lanes
     FROM freight_partner p LEFT JOIN partner_lane l ON l.partner_id = p.id WHERE p.kind <> 'haulier' GROUP BY p.id ORDER BY lower(p.name)`)).rows;
}

export interface PartnerPatch { active?: boolean; emails?: string[]; notes?: string | null; name?: string }

export async function updatePartner(tx: Tx, id: string, patch: PartnerPatch, actor: string) {
  if (patch.emails && (!patch.emails.length || patch.emails.some((e) => !EMAIL_RE.test(e)))) throw new WorkflowError('invalid', 'Every partner needs at least one valid email address.');
  if (patch.name !== undefined) {
    patch = { ...patch, name: patch.name.trim() };
    if (!patch.name) throw new WorkflowError('invalid', 'A partner needs a name.');
    // The name is unique per company (case and spacing ignored); say so instead of failing on the index.
    const clash = (await tx.query(`SELECT 1 FROM freight_partner WHERE id <> $1 AND lower(btrim(name)) = lower($2)`, [id, patch.name])).rowCount;
    if (clash) throw new WorkflowError('conflict', 'Another partner already has that name.');
  }
  const sets: string[] = [];
  const vals: unknown[] = [id];
  for (const k of ['active', 'emails', 'notes', 'name'] as const) if (patch[k] !== undefined) { vals.push(patch[k]); sets.push(`${k} = $${vals.length}`); }
  if (!sets.length) return (await tx.query(`SELECT * FROM freight_partner WHERE id = $1`, [id])).rows[0] ?? null;
  const row = (await tx.query(`UPDATE freight_partner SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 RETURNING *`, vals)).rows[0] ?? null;
  if (row) await audit(tx, { actor, action: 'partner.updated', entity: 'partner', entityId: id, data: { fields: Object.keys(patch) } });
  return row;
}

export async function removeLane(tx: Tx, laneId: string, actor: string): Promise<boolean> {
  const r = await tx.query(`DELETE FROM partner_lane WHERE id = $1 RETURNING partner_id`, [laneId]);
  if (r.rowCount) await audit(tx, { actor, action: 'partner.lane_removed', entity: 'partner', entityId: r.rows[0].partner_id as string });
  return !!r.rowCount;
}

export interface MatchedPartner { id: string; name: string; emails: string[]; kind: string }

/**
 * The active partners with a lane covering this job: same origin and destination country; a lane that names a port must
 * match the job's port when the job names one; a lane with a mode must match the job's mode. A job that does not say
 * its mode is offered to partners of either mode.
 */
export async function matchPartners(tx: Tx, job: Pick<JobRow, 'origin_country' | 'origin_port' | 'destination_country' | 'destination_port' | 'mode'>): Promise<MatchedPartner[]> {
  if (!job.origin_country || !job.destination_country) return [];
  return (await tx.query(
    `SELECT DISTINCT p.id, p.name, p.emails, p.kind FROM freight_partner p JOIN partner_lane l ON l.partner_id = p.id
     WHERE p.active AND l.origin_country = $1 AND l.destination_country = $2
       AND (l.origin_port IS NULL OR $3::text IS NULL OR lower(btrim(l.origin_port)) = lower(btrim($3)))
       AND (l.destination_port IS NULL OR $4::text IS NULL OR lower(btrim(l.destination_port)) = lower(btrim($4)))
       AND (l.mode IS NULL OR $5::text IS NULL OR l.mode = $5)
     ORDER BY p.name`, [job.origin_country, job.destination_country, job.origin_port, job.destination_port, job.mode])).rows;
}
