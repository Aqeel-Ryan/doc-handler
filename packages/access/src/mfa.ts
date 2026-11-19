import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { withTenant, type Db } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { AuthError, createSession, newToken, sha256, type SignedIn } from './auth.ts';
import { newTotpSecret, otpauthUri, verifyTotp } from './totp.ts';

export const MFA_CHALLENGE_MINUTES = 5;
export const MFA_MAX_ATTEMPTS = 5;
export const RECOVERY_CODE_COUNT = 10;

/**
 * MFA_KEY: 32 random bytes, base64. Optional while two-step sign-in is off (development, review): nothing reads it. Without it nobody can
 * enrol and nobody who already enrolled can sign in, so it must be set (in the secret manager) before the company requirement is turned on.
 */
export function mfaKey(env: NodeJS.ProcessEnv = process.env): Buffer {
  const k = Buffer.from(env.MFA_KEY ?? '', 'base64');
  if (k.length !== 32) throw new Error('MFA_KEY must be 32 random bytes, base64 (node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'base64\'))")');
  return k;
}

export function sealSecret(secret: string, key = mfaKey()): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(secret, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), ct].map((b) => b.toString('base64')).join('.');
}
export function openSecret(sealed: string, key = mfaKey()): string {
  const [iv, tag, ct] = sealed.split('.').map((x) => Buffer.from(x, 'base64'));
  const d = createDecipheriv('aes-256-gcm', key, iv!);
  d.setAuthTag(tag!);
  return Buffer.concat([d.update(ct!), d.final()]).toString('utf8');
}

const recoveryCode = () => { const r = randomBytes(10).toString('hex'); return `${r.slice(0, 5)}-${r.slice(5, 10)}-${r.slice(10, 15)}-${r.slice(15)}`.slice(0, 23); };
const normaliseRecovery = (c: string) => c.trim().toLowerCase().replace(/\s/g, '');

export async function mfaStatus(db: Db, tenantId: string, userId: string): Promise<{ enabled: boolean; pending: boolean; recovery_left: number; required_by_company: boolean }> {
  return withTenant(db, tenantId, async (tx) => {
    const m = (await tx.query(`SELECT confirmed_at FROM user_mfa WHERE user_id = $1`, [userId])).rows[0];
    const left = Number((await tx.query(`SELECT count(*) AS n FROM user_recovery_code WHERE user_id = $1 AND used_at IS NULL`, [userId])).rows[0].n);
    const req = !!(await tx.query(`SELECT mfa_required AS v FROM company_setting`)).rows[0]?.v;
    return { enabled: !!m?.confirmed_at, pending: !!m && !m.confirmed_at, recovery_left: left, required_by_company: req };
  });
}

/** Step 1 of turning it on: a new secret and the link for an authenticator app. Nothing is enforced until the code is confirmed. */
export async function startMfaSetup(db: Db, tenantId: string, userId: string, email: string): Promise<{ secret: string; otpauth: string }> {
  const secret = newTotpSecret();
  await withTenant(db, tenantId, async (tx) => {
    if ((await tx.query(`SELECT 1 FROM user_mfa WHERE user_id = $1 AND confirmed_at IS NOT NULL`, [userId])).rows[0]) throw new AuthError('exists', 'Two-step sign-in is already on.');
    await tx.query(
      `INSERT INTO user_mfa (user_id, tenant_id, secret_ciphertext) VALUES ($1, app_current_tenant(), $2)
       ON CONFLICT (user_id) DO UPDATE SET secret_ciphertext = EXCLUDED.secret_ciphertext, confirmed_at = NULL, last_step = NULL`, [userId, sealSecret(secret)]);
  });
  return { secret, otpauth: otpauthUri(secret, email) };
}

/** Step 2: the person types a code from the app. Turns it on and returns the recovery codes, shown once. */
export async function confirmMfaSetup(db: Db, tenantId: string, userId: string, code: string, now = new Date()): Promise<string[]> {
  return withTenant(db, tenantId, async (tx) => {
    const m = (await tx.query(`SELECT secret_ciphertext, confirmed_at FROM user_mfa WHERE user_id = $1 FOR UPDATE`, [userId])).rows[0];
    if (!m || m.confirmed_at) throw new AuthError('invalid', 'Start the setup again.');
    const step = verifyTotp(openSecret(m.secret_ciphertext), code, now);
    if (step === null) throw new AuthError('invalid', 'That code is not right. Check the time on your phone and try the next code.');
    await tx.query(`UPDATE user_mfa SET confirmed_at = $2, last_step = $3 WHERE user_id = $1`, [userId, now, step]);
    const codes = Array.from({ length: RECOVERY_CODE_COUNT }, recoveryCode);
    await tx.query(`DELETE FROM user_recovery_code WHERE user_id = $1`, [userId]);
    for (const c of codes) await tx.query(`INSERT INTO user_recovery_code (tenant_id, user_id, code_hash) VALUES (app_current_tenant(), $1, $2)`, [userId, sha256(normaliseRecovery(c))]);
    await audit(tx, { actor: `user:${userId}`, action: 'auth.mfa_enabled', entity: 'user', entityId: userId });
    return codes;
  });
}

