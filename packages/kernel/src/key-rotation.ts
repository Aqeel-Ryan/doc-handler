import { randomBytes } from 'node:crypto';
import { withoutTenant, withTenant, type Db } from '@spot/db';
import { audit } from './audit.ts';
import { keyEnvNames, keyIdOf, loadKeyring, open, seal, type KeyPurpose } from './keyring.ts';
import { fileKeyIdOf, looksLikeWaRecord, openFile, openLegacyWaFile, sealFile, SealedObjectStore, tenantOfKey, type RawObjectStore } from './sealed-files.ts';

/**
 * KEY ROTATION FOR EVERY SEALED STORE (round 5.2, the owner's order: "Key rotation covers every sealed store, including learning secrets. Test a rotation."). docs/records/SEALING.md has the operator's steps.
 *
 * A key ring (keyring.ts) holds several keys at once: new records use the ACTIVE key, old ones open with the key they name. A rotation is:
 *   1. the operator adds a new key to <RING>_KEYS and makes it <RING>_KEY_ACTIVE (the old key stays loaded), and restarts the API and the worker: from then on new records use the new key;
 *   2. `pnpm keys:rotate -- run --purpose <RING>` seals every record of that ring again under the active key: every sealed column of the ring (SEALED_COLUMNS) and, for FILE, every stored object;
 *      it is idempotent (a record already under the active key is left alone) and resumable (each batch commits on its own; a re-run carries on where it stopped); each company gets an audit entry;
 *      the run is recorded in key_rotation and is COMPLETE only when no record of the ring names any other key;
 *   3. `pnpm keys:rotate -- retire --purpose <RING> --key <old id>` counts again, refuses while anything still uses the old key, and records it as retired; only then does the operator remove it from the
 *      environment. The old key is therefore kept until the re-seal has completed.
 *
 * Every sealed column of every ring is listed in SEALED_COLUMNS (tools/dev/sealed-store-structure.unit.test.ts checks the list against the code that seals and the migrations).
 */

export interface SealedColumn { purpose: Exclude<KeyPurpose, 'FILE'>; table: string; column: string; idColumn: string; bind: (id: string) => string }

const wa = (table: string, column: string, field: string): SealedColumn => ({ purpose: 'WA', table, column, idColumn: 'id', bind: (id) => `${table}.${field}:${id}` });
export const SEALED_COLUMNS: readonly SealedColumn[] = [
  { purpose: 'MFA', table: 'user_mfa', column: 'secret_ciphertext', idColumn: 'user_id', bind: (id) => `mfa:${id}` },                    // two-step sign-in secrets (packages/access/src/mfa.ts)
  { purpose: 'MAIL', table: 'mailbox', column: 'token_ciphertext', idColumn: 'id', bind: (id) => `mailbox.token:${id}` },              // Google and Microsoft tokens (packages/mail/src/google.ts tokenBind)
  { purpose: 'MAIL', table: 'mailbox', column: 'password_ciphertext', idColumn: 'id', bind: (id) => `mailbox.password:${id}` },        // IMAP passwords (packages/mail/src/imap-mailbox.ts passwordBind)
  { purpose: 'LEARN', table: 'learning_secret', column: 'sealed', idColumn: 'tenant_id', bind: (id) => `learning_secret:${id}` },      // the per-company learning secret (learning/key.ts)
  wa('whatsapp_connection', 'token_sealed', 'token'), wa('whatsapp_connection', 'app_secret_sealed', 'app_secret'), wa('whatsapp_connection', 'webhook_key_sealed', 'webhook_key'),
  wa('wa_party', 'number_sealed', 'number'), wa('wa_party', 'profile_name_sealed', 'profile_name'),
  wa('wa_message', 'body_sealed', 'body'),
  wa('whatsapp_identity', 'number_sealed', 'number'),
  wa('wa_staff_event', 'number_sealed', 'number'), wa('wa_staff_event', 'body_sealed', 'body'),
  wa('wa_staff_press', 'body_sealed', 'body'),
];
/** The object-key prefixes the product writes files under (documentation and the structural test; the file pass walks the WHOLE store, so a prefix missing here is still sealed). */
export const FILE_PREFIXES = ['partner-replies/', 'quotes/', 'handover/', 'footers/', 'company-documents/', 'whatsapp/'] as const;

