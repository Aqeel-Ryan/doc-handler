import { forgetKnown } from './known.ts';
import { withTenant, type Db } from '@spot/db';
import { audit } from '@spot/kernel';
import { AuthError, checkPassword, hashPassword, normaliseEmail, signOutEverywhere } from './auth.ts';
import { subjectOf } from './signin-throttle.ts';

/**
 * The way back in for an Admin or an Owner who lost both their password and their authenticator codes. It is a server-side action (the command line on the server,
 * tools/scripts/owner-reset.ts), never an HTTP route: whoever can run it already controls the database. It only ever acts on an active Admin or Owner (the two roles that must have a second sign-in factor: the person sets up two-step again at their next sign-in).
 * What it does: sets the new password, turns two-step sign-in off (and removes its recovery codes), clears the lock-outs and delays, signs the person out everywhere,
 * and writes an audit entry naming who ran it. Nothing is emailed.
 */
export async function resetOwnerAccess(db: Db, emailIn: string, o: { newPassword: string; clearMfa: boolean }, actor: string): Promise<{ userId: string; tenantId: string }> {
  const email = normaliseEmail(emailIn);
  checkPassword(o.newPassword);
  const c = (await db.query(`SELECT user_id, tenant_id FROM auth_credential WHERE email = $1`, [email])).rows[0];
  if (!c) throw new AuthError('not_found', 'No one has that email.');
  const hash = await hashPassword(o.newPassword);
  await withTenant(db, c.tenant_id, async (tx) => {
    const u = (await tx.query(`SELECT role, status FROM app_user WHERE id = $1`, [c.user_id])).rows[0];
    if (!u || (u.role !== 'owner' && u.role !== 'admin') || u.status !== 'active') throw new AuthError('forbidden', 'This resets an active Admin or Owner only.');
    await tx.query(`UPDATE auth_credential SET password_hash = $2, password_changed_at = now() WHERE user_id = $1`, [c.user_id, hash]);
    if (o.clearMfa) {
      await tx.query(`DELETE FROM user_recovery_code WHERE user_id = $1`, [c.user_id]);
      await tx.query(`DELETE FROM user_mfa WHERE user_id = $1`, [c.user_id]);
    }
    await signOutEverywhere(tx, c.user_id);
    await audit(tx, { actor, action: 'user.owner_reset', entity: 'user', entityId: c.user_id, data: { email, role: u.role, mfa_cleared: o.clearMfa } });
  });
  await db.query(`UPDATE auth_mfa_challenge SET used_at = now() WHERE user_id = $1 AND used_at IS NULL`, [c.user_id]);
  await db.query(`DELETE FROM signin_fail WHERE kind = 'user' AND subject = $1`, [subjectOf(email)]);
  // the way back: the attack state, the shared budget, the code counters and every known device and source of this account are cleared too
  await db.query(`DELETE FROM rate_hit WHERE key LIKE '%:' || $1 OR key LIKE 'mfa-fail:%:' || $2 || ':%'`, [subjectOf(email), c.user_id]);
  await forgetKnown(db, c.tenant_id, c.user_id);
  return { userId: c.user_id, tenantId: c.tenant_id };
}
