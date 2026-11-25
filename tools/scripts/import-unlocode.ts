// Loads the full UN/LOCODE table from UNECE's public download into ref_unlocode (as the schema owner), and records what it did in ref_dataset and ref_dataset_load.
//   pnpm unlocode:import                      the latest official release (default: tag 2025-1, from UNECE's publications page)
//   pnpm unlocode:import --release 2026-1     another official release tag
//   pnpm unlocode:import --latest             the maintainers' pre-release (updated continuously; may change before the official release)
//   pnpm unlocode:import --file path.zip      a file you downloaded yourself (the .zip, or a folder holding the three "UNLOCODE CodeListPart*.csv")
// Safe to run again: a row already up to date is not written, so a second run changes nothing (and says so). The seed's curated names and every company's own port aliases stay on top:
// names already held come first and none is removed; the seed's time zones and its source are kept. New rows get source "unlocode" and no time zone (nothing guesses one).
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { applyUnlocode, parseUnlocodeCsv, type UnlocodeRow } from '@marsa/db';
import { loadEnv } from '../../packages/db/src/env.ts';

export const OFFICIAL_TAG = '2025-1';
const releaseUrl = (tag: string) => `https://opensource.unicc.org/un/unece/uncefact/vocab-locode/-/jobs/artifacts/${tag}/download?job=package-release`;
const LATEST_URL = 'https://unlocode.unece.org/downloads/unlocode-latest.zip';

const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

async function obtain(args: string[]): Promise<{ dir: string; version: string; url: string; sha256: string }> {
  const file = args.includes('--file') ? args[args.indexOf('--file') + 1] : null;
  const tag = args.includes('--release') ? args[args.indexOf('--release') + 1]! : OFFICIAL_TAG;
  const latest = args.includes('--latest');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'unlocode-'));
  if (file && fs.statSync(file).isDirectory()) return { dir: file, version: `file:${path.basename(file)}`, url: `file://${path.resolve(file)}`, sha256: sha256(Buffer.from(fs.readdirSync(file).sort().join('\n'))) };
  let zip: Buffer, url: string, version: string;
  if (file) { zip = fs.readFileSync(file); url = `file://${path.resolve(file)}`; version = `file:${path.basename(file)}`; }
  else {
    url = latest ? LATEST_URL : releaseUrl(tag);
    const r = await fetch(url, { headers: { 'user-agent': 'MARSA-reference-import' } });
    if (!r.ok) throw new Error(`UNECE answered ${r.status} for ${url}. Download the .zip from https://unlocode.unece.org/publications and run again with --file <the zip>.`);
    zip = Buffer.from(await r.arrayBuffer());
    version = latest ? `pre-release ${new Date().toISOString().slice(0, 10)}` : tag;
  }
  const zipPath = path.join(tmp, 'unlocode.zip');
  fs.writeFileSync(zipPath, zip);
  execFileSync('unzip', ['-oq', zipPath, '-d', tmp]);   // the system unzip: the archive is UNECE's, unpacked into a new empty folder
  return { dir: tmp, version, url, sha256: sha256(zip) };
}

export function readParts(dir: string): { rows: UnlocodeRow[]; skipped: number } {
  const csvDir = fs.existsSync(path.join(dir, 'release', 'csv')) ? path.join(dir, 'release', 'csv') : dir;
  const parts = fs.readdirSync(csvDir).filter((f) => /CodeListPart\d\.csv$/i.test(f)).sort();
  if (!parts.length) throw new Error(`No "UNLOCODE CodeListPart*.csv" found in ${csvDir}.`);
  const rows: UnlocodeRow[] = []; let skipped = 0;
  for (const f of parts) {
    const p = parseUnlocodeCsv(fs.readFileSync(path.join(csvDir, f), 'utf8'));
    rows.push(...p.rows); skipped += p.skipped.header + p.skipped.removed + p.skipped.badCode + p.skipped.noName;
  }
  return { rows, skipped };
}

if (process.argv[1] && new URL(import.meta.url).pathname === path.resolve(process.argv[1])) {
  loadEnv();
  const src = await obtain(process.argv.slice(2));
  const { rows, skipped } = readParts(src.dir);
  const c = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL });
  await c.connect();
  try {
    const r = await applyUnlocode(c, rows, skipped, { version: src.version, url: src.url, sha256: src.sha256 });
    console.log(`UN/LOCODE ${src.version}: ${r.read} rows read, ${r.added} added, ${r.changed} given more names, ${r.unchanged} already up to date, ${r.skipped} skipped (headers, removed entries, codes the table cannot hold). ${r.total} ports and places in the table.`);
    console.log(r.added + r.changed === 0 ? 'Nothing changed: this release was already loaded.' : `Recorded in ref_dataset (complete) and ref_dataset_load. Source: ${src.url}`);
  } finally { await c.end(); }
}
