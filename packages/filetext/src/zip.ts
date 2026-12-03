import zlib from 'node:zlib';

/**
 * Minimal read-only zip reader over Node's zlib, with a zip-bomb guard: an archive whose central directory
 * declares over MAX_ENTRIES entries or over MAX_DECLARED_BYTES uncompressed is refused before anything is inflated.
 * Pure in-memory: no filesystem, no network.
 */
export const MAX_ENTRIES = 2000;
export const MAX_DECLARED_BYTES = 100 * 1024 * 1024;
const MAX_ENTRY_INFLATE = 24 * 1024 * 1024;

export class ZipRefused extends Error {}

export function unzipEntries(bytes: Uint8Array, want: (name: string) => boolean): Map<string, Buffer> {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65_536); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new ZipRefused('not a zip archive');
  const count = buf.readUInt16LE(end + 10);
  if (count > MAX_ENTRIES) throw new ZipRefused(`archive has too many entries (${count} > ${MAX_ENTRIES})`);
  const dir = buf.readUInt32LE(end + 16);
  // First pass over the central directory: declared sizes, before inflating anything.
  const entries: { name: string; method: number; csize: number; usize: number; local: number }[] = [];
  let declared = 0;
  let p = dir;
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new ZipRefused('corrupt zip directory');
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32), local = buf.readUInt32LE(p + 42);
    entries.push({ name: buf.subarray(p + 46, p + 46 + nameLen).toString('utf8'), method, csize, usize, local });
    declared += usize;
    if (declared > MAX_DECLARED_BYTES) throw new ZipRefused('archive declares more than 100 MB uncompressed');
    p += 46 + nameLen + extraLen + commentLen;
  }
  const out = new Map<string, Buffer>();
  let total = 0;
  for (const e of entries) {
    if (!want(e.name) || e.usize > MAX_ENTRY_INFLATE || e.local + 30 > buf.length) continue;
    total += e.usize;
    if (total > MAX_ENTRY_INFLATE * 2) break;
    const start = e.local + 30 + buf.readUInt16LE(e.local + 26) + buf.readUInt16LE(e.local + 28);
    const raw = buf.subarray(start, start + e.csize);
    try {
      const data = e.method === 0 ? raw : e.method === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: MAX_ENTRY_INFLATE }) : null;
      if (data) out.set(e.name, data);
    } catch { /* a damaged entry is skipped */ }
  }
  return out;
}