const BATCH = 200;
/** Every company, or only the ones given (`tenants`: a test's own companies; the command always runs over every company). */
const tenants = (db: Db, only?: readonly string[]): Promise<string[]> => only ? Promise.resolve([...only]) : withoutTenant(db, async (tx) => (await tx.query(`SELECT tenant_id FROM company_directory ORDER BY tenant_id`)).rows.map((r) => r.tenant_id as string));
function activeOf(purpose: KeyPurpose, env: NodeJS.ProcessEnv): string {
  const a = loadKeyring(purpose, env).active;
  if (!a) throw new Error(`${keyEnvNames(purpose).single} (or ${keyEnvNames(purpose).many}) is not set: there is no active key to seal with`);
  return a;
}

/** How many records of a ring name each key. `unversioned` counts records from before key ids; `unbound` the ones not yet bound to their row; `unreadable` the ones no loaded key opens (with verify). */
export interface RingUsage { purpose: KeyPurpose; byKey: Record<string, number>; unbound: number; unreadable: number; plain: number; waLegacy: number; waLegacyUnreadable: number; noRow: number; outsideCompany: number }
const emptyUsage = (purpose: KeyPurpose): RingUsage => ({ purpose, byKey: {}, unbound: 0, unreadable: 0, plain: 0, waLegacy: 0, waLegacyUnreadable: 0, noRow: 0, outsideCompany: 0 });

/**
 * Does a product row still hold this object? A WhatsApp file is held by its wa_media row, a hand-over PDF by its message_file row (both name the object key); every other kind is held by its key alone.
 * An object no row holds is never sealed or rewritten by the job. A hand-over PDF with no row is deleted by the hand-over sweep (after its grace hour); a WhatsApp object with no wa_media row is NOT deleted by any purge (docs/records/SEALING.md): it keeps FILE from COMPLETE and the old WA key from retiring (fails safe) until it is removed by hand after a bucket mirror. A file being written right now gets its row next.
 */
async function rowHolds(db: Db, tenant: string, key: string): Promise<boolean> {
  const table = key.startsWith('whatsapp/') ? 'wa_media' : key.startsWith('handover/') ? 'message_file' : null;
  if (!table) return true;
  return withTenant(db, tenant, async (tx) => ((await tx.query(`SELECT 1 FROM ${table} WHERE object_key = $1 LIMIT 1`, [key])).rowCount ?? 0) > 0);
}

/** Counts the sealed columns of a ring, company by company. With `verify`, every record is also opened (with the keys loaded in `env`). */
export async function columnUsage(db: Db, purpose: KeyPurpose, o: { env?: NodeJS.ProcessEnv; verify?: boolean; tenants?: readonly string[] } = {}): Promise<RingUsage> {
  const env = o.env ?? process.env, out = emptyUsage(purpose);
  for (const t of await tenants(db, o.tenants)) {
    await withTenant(db, t, async (tx) => {
      for (const c of SEALED_COLUMNS.filter((x) => x.purpose === purpose)) {
        for (const r of (await tx.query(`SELECT ${c.idColumn}::text AS id, ${c.column} AS v FROM ${c.table} WHERE ${c.column} IS NOT NULL`)).rows as Array<{ id: string; v: string }>) {
          const k = keyIdOf(r.v) ?? 'unreadable';
          out.byKey[k] = (out.byKey[k] ?? 0) + 1;
          if (!r.v.startsWith('v3.')) out.unbound++;
          if (o.verify) { try { open(c.purpose, r.v, env, c.bind(r.id)); } catch { out.unreadable++; } }
        }
      }
    });
  }
  return out;
}

/**
 * Counts the stored files by state and key. With `verify`, every sealed file is also opened. A WhatsApp object sealed the round 4.3 way counts as waLegacy when a loaded WA key opens it, else as
 * waLegacyUnreadable (never as plain). With `db`, an object no product row holds is counted as noRow (and listed by the job, not sealed).
 */
export async function fileUsage(store: RawObjectStore | SealedObjectStore, o: { env?: NodeJS.ProcessEnv; verify?: boolean; prefix?: string; tenants?: readonly string[]; db?: Db } = {}): Promise<RingUsage> {
  const env = o.env ?? process.env, out = emptyUsage('FILE');
  const raw = store instanceof SealedObjectStore ? store.raw : store;
  if (!raw.list) throw new Error('this object store cannot list its objects');
  for (const { key } of await raw.list(o.prefix ?? '')) {
    const t = tenantOfKey(key);
    if (!t) { out.outsideCompany++; continue; }
    if (o.tenants && !o.tenants.includes(t)) continue;
    const b = await raw.get(key);
    const id = fileKeyIdOf(b);
    if (id) {
      out.byKey[id] = (out.byKey[id] ?? 0) + 1;
      if (o.verify) { try { openFile(key, b, env); } catch { out.unreadable++; } }
      continue;
    }
    if (o.db && !(await rowHolds(o.db, t, key))) { out.noRow++; continue; }
    if (looksLikeWaRecord(key, b)) { if (openLegacyWaFile(key, b, env)) out.waLegacy++; else out.waLegacyUnreadable++; }
    else out.plain++;
  }
  return out;
}

