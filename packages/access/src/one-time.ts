import { withTenant, type Db } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { AuthError, checkPassword, hashPassword, newToken, normaliseEmail, sha256, signOutEverywhere } from './auth.ts';
import type { SystemMailer } from './system-mail.ts';

export const VERIFY_HOURS = 48;
export const RESET_MINUTES = 60;

type Purpose = 'verify_email' | 'password_reset';

async function issue(db: Db, purpose: Purpose, userId: string, tenantId: string, email: string, ttlMs: number, now: Date): Promise<string> {
  const token = newToken();
  // Older unused links of the same kind stop working.
  await db.query(`UPDATE auth_one_time SET used_at = $3 WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL`, [userId, purpose, now]);
  await db.query(`INSERT INTO auth_one_time (token_hash, purpose, user_id, tenant_id, email, expires_at) VALUES ($1, $2, $3, $4, $5, $6)`,
    [sha256(token), purpose, userId, tenantId, email, new Date(now.getTime() + ttlMs)]);
  return token;
}

/** Spends the link, once. Returns who it was for. */
async function spend(db: Db, purpose: Purpose, token: string, now: Date): Promise<{ user_id: string; tenant_id: string; email: string }> {
  const r = (await db.query(
    `UPDATE auth_one_time SET used_at = $3 WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > $3 RETURNING user_id, tenant_id, email`,
    [sha256(token), purpose, now])).rows[0];
  if (!r) throw new AuthError('expired', 'This link has expired or was already used. Ask for a new one.');
  return r;
}

/** Sends the confirm-your-email link to the address on the account. Safe to call again ("send it again"). */
export async function sendVerification(db: Db, mailer: SystemMailer, baseUrl: string, userId: string, tenantId: string, now = new Date()): Promise<void> {
  const u = await withTenant(db, tenantId, async (tx) => (await tx.query(`SELECT email, email_verified_at, display_name FROM app_user WHERE id = $1`, [userId])).rows[0]);
  if (!u || u.email_verified_at) return;
  const token = await issue(db, 'verify_email', userId, tenantId, u.email, VERIFY_HOURS * 3_600_000, now);
  await mailer.send({
    to: u.email, subject: 'Confirm your email for MARSA',
    text: `Hello ${u.display_name},\n\nConfirm that this is your email address:\n${baseUrl}/verify-email/${token}\n\nThe link works once and expires in ${VERIFY_HOURS} hours. If you did not ask for it, ignore this message.`,
  });
}

export async function verifyEmail(db: Db, token: string, now = new Date()): Promise<{ tenantId: string }> {
  const r = await spend(db, 'verify_email', token, now);
  await withTenant(db, r.tenant_id, async (tx) => {
    await tx.query(`UPDATE app_user SET email_verified_at = $2 WHERE id = $1 AND email = $3 AND email_verified_at IS NULL`, [r.user_id, now, r.email]);
    await audit(tx, { actor: `user:${r.user_id}`, action: 'auth.email_verified', entity: 'user', entityId: r.user_id });
  });
  return { tenantId: r.tenant_id };
}

/** Always looks the same to the caller: an unknown address gets no mail and no error. */
export async function requestPasswordReset(db: Db, mailer: SystemMailer, baseUrl: string, email: string, now = new Date()): Promise<void> {
  const c = (await db.query(`SELECT user_id, tenant_id, email FROM auth_credential WHERE email = $1`, [normaliseEmail(email)])).rows[0];
  if (!c) return;
  const active = await withTenant(db, c.tenant_id, async (tx) => (await tx.query(`SELECT status FROM app_user WHERE id = $1`, [c.user_id])).rows[0]?.status === 'active');
  if (!active) return;
  const token = await issue(db, 'password_reset', c.user_id, c.tenant_id, c.email, RESET_MINUTES * 60_000, now);
  await withTenant(db, c.tenant_id, (tx) => audit(tx, { actor: `user:${c.user_id}`, action: 'auth.password_reset_requested', entity: 'user', entityId: c.user_id }));
  await mailer.send({
    to: c.email, subject: 'Reset your MARSA password',
    text: `Someone asked to reset the password for this account.\n\nChoose a new password:\n${baseUrl}/reset-password/${token}\n\nThe link works once and expires in ${RESET_MINUTES} minutes. If it was not you, ignore this message: your password has not changed.`,
  });
}

/**
 * Sets the new password, ends every session, and (since the link reached the inbox) marks the address as confirmed. Two-step sign-in is NOT
 * bypassed: a person with it on still needs their code to sign in.
 */
export async function resetPassword(db: Db, token: string, password: string, now = new Date()): Promise<void> {
  checkPassword(password);
  const r = await spend(db, 'password_reset', token, now);
  await db.query(`UPDATE auth_credential SET password_hash = $2, password_changed_at = $3, failed_count = 0, locked_until = NULL WHERE user_id = $1`, [r.user_id, await hashPassword(password), now]);
  await signOutEverywhere(db, r.user_id);
  await withTenant(db, r.tenant_id, async (tx) => {
    await tx.query(`UPDATE app_user SET email_verified_at = COALESCE(email_verified_at, $2) WHERE id = $1`, [r.user_id, now]);
    await audit(tx, { actor: `user:${r.user_id}`, action: 'auth.password_reset', entity: 'user', entityId: r.user_id });
  });
}
