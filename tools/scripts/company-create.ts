// Creates a company and prints the Owner's invite link. There is no sign-up: this is the only way a company comes into being.
//   pnpm company:create -- --name "ABC Freight" --country QA --owner-email owner@abc.test [--owner-name "A"]
// Development and end-to-end tests only: --accept-password <pw> accepts the invite at once (refused when NODE_ENV=production).
import { parseArgs } from 'node:util';
import { createPool } from '@spot/db';
import { loadEnv } from '@spot/db/env';
import { acceptInvite, AuthError, createCompany } from '@spot/access';

loadEnv();

const { values } = parseArgs({
  args: process.argv.slice(2).filter((a) => a !== '--'),
  options: {
    name: { type: 'string' },
    country: { type: 'string' },
    'owner-email': { type: 'string' },
    'owner-name': { type: 'string' },
    'accept-password': { type: 'string' },
  },
  strict: true,
});

const usage = 'Usage: pnpm company:create -- --name "ABC Freight" --country QA --owner-email owner@abc.test [--owner-name "A"]';

async function main(): Promise<void> {
  if (!values.name || !values.country || !values['owner-email']) { console.error(usage); process.exitCode = 2; return; }
  const acceptPassword = values['accept-password'];
  if (acceptPassword !== undefined) {
    if ((process.env.NODE_ENV ?? '').trim().toLowerCase() === 'production') { console.error('--accept-password is for development and tests only and is refused when NODE_ENV=production.'); process.exitCode = 2; return; }
    if (!values['owner-name']?.trim()) { console.error('--accept-password needs --owner-name (the Owner\'s name for the account).'); process.exitCode = 2; return; }
  }
  const db = createPool(process.env.DATABASE_URL);
  try {
    const c = await createCompany(db, { name: values.name, country: values.country, ownerEmail: values['owner-email'], ownerName: values['owner-name'] }, 'system:company-create');
    console.log(`Company created: ${c.tenantId}`);
    if (acceptPassword !== undefined) {
      await acceptInvite(db, c.inviteToken, values['owner-name']!, acceptPassword);
      console.log(`Owner ${values['owner-email'].trim().toLowerCase()} created and ready to sign in (the invite was accepted with the password given).`);
    } else {
      const origin = (process.env.WEB_ORIGIN || 'http://127.0.0.1:3110').replace(/\/+$/, '');
      console.log(`Owner invite (one use, valid until ${c.inviteExpiresAt.toISOString()}):`);
      console.log(`${origin}/invite/${c.inviteToken}`);
    }
  } finally {
    await db.end();
  }
}

main().catch((e) => {
  console.error(e instanceof AuthError ? e.message : e);
  process.exitCode = 1;
});
