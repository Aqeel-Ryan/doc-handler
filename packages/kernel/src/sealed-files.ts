import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { keyEnvNames, loadKeyring, open as openRecord } from './keyring.ts';

/**
 * ONE SEALING FOR EVERY STORED FILE (round 5.2, the owner's order of 9 Dec 2026: "Every stored file (partner-reply files, quotation and hand-over PDFs, logos, WhatsApp media, uploads) is sealed in storage
 * the same way, with keys from the existing key ring"). docs/records/SEALING.md.
 *
 * A file is sealed on put and opened on get by SealedObjectStore, a wrapper round the raw object store (S3, or the in-memory one in tests). The composition roots (the API, the worker, the browser-test
 * door) wrap the raw store once, and a structural test (tools/dev/sealed-store-structure.unit.test.ts) fails when product code builds a raw store without the wrapper.
 *
 * The sealed object:  MAGIC (8 bytes) | format 1 (1 byte) | key id length (1 byte) | key id (ASCII) | iv (12) | tag (16) | ciphertext
 * AES-256-GCM with the FILE key ring (FILE_KEY / FILE_KEYS / FILE_KEY_ACTIVE, keyring.ts). The additional data is `marsa:FILE:<key id>:<tenant>:<object key>`: a sealed object copied to another key or
 * another company does not open. The tenant is the second part of the object key (every key the product writes is `<kind>/<company id>/...`); a key that names no company is refused.
 * The header names the key id, so a rotation (key-rotation.ts) finds what is sealed with which key and seals it again under the active one.
 *
 * Read side, for the move (nothing is lost on the day this ships):
 *  - an object without the header is from before this round. A WhatsApp file (`whatsapp/<company>/<row>`) was sealed with the WA ring (round 4.3, bound to `wa_message.media:<row>`): it is opened with
 *    that ring. Any other is a plain file: returned as is, UNLESS FILES_REQUIRE_SEALED=1 (set it once `pnpm files:seal` has run), when it is refused.
 *  - `pnpm files:seal` (key-rotation.ts resealFiles) seals every such object in place and removes its older versions; after it, nothing in the store is plain.
 */

export const FILE_MAGIC = Buffer.from([0x89, 0x4d, 0x53, 0x46, 0x0d, 0x0a, 0x1a, 0x0a]);   // "\x89MSF\r\n\x1a\n", like PNG's: never the start of a text file, and a transfer that mangles line ends breaks it
const FORMAT = 1;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID_RE = /^[A-Za-z0-9_-]{1,32}$/;
const WA_KEY_RE = /^whatsapp\/([0-9a-f-]{36})\/([0-9a-f-]{36})$/i;

export class FilesNotSealable extends Error { constructor(why: string) { super(why); this.name = 'FilesNotSealable'; } }
/** A stored file that does not open: sealed with a key this server does not have, changed, moved, or plain while FILES_REQUIRE_SEALED=1. Never "storage is down": the bytes are there and will not open. */
export class FileNotOpenable extends Error { constructor(why: string) { super(why); this.name = 'FileNotOpenable'; } }

/** The company an object key belongs to (its second part), or null when it names none. */
export function tenantOfKey(key: string): string | null {
  const p = key.split('/');
  return p.length >= 3 && UUID_RE.test(p[1]!) && p.every((x) => x.length > 0 && x !== '.' && x !== '..') ? p[1]!.toLowerCase() : null;
}
const aad = (keyId: string, tenant: string, key: string) => Buffer.from(`marsa:FILE:${keyId}:${tenant}:${key}`);

