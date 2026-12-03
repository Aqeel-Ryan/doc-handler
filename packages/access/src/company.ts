import { randomUUID } from 'node:crypto';
import { withTenant, type Db } from '@spot/db';
import { applyStarterAliases, audit } from '@spot/kernel';
import { AuthError, createInvite, EMAIL_RE, normaliseEmail } from './auth.ts';

export interface NewCompany { name: string; country: string; ownerEmail: string; /** Kept in the audit entry only: the Owner types their own name when they accept the invite. */ ownerName?: string }

/**
 * Creates a company and an Owner invite (the command line is the only way; there is no sign-up). The id is made here because row-level security
 * needs app.tenant_id to equal the new company's id before the first insert. The Owner opens the one-time link and chooses their own password.
 * The token is returned once and is not kept in the clear.
 */
export async function createCompany(db: Db, c: NewCompany, actor: string, now = new Date()): Promise<{ tenantId: string; inviteToken: string; inviteExpiresAt: Date }> {
  const name = c.name.trim();
  if (name.length < 1 || name.length > 200) throw new AuthError('invalid', 'Enter the company name.');
  if (!/^[A-Za-z]{2}$/.test(c.country)) throw new AuthError('invalid', 'The country is a two-letter code, for example QA.');
  const email = normaliseEmail(c.ownerEmail);
  if (!EMAIL_RE.test(email)) throw new AuthError('invalid', 'That does not look like an email address.');
  if ((await db.query(`SELECT 1 FROM auth_credential WHERE email = $1`, [email])).rows[0]) throw new AuthError('exists', 'Someone already uses that email.');
  const tenantId = randomUUID();
  const inv = await withTenant(db, tenantId, async (tx) => {
    await tx.query(`INSERT INTO company (id, name, country) VALUES ($1, $2, upper($3))`, [tenantId, name, c.country]);
    await tx.query(`INSERT INTO company_setting (tenant_id) VALUES ($1)`, [tenantId]);
    await tx.query(`INSERT INTO company_branding (tenant_id) VALUES ($1)`, [tenantId]);
    const starter = await applyStarterAliases(tx);   // the main Gulf seaports; visible and editable in Settings
    await audit(tx, { actor, action: 'company.created', entity: 'company', entityId: tenantId, data: { name, country: c.country.toUpperCase(), owner_email: email, owner_name: c.ownerName?.trim() || null, starter_aliases: starter } });
    return createInvite(tx, email, 'owner', actor, now);
  });
  return { tenantId, inviteToken: inv.token, inviteExpiresAt: inv.expiresAt };
}
