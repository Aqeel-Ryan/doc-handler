// Loads the UN/LOCODE table into ref_unlocode as the schema owner (DATABASE_OWNER_URL).
//   pnpm unlocode:import                        the official release (tag 2025-1) from UNECE's open-source package
//   pnpm unlocode:import -- <file or folder>    a file you downloaded: the .zip, a folder holding "UNLOCODE CodeListPart*.csv", or one such .csv
//   pnpm unlocode:import -- --release 2026-1    another official release tag
//   pnpm unlocode:import -- --latest            UNECE's pre-release (updated continuously; may change before the official release)
// Safe to run again: a row that is already up to date is not written. Nothing is ever deleted. The table is marked complete only when all three parts
// were read and the file holds at least 100,000 places. A bad row is counted and listed (first 20), never fatal.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadEnv } from '../../packages/db/src/env.ts';
import { loadUnlocode, parseUnlocodeCsv, sha256Hex, type UnlocodeParse, type UnlocodeRow } from '../../packages/db/src/unlocode.ts';

export const OFFICIAL_TAG = '2025-1';
const releaseUrl = (tag: string) => `https://opensource.unicc.org/un/unece/uncefact/vocab-locode/-/jobs/artifacts/${encodeURIComponent(tag)}/download?job=package-release`;
export const LATEST_URL = 'https://unlocode.unece.org/downloads/unlocode-latest.zip';

export interface Source { dir: string; version: string; sha256: string; origin: string }

export interface Parts { rows: UnlocodeRow[]; files: string[]; skipped: UnlocodeParse['skipped']; problems: UnlocodeParse['problems']; problemCount: number; read: number }

/** Reads every "UNLOCODE CodeListPart*.csv" in a folder (or its release/csv subfolder), or one csv file. */
export function readParts(where: string): Parts {
  const files = fs.statSync(where).isFile() ? [where] : (() => {
    const dir = fs.existsSync(path.join(where, 'release', 'csv')) ? path.join(where, 'release', 'csv') : where;
    const parts = fs.readdirSync(dir).filter((f) => /CodeListPart\d\.csv$/i.test(f)).sort();
    if (!parts.length) throw new Error(`No "UNLOCODE CodeListPart*.csv" found in ${dir}.`);
    return parts.map((f) => path.join(dir, f));
  })();
  const out: Parts = { rows: [], files, skipped: { header: 0, removed: 0, badCode: 0, noName: 0, short: 0 }, problems: [], problemCount: 0, read: 0 };
  for (const f of files) {
    const p = parseUnlocodeCsv(fs.readFileSync(f, 'utf8'));
    out.rows.push(...p.rows); out.read += p.read; out.problemCount += p.problemCount;
    for (const k of Object.keys(out.skipped) as Array<keyof Parts['skipped']>) out.skipped[k] += p.skipped[k];
    for (const x of p.problems) if (out.problems.length < 100) out.problems.push({ ...x, reason: `${path.basename(f)} #${x.record}: ${x.reason}` });
  }
  return out;
}

/** The whole table is three parts; one csv or a folder with fewer is a partial load. */
export const isFullSet = (files: string[]) => [1, 2, 3].every((n) => files.some((f) => new RegExp(`CodeListPart${n}\\.csv$`, 'i').test(f)));

async function obtain(args: string[]): Promise<Source> {
  const positional = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1] === '--release'));
  const tag = args.includes('--release') ? args[args.indexOf('--release') + 1] : undefined;
  if (args.includes('--release') && !tag) throw new Error('--release needs a tag, e.g. --release 2025-1');
  const target = positional[0];
  if (target) {
    const abs = path.resolve(target);
    if (!fs.existsSync(abs)) throw new Error(`${abs} does not exist.`);
    if (fs.statSync(abs).isDirectory()) return { dir: abs, version: `file:${path.basename(abs)}`, sha256: sha256Hex(fs.readdirSync(abs).sort().join('\n')), origin: `file://${abs}` };
    if (!/\.zip$/i.test(abs)) return { dir: abs, version: `file:${path.basename(abs)}`, sha256: sha256Hex(fs.readFileSync(abs)), origin: `file://${abs}` };
    return unzip(fs.readFileSync(abs), `file:${path.basename(abs)}`, `file://${abs}`);
  }
  const latest = args.includes('--latest');
  const url = latest ? LATEST_URL : releaseUrl(tag ?? OFFICIAL_TAG);
  const r = await fetch(url, { headers: { 'user-agent': 'marsa-spot-reference-import' } });
  if (!r.ok) throw new Error(`The download answered ${r.status} for ${url}. Download the .zip from https://unlocode.unece.org/publications and run: pnpm unlocode:import -- <the zip>`);
  return unzip(Buffer.from(await r.arrayBuffer()), latest ? `pre-release ${new Date().toISOString().slice(0, 10)}` : (tag ?? OFFICIAL_TAG), url);
}

function unzip(zip: Buffer, version: string, origin: string): Source {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'unlocode-'));
  const zipPath = path.join(tmp, 'unlocode.zip');
  fs.writeFileSync(zipPath, zip);
  const out = path.join(tmp, 'x');
  fs.mkdirSync(out);
  execFileSync('unzip', ['-oq', zipPath, '-d', out]);   // the system unzip, into a new empty folder; nothing in it is run
  return { dir: out, version, sha256: sha256Hex(zip), origin };
}

if (process.argv[1] && import.meta.url === new URL(`file://${path.resolve(process.argv[1])}`).href) {
  loadEnv();
  const src = await obtain(process.argv.slice(2).filter((a) => a !== '--'));
  const parts = readParts(src.dir);
  const full = isFullSet(parts.files);
  console.log(`${src.version}: read ${parts.read} records from ${parts.files.length} file(s): ${parts.rows.length} usable, skipped ${JSON.stringify(parts.skipped)}.`);
  for (const p of parts.problems.slice(0, 20)) console.log(`  problem: ${p.reason}`);
  if (parts.problemCount > 20) console.log(`  ... ${parts.problemCount} problems in all (none stopped the import)`);
  if (!full) console.log('Not all three parts were given: this is a partial load and the table will NOT be marked complete.');
  const r = await loadUnlocode(parts.rows, { version: src.version, full, sha256: src.sha256 });
  console.log(`${r.places} places: ${r.added} added, ${r.changed} updated, ${r.unchanged} already up to date, ${r.kept} left alone (a person's own rows). ${r.total} rows in ref_unlocode. Complete: ${r.complete}.`);
  console.log(r.added + r.changed === 0 ? 'Nothing changed: this release was already loaded.' : `Source: ${src.origin}`);
}
