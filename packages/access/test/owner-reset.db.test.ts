import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@spot/db';
import { acceptInvite, beginSignIn, createCompany, createInvite, resetOwnerAccess, sessionUser } from '../src/index.ts';
import { connect, uniqueEmail } from './helpers.ts';

let db: Db;
beforeAll(() => { db = connect(); });
afterAll(async () => { await db.end(); });

describe('the Owner way back in (server-side reset)', () => {
  it('sets a new password, removes two-step sign-in, signs out everywhere, clears lock-outs, and is audited', async () => {
    const email = uniqueEmail('lost');
    const c = await createCompany(db, { name: 'Reset Co', country: 'QA', ownerEmail: email }, 'system:test');
    const s = await acceptInvite(db, c.inviteToken, 'Lost Owner', 'old-password-123');
    await withTenant(db, c.tenantId, async (tx) => {
      await tx.query(`INSERT INTO user_mfa (user_id, tenant_id, secret_ciphertext, confirmed_at) VALUES ($1, app_current_tenant(), 'x', now())`, [s.userId]);
      await tx.query(`UPDATE auth_credential SET failed_count = 9, locked_until = now() + interval '1 hour' WHERE user_id = $1`, [s.userId]);
    });
    await resetOwnerAccess(db, email, { newPassword: 'brand-new-password-1', clearMfa: true }, 'system:cli:test@host');
    expect(await sessionUser(db, s.sessionToken)).toBeNull();
    expect((await beginSignIn(db, email, 'brand-new-password-1')).kind).toBe('signed_in');   // no second step: two-step sign-in is off
    const a = await withTenant(db, c.tenantId, async (tx) => (await tx.query(`SELECT actor, data FROM audit_entry WHERE action = 'user.owner_reset'`)).rows);
    expect(a).toHaveLength(1);
    expect(a[0].actor).toBe('system:cli:test@host');
    expect(a[0].data).toMatchObject({ mfa_cleared: true });
  });

  it('refuses a coordinator, an unknown email and a weak password', async () => {
    const owner = uniqueEmail('o2'), co = uniqueEmail('co');
    const c = await createCompany(db, { name: 'Reset Co 2', country: 'QA', ownerEmail: owner }, 'system:test');
    await acceptInvite(db, c.inviteToken, 'Owner Two', 'old-password-123');
    const inv = await withTenant(db, c.tenantId, (tx) => createInvite(tx, co, 'coordinator', 'system:test'));
    await acceptInvite(db, inv.token, 'Coordinator', 'old-password-123');
    await expect(resetOwnerAccess(db, co, { newPassword: 'brand-new-password-1', clearMfa: true }, 'system:cli:t')).rejects.toThrow(/Owner/);
    await expect(resetOwnerAccess(db, uniqueEmail('nobody'), { newPassword: 'brand-new-password-1', clearMfa: true }, 'system:cli:t')).rejects.toThrow(/No one/);
    await expect(resetOwnerAccess(db, owner, { newPassword: 'short', clearMfa: true }, 'system:cli:t')).rejects.toThrow(/at least/);
  });
});
