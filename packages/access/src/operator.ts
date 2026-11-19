import { verify } from '@node-rs/argon2';
import { withTenant, type Db } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { AuthError, hashPassword, newToken, normaliseEmail, sha256, signOutEverywhere, checkPassword } from './auth.ts';
import { allowLastOwnerChange, closeTenant, reopenTenant, suspendTenant, type CompanyStatus } from './company-lifecycle.ts';

/**
 * The platform operator: the app owner, outside every company. Own sign-in and session, own audit trail (platform_audit,
 * append-only). Operators are created from the command line only. Everything an operator does to a company or a person is also
 * written to that company's own audit log as actor `operator:<id>`, so the company can see it.
 */

const SESSION_HOURS = 8;
const IDLE_MINUTES = 60;
const LOCK_AFTER = 5;
const LOCK_MINUTES = 15;
export interface OperatorSession { operatorId: string; email: string; displayName: string; csrfHash: string }

export async function createOperator(db: Db, email: string, displayName: string, password: string): Promise<string> {
  checkPassword(password);
  const e = normaliseEmail(email);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw new AuthError('invalid', 'That does not look like an email address.');
  const r = await db.query(`INSERT INTO platform_operator (email, display_name, password_hash) VALUES ($1, $2, $3) RETURNING id`, [e, displayName.trim() || e, await hashPassword(password)]);
  const id = r.rows[0].id as string;
  await db.query(`INSERT INTO platform_audit (operator_id, actor, action, data) VALUES ($1, 'system:cli', 'operator.created', $2)`, [id, JSON.stringify({ email: e })]);
  return id;
}

let dummy: Promise<string> | undefined;

export async function operatorSignIn(db: Db, email: string, password: string, meta: { ip?: string | null; now?: Date } = {}) {
  const now = meta.now ?? new Date();
  const op = (await db.query(`SELECT id, password_hash, failed_count, locked_until, disabled_at FROM platform_operator WHERE email = $1`, [normaliseEmail(email)])).rows[0];
  if (!op) { dummy ??= hashPassword(newToken()); await verify(await dummy, password).catch(() => false); throw new AuthError('invalid', 'That email and password do not match.'); }
  if (op.locked_until && new Date(op.locked_until) > now) throw new AuthError('locked', `Too many attempts. Try again in ${LOCK_MINUTES} minutes.`);
  const ok = await verify(op.password_hash, password).catch(() => false);
  if (!ok || op.disabled_at) {
    const failed = op.failed_count + 1;
    const lock = failed >= LOCK_AFTER;
    await db.query(`UPDATE platform_operator SET failed_count = $2, locked_until = CASE WHEN $3 THEN $4::timestamptz + make_interval(mins => $5) ELSE locked_until END WHERE id = $1`, [op.id, lock ? 0 : failed, lock, now, LOCK_MINUTES]);
    await db.query(`INSERT INTO platform_audit (operator_id, actor, action, data) VALUES ($1, $2, $3, $4)`, [op.id, `operator:${op.id}`, lock ? 'operator.locked' : 'operator.sign_in_failed', JSON.stringify({ ip: meta.ip ?? null })]);
    throw new AuthError('invalid', 'That email and password do not match.');
  }
  await db.query(`UPDATE platform_operator SET failed_count = 0, locked_until = NULL WHERE id = $1`, [op.id]);
  const sessionToken = newToken();
  const csrfToken = newToken();
  const expiresAt = new Date(now.getTime() + SESSION_HOURS * 3_600_000);
  await db.query(`INSERT INTO platform_session (token_hash, csrf_hash, operator_id, expires_at, ip, created_at, last_seen_at) VALUES ($1, $2, $3, $4, $5, $6, $6)`, [sha256(sessionToken), sha256(csrfToken), op.id, expiresAt, meta.ip ?? null, now]);
  await db.query(`INSERT INTO platform_audit (operator_id, actor, action, data) VALUES ($1, $2, 'operator.signed_in', $3)`, [op.id, `operator:${op.id}`, JSON.stringify({ ip: meta.ip ?? null })]);
  return { sessionToken, csrfToken, expiresAt };
}

export async function operatorSession(db: Db, token: string, now = new Date()): Promise<OperatorSession | null> {
  const s = (await db.query(
    `UPDATE platform_session SET last_seen_at = $2 WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > $2 AND last_seen_at > $2::timestamptz - make_interval(mins => $3)
     RETURNING operator_id, csrf_hash`, [sha256(token), now, IDLE_MINUTES])).rows[0];
  if (!s) return null;
  const o = (await db.query(`SELECT email, display_name, disabled_at FROM platform_operator WHERE id = $1`, [s.operator_id])).rows[0];
  if (!o || o.disabled_at) return null;
  return { operatorId: s.operator_id, email: o.email, displayName: o.display_name, csrfHash: s.csrf_hash };
}

export async function operatorSignOut(db: Db, token: string): Promise<void> {
  await db.query(`UPDATE platform_session SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL`, [sha256(token)]);
}

