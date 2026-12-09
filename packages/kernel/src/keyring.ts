import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Encryption keys with ids (D-57). Every secret MARSA keeps encrypted (two-step sign-in secrets, mailbox tokens, IMAP passwords) is
 * written as  v2.<keyId>.<iv>.<tag>.<ciphertext>  (AES-256-GCM, base64 parts, the purpose and key id bound in as additional data), so a
 * record names the key that sealed it. Several keys can be loaded at once: new records use the ACTIVE key, old ones are read with the key
 * they name. `pnpm keys:rotate` (round 5.2, packages/kernel/src/key-rotation.ts, docs/records/SEALING.md) moves every record of a ring to the active key and says when the old key is unused.
 *
 * Environment, per purpose (MFA: two-step sign-in secrets; MAIL: mailbox tokens and passwords; LEARN: the per-company learning secret; WA: WhatsApp text, numbers and line secrets;
 * FILE: every stored file, round 5.2):
 *   MFA_KEY / MAIL_TOKEN_KEY / LEARNING_KEY / WA_TOKEN_KEY / FILE_KEY  the original single key (32 bytes, base64). Loaded under the id "default".
 *   MFA_KEYS / MAIL_TOKEN_KEYS         more keys: "id=base64,id=base64" (ids: letters, digits, _ and -, up to 32).
 *   MFA_KEY_ACTIVE / MAIL_TOKEN_KEY_ACTIVE   the id that seals new records. Default: the first id in the list, else "default".
 *
 * Records written before key ids existed (MFA: "iv.tag.ct"; mail: "v1.iv.tag.ct") carry no id; they are read by trying each loaded key
 * (a wrong key fails the GCM tag check) and are rewritten with an id by the re-encrypt job. Nothing here logs a key or a value.
 */

export type KeyPurpose = 'MFA' | 'MAIL' | 'LEARN' | 'WA' | 'FILE';
/** Every key ring (round 5.2: the rotation job walks them all). */
export const KEY_PURPOSES: readonly KeyPurpose[] = ['MFA', 'MAIL', 'LEARN', 'WA', 'FILE'];

const ENV: Record<KeyPurpose, { single: string; many: string; active: string }> = {
  MFA: { single: 'MFA_KEY', many: 'MFA_KEYS', active: 'MFA_KEY_ACTIVE' },
  MAIL: { single: 'MAIL_TOKEN_KEY', many: 'MAIL_TOKEN_KEYS', active: 'MAIL_TOKEN_KEY_ACTIVE' },
  LEARN: { single: 'LEARNING_KEY', many: 'LEARNING_KEYS', active: 'LEARNING_KEY_ACTIVE' },   // seals the per-company secret that keys the learned entries; with no key, nothing is learned or suggested
  WA: { single: 'WA_TOKEN_KEY', many: 'WA_TOKEN_KEYS', active: 'WA_TOKEN_KEY_ACTIVE' },   // round 4.3: seals WhatsApp message text, customer numbers and profile names, and a line's token and app secret (decision 33)
  FILE: { single: 'FILE_KEY', many: 'FILE_KEYS', active: 'FILE_KEY_ACTIVE' },   // round 5.2: seals EVERY stored file (partner-reply files, quotation and hand-over PDFs, logos, the protection document, WhatsApp media): sealed-files.ts
};
/** The environment variables of a ring (for messages and the operator's notes; never a value). */
export const keyEnvNames = (purpose: KeyPurpose): { single: string; many: string; active: string } => ({ ...ENV[purpose] });
export const DEFAULT_KEY_ID = 'default';
export const UNVERSIONED = 'unversioned';
const ID_RE = /^[A-Za-z0-9_-]{1,32}$/;

export interface Keyring { purpose: KeyPurpose; keys: Map<string, Buffer>; active: string | null }

function parseKey(name: string, b64: string): Buffer {
  const k = Buffer.from(b64, 'base64');
  if (k.length !== 32) throw new Error(`${name}: every key must be 32 random bytes, base64`);
  return k;
}