/** Turning it off needs the password (checked by the caller) and a current code or a recovery code. */
export async function disableMfa(db: Db, tenantId: string, userId: string, code: string, now = new Date()): Promise<void> {
  const ok = await withTenant(db, tenantId, (tx) => checkSecondStep(tx, userId, code, now));
  if (!ok) throw new AuthError('invalid', 'That code is not right.');
  await withTenant(db, tenantId, async (tx) => {
    await tx.query(`DELETE FROM user_recovery_code WHERE user_id = $1`, [userId]);
    await tx.query(`DELETE FROM user_mfa WHERE user_id = $1`, [userId]);
    await audit(tx, { actor: `user:${userId}`, action: 'auth.mfa_disabled', entity: 'user', entityId: userId });
  });
}

/** A TOTP code (once per 30 s step) or an unused recovery code. */
async function checkSecondStep(tx: Parameters<Parameters<typeof withTenant<boolean>>[2]>[0], userId: string, code: string, now: Date): Promise<boolean> {
  const m = (await tx.query(`SELECT secret_ciphertext, last_step FROM user_mfa WHERE user_id = $1 AND confirmed_at IS NOT NULL FOR UPDATE`, [userId])).rows[0];
  if (!m) return false;
  const step = verifyTotp(openSecret(m.secret_ciphertext), code, now, m.last_step === null ? null : Number(m.last_step));
  if (step !== null) { await tx.query(`UPDATE user_mfa SET last_step = $2 WHERE user_id = $1`, [userId, step]); return true; }
  const used = await tx.query(`UPDATE user_recovery_code SET used_at = $3 WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL`, [userId, sha256(normaliseRecovery(code)), now]);
  if (used.rowCount) { await audit(tx, { actor: `user:${userId}`, action: 'auth.mfa_recovery_code_used', entity: 'user', entityId: userId }); return true; }
  return false;
}

export async function userHasMfa(db: Db, tenantId: string, userId: string): Promise<boolean> {
  return withTenant(db, tenantId, async (tx) => !!(await tx.query(`SELECT 1 FROM user_mfa WHERE user_id = $1 AND confirmed_at IS NOT NULL`, [userId])).rows[0]);
}

/** After the password is right: remember it for five minutes and ask for the code. The token goes to the browser; only its hash is kept. */
export async function createMfaChallenge(db: Db, tenantId: string, userId: string, meta: { ip?: string | null; now?: Date } = {}): Promise<{ token: string; expiresAt: Date }> {
  const token = newToken();
  const expiresAt = new Date((meta.now ?? new Date()).getTime() + MFA_CHALLENGE_MINUTES * 60_000);
  await db.query(`INSERT INTO auth_mfa_challenge (token_hash, user_id, tenant_id, expires_at, ip) VALUES ($1, $2, $3, $4, $5)`, [sha256(token), userId, tenantId, expiresAt, meta.ip ?? null]);
  return { token, expiresAt };
}

/** Completes sign-in with the code. Five wrong codes end the challenge; the password has to be entered again. */
export async function completeMfaSignIn(db: Db, challengeToken: string, code: string, meta: { ip?: string | null; userAgent?: string | null; now?: Date } = {}): Promise<SignedIn> {
  const now = meta.now ?? new Date();
  const ch = (await db.query(
    `UPDATE auth_mfa_challenge SET attempts = attempts + 1 WHERE token_hash = $1 AND used_at IS NULL AND expires_at > $2 AND attempts < $3 RETURNING user_id, tenant_id`,
    [sha256(challengeToken), now, MFA_MAX_ATTEMPTS])).rows[0];
  if (!ch) throw new AuthError('expired', 'That sign-in took too long. Enter your password again.');
  const ok = await withTenant(db, ch.tenant_id, (tx) => checkSecondStep(tx, ch.user_id, code, now));
  if (!ok) {
    await withTenant(db, ch.tenant_id, (tx) => audit(tx, { actor: `user:${ch.user_id}`, action: 'auth.mfa_failed', entity: 'user', entityId: ch.user_id, data: { ip: meta.ip ?? null } }));
    throw new AuthError('invalid', 'That code is not right.');
  }
  await db.query(`UPDATE auth_mfa_challenge SET used_at = $2 WHERE token_hash = $1`, [sha256(challengeToken), now]);
  const s = await createSession(db, ch.user_id, ch.tenant_id, meta);
  await withTenant(db, ch.tenant_id, (tx) => audit(tx, { actor: `user:${ch.user_id}`, action: 'auth.signed_in', entity: 'user', entityId: ch.user_id, data: { ip: meta.ip ?? null, mfa: true } }));
  return s;
}

export async function setMfaRequired(db: Db, tenantId: string, required: boolean, actor: string): Promise<void> {
  if (required) mfaKey(); // refuses (with the reason) when MFA_KEY is not set
  await withTenant(db, tenantId, async (tx) => {
    await tx.query(`INSERT INTO company_setting (tenant_id, mfa_required) VALUES (app_current_tenant(), $1) ON CONFLICT (tenant_id) DO UPDATE SET mfa_required = EXCLUDED.mfa_required`, [required]);
    await audit(tx, { actor, action: 'settings.mfa_required', entity: 'settings', entityId: 'mfa_required', data: { required } });
  });
}