const platformAudit = (db: Db, op: OperatorSession, action: string, tenantId: string | null, data: Record<string, unknown>) =>
  db.query(`INSERT INTO platform_audit (operator_id, actor, action, tenant_id, data) VALUES ($1, $2, $3, $4, $5)`, [op.operatorId, `operator:${op.operatorId}`, action, tenantId, JSON.stringify(data)]);

export interface CompanyRow { tenantId: string; name: string | null; status: CompanyStatus; statusReason: string | null; purgeAfter: Date | null; createdAt: Date; people: number; owners: Array<{ id: string; email: string; displayName: string }> }

export async function listCompanies(db: Db): Promise<CompanyRow[]> {
  const dirs = (await db.query(`SELECT tenant_id, name, status, status_reason, purge_after, created_at FROM tenant_directory ORDER BY created_at DESC`)).rows;
  const out: CompanyRow[] = [];
  for (const d of dirs) {
    let people = 0;
    let owners: CompanyRow['owners'] = [];
    if (d.status !== 'purged') {
      const u = await withTenant(db, d.tenant_id, async (tx) => (await tx.query(`SELECT id, email, display_name, role, status FROM app_user`)).rows);
      people = u.filter((x) => x.status === 'active').length;
      owners = u.filter((x) => x.role === 'owner' && x.status === 'active').map((x) => ({ id: x.id, email: x.email, displayName: x.display_name }));
    }
    out.push({ tenantId: d.tenant_id, name: d.name, status: d.status, statusReason: d.status_reason, purgeAfter: d.purge_after, createdAt: d.created_at, people, owners });
  }
  return out;
}

export async function companyDetail(db: Db, tenantId: string) {
  const d = (await db.query(`SELECT tenant_id, name, status, status_reason, status_by, status_at, purge_after, purged_at, created_at FROM tenant_directory WHERE tenant_id = $1`, [tenantId])).rows[0];
  if (!d) return null;
  const users = d.status === 'purged' ? [] : await withTenant(db, tenantId, async (tx) => (await tx.query(
    `SELECT u.id, u.email, u.display_name, u.role, u.status, u.deactivated_reason, d.name AS department FROM app_user u
     LEFT JOIN company_department d ON d.tenant_id = u.tenant_id AND d.id = u.company_department_id ORDER BY u.role = 'owner' DESC, u.display_name`)).rows);
  const trail = (await db.query(`SELECT at, actor, action, data FROM platform_audit WHERE tenant_id = $1 ORDER BY id DESC LIMIT 30`, [tenantId])).rows;
  return { company: d, users, trail };
}

const needReason = (reason: string) => {
  if (reason.trim().length < 3) throw new AuthError('invalid', 'Give a reason (a few words). It is written to the audit trail.');
  return reason.trim().slice(0, 500);
};

/** The operator deactivates a person, even a company's last Owner, with a reason. They are signed out everywhere. */
export async function operatorSetUserStatus(db: Db, op: OperatorSession, tenantId: string, userId: string, active: boolean, reason: string): Promise<void> {
  const why = needReason(reason);
  await withTenant(db, tenantId, async (tx) => {
    await allowLastOwnerChange(tx);
    const r = await tx.query(
      active ? `UPDATE app_user SET status = 'active', deactivated_reason = NULL WHERE id = $1 AND status = 'deactivated' RETURNING email, role`
             : `UPDATE app_user SET status = 'deactivated', deactivated_reason = 'operator' WHERE id = $1 AND status = 'active' RETURNING email, role`, [userId]);
    if (!r.rowCount) throw new AuthError('not_found', 'No such person, or already in that state.');
    if (!active) await signOutEverywhere(tx, userId);
    await audit(tx, { actor: `operator:${op.operatorId}`, action: active ? 'user.reactivated_by_operator' : 'user.deactivated_by_operator', entity: 'user', entityId: userId, data: { reason: why, role: r.rows[0].role } });
  });
  await platformAudit(db, op, active ? 'user.reactivated' : 'user.deactivated', tenantId, { user_id: userId, reason: why });
}

export async function operatorSetCompany(db: Db, op: OperatorSession, tenantId: string, action: 'suspend' | 'close' | 'reopen', reason: string): Promise<void> {
  const why = needReason(reason);
  const by = `operator:${op.operatorId}`;
  await withTenant(db, tenantId, async (tx) => {
    const st = (await tx.query(`SELECT status FROM tenant_directory WHERE tenant_id = $1`, [tenantId])).rows[0]?.status;
    if (!st) throw new AuthError('not_found', 'No such company.');
    if (st === 'purged') throw new AuthError('invalid', 'This company’s data has been deleted.');
    if (action === 'reopen') { await reopenTenant(tx, tenantId, by); return; }
    if (st !== 'active') throw new AuthError('invalid', `This company is already ${st}.`);
    if (action === 'close') await closeTenant(tx, tenantId, by, why);
    else await suspendTenant(tx, tenantId, by, why);
  });
  await platformAudit(db, op, `company.${action}`, tenantId, { reason: why });
}
