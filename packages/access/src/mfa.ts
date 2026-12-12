import { randomBytes } from 'node:crypto';
import { rateLimit, withTenant, type Db } from '@spot/db';
import { activeKey, audit, open, seal } from '@spot/kernel';
import { AuthError, finishSignIn, newToken, passwordMatches, sha256, signOutEverywhere, type SignedIn } from './auth.ts';
import { sourceKey, standingOf } from './known.ts';
import { newTotpSecret, otpauthUri, verifyTotp } from './totp.ts';

export const MFA_CHALLENGE_MINUTES = 5;
export const MFA_MAX_ATTEMPTS = 5;
/** Wrong codes per ACCOUNT (not per challenge) before the second step is locked, and for how long. A correct password does not reset it: anyone who knows the password can ask for any number of challenges. */
/** Wrong own codes (turning two-step off, resetting someone) per SESSION per 15 minutes; and per account per hour across sessions. Counted for the signed-in flows only: they never touch sign-in. */
export const MFA_LOCK_AFTER = 5;
export const MFA_OWN_CODE_FAILS_PER_HOUR = 10;
export const MFA_LOCK_MINUTES = 15;
export const RECOVERY_CODE_COUNT = 10;

/**
 * Two-step sign-in secrets at rest go through the versioned key ring in @spot/kernel (keyring.ts). MFA_KEY: 32 random bytes,
 * base64; MFA_KEYS and MFA_KEY_ACTIVE add keys for a rotation. Optional while two-step sign-in is off (development, review): nothing
 * reads it. Without a key nobody can enrol and nobody who already enrolled can sign in, so it must be set (in the secret manager)
 * before the company requirement is turned on.
 */
export function mfaKey(env: NodeJS.ProcessEnv = process.env): Buffer {
  const k = activeKey('MFA', env);
  if (!k) throw new Error('MFA_KEY must be 32 random bytes, base64 (node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'base64\'))")');
  return k;
}

