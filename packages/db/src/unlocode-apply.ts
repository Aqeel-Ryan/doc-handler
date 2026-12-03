import { createHash } from 'node:crypto';
import pg from 'pg';
import { mergeByCode, type UnlocodeRow } from './unlocode-import.ts';

/** A full UN/LOCODE release has about 116,000 places. Fewer than this is a partial load and never marks the table complete. */
export const MIN_FULL_ROWS = 100_000;

export interface Applied {
  /** Places in the file after listing each code once. */
  places: number;
  added: number;
  /** Existing rows brought up to date (a field differed, or a seed row replaced by the release). */
  changed: number;
  unchanged: number;
  /** Rows left alone because their source is not 'seed' or 'unlocode' (a person's own entry). */
  kept: number;
  /** ref_dataset.is_complete after the run. */
  complete: boolean;
  total: number;
}
export interface ApplyMeta {
  /** Release tag or file name, e.g. "2025-1". */
  version: string;
  /** 'unlocode' (default): the real table. 'seed': only fills what is missing, never changes a row, never marks the table complete. */
  source?: 'unlocode' | 'seed';
  /** The caller says the file was the whole table (all three parts). It still needs MIN_FULL_ROWS places. */
  full?: boolean;
  sha256?: string;
}

export const sha256Hex = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
const BATCH = 5000;
const col = (rows: UnlocodeRow[], f: (r: UnlocodeRow) => string | null) => rows.map(f);

/**
 * Writes the rows in one transaction, as the schema owner. Idempotent: a row already up to date is not written, so a second run changes nothing.
 * Never deletes: a row the file does not hold stays. Never touches timezone. A row whose source is not 'seed' or 'unlocode' is never changed.
 * ref_dataset 'unlocode' becomes complete only for a full table (full flag and at least MIN_FULL_ROWS places) and is never set back to incomplete.
 */
export async function applyUnlocode(c: pg.Client, input: UnlocodeRow[], meta: ApplyMeta): Promise<Applied> {
  const rows = mergeByCode(input);
  const seed = meta.source === 'seed';
  const complete = !seed && meta.full === true && rows.length >= MIN_FULL_ROWS;
  let added = 0, changed = 0;
  await c.query('BEGIN');
  try {
    for (let i = 0; i < rows.length; i += BATCH) {
      const p = rows.slice(i, i + BATCH);
      const args = [col(p, (r) => r.code), col(p, (r) => r.country), col(p, (r) => r.name), col(p, (r) => r.nameAscii), col(p, (r) => r.subdivision), col(p, (r) => r.functions), col(p, (r) => r.status), col(p, (r) => r.iata), col(p, (r) => r.coordinates)];
      const src = seed ? 'seed' : 'unlocode';
      const res = await c.query(
        `INSERT INTO ref_unlocode AS u (code, country, name, name_ascii, subdivision, functions, status, iata, coordinates, source)
         SELECT t.code, t.country, t.name, t.name_ascii, t.subdivision, t.functions, t.status, t.iata, t.coordinates, '${src}'
         FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[]) AS t(code, country, name, name_ascii, subdivision, functions, status, iata, coordinates)
         ON CONFLICT (code) DO ${seed ? 'NOTHING' : `UPDATE SET country = EXCLUDED.country, name = EXCLUDED.name, name_ascii = EXCLUDED.name_ascii, subdivision = EXCLUDED.subdivision,
           functions = EXCLUDED.functions, status = EXCLUDED.status, iata = EXCLUDED.iata, coordinates = EXCLUDED.coordinates, source = 'unlocode'
           WHERE u.source IN ('seed', 'unlocode') AND (u.source, u.country, u.name, u.name_ascii, u.subdivision, u.functions, u.status, u.iata, u.coordinates)
             IS DISTINCT FROM ('unlocode', EXCLUDED.country, EXCLUDED.name, EXCLUDED.name_ascii, EXCLUDED.subdivision, EXCLUDED.functions, EXCLUDED.status, EXCLUDED.iata, EXCLUDED.coordinates)`}
         RETURNING (xmax = 0) AS inserted`, args);
      for (const r of res.rows) if (r.inserted) added++; else changed++;
    }
    let kept = 0;
    for (let i = 0; i < rows.length; i += BATCH) {
      kept += (await c.query(`SELECT count(*)::int AS n FROM ref_unlocode WHERE code = ANY($1::text[]) AND source NOT IN ('seed', 'unlocode')`, [rows.slice(i, i + BATCH).map((r) => r.code)])).rows[0].n as number;
    }
    const version = meta.sha256 ? `${meta.version} sha256:${meta.sha256.slice(0, 12)}` : meta.version;
    if (!seed) {
      // loaded_at moves only when something changed or the version is new, so a re-run leaves no trace
      await c.query(
        `INSERT INTO ref_dataset (name, is_complete, version, loaded_at) VALUES ('unlocode', $1, $2, now())
         ON CONFLICT (name) DO UPDATE SET
           is_complete = ref_dataset.is_complete OR EXCLUDED.is_complete,
           version = CASE WHEN EXCLUDED.is_complete OR NOT ref_dataset.is_complete THEN EXCLUDED.version ELSE ref_dataset.version END,
           loaded_at = CASE WHEN $3::boolean OR ref_dataset.version IS DISTINCT FROM EXCLUDED.version THEN now() ELSE ref_dataset.loaded_at END`,
        [complete, version, added + changed > 0]);
    } else {
      await c.query(`INSERT INTO ref_dataset (name, is_complete, version) VALUES ('unlocode', false, $1) ON CONFLICT (name) DO NOTHING`, [`seed ${meta.version}`]);
    }
    await c.query('COMMIT');
    const total = Number((await c.query(`SELECT count(*) AS n FROM ref_unlocode`)).rows[0].n);
    const done = (await c.query(`SELECT is_complete FROM ref_dataset WHERE name = 'unlocode'`)).rows[0]?.is_complete === true;
    return { places: rows.length, added, changed, unchanged: rows.length - added - changed - kept, kept, complete: done, total };
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
}

/** Opens one connection as the schema owner (DATABASE_OWNER_URL), applies, closes. */
export async function loadUnlocode(rows: UnlocodeRow[], meta: ApplyMeta, ownerUrl = process.env.DATABASE_OWNER_URL): Promise<Applied> {
  if (!ownerUrl) throw new Error('DATABASE_OWNER_URL is not set');
  const c = new pg.Client({ connectionString: ownerUrl });
  await c.connect();
  try { return await applyUnlocode(c, rows, meta); } finally { await c.end(); }
}
