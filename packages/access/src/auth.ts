import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { createMfaChallenge, needsStaffMfa } from './mfa.ts';
import { ALERT_AFTER, ATTACK_MINUTES, clearSignIn, noteFailure, subjectOf, takeSignIn, throttleText, Throttled } from './signin-throttle.ts';
import { forgetKnown, recordFullSignIn, sourceKey, standingOf, type Standing } from './known.ts';
import { rateLimit } from '@spot/db';
import { recordLockout } from './lockout-notice.ts';
import { withTenant, type Db, type Tx } from '@spot/db';
import { audit, isSampleCompany, loadKeyring } from '@spot/kernel';
import { isRole, type Role } from './permissions.ts';
import { giveSampleMailbox } from './sample.ts';
import { accessState, accessText, CLOSED_TEXT, dayOf, readAccessPeriod, type AccessState } from './access-period.ts';

/**
 * Sign-in, sessions, passwords and invites. Self-hosted, boring primitives:
 * Argon2id (OWASP: 19 MiB, 2 passes, 1 lane), 32-byte random tokens stored only as SHA-256,
 * sign-in delays and the attack state in the database (signin-throttle.ts; NO account-wide lock: a stranger cannot keep a person out), single-use expiring invites.
 */

export const SESSION_IDLE_HOURS = 12;
export const SESSION_ABSOLUTE_DAYS = 7;
export const INVITE_DAYS = 7;
export const MIN_PASSWORD = 10;