export interface ResealCounts { resealed: number; already: number; unreadable: number; changedMeanwhile: number; plainSealed: number; waMoved: number; olderVersionsRemoved: number; outsideCompany: string[]; noRow: string[] }
const zero = (): ResealCounts => ({ resealed: 0, already: 0, unreadable: 0, changedMeanwhile: 0, plainSealed: 0, waMoved: 0, olderVersionsRemoved: 0, outsideCompany: [], noRow: [] });

/**
 * Seals every record of a ring's columns again under the active key (and binds an unbound one to its row). Batches of 200, each its own transaction (resumable); a record changed by the product meanwhile
 * is left (it was just sealed with the active key anyway) and counted; a record no loaded key opens is left as it is and counted (the rotation is then not complete). One audit entry per company changed.
 */
export async function resealColumns(db: Db, purpose: Exclude<KeyPurpose, 'FILE'>, o: { env?: NodeJS.ProcessEnv; actor?: string; tenants?: readonly string[] } = {}): Promise<ResealCounts> {
  const env = o.env ?? process.env, active = activeOf(purpose, env), total = zero(), prefix = `v3.${active}.`;
  for (const t of await tenants(db, o.tenants)) {
    const mine = zero();
    for (const c of SEALED_COLUMNS.filter((x) => x.purpose === purpose)) {
      let after = '';
      for (;;) {
        const n = await withTenant(db, t, async (tx) => {
          const rows = (await tx.query(
            `SELECT ${c.idColumn}::text AS id, ${c.column} AS v FROM ${c.table} WHERE ${c.column} IS NOT NULL AND left(${c.column}, $1) <> $2 AND ${c.idColumn}::text > $3 ORDER BY ${c.idColumn}::text LIMIT ${BATCH}`,
            [prefix.length, prefix, after])).rows as Array<{ id: string; v: string }>;
          for (const r of rows) {
            after = r.id;
            let plain: string;
            try { plain = open(c.purpose, r.v, env, c.bind(r.id)).plaintext; } catch { mine.unreadable++; continue; }
            const u = await tx.query(`UPDATE ${c.table} SET ${c.column} = $2 WHERE ${c.idColumn}::text = $1 AND ${c.column} = $3`, [r.id, seal(c.purpose, plain, env, c.bind(r.id)), r.v]);
            if (u.rowCount === 1) mine.resealed++; else mine.changedMeanwhile++;
          }
          return rows.length;
        });
        if (n < BATCH) break;
      }
    }
    if (mine.resealed || mine.unreadable || mine.changedMeanwhile) {
      await withTenant(db, t, (tx) => audit(tx, { actor: o.actor ?? 'system:keys', action: 'keys.resealed', entity: 'key_ring', data: { purpose, to: active, resealed: mine.resealed, unreadable: mine.unreadable, changedMeanwhile: mine.changedMeanwhile } }));
    }
    total.resealed += mine.resealed; total.unreadable += mine.unreadable; total.changedMeanwhile += mine.changedMeanwhile;
  }
  return total;
}

/**
 * Seals every stored object under the active FILE key, in place: a plain object (from before round 5.2), a round 4.3 WhatsApp file (opened with the WA ring), and a file sealed with another FILE key.
 * IRREVERSIBLE PART: once the new copy has been read back and opened, the object's OLDER VERSIONS are deleted from the versioned bucket (they are the plain or old-key copies). docs/records/SEALING.md asks for
 * a bucket mirror first. Safety, object by object:
 *  - the latest copy is read with its version id; just before the write the version list must still start with it, and just after, our version must sit directly on it: otherwise the product wrote
 *    meanwhile, our copy is deleted again (the product's stays latest) and the object is counted changedMeanwhile, nothing older is removed;
 *  - older versions are removed with purgeOlderThan(key, checked version): only versions older than the copy that was opened or read back, only while it is still the newest; otherwise nothing is deleted and it is counted changedMeanwhile;
 *  - an object already under the active key is OPENED before its older versions are removed (a run that stopped between the write and the clean-up is finished; a latest copy that does not open is
 *    counted unreadable and nothing is deleted: an older version may be the only good copy);
 *  - a copy that does not open, a read-back that does not open or differs, a WhatsApp record the WA ring does not open: unreadable, nothing deleted, the run goes on;
 *  - an object no product row holds (a WhatsApp file whose wa_media row is gone, a hand-over PDF with no message_file row) is not touched and is listed (noRow);
 *  - an object whose key names no company is not touched and is listed (outsideCompany).
 * Idempotent and resumable. One audit entry per company changed. This is both the one-time sealing (`pnpm files:seal`) and the file pass of a FILE rotation.
 */
