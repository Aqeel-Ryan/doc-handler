// Seeds the e2e database: one company, an Owner and a coordinator, both with known passwords (synthetic, test only).
import { acceptInvite, createCompany, createInvite } from '@spot/access';
import { createPool, withTenant } from '@spot/db';
import { loadEnv } from '@spot/db/env';

loadEnv();
if ((process.env.NODE_ENV ?? '') === 'production') throw new Error('the e2e seed never runs in production');
const db = createPool();
const c = await createCompany(db, { name: 'E2E Freight', country: 'QA', ownerEmail: 'owner@e2e.test' }, 'system:e2e-seed');
await acceptInvite(db, c.inviteToken, 'Olivia Owner', 'e2e-owner-password-1');
const inv = await withTenant(db, c.tenantId, (tx) => createInvite(tx, 'sara@e2e.test', 'coordinator', 'system:e2e-seed'));
await acceptInvite(db, inv.token, 'Sara Coordinator', 'e2e-coordinator-password-1');
console.log('e2e seed: company, owner@e2e.test, sara@e2e.test');
await db.end();
