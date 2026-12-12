import { verify } from '@node-rs/argon2';
import { rateLimit } from '@spot/db';
import { open, seal } from '@spot/kernel';
import { AuthError, checkPassword, EMAIL_RE, hashPassword, newToken, normaliseEmail, SIGN_IN_FAILED, sha256 } from '../auth.ts';
import { newTotpSecret, otpauthUri, verifyTotp } from '../totp.ts';
import { sourceKey } from '../known.ts';
import { subjectOf } from '../signin-throttle.ts';
import type { OperatorDb } from './db.ts';

/**
 * The operator's sign-in (decision 73). MARSA's owner only; the operator belongs to no company and has its own tables, its own session cookie and its own database role.
 * TWO-STEP SIGN-IN IS REQUIRED: the password alone never makes a session. After the password the operator gets a 5-minute challenge; a person with no second step yet sets it up
 * on that challenge (the first sign-in), and only a right code from the authenticator app makes a session. There are no recovery codes: a lost authenticator is reset on the server by the
 * owner (tools/scripts/operator-create.ts --reset). Sessions: 30 minutes idle, 8 hours at most. The counters (rate_hit) slow guessing down.
 */
export const OPERATOR_IDLE_MINUTES = 30;
export const OPERATOR_SESSION_HOURS = 8;
export const OPERATOR_CHALLENGE_MINUTES = 5;
export const OPERATOR_MAX_CODE_TRIES = 5;
const PASSWORD_TRIES_PER_15_MIN = 8, SOURCE_TRIES_PER_15_MIN = 30, CODE_TRIES_PER_HOUR = 30;
const TOO_MANY = 'Too many tries. Wait 15 minutes, then try again.';

export interface OperatorSession { operatorId: string; email: string; sessionId: string }
export interface OperatorSignedIn { sessionToken: string; expiresAt: Date; operatorId: string }
export type OperatorStep = { kind: 'mfa' | 'setup'; challenge: string; expiresAt: Date };
export interface Meta { ip?: string | null; now?: Date }

const ctx = (id: string) => `operator-mfa:${id}`;
let dummy: Promise<string> | null = null;

async function take(db: OperatorDb, key: string, max: number, windowMs: number, now: Date): Promise<void> {
  if ((await rateLimit.hit(db, key, windowMs, now)) > max) throw new AuthError('locked', TOO_MANY);
}

/** Step 1: email and password. Never a session. */
export async function operatorBeginSignIn(db: OperatorDb, emailIn: string, password: string, meta: Meta = {}): Promise<OperatorStep> {
  const now = meta.now ?? new Date();
  const email = normaliseEmail(emailIn);
  await take(db, `operator-signin:addr:${subjectOf(email)}`, PASSWORD_TRIES_PER_15_MIN, 15 * 60_000, now);
  await take(db, `operator-signin:src:${sourceKey(meta.ip ?? 'unknown')}`, SOURCE_TRIES_PER_15_MIN, 15 * 60_000, now);
  const a = (await db.query(`SELECT id, password_hash, status, EXISTS (SELECT 1 FROM operator_mfa m WHERE m.operator_id = operator_account.id AND m.confirmed_at IS NOT NULL) AS has_mfa FROM operator_account WHERE email = $1`, [email])).rows[0];
  if (!a) { dummy ??= hashPassword(newToken()); await verify(await dummy, password).catch(() => false); throw new AuthError('invalid', SIGN_IN_FAILED); }
  const ok = await verify(a.password_hash, password).catch(() => false);
  if (!ok || a.status !== 'active') throw new AuthError('invalid', SIGN_IN_FAILED);
  const token = newToken();
  const expiresAt = new Date(now.getTime() + OPERATOR_CHALLENGE_MINUTES * 60_000);
  await db.query(`INSERT INTO operator_challenge (token_hash, operator_id, expires_at) VALUES ($1, $2, $3)`, [sha256(token), a.id, expiresAt]);
  return { kind: a.has_mfa ? 'mfa' : 'setup', challenge: token, expiresAt };
}

async function openChallenge(db: OperatorDb, token: string, now: Date) {
  const c = (await db.query(`SELECT c.operator_id, a.email, a.status FROM operator_challenge c JOIN operator_account a ON a.id = c.operator_id WHERE c.token_hash = $1 AND c.used_at IS NULL AND c.expires_at > $2 AND c.attempts < $3`, [sha256(token), now, OPERATOR_MAX_CODE_TRIES])).rows[0];
  if (!c || c.status !== 'active') throw new AuthError('expired', 'That sign-in took too long. Enter your password again.');
  return { operatorId: c.operator_id as string, email: c.email as string };
}

/** First sign-in: a new authenticator secret for the operator whose password was right. Nothing is on until a code from the app is confirmed. */
export async function operatorStartSetup(db: OperatorDb, challenge: string, now = new Date()): Promise<{ secret: string; otpauth: string }> {
  const c = await openChallenge(db, challenge, now);
  if ((await db.query(`SELECT 1 FROM operator_mfa WHERE operator_id = $1 AND confirmed_at IS NOT NULL`, [c.operatorId])).rows[0]) throw new AuthError('exists', 'Two-step sign-in is already on.');
  const secret = newTotpSecret();
  await db.query(`INSERT INTO operator_mfa (operator_id, secret_ciphertext) VALUES ($1, $2) ON CONFLICT (operator_id) DO UPDATE SET secret_ciphertext = EXCLUDED.secret_ciphertext, confirmed_at = NULL, last_step = NULL`, [c.operatorId, seal('MFA', secret, process.env, ctx(c.operatorId))]);
  return { secret, otpauth: otpauthUri(secret, c.email, 'MARSA operator') };
}