export async function resealFiles(db: Db, store: RawObjectStore | SealedObjectStore, o: { env?: NodeJS.ProcessEnv; actor?: string; prefix?: string; tenants?: readonly string[] } = {}): Promise<ResealCounts> {
  const env = o.env ?? process.env, active = activeOf('FILE', env), total = zero();
  const raw = store instanceof SealedObjectStore ? store.raw : store;
  if (!raw.list || !raw.getVersioned || !raw.versionIds || !raw.deleteVersion || !raw.purgeOlderThan) throw new Error('this object store cannot list objects or work with their versions, so its files cannot be sealed safely');
  const perTenant = new Map<string, ResealCounts>();
  const objects = (await raw.list(o.prefix ?? '')).map((x) => x.key).sort();
  for (const key of objects) {
    const tenant = tenantOfKey(key);
    if (!tenant) { total.outsideCompany.push(key); continue; }
    if (o.tenants && !o.tenants.includes(tenant)) continue;
    const mine = perTenant.get(tenant) ?? zero();
    perTenant.set(tenant, mine);
    const { bytes: b, versionId: v0 } = await raw.getVersioned(key);
    const id = fileKeyIdOf(b);
    if (id === active) {
      try { openFile(key, b, env); } catch { mine.unreadable++; continue; }   // the latest does not open: an older version may be the only good copy, so nothing is deleted
      // only the versions older than the copy just opened go, and only while it is still the newest; no version id, or something newer written since: nothing is deleted and it is flagged (the next run finishes)
      const n = v0 ? await raw.purgeOlderThan(key, v0) : null;
      if (n === null) mine.changedMeanwhile++; else { mine.already++; mine.olderVersionsRemoved += n; }
      continue;
    }
    let plain: Uint8Array, from: 'sealed' | 'wa' | 'plain';
    if (id) { try { plain = openFile(key, b, env).bytes; from = 'sealed'; } catch { mine.unreadable++; continue; } }
    else if (looksLikeWaRecord(key, b)) { const w = openLegacyWaFile(key, b, env); if (!w) { mine.unreadable++; continue; } plain = w.bytes; from = 'wa'; }   // never sealed as if it were plain
    else { plain = b; from = 'plain'; }
    if (!(await rowHolds(db, tenant, key))) { mine.noRow.push(key); continue; }
    if ((await raw.versionIds(key))[0] !== v0) { mine.changedMeanwhile++; continue; }
    const put = await raw.put(key, sealFile(key, plain, env), 'application/octet-stream');
    const ids = await raw.versionIds(key);
    if (!put.versionId) { mine.changedMeanwhile++; continue; }   // the store gave no version id: our copy cannot be told from another, so it is never deleted by id and nothing older is removed (flagged; the next run finishes)
    const ours = put.versionId;
    if (ids[0] !== ours || ids[1] !== v0) {   // the product wrote between our read and our write (or after it): our copy goes, the product's stays latest; nothing older is removed
      await raw.deleteVersion(key, ours);
      mine.changedMeanwhile++; continue;
    }
    let same = false;
    try { same = Buffer.from(openFile(key, await raw.get(key, ours), env).bytes).equals(Buffer.from(plain)); } catch { same = false; }
    if (!same) { mine.unreadable++; continue; }   // the read-back does not open or differs: nothing older is removed
    const gone = await raw.purgeOlderThan(key, ours);   // only what is older than the copy just read back; null: the product wrote since, nothing is deleted
    if (gone === null) { mine.changedMeanwhile++; continue; }
    mine.olderVersionsRemoved += gone;
    if (from === 'plain') mine.plainSealed++; else if (from === 'wa') mine.waMoved++; else mine.resealed++;
  }
  for (const [t, m] of perTenant) {
    if (m.resealed || m.plainSealed || m.waMoved || m.unreadable || m.olderVersionsRemoved || m.noRow.length || m.changedMeanwhile) {
      await withTenant(db, t, (tx) => audit(tx, { actor: o.actor ?? 'system:keys', action: 'keys.files_sealed', entity: 'key_ring', data: { purpose: 'FILE', to: active, resealed: m.resealed, plainSealed: m.plainSealed, waMoved: m.waMoved, unreadable: m.unreadable, changedMeanwhile: m.changedMeanwhile, noRow: m.noRow.length, olderVersionsRemoved: m.olderVersionsRemoved } }));
    }
    for (const k of ['resealed', 'already', 'unreadable', 'changedMeanwhile', 'plainSealed', 'waMoved', 'olderVersionsRemoved'] as const) total[k] += m[k];
    total.noRow.push(...m.noRow);
  }
  return total;
}

