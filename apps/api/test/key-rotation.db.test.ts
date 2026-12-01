import { createCipheriv, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { confirmMfaSetup, fromBase32, hotp, openSecret, sealSecret, startMfaSetup, totpStep } from '@marsa/access';
import { withTenant, type Db } from '@marsa/db';
import { ENCRYPTED_COLUMNS, keyIdOf, keyStatus, reencryptAll } from '@marsa/kernel';
import { decryptJson, encryptJson } from '@marsa/mail';
import { newTenant, newUser, setupDb } from './helpers.ts';

// Key rotation end to end (D-57): data written under the old key stays readable while a new key is added, the job moves it all to the
// new key, and the old key can then be dropped. Own company only: the job is limited to it with `tenant`.
const key = () => randomBytes(32).toString('base64');
const OLD = { MFA: key(), MAIL: key() }, NEW = { MFA: key(), MAIL: key() };
const KEYS = ['MFA_KEY', 'MFA_KEYS', 'MFA_KEY_ACTIVE', 'MAIL_TOKEN_KEY', 'MAIL_TOKEN_KEYS', 'MAIL_TOKEN_KEY_ACTIVE'];
const saved: Record<string, string | undefined> = {};
const setEnv = (e: Record<string, string>) => { for (const k of KEYS) delete process.env[k]; Object.assign(process.env, e); };

function legacyMfa(plain: string, k: string) {
  const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', Buffer.from(k, 'base64'), iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), ct].map((b) => b.toString('base64')).join('.');
}

let db: Db; let T: string; let userA: string; let userB: string; let mailboxId: string; let imapId: string; let secretA: string;
const col = (table: string, column: string, idColumn: string, id: string) => withTenant(db, T, async (tx) => (await tx.query(`SELECT ${column} AS v FROM ${table} WHERE ${idColumn} = $1`, [id])).rows[0].v as string);

beforeAll(async () => {
  for (const k of KEYS) saved[k] = process.env[k];
  db = await setupDb();
  T = await newTenant(db);
  userA = (await newUser(db, T, 'owner')).id;
  userB = (await newUser(db, T, 'manager')).id;
  setEnv({ MFA_KEY: OLD.MFA, MAIL_TOKEN_KEY: OLD.MAIL });
  // 1. a two-step secret written the current way, one written before key ids existed, a Google token and an IMAP password
  secretA = (await startMfaSetup(db, T, userA, 'a@test.local')).secret;
  await withTenant(db, T, async (tx) => {
    await tx.query(`INSERT INTO user_mfa (user_id, tenant_id, secret_ciphertext, confirmed_at) VALUES ($1, app_current_tenant(), $2, now())`, [userB, legacyMfa('LEGACYSECRETB', OLD.MFA)]);
    mailboxId = (await tx.query(`INSERT INTO mailbox (tenant_id, user_id, provider, address, token_ciphertext) VALUES (app_current_tenant(), $1, 'google', $2, $3) RETURNING id`,
      [userA, `rot.${Date.now()}@test.local`, encryptJson({ access_token: 'at-1', refresh_token: 'rt-1', expires_at: 1, scope: 's' })])).rows[0].id;
    imapId = (await tx.query(`INSERT INTO mailbox (tenant_id, user_id, provider, address, password_ciphertext) VALUES (app_current_tenant(), $1, 'imap', $2, $3) RETURNING id`,
      [userB, `rot-imap.${Date.now()}@test.local`, encryptJson({ password: 'imap-pass' })])).rows[0].id;
  });
});
afterAll(async () => { for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } await db.end(); });