// algorithm 2 = Argon2id (the package's const enum cannot be imported under isolatedModules).
const ARGON = { algorithm: 2, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export class AuthError extends Error {
  constructor(readonly code: 'invalid' | 'locked' | 'weak_password' | 'expired' | 'used' | 'exists' | 'last_owner' | 'last_admin' | 'manager_invalid' | 'not_found' | 'forbidden' | 'mfa_required', message: string, readonly reason?: string, readonly params: Record<string, number> = {}) {
    super(message);
  }
}
/** A throttled attempt: the wait's template ("Wait {seconds} seconds, then try again.") and its number in params; the API sends both and the web fills it in, in English or Arabic. */
const lockedError = (x: Throttled): AuthError => { const t = throttleText(x); return new AuthError('locked', t.text, undefined, t.params); };

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');
export const normaliseEmail = (e: string) => e.trim().toLowerCase();
export const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export const HANDLE_RE = /^[a-z0-9][a-z0-9._-]{0,30}$/;

export function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function checkPassword(pw: string): void {
  if (pw.length < MIN_PASSWORD) throw new AuthError('weak_password', `Use at least ${MIN_PASSWORD} characters.`);
  if (pw.length > 200) throw new AuthError('weak_password', 'That password is too long.');
}

export const hashPassword = (pw: string) => hash(pw, ARGON);

// Verifying against this when the email is unknown keeps the response time the same either way.
let dummyHash: Promise<string> | null = null;

export interface SignedIn { sessionToken: string; csrfToken: string; userId: string; tenantId: string; expiresAt: Date; /** The device cookie to set after a FULL sign-in (the API sets `spot_device`); absent for a session made some other way (an invite). */ deviceToken?: string }

export type SignInStep = { kind: 'signed_in'; session: SignedIn } | { kind: 'mfa'; challenge: string; expiresAt: Date };

/** What the person is told for a wrong email or password, for a deactivated account and for an address with no account at all: one sentence. */
export const SIGN_IN_FAILED = 'Email or password is incorrect.';
export interface FailureAlert { userId: string; tenantId: string; email: string; count: number; at: Date }
export interface SessionMeta { ip?: string | null; userAgent?: string | null; now?: Date; /** The `spot_device` cookie the browser sent, if any. */ deviceToken?: string | null }

/** Password step. A person with two-step sign-in on gets a challenge instead of a session; the code completes it (completeMfaSignIn). */
export async function beginSignIn(db: Db, email: string, password: string, meta: SessionMeta & { onManyFailures?: (a: FailureAlert) => Promise<void> } = {}): Promise<SignInStep> {
  const now = meta.now ?? new Date();
  const e = normaliseEmail(email);
  const subject = subjectOf(e), ip = sourceKey(meta.ip ?? 'unknown');
  const c = (await db.query(
    `SELECT user_id, tenant_id, password_hash FROM auth_credential WHERE email = $1`, [e])).rows[0];
  let st: Standing = { deviceKey: null, knownSource: false, hasMfa: false };
  if (c) {
    // app_user is tenant data: read its status inside the account's own tenant.
    const u = await withTenant(db, c.tenant_id, async (tx) => (await tx.query(
      `SELECT status, EXISTS (SELECT 1 FROM user_mfa m WHERE m.user_id = app_user.id AND m.confirmed_at IS NOT NULL) AS has_mfa FROM app_user WHERE id = $1`, [c.user_id])).rows[0]);
    c.status = u?.status; c.has_mfa = !!u?.has_mfa;
    st = await standingOf(db, c.tenant_id, c.user_id, { deviceToken: meta.deviceToken, source: ip, hasMfa: c.has_mfa, now });
  }
  // The attempt is taken before anything slow, keyed on the address's hash so an unknown address is treated exactly like a known one (it has no second factor and no known device).
  try { await takeSignIn(db, 'user', subject, ip, now, st); }
  catch (x) {
    if (x instanceof Throttled) {
      if (x.budget && c && (await rateLimit.hit(db, `signin-budget-audit:${subject}`, 3_600_000, now)) === 1) await auditTenant(db, c.tenant_id, { actor: 'system:auth', action: 'auth.sign_in_budget_exhausted', entity: 'user', entityId: c.user_id, data: { per_hour: 10 } });
      throw lockedError(x);
    }
    throw x;
  }
  const known = !!st.deviceKey || st.knownSource;
  const fail = async (): Promise<never> => {
    const { accountFailsLastHour, attackStarted } = await noteFailure(db, 'user', subject, ip, now, { standing: st });
    if (c) {
      await auditTenant(db, c.tenant_id, { actor: `user:${c.user_id}`, action: 'auth.sign_in_failed', entity: 'user', entityId: c.user_id, data: { ip: meta.ip ?? null, known, failures_last_hour: accountFailsLastHour } });
      if (attackStarted) {
        await auditTenant(db, c.tenant_id, { actor: 'system:auth', action: 'auth.sign_in_attack_started', entity: 'user', entityId: c.user_id, data: { ip: meta.ip ?? null, minutes: ATTACK_MINUTES, failures_last_hour: accountFailsLastHour } });
        // No email (owner's rule). The episode is recorded: the person is told in the app at their next sign-in, and the Admin gets an in-app alert. Nobody is locked out by it.
        await recordLockout(db, c.tenant_id, c.user_id, subject, now).catch(() => undefined);
      }
      // The owner of the account is told, once, when it is being guessed at (at most every six hours).
      if (accountFailsLastHour >= ALERT_AFTER && meta.onManyFailures) {
        const due = (await db.query(`UPDATE auth_credential SET fail_alert_at = $2 WHERE user_id = $1 AND (fail_alert_at IS NULL OR fail_alert_at < $2::timestamptz - interval '6 hours') RETURNING email`, [c.user_id, now])).rows[0];
        if (due) await meta.onManyFailures({ userId: c.user_id, tenantId: c.tenant_id, email: due.email, count: accountFailsLastHour, at: now }).catch(() => undefined);
      }
    }
    throw new AuthError('invalid', SIGN_IN_FAILED);
  };
  if (!c) {
    dummyHash ??= hashPassword(newToken());
    await verify(await dummyHash, password).catch(() => false);
    return fail();
  }
  const ok = await verify(c.password_hash, password).catch(() => false);
  if (ok) await clearSignIn(db, 'user', subject, ip, st);   // the right password: this source (or device) starts again
  if (!ok || c.status !== 'active') return fail();
  // A closed company (30 days after its end date): the right password gets one plain sentence, not a session (decision 74). Said only AFTER the password, so it tells a stranger nothing.
  if (accessState(await withTenant(db, c.tenant_id, (tx) => readAccessPeriod(tx)), dayOf(now)) === 'closed') throw new AuthError('forbidden', CLOSED_TEXT);
  if (c.has_mfa) {
    const ch = await createMfaChallenge(db, c.tenant_id, c.user_id, { ip: meta.ip, now });
    return { kind: 'mfa', challenge: ch.token, expiresAt: ch.expiresAt };
  }
  return { kind: 'signed_in', session: await finishSignIn(db, c.tenant_id, c.user_id, meta, { mfa: false }) };
}

/**
 * A FULL sign-in (the password, and the code where the account has one): the session, the device cookie and the known source are made, the sign-in is audited with whether the device was known and whether
 * the source is new, and a session from a new source carries that for the person's one notice ("You signed in from a new place").
 */
export async function finishSignIn(db: Db, tenantId: string, userId: string, meta: SessionMeta, o: { mfa: boolean }): Promise<SignedIn> {
  const now = meta.now ?? new Date();
  const known = await recordFullSignIn(db, tenantId, userId, { deviceToken: meta.deviceToken, source: sourceKey(meta.ip ?? 'unknown'), now });
  const s = await createSession(db, userId, tenantId, meta);
  if (known.newSource) await db.query(`UPDATE auth_session SET new_place = true WHERE token_hash = $1`, [sha256(s.sessionToken)]);
  await auditTenant(db, tenantId, { actor: `user:${userId}`, action: 'auth.signed_in', entity: 'user', entityId: userId, data: { ip: meta.ip ?? null, ...(o.mfa ? { mfa: true } : {}), known_device: known.knownDevice, new_source: known.newSource } });
  return { ...s, deviceToken: known.deviceToken };
}

/** Is this the right password for the person? (Used before a sensitive change such as turning two-step sign-in on.) */
export async function passwordMatches(db: Db, userId: string, password: string, now = new Date()): Promise<boolean> {
  // A password offered by someone who is already signed in is a guess too (a stolen session proves nothing about the password): it takes an attempt from the account's own delay counter, kept apart from
  // the sign-in one, so guessing here slows down quickly and can never lock the real person out of signing in.
  const subject = subjectOf(`uid:${userId}`);
  try { await takeSignIn(db, 'user', subject, 'self', now); }
  catch (x) { if (x instanceof Throttled) throw lockedError(x); throw x; }
  const c = (await db.query(`SELECT password_hash FROM auth_credential WHERE user_id = $1`, [userId])).rows[0];
  const ok = !!c && (await verify(c.password_hash, password).catch(() => false));
  if (ok) await clearSignIn(db, 'user', subject, 'self');
  else await noteFailure(db, 'user', subject, 'self', now, { perAddress: false });
  return ok;
}

/** Password only. Refuses a person who has two-step sign-in on (use beginSignIn); kept for scripts and tests. */
export async function signIn(db: Db, email: string, password: string, meta: SessionMeta = {}): Promise<SignedIn> {
  const r = await beginSignIn(db, email, password, meta);
  if (r.kind === 'mfa') throw new AuthError('mfa_required', 'Enter the code from your authenticator app.');
  return r.session;
}

export async function createSession(db: Db | Tx, userId: string, tenantId: string, meta: SessionMeta = {}): Promise<SignedIn> {
  const sessionToken = newToken();
  const csrfToken = newToken();
  const at = meta.now ?? new Date();
  const expiresAt = new Date(at.getTime() + SESSION_ABSOLUTE_DAYS * 86_400_000);
  // last seen = the sign-in, on the same clock as the absolute end (the idle check compares the two with the caller's clock)
  await db.query(
    `INSERT INTO auth_session (token_hash, csrf_hash, user_id, tenant_id, expires_at, ip, user_agent, last_seen_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [sha256(sessionToken), sha256(csrfToken), userId, tenantId, expiresAt, meta.ip ?? null, meta.userAgent?.slice(0, 300) ?? null, at]);
  return { sessionToken, csrfToken, userId, tenantId, expiresAt };
}

export interface SessionUser {
  id: string; tenantId: string; role: Role; email: string; displayName: string; handle: string | null; language: 'en' | 'ar'; sanctionsReviewer: boolean; alsoCoordinator: boolean;
  /** Admin or Owner without a confirmed second factor: only the account and two-step setup routes work until it is set up. */
  mfaSetupRequired: boolean;
  /** The company's access period state (access-period.ts): anything but `active` means nothing can be created or sent (the API's access guard). */
  access: AccessState;
  /** Round 7.5: the company is a SAMPLE company (made-up data, nothing leaves it). Read from company_sample, which the application cannot write. */
  sample?: boolean;
  csrfHash: string; sessionId: string;
}

/** A live session for an active user, or null. Touches last_seen; idle sessions expire. */
export async function sessionUser(db: Db, token: string, now = new Date()): Promise<SessionUser | null> {
  const s = (await db.query(
    `UPDATE auth_session SET last_seen_at = $2
     WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > $2 AND last_seen_at > $2::timestamptz - make_interval(hours => $3)
     RETURNING id, csrf_hash, user_id, tenant_id`, [sha256(token), now, SESSION_IDLE_HOURS])).rows[0];
  if (!s) return null;
  const { u, access, sample } = await withTenant(db, s.tenant_id, async (tx) => ({ u: (await tx.query(
    `SELECT id, role, email, display_name, handle, language, sanctions_reviewer, also_coordinator, status,
            EXISTS (SELECT 1 FROM user_mfa m WHERE m.user_id = app_user.id AND m.confirmed_at IS NOT NULL) AS has_mfa FROM app_user WHERE id = $1`, [s.user_id])).rows[0], access: accessState(await readAccessPeriod(tx), dayOf(now)), sample: await isSampleCompany(tx) }));
  if (!u || u.status !== 'active' || !isRole(u.role)) return null;
  if (access === 'closed') return null;   // a closed account has no live session (decision 74)
  return { id: u.id, tenantId: s.tenant_id, role: u.role, email: u.email, displayName: u.display_name, handle: u.handle ?? null, language: u.language, sanctionsReviewer: !!u.sanctions_reviewer, alsoCoordinator: !!u.also_coordinator && u.role === 'owner', mfaSetupRequired: needsStaffMfa(u.role) && !u.has_mfa, access, sample, csrfHash: s.csrf_hash, sessionId: s.id };
}

export async function signOut(db: Db, token: string): Promise<void> {
  await db.query(`UPDATE auth_session SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL`, [sha256(token)]);
}

/** Revokes every session of the user, optionally keeping one (the one asking). */
export async function signOutEverywhere(db: Db | Tx, userId: string, exceptSessionId: string | null = null): Promise<number> {
  return (await db.query(
    `UPDATE auth_session SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL AND ($2::uuid IS NULL OR id <> $2)`, [userId, exceptSessionId])).rowCount ?? 0;
}

export async function changePassword(db: Db, tenantId: string, userId: string, current: string, next: string, keepSessionId: string | null): Promise<void> {
  checkPassword(next);
  if (!(await passwordMatches(db, userId, current))) throw new AuthError('invalid', 'Your current password is not right.');
  await db.query(`UPDATE auth_credential SET password_hash = $2, password_changed_at = now() WHERE user_id = $1`, [userId, await hashPassword(next)]);
  await forgetKnown(db, tenantId, userId);   // a new password: every device and source is forgotten (the person's own session is kept; the next full sign-in makes them known again)
  await signOutEverywhere(db, userId, keepSessionId);
  await auditTenant(db, tenantId, { actor: `user:${userId}`, action: 'auth.password_changed', entity: 'user', entityId: userId });
}

/** Startup check: refuses a production start that would run with a development shortcut or without what sign-in needs. */
export function assertSafeAuthConfig(env: NodeJS.ProcessEnv = process.env): void {
  if ((env.NODE_ENV ?? '').trim().toLowerCase() !== 'production') return;
  const problems: string[] = [];
  if (env.COOKIE_INSECURE_DEV) problems.push('COOKIE_INSECURE_DEV is a development setting');
  try { loadKeyring('MFA', env); } catch (e) { problems.push(e instanceof Error ? e.message : 'the MFA keys are unreadable'); }
  if (env.SPOT_TEST_SKIP_STAFF_MFA) problems.push('SPOT_TEST_SKIP_STAFF_MFA is a test setting: the Admin and the Owner must have two-step sign-in');
  if (env.SYSTEM_MAIL_FAKE) problems.push('SYSTEM_MAIL_FAKE is a test setting: it keeps system mail in memory and sends nothing');
  // the trusted source: without the secret shared with the web service everyone is the proxy's address and every sign-in count merges (LOCKOUT-PROPOSAL.md)
  if ((env.INTERNAL_PROXY_SECRET ?? '').trim().length < 24) problems.push('INTERNAL_PROXY_SECRET must be set (at least 24 characters, the same value in the API and the web service): without it every visitor counts as the proxy and the sign-in limits merge');
  if (!env.WEB_ORIGIN?.startsWith('https://')) problems.push('WEB_ORIGIN must be the https address of the web service');
  if (/\/\/(?:postgres:postgres|spot_app:spot_app|spot_owner:spot_owner)@/.test(env.DATABASE_URL ?? '')) problems.push('DATABASE_URL carries one of the development passwords from packages/db/bootstrap/roles.sql');
  if (problems.length) throw new Error(`Refusing to start in production:\n - ${problems.join('\n - ')}`);
}

// ── people ──

export interface NewUser { email: string; displayName: string; role: Role; password: string; handle?: string | null; sanctionsReviewer?: boolean; alsoCoordinator?: boolean; verified?: boolean }

/** Inside a company transaction (withTenant). Returns the new user's id. */
export async function createUser(tx: Tx, u: NewUser, createdBy: string): Promise<string> {
  if (!isRole(u.role)) throw new AuthError('invalid', 'Unknown role.');
  checkPassword(u.password);
  const name = u.displayName.trim();
  if (!name || name.length > 120) throw new AuthError('invalid', 'Please enter your name.');
  if (u.handle != null && !HANDLE_RE.test(u.handle)) throw new AuthError('invalid', 'A handle is lower-case letters, digits, dot, dash or underscore, up to 31 characters.');
  const email = normaliseEmail(u.email);
  if (!EMAIL_RE.test(email)) throw new AuthError('invalid', 'That does not look like an email address.');
  if ((await tx.query(`SELECT 1 FROM auth_credential WHERE email = $1`, [email])).rows[0]) throw new AuthError('exists', 'Someone already uses that email.');
  const id = (await tx.query(
    `INSERT INTO app_user (tenant_id, email, email_verified_at, display_name, handle, role, sanctions_reviewer, also_coordinator, created_by)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [email, u.verified ? new Date() : null, name, u.handle ?? null, u.role, u.sanctionsReviewer ?? false, u.role === 'owner' && u.alsoCoordinator === true, createdBy])).rows[0].id as string;
  await tx.query(`INSERT INTO auth_credential (user_id, tenant_id, email, password_hash) VALUES ($1, app_current_tenant(), $2, $3)`, [id, email, await hashPassword(u.password)]);
  await audit(tx, { actor: createdBy, action: 'user.created', entity: 'user', entityId: id, data: { email, role: u.role } });
  return id;
}