/**
 * How much of a ring still uses something other than its active key: other keys, records from before key ids, unbound records, unreadable ones, plain or WA-sealed files (opening or not), and objects
 * no row holds (they wait for the purge or the sweep: never counted as done).
 */
export function leftOver(u: RingUsage, active: string): { otherKeys: Record<string, number>; total: number } {
  const otherKeys = Object.fromEntries(Object.entries(u.byKey).filter(([k, n]) => k !== active && n > 0));
  const total = Object.values(otherKeys).reduce((a, b) => a + b, 0) + u.unbound + u.unreadable + u.plain + u.waLegacy + u.waLegacyUnreadable + u.noRow;
  return { otherKeys, total };
}

export interface RotationReport { purpose: KeyPurpose; active: string; counts: ResealCounts; usage: RingUsage; complete: boolean; unusedKeys: string[]; leftOver: ReturnType<typeof leftOver> }

/**
 * The usage of a ring. The WA ring ALSO counts the WhatsApp files still sealed with it in the bucket (kept before round 5.2, until `pnpm files:seal` moves them): a WA rotation is not complete, and the old
 * WA key is never retired, while any is left (opening or not), or those files would never open again.
 */
async function usageOf(db: Db, purpose: KeyPurpose, store: RawObjectStore | SealedObjectStore | null, env: NodeJS.ProcessEnv, only?: readonly string[]): Promise<RingUsage> {
  if (purpose === 'FILE') {
    if (!store) throw new Error('the FILE ring needs the object store');
    return fileUsage(store, { env, verify: true, tenants: only, db });
  }
  const u = await columnUsage(db, purpose, { env, verify: true, tenants: only });
  if (purpose === 'WA') {
    if (!store) throw new Error('the WA ring needs the object store too: WhatsApp files kept before round 5.2 are sealed with it');
    const f = await fileUsage(store, { env, tenants: only, prefix: 'whatsapp/' });
    u.waLegacy = f.waLegacy; u.waLegacyUnreadable = f.waLegacyUnreadable;
  }
  return u;
}
type RunOptions = { store?: RawObjectStore | SealedObjectStore | null; env?: NodeJS.ProcessEnv; actor?: string; tenants?: readonly string[] };

/**
 * One run of a rotation for a ring (also the one-time file sealing). Records the run in key_rotation (one row per ring and target key: a re-run carries on and counts the run), seals everything again,
 * counts what is left, and marks the run complete only when nothing of the ring uses another key. `db` must be the OWNER connection (DATABASE_OWNER_URL): the app role may not update every sealed column.
 */
export async function rotateRing(db: Db, purpose: KeyPurpose, o: RunOptions = {}): Promise<RotationReport> {
  const env = o.env ?? process.env, active = activeOf(purpose, env), actor = o.actor ?? 'system:keys';
  await withoutTenant(db, (tx) => tx.query(
    `INSERT INTO key_rotation (purpose, to_key, started_by) VALUES ($1, $2, $3)
     ON CONFLICT (purpose, to_key) DO UPDATE SET runs = key_rotation.runs + 1, status = CASE WHEN key_rotation.status = 'complete' THEN 'complete' ELSE 'running' END, last_run_at = now()`, [purpose, active, actor]));
  if ((purpose === 'FILE' || purpose === 'WA') && !o.store) throw new Error(`the ${purpose} ring needs the object store`);
  const counts = purpose === 'FILE' ? await resealFiles(db, o.store!, { env, actor, tenants: o.tenants }) : await resealColumns(db, purpose, { env, actor, tenants: o.tenants });
  const usage = await usageOf(db, purpose, o.store ?? null, env, o.tenants);
  const left = leftOver(usage, active);
  const complete = left.total === 0;
  const loaded = [...loadKeyring(purpose, env).keys.keys()];
  const unusedKeys = complete ? loaded.filter((k) => k !== active) : [];   // while anything is left (a record from before key ids, a WhatsApp file in the bucket) no old key is called unused
  await withoutTenant(db, (tx) => tx.query(
    `UPDATE key_rotation SET status = CASE WHEN $3 THEN 'complete' ELSE 'running' END, finished_at = CASE WHEN $3 THEN coalesce(finished_at, now()) ELSE NULL END, counts = $4, remaining = $5
      WHERE purpose = $1 AND to_key = $2`, [purpose, active, complete, JSON.stringify({ ...counts, outsideCompany: counts.outsideCompany.length, noRow: counts.noRow.length }), JSON.stringify(left)]));
  return { purpose, active, counts, usage, complete, unusedKeys, leftOver: left };
}

