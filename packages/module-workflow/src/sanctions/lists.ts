import { createHash } from 'node:crypto';
import { withTenant, type Db, type Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { WorkflowError } from '../jobs.ts';
import { parseCsv } from '../sales/text.ts';
import { parseXmlList, type ListFormat, type ParsedList } from './formats.ts';
import { XmlError } from './xml.ts';
export type { ListFormat, ParsedList };

/**
 * Sanctions lists are the COMPANY's: MARSA ships none and chooses none. A person imports a file the publisher gave them, says which list it is, its version and the date the
 * publisher put on it. A new version of the same list supersedes the old one (which stays, so an old screening can still say what it was screened against).
 * Formats: CSV (the columns below, in English) or JSON (an array of the same fields). Other formats (the publishers' own XML) get an adapter when the lists are chosen.
 */
export interface EntryInput { ref: string; kind: 'individual' | 'entity' | 'vessel' | 'other'; name: string; aliases: string[]; country: string | null; dob: string | null; idNumbers: string[]; remarks: string | null }
export interface ListProblem { line: number; message: string }

const HEADERS: Record<string, keyof EntryInput | 'name_ar'> = {
  ref: 'ref', reference: 'ref', id: 'ref', uid: 'ref', 'list id': 'ref', 'entry id': 'ref',
  name: 'name', 'full name': 'name', 'primary name': 'name', 'name en': 'name', 'name english': 'name',
  'name ar': 'name_ar', 'name arabic': 'name_ar', 'arabic name': 'name_ar',
  type: 'kind', kind: 'kind', 'entity type': 'kind',
  alias: 'aliases', aliases: 'aliases', aka: 'aliases', 'also known as': 'aliases',
  country: 'country', nationality: 'country',
  dob: 'dob', 'date of birth': 'dob', birth: 'dob',
  'id numbers': 'idNumbers', 'id number': 'idNumbers', ids: 'idNumbers', identifiers: 'idNumbers', passport: 'idNumbers', 'registration number': 'idNumbers', imo: 'idNumbers',
  remarks: 'remarks', notes: 'remarks', programme: 'remarks', program: 'remarks',
};
const KINDS: Record<string, EntryInput['kind']> = { individual: 'individual', person: 'individual', entity: 'entity', company: 'entity', organisation: 'entity', organization: 'entity', vessel: 'vessel', ship: 'vessel', other: 'other' };
const split = (v: string | undefined) => (v ?? '').split(/[|;]/).map((x) => x.trim()).filter(Boolean);
const key = (h: string) => h.toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();

export function parseListCsv(grid: string[][]): { entries: EntryInput[]; problems: ListProblem[] } {
  const problems: ListProblem[] = [];
  const entries: EntryInput[] = [];
  const header = grid[0];
  if (!header) return { entries, problems: [{ line: 1, message: 'The file is empty.' }] };
  const col: Partial<Record<keyof EntryInput | 'name_ar', number>> = {};
  header.forEach((h, i) => { const k = HEADERS[key(h)]; if (k && col[k] === undefined) col[k] = i; });
  if (col.name === undefined && col.name_ar === undefined) return { entries, problems: [{ line: 1, message: 'No name column. Use a header called name (and optionally name_ar, aliases, type, country, dob, id_numbers, ref, remarks).' }] };
  const seen = new Set<string>();
  grid.slice(1).forEach((row, i) => {
    const line = i + 2;
    if (row.every((c) => !c.trim())) return;
    const cell = (k: keyof EntryInput | 'name_ar') => (col[k] === undefined ? undefined : row[col[k]!]?.trim());
    const en = cell('name') ?? '', ar = cell('name_ar') ?? '';
    const name = en || ar;
    if (!name) return void problems.push({ line, message: 'No name.' });
    const rawKind = (cell('kind') ?? '').toLowerCase();
    if (rawKind && !KINDS[rawKind]) problems.push({ line, message: `Unknown type “${cell('kind')}”: kept as other. Use individual, entity or vessel.` });
    const ref = cell('ref') || `row-${line}`;
    if (seen.has(ref)) return void problems.push({ line, message: `The reference ${ref} appears twice: the first was kept.` });
    seen.add(ref);
    entries.push({ ref, kind: KINDS[rawKind] ?? 'other', name, aliases: [...(en && ar ? [ar] : []), ...split(cell('aliases'))], country: cell('country') || null, dob: cell('dob') || null, idNumbers: split(cell('idNumbers')), remarks: cell('remarks')?.slice(0, 500) || null });
  });
  if (!entries.length && !problems.length) problems.push({ line: 1, message: 'There are no rows.' });
  return { entries, problems };
}

export function parseListJson(text: string): { entries: EntryInput[]; problems: ListProblem[] } {
  let j: unknown;
  try { j = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { return { entries: [], problems: [{ line: 1, message: 'This is not valid JSON.' }] }; }
  const arr = Array.isArray(j) ? j : (j as { entries?: unknown })?.entries;
  if (!Array.isArray(arr)) return { entries: [], problems: [{ line: 1, message: 'Expected an array of entries (or { "entries": [...] }).' }] };
  const keys = [...new Set(arr.flatMap((o) => Object.keys(o ?? {})))];
  const grid = [keys, ...arr.map((o: Record<string, unknown>) => keys.map((k) => { const v = o[k]; return Array.isArray(v) ? v.join('|') : v == null ? '' : String(v); }))];
  return parseListCsv(grid);
}

export function parseListFile(name: string, bytes: Uint8Array): ParsedList & { sha256: string } {
  const text = new TextDecoder('utf-8').decode(bytes);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const none = { listDate: null, version: null, records: null };
  const trimmed = text.replace(/^\uFEFF/, '').trimStart();
  if (/\.xml$/i.test(name) || trimmed.startsWith('<')) {
    try {
      const x = parseXmlList(text);
      if (x) return { ...x, sha256 };
    } catch (e) {
      if (e instanceof XmlError) return { format: 'un-consolidated', entries: [], problems: [{ line: 1, message: e.message }], detected: none, sha256 };
      throw e;
    }
  }
  const json = /\.json$/i.test(name) || trimmed.startsWith('[') || trimmed.startsWith('{');
  const r = json ? parseListJson(text) : parseListCsv(parseCsv(text));
  return { ...r, format: json ? 'json' : 'csv', detected: none, sha256 };
}

export interface ListRow { id: string; name: string; version: string; list_date: string; source_note: string | null; entries: number; status: 'active' | 'superseded'; imported_by: string; imported_at: Date }

export async function listLists(tx: Tx): Promise<ListRow[]> {
  return (await tx.query(`SELECT id, name, version, to_char(list_date, 'YYYY-MM-DD') AS list_date, source_note, entries, status, imported_by, imported_at FROM sanction_list ORDER BY lower(name), imported_at DESC`)).rows;
}

/** Imports one file as the new active version of a list. The same file twice, or a file with no usable rows, is refused. A problem row never stops the good ones. */
export async function importList(db: Db, tenantId: string, a: { name: string; version: string; listDate: string; sourceNote?: string | null; sha256: string; entries: EntryInput[] }, actor: string): Promise<{ id: string; entries: number; supersedes: string | null }> {
  const name = a.name.trim(), version = a.version.trim();
  if (name.length < 2) throw new WorkflowError('invalid', 'Say which list this is.');
  if (!version) throw new WorkflowError('invalid', 'Give the version the publisher gave it.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a.listDate) || Number.isNaN(Date.parse(a.listDate))) throw new WorkflowError('invalid', 'Give the date the publisher put on the list, like 2026-11-15.');
  if (Date.parse(a.listDate) > Date.now() + 864e5) throw new WorkflowError('invalid', 'The list date is in the future.');
  if (!a.entries.length) throw new WorkflowError('invalid', 'There is nothing to import: no usable rows.');
  return withTenant(db, tenantId, async (tx) => {
    if ((await tx.query(`SELECT 1 FROM sanction_list WHERE file_sha256 = $1`, [a.sha256])).rows[0]) throw new WorkflowError('conflict', 'This exact file was already imported.');
    const prev = (await tx.query(`SELECT id, version, list_date FROM sanction_list WHERE lower(name) = lower($1) AND status = 'active'`, [name])).rows[0];
    if (prev && String(prev.list_date.toISOString?.().slice(0, 10) ?? prev.list_date) > a.listDate) throw new WorkflowError('conflict', `This is older than the version already active (${prev.version}). Import the newer one, or check the date.`);
    if (prev) await tx.query(`UPDATE sanction_list SET status = 'superseded' WHERE id = $1`, [prev.id]);
    const id = (await tx.query(
      `INSERT INTO sanction_list (tenant_id, name, version, list_date, source_note, file_sha256, entries, imported_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [name, version, a.listDate, a.sourceNote?.slice(0, 300) ?? null, a.sha256, a.entries.length, actor])).rows[0].id as string;
    for (let i = 0; i < a.entries.length; i += 500) {
      const chunk = a.entries.slice(i, i + 500);
      const vals: unknown[] = [id];
      const rows = chunk.map((e) => { const o = vals.length; vals.push(e.ref, e.kind, e.name, e.aliases, e.country, e.dob, e.idNumbers, e.remarks); return `(app_current_tenant(), $1, $${o + 1}, $${o + 2}, $${o + 3}, $${o + 4}, $${o + 5}, $${o + 6}, $${o + 7}, $${o + 8})`; });
      await tx.query(`INSERT INTO sanction_entry (tenant_id, list_id, ref, kind, name, aliases, country, dob, id_numbers, remarks) VALUES ${rows.join(', ')}`, vals);
    }
    await audit(tx, { actor, action: 'sanctions.list_imported', entity: 'sanction_list', entityId: id, data: { name, version, list_date: a.listDate, entries: a.entries.length, supersedes: prev?.version ?? null } });
    return { id, entries: a.entries.length, supersedes: (prev?.version as string | undefined) ?? null };
  });
}