// ── invites (copied by the Owner; never emailed) ──

export async function createInvite(tx: Tx, email: string, role: Role, actor: string, now = new Date(), o: { alsoCoordinator?: boolean } = {}): Promise<{ id: string; token: string; expiresAt: Date }> {
  if (!isRole(role)) throw new AuthError('invalid', 'Unknown role.');
  const e = normaliseEmail(email);
  if (!EMAIL_RE.test(e)) throw new AuthError('invalid', 'That does not look like an email address.');
  if ((await tx.query(`SELECT 1 FROM auth_credential WHERE email = $1`, [e])).rows[0]) throw new AuthError('exists', 'Someone already uses that email.');
  // A new invite for the same address replaces any earlier one still open.
  await tx.query(`UPDATE auth_token SET revoked_at = now() WHERE tenant_id = app_current_tenant() AND email = $1 AND purpose = 'invite' AND used_at IS NULL AND revoked_at IS NULL`, [e]);
  const token = newToken();
  const expiresAt = new Date(now.getTime() + INVITE_DAYS * 86_400_000);
  const id = (await tx.query(
    `INSERT INTO auth_token (token_hash, purpose, tenant_id, email, role, also_coordinator, created_by, expires_at) VALUES ($1, 'invite', app_current_tenant(), $2, $3, $4, $5, $6) RETURNING id`,
    [sha256(token), e, role, role === 'owner' && o.alsoCoordinator === true, actor, expiresAt])).rows[0].id as string;
  await audit(tx, { actor, action: 'user.invited', entity: 'user', entityId: null, data: { email: e, role, also_coordinator: role === 'owner' && o.alsoCoordinator === true, expires_at: expiresAt } });
  return { id, token, expiresAt };
}