async function checkCode(db: OperatorDb, operatorId: string, challenge: string, code: string, now: Date, confirming: boolean): Promise<void> {
  await take(db, `operator-code:${operatorId}`, CODE_TRIES_PER_HOUR, 3_600_000, now);
  await db.query(`UPDATE operator_challenge SET attempts = attempts + 1 WHERE token_hash = $1`, [sha256(challenge)]);
  const m = (await db.query(`SELECT secret_ciphertext, last_step, confirmed_at FROM operator_mfa WHERE operator_id = $1`, [operatorId])).rows[0];
  if (!m || (confirming ? m.confirmed_at : !m.confirmed_at)) throw new AuthError('invalid', 'Start again from the password.');
  const step = verifyTotp(open('MFA', m.secret_ciphertext, process.env, ctx(operatorId)).plaintext, code, now, m.last_step === null ? null : Number(m.last_step));
  if (step === null) throw new AuthError('invalid', 'That code is not right.');
  const used = await db.query(`UPDATE operator_challenge SET used_at = $2 WHERE token_hash = $1 AND used_at IS NULL RETURNING 1`, [sha256(challenge), now]);
  if (!used.rowCount) throw new AuthError('expired', 'That sign-in took too long. Enter your password again.');
  await db.query(`UPDATE operator_mfa SET last_step = $2, confirmed_at = coalesce(confirmed_at, $3) WHERE operator_id = $1`, [operatorId, step, now]);
}

async function startSession(db: OperatorDb, operatorId: string, email: string, now: Date): Promise<OperatorSignedIn> {
  const token = newToken();
  const expiresAt = new Date(now.getTime() + OPERATOR_SESSION_HOURS * 3_600_000);
  await db.query(`INSERT INTO operator_session (token_hash, operator_id, expires_at, last_seen_at) VALUES ($1, $2, $3, $4)`, [sha256(token), operatorId, expiresAt, now]);
  await db.query(`INSERT INTO operator_action (operator_id, operator_email, action) VALUES ($1, $2, 'operator.signed_in')`, [operatorId, email]);
  return { sessionToken: token, expiresAt, operatorId };
}

/** First sign-in, step 3: the operator types a code from the app: two-step is on and the session begins. */
export async function operatorConfirmSetup(db: OperatorDb, challenge: string, code: string, now = new Date()): Promise<OperatorSignedIn> {
  const c = await openChallenge(db, challenge, now);
  await checkCode(db, c.operatorId, challenge, code, now, true);
  return startSession(db, c.operatorId, c.email, now);
}

/** Every later sign-in, step 2: the code from the app. Five wrong codes end the challenge (the password is entered again). */
export async function operatorCompleteMfa(db: OperatorDb, challenge: string, code: string, now = new Date()): Promise<OperatorSignedIn> {
  const c = await openChallenge(db, challenge, now);
  await checkCode(db, c.operatorId, challenge, code, now, false);
  return startSession(db, c.operatorId, c.email, now);
}

/** A live operator session, or null. Idle ones expire. */
export async function operatorSession(db: OperatorDb, token: string, now = new Date()): Promise<OperatorSession | null> {
  const s = (await db.query(
    `UPDATE operator_session SET last_seen_at = $2 WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > $2 AND last_seen_at > $2::timestamptz - make_interval(mins => $3) RETURNING id, operator_id`,
    [sha256(token), now, OPERATOR_IDLE_MINUTES])).rows[0];
  if (!s) return null;
  const a = (await db.query(`SELECT email, status FROM operator_account WHERE id = $1`, [s.operator_id])).rows[0];
  if (!a || a.status !== 'active') return null;
  return { operatorId: s.operator_id, email: a.email, sessionId: s.id };
}

export async function operatorSignOut(db: OperatorDb, token: string): Promise<void> {
  await db.query(`UPDATE operator_session SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL`, [sha256(token)]);
}

/** For the command line on the server (tools/scripts/operator-create.ts). `reset` replaces the password, removes the second step (the next sign-in sets it up again) and ends every session. Never prints the password. */
export async function upsertOperator(db: OperatorDb, emailIn: string, password: string, o: { reset?: boolean } = {}): Promise<{ id: string; created: boolean }> {
  const email = normaliseEmail(emailIn);
  if (!EMAIL_RE.test(email)) throw new AuthError('invalid', 'That does not look like an email address.');
  checkPassword(password);
  const hash = await hashPassword(password);
  const had = (await db.query(`SELECT id FROM operator_account WHERE email = $1`, [email])).rows[0];
  if (had && !o.reset) throw new AuthError('exists', 'That operator exists already. Use --reset to set a new password and a new second step.');
  if (had) {
    await db.query(`UPDATE operator_account SET password_hash = $2, password_changed_at = now(), status = 'active' WHERE id = $1`, [had.id, hash]);
    await db.query(`DELETE FROM operator_mfa WHERE operator_id = $1`, [had.id]);
    await db.query(`UPDATE operator_session SET revoked_at = now() WHERE operator_id = $1 AND revoked_at IS NULL`, [had.id]);
    await db.query(`INSERT INTO operator_action (operator_id, operator_email, action) VALUES ($1, $2, 'operator.reset')`, [had.id, email]);
    return { id: had.id, created: false };
  }
  const id = (await db.query(`INSERT INTO operator_account (email, password_hash) VALUES ($1, $2) RETURNING id`, [email, hash])).rows[0].id as string;
  await db.query(`INSERT INTO operator_action (operator_id, operator_email, action) VALUES ($1, $2, 'operator.created')`, [id, email]);
  return { id, created: true };
}
