// Loads one country's official tariff as a new edition (platform data, read by every company).
//   pnpm tariff:import -- --country QA --name "Qatar customs tariff 2027" --source "General Authority of Customs, tariff book 2027" --url https://example.org/tariff-2027.csv --from 2027-01-01 --file ./qa-2027.csv [--dry]
// The file is a CSV with a "code" column of 12-digit codes and, as available, description_en, description_ar, duty_percent, duty_specific_amount, duty_specific_currency,
// duty_specific_unit, duty_printed, prohibited, restricted. A row that is not 12 digits stops the import (nothing partial is stored). --dry only reads and reports.
import fs from 'node:fs';
import { createPool } from '@marsa/db';
import { loadEnv } from '@marsa/db/env';
import { importTariff, parseTariffCsv, TariffImportError } from '../src/index.ts';

loadEnv();
const arg = (n: string) => { const i = process.argv.indexOf(`--${n}`); return i >= 0 ? process.argv[i + 1] : undefined; };
const file = arg('file');
if (!file || !arg('country') || !arg('name') || !arg('source') || !arg('from')) { console.error('Needs --country, --name, --source, --from (the date it takes effect) and --file.'); process.exit(2); }
const text = fs.readFileSync(file, 'utf8');
const p = parseTariffCsv(text);
console.log(`${p.lines.length} usable line(s), ${p.problems.length} problem(s).`);
for (const x of p.problems.slice(0, 20)) console.log(`  ${x}`);
if (process.argv.includes('--dry') || p.problems.length) process.exit(p.problems.length ? 1 : 0);
const db = createPool();
const c = await db.connect();
try {
  await c.query('BEGIN');
  const r = await importTariff(c as never, 'operator:tariff-import', { country: arg('country')!, name: arg('name')!, source: arg('source')!, effectiveFrom: arg('from')!, text, sourceUrl: arg('url') ?? null, audit: false });
  await c.query('COMMIT');
  console.log(`Imported ${r.lines} lines as edition ${r.editionId}.`);
} catch (e) {
  await c.query('ROLLBACK').catch(() => undefined);
  console.error(e instanceof TariffImportError ? e.message : e);
  process.exitCode = 1;
} finally { c.release(); await db.end(); }
