// Prints the COMMENT ON statements for every table and column of the database that has NO description yet, from packages/db/dictionary/descriptions.json (decision 47).
// For a new migration: add the new columns to descriptions.json and export-classes.json, run this against a database that has your migration applied (`pnpm dictionary:sql`), paste the output at the end of your migration.
// packages/db/test/dictionary.db.test.ts fails while any column is missing from the two JSON files or has no comment.
import fs from 'node:fs';
import path from 'node:path';
import { createPool } from '@spot/db';
import { loadEnv } from '@spot/db/env';

loadEnv();
const dir = path.join(import.meta.dirname, '../../packages/db/dictionary');
const desc = JSON.parse(fs.readFileSync(path.join(dir, 'descriptions.json'), 'utf8')) as { tables: Record<string, string>; columns: Record<string, { d: string; f?: string[] }> };
const TAG: Record<string, string> = { personal: 'personal data', mail: 'mail text', model: 'model output', secret: 'secret', auth: 'security' };
const q = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** The full text of a column's comment: the description, the kind of time it holds, its code list and what it holds that needs care. */
export function commentFor(c: { table: string; column: string; type: string; list: string | null }, d: { d: string; f?: string[] }): string {
  let t = d.d.trim();
  if (!/[.!?]$/.test(t)) t += '.';
  if (c.type === 'timestamp with time zone' && !/\bUTC\b/.test(t)) t += ' A moment in time, stored in UTC.';
  if (c.type === 'date' && !/local date/i.test(t)) t += " A calendar date in the company's time zone (company_setting.timezone).";
  if (c.list && !t.includes(c.list)) t += ` Code list: ${c.list}.`;
  const tags = (d.f ?? []).map((x) => TAG[x] ?? x);
  if (tags.length) t += ` [${tags.join(', ')}]`;
  return t;
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const url = new URL(process.env.DATABASE_OWNER_URL!);
  if (process.argv[2]) url.pathname = `/${process.argv[2]}`;
  const c = createPool(url.toString());
  const cols = (await c.query(
    `SELECT c.relname AS t, a.attname AS col, format_type(a.atttypid, a.atttypmod) AS ty, col_description(c.oid, a.attnum) AS cm, obj_description(c.oid, 'pg_class') AS tcm,
            (SELECT r.relname FROM pg_constraint k JOIN pg_class r ON r.oid = k.confrelid WHERE k.conrelid = c.oid AND k.contype = 'f' AND array_length(k.conkey, 1) = 1 AND k.conkey[1] = a.attnum AND r.relname LIKE 'ref\\_%' LIMIT 1) AS list
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_attribute a ON a.attrelid = c.oid
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped ORDER BY c.relname, a.attnum`)).rows;
  await c.end();
  const seen = new Set<string>(); const out: string[] = []; const problems: string[] = [];
  for (const r of cols) {
    if (!seen.has(r.t)) { seen.add(r.t); if (!r.tcm) { if (desc.tables[r.t]) out.push(`COMMENT ON TABLE ${r.t} IS ${q(desc.tables[r.t]!)};`); else problems.push(`table ${r.t} has no description`); } }
    if (r.cm) continue;
    const d = desc.columns[`${r.t}.${r.col}`];
    if (!d) { problems.push(`${r.t}.${r.col} has no description in descriptions.json`); continue; }
    const type = r.ty.startsWith('timestamp with time zone') ? 'timestamp with time zone' : r.ty;
    out.push(`COMMENT ON COLUMN ${r.t}.${r.col} IS ${q(commentFor({ table: r.t, column: r.col, type, list: r.list }, d))};`);
  }
  if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
  console.log(out.join('\n'));
}
