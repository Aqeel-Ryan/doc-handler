import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { createMfaChallenge } from './mfa.ts';
import { withTenant, type Db, type Tx } from '@marsa/db';
import { audit, loadKeyring, MODULES, type ModuleName } from '@marsa/kernel';
import { functionsOf, resolveDepartment, ensureCompanyDepartments } from './company-departments.ts';
import { defaultScopeFor, isDepartment, needsDepartment, type Department } from './departments.ts';
import { ROLES, type Role } from './permissions.ts';

/**
 * Sign-in, sessions, invites and service logins. Self-hosted, boring primitives:
 * Argon2id (OWASP: 19 MiB, 2 passes, 1 lane), 32-byte random tokens stored only as SHA-256,
 * per-account lockout in the database, single-use expiring invites.
 */

export const LOCK_AFTER_FAILURES = 5;
export const LOCK_MINUTES = 15;
export const SESSION_IDLE_HOURS = 12;
export const SESSION_ABSOLUTE_DAYS = 7;
export const INVITE_DAYS = 7;
export const MIN_PASSWORD = 10;

// algorithm 2 = Argon2id (the package's const enum cannot be imported under isolatedModules).
const ARGON = { algorithm: 2, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export class AuthError extends Error {
  constructor(readonly code: 'invalid' | 'locked' | 'weak_password' | 'expired' | 'used' | 'exists' | 'last_owner' | 'not_found' | 'forbidden' | 'unverified' | 'mfa_required', message: string, readonly reason?: string) {
    super(message);
  }
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');
export const normaliseEmail = (e: string) => e.trim().toLowerCase();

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

export interface SignedIn { sessionToken: string; csrfToken: string; userId: string; tenantId: string; expiresAt: Date }

/** Same answer for unknown email, wrong password and deactivated account. Locks after repeated failures. */
export type SignInStep = { kind: 'signed_in'; session: SignedIn } | { kind: 'mfa'; challenge: string; expiresAt: Date };

/** Password step. A person with two-step sign-in on gets a challenge instead of a session; the code completes it (completeMfaSignIn). */
export async function beginSignIn(db: Db, email: string, password: string, meta: { ip?: string | null; userAgent?: string | null; now?: Date } = {}): Promise<SignInStep> {
  const now = meta.now ?? new Date();
  const e = normaliseEmail(email);
  const c = (await db.query(
    `SELECT user_id, tenant_id, password_hash, failed_count, locked_until FROM auth_credential WHERE email = $1`, [e])).rows[0];
  if (c) {
    // app_user is tenant data: read its status inside the account's own tenant.
    const u = await withTenant(db, c.tenant_id, async (tx) => (await tx.query(
      `SELECT status, verification_required, email_verified_at, EXISTS (SELECT 1 FROM user_mfa m WHERE m.user_id = app_user.id AND m.confirmed_at IS NOT NULL) AS has_mfa FROM app_user WHERE id = $1`, [c.user_id])).rows[0]);
    c.status = u?.status; c.unverified = !!u?.verification_required && !u?.email_verified_at; c.has_mfa = !!u?.has_mfa;
  }
  if (!c) {
    dummyHash ??= hashPassword(newToken());
    await verify(await dummyHash, password).catch(() => false);
    throw new AuthError('invalid', 'That email and password do not match.');
  }
  if (c.locked_until && new Date(c.locked_until) > now) {
    await auditTenant(db, c.tenant_id, { actor: `user:${c.user_id}`, action: 'auth.sign_in_locked', entity: 'user', entityId: c.user_id, data: { ip: meta.ip ?? null } });
    throw new AuthError('locked', `Too many attempts. Try again in ${LOCK_MINUTES} minutes.`);
  }
  const ok = await verify(c.password_hash, password).catch(() => false);
  const co = (await db.query(`SELECT status FROM tenant_directory WHERE tenant_id = $1`, [c.tenant_id])).rows[0]?.status ?? 'active';
  if (ok && co !== 'active') throw new AuthError('forbidden', co === 'suspended' ? 'This company account is suspended. Contact the MARSA team.' : 'This company account has been closed. Contact the MARSA team if that is a mistake.', co === 'suspended' ? 'company_suspended' : 'company_closed');
  if (!ok || c.status !== 'active') {
    const failed = c.failed_count + 1;
    const lock = failed >= LOCK_AFTER_FAILURES;
    await db.query(
      `UPDATE auth_credential SET failed_count = $2, locked_until = CASE WHEN $3 THEN $4::timestamptz + make_interval(mins => $5) ELSE locked_until END WHERE user_id = $1`,
      [c.user_id, lock ? 0 : failed, lock, now, LOCK_MINUTES]);
    await auditTenant(db, c.tenant_id, {
      actor: `user:${c.user_id}`, action: lock ? 'auth.locked' : 'auth.sign_in_failed', entity: 'user', entityId: c.user_id, data: { ip: meta.ip ?? null },
    });
    throw new AuthError('invalid', 'That email and password do not match.');
  }
  await db.query(`UPDATE auth_credential SET failed_count = 0, locked_until = NULL WHERE user_id = $1`, [c.user_id]);
  // The password was right, so saying why they cannot come in yet leaks nothing.
  if (c.unverified) throw new AuthError('unverified', 'Confirm your email address first. We sent you a link when you signed up; you can ask for another below.');
  if (c.has_mfa) {
    const ch = await createMfaChallenge(db, c.tenant_id, c.user_id, { ip: meta.ip, now });
    return { kind: 'mfa', challenge: ch.token, expiresAt: ch.expiresAt };
  }
  const s = await createSession(db, c.user_id, c.tenant_id, meta);
  await auditTenant(db, c.tenant_id, { actor: `user:${c.user_id}`, action: 'auth.signed_in', entity: 'user', entityId: c.user_id, data: { ip: meta.ip ?? null } });
  return { kind: 'signed_in', session: s };
}

/** Is this the right password for the person? (Used before a sensitive change such as turning two-step sign-in off.) */
export async function passwordMatches(db: Db, userId: string, password: string): Promise<boolean> {
  const c = (await db.query(`SELECT password_hash FROM auth_credential WHERE user_id = $1`, [userId])).rows[0];
  return !!c && (await verify(c.password_hash, password).catch(() => false));
}

/** Password only. Refuses a person who has two-step sign-in on (use beginSignIn); kept for scripts and tests. */
export async function signIn(db: Db, email: string, password: string, meta: { ip?: string | null; userAgent?: string | null; now?: Date } = {}): Promise<SignedIn> {
  const r = await beginSignIn(db, email, password, meta);
  if (r.kind === 'mfa') throw new AuthError('mfa_required', 'Enter the code from your authenticator app.');
  return r.session;
}

export async function createSession(db: Db | Tx, userId: string, tenantId: string, meta: { ip?: string | null; userAgent?: string | null; now?: Date } = {}): Promise<SignedIn> {
  const sessionToken = newToken();
  const csrfToken = newToken();
  const expiresAt = new Date((meta.now ?? new Date()).getTime() + SESSION_ABSOLUTE_DAYS * 86_400_000);
  await db.query(
    `INSERT INTO auth_session (token_hash, csrf_hash, user_id, tenant_id, expires_at, ip, user_agent) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [sha256(sessionToken), sha256(csrfToken), userId, tenantId, expiresAt, meta.ip ?? null, meta.userAgent?.slice(0, 300) ?? null]);
  return { sessionToken, csrfToken, userId, tenantId, expiresAt };
}

export interface SessionUser {
  sessionId: string; csrfHash: string; userId: string; tenantId: string; role: Role; department: Department | null; scope: 'all' | 'assigned';
  /** The company department the person belongs to, and the functions it covers (what they see and work). */
  departmentId: string | null; departmentName: string | null; functions: Department[];
  email: string; displayName: string; emailVerifiedAt: Date | null; onboardingDoneAt: Date | null;
  timezone: string | null; tourHiddenAt: Date | null; defaultModule: string | null; capabilities: string[];
}

/** A live session for an active user, or null. Touches last_seen; idle sessions expire. */
export async function sessionUser(db: Db, token: string, now = new Date()): Promise<SessionUser | null> {
  const s = (await db.query(
    `UPDATE auth_session SET last_seen_at = $2
     WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > $2 AND last_seen_at > $2::timestamptz - make_interval(hours => $3)
     RETURNING id, csrf_hash, user_id, tenant_id`, [sha256(token), now, SESSION_IDLE_HOURS])).rows[0];
  if (!s) return null;
  if (((await db.query(`SELECT status FROM tenant_directory WHERE tenant_id = $1`, [s.tenant_id])).rows[0]?.status ?? 'active') !== 'active') return null;
  const u = await withTenant(db, s.tenant_id, async (tx) => (await tx.query(
    `SELECT u.id, u.role, u.department, u.shipment_scope, u.email, u.display_name, u.email_verified_at, u.onboarding_done_at, u.timezone, u.tour_hidden_at, u.default_module, u.capabilities, u.status,
            u.company_department_id, d.name AS department_name, d.functions AS department_functions
     FROM app_user u LEFT JOIN company_department d ON d.tenant_id = u.tenant_id AND d.id = u.company_department_id WHERE u.id = $1`, [s.user_id])).rows[0]);
  if (!u || u.status !== 'active') return null;
  return {
    sessionId: s.id, csrfHash: s.csrf_hash, userId: u.id, tenantId: s.tenant_id, role: u.role, department: isDepartment(u.department) ? u.department : null, scope: u.shipment_scope,
    departmentId: u.company_department_id ?? null, departmentName: u.department_name ?? null, functions: functionsOf(u.department_functions, u.department),
    email: u.email, displayName: u.display_name, emailVerifiedAt: u.email_verified_at, onboardingDoneAt: u.onboarding_done_at,
    timezone: u.timezone ?? null, tourHiddenAt: u.tour_hidden_at ?? null, defaultModule: u.default_module ?? null, capabilities: u.capabilities ?? [],
  };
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
  const c = (await db.query(`SELECT password_hash FROM auth_credential WHERE user_id = $1`, [userId])).rows[0];
  if (!c || !(await verify(c.password_hash, current).catch(() => false))) throw new AuthError('invalid', 'Your current password is not right.');
  await db.query(`UPDATE auth_credential SET password_hash = $2, password_changed_at = now(), failed_count = 0, locked_until = NULL WHERE user_id = $1`, [userId, await hashPassword(next)]);
  await signOutEverywhere(db, userId, keepSessionId);
  await auditTenant(db, tenantId, { actor: `user:${userId}`, action: 'auth.password_changed', entity: 'user', entityId: userId });
}

/** Startup check: refuses a production start that would run with a development shortcut or without what real sign-in needs. */
export function assertSafeAuthConfig(env: NodeJS.ProcessEnv = process.env): void {
  if (env.NODE_ENV !== 'production') return;
  const problems: string[] = [];
  if (env.COOKIE_INSECURE_DEV) problems.push('COOKIE_INSECURE_DEV is a development setting');
  if (env.ALLOW_DEV_PASSWORD_RESET) problems.push('ALLOW_DEV_PASSWORD_RESET no longer exists; remove it');
  if (env.API_TOKENS) problems.push('API_TOKENS no longer exists; use service logins on the Team page');
  if (env.MALWARE_SCANNER === 'noop') problems.push('MALWARE_SCANNER=noop would skip scanning uploads');
  for (const purpose of ['MFA', 'MAIL'] as const) {
    try { loadKeyring(purpose, env); } catch (e) { problems.push(e instanceof Error ? e.message : `the ${purpose} keys are unreadable`); }
  }
  if (!env.SYSTEM_MAIL_URL) problems.push('SYSTEM_MAIL_URL (SMTP) is needed to send confirmation and password-reset emails');
  if (!env.PUBLIC_BASE_URL?.startsWith('https://')) problems.push('PUBLIC_BASE_URL must be the https address people use');
  if (problems.length) throw new Error(`Refusing to start in production:\n - ${problems.join('\n - ')}`);
}

// ── people ──

export interface NewUser { email: string; displayName: string; role: Role; password: string; scope?: 'all' | 'assigned'; verified?: boolean; department?: Department | null; departmentId?: string | null }

export async function createUser(tx: Tx, u: NewUser, createdBy: string): Promise<string> {
  if (!ROLES.includes(u.role)) throw new AuthError('invalid', 'Unknown role.');
  checkPassword(u.password);
  if (u.department != null && !isDepartment(u.department)) throw new AuthError('invalid', 'Unknown department.');
  if (needsDepartment(u.role) && !u.department && !u.departmentId) throw new AuthError('invalid', 'Choose a department for this person.');
  const dept = await resolveDepartment(tx, { departmentId: u.departmentId, department: u.department });
  const email = normaliseEmail(u.email);
  const exists = (await tx.query(`SELECT 1 FROM auth_credential WHERE email = $1`, [email])).rows[0];
  if (exists) throw new AuthError('exists', 'Someone already uses that email.');
  // app_user.department keeps the person's primary function (the one asked for, else the first their department covers).
  const primary = u.department && dept?.functions.includes(u.department) ? u.department : (dept?.functions[0] ?? null);
  const id = (await tx.query(
    `INSERT INTO app_user (tenant_id, email, email_verified_at, display_name, role, shipment_scope, created_by, department, company_department_id)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [email, u.verified ? new Date() : null, u.displayName.trim(), u.role, u.scope ?? defaultScopeFor(u.role, dept?.functions ?? []), createdBy, primary, dept?.id ?? null])).rows[0].id as string;
  await tx.query(`INSERT INTO auth_credential (user_id, tenant_id, email, password_hash) VALUES ($1, app_current_tenant(), $2, $3)`, [id, email, await hashPassword(u.password)]);
  await audit(tx, { actor: createdBy, action: 'user.created', entity: 'user', entityId: id, data: { email, role: u.role, department: dept?.name ?? null, functions: dept?.functions ?? [] } });
  return id;
}

// ── company registration ──

export interface NewCompany { companyName: string; country: string; ownerName: string; email: string; password: string; /** The modules the company chose; omitted, every module is on (as before). */ modules?: readonly ModuleName[] }

/** The company itself, inside its own tenant transaction: the row, the module switches, the settings, the trial plan and the usual five departments. No person is created here. */
async function provisionCompany(tx: Tx, tenantId: string, name: string, country: string, modules: readonly string[] | undefined, startOn: 'trial' | 'none' = 'trial'): Promise<void> {
    await tx.query(`INSERT INTO tenant (id, name, country) VALUES ($1, $2, upper($3))`, [tenantId, name, country]);
    // Until billing decides (Phase 9) a new company starts with every module on.
    const chosen = new Set<string>(modules ?? MODULES);
    for (const module of MODULES) {
      await tx.query(`INSERT INTO tenant_entitlement (tenant_id, module, enabled, status) VALUES ($1, $2, $3, $4) ON CONFLICT (tenant_id, module) DO NOTHING`, [tenantId, module, chosen.has(module), chosen.has(module) ? 'active' : 'off']);
    }
    await tx.query(`INSERT INTO company_setting (tenant_id) VALUES ($1) ON CONFLICT DO NOTHING`, [tenantId]);
    // A new company starts on the trial plan (docs/guides/billing.md): its clock starts when the owner confirms their email, and it has no card. No row (a database without the plan, or REGISTER_TRIAL=off for a private install) means unmetered.
    if (startOn === 'trial' && process.env.REGISTER_TRIAL !== 'off') await tx.query(`INSERT INTO tenant_plan (tenant_id, plan_id, status, changed_by) SELECT $1, id, 'trial', 'system:registration' FROM plan WHERE code = 'trial' AND kind = 'trial' AND active ON CONFLICT DO NOTHING`, [tenantId]);
    // The usual five departments to start from; the setup wizard (departments_confirmed_at is null) lets the Owner change them.
    await ensureCompanyDepartments(tx, 'classic', 'system:registration');
}

/**
 * A company registers itself: creates the tenant (the same module switches a new company gets from
 * the seed), its first Owner, and signs that person in. Anyone can call it, so the API rate-limits it. The Owner
 * then invites the team and gives each person a department. The email must not already have an account.
 */
export async function registerCompany(db: Db, c: NewCompany, meta: { ip?: string | null; userAgent?: string | null; now?: Date } = {}): Promise<SignedIn> {
  const name = c.companyName.trim();
  if (name.length < 2 || name.length > 120) throw new AuthError('invalid', 'Enter your company name.');
  if (!/^[A-Za-z]{2}$/.test(c.country)) throw new AuthError('invalid', 'Choose your country.');
  if (!c.ownerName.trim()) throw new AuthError('invalid', 'Please enter your name.');
  const email = normaliseEmail(c.email);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new AuthError('invalid', 'That does not look like an email address.');
  checkPassword(c.password);
  if (c.modules && (c.modules.length === 0 || c.modules.some((m) => !(MODULES as readonly string[]).includes(m)))) throw new AuthError('invalid', 'Choose at least one module.');
  if ((await db.query(`SELECT 1 FROM auth_credential WHERE email = $1`, [email])).rows[0]) throw new AuthError('exists', 'Someone already uses that email.');
  const tenantId = (await db.query(`SELECT gen_random_uuid() AS id`)).rows[0].id as string;
  const userId = await withTenant(db, tenantId, async (tx) => {
    await provisionCompany(tx, tenantId, name, c.country, c.modules);
    const chosen = new Set<string>(c.modules ?? MODULES);
    const id = await createUser(tx, { email, displayName: c.ownerName, role: 'owner', password: c.password }, 'system:registration');
    await audit(tx, { actor: `user:${id}`, action: 'company.registered', entity: 'tenant', entityId: tenantId, data: { name, country: c.country.toUpperCase(), modules: [...chosen] } });
    return id;
  });
  return createSession(db, userId, tenantId, meta);
}

/**
 * The platform operator sets a company up for a customer (the owner of the product creates companies; nobody signs themselves up). The company exists with the chosen modules and the usual departments,
 * and its first Owner is an INVITE: a one-time link the customer opens to choose their own password, so no password passes through the operator. The token is returned once and is not kept in the clear.
 */
export async function createCompanyForOwner(db: Db, c: { companyName: string; country: string; ownerEmail: string; modules: readonly string[]; planCode?: string }, actor: string, now = new Date()): Promise<{ tenantId: string; inviteToken: string; inviteExpiresAt: Date }> {
  const name = c.companyName.trim();
  if (name.length < 2 || name.length > 120) throw new AuthError('invalid', 'Enter the company name.');
  if (!/^[A-Za-z]{2}$/.test(c.country)) throw new AuthError('invalid', 'Choose the country.');
  const email = normaliseEmail(c.ownerEmail);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new AuthError('invalid', 'That does not look like an email address.');
  if (c.modules.length === 0 || c.modules.some((m) => !(MODULES as readonly string[]).includes(m))) throw new AuthError('invalid', 'Choose at least one module.');
  if ((await db.query(`SELECT 1 FROM auth_credential WHERE email = $1`, [email])).rows[0]) throw new AuthError('exists', 'Someone already uses that email.');
  const tenantId = (await db.query(`SELECT gen_random_uuid() AS id`)).rows[0].id as string;
  const inv = await withTenant(db, tenantId, async (tx) => {
    await provisionCompany(tx, tenantId, name, c.country, c.modules, 'none');
    // A company the owner sets up is on a plan the owner chooses (default: internal, no limits, never invoiced), not the self-service trial, which erases a company's data when it ends.
    const plan = (await tx.query(`SELECT id FROM plan WHERE code = $1 AND kind <> 'trial'`, [c.planCode ?? 'internal'])).rows[0];
    if (!plan) throw new AuthError('invalid', 'Unknown plan.');
    await tx.query(`INSERT INTO tenant_plan (tenant_id, plan_id, status, changed_by) VALUES ($1, $2, 'active', $3)`, [tenantId, plan.id, actor]);
    await audit(tx, { actor, action: 'company.created_by_operator', entity: 'tenant', entityId: tenantId, data: { name, country: c.country.toUpperCase(), modules: [...c.modules] } });
    return createInvite(tx, email, 'owner', actor, now);
  });
  return { tenantId, inviteToken: inv.token, inviteExpiresAt: inv.expiresAt };
}

// ── invites (copied by the Owner; never emailed) ──

export async function createInvite(tx: Tx, email: string, role: Role, actor: string, now = new Date(), department: Department | null = null, departmentId: string | null = null): Promise<{ token: string; expiresAt: Date }> {
  if (!ROLES.includes(role)) throw new AuthError('invalid', 'Unknown role.');
  if (department != null && !isDepartment(department)) throw new AuthError('invalid', 'Unknown department.');
  if (needsDepartment(role) && !department && !departmentId) throw new AuthError('invalid', 'Choose a department for this person.');
  const dept = await resolveDepartment(tx, { departmentId, department });
  const e = normaliseEmail(email);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw new AuthError('invalid', 'That does not look like an email address.');
  if ((await tx.query(`SELECT 1 FROM auth_credential WHERE email = $1`, [e])).rows[0]) throw new AuthError('exists', 'Someone already uses that email.');
  // A new invite for the same address replaces any earlier one still open.
  await tx.query(`UPDATE auth_token SET revoked_at = now() WHERE tenant_id = app_current_tenant() AND email = $1 AND purpose = 'invite' AND used_at IS NULL AND revoked_at IS NULL`, [e]);
  const token = newToken();
  const expiresAt = new Date(now.getTime() + INVITE_DAYS * 86_400_000);
  await tx.query(
    `INSERT INTO auth_token (token_hash, purpose, tenant_id, email, role, created_by, expires_at, department, company_department_id) VALUES ($1, 'invite', app_current_tenant(), $2, $3, $4, $5, $6, $7)`,
    [sha256(token), e, role, actor, expiresAt, department ?? dept?.functions[0] ?? null, dept?.id ?? null]);
  await audit(tx, { actor, action: 'user.invited', entity: 'user', entityId: null, data: { email: e, role, department: dept?.name ?? null, expires_at: expiresAt } });
  return { token, expiresAt };
}

export async function inviteInfo(db: Db, token: string, now = new Date()) {
  const t = (await db.query(
    `SELECT t.email, t.role, t.department, t.company_department_id, d.name AS department_name, t.tenant_id, t.expires_at, t.used_at, t.revoked_at FROM auth_token t LEFT JOIN company_department d ON d.tenant_id = t.tenant_id AND d.id = t.company_department_id WHERE t.token_hash = $1 AND t.purpose = 'invite'`, [sha256(token)])).rows[0];
  if (!t || t.revoked_at) throw new AuthError('not_found', 'This invite link is not valid.');
  if (t.used_at) throw new AuthError('used', 'This invite link was already used.');
  if (new Date(t.expires_at) <= now) throw new AuthError('expired', 'This invite link has expired. Ask your Owner for a new one.');
  if (((await db.query(`SELECT status FROM tenant_directory WHERE tenant_id = $1`, [t.tenant_id])).rows[0]?.status ?? 'active') !== 'active') throw new AuthError('not_found', 'This invite link is not valid.');
  const tenant = await withTenant(db, t.tenant_id, async (tx) => (await tx.query(`SELECT name FROM tenant LIMIT 1`)).rows[0]?.name ?? '');
  return { email: t.email as string, role: t.role as Role, department: (isDepartment(t.department) ? t.department : null) as Department | null, departmentId: (t.company_department_id ?? null) as string | null, departmentName: (t.department_name ?? null) as string | null, tenantId: t.tenant_id as string, tenantName: tenant as string };
}

/** Consumes the invite atomically and creates the account. A second use fails. */
export async function acceptInvite(db: Db, token: string, displayName: string, password: string, meta: { ip?: string | null; userAgent?: string | null; now?: Date } = {}): Promise<SignedIn> {
  checkPassword(password);
  if (!displayName.trim()) throw new AuthError('invalid', 'Please enter your name.');
  const now = meta.now ?? new Date();
  const info = await inviteInfo(db, token, now);
  const userId = await withTenant(db, info.tenantId, async (tx) => {
    const used = await tx.query(`UPDATE auth_token SET used_at = $2 WHERE token_hash = $1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > $2 RETURNING id`, [sha256(token), now]);
    if (!used.rowCount) throw new AuthError('used', 'This invite link was already used.');
    const id = await createUser(tx, { email: info.email, displayName, role: info.role, password, department: info.department, departmentId: info.departmentId }, 'system:invite');
    await audit(tx, { actor: `user:${id}`, action: 'user.invite_accepted', entity: 'user', entityId: id, data: { role: info.role, department: info.departmentName } });
    return id;
  });
  return createSession(db, userId, info.tenantId, meta);
}

// ── service logins ──

export interface ServicePrincipal { id: string | null; name: string; tenantId: string; permissions: string[] }

/** A bearer token: a service_account row (rotatable by the Owner). */
export async function serviceFromToken(db: Db, token: string): Promise<ServicePrincipal | null> {
  if (!token) return null;
  const row = (await db.query(`SELECT s.id, s.name, s.tenant_id, s.permissions FROM service_account s LEFT JOIN tenant_directory d ON d.tenant_id = s.tenant_id WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND coalesce(d.status, 'active') = 'active'`, [sha256(token)])).rows[0];
  if (row) return { id: row.id, name: row.name, tenantId: row.tenant_id, permissions: row.permissions };
  return null;
}

export async function rotateServiceToken(tx: Tx, id: string, actor: string): Promise<string> {
  const token = newToken();
  const r = await tx.query(
    `UPDATE service_account SET token_hash = $2, rotated_at = now() WHERE id = $1 AND tenant_id = app_current_tenant() AND revoked_at IS NULL RETURNING name`, [id, sha256(token)]);
  if (!r.rowCount) throw new AuthError('not_found', 'No such service login.');
  await audit(tx, { actor, action: 'service.rotated', entity: 'service_account', entityId: id, data: { name: r.rows[0].name } });
  return token;
}

async function auditTenant(db: Db, tenantId: string, e: Parameters<typeof audit>[1]) {
  await withTenant(db, tenantId, (tx) => audit(tx, e));
}
