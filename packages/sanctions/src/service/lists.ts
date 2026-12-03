import type { Tx } from '@spot/db';
import type { ListedEntry } from '../match.ts';
import type { EntryType } from '../formats.ts';

export interface LoadedList { id: string; name: string; format: string; listDate: string | null; importedAt: Date; entryCount: number; importedBy: string; entries: Array<ListedEntry & { entryId: string; entryHash: string; type: EntryType; remarks: string | null }> }

/** The company's lists that are in force: not superseded. Entries are read for matching (the Arabic name is matched as an alias). */
export async function loadActiveLists(tx: Tx): Promise<LoadedList[]> {
  const lists = (await tx.query(
    `SELECT id, name, format, to_char(list_date, 'YYYY-MM-DD') AS list_date, imported_at, entry_count, imported_by FROM sanction_list
     WHERE superseded_at IS NULL AND file_sha256 <> $1 ORDER BY lower(name)`, [PSEUDO_SHA])).rows;
  const out: LoadedList[] = [];
  for (const l of lists) {
    const rows = (await tx.query(`SELECT id, ref, type, name, name_ar, aliases, id_numbers, country, remarks, entry_hash FROM sanction_entry WHERE list_id = $1`, [l.id])).rows;
    out.push({
      id: l.id, name: l.name, format: l.format, listDate: l.list_date, importedAt: l.imported_at, entryCount: l.entry_count, importedBy: l.imported_by,
      entries: rows.map((r) => ({ id: r.id, entryId: r.id, ref: r.ref, kind: r.type, type: r.type, name: r.name, aliases: [...(r.name_ar ? [r.name_ar as string] : []), ...(r.aliases as string[])], idNumbers: r.id_numbers, country: r.country, remarks: r.remarks, entryHash: r.entry_hash })),
    });
  }
  return out;
}

/** The pseudo-list that country hits point at (a hit must name a list); it is born superseded, so it is never "loaded" and never matched against. */
export const PSEUDO_SHA = '0'.repeat(64);

export interface ListStatusRow { id: string; name: string; format: string; listDate: string | null; importedAt: Date; importedBy: string; entryCount: number; ageDays: number; stale: boolean; supersededAt: Date | null }
export interface ListsStatus { noLists: boolean; maxAgeDays: number; lists: ListStatusRow[]; superseded: ListStatusRow[]; staleLists: ListStatusRow[] }

const DAY = 86_400_000;
/** The loaded lists with their date and age in days; `stale` when older than company_setting.sanctions_max_age_days (the list's own date when the file states one, else the day it was imported). */
export async function listsStatus(tx: Tx, now: Date = new Date()): Promise<ListsStatus> {
  const maxAgeDays = Number((await tx.query(`SELECT sanctions_max_age_days AS d FROM company_setting`)).rows[0]?.d ?? 7);
  const rows = (await tx.query(
    `SELECT id, name, format, to_char(list_date, 'YYYY-MM-DD') AS list_date, imported_at, imported_by, entry_count, superseded_at FROM sanction_list WHERE file_sha256 <> $1 ORDER BY lower(name), imported_at DESC`, [PSEUDO_SHA])).rows;
  const shape = (r: Record<string, any>): ListStatusRow => {
    const basis = r.list_date ? Date.parse(`${r.list_date}T00:00:00Z`) : (r.imported_at as Date).getTime();
    const ageDays = Math.max(0, Math.floor((now.getTime() - basis) / DAY));
    return { id: r.id, name: r.name, format: r.format, listDate: r.list_date, importedAt: r.imported_at, importedBy: r.imported_by, entryCount: r.entry_count, ageDays, stale: ageDays > maxAgeDays, supersededAt: r.superseded_at };
  };
  const all = rows.map(shape);
  const lists = all.filter((l) => !l.supersededAt);
  return { noLists: lists.length === 0, maxAgeDays, lists, superseded: all.filter((l) => l.supersededAt), staleLists: lists.filter((l) => l.stale) };
}