/** Reads the keys of one purpose from the environment. A malformed entry throws, naming the variable but never the value. */
export function loadKeyring(purpose: KeyPurpose, env: NodeJS.ProcessEnv = process.env): Keyring {
  const names = ENV[purpose];
  const keys = new Map<string, Buffer>();
  const order: string[] = [];
  for (const part of (env[names.many] ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
    const eq = part.indexOf('=');
    const id = eq > 0 ? part.slice(0, eq).trim() : '';
    if (!ID_RE.test(id)) throw new Error(`${names.many}: each entry must look like id=base64 (id: letters, digits, _ or -, up to 32)`);
    if (keys.has(id)) throw new Error(`${names.many}: the id "${id}" is listed twice`);
    keys.set(id, parseKey(names.many, part.slice(eq + 1).trim()));
    order.push(id);
  }
  const single = env[names.single];
  if (single) {
    const k = parseKey(names.single, single);
    if (keys.has(DEFAULT_KEY_ID)) { if (!keys.get(DEFAULT_KEY_ID)!.equals(k)) throw new Error(`${names.many} gives the id "default" a different key from ${names.single}`); }
    else { keys.set(DEFAULT_KEY_ID, k); order.push(DEFAULT_KEY_ID); }
  }
  const wanted = env[names.active]?.trim();
  if (wanted && !keys.has(wanted)) throw new Error(`${names.active} names "${wanted}", which is not among the loaded keys`);
  return { purpose, keys, active: wanted || order[0] || null };
}

/**
 * The associated data of a record. A BOUND record (v3) also names the row it belongs to (MARSA-SEC-039): copied into another row or another company it no longer opens, because the
 * row address is part of what the authentication tag covers. An unbound record (v1, v2) is only from before this; it still opens, and the re-encrypt job turns it into a bound one.
 */
const aad = (purpose: KeyPurpose, id: string, bind?: string) => Buffer.from(`marsa:${purpose}:${id}${bind === undefined ? '' : `:${bind}`}`);

/** Seals text with the active key. With `bind` (the address of the row it will live in) the record is bound to that row. Throws when no key is configured. */
export function seal(purpose: KeyPurpose, plaintext: string, env: NodeJS.ProcessEnv = process.env, bind?: string): string {
  const ring = loadKeyring(purpose, env);
  if (!ring.active) throw new Error(`${ENV[purpose].single} is not set`);
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', ring.keys.get(ring.active)!, iv, { authTagLength: 16 });
  c.setAAD(aad(purpose, ring.active, bind));
  const ct = Buffer.concat([c.update(plaintext, 'utf8'), c.final()]);
  return [bind === undefined ? 'v2' : 'v3', ring.active, iv.toString('base64'), c.getAuthTag().toString('base64'), ct.toString('base64')].join('.');
}

/** The key id a record names, or UNVERSIONED for a record from before ids; null when it is not a record at all. */
export function keyIdOf(sealed: string): string | null {
  const p = sealed.split('.');
  if ((p[0] === 'v2' || p[0] === 'v3') && p.length === 5 && ID_RE.test(p[1]!)) return p[1]!;
  if ((p[0] === 'v1' && p.length === 4) || (p.length === 3 && p[0] !== 'v2')) return UNVERSIONED;
  return null;
}

function openWith(key: Buffer, iv: string, tag: string, ct: string, extra?: Buffer): string {
  // The tag must be the full 16 bytes (MARSA-SEC-044): without this Node accepts a 4-byte tag, which is about 2^32 guesses to forge instead of 2^128.
  const t = Buffer.from(tag, 'base64');
  if (t.length !== 16) throw new Error('bad authentication tag length');
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'), { authTagLength: 16 });
  if (extra) d.setAAD(extra);
  d.setAuthTag(t);
  return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8');
}

/**
 * Opens a record. `keyId` is what the record names (UNVERSIONED for an old one), `usedKey` the key that opened it, `bound` whether it was bound to its row. A bound record needs the
 * same `bind` it was sealed with. With SEALED_REQUIRE_BOUND=1 (once the re-encrypt job has bound everything) an unbound record is refused when a `bind` is given.
 */
export function open(purpose: KeyPurpose, sealed: string, env: NodeJS.ProcessEnv = process.env, bind?: string): { plaintext: string; keyId: string; usedKey: string; bound: boolean } {
  const ring = loadKeyring(purpose, env);
  if (!ring.keys.size) throw new Error(`${ENV[purpose].single} is not set`);
  const p = sealed.split('.');
  const kind = keyIdOf(sealed);
  if (kind === null) throw new Error('unreadable encrypted record');
  if (p[0] === 'v3') {
    if (bind === undefined) throw new Error('this record is bound to its row: the row address is needed to open it');
    const key = ring.keys.get(p[1]!);
    if (!key) throw new Error(`the record was sealed with key "${p[1]}", which is not loaded (${ENV[purpose].many})`);
    try { return { plaintext: openWith(key, p[2]!, p[3]!, p[4]!, aad(purpose, p[1]!, bind)), keyId: p[1]!, usedKey: p[1]!, bound: true }; }
    catch { throw new Error(`key "${p[1]}" does not open this record (wrong key value, a different row, or the record was changed)`); }
  }
  if (bind !== undefined && env.SEALED_REQUIRE_BOUND === '1') throw new Error('this record is not bound to its row; run the re-encrypt job');
  if (p[0] === 'v2') {
    const key = ring.keys.get(p[1]!);
    if (!key) throw new Error(`the record was sealed with key "${p[1]}", which is not loaded (${ENV[purpose].many})`);
    try { return { plaintext: openWith(key, p[2]!, p[3]!, p[4]!, aad(purpose, p[1]!)), keyId: p[1]!, usedKey: p[1]!, bound: false }; }
    catch { throw new Error(`key "${p[1]}" does not open this record (wrong key value, or the record was changed)`); }
  }
  const [iv, tag, ct] = p[0] === 'v1' ? [p[1]!, p[2]!, p[3]!] : [p[0]!, p[1]!, p[2]!];
  const tryOrder = [...ring.keys].sort((a, b) => Number(b[0] === DEFAULT_KEY_ID) - Number(a[0] === DEFAULT_KEY_ID));
  for (const [id, key] of tryOrder) {
    try { return { plaintext: openWith(key, iv, tag, ct), keyId: UNVERSIONED, usedKey: id, bound: false }; } catch { /* try the next key */ }
  }
  throw new Error('no loaded key opens this record');
}

/** True when the record is not yet sealed by the active key (older format, or another key). */
export function needsReencrypt(purpose: KeyPurpose, sealed: string, env: NodeJS.ProcessEnv = process.env, bound = false): boolean {
  const ring = loadKeyring(purpose, env);
  return keyIdOf(sealed) !== ring.active || (bound && !sealed.startsWith('v3.'));
}

/** The active key (for signing OAuth state), or null when none is configured. */
export function activeKey(purpose: KeyPurpose, env: NodeJS.ProcessEnv = process.env): Buffer | null {
  const ring = loadKeyring(purpose, env);
  return ring.active ? ring.keys.get(ring.active)! : null;
}

/** Every loaded key, active first (a signature made before a rotation is still checked with the key that made it). */
export function allKeys(purpose: KeyPurpose, env: NodeJS.ProcessEnv = process.env): Buffer[] {
  const ring = loadKeyring(purpose, env);
  return [...ring.keys].sort((a, b) => Number(b[0] === ring.active) - Number(a[0] === ring.active)).map(([, k]) => k);
}