/** Seals a file's bytes for the object key with the ACTIVE FILE key. Throws FilesNotSealable when no FILE key is set or the key names no company. */
export function sealFile(key: string, bytes: Uint8Array, env: NodeJS.ProcessEnv = process.env): Uint8Array {
  const tenant = tenantOfKey(key);
  if (!tenant) throw new FilesNotSealable(`the object key names no company, so the file cannot be bound to one`);
  const ring = loadKeyring('FILE', env);
  if (!ring.active) throw new FilesNotSealable(`${keyEnvNames('FILE').single} is not set: stored files are sealed, so nothing can be kept`);
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', ring.keys.get(ring.active)!, iv, { authTagLength: 16 });
  c.setAAD(aad(ring.active, tenant, key));
  const ct = Buffer.concat([c.update(bytes), c.final()]);
  const id = Buffer.from(ring.active, 'ascii');
  return new Uint8Array(Buffer.concat([FILE_MAGIC, Buffer.from([FORMAT, id.length]), id, iv, c.getAuthTag(), ct]));
}

/** The key id a sealed file names, or null when the bytes are not a sealed file. */
export function fileKeyIdOf(bytes: Uint8Array): string | null {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (b.length < FILE_MAGIC.length + 2 || !b.subarray(0, FILE_MAGIC.length).equals(FILE_MAGIC) || b[FILE_MAGIC.length] !== FORMAT) return null;
  const n = b[FILE_MAGIC.length + 1]!;
  const id = b.subarray(FILE_MAGIC.length + 2, FILE_MAGIC.length + 2 + n).toString('ascii');
  return ID_RE.test(id) && b.length >= FILE_MAGIC.length + 2 + n + 28 ? id : null;
}

/** Opens a sealed file for the object key it was sealed for. Throws when the key is not loaded, or the object was moved, changed or sealed for another company. */
export function openFile(key: string, bytes: Uint8Array, env: NodeJS.ProcessEnv = process.env): { bytes: Uint8Array; keyId: string } {
  const keyId = fileKeyIdOf(bytes);
  if (!keyId) throw new Error('not a sealed file');
  const tenant = tenantOfKey(key);
  if (!tenant) throw new Error('the object key names no company');
  const key32 = loadKeyring('FILE', env).keys.get(keyId);
  if (!key32) throw new Error(`the file was sealed with key "${keyId}", which is not loaded (${keyEnvNames('FILE').many})`);
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const at = FILE_MAGIC.length + 2 + keyId.length;
  const d = createDecipheriv('aes-256-gcm', key32, b.subarray(at, at + 12), { authTagLength: 16 });
  d.setAAD(aad(keyId, tenant, key));
  d.setAuthTag(b.subarray(at + 12, at + 28));
  try { return { bytes: new Uint8Array(Buffer.concat([d.update(b.subarray(at + 28)), d.final()])), keyId }; }
  catch { throw new Error(`key "${keyId}" does not open this file (a wrong key value, another object key or company, or the object was changed)`); }
}

/** A WhatsApp file sealed the round 4.3 way (the WA ring, bound to its message row), or null when the object is not one. */
export function openLegacyWaFile(key: string, bytes: Uint8Array, env: NodeJS.ProcessEnv = process.env): { bytes: Uint8Array; keyId: string } | null {
  const m = WA_KEY_RE.exec(key);
  if (!m || bytes.length < 4 || bytes[0] !== 0x76 /* v */) return null;
  const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('utf8');
  if (!/^v[23]\.[A-Za-z0-9_-]{1,32}\./.test(text)) return null;
  try { const r = openRecord('WA', text, env, `wa_message.media:${m[2]}`); return { bytes: new Uint8Array(Buffer.from(r.plaintext, 'base64')), keyId: r.keyId }; } catch { return null; }
}

/** A WhatsApp object that LOOKS like a round 4.3 WA record (whether or not a loaded key opens it). */
export const looksLikeWaRecord = (key: string, bytes: Uint8Array): boolean => WA_KEY_RE.test(key) && /^v[123]\./.test(Buffer.from(bytes.subarray(0, 4)).toString('latin1'));