/** The secret is bound to the person's row: copied into another person's row it does not open. */
export function sealSecret(secret: string, userId: string, env: NodeJS.ProcessEnv = process.env): string {
  return seal('MFA', secret, env, `mfa:${userId}`);
}
export function openSecret(sealed: string, userId: string, env: NodeJS.ProcessEnv = process.env): string {
  return open('MFA', sealed, env, `mfa:${userId}`).plaintext;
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
export async function startMfaSetup(db: Db, tenantId: string, userId: string, email: string, password: string): Promise<{ secret: string; otpauth: string }> {
  // Starting or changing two-step sign-in asks for the password again: a stolen session alone cannot enrol an authenticator the thief controls.
  if (!(await passwordMatches(db, userId, password))) throw new AuthError('invalid', 'Your password is not right.');
  const secret = newTotpSecret();
  await withTenant(db, tenantId, async (tx) => {
    if ((await tx.query(`SELECT 1 FROM user_mfa WHERE user_id = $1 AND confirmed_at IS NOT NULL`, [userId])).rows[0]) throw new AuthError('exists', 'Two-step sign-in is already on.');
    await tx.query(
      `INSERT INTO user_mfa (user_id, tenant_id, secret_ciphertext) VALUES ($1, app_current_tenant(), $2)
       ON CONFLICT (user_id) DO UPDATE SET secret_ciphertext = EXCLUDED.secret_ciphertext, confirmed_at = NULL, last_step = NULL`, [userId, sealSecret(secret, userId)]);
  });
  return { secret, otpauth: otpauthUri(secret, email) };
}

/** Step 2: the person types a code from the app. Turns it on and returns the recovery codes, shown once. */
export async function confirmMfaSetup(db: Db, tenantId: string, userId: string, code: string, now = new Date()): Promise<string[]> {
  return withTenant(db, tenantId, async (tx) => {
    const m = (await tx.query(`SELECT secret_ciphertext, confirmed_at FROM user_mfa WHERE user_id = $1 FOR UPDATE`, [userId])).rows[0];
    if (!m || m.confirmed_at) throw new AuthError('invalid', 'Start the setup again.');
    const step = verifyTotp(openSecret(m.secret_ciphertext, userId), code, now);
    if (step === null) throw new AuthError('invalid', 'That code is not right. Check the time on your phone and try the next code.');
    await tx.query(`UPDATE user_mfa SET confirmed_at = $2, last_step = $3 WHERE user_id = $1`, [userId, now, step]);
    const codes = Array.from({ length: RECOVERY_CODE_COUNT }, recoveryCode);
    await tx.query(`DELETE FROM user_recovery_code WHERE user_id = $1`, [userId]);
    for (const c of codes) await tx.query(`INSERT INTO user_recovery_code (tenant_id, user_id, code_hash) VALUES (app_current_tenant(), $1, $2)`, [userId, sha256(normaliseRecovery(c))]);
    await audit(tx, { actor: `user:${userId}`, action: 'auth.mfa_enabled', entity: 'user', entityId: userId });
    return codes;
  });
}

/**
 * The person's own current code (or a recovery code), for a SIGNED-IN action (turning two-step off, resetting someone else's). Wrong codes are counted per SESSION (5 per 15 minutes) and, across sessions, 10 an hour
 * for the account: a stolen session can guess no more than that, and nothing here is ever read by sign-in, so it can never keep the real person out (docs/records/LOCKOUT-PROPOSAL.md: no account-wide lock).
 * Every try is taken before the code is looked at (atomic), and a right code gives its try back.
 */
async function requireOwnCode(db: Db, tenantId: string, userId: string, code: string, now: Date, sessionKey = 'none'): Promise<void> {
  const sKey = `mfa-own:s:${userId}:${sessionKey}`, uKey = `mfa-own:u:${userId}`;
  const s = await rateLimit.hit(db, sKey, 15 * 60_000, now);
  if (s > MFA_LOCK_AFTER) throw new AuthError('locked', `Too many wrong codes. Try again in ${MFA_LOCK_MINUTES} minutes.`);   // a refused session does not use up the account's hourly count
  const u = await rateLimit.hit(db, uKey, 3_600_000, now);
  if (u > MFA_OWN_CODE_FAILS_PER_HOUR) throw new AuthError('locked', `Too many wrong codes. Try again in ${MFA_LOCK_MINUTES} minutes.`);
  const ok = await withTenant(db, tenantId, (tx) => checkSecondStep(tx, userId, code, now));
  if (!ok) throw new AuthError('invalid', 'That code is not right.');
  const give = (key: string, ms: number) => db.query(`UPDATE rate_hit SET n = greatest(n - 1, 0) WHERE key = $1 AND window_start = $2`, [key, new Date(Math.floor(now.getTime() / ms) * ms)]);
  await give(sKey, 15 * 60_000); await give(uKey, 3_600_000);
}

export async function disableMfa(db: Db, tenantId: string, userId: string, code: string, now = new Date(), sessionKey?: string): Promise<void> {
  // Turning two-step off asks for a code: a code guessed here is a guess like any other, so it takes one from the session's own counter (never the account's sign-in).
  await requireOwnCode(db, tenantId, userId, code, now, sessionKey);
  await withTenant(db, tenantId, async (tx) => {
    await tx.query(`DELETE FROM user_recovery_code WHERE user_id = $1`, [userId]);
    await tx.query(`DELETE FROM user_mfa WHERE user_id = $1`, [userId]);
    await audit(tx, { actor: `user:${userId}`, action: 'auth.mfa_disabled', entity: 'user', entityId: userId });
  });
}

/**
 * Two-step sign-in is each person's own choice and is OFF until they switch it on (owner ruling, 13 Dec 2026, decision 76). It used to be required of the Admin and the Owner; it no longer
 * is, for anyone. The names stay so the callers and the production check keep compiling: `staffMfaEnforced` is false everywhere, so no role is forced to set it up and anyone may turn it off
 * again with a code. (The OPERATOR account of round 7.1 is a different account and always needs it.) A company may still switch on "require it for everyone" in Settings; that switch is off by default.
 */
export const STAFF_MFA_ROLES = ['owner', 'admin'] as const;
export function staffMfaEnforced(_env: NodeJS.ProcessEnv = process.env): boolean {
  return false;
}
export const needsStaffMfa = (role: string, env: NodeJS.ProcessEnv = process.env): boolean => (STAFF_MFA_ROLES as readonly string[]).includes(role) && staffMfaEnforced(env);

/**
 * Lost authenticator, second way: an Admin of the same company resets it, after giving their OWN password and, when they have two-step sign-in on, a current code from THEIR authenticator. Both are checked
 * under the usual limits. Their sessions end, the reset is in the company's audit log with who did it, and no mail is sent to the person: the audit entry and the forced sign-out are the trace.
 * The first way is the person's own recovery code at sign-in. A sole Owner who loses both has no way back inside the app.
 */
export async function resetMfaForUser(db: Db, tenantId: string, actor: { userId: string; role: string }, targetUserId: string, password: string, code: string, now = new Date(), sessionKey?: string): Promise<{ email: string; displayName: string; by: string }> {
  if (actor.role !== 'admin') throw new AuthError('forbidden', 'Only an Admin can reset someone else\'s two-step sign-in.');
  if (actor.userId === targetUserId) throw new AuthError('invalid', 'Use your own recovery code, or ask another Admin to reset yours.');
  const targetRole = (await withTenant(db, tenantId, (tx) => tx.query(`SELECT role FROM app_user WHERE id = $1`, [targetUserId]))).rows[0]?.role;
  if (!targetRole) throw new AuthError('not_found', 'Not found.');
  if (targetRole !== 'coordinator' && targetRole !== 'manager') throw new AuthError('invalid', 'An Admin can reset the two-step sign-in of a coordinator or a manager only.');
  // Two-step sign-in is each person's own choice (decision 76), so an Admin who has not switched it on gives their password alone; one who has also gives a current code. Both are counted by the usual limits.
  const adminHasMfa = await userHasMfa(db, tenantId, actor.userId);
  if (!(await passwordMatches(db, actor.userId, password, now))) throw new AuthError('invalid', 'Your password is not right.');
  if (adminHasMfa) await requireOwnCode(db, tenantId, actor.userId, code, now, sessionKey);
  return withTenant(db, tenantId, async (tx) => {
    const t = (await tx.query(`SELECT u.id, u.email, u.display_name, a.display_name AS by_name FROM app_user u, app_user a WHERE u.id = $1 AND a.id = $2`, [targetUserId, actor.userId])).rows[0];
    if (!t) throw new AuthError('not_found', 'Not found.');
    await tx.query(`DELETE FROM user_recovery_code WHERE user_id = $1`, [targetUserId]);
    await tx.query(`DELETE FROM user_mfa WHERE user_id = $1`, [targetUserId]);
    await signOutEverywhere(tx, targetUserId);
    await audit(tx, { actor: `user:${actor.userId}`, action: 'auth.mfa_reset_by_owner', entity: 'user', entityId: targetUserId, data: { by: actor.userId } });
    return { email: t.email as string, displayName: t.display_name as string, by: t.by_name as string };
  });
}

/** A TOTP code (once per 30 s step) or an unused recovery code. */
async function checkSecondStep(tx: Parameters<Parameters<typeof withTenant<boolean>>[2]>[0], userId: string, code: string, now: Date): Promise<boolean> {
  const m = (await tx.query(`SELECT secret_ciphertext, last_step FROM user_mfa WHERE user_id = $1 AND confirmed_at IS NOT NULL FOR UPDATE`, [userId])).rows[0];
  if (!m) return false;
  const step = verifyTotp(openSecret(m.secret_ciphertext, userId), code, now, m.last_step === null ? null : Number(m.last_step));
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

/** Wrong codes before the code step is closed to ONE source (or one known device) on an account, per 15 minutes. */
export const MFA_FAILS_PER_SOURCE = 5;
/** Wrong codes from all UNKNOWN sources together on an account, per hour. A known device or known source is never held by them. */
export const MFA_FAILS_UNKNOWN_PER_HOUR = 10;
const MFA_TOO_MANY = `Too many wrong codes. Try again in ${MFA_LOCK_MINUTES} minutes.`;

/**
 * Completes sign-in with the code (docs/records/LOCKOUT-PROPOSAL.md). Five wrong codes end the challenge (the password has to be entered again). Beyond that the code step is closed only to the guesser, never
 * to the person: 5 wrong codes per (account, source) per 15 minutes, and 10 per hour from unknown sources together; a known device has its own counter, and nobody else's wrong codes touch it. There is no
 * account-wide code lock, so a correct code from a source or device that is not used up always gets in.
 */
export async function completeMfaSignIn(db: Db, challengeToken: string, code: string, meta: { ip?: string | null; userAgent?: string | null; now?: Date; deviceToken?: string | null } = {}): Promise<SignedIn> {
  const now = meta.now ?? new Date();
  const ch = (await db.query(
    `UPDATE auth_mfa_challenge SET attempts = attempts + 1 WHERE token_hash = $1 AND used_at IS NULL AND expires_at > $2 AND attempts < $3 RETURNING user_id, tenant_id`,
    [sha256(challengeToken), now, MFA_MAX_ATTEMPTS])).rows[0];
  if (!ch) throw new AuthError('expired', 'That sign-in took too long. Enter your password again.');
  const source = sourceKey(meta.ip ?? 'unknown');
  const st = await standingOf(db, ch.tenant_id, ch.user_id, { deviceToken: meta.deviceToken, source, hasMfa: true, now });
  const ownKey = `mfa-fail:${st.deviceKey ? `dev:${st.deviceKey.slice(0, 32)}` : `src:${source}`}:${ch.user_id}`;
  const unknownKey = `mfa-fail:unk:${ch.user_id}`;
  const unknown = !st.deviceKey && !st.knownSource;
  // the counters are read BEFORE the code is looked at, so a burst of parallel guesses cannot all be checked
  const own = await rateLimit.hit(db, `${ownKey}:try`, 15 * 60_000, now);
  const unk = unknown ? await rateLimit.hit(db, `${unknownKey}:try`, 3_600_000, now) : 0;
  if (own > MFA_FAILS_PER_SOURCE || (unknown && unk > MFA_FAILS_UNKNOWN_PER_HOUR)) {
    await withTenant(db, ch.tenant_id, (tx) => audit(tx, { actor: `user:${ch.user_id}`, action: 'auth.mfa_failed', entity: 'user', entityId: ch.user_id, data: { ip: meta.ip ?? null, refused: true, known: !unknown } }));
    throw new AuthError('locked', MFA_TOO_MANY);
  }
  const ok = await withTenant(db, ch.tenant_id, (tx) => checkSecondStep(tx, ch.user_id, code, now));
  if (!ok) {
    await withTenant(db, ch.tenant_id, (tx) => audit(tx, { actor: `user:${ch.user_id}`, action: 'auth.mfa_failed', entity: 'user', entityId: ch.user_id, data: { ip: meta.ip ?? null, known: !unknown } }));
    throw new AuthError('invalid', 'That code is not right.');
  }
  // a right code gives back the try it took: only wrong codes count
  const give = (key: string, ms: number) => db.query(`UPDATE rate_hit SET n = greatest(n - 1, 0) WHERE key = $1 AND window_start = $2`, [key.slice(0, 300), new Date(Math.floor(now.getTime() / ms) * ms)]);
  await give(`${ownKey}:try`, 15 * 60_000);
  if (unknown) await give(`${unknownKey}:try`, 3_600_000);
  await db.query(`UPDATE auth_mfa_challenge SET used_at = $2 WHERE token_hash = $1`, [sha256(challengeToken), now]);
  return finishSignIn(db, ch.tenant_id, ch.user_id, meta, { mfa: true });
}

export async function setMfaRequired(db: Db, tenantId: string, required: boolean, actor: string): Promise<void> {
  if (required) mfaKey(); // refuses (with the reason) when MFA_KEY is not set
  await withTenant(db, tenantId, async (tx) => {
    await tx.query(`UPDATE company_setting SET mfa_required = $1, updated_at = now(), updated_by = $2`, [required, actor]);
    await audit(tx, { actor, action: 'settings.mfa_required', entity: 'settings', entityId: 'mfa_required', data: { required } });
  });
}
