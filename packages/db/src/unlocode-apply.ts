import type pg from 'pg';
import { mergeNames, type UnlocodeRow } from './unlocode-import.ts';

export interface Applied { read: number; added: number; changed: number; unchanged: number; skipped: number; total: number }

/** Writes the rows (one transaction) and logs the run. Idempotent. */
export async function applyUnlocode(c: pg.Client, rows: UnlocodeRow[], skipped: number, meta: { version: string; url: string; sha256: string; note?: string }): Promise<Applied> {
  const existing = new Map<string, { name: string; country: string; functions: string | null }>();
  for (const r of (await c.query(`SELECT code, name, country, functions FROM ref_unlocode`)).rows) existing.set(r.code, { name: r.name, country: String(r.country).trim(), functions: r.functions });
  const add: Array<[string, string, string, string]> = [], change: Array<[string, string, string]> = [];
  let unchanged = 0;
  // A place with a subordinate name is listed twice under one code ("London-Heathrow Apt" and "Heathrow Apt/London"): its names are one set.
  const byCode = new Map<string, UnlocodeRow>();
  for (const r of rows) { const o = byCode.get(r.code); byCode.set(r.code, o ? { ...o, names: mergeNames(o.names.join('|'), r.names).split('|') } : r); }
  for (const r of byCode.values()) {
    const have = existing.get(r.code);
    if (!have) { add.push([r.code, r.country, r.names.join('|'), r.functions]); continue; }
    const merged = mergeNames(have.name, r.names);
    if (merged === have.name && have.functions === r.functions) unchanged++; else change.push([r.code, merged, r.functions]);
  }
  await c.query('BEGIN');
  try {
    for (let i = 0; i < add.length; i += 5000) {
      const part = add.slice(i, i + 5000);
      await c.query(`INSERT INTO ref_unlocode (code, country, name, timezone, source, functions) SELECT t.code, t.country, t.name, NULL, 'unlocode', t.functions FROM unnest($1::text[], $2::text[], $3::text[], $4::text[]) AS t(code, country, name, functions) ON CONFLICT (code) DO NOTHING`,
        [part.map((x) => x[0]), part.map((x) => x[1]), part.map((x) => x[2]), part.map((x) => x[3])]);
    }
    for (let i = 0; i < change.length; i += 5000) {
      const part = change.slice(i, i + 5000);
      await c.query(`UPDATE ref_unlocode u SET name = t.name, functions = t.functions FROM unnest($1::text[], $2::text[], $3::text[]) AS t(code, name, functions) WHERE u.code = t.code`, [part.map((x) => x[0]), part.map((x) => x[1]), part.map((x) => x[2])]);
    }
    await c.query(`INSERT INTO ref_dataset (name, is_complete, version, loaded_at) VALUES ('unlocode', true, $1, now())
      ON CONFLICT (name) DO UPDATE SET is_complete = true, version = EXCLUDED.version, loaded_at = now()`, [meta.version]);
    await c.query(`INSERT INTO ref_dataset_load (dataset, version, source_url, source_sha256, rows_read, rows_added, rows_changed, rows_skipped, note) VALUES ('unlocode', $1, $2, $3, $4, $5, $6, $7, $8)`,
      [meta.version, meta.url, meta.sha256, rows.length + skipped, add.length, change.length, skipped, meta.note ?? null]);
    await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK'); throw e; }
  const total = Number((await c.query(`SELECT count(*) AS n FROM ref_unlocode`)).rows[0].n);
  return { read: rows.length + skipped, added: add.length, changed: change.length, unchanged, skipped, total };
}

