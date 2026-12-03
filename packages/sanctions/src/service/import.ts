import { createHash } from 'node:crypto';
import type { Tx } from '@spot/db';
import { audit } from '@spot/kernel';
import { entryHash, LIST_FORMATS, parseListFile, type ListFormat, type ListProblem } from '../formats.ts';
import { SanctionsError } from './errors.ts';
import { rescreenAfterImport } from './screen.ts';

export const MAX_LIST_BYTES = 20 * 1024 * 1024;

export interface ImportInput { name: string; format: ListFormat; bytes: Uint8Array; /** The list's own date (YYYY-MM-DD) when the file does not state one (CSV; JSON may carry list_date). */ listDate?: string | null; now?: Date }
export interface ImportResult {
  listId: string; name: string; format: ListFormat; listDate: string | null; entries: number; problems: ListProblem[]; supersedes: string | null;
  rescreened: { rfqs: number; customers: number; partners: number; newHits: number };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Imports one file as the company's list of that name. The same file under the same name is refused; a file dated older than the version in force is refused; a newer one supersedes the old (which is kept,
 * with superseded_at, so an old screening can still say what it screened against). Then every OPEN RFQ is screened again (trigger 'list_import'), and every customer and partner not yet screened against this version.
 * A row that cannot be read is reported and skipped; it never stops the good rows. Spot ships no list: this only reads a file a person brings.
 */
export async function importList(tx: Tx, actor: string, input: ImportInput): Promise<ImportResult> {
  const name = input.name.trim();
  if (name.length < 1 || name.length > 120) throw new SanctionsError('invalid', 'Give the list a name (up to 120 characters).');
  if (!(LIST_FORMATS as readonly string[]).includes(input.format)) throw new SanctionsError('invalid', 'Choose the format of the file.');
  if (!input.bytes.length) throw new SanctionsError('invalid', 'The file is empty.');
  if (input.bytes.length > MAX_LIST_BYTES) throw new SanctionsError('too_large', 'The file is larger than 20 MB.');
  if (input.listDate != null && input.listDate !== '' && (!DATE.test(input.listDate) || Number.isNaN(Date.parse(input.listDate)))) throw new SanctionsError('invalid', 'Give the list date as year-month-day, like 2026-11-15.');
  const now = input.now ?? new Date();
  const sha = createHash('sha256').update(input.bytes).digest('hex');

  if ((await tx.query(`SELECT 1 FROM sanction_list WHERE lower(name) = lower($1) AND file_sha256 = $2`, [name, sha])).rowCount) throw new SanctionsError('conflict', 'This exact file was already imported under this name.');

  const parsed = parseListFile(input.format, input.bytes);
  if (!parsed.entries.length) throw new SanctionsError('invalid', 'Nothing could be read from this file.', parsed.problems.slice(0, 5).map((p) => `${p.line}: ${p.message}`));
  const listDate = (input.listDate || parsed.detected.listDate) ?? null;
  if (listDate && Date.parse(listDate) > now.getTime() + 864e5) throw new SanctionsError('invalid', 'The list date is in the future.');

  const prev = (await tx.query(`SELECT id, to_char(list_date, 'YYYY-MM-DD') AS list_date FROM sanction_list WHERE lower(name) = lower($1) AND superseded_at IS NULL FOR UPDATE`, [name])).rows[0];
  if (prev?.list_date && listDate && listDate < prev.list_date) throw new SanctionsError('conflict', 'This list is older than the version already loaded. Load the newer one, or check the date.', [`${listDate} < ${prev.list_date}`]);

  const id = (await tx.query(
    `INSERT INTO sanction_list (tenant_id, name, format, list_date, file_sha256, entry_count, imported_by, imported_at) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [name, input.format, listDate, sha, parsed.entries.length, actor, now])).rows[0].id as string;
  if (prev) await tx.query(`UPDATE sanction_list SET superseded_at = $2 WHERE id = $1`, [prev.id, now]);
  for (let i = 0; i < parsed.entries.length; i += 500) {
    const vals: unknown[] = [id];
    const rows = parsed.entries.slice(i, i + 500).map((e) => {
      const o = vals.length;
      vals.push(e.ref, e.type, e.name, e.nameAr, e.aliases, e.country, e.dob, e.idNumbers, e.remarks, entryHash(e));
      return `(app_current_tenant(), $1, ${Array.from({ length: 10 }, (_, k) => `$${o + k + 1}`).join(', ')})`;
    });
    await tx.query(`INSERT INTO sanction_entry (tenant_id, list_id, ref, type, name, name_ar, aliases, country, dob, id_numbers, remarks, entry_hash) VALUES ${rows.join(', ')}`, vals);
  }
  await audit(tx, { actor, action: 'sanctions.list_imported', entity: 'sanction_list', entityId: id, data: { name, format: input.format, list_date: listDate, entries: parsed.entries.length, problems: parsed.problems.length, supersedes: prev?.id ?? null } });
  const rescreened = await rescreenAfterImport(tx, 'system:sanctions', id);
  return { listId: id, name, format: input.format, listDate, entries: parsed.entries.length, problems: parsed.problems.slice(0, 200), supersedes: prev?.id ?? null, rescreened };
}
