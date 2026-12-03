// Minimal forward-only migration runner. Runs as the schema owner (DATABASE_OWNER_URL).
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const defaultDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

/** SHA-256 of a migration file's exact text. */
export const checksumOf = (sql: string) => createHash('sha256').update(sql).digest('hex');

export class MigrationChanged extends Error {}

/**
 * Applied migrations are never edited (docs/plans/SPOT-PLAN.md (migrations)). `recorded` is what the runner stored when it applied each one;
 * `files` is what is on disk now. A recorded checksum that no longer matches is an error; a migration applied before checksums
 * existed (null) is adopted with the file's current checksum, which cannot prove it was never edited.
 */
export function verifyChecksums(recorded: Map<string, string | null>, files: Map<string, string>): { changed: string[]; adopt: string[] } {
  const changed: string[] = [], adopt: string[] = [];
  for (const [name, sum] of recorded) {
    const sql = files.get(name);
    if (sql === undefined) continue; // a file removed or renamed is for a human to look at, not for this check
    if (sum === null) adopt.push(name);
    else if (sum !== checksumOf(sql)) changed.push(name);
  }
  return { changed, adopt };
}

/** The names of the indexes a no-transaction migration builds with CREATE [UNIQUE] INDEX CONCURRENTLY. */
export function concurrentIndexNames(sql: string): string[] {
  return [...sql.matchAll(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+CONCURRENTLY\s+(?:IF\s+NOT\s+EXISTS\s+)?"?([A-Za-z0-9_]+)"?/gi)].map((m) => m[1]!);
}
/** Drops an index only if it exists AND is invalid (never a good one). True when it dropped one. */
async function dropIfInvalid(client: pg.Client, name: string): Promise<boolean> {
  const r = await client.query(`SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE c.relname = $1 AND NOT i.indisvalid`, [name]);
  if (!r.rowCount) return false;
  await client.query(`DROP INDEX IF EXISTS "${name.replace(/"/g, '')}"`);
  return true;
}

export async function migrate(connectionString = process.env.DATABASE_OWNER_URL, dir = defaultDir): Promise<string[]> {
  if (!connectionString) throw new Error('DATABASE_OWNER_URL is not set');
  const client = new pg.Client({ connectionString });
  await client.connect();
  const applied: string[] = [];
  try {
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migration (
      name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    await client.query(`ALTER TABLE schema_migration ADD COLUMN IF NOT EXISTS checksum text`);
    await client.query(`SELECT pg_advisory_lock(727274)`);
    const names = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    const files = new Map(names.map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]));
    const recorded = new Map<string, string | null>((await client.query('SELECT name, checksum FROM schema_migration')).rows.map((r) => [r.name, r.checksum]));
    const { changed, adopt } = verifyChecksums(recorded, files);
    if (changed.length) {
      throw new MigrationChanged(`An applied migration was edited: ${changed.join(', ')}. Applied migrations are never edited; undo the edit and fix the mistake with a new migration (docs/plans/SPOT-PLAN.md (migrations)).`);
    }
    for (const name of adopt) await client.query('UPDATE schema_migration SET checksum = $2 WHERE name = $1 AND checksum IS NULL', [name, checksumOf(files.get(name)!)]);
    const done = new Set(recorded.keys());
    for (const file of names) {
      if (done.has(file)) continue;
      const text = files.get(file)!;
      // A file that starts with "-- no-transaction" runs its statements one at a time, outside a transaction (CREATE INDEX CONCURRENTLY needs that). The statements are
      // separated by a line "--;;". Write each so it can be run again (IF NOT EXISTS): a failure part-way leaves the migration unrecorded and it is retried.
      if (/^--\s*no-transaction\b/.test(text)) {
        const built = concurrentIndexNames(text);
        // A leftover INVALID index of the same name (an earlier failed build) would make "IF NOT EXISTS" skip the build and leave a useless index: clear it first.
        for (const name of built) await dropIfInvalid(client, name);
        try {
          for (const stmt of text.split(/^--;;\s*$/m)) if (stmt.trim()) await client.query(stmt);
          await client.query('INSERT INTO schema_migration (name, checksum) VALUES ($1, $2)', [file, checksumOf(text)]);
          applied.push(file);
        } catch (err) {
          // A failed CONCURRENTLY build leaves an INVALID index behind: find it, drop it, and say so. Statements after the failure never ran, so an index the migration meant to drop AFTER
          // the build is still there: nothing is left half-done.
          const dropped: string[] = [];
          for (const name of built) if (await dropIfInvalid(client, name)) dropped.push(name);
          throw new Error(`migration ${file} failed (it runs outside a transaction): ${(err as Error).message}. `
            + (dropped.length ? `The failed build left the INVALID index ${dropped.join(', ')}; it was dropped. ` : '')
            + 'The migration is not recorded and no later statement ran, so any index it was going to drop is still in place. Fix the cause and run it again.');
        }
        continue;
      }
      await client.query('BEGIN');
      try {
        const sql = text;
        await client.query(sql);
        await client.query('INSERT INTO schema_migration (name, checksum) VALUES ($1, $2)', [file, checksumOf(sql)]);
        await client.query('COMMIT');
        applied.push(file);
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`migration ${file} failed: ${(err as Error).message}`);
      }
    }
  } finally {
    await client.query(`SELECT pg_advisory_unlock(727274)`).catch(() => {});
    await client.end();
  }
  return applied;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const { loadEnv } = await import('./env.ts');
  loadEnv();
  const applied = await migrate();
  console.log(applied.length ? `applied: ${applied.join(', ')}` : 'up to date');
}