describe('key rotation', () => {
  it('lists every encrypted column the schema has (a new one must be added to the job)', async () => {
    const cols = (await db.query(`SELECT table_name || '.' || column_name AS c FROM information_schema.columns WHERE table_schema = 'public' AND column_name LIKE '%ciphertext%'`)).rows.map((r) => r.c as string).sort();
    expect(cols).toEqual(ENCRYPTED_COLUMNS.map((c) => `${c.table}.${c.column}`).sort());
  });

  it('before the rotation everything is on the old key; a legacy record is reported as unversioned', async () => {
    const st = await keyStatus(db, { tenant: T });
    expect(st).toEqual(expect.arrayContaining([
      { table: 'user_mfa', column: 'secret_ciphertext', keyId: 'default', count: 1 },
      { table: 'user_mfa', column: 'secret_ciphertext', keyId: 'unversioned', count: 1 },
      { table: 'mailbox', column: 'token_ciphertext', keyId: 'default', count: 1 },
      { table: 'mailbox', column: 'password_ciphertext', keyId: 'default', count: 1 },
    ]));
  });

  it('a new key is added and made active: old values still open, new values use the new key', async () => {
    setEnv({ MFA_KEY: OLD.MFA, MFA_KEYS: `2027a=${NEW.MFA}`, MAIL_TOKEN_KEY: OLD.MAIL, MAIL_TOKEN_KEYS: `2027a=${NEW.MAIL}` });
    expect(openSecret(await col('user_mfa', 'secret_ciphertext', 'user_id', userA))).toBe(secretA);
    expect(openSecret(await col('user_mfa', 'secret_ciphertext', 'user_id', userB))).toBe('LEGACYSECRETB');
    expect(decryptJson<{ refresh_token: string }>(await col('mailbox', 'token_ciphertext', 'id', mailboxId)).refresh_token).toBe('rt-1');
    expect(keyIdOf(sealSecret('fresh'))).toBe('2027a');
    expect(keyIdOf(encryptJson({ x: 1 }))).toBe('2027a');
  });

  it('a dry run changes nothing; the job moves everything to the active key and writes an audit row without values', async () => {
    const before = await col('user_mfa', 'secret_ciphertext', 'user_id', userA);
    const dry = await reencryptAll(db, process.env, { dryRun: true, tenant: T });
    expect(dry).toMatchObject({ scanned: 4, rewritten: 4, failed: [] });
    expect(await col('user_mfa', 'secret_ciphertext', 'user_id', userA)).toBe(before);

    const r = await reencryptAll(db, process.env, { tenant: T });
    expect(r).toMatchObject({ scanned: 4, rewritten: 4, alreadyCurrent: 0, changedMeanwhile: 0, failed: [] });
    expect((await keyStatus(db, { tenant: T })).every((u) => u.keyId === '2027a')).toBe(true);
    const audit = await withTenant(db, T, async (tx) => (await tx.query(`SELECT data FROM audit_entry WHERE action = 'keys.reencrypt'`)).rows);
    expect(audit).toHaveLength(1);
    expect(audit[0].data).toEqual({ rewritten: 4, failed: 0 });
    // run again: nothing to do
    expect(await reencryptAll(db, process.env, { tenant: T })).toMatchObject({ scanned: 4, rewritten: 0, alreadyCurrent: 4 });
  });

  it('the old key is dropped: every value, including the one written before key ids, still opens, and two-step sign-in still verifies', async () => {
    setEnv({ MFA_KEYS: `2027a=${NEW.MFA}`, MAIL_TOKEN_KEYS: `2027a=${NEW.MAIL}` });
    expect(openSecret(await col('user_mfa', 'secret_ciphertext', 'user_id', userB))).toBe('LEGACYSECRETB');
    expect(decryptJson<{ password: string }>(await col('mailbox', 'password_ciphertext', 'id', imapId)).password).toBe('imap-pass');
    const now = new Date();
    const code = hotp(fromBase32(secretA), totpStep(now));
    await expect(confirmMfaSetup(db, T, userA, code, now)).resolves.toHaveLength(10);
  });

  it('a key dropped BEFORE the job ran is reported by table and id, the value is left untouched, nothing is lost silently', async () => {
    const t2 = await newTenant(db);
    const u = (await newUser(db, t2, 'owner')).id;
    setEnv({ MFA_KEY: OLD.MFA });
    const sealed = sealSecret('KEEPME');
    await withTenant(db, t2, (tx) => tx.query(`INSERT INTO user_mfa (user_id, tenant_id, secret_ciphertext) VALUES ($1, app_current_tenant(), $2)`, [u, sealed]));
    setEnv({ MFA_KEYS: `2027a=${NEW.MFA}`, MAIL_TOKEN_KEY: OLD.MAIL });
    const r = await reencryptAll(db, process.env, { tenant: t2 });
    expect(r.failed).toHaveLength(1);
    expect(r.failed[0]).toMatchObject({ table: 'user_mfa', column: 'secret_ciphertext', id: u });
    expect(JSON.stringify(r)).not.toContain('KEEPME');
    expect(await withTenant(db, t2, async (tx) => (await tx.query(`SELECT secret_ciphertext AS v FROM user_mfa`)).rows[0].v)).toBe(sealed);
    // and the original key brought back opens it again
    setEnv({ MFA_KEY: OLD.MFA, MFA_KEYS: `2027a=${NEW.MFA}`, MAIL_TOKEN_KEY: OLD.MAIL });
    expect(openSecret(sealed)).toBe('KEEPME');
  });

  it('refuses to run without an active key', async () => {
    setEnv({});
    await expect(reencryptAll(db, process.env, { tenant: T })).rejects.toThrow(/no MFA key is configured/);
  });
});