/** What an object in the store is: sealed (and with which key), a round 4.3 WhatsApp file (WA ring), or plain (from before round 5.2). */
export type StoredState = { state: 'sealed'; keyId: string } | { state: 'wa_legacy' } | { state: 'plain' };
export function storedStateOf(key: string, bytes: Uint8Array, env: NodeJS.ProcessEnv = process.env): StoredState {
  const keyId = fileKeyIdOf(bytes);
  if (keyId) return { state: 'sealed', keyId };
  if (looksLikeWaRecord(key, bytes) && openLegacyWaFile(key, bytes, env)) return { state: 'wa_legacy' };
  return { state: 'plain' };
}

/** The raw object store's shape (packages/storage ObjectStore; restated here because the kernel does not depend on the storage package). */
export interface RawObjectStore {
  ensureReady(): Promise<void>;
  put(key: string, bytes: Uint8Array, contentType: string): Promise<{ versionId: string | null }>;
  get(key: string, versionId?: string | null): Promise<Uint8Array>;
  purge(key: string): Promise<number>;
  list?(prefix: string): Promise<Array<{ key: string; modifiedAt: Date }>>;
  purgeOlderThan?(key: string, checkedVersionId: string): Promise<number | null>;
  getVersioned?(key: string): Promise<{ bytes: Uint8Array; versionId: string | null }>;
  versionIds?(key: string): Promise<string[]>;
  deleteVersion?(key: string, versionId: string): Promise<void>;
}

/**
 * The object store every product file goes through: seal on put, open on get, bound to the object key and its company. `raw` is the store underneath, used ONLY by the sealing and rotation job
 * (key-rotation.ts), which reads and writes sealed bytes as they are.
 */
export class SealedObjectStore implements RawObjectStore {
  readonly sealed = true as const;
  constructor(readonly raw: RawObjectStore, private readonly env: NodeJS.ProcessEnv = process.env) {}
  ensureReady(): Promise<void> { return this.raw.ensureReady(); }
  async put(key: string, bytes: Uint8Array, _contentType: string): Promise<{ versionId: string | null }> {
    // the stored object is ciphertext: its declared type says nothing about the file (the type a file is served with comes from its row or its bytes, never from the store)
    return this.raw.put(key, sealFile(key, bytes, this.env), 'application/octet-stream');
  }
  async get(key: string, versionId?: string | null): Promise<Uint8Array> {
    const b = await this.raw.get(key, versionId);
    if (fileKeyIdOf(b)) { try { return openFile(key, b, this.env).bytes; } catch (e) { throw new FileNotOpenable(e instanceof Error ? e.message : 'the file does not open'); } }
    const wa = openLegacyWaFile(key, b, this.env);
    if (wa) return wa.bytes;
    if (looksLikeWaRecord(key, b)) throw new FileNotOpenable('a WhatsApp file sealed with the WA ring that no loaded WA key opens');
    if (this.env.FILES_REQUIRE_SEALED === '1') throw new FileNotOpenable(`${key}: the stored file is not sealed (run pnpm files:seal)`);
    return b;   // a plain file from before round 5.2, until pnpm files:seal has run
  }
  purge(key: string): Promise<number> { return this.raw.purge(key); }
  get list(): ((prefix: string) => Promise<Array<{ key: string; modifiedAt: Date }>>) | undefined { const l = this.raw.list; return l ? (prefix: string) => l.call(this.raw, prefix) : undefined; }
}

/** Wraps a raw store once (a store that is already sealed is returned as it is). */
export function sealedObjectStore<T extends RawObjectStore>(raw: T | SealedObjectStore, env: NodeJS.ProcessEnv = process.env): SealedObjectStore {
  return raw instanceof SealedObjectStore ? raw : new SealedObjectStore(raw, env);
}

/** True when stored files can be sealed: a FILE key is set. The API and the worker keep no files without it. */
export function filesSealable(env: NodeJS.ProcessEnv = process.env): boolean {
  try { return !!loadKeyring('FILE', env).active; } catch { return false; }
}