export async function inviteInfo(db: Db, token: string, now = new Date()) {
  const t = (await db.query(
    `SELECT email, role, also_coordinator, tenant_id, expires_at, used_at, revoked_at FROM auth_token WHERE token_hash = $1 AND purpose = 'invite'`, [sha256(token)])).rows[0];
  if (!t || t.revoked_at) throw new AuthError('not_found', 'This invite link is not valid.');
  if (t.used_at) throw new AuthError('used', 'This invite link was already used.');
  if (new Date(t.expires_at) <= now) throw new AuthError('expired', 'This invite link has expired. Ask your Admin for a new one.');
  const { companyName, access } = await withTenant(db, t.tenant_id, async (tx) => ({ companyName: (await tx.query(`SELECT name FROM company LIMIT 1`)).rows[0]?.name ?? '', access: accessState(await readAccessPeriod(tx), dayOf(now)) }));
  // An invitation made before the end date is no way back in once the company has ended, is suspended or is closed (decision 74): the plain sentence, not a new account.
  if (access === 'read_only' || access === 'suspended' || access === 'closed') throw new AuthError('forbidden', accessText(access)!);
  return { email: t.email as string, role: t.role as Role, alsoCoordinator: !!t.also_coordinator, tenantId: t.tenant_id as string, companyName: companyName as string };
}

