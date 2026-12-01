import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Sample and reference data that stays out of git (tariff database, real-document corpora, scans) lives in a private bucket in
 * me-central1. tools/data/manifest.json lists every file with its SHA-256 and size; `pnpm data:fetch` downloads what is missing or changed
 * and refuses a file whose hash does not match. These are the pure parts (hashing, planning), so they can be tested without a network.
 */
export interface ManifestEntry { path: string; sha256: string; bytes: number }
export interface Manifest { version: 1; files: ManifestEntry[] }

/** Where the data goes, relative to the repository root. Anything else in a manifest is refused. */
export const DATA_ROOTS = ['fixtures/corpora', 'fixtures/real-scans', 'fixtures/pdf', 'fixtures/scans', 'packages/module-requirements/data', 'tools/customs-lookup/source'] as const;

export function sha256File(file: string): string {
  const h = createHash('sha256');
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.allocUnsafe(1 << 20);
    for (let n = fs.readSync(fd, buf, 0, buf.length, null); n > 0; n = fs.readSync(fd, buf, 0, buf.length, null)) h.update(buf.subarray(0, n));
  } finally { fs.closeSync(fd); }
  return h.digest('hex');
}

/** A path that stays inside one of the data roots: no absolute path, no "..", nothing else. */
export function isSafeDataPath(p: string): boolean {
  if (!p || path.isAbsolute(p) || p.split('/').includes('..') || p.includes('\\') || p.includes('\0')) return false;
  const norm = path.posix.normalize(p);
  return norm === p && DATA_ROOTS.some((r) => p === r || p.startsWith(`${r}/`));
}

export type FetchAction = { path: string; action: 'download' | 'keep' | 'refresh'; entry: ManifestEntry };

/** What to do for each manifest file given the hash of what is on disk now (null: missing). */
export function planFetch(m: Manifest, localHash: (p: string) => string | null): FetchAction[] {
  return m.files.map((entry) => {
    if (!isSafeDataPath(entry.path)) throw new Error(`manifest path not allowed: ${entry.path}`);
    const have = localHash(entry.path);
    return { path: entry.path, entry, action: have === null ? 'download' : have === entry.sha256 ? 'keep' : 'refresh' };
  });
}

/** Lists every file under the data roots that exist locally, sorted, as manifest entries. */
export function scanLocal(repoRoot: string): ManifestEntry[] {
  const out: ManifestEntry[] = [];
  const walk = (rel: string) => {
    const abs = path.join(repoRoot, rel);
    if (!fs.existsSync(abs)) return;
    const st = fs.statSync(abs);
    if (st.isDirectory()) { for (const e of fs.readdirSync(abs).sort()) if (!e.startsWith('.')) walk(`${rel}/${e}`); return; }
    if (!isSafeDataPath(rel)) return;
    // fixtures/scans keeps its tracked expected.json in git; only the images are data
    if (rel.startsWith('fixtures/scans/') && !/\.(jpe?g|png|tiff?)$/i.test(rel)) return;
    out.push({ path: rel, sha256: sha256File(abs), bytes: st.size });
  };
  for (const r of DATA_ROOTS) walk(r);
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/** Merges fresh local entries into the manifest (a path present locally replaces its old entry; others are kept). */
export function mergeManifest(old: Manifest | null, local: ManifestEntry[]): Manifest {
  const byPath = new Map((old?.files ?? []).map((e) => [e.path, e]));
  for (const e of local) byPath.set(e.path, e);
  return { version: 1, files: [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path)) };
}