/**
 * Retires an old key of a ring: counted again from scratch (every record opened), refused when the key is the active one, when it is not loaded, or when anything still uses it, or anything of the ring
 * still opens only with a key other than the active one. Records the retirement (key_rotation.retired_keys, an audit entry in every company); the operator then removes the key from the environment.
 */
export async function retireKey(db: Db, purpose: KeyPurpose, keyId: string, o: RunOptions = {}): Promise<{ retired: boolean; why?: string; usage: RingUsage }> {
  const env = o.env ?? process.env, ring = loadKeyring(purpose, env), active = activeOf(purpose, env);
  const usage = await usageOf(db, purpose, o.store ?? null, env, o.tenants);
  if (keyId === active) return { retired: false, why: `"${keyId}" is the active key: make another key active first`, usage };
  if (!ring.keys.has(keyId)) return { retired: false, why: `"${keyId}" is not loaded: nothing to retire`, usage };
  // MAIL_TOKEN_KEY is also the root of the company pepper that keys the "Not for us" marks (packages/intake/src/inbox/marks.ts dismissPepper; docs/ops/OPERATIONS.md): that key stays in use as long as it is the pepper's
  if (purpose === 'MAIL' && env.MAIL_TOKEN_KEY && ring.keys.get(keyId)!.equals(Buffer.from(env.MAIL_TOKEN_KEY, 'base64'))) {
    return { retired: false, why: `"${keyId}" is MAIL_TOKEN_KEY, which also keys the "Not for us" marks: it stays loaded (it no longer seals anything)`, usage };
  }
  const left = leftOver(usage, active);
  if (usage.byKey[keyId]) return { retired: false, why: `${usage.byKey[keyId]} record(s) are still sealed with "${keyId}": run the rotation first`, usage };
  if (purpose === 'WA' && (usage.waLegacy || usage.waLegacyUnreadable)) return { retired: false, why: `${usage.waLegacy + usage.waLegacyUnreadable} WhatsApp file(s) in the bucket are still sealed with the WA ring (${usage.waLegacyUnreadable} of them do not open with the keys loaded): run pnpm files:seal until it is complete first`, usage };
  if (left.total) return { retired: false, why: `${left.total} record(s) of the ring are not yet under the active key (unversioned, unbound, unreadable or unsealed): run the rotation first`, usage };
  const changed = (await withoutTenant(db, (tx) => tx.query(
    `UPDATE key_rotation SET retired_keys = array_append(retired_keys, $3) WHERE purpose = $1 AND to_key = $2 AND status = 'complete' AND NOT ($3 = ANY(retired_keys))`, [purpose, active, keyId]))).rowCount;
  if (!changed) {
    const done = (await withoutTenant(db, (tx) => tx.query(`SELECT 1 FROM key_rotation WHERE purpose = $1 AND to_key = $2 AND $3 = ANY(retired_keys)`, [purpose, active, keyId]))).rowCount;
    if (!done) return { retired: false, why: `no complete rotation to "${active}" is recorded: run the rotation first`, usage };
    return { retired: true, usage };   // already retired: idempotent
  }
  for (const t of await tenants(db, o.tenants)) await withTenant(db, t, (tx) => audit(tx, { actor: o.actor ?? 'system:keys', action: 'keys.retired', entity: 'key_ring', data: { purpose, retired: keyId, active } }));
  return { retired: true, usage };
}

/** A new key entry for <RING>_KEYS: `id=<32 random bytes, base64>`. The caller writes it to the secret store; it is never logged. */
export function newKeyEntry(id: string): string {
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(id)) throw new Error('a key id is letters, digits, _ or -, up to 32');
  return `${id}=${randomBytes(32).toString('base64')}`;
}