/** Consumes the invite atomically and creates the account. A second use fails. */
export async function acceptInvite(db: Db, token: string, displayName: string, password: string, meta: SessionMeta = {}): Promise<SignedIn> {
  checkPassword(password);
  if (!displayName.trim()) throw new AuthError('invalid', 'Please enter your name.');
  const now = meta.now ?? new Date();
  const info = await inviteInfo(db, token, now);
  const userId = await withTenant(db, info.tenantId, async (tx) => {
    const used = await tx.query(`UPDATE auth_token SET used_at = $2 WHERE token_hash = $1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > $2 RETURNING id`, [sha256(token), now]);
    if (!used.rowCount) throw new AuthError('used', 'This invite link was already used.');
    // The link went to this address, so following it confirms it.
    const id = await createUser(tx, { email: info.email, displayName, role: info.role, password, alsoCoordinator: info.alsoCoordinator, verified: true }, 'system:invite');
    await audit(tx, { actor: `user:${id}`, action: 'user.invite_accepted', entity: 'user', entityId: id, data: { role: info.role } });
    if (await isSampleCompany(tx)) await giveSampleMailbox(tx, id, info.email);   // round 7.5: a sample company's person gets the built-in sample mailbox, never a real one
    return id;
  });
  return createSession(db, userId, info.tenantId, meta);
}

async function auditTenant(db: Db, tenantId: string, e: Parameters<typeof audit>[1]) {
  await withTenant(db, tenantId, (tx) => audit(tx, e));
}
