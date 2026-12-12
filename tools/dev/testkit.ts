// Helpers for database tests. Connects as the APP role (subject to row-level security) and the OWNER role.
import { randomUUID } from 'node:crypto';
import { createPool, withTenant, type Db, type Tx } from '../../packages/db/src/index.ts';
import { loadEnv } from '../../packages/db/src/env.ts';

loadEnv();
let app: Db | null = null;
let owner: Db | null = null;
export const appDb = (): Db => (app ??= createPool(process.env.DATABASE_URL));
export const ownerDb = (): Db => (owner ??= createPool(process.env.DATABASE_OWNER_URL));
let operator: Db | null = null;
/** The operator console's role (spot_operator, round 7.1): the test database's address with the operator's own login. */
export const operatorDb = (): Db & { readonly __operatorRole: true } => {
  if (!operator) { const u = new URL(process.env.DATABASE_URL!); u.username = 'spot_operator'; u.password = 'spot_operator'; operator = createPool(u.toString()); }
  return operator as Db & { readonly __operatorRole: true };
};
export async function closeDbs(): Promise<void> { await app?.end(); await owner?.end(); await operator?.end(); app = owner = operator = null; }

/** A synthetic company with its settings row, made the way the CLI makes one (app role, inside its own tenant). */
export async function makeCompany(name = `Test Co ${randomUUID().slice(0, 6)}`): Promise<string> {
  const id = randomUUID();
  await withTenant(appDb(), id, async (tx) => {
    await tx.query(`INSERT INTO company (id, name) VALUES ($1, $2)`, [id, name]);
    await tx.query(`INSERT INTO company_setting (tenant_id) VALUES ($1)`, [id]);
  });
  return id;
}

let n = 0;
/** A user row (no credential) for tests that only need an actor. */
export async function makeUser(tx: Tx, role: 'owner' | 'coordinator' | 'manager' | 'admin' = 'coordinator', handle?: string): Promise<string> {
  n += 1;
  return (await tx.query(
    `INSERT INTO app_user (tenant_id, email, display_name, role, handle) VALUES (app_current_tenant(), $1, $2, $3, $4) RETURNING id`,
    [`user${n}-${randomUUID().slice(0, 6)}@test.example`, `User ${n}`, role, handle ?? null])).rows[0].id as string;
}

/** An RFQ with one lane, for tests of visibility and isolation. */
export async function makeRfq(tx: Tx, o: { assignee?: string | null; createdBy?: string | null; reference?: string } = {}): Promise<string> {
  const ref = o.reference ?? `RFQ-2026-${String(1000 + n++).padStart(4, '0')}`;
  const id = (await tx.query(
    `INSERT INTO rfq (tenant_id, reference, assignee_id, created_by_id) VALUES (app_current_tenant(), $1, $2, $3) RETURNING id`,
    [ref, o.assignee ?? null, o.createdBy ?? null])).rows[0].id as string;
  await tx.query(`INSERT INTO rfq_lane (tenant_id, rfq_id, seq, mode) VALUES (app_current_tenant(), $1, 1, 'FCL')`, [id]);
  return id;
}

/**
 * A company the way the product makes one now: an ADMIN invite from createCompany (accepted here, with a hidden admin account `admin-<local>@<domain>`), then an OWNER invite
 * for `ownerEmail`, marked "also a coordinator" so the account works RFQs under the coordinator rules (own and unassigned) as well as holding the Owner's policy.
 * Returns the Owner's invite token as `inviteToken`: the test accepts it exactly as it once accepted the company's first invite. `inviteVia` makes further invites (the Admin's job).
 */
export async function bootCompany(db: Db, c: { name: string; country: string; ownerEmail: string; alsoCoordinator?: boolean }, password = 'correct-horse-battery'): Promise<{ tenantId: string; inviteToken: string; inviteExpiresAt: Date; adminEmail: string }> {
  const { acceptInvite, createCompany, createInvite } = await import('../../packages/access/src/index.ts');
  const [local, domain] = c.ownerEmail.split('@');
  const adminEmail = `admin-${local}@${domain}`;
  const base = await createCompany(db, { name: c.name, country: c.country, adminEmail }, 'system:test');
  await acceptInvite(db, base.inviteToken, 'Ada Admin', password);
  const inv = await withTenant(db, base.tenantId, (tx) => createInvite(tx, c.ownerEmail, 'owner', 'system:test', new Date(), { alsoCoordinator: c.alsoCoordinator ?? true }));
  return { tenantId: base.tenantId, inviteToken: inv.token, inviteExpiresAt: inv.expiresAt, adminEmail };
}

/** An invite made directly (the Admin's invite route is tested on its own). Returns what POST /team/invites returns. */
export async function inviteVia(db: Db, tenantId: string, email: string, role: 'owner' | 'coordinator' | 'manager' | 'admin', o: { alsoCoordinator?: boolean } = {}): Promise<{ id: string; token: string; expiresAt: Date }> {
  const { createInvite } = await import('../../packages/access/src/index.ts');
  return withTenant(db, tenantId, (tx) => createInvite(tx, email, role, 'system:test', new Date(), o));
}
